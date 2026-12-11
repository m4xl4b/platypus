'use strict';
// L'impronta di una sessione (2.21, K1), strato CONTEXT: che cosa ha visto il modello (C1–C10 di
// docs/plans/comparison-features.md). Quasi tutti i numeri sono quelli del pacco (2.19): si riusano scan e analyse di
// parcel/calls.js (come fa Parcels.analysis, con le chiamate copiate di un fork e di una sessione ripresa già escluse)
// e le somme di parcel/history.js (fette di lavoro da 5 minuti). Qui, riga per riga, si raccolgono solo le cose che il
// pacco non tiene: i file di memoria (dall'intestazione "Contents of <percorso>"), le chiamate Skill, le compattazioni,
// le forme della richiesta e gli strumenti differiti.
//
// Si calcola in end(), dai file della sessione (principale + sottoagenti). Dove una caratteristica è della sessione
// intera (C1, C4, C5, C8, C9, C10) contano le chiamate di tutti gli agenti, come le somme dello storico; il riempimento
// (C7) è della finestra del capo, quindi solo del transcript principale. Le compattazioni (C6) sono di tutti i file.
//
// PRIVACY. Esce solo: numeri, flag, valori di elenchi chiusi, nomi (isName), percorsi RELATIVI al progetto per i file di
// memoria dentro il progetto, e hash HMAC. Un file di memoria fuori dal progetto ha un ruolo e l'hash del percorso,
// mai il nome. Il testo di una memoria, di una skill, di un risultato non si tiene mai: si conta o si manda in hash.
//
// C11 (K7, regole 1–2 dello statistico, .review/2.21/statistician-k7-2026-12-11.md): quanto pesa ogni strato, dalla
// stessa analisi del pacco (nessuna lettura in più, mai dalla collezione `parcels`). La PREPARAZIONE si misura sulla
// prima chiamata del capo (fixed0, memory0, servers0: quello che ogni chiamata porta per come è stata preparata, qualunque
// sia il numero di chiamate); l'ANDAMENTO è della sessione intera, di tutti gli agenti (carried, produced, costBy,
// fixedGrowth): i token portati per chiamata crescono con la storia, quindi una media per chiamata seguirebbe la
// lunghezza della sessione (CMP-STAT-32). I token e i soldi restano separati: costBy è in dollari e porta la cache.

const fs = require('fs');
const path = require('path');
const { Parcels } = require('../parcel');
const calls = require('../parcel/calls');
const wire = require('../parcel/wire');
const history = require('../parcel/history');
const models = require('../models');
const { feat, none, M, D, E, isName, nameOr, closedName, hmac, isRecord, textOf } = require('./common');
const { defined } = require('./defined');

const LAYER = 'context';
const IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11'];

const MEMORY_TYPES = new Set(['instructions', 'memory', 'nested_memory']);
const MAX_FILES = 100;            // i file di memoria tenuti (CMP-PRIV-1: elenchi sotto i 200 della guardia)
const MAX_GROUPS = 100;           // i gruppi di strumenti tenuti
const MAX_SKILLS = 100;
const MAX_SET = 20000;            // un tetto agli insiemi che crescono con la sessione
const MAX_DISK = 2 * 1024 * 1024; // un file di memoria su disco più grande non si legge
const MAX_SHAPES = 64;            // le forme del capo tenute (solo lunghezze) per C11
const MAX_SERVERS = 100;          // i server MCP tenuti in C11.servers0 (come H3)
// C11: i gruppi dell'ingresso (regola 1.2): le dodici categorie del pacco in cinque
const GROUPS = ['fixed', 'memory', 'toolResults', 'prompt', 'other'];
const GROUP_OF = { fixed: 'fixed', memory: 'memory', 'tool-results': 'toolResults', 'your-prompt': 'prompt' };
// le parole della persona solo nel file del capo: nel file di un sottoagente la prima riga utente è il compito che gli dà il
// capo (il pacco la mette in your-prompt, senza origin), e va nel resto (CMP-PARCEL-1)
const groupOf = (k, isMain) => (k === 'your-prompt' && !isMain ? 'other' : GROUP_OF[k] || 'other');
const MCP_RE = /^mcp__(.+?)__(.+)$/; // come H3 (compare/harness.js)
const groupZero = () => Object.fromEntries(GROUPS.map(g => [g, 0]));
// l'intestazione di un file di memoria nel testo che parte: "Contents of <percorso assoluto>[ (descrizione)]:" da sola su una riga
const HEADER = /^[ \t]*Contents of ([^\n]{1,400}?)(?: \([^)\n]{0,200}\))?:[ \t]*\r?$/gm;

