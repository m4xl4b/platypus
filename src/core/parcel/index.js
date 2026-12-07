'use strict';
// Il servizio del pacco (2.19, C1–C5, C7): trova i transcript di una sessione, li analizza quando qualcuno guarda
// (pigro), tiene in memoria il risultato di poche sessioni (LRU) e risponde alle domande dell'API:
//   summary(sid, aid)        le chiamate con i numeri per categoria (senza from: l'ultima pagina), i blocchi più pesanti, le quote
//   call(sid, aid, n, text)  i blocchi di una chiamata (con il testo solo se chiesto, riletto dal file)
//   mail(sid)                le lettere tra gli agenti: il compito che parte, che cosa consuma, che cosa torna
//   letter(sid, id, text)    una lettera, con il prompt e la risposta solo se chiesti
// Solo lettura, nessuna rete. Il testo non si tiene: si rilegge dal file a ogni richiesta che lo vuole.
// La richiesta sul filo (2.19.1, K5–K6, wire.js): la chiamata aperta (call) prende la divisione del testo inviato
// davvero (etichetta exact), cercando i messaggi che mancano anche negli altri file, entro un tetto per richiesta.
// Il riepilogo (summary, chiesto ogni 2 s) guarda solo il file proprio: dice quali chiamate avranno la divisione
// esatta (senza calcolarla) e quanto costano gli strumenti dei server MCP. Lo storico (history.js) usa row(c) senza la
// divisione esatta: l'etichetta exact non entra mai nello store, e la ricerca negli altri file non parte mai da lì.

const fs = require('fs');
const path = require('path');
const C = require('./calls');
const tk = require('./tokens');
const prices = require('./prices');
const { stamp, lineAt } = require('./reader');
const wire = require('./wire');

const KEEP = 8;              // transcript analizzati tenuti in memoria
const STALE_MS = 3000;       // una sessione che cresce si rianalizza al massimo ogni 3 s
const MAX_PAGE = 2000, DEF_PAGE = 400, MAX_BLOCKS = 200, MAX_LETTERS = 300, MAX_TEXT = 20000;
const MEMORY_FILES = ['CLAUDE.md', 'CLAUDE.local.md', path.join('.claude', 'CLAUDE.md')];

const r0 = x => Math.round(x || 0);
const howOf = { fixed: 'derived', memory: 'estimated' };

class Parcels {
  // locate(sid) → { main: percorso del transcript principale, cwd } | null
  // home: la cartella di Claude Code dell'utente (per la memoria dell'utente); subscription(): true se si paga un abbonamento
  constructor({ locate, claudeHome = null, subscription = () => true, now = () => Date.now() } = {}) {
    this.locate = locate || (() => null);
    this.claudeHome = claudeHome;
    this.subscription = subscription;
    this.now = now;
    this.cache = new Map(); // file → { stamp, at, S, A }
    this.extra = new Map(); // sid → { main, cwd }: transcript registrati a mano (la demo)
    this.wireKeep = new Map(); // file → { sums, shapeSums }: i riassunti dei messaggi (per hash) tra un'analisi e l'altra
    this.wireSrc = new wire.SourceCache(); // gli indici degli altri file (per file, dimensione e data; solo la parte aggiunta)
  }

  register(sid, info) { this.extra.set(sid, info); }
  forget(sid) { this.extra.delete(sid); }

