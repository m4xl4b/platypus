'use strict';
// Il pacco nello storico (2.19, C9 di docs/plans/2.19-the-parcel.md): per ogni chiamata a Claude delle sessioni vere,
// un documento di soli numeri nella collezione `parcels` (token per categoria, cache, costo indicativo, compattazione),
// i numeri per sessione che finiscono nel riassunto (`sessions`, per le metriche della STORIA) e i casi di una lezione
// nuova del Libro, `heavy-read`: un file (per il solo nome) o un tipo di strumento che pesa molto nel pacco.
//
// Pigro e a buon mercato:
//   - una sessione si guarda al massimo ogni SWEEP_MS (come i conteggi di summarize), e solo se si è mossa; quando finisce,
//     un'ultima volta (anche l'ultima chiamata di ogni agente, che prima si tiene da parte finché ne arriva un'altra);
//   - di ogni agente si scrivono solo le chiamate nuove dall'ultima scrittura (il segno si rilegge dallo storico la prima
//     volta che si vede la sessione: dopo un riavvio niente si riscrive), con lo stesso _id: mai doppioni;
//   - l'analisi è quella del servizio del pacco (la sua LRU: se qualcuno sta guardando la sessione, non costa niente);
//   - un transcript oltre MAX_BYTES non si analizza qui (sul thread del motore costerebbe troppo: vedi sotto), uno oltre
//     BIG_BYTES al massimo ogni BIG_MS, e in un giro non si analizzano più di SWEEP_BYTES;
//   - tutto passa da History.queue, che scrive a blocchi in una transazione.
// Mai il testo: niente nomi di file nei documenti, solo i nomi degli strumenti come chiavi di `tools`. Il nome di un file
// (senza cartelle) entra solo nella chiave di una lezione heavy-read, come gli altri tipi del Libro fanno con i percorsi.
//
// Le misure (src/core/parcel/calls.js su transcript sintetici, questa macchina): l'analisi va a circa 17-21 MB/s,
// quindi 16 MB sono circa 0,8 s di motore fermo, una volta ogni 15 minuti al massimo per sessione. Oltre, serve un
// thread a parte (il limite noto del diario di C1-C5).

const fs = require('fs');
const { stamp } = require('./reader');
const { HEAVY_FILE_TOOLS } = require('../bottega');

const SWEEP_MS = 5 * 60000;          // una sessione al massimo ogni 5 minuti
const HOLD_MS = 2 * 60000;           // l'ultima chiamata di un agente aspetta: può essere ancora in corso (l'output cresce)
const BIG_BYTES = 4 * 1024 * 1024;   // un transcript così grande si rianalizza al massimo ogni BIG_MS
const BIG_MS = 15 * 60000;
const MAX_BYTES = 16 * 1024 * 1024;  // oltre, qui non si analizza (≈ 0,8 s sul thread del motore)
const SWEEP_BYTES = 24 * 1024 * 1024; // e in un giro non più di così (le analisi già in cache non contano)
const SLOT_MS = 5 * 60000;           // il lavoro si conta a fette di 5 minuti con almeno una chiamata
const MIN_WORK_MS = 15 * 60000;      // le compattazioni per ora solo con almeno un quarto d'ora di lavoro
// una lettura pesante: la sua quota dell'input dell'agente (sommato su tutte le sue chiamate) e l'affitto minimo
const HEAVY = { file: { share: 0.2, rent: 50000 }, tool: { share: 0.4, rent: 100000 }, minCalls: 5 };
const HEAVY_SKIP_TOOLS = new Set(['Agent', '?', '']); // le lettere dei sottoagenti non sono letture
const MAX_SESSIONS = 500;            // le sessioni ricordate in memoria (le più vecchie si dimenticano: il segno è nello storico)

const r0 = x => Math.round(x || 0);
const r2 = x => Math.round((x || 0) * 100) / 100;
// la chiave di uno strumento in `tools`: lo store non vuole "." né "$" nei nomi dei campi
const toolField = k => String(k || '?').replace(/[.$]/g, '_').slice(0, 120) || '?';