const r4 = x => Math.round(x * 10000) / 10000;
const r2 = x => Math.round(x * 100) / 100;
const r0 = x => Math.round(x || 0);

// ---------------------------------------------------------------- i file di memoria
// il testo di un allegato di memoria che parte davvero: rendered (2.1.3xx) oppure attachment.content (versioni vecchie);
// una lista di testi (un file per voce)
function memoryTexts(o) {
  if (Array.isArray(o.rendered)) {
    return o.rendered.map(x => (x && typeof x.content === 'string' ? x.content : x && Array.isArray(x.content) ? textOf(x.content) : '')).filter(Boolean);
  }
  const at = o.attachment;
  const c = at && at.content;
  if (typeof c === 'string') return [c];
  if (Array.isArray(c)) return c.filter(x => typeof x === 'string');
  return [];
}
// un testo → i file che porta: [{ abs, text }]; senza intestazione un file solo con abs null
function splitMemory(text) {
  const t = String(text || '');
  const heads = [...t.matchAll(HEADER)];
  if (!heads.length) return t.trim() ? [{ abs: null, text: t.trim() }] : [];
  return heads.map((m, i) => {
    const from = m.index + m[0].length, to = i + 1 < heads.length ? heads[i + 1].index : t.length;
    return { abs: m[1].trim(), text: t.slice(from, to).replace(/\s*<\/system-reminder>\s*$/, '').trim() };
  });
}
const slash = p => String(p).replace(/\\/g, '/');
const isWinPath = p => /^[A-Za-z]:\//.test(p);
// il percorso relativo di p dentro root (entrambi con le barre diritte), '' se è la cartella stessa, null se è fuori.
// Con un percorso Windows le maiuscole non contano
function under(p, root) {
  if (!root) return null;
  const r = root.replace(/\/+$/, '');
  if (!r) return null;
  const ci = isWinPath(r) || isWinPath(p);
  const a = ci ? p.toLowerCase() : p, b = ci ? r.toLowerCase() : r;
  if (a === b) return '';
  return a.startsWith(b + '/') ? p.slice(r.length + 1) : null;
}
// dove sta un file di memoria: dentro il progetto → percorso relativo; fuori → ruolo (mai il nome)
function classify(abs, cwd, home) {
  const p = slash(abs);
  const cwdN = cwd ? slash(cwd) : '', homeN = home ? slash(home) : '';
  const base = p.split('/').pop();
  const local = /^CLAUDE\.local\.md$/i.test(base);
  const rel = under(p, cwdN);
  // il percorso relativo si tiene solo se è fatto di caratteri da nome (niente spazi, @, ..): un nome di file può
  // portare un nome di persona (CMP-PRIV-10); altrimenti ruolo e hash, come fuori dal progetto
  if (rel && /^[A-Za-z0-9_./-]{1,100}$/.test(rel) && !/(^|\/)\.\.(\/|$)/.test(rel)) return { inside: true, rel, role: local ? 'project-local' : 'project' };
  if (rel) return { inside: false, role: local ? 'project-local' : 'project' };
  if (local) return { inside: false, role: 'project-local' };
  // la memoria automatica: una cartella "memory" nella cartella di configurazione (<config>/projects/<progetto>/memory/…)
  const relHome = under(p, homeN);
  if (relHome != null && /(^|\/)memory\//.test(relHome)) return { inside: false, role: 'auto-memory' };
  if (relHome == null && /\/\.claude\/projects\/[^/]+\/memory\//.test(p)) return { inside: false, role: 'auto-memory' };
  if (relHome != null || /\/\.claude\/CLAUDE\.md$/.test(p)) return { inside: false, role: 'user' };
  return { inside: false, role: 'other' };
}

// ---------------------------------------------------------------- strumenti differiti
// i nomi di una deltas: addedNames (2.1.3xx) o le righe di nomi del testo (dopo l'intestazione)
function deferredNames(o) {
  const at = o.attachment || {};
  const out = [];
  if (Array.isArray(at.addedNames)) { for (const n of at.addedNames) if (typeof n === 'string') out.push(n); return out; }
  const texts = Array.isArray(o.rendered) ? memoryTexts(o) : Array.isArray(at.content) ? at.content.filter(x => typeof x === 'string') : typeof at.content === 'string' ? [at.content] : [];
  for (const t of texts) for (const l of t.split(/\r?\n/)) { const s = l.trim(); if (/^[A-Za-z0-9_.:-]{2,120}$/.test(s)) out.push(s); }
  return out;
}

function create(ctx) {
  const own = ctx.files && ctx.files.main ? path.basename(ctx.files.main, '.jsonl') : '';
  const mem = [];                    // { aid, r, abs, chars, lines, hash }
  const renderedIn = new Set();      // gli aid con qualche riga `rendered` (2.1.3xx): un allegato senza non è partito
  let anyRendered = false;
  let listingChars = null;
  const deferred = new Set();
  const skillUse = new Map();        // tool_use id → { name, sid }
  const errIds = new Set();          // tool_use id dei risultati con is_error
  const compacts = [];               // { sid, trigger, pre }
  const shapes = new Set();          // gli shapeHash distinti
  const shapeOf = new Map();         // `${aid}|${message.id}` → shapeHash della richiesta
  const curShape = new Map();        // aid → ultimo shapeHash visto
  let sawOwn = false;                // una riga del principale col sessionId del file: sessione ripresa se ci sono anche righe di altre
  const seenIds = new Set();
  const mainShapes = new Map();      // C11: shapeHash → { sys, tools } delle forme del capo (solo caratteri per server), la prima a ''

  function line(o, at) {
    try { lineOf(o, at); } catch { /* una riga strana non rompe lo strato */ }
  }
  function lineOf(o, at) {
    if (!isRecord(o)) return;
    const aid = at && at.aid ? at.aid : 'main';
    const type = o.type;
    if (type === 'api-request-shape' || type === 'api-request') {
      if (type === 'api-request-shape' && aid === 'main' && isRecord(o.shape) && mainShapes.size < MAX_SHAPES) {
        const h = typeof o.shapeHash === 'string' ? o.shapeHash : '';
        if (!mainShapes.size || (h && !mainShapes.has(h))) {
          const sc = shapeChars(o.shape);
          if (!mainShapes.size) mainShapes.set('', sc);
          if (h && !mainShapes.has(h)) mainShapes.set(h, sc);
        }
      }
      if (typeof o.shapeHash === 'string' && /^[0-9a-f]{8,64}$/i.test(o.shapeHash)) {
        if (shapes.size < MAX_SET) shapes.add(o.shapeHash);
        curShape.set(aid, o.shapeHash);
      }
      return;
    }
    if (type === 'attachment') {
      const a = isRecord(o.attachment) ? o.attachment : null;
      if (Array.isArray(o.rendered)) { renderedIn.add(aid); anyRendered = true; }
      if (!a) return;
      const r = Array.isArray(o.rendered);
      if (MEMORY_TYPES.has(a.type)) {
        for (const t of memoryTexts(o)) for (const f of splitMemory(t)) {
          if (mem.length >= MAX_SET) break;
          mem.push({ aid, r, abs: f.abs, chars: f.text.length, lines: f.text ? f.text.split('\n').length : 0, hash: hmac(ctx.secret, f.text) });
        }
      } else if (a.type === 'skill_listing') {
        const t = memoryTexts(o).join('\n');
        if (t) listingChars = Math.max(listingChars || 0, t.length);
      } else if (a.type === 'deferred_tools_delta') {
        for (const n of deferredNames(o)) if (deferred.size < MAX_SET) deferred.add(n);
      }
      return;
    }
    if (type === 'system') {
      if (o.subtype === 'compact_boundary') {
        const cm = isRecord(o.compactMetadata) ? o.compactMetadata : {};
        const pre = Number(cm.preTokens);
        compacts.push({ sid: typeof o.sessionId === 'string' ? o.sessionId : '', trigger: cm.trigger === 'auto' || cm.trigger === 'manual' ? cm.trigger : null, pre: Number.isFinite(pre) && pre > 0 ? pre : null });
      }
      return;
    }
    const msg = isRecord(o.message) ? o.message : null;
    if (!msg) return;
    if (type === 'assistant') {
      if (aid === 'main' && own && o.sessionId === own) sawOwn = true;
      const id = typeof msg.id === 'string' ? msg.id : null;
      if (id && curShape.has(aid)) { const k = aid + '|' + id; if (!shapeOf.has(k) && shapeOf.size < MAX_SET * 5) shapeOf.set(k, curShape.get(aid)); }
      if (Array.isArray(msg.content)) for (const b of msg.content) {
        if (!isRecord(b) || b.type !== 'tool_use' || b.name !== 'Skill' || typeof b.id !== 'string') continue;
        if (seenIds.has(b.id) || skillUse.size >= MAX_SET) continue; // una chiamata copiata in un fork è la stessa
        seenIds.add(b.id);
        const inp = isRecord(b.input) ? b.input : {};
        const raw = typeof inp.skill === 'string' ? inp.skill : typeof inp.command === 'string' ? inp.command : '';
        skillUse.set(b.id, { name: raw.trim().replace(/^\//, ''), sid: typeof o.sessionId === 'string' ? o.sessionId : '' });
      }
      return;
    }
    if (type === 'user' && Array.isArray(msg.content)) {
      for (const b of msg.content) if (isRecord(b) && b.type === 'tool_result' && b.is_error === true && typeof b.tool_use_id === 'string' && errIds.size < MAX_SET) errIds.add(b.tool_use_id);
    }
  }

  // ---------------------------------------------------------------- end
  function end() {
    const out = {};
    const put = (id, fn) => { try { out[id] = fn(); } catch { out[id] = none('error'); } };
    let A = null;
    try { A = aggregate(ctx, shapeOf); } catch { A = null; }
    const resumed = sawOwn;
    const mine = sid => !resumed || !sid || sid === own; // le righe copiate da una sessione più vecchia non sono di questa

    // Il marcatore di un esperimento ([platypus-exp: …]) resta nelle stime del pacco: C1, C5 e la quota "your-prompt" di C8
    // contano anche i suoi caratteri (qualche token). Sono stime di comportamento, fuori dalla preparazione: la pulizia di
    // un esperimento non le guarda (CMP-EXP-4). Il livello prompt invece lo toglie (CMP-PRIV-6, prompt.js).
    put('C1', () => (!A || !A.calls ? none('not-applicable') : feat({ mean: r0(A.fixedSum / A.calls), max: r0(A.fixedMax), share: A.total ? r4(A.fixedSum / A.total) : 0 }, E)));
    put('C2', () => memoryFeature(ctx, mem, anyRendered, renderedIn));
    put('C3', () => skillFeature(ctx, skillUse, errIds, listingChars, mine));
    put('C4', () => (!A || !A.calls ? none('not-applicable') : groupsFeature(ctx, A)));
    put('C5', () => (!A || !A.calls ? none('not-applicable') : feat({ per100Calls: r0(A.rent / A.calls * 100), perBlock: A.blocks ? r0(A.rent / A.blocks) : 0 }, E)));
    put('C6', () => compactFeature(compacts.filter(c => mine(c.sid)), A));
    put('C7', () => (!A || !A.fill.length ? none('not-applicable') : fillFeature(A)));
    put('C8', () => (!A || !A.calls ? none('not-applicable') : feat(Object.fromEntries(calls.INPUT_CATS.map(k => [k, A.total ? r4(A.cat[k] / A.total) : 0])), E, { labels: Object.fromEntries(calls.INPUT_CATS.map(k => [k, E])) })));
    put('C9', () => (!A || !A.thinkCalls ? none('no-source') : feat(A.out ? r4(A.think / A.out) : 0, M)));
    put('C10', () => (!A || !A.calls ? none('not-applicable') : cacheFeature(A, shapes, deferred, anyRendered)));
    put('C11', () => (!A || !A.calls ? none('not-applicable') : layersFeature(ctx, A, mainShapes, shapeOf)));
    return out;
  }
  return { line, end };
}

// ---------------------------------------------------------------- C11: quanto pesa ogni strato (K7)
// Etichette (regola 1.3): calls, inputTotal e fixedChars0 misurati; il resto stimato (token di blocchi stimati, o
// caratteri ÷ 3 per i server). fixedChars0 e servers0 solo se il transcript registra la forma della richiesta del capo.
const r6 = x => Math.round((x || 0) * 1e6) / 1e6;
function layersFeature(ctx, A, mainShapes, shapeOf) {
  const v = { calls: A.calls };
  const labels = { calls: M };
  const missing = {};
  if (A.lead0) {
    v.fixed0 = r0(A.lead0.fixed); v.memory0 = r0(A.lead0.memory); v.fixedGrowth = r0(A.leadLast.fixed - A.lead0.fixed);
    labels.fixed0 = E; labels.memory0 = E; labels.fixedGrowth = E;
  } else { missing.fixed0 = missing.memory0 = missing.fixedGrowth = 'not-applicable'; } // il capo non ha chiamate (solo sottoagenti)
  // la forma della prima chiamata del capo (quella che le è legata, o la prima registrata)
  const sh = A.lead0 ? mainShapes.get(shapeOf.get('main|' + A.lead0.id) || '') || mainShapes.get('') : null;
  if (sh) {
    const g = wire.groupTools(sh.tools);
    v.fixedChars0 = sh.sys + g.chars; labels.fixedChars0 = M;
    // per server MCP, con il nome intero come H3 (wire.groupTools lo taglia a 60 caratteri: un nome lungo diventerebbe un
    // nome qui e un hash in H3, CMP-PARCEL-2); gli strumenti differiti non pesano (un server con solo quelli resta fuori)
    const chars = {};
    for (const t of sh.tools) { const mm = t.deferred ? null : MCP_RE.exec(t.name); if (mm) chars[mm[1]] = (chars[mm[1]] || 0) + t.chars; }
    const by = {};
    for (const [server, n] of Object.entries(chars)) if (n > 0) { const k = nameOr(ctx.secret, server, 'server'); by[k] = (by[k] || 0) + n; }
    for (const k of Object.keys(by)) by[k] = Math.round(by[k] / wire.FIXED_CPT);
    const keys = Object.keys(by).sort((a, b) => by[b] - by[a] || (a < b ? -1 : 1));
    v.servers0 = Object.fromEntries(keys.slice(0, MAX_SERVERS).map(k => [k, by[k]]));
    labels.servers0 = E;
  } else missing.fixedChars0 = missing.servers0 = 'no-source'; // Claude Code più vecchio: nessuna forma della richiesta
  v.carried = Object.fromEntries(GROUPS.map(k => [k, r0(A.carried[k])])); labels.carried = E;
  v.inputTotal = r0(A.total); labels.inputTotal = M;
  v.produced = { toolResults: r0(A.produced.toolResults), prompt: r0(A.produced.prompt) }; labels.produced = E;
  v.costBy = Object.fromEntries([...GROUPS, 'output'].map(k => [k, r6(A.costBy[k])])); labels.costBy = E;
  const extra = { labels };
  if (Object.keys(missing).length) extra.missing = missing;
  return feat(v, E, extra);
}

// ---------------------------------------------------------------- C11: la forma della richiesta, per server
// shape (api-request-shape) → { sys: caratteri del prompt di sistema, tools: [{ name, chars, deferred }] } come wire.js
// (nome, descrizione e schema di ogni strumento); niente testo, solo lunghezze e nomi degli strumenti
function shapeChars(shape) {
  let sys = 0;
  for (const x of Array.isArray(shape.system) ? shape.system : []) if (x && typeof x.text === 'string') sys += x.text.length;
  const tools = [];
  for (const t of (Array.isArray(shape.tools) ? shape.tools : []).slice(0, 2000)) {
    if (!isRecord(t)) continue;
    let chars = 0;
    try { chars = JSON.stringify({ name: t.name, description: t.description, input_schema: t.input_schema }).length; } catch {}
    tools.push({ name: String(t.name || '?').slice(0, 1000), chars, deferred: t.defer_loading === true });
  }
  return { sys, tools };
}

// ---------------------------------------------------------------- l'analisi del pacco, sommata sugli agenti
function aggregate(ctx, shapeOf) {
  const P = new Parcels({ locate: () => null });
  const A = {
    calls: 0, total: 0, fixedSum: 0, fixedMax: 0, cat: Object.fromEntries(calls.INPUT_CATS.map(k => [k, 0])), toolTokens: {}, toolResults: 0,
    rent: 0, blocks: 0, think: 0, thinkCalls: 0, out: 0, cr: 0, cw: 0, fresh: 0, fill: [], fillKnown: true, slots: new Set(), changes: [], hasShape: false,
    // C11 (K7): la prima e l'ultima chiamata del capo, e le somme di tutti gli agenti per gruppo
    lead0: null, leadLast: null, carried: groupZero(), costBy: { ...groupZero(), output: 0 }, produced: { toolResults: 0, prompt: 0 }, seenBlocks: new Set(),
  };
  const take = (aid, an, isMain) => {
    if (!an) return;
    const list = an.A.calls;
    if (isMain && list.length) {
      A.lead0 = { id: list[0].id, fixed: list[0].input.fixed, memory: list[0].input.memory };
      A.leadLast = { fixed: list[list.length - 1].input.fixed };
    }
    for (const c of list) {
      for (const k of calls.INPUT_CATS) A.carried[groupOf(k, isMain)] += c.input[k] || 0;
      for (const [k, v] of Object.entries(c.costBy || {})) A.costBy[k === 'output' ? 'output' : groupOf(k, isMain)] += v;
    }
    // quello che la sessione ha prodotto: ogni blocco una volta (anche se viaggia in cento chiamate, o è copiato nel file
    // di un fork con lo stesso uuid), solo i blocchi partiti in almeno una chiamata; non le righe copiate da una sessione
    // più vecchia in una sessione ripresa
    const S = an.S, cut = S.olderLines && S.olderLines.size ? Math.max(...S.olderLines) : -1;
    for (const [bix] of an.A.rent) {
      const b = an.A.blocks[bix];
      if (!b || b.a || b.line <= cut || (b.cat !== 'tool-results' && (b.cat !== 'your-prompt' || !isMain))) continue;
      const key = (S.lines[b.line] && S.lines[b.line].u) + '|' + b.bi;
      if (A.seenBlocks.has(key)) continue;
      if (A.seenBlocks.size < MAX_SET * 10) A.seenBlocks.add(key);
      A.produced[b.cat === 'tool-results' ? 'toolResults' : 'prompt'] += b.tokens;
    }
    for (const c of list) {
      A.calls++; A.total += c.total;
      A.fixedSum += c.input.fixed; A.fixedMax = Math.max(A.fixedMax, c.input.fixed);
      for (const k of calls.INPUT_CATS) A.cat[k] += c.input[k] || 0;
      A.toolResults += c.input['tool-results'] || 0;
      for (const [t, v] of Object.entries(c.tools || {})) A.toolTokens[t] = (A.toolTokens[t] || 0) + v;
      A.cr += c.u.cr; A.cw += c.u.cw; A.fresh += c.u.in;
      if (c.u.think != null) { A.thinkCalls++; A.think += Math.min(c.u.out, c.u.think); A.out += c.u.out; }
      if (c.t) A.slots.add(Math.floor(c.t / history.SLOT_MS));
    }
    for (const r of an.A.rent.values()) { A.rent += r.read + r.write + r.fresh; A.blocks++; }
    // la forma della richiesta di ogni chiamata: un cambio rispetto alla chiamata prima dello stesso agente
    let prev;
    for (const c of list) {
      const sh = shapeOf.get(aid + '|' + c.id);
      if (sh) A.hasShape = true;
      if (sh && prev && sh !== prev) A.changes.push(c.u.cw);
      if (sh) prev = sh;
    }
    if (isMain) {
      const seen = {};
      for (const c of list) seen[c.model] = Math.max(seen[c.model] || 0, c.total);
      for (const c of list) {
        const info = models.info(c.model);
        if (!(info && info.ctx1m)) A.fillKnown = false;
        const lim = models.contextLimit(c.model, seen[c.model]);
        A.fill.push(c.total / lim);
      }
    }
  };
  const main = P.analysisOf({ f: ctx.files, file: ctx.files.main, sub: null });
  take('main', main, true);
  for (const s of ctx.files.subs || []) {
    let an = null;
    try { an = P.subAnalysis(ctx.files, s.path, main); } catch { an = null; }
    take(s.aid, an, false);
  }
  return A;
}

// ---------------------------------------------------------------- le caratteristiche
function memoryFeature(ctx, mem, anyRendered, renderedIn) {
  // dalle versioni con `rendered`, un allegato senza non è partito
  const sent = mem.filter(m => m.r || !renderedIn.has(m.aid));
  const byKey = new Map();
  for (const m of sent) {
    const key = m.abs ? slash(m.abs) : 'hash:' + m.hash;
    const e = byKey.get(key);
    if (e) { e.sends++; e.chars = m.chars; e.lines = m.lines; e.hash = m.hash; } // di nuovo lo stesso file: si contano gli invii
    else byKey.set(key, { abs: m.abs, chars: m.chars, lines: m.lines, hash: m.hash, sends: 1 });
  }
  let disk = false;
  if (!byKey.size && !anyRendered) {
    // versioni vecchie, senza allegati di memoria: solo come ripiego i file che Claude Code carica di sicuro (stima)
    for (const abs of diskFiles(ctx)) {
      try {
        const st = fs.statSync(abs);
        if (!st.isFile() || st.size > MAX_DISK) continue;
        const text = fs.readFileSync(abs, 'utf8').trim();
        byKey.set(slash(abs), { abs, chars: text.length, lines: text ? text.split('\n').length : 0, hash: hmac(ctx.secret, text), sends: 0 });
        disk = true;
      } catch { /* il file non c'è */ }
    }
    if (!byKey.size) return none('no-source');
  }
  const all = [...byKey.values()].map(e => {
    if (!e.abs) return { path: null, role: 'unknown', pathHash: null, chars: e.chars, lines: e.lines, hash: e.hash, sends: e.sends };
    const c = classify(e.abs, ctx.cwd, ctx.home);
    return { path: c.inside ? c.rel : null, role: c.role, pathHash: c.inside ? null : hmac(ctx.secret, slash(e.abs)), chars: e.chars, lines: e.lines, hash: e.hash, sends: e.sends };
  });
  // i più grandi per primi, poi per percorso o hash, così l'ordine non dipende dal transcript
  all.sort((a, b) => b.chars - a.chars || String(a.path || a.pathHash || a.hash).localeCompare(String(b.path || b.pathHash || b.hash)));
  const more = Math.max(0, all.length - MAX_FILES);
  if (disk) for (const e of all) delete e.sends;
  return feat(all.slice(0, MAX_FILES), disk ? E : M, more ? { more } : null);
}
function diskFiles(ctx) {
  const out = [];
  if (ctx.cwd) for (const f of ['CLAUDE.md', 'CLAUDE.local.md', path.join('.claude', 'CLAUDE.md')]) out.push(path.join(ctx.cwd, f));
  if (ctx.home) out.push(path.join(ctx.home, 'CLAUDE.md'));
  return out;
}

function skillFeature(ctx, uses, errIds, listingChars, mine) {
  let known = null, plugins = null;
  const by = {};
  let n = 0;
  for (const [id, u] of uses) {
    if (!mine(u.sid)) continue;
    if (!known) { const d = defined(ctx); known = d.knownSkills; plugins = d.plugins; }
    let name = closedName(u.name, known);
    // un nome plugin:skill la cui chiamata è riuscita si tiene solo se il plugin è installato (CMP-PRIV-12)
    const m = name === 'other' && isName(u.name) ? /^([A-Za-z0-9_.-]+):[A-Za-z0-9_.-]+$/.exec(u.name) : null;
    if (m && plugins.has(m[1]) && !errIds.has(id)) name = u.name;
    by[name] = (by[name] || 0) + 1; n++;
  }
  const keys = Object.keys(by).sort((a, b) => by[b] - by[a] || a.localeCompare(b));
  const kept = {};
  for (const k of keys.slice(0, MAX_SKILLS - 1)) kept[k] = by[k];
  const rest = keys.slice(MAX_SKILLS - 1).reduce((s, k) => s + by[k], 0);
  if (rest) kept.other = (kept.other || 0) + rest;
  const value = { calls: n, by: kept };
  if (listingChars != null) value.listingChars = listingChars;
  return feat(value, M);
}

function groupsFeature(ctx, A) {
  const tokens = {};
  for (const [k, v] of Object.entries(A.toolTokens)) {
    // toolKey dà "MCP <server>" con uno spazio: la chiave si ricostruisce come mcp:<server>, col server controllato
    const g = k.startsWith('MCP ') ? 'mcp:' + nameOr(ctx.secret, k.slice(4), 'server') : k === '?' ? 'unknown' : nameOr(ctx.secret, k, 'tool');
    tokens[g] = (tokens[g] || 0) + v;
  }
  const keys = Object.keys(tokens).sort((a, b) => tokens[b] - tokens[a] || a.localeCompare(b));
  const out = {};
  for (const k of keys.slice(0, MAX_GROUPS - 1)) out[k] = r0(tokens[k]);
  const rest = keys.slice(MAX_GROUPS - 1).reduce((s, k) => s + tokens[k], 0);
  if (rest) out.other = r0(rest);
  return feat({ share: A.total ? r4(A.toolResults / A.total) : 0, tokens: out }, E);
}

function compactFeature(list, A) {
  const value = { count: list.length };
  const withTrigger = list.filter(c => c.trigger);
  if (withTrigger.length === list.length) { value.auto = list.filter(c => c.trigger === 'auto').length; value.manual = list.filter(c => c.trigger === 'manual').length; }
  const pre = list.filter(c => c.pre != null);
  if (pre.length) value.meanPreTokens = r0(pre.reduce((s, c) => s + c.pre, 0) / pre.length);
  // per ora di lavoro: solo con almeno un quarto d'ora di lavoro (fette da 5 minuti con una chiamata), come lo storico
  const work = A ? A.slots.size * history.SLOT_MS : 0;
  if (work >= history.MIN_WORK_MS) value.perHour = r2(list.length / (work / 3600000));
  // il ritmo viene dalle fette da 5 minuti, non da un conteggio: derivato (CMP-CONTEXT-1)
  return 'perHour' in value ? feat(value, D, { labels: Object.fromEntries(Object.keys(value).map(k => [k, k === 'perHour' ? D : M])) }) : feat(value, M);
}

function fillFeature(A) {
  const s = [...A.fill].sort((a, b) => a - b);
  const p90 = s[Math.max(0, Math.ceil(0.9 * s.length) - 1)];
  return feat({ max: r4(s[s.length - 1]), p90: r4(p90), limit: A.fillKnown ? 'known' : 'inferred' }, A.fillKnown ? D : E);
}

function cacheFeature(A, shapes, deferred, anyRendered) {
  const all = A.cr + A.cw + A.fresh;
  const value = { cacheReadRate: all ? r4(A.cr / all) : 0 };
  if (shapes.size) value.shapes = shapes.size;
  if (A.hasShape && A.changes.length) value.cwAfterChange = r0(A.changes.reduce((s, v) => s + v, 0) / A.changes.length);
  if (deferred.size || anyRendered) value.deferredLoaded = deferred.size;
  return feat(value, M);
}

module.exports = { LAYER, IDS, GROUPS, create };