  // i file della sessione: il principale e i sottoagenti (anche quelli dei Workflow), con il loro meta.json
  files(sid) {
    if (typeof sid !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(sid)) return null;
    const loc = this.extra.get(sid) || this.locate(sid);
    if (!loc || !loc.main) return null;
    const dir = loc.main.replace(/\.jsonl$/, '');
    const subs = [];
    const scanDir = (d, runId) => {
      let list = [];
      try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        if (e.isFile() && /^agent-[A-Za-z0-9._-]{1,100}\.jsonl$/.test(e.name)) {
          const p = path.join(d, e.name);
          let meta = null;
          try { meta = JSON.parse(fs.readFileSync(p.slice(0, -6) + '.meta.json', 'utf8')); } catch {}
          subs.push({ aid: e.name.slice(6, -6), path: p, meta: meta && typeof meta === 'object' ? meta : {}, runId: runId || null });
        }
      }
    };
    scanDir(path.join(dir, 'subagents'));
    let runs = [];
    try { runs = fs.readdirSync(path.join(dir, 'subagents', 'workflows'), { withFileTypes: true }); } catch {}
    for (const r of runs.slice(0, 200)) if (r.isDirectory()) scanDir(path.join(dir, 'subagents', 'workflows', r.name), r.name);
    // home: la cartella di configurazione di Claude Code della sessione (per Cowork quella della sessione locale)
    return { main: loc.main, cwd: loc.cwd || '', home: loc.home || null, source: loc.source || 'code', subs: subs.slice(0, 500) };
  }

  fileOf(sid, aid) {
    const f = this.files(sid);
    if (!f) return null;
    if (!aid || aid === 'main') return { f, file: f.main, sub: null };
    const sub = f.subs.find(s => s.aid === aid);
    return sub ? { f, file: sub.path, sub } : null;
  }
  // l'analisi di un file della sessione: per un sottoagente senza le chiamate del capo copiate in un fork,
  // e con la parte fissa del capo (un fork la eredita, C0)
  analysisOf(loc) {
    const { cwd, home } = loc.f;
    if (!loc.sub) return this.analysis(loc.file, cwd, null, home, null, true);
    return this.subAnalysis(loc.f, loc.file);
  }
  subAnalysis(f, file, mainA = undefined) {
    const m = mainA !== undefined ? mainA : this.analysis(f.main, f.cwd, null, f.home, null, true);
    return this.analysis(file, f.cwd, m ? new Set(m.A.calls.map(c => c.id)) : null, f.home, m ? { fixed: m.A.fixed, memory: m.A.memory } : null);
  }

  // l'analisi di un transcript, dalla cache se il file non è cambiato (o è cambiato da meno di STALE_MS);
  // main: è il transcript principale della sessione (senza le righe dei sottoagenti, K4)
  analysis(file, cwd, skipIds = null, home = null, parent = null, main = false) {
    const st = stamp(file);
    if (!st) return null;
    const hit = this.cache.get(file);
    const now = this.now();
    // un'analisi che costa tanto si rifà più di rado: al massimo il 10% del tempo del motore su una sessione viva
    if (hit && (hit.stamp === st || now - hit.at < Math.max(STALE_MS, 10 * (hit.ms || 0)))) { this.cache.delete(file); this.cache.set(file, hit); return hit; }
    const t0 = Date.now();
    // il transcript principale porta il nome della sessione: le chiamate copiate da una sessione più vecchia (ripresa) non contano
    const S = C.scan(file, { skipIds, main, own: main ? path.basename(file, '.jsonl') : '' });
    const A = C.analyse(S, { memoryChars: this.memoryChars(cwd, home), parent });
    const out = { stamp: st, at: now, ms: Date.now() - t0, S, A, file };
    this.cache.delete(file);
    this.cache.set(file, out);
    while (this.cache.size > KEEP) this.cache.delete(this.cache.keys().next().value);
    return out;
  }

  // i caratteri dei file di memoria che Claude Code carica di sicuro: del progetto e dell'utente (la stima "probabile")
  memoryChars(cwd, home = null) {
    const acc = {};
    const add = p => { try { const st = fs.statSync(p); if (st.isFile() && st.size < 2 * 1024 * 1024) tk.addChars(acc, tk.charsOf(fs.readFileSync(p, 'utf8'))); } catch {} };
    if (cwd) for (const f of MEMORY_FILES) add(path.join(cwd, f));
    const h = home || this.claudeHome;
    if (h) add(path.join(h, 'CLAUDE.md'));
    return Object.keys(acc).length ? acc : null;
  }

  // ---------------------------------------------------------------- GET /api/parcel
  summary(sid, aid, { from = null, limit = DEF_PAGE } = {}) {
    const loc = this.fileOf(sid, aid);
    if (!loc) return null;
    const an = this.analysisOf(loc);
    if (!an) return null;
    const { S, A } = an;
    const lim = Math.max(1, Math.min(MAX_PAGE, Number(limit) || DEF_PAGE));
    // senza from, l'ultima pagina: le chiamate più recenti (K4: la prima pagina mostrava le più vecchie). Il server
    // passa q.get('from'), cioè null quando manca: null, undefined e '' valgono "assente"; '0' è la prima pagina
    const noFrom = from === null || from === undefined || from === '';
    const start = noFrom ? Math.max(0, A.calls.length - lim) : Math.max(0, Math.min(A.calls.length, Number(from) || 0));
    const model = A.calls.length ? A.calls[A.calls.length - 1].model : '';
    const tbl = prices.table();
    const page = A.calls.slice(start, start + lim);
    // solo il file proprio: quali chiamate avranno la divisione esatta quando si aprono (exactReady), senza calcolarla
    const WL = this.wireOf(an, true);
    if (WL) WL.begin(); // le righe del file proprio: solo la parte nuova, al massimo LOCAL_BYTES per richiesta
    const calls = page.map(c => { const r = this.row(c); if (WL && WL.status(c.id).exact) r.exactReady = true; return r; });
    const pageN = calls.length ? { a: calls[0].n, b: calls[calls.length - 1].n } : null;
    // le quote del pacco intero, su tutte le chiamate
    const tot = {}; let all = 0;
    for (const c of A.calls) for (const k of C.INPUT_CATS) { tot[k] = (tot[k] || 0) + c.input[k]; all += c.input[k]; }
    const shares = Object.fromEntries(C.INPUT_CATS.map(k => [k, all ? +(tot[k] / all).toFixed(4) : 0]));
    return {
      ok: true, sid, aid: aid || 'main', source: loc.f.source || 'code', model,
      prices: { date: tbl.date, currency: tbl.currency, subscription: !!this.subscription() },
      fixed: { tokens: r0(A.fixed), label: 'derived', memory: r0(A.memory), changes: A.changes, inherited: r0(A.inherited) },
      thinking: A.thinking,
      calls, heavy: this.heavy(an, 10, pageN), shares,
      error: { samples: A.error.samples, before: A.error.before, after: A.error.after, cpt: roundObj(A.cpt, 2) },
      cost: +A.calls.reduce((s, c) => s + c.cost, 0).toFixed(4),
      page: { from: start, count: calls.length, total: A.calls.length },
      // la richiesta sul filo (K5): null se il transcript non la registra (Claude Code prima della 2.1.3xx)
      // ready: le chiamate della pagina che il file proprio basta a rendere esatte (le altre si provano all'apertura)
      wire: WL ? { requests: WL.requests, ready: calls.filter(c => c.exactReady).length, calls: calls.length } : null,
      mcp: WL ? this.mcpOf(WL) : null,
      // la prima chiamata di questo agente, su tutte le pagine (K4: l'intestazione dice da quando)
      start: A.calls.length ? A.calls[0].t : 0,
      truncated: !!S.truncated,
      older: S.fromOlder || 0, // chiamate copiate da una sessione più vecchia (transcript ripreso): fuori dal conto
    };
  }
  // ex: la divisione esatta della chiamata (wire.split), se c'è. Lo storico chiama row(c) senza: i suoi numeri restano
  // quelli della 2.19 e l'etichetta exact non entra mai nello store
  row(c, ex = null) {
    const labels = Object.fromEntries(C.INPUT_CATS.map(k => [k, howOf[k] || 'estimated']));
    const x = ex ? exactInput(c, ex) : null;
    if (x) for (const k of C.INPUT_CATS) if (k !== 'history-thinking') labels[k] = 'exact';
    return {
      n: c.n, t: c.t, model: c.model, total: c.total, output: c.u.out,
      cache: { read: c.u.cr, write: c.u.cw, fresh: c.u.in },
      input: roundObj(x ? x.input : c.input, 0), tools: roundObj(x ? x.tools : c.tools, 0), out: roundObj(c.split, 0),
      unseen: x ? 0 : r0(c.unseen), cost: +c.cost.toFixed(5), compact: !!c.compact, labels,
      ...(x ? { exact: true, scale: +x.scale.toFixed(3) } : {}),
    };
  }
  // la richiesta sul filo di un'analisi (pigra, tenuta con l'analisi); i riassunti per hash passano alla successiva.
  // local: solo il file proprio (il riepilogo); senza, anche gli altri file (la chiamata aperta)
  wireOf(an, local = false) {
    if (!an || !an.S.wireIx) return null;
    const slot = local ? 'WL' : 'W';
    if (an[slot] !== undefined) return an[slot];
    let keep = this.wireKeep.get(an.file);
    if (!keep) {
      keep = { sums: new Map(), shapeSums: new Map(), neg: new Map() };
      this.wireKeep.set(an.file, keep);
      while (this.wireKeep.size > KEEP) this.wireKeep.delete(this.wireKeep.keys().next().value);
    }
    an[slot] = new wire.Wire(an.S.wireIx, { sums: keep.sums, shapeSums: keep.shapeSums, srcCache: this.wireSrc, neg: keep.neg, local });
    return an[slot];
  }
  // il costo degli strumenti per server MCP (K6): per chiamata e sulla sessione, solo numeri e nomi dei server
  mcpOf(W) {
    const m = W.mcp();
    if (!m) return null;
    return { calls: m.calls, shapes: m.shapes, how: 'estimated', cpt: m.cpt, system: m.system, groups: m.groups.map(g => ({ key: g.key, server: g.server, tools: g.tools, deferred: g.deferred || 0, chars: g.chars, perCall: g.perCall, session: g.session })) };
  }
  // i blocchi più pesanti per affitto (token × chiamate), con un'etichetta breve; su tutta la sessione.
  // n: la chiamata in cui il blocco entra; last: l'ultima in cui viaggia; open: la chiamata da aprire nella pagina
  // mostrata (la prima della pagina in cui viaggia), null se nella pagina non viaggia mai (K4)
  heavy(an, n, page = null) {
    const { S, A } = an;
    const list = [];
    for (const [bix, r] of A.rent) {
      const b = S.blocks[bix];
      list.push({ bix, b, r, total: r.read + r.write + r.fresh });
    }
    list.sort((x, y) => y.total - x.total);
    return list.slice(0, n).map(({ bix, b, r, total }) => ({
      i: bix, n: r.first, last: r.last, open: !page ? r.first : r.last < page.a || r.first > page.b ? null : Math.max(r.first, page.a),
      cat: C.inputCat(b), tool: b.tool, label: b.label, tokens: r0(b.tokens), how: b.how,
      travelled: r.travelled, rent: { read: r0(r.read), write: r0(r.write), fresh: r0(r.fresh), total: r0(total) },
    }));
  }

  // ---------------------------------------------------------------- GET /api/parcel/call
  call(sid, aid, n, { text = false } = {}) {
    const loc = this.fileOf(sid, aid);
    if (!loc) return null;
    const an = this.analysisOf(loc);
    if (!an) return null;
    const { S, A } = an;
    const k = (Number(n) || 0) - 1;
    const c = A.calls[k];
    if (!c) return { ok: false, error: 'call' };
    const order = C.blocksOf(S, A, k);
    const W = this.wireOf(an);
    if (W) W.begin(); // il tetto di byte degli altri file vale per questa richiesta
    const ex = W ? W.split(c.id, { cpt: A.cpt, blocks: true }) : null;
    // perché non è esatta, come codice da tradurre (parcel.exact.why.<codice>): no-request, missing-base,
    // missing-messages, missing-shape, too-big; null senza filo o se è esatta
    const why = W && !ex ? W.status(c.id).reason || 'missing-messages' : null;
    const x = ex ? exactInput(c, ex) : null;
    // i blocchi esatti che si riconoscono nel transcript: chiamate e risultati degli strumenti, per id
    const exactOf = new Map();
    if (x) for (const eb of ex.blocks) {
      if (!eb.id) continue;
      const bix = eb.cat === 'tool-calls' ? S.uses.get(eb.id) : eb.cat === 'tool-results' ? S.results.get(eb.id) : undefined;
      if (bix !== undefined) exactOf.set(bix, eb);
    }
    const blocks = order.map(bix => {
      const b = S.blocks[bix], r = A.rent.get(bix) || { travelled: 0, read: 0, write: 0, fresh: 0 };
      const eb = exactOf.get(bix);
      return { i: bix, cat: C.inputCat(b), tool: b.tool, label: b.label, tokens: r0(eb ? eb.tokens * x.scale : b.tokens), how: eb ? 'exact' : b.how, chars: eb ? eb.chars : Object.values(b.chars).reduce((s, v) => s + v, 0), images: b.img || 0, travelled: r.travelled, rent: { read: r0(r.read), write: r0(r.write), fresh: r0(r.fresh) } };
    }).sort((x, y) => y.tokens - x.tokens).slice(0, MAX_BLOCKS);
    // l'output della chiamata stessa
    const out = [];
    for (const li of c.lines) for (const bix of S.lines[li].b) { const b = S.blocks[bix]; out.push({ i: bix, cat: b.cat, tool: b.tool, label: b.label, tokens: r0(b.tokens), how: b.how }); }
    if (text) {
      for (const b of blocks) b.text = clipText(C.textOf(loc.file, S, b.i));
      for (const b of out) b.text = clipText(C.textOf(loc.file, S, b.i));
    }
    // exact: quanti messaggi sono partiti, i punti di cache (in token, dove cadono), il fattore che porta le stime dai
    // caratteri esatti al totale misurato; null se la chiamata non ha la sua richiesta completa
    const exact = x ? { messages: ex.messages, scale: +x.scale.toFixed(3), cacheKnown: ex.cacheKnown, cache: ex.cache ? ex.cache.map(b => ({ at: b.at, index: b.index, ttl: b.ttl, upTo: b.upTo == null ? null : r0(b.upTo * x.scale) })) : null, fixed: { system: r0(ex.fixed.system * x.scale), tools: r0(ex.fixed.tools * x.scale) } } : null;
    // la parte fissa aperta (2.19.6): solo per una chiamata esatta; titoli e nomi riletti ora dalla forma, mai nello storico
    const prev = k > 0 ? A.calls[k - 1] : null;
    const fd = x ? W.fixedDetail(c.id, ex, { prevId: prev ? prev.id : null, scale: x.scale, u: c.u, gapMs: prev && c.t && prev.t ? c.t - prev.t : null }) : null;
    return { ok: true, sid, aid: aid || 'main', call: this.row(c, ex), blocks, out, fixed: r0(A.fixed), memory: r0(A.memory), exact, exactWhy: why, fixedDetail: fd ? roundDeep(fd) : null };
  }

  // il testo di un blocco solo (dal pannello: "apri")
  block(sid, aid, i) {
    const loc = this.fileOf(sid, aid);
    if (!loc) return null;
    const an = this.analysisOf(loc);
    if (!an || !an.S.blocks[i]) return { ok: false };
    return { ok: true, i: Number(i), text: clipText(C.textOf(loc.file, an.S, Number(i))) };
  }

  // ---------------------------------------------------------------- GET /api/mail
  // le lettere: ogni chiamata Agent/Task di un agente della sessione verso un sottoagente
  mail(sid) {
    const f = this.files(sid);
    if (!f) return null;
    const letters = [];
    const byTool = new Map(f.subs.filter(s => s.meta && s.meta.toolUseId).map(s => [s.meta.toolUseId, s]));
    const byAid = new Map(f.subs.map(s => [s.aid, s]));
    const senders = [{ aid: 'main', path: f.main }, ...f.subs.map(s => ({ aid: s.aid, path: s.path }))];
    const seen = new Set();
    const mainA = this.analysis(f.main, f.cwd, null, f.home, null, true);
    for (const snd of senders) {
      if (letters.length >= MAX_LETTERS) break;
      const an = snd.aid === 'main' ? mainA : this.subAnalysis(f, snd.path, mainA);
      if (!an) continue;
      const { S } = an;
      for (const [tid, ubix] of S.uses) {
        // una lettera copiata in un fork (le righe del capo in testa al suo transcript) è sempre la stessa lettera
        if (seen.has(tid)) continue;
        seen.add(tid);
        const tn = S.toolNames.get(tid);
        if (!tn || (tn.name !== 'Agent' && tn.name !== 'Task')) continue;
        const ub = S.blocks[ubix];
        // una lettera nelle righe copiate da una sessione più vecchia (transcript ripreso) è di quella sessione
        if (S.olderLines && S.olderLines.has(ub.line)) continue;
        // la risposta: per un sottoagente in background la lettera vera arriva dopo, in una <task-notification> (C0);
        // il risultato della chiamata Agent è solo la ricevuta
        const nbix = S.notes.get(tid), rbix0 = S.results.get(tid);
        const rbix = nbix !== undefined ? nbix : rbix0;
        const rb = rbix !== undefined ? S.blocks[rbix] : null;
        const sub = byTool.get(tid) || byAid.get(S.agentOf.get(tid));
        let consumed = 0, files = 0, fork = false, inherited = 0, calls = 0;
        if (sub) {
          const sa = this.subAnalysis(f, sub.path, mainA);
          if (sa) {
            calls = sa.A.calls.length;
            // quello che il sottoagente ha letto: ogni blocco che ha ricevuto una volta sola (il compito, i risultati
            // degli strumenti, i promemoria), non la somma dei pacchi, che ripete tutto a ogni chiamata (C0)
            for (const r of sa.S.lines) for (const bix of r.b) { const b = sa.S.blocks[bix]; if (!b.a) consumed += b.tokens; }
            for (const b of sa.S.blocks) if (b.cat === 'tool-results' && (b.tool === 'Read' || b.tool === 'NotebookRead')) files++;
            // un fork eredita il contesto del capo (la riga fork-context-ref, o isFork nel meta: C0)
            if (sa.A.fork || (sub.meta && sub.meta.isFork === true)) { fork = true; inherited = sa.A.inherited; }
          }
        }
        const ln = S.lines[ub.line];
        const tBack = rb ? S.lines[rb.line].t : 0;
        letters.push({
          id: tid, from: snd.aid, to: sub ? sub.aid : (S.agentOf.get(tid) || null), type: sub && sub.meta.agentType ? String(sub.meta.agentType).slice(0, 60) : '',
          description: String(ub.label || '').replace(/^Agent ?/, '').slice(0, 80), // la breve descrizione, come in ufficio
          t0: ln.t, t1: tBack || null, calls,
          out: { tokens: r0(ub.tokens), how: ub.how },
          consumed: r0(consumed), files,
          back: rb ? { tokens: r0(rb.tokens), how: rb.how } : null,
          ratio: rb && rb.tokens > 0 ? +(consumed / rb.tokens).toFixed(1) : null,
          fork, inherited: r0(inherited), async: nbix !== undefined,
        });
        if (letters.length >= MAX_LETTERS) break;
      }
    }
    letters.sort((a, b) => a.t0 - b.t0);
    return { ok: true, sid, letters };
  }

  // una lettera: la descrizione, e il prompt e la risposta solo con text (letti dal file, ora)
  letter(sid, id, { text = false } = {}) {
    const f = this.files(sid);
    if (!f || typeof id !== 'string') return null;
    for (const snd of [{ aid: 'main', path: f.main }, ...f.subs.map(s => ({ aid: s.aid, path: s.path }))]) {
      const an = snd.aid === 'main' ? this.analysis(snd.path, f.cwd, null, f.home, null, true) : this.subAnalysis(f, snd.path);
      if (!an || !an.S.uses.has(id)) continue;
      const { S } = an;
      const ub = S.blocks[S.uses.get(id)];
      const r = S.lines[ub.line];
      const o = lineAt(snd.path, r.off, r.bytes);
      const bl = o && o.message && Array.isArray(o.message.content) ? o.message.content[ub.bi] : null;
      const input = bl && bl.input && typeof bl.input === 'object' ? bl.input : {};
      const out = { ok: true, id, from: snd.aid, description: String(input.description || '').slice(0, 300), type: String(input.subagent_type || '').slice(0, 60) };
      if (text) {
        out.prompt = clipText(typeof input.prompt === 'string' ? input.prompt : '');
        const rbix = S.notes.has(id) ? S.notes.get(id) : S.results.get(id);
        out.result = rbix !== undefined ? clipText(C.textOf(snd.path, S, rbix)) : null;
      }
      return out;
    }
    return { ok: false };
  }
}