class ParcelHistory {
  // history: lo storico (queue, setParcelStats, store, keys); parcels: il servizio del pacco (files, analysisOf, row)
  // learn(cwd, cases): il Libro impara (null: non impara); nameOf(s, aid): come si chiama l'agente in ufficio
  constructor({ history, parcels, clock = Date.now, learn = null, nameOf = null, log = () => {} } = {}) {
    this.history = history;
    this.parcels = parcels;
    this.clock = clock;
    this.learn = learn;
    this.nameOf = nameOf || ((s, aid) => aid);
    this.log = log;
    this.sessions = new Map(); // id → { at, activity, held, final, agents: Map(aid → { n, stamp, at }), sums, slots, heavy: Set }
    this.saidBig = new Set();  // i file troppo grandi già detti nel registro (una volta)
  }

  // la memoria di una sessione, la prima volta dallo storico: l'ultima chiamata scritta per agente e le somme
  rec(sid) {
    let r = this.sessions.get(sid);
    if (r) { this.sessions.delete(sid); this.sessions.set(sid, r); return r; }
    r = { at: 0, activity: null, held: false, final: false, agents: new Map(), sums: emptySums(), slots: new Set(), heavy: new Set() };
    try {
      for (const d of this.history.store.collection('parcels').find({ session: sid }, { fields: ['agent', 'n', 't', 'total', 'input', 'compact'] })) {
        const ag = this.agent(r, d.agent || 'main');
        if (Number(d.n) > ag.n) ag.n = Number(d.n);
        addSums(r, d);
      }
    } catch (e) { this.log('pacco: non riesco a leggere lo storico (' + (e && e.message || e) + ')'); }
    this.sessions.set(sid, r);
    while (this.sessions.size > MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value);
    return r;
  }
  agent(r, aid) { let a = r.agents.get(aid); if (!a) { a = { n: 0, stamp: null, at: 0 }; r.agents.set(aid, a); } return a; }

  // un giro: le sessioni vere che si sono mosse (o appena finite). Restituisce quanto ha fatto
  sweep(state, { now = this.clock() } = {}) {
    const out = { sessions: 0, files: 0, docs: 0, cases: 0 };
    if (!state || !state.sessions || !this.history || !this.parcels) return out;
    let budget = SWEEP_BYTES;
    for (const s of state.sessions.values()) {
      if (!s || s.demo || !s.cwd || typeof s.id !== 'string') continue;
      const r = this.rec(s.id);
      if (r.final && !s.ended) r.final = false; // la sessione è ripresa
      if (r.final) continue;
      const ending = !!s.ended;
      if (!ending && now - r.at < SWEEP_MS) continue;
      if (!ending && !r.held && r.activity === s.lastActivity && r.at) continue; // ferma: niente di nuovo
      if (budget <= 0) break;
      const res = this.sweepSession(s, r, { now, ending, budget });
      budget -= res.bytes;
      out.sessions++; out.files += res.files; out.docs += res.docs; out.cases += res.cases;
      r.at = now; r.activity = s.lastActivity;
      if (ending && res.complete) r.final = true;
      try { this.history.setParcelStats(s.id, statsOf(r)); } catch {}
    }
    if (budget > 0) { try { out.restaled = this.restale({ budget }); } catch (e) { this.log('pacco: storico non rifatto (' + (e && e.message || e) + ')'); } }
    return out;
  }