// la divisione esatta portata al totale misurato: le categorie dal testo inviato (token stimati dai caratteri), il
// pensiero dei turni prima dalla 2.19 (il suo testo è vuoto, i token sono misurati), e un fattore unico che porta la
// somma al totale. null se i numeri non tornano
function exactInput(c, ex) {
  const think = c.input['history-thinking'] || 0;
  let rest = 0;
  for (const k of C.INPUT_CATS) if (k !== 'history-thinking') rest += ex.input[k] || 0;
  if (!(rest > 0) || !(c.total > 0)) return null;
  const scale = Math.max(0, c.total - think) / rest;
  const input = {};
  for (const k of C.INPUT_CATS) input[k] = k === 'history-thinking' ? think : (ex.input[k] || 0) * scale;
  const tools = {};
  for (const [t, v] of Object.entries(ex.tools || {})) tools[t] = v * scale;
  return { input, tools, scale };
}

function clipText(s) { if (s == null) return null; s = String(s); return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '\n…' : s; }
// i numeri con la virgola di un oggetto annidato, arrotondati all'unità (i token stimati della parte fissa aperta)
function roundDeep(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : Math.round(v);
  if (Array.isArray(v)) return v.map(roundDeep);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundDeep(x)]));
  return v;
}
function roundObj(o, d) { const f = 10 ** d; return Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, Math.round((v || 0) * f) / f])); }

module.exports = { Parcels };