  // 2.19.3: le chiamate scritte prima della 2.19.2 contano i messaggi degli altri agenti (compagni di un team,
  // SendMessage, altre sessioni) come "il tuo prompt", e non hanno la chiave input['agent-mail']. A ogni giro, se avanza
  // tempo, si prende UNA sessione con chiamate così (in ordine di _id, con un segno che va avanti), si rianalizza il
  // suo transcript e si riscrivono le sue chiamate con lo stesso _id; poi si rifanno i suoi numeri nel riassunto.
  // Una chiamata si riscrive solo se il suo totale misurato è lo stesso (i numeri delle chiamate possono essere
  // cambiati fra le versioni); le altre, e quelle di una sessione il cui transcript non c'è più o è troppo grande,
  // tengono i numeri vecchi con agent-mail a 0, così non si cercano più. Restituisce la sessione rifatta, o null
  restale({ budget = SWEEP_BYTES } = {}) {
    if (this.restaleDone) return null;
    const coll = this.history.store.collection('parcels');
    const from = this.restaleFrom || '';
    const first = coll.find({ _id: { $gt: from }, 'input.agent-mail': { $exists: false } }, { sort: { _id: 1 }, limit: 1, fields: ['session'] })[0];
    if (!first) { this.restaleDone = true; return null; }
    const sid = String(first.session || '');
    const old = coll.find({ session: sid });
    // il segno: dopo l'ultimo _id di questa sessione (gli _id cominciano con "<sessione>:")
    this.restaleFrom = sid + ':￿';
    let f = null;
    try { f = this.parcels.files(sid); } catch {}
    const byId = new Map(old.map(d => [d._id, d]));
    const fresh = new Map();
    let bytes = 0;
    if (f) {
      const list = [{ aid: 'main', file: f.main, sub: null }, ...f.subs.map(x => ({ aid: x.aid, file: x.path, sub: x }))];
      for (const it of list) {
        let size = 0;
        try { size = fs.statSync(it.file).size; } catch { continue; }
        if (size > MAX_BYTES || bytes + size > budget) continue;
        let an = null;
        try { an = this.parcels.analysisOf({ f, file: it.file, sub: it.sub }); } catch {}
        bytes += size;
        if (!an || an.S.truncated) continue;
        for (const c of an.A.calls) {
          const prev = byId.get(`${sid}:${it.aid}:${c.n}`);
          if (!prev || r0(c.total) !== Number(prev.total)) continue;
          const doc = this.docOf(sid, it.aid, prev.project, c, prev.subscription, prev.t);
          doc.t = prev.t; // l'ora scritta allora resta
          fresh.set(doc._id, doc);
        }
      }
    }
    const docs = old.map(d => fresh.get(d._id) || { ...d, input: { ...d.input, 'agent-mail': 0 } });
    for (const d of docs) this.history.queue('parcels', d);
    // scritti subito: la memoria della sessione (rec) si rilegge dallo storico
    try { this.history.flush(); } catch {}
    // i numeri della sessione nel riassunto: rifatti da tutte le sue chiamate (anche se la sessione non è più in ufficio)
    const r = { sums: emptySums(), slots: new Set() };
    for (const d of docs) addSums(r, d);
    const stats = statsOf(r);
    try {
      this.history.setParcelStats(sid, stats);
      if (this.history.store.collection('sessions').get(sid)) this.history.queue('sessions', { _id: sid, ...stats }, { merge: true });
    } catch {}
    this.sessions.delete(sid); // la memoria della sessione si rilegge dallo storico rifatto
    return { session: sid, calls: docs.length, rewritten: fresh.size, bytes };
  }

  sweepSession(s, r, { now, ending, budget }) {
    const res = { files: 0, docs: 0, cases: 0, bytes: 0, complete: true };
    let f = null;
    try { f = this.parcels.files(s.id); } catch {}
    if (!f) return res;
    const project = this.history.keys.keyNow(s.cwd);
    const subscription = (() => { try { return !!this.parcels.subscription(); } catch { return true; } })();
    const list = [{ aid: 'main', file: f.main, sub: null }, ...f.subs.map(x => ({ aid: x.aid, file: x.path, sub: x }))];
    r.held = false;
    const cases = [];
    for (const it of list) {
      const ag = this.agent(r, it.aid);
      const st = stamp(it.file);
      if (!st) continue;
      const stAgent = it.aid === 'main' ? s.main : (s.subs && s.subs.get(it.aid));
      const done = ending || !!(stAgent && it.aid !== 'main' && stAgent.finished);
      if (ag.stamp === st && !(done && !ag.done)) continue; // il file non è cambiato dall'ultima scrittura completa
      let size = 0;
      try { size = fs.statSync(it.file).size; } catch { continue; }
      if (size > MAX_BYTES) {
        if (!this.saidBig.has(it.file)) { if (this.saidBig.size > 1000) this.saidBig.clear(); this.saidBig.add(it.file); this.log(`pacco: un transcript di ${Math.round(size / 1048576)} MB non entra nello storico (oltre ${MAX_BYTES / 1048576} MB)`); }
        continue;
      }
      if (size > BIG_BYTES && !done && now - ag.at < BIG_MS) { r.held = true; continue; }
      const hit = this.parcels.cache && this.parcels.cache.get(it.file);
      const cost = hit && hit.stamp === st ? 0 : size;
      if (cost && cost > budget - res.bytes && res.files) { res.complete = false; r.held = true; break; } // il resto al prossimo giro
      let an = null;
      try { an = this.parcels.analysisOf({ f, file: it.file, sub: it.sub }); } catch (e) { this.log('pacco: analisi non riuscita (' + (e && e.message || e) + ')'); }
      res.bytes += cost; res.files++; ag.at = now;
      if (!an) continue;
      // oltre il tetto delle chiamate (calls.js, MAX_CALLS) i numeri delle chiamate scivolano: niente scritture
      if (an.S.truncated) { ag.stamp = an.stamp; continue; }
      const calls = an.A.calls;
      let held = false;
      for (let k = 0; k < calls.length; k++) {
        const c = calls[k];
        if (c.n <= ag.n) continue;
        // l'ultima chiamata può essere ancora in corso: si aspetta la prossima, la fine, o HOLD_MS
        if (k === calls.length - 1 && !done && now - (c.t || 0) < HOLD_MS) { held = true; break; }
        const doc = this.docOf(s.id, it.aid, project, c, subscription, now);
        this.history.queue('parcels', doc);
        addSums(r, doc);
        ag.n = c.n;
        res.docs++;
      }
      // il segno è quello dell'analisi: se la LRU del servizio ne aveva una di pochi secondi prima (STALE_MS), il file è
      // già andato avanti e il resto si scrive al prossimo giro (la sessione non si chiude finché non è tutto)
      const behind = an.stamp !== st;
      if (held || behind) { r.held = true; if (behind) res.complete = false; }
      if (!held) ag.stamp = an.stamp;
      if (done && !held && !behind) {
        ag.done = true;
        for (const c of this.heavyCases(s, r, it.aid, an, now)) cases.push(c);
      }
    }
    if (cases.length && this.learn) {
      try { this.learn(s.cwd, cases); } catch (e) { this.log('pacco: il Libro non ha imparato (' + (e && e.message || e) + ')'); }
    }
    res.cases = cases.length;
    return res;
  }

  // il documento di una chiamata: esattamente i campi dichiarati in store/collections.js, solo numeri
  docOf(sid, aid, project, c, subscription, now) {
    const row = this.parcels.row(c);
    const tools = {};
    for (const [k, v] of Object.entries(row.tools || {})) { const f = toolField(k); tools[f] = (tools[f] || 0) + v; }
    return {
      _id: `${sid}:${aid}:${c.n}`, project, t: c.t || now,
      session: sid, agent: aid, model: String(c.model || '').replace(/[\r\n]+/g, ' ').slice(0, 100), n: c.n,
      total: r0(row.total), output: r0(row.output),
      cache: { read: r0(row.cache.read), write: r0(row.cache.write), fresh: r0(row.cache.fresh) },
      input: { ...row.input }, tools, out: { ...row.out },
      cost: Number.isFinite(row.cost) ? row.cost : 0, subscription: !!subscription, compact: !!row.compact, sidechain: aid !== 'main',
    };
  }

  // i casi di una lettura pesante per un agente: un caso per sessione e per chiave, solo numeri come prova
  heavyCases(s, r, aid, an, now) {
    const { S, A } = an;
    if (A.calls.length < HEAVY.minCalls) return [];
    const all = A.calls.reduce((x, c) => x + c.total, 0);
    if (!all) return [];
    const by = new Map();
    for (const [bix, rent] of A.rent) {
      const b = S.blocks[bix];
      if (!b || b.cat !== 'tool-results') continue;
      const key = heavyKey(b);
      if (!key) continue;
      const x = by.get(key) || { rent: 0, big: 0, first: Infinity, file: HEAVY_FILE_TOOLS.includes(b.tool) };
      x.rent += rent.read + rent.write + rent.fresh;
      x.big = Math.max(x.big, b.tokens || 0);
      x.first = Math.min(x.first, rent.first || Infinity);
      by.set(key, x);
    }
    const out = [];
    let name = aid;
    try { name = this.nameOf(s, aid) || aid; } catch {}
    for (const [key, x] of by) {
      const lim = x.file ? HEAVY.file : HEAVY.tool, share = x.rent / all;
      if (share < lim.share || x.rent < lim.rent || r.heavy.has(key)) continue;
      r.heavy.add(key);
      const c = Number.isFinite(x.first) ? A.calls[x.first - 1] : null;
      out.push({ kind: 'heavy-read', key, sid: s.id, t: (c && c.t) || now, agent: String(name).slice(0, 80), excerpt: `${Math.round(share * 100)}% · ${Math.max(1, Math.round(x.big / 1000))}k` });
    }
    return out;
  }
}

// la chiave di una lettura pesante: "Read <nome del file>" per le letture di file (dal'etichetta del blocco, che ha
// già il solo nome del file quando il percorso non ha spazi), altrimenti il tipo di strumento ("Bash", "MCP github")
function heavyKey(b) {
  const tool = String(b.tool || '');
  if (HEAVY_FILE_TOOLS.includes(tool)) {
    const label = String(b.label || ''), pre = tool + ' ';
    if (!label.startsWith(pre)) return null;
    const rest = label.slice(pre.length);
    if (!rest || rest.length >= 60) return null; // l'etichetta può essere tagliata: il nome non sarebbe sicuro
    const name = rest.split(/[\\/]/).pop();
    return name ? tool + ' ' + name : null;
  }
  return HEAVY_SKIP_TOOLS.has(tool) ? null : tool;
}

function emptySums() { return { total: 0, fixed: 0, tools: 0, rent: 0, mainTotal: 0, mainPrompt: 0, compact: 0 }; }
function addSums(r, d) {
  const x = r.sums, i = d.input || {};
  const total = Number(d.total) || 0;
  x.total += total;
  x.fixed += Number(i.fixed) || 0;
  x.tools += Number(i['tool-results']) || 0;
  // l'affitto: tutto quello che viaggia di chiamata in chiamata tranne la parte fissa e la memoria
  for (const [k, v] of Object.entries(i)) if (k !== 'fixed' && k !== 'memory') x.rent += Number(v) || 0;
  if ((d.agent || 'main') === 'main') { x.mainTotal += total; x.mainPrompt += Number(i['your-prompt']) || 0; }
  if (d.compact) x.compact++;
  if (Number.isFinite(d.t) && d.t > 0) r.slots.add(Math.floor(d.t / SLOT_MS));
}
// i numeri per sessione (i campi del riassunto, history-query.js PARCEL_METRICS)
function statsOf(r) {
  const x = r.sums, out = {};
  if (!x.total) return out;
  out.fixed_share = r2(100 * x.fixed / x.total);
  out.tool_results_share = r2(100 * x.tools / x.total);
  out.context_rent = r0(x.rent);
  const work = r.slots.size * SLOT_MS;
  if (work >= MIN_WORK_MS) out.compactions_per_hour = r2(x.compact / (work / 3600000));
  if (x.mainTotal) out.prompt_share = r2(100 * x.mainPrompt / x.mainTotal);
  return out;
}

module.exports = { ParcelHistory, statsOf, heavyKey, toolField, SWEEP_MS, HOLD_MS, BIG_BYTES, BIG_MS, MAX_BYTES, SWEEP_BYTES, SLOT_MS, MIN_WORK_MS, HEAVY };
