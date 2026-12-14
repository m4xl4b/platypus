'use strict';
// La CARTA D'IDENTITÀ di una sessione e il segno "HARNESS CAMBIATO" (2.21, K8 di docs/plans/2.21-session-comparison.md).
// La carta dice come era preparata la sessione, livello per livello, con le sole parti di preparazione (la stessa
// divisione di CONFRONTA, CMP-STAT-6): numeri e nomi dell'impronta, nessun testo. Il segno dice che la preparazione
// dell'harness è cambiata rispetto alla sessione precedente dello stesso progetto. Le regole sono dello statistico
// (.review/2.21/statistician-k8-2026-12-11.md, regola 3; CMP-STAT-35, CMP-STAT-36); il posto e le parole del ux-reviewer
// (proposta 1, CMP-UX-17, CMP-UX-19):
//   3.1 la precedente: la sessione dello stesso progetto (chiave canonica) con l'inizio `t` più recente prima di questa,
//       con un'impronta nello storico; mai Cowork, mai una corsa di un esperimento (se non dello stesso esperimento);
//   3.2 si confrontano solo le parti di preparazione dell'harness (NATURE di compare/diff.js, con le sue tolleranze); il
//       segno viene solo da parti misurate o derivate da tutte e due le parti. Una parte stimata da una parte (H7 a
//       sessione finita; H2, H5, H6, H9 lette dalle opzioni più di un giorno dopo, CMP-COMPARE-6) va in "non controllato",
//       mai in "uguale";
//   3.3 parole oneste: che cosa è cambiato e che cosa non si è controllato; nessun esito, nessun "perché", nessun colore;
//   3.4 la sola versione di Claude Code (H8.version) dà una nota, non il segno: si aggiorna da sola spesso;
//   3.5 se l'impronta della precedente manca: l'ultima con un'impronta, solo se entro le 5 sessioni e i 30 giorni prima,
//       e lo dice; se no nessun segno e "nessuna sessione recente". Una sessione viva si calcola in memoria e dice "finora".
// Il segno nell'archivio viene solo dalle impronte già nello storico: la lista non calcola niente (le regole: pigre).
// Mai sulla bacheca della sessione viva (CMP-UX-17), mai in rosa.

const i18n = require('../../i18n');
const { tr, trn } = i18n;
const D = require('./diff');
const F = require('./fingerprint');
const CS = require('./store');

const SID_RE = /^[A-Za-z0-9._:-]{1,120}$/;
const DAY = 86400000;
const BACK_SESSIONS = 5;              // regola 3.5: al più 5 sessioni prima
const BACK_MS = 30 * DAY;             // e 30 giorni
const SCAN = 200;                     // sessioni di un progetto guardate al più per trovare la precedente
const SIGNS_MAX = 150;                // le sessioni più recenti con il segno per l'archivio
const SIGNS_MS = 60000;               // il segno per l'archivio si rifà al più ogni minuto (o quando cambiano le impronte)
const PAGE = 50;                      // impronte lette per volta nel giro del segno
const SLICE_MS = 25;                  // il giro del segno lascia il passo al motore ogni 25 ms (CMP-OFFICE-1)
const MAX_LIST = 6;                   // nomi per elenco nella carta
const MAX_CHANGES = 4;                // cambi scritti nel segno, poi "e altri k"
const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = f => !!f && f.value !== null && f.value !== undefined;
const keyOf = c => (c.part === null || c.part === undefined ? c.id : c.id + '.' + c.part);

// ---------------------------------------------------------------- il segno (puro)
// le parti di preparazione dell'harness (regola 3.2): H1.models, H1.effort, H2.default, H3.*, H4.handlers/commands/ours,
// H5.*, H6.available/runner, H7.*, H8.*, H9.defined/enabled
const SETUP_KEYS = Object.keys(D.NATURE).filter(k => k.charAt(0) === 'H' && D.NATURE[k] === 'setup');
// le parti di preparazione che l'impronta non etichetta da sole: la loro etichetta è quella della parte da cui vengono.
// I server MCP sono i nomi della parte tools (misurata dalla forma della richiesta), non l'etichetta di tutto H3, che è
// stimata appena i non caricati sono letti dalle opzioni dopo un giorno; come diff.js mcp e experiments.js setupParts
// (CMP-REAL-5)
const LABEL_FROM = { 'H3.servers': 'tools' };
function partLabel(fp, key) {
  const [id, part0] = key.split('.');
  const part = LABEL_FROM[key] || part0;
  const f = fp && fp.harness && fp.harness[id];
  if (!has(f)) return null;
  return (part && isRecord(f.labels) && f.labels[part]) || f.label || null;
}
// cur: l'impronta della sessione, prev: della precedente → { changed, changes, version, notChecked }
function sign(cur, prev) {
  if (!cur || !prev || !cur.harness || !prev.harness) return null;
  // non controllato: una parte stimata da una delle due parti, o che c'è da una parte sola (mancante, in errore): mai "uguale"
  // (CMP-OFFICE-2)
  const present = (fp, k) => has(fp.harness[k.split('.')[0]]);
  const notChecked = SETUP_KEYS.filter(k => partLabel(cur, k) === 'estimated' || partLabel(prev, k) === 'estimated' || present(cur, k) !== present(prev, k));
  const skip = new Set(notChecked);
  const d = D.diff(prev, cur); // A la precedente, B questa
  const all = d.layers.harness.changes.filter(c => c.nature === 'setup' && c.label !== 'estimated' && SETUP_KEYS.includes(keyOf(c)) && !skip.has(keyOf(c)));
  const v = all.find(c => keyOf(c) === 'H8.version');
  const changes = all.filter(c => keyOf(c) !== 'H8.version');
  return { changed: changes.length > 0, changes, version: v ? { a: v.a, b: v.b } : null, notChecked };
}

// ---------------------------------------------------------------- la precedente (pura sui documenti)
// cands: le sessioni del progetto prima di questa [{ sid, t, fp: doc dell'impronta o null, cowork, exp }], in qualsiasi
// ordine; cur: { t } → { prev: { sid, t } | null, between: quante non lette in mezzo, why: null | 'none' | 'first' }
function usableDoc(d) { return !!(d && d.v === F.VERSION && !d.skipped && !d.old && isRecord(d.harness)); }
function previousOf(cands, cur) {
  // mai Cowork, mai la corsa di un esperimento (qualsiasi: le sue varianti cambiano apposta)
  const list = cands.filter(c => c.t < cur.t && !c.cowork && !c.exp)
    .sort((a, b) => b.t - a.t || (a.sid < b.sid ? 1 : -1));
  if (!list.length) return { prev: null, between: 0, why: 'first' };
  for (let i = 0; i < list.length && i < BACK_SESSIONS; i++) {
    const c = list[i];
    if (cur.t - c.t > BACK_MS) break;
    if (usableDoc(c.fp)) return { prev: { sid: c.sid, t: c.t }, between: i, why: null };
  }
  return { prev: null, between: 0, why: 'none' };
}

// ---------------------------------------------------------------- le parole
const LETTER_OF = l => (l && l !== 'measured' ? D.LETTER()[l] : null);
const fmtNum = v => D.fmtValue('num', v);
const fmtEst = v => D.fmtValue('est', v);
function names(list) {
  const all = (Array.isArray(list) ? list : []).filter(x => typeof x === 'string');
  if (!all.length) return null;
  const shown = all.slice(0, MAX_LIST).join(', ');
  return all.length > MAX_LIST ? shown + ' ' + trn('e {n} altro', 'e altri {n}', all.length - MAX_LIST, { n: all.length - MAX_LIST }) : shown;
}
// una voce della carta: { text, letter }
// label e labelText come le righe di CONFRONTA: il segno si legge in parole (aria-label, title), non solo la lettera (CMP-OFFICE-6)
const item = (text, label) => { const letter = LETTER_OF(label); return letter ? { text, letter, label, labelText: D.LABEL_WORD()[label] || label } : { text, letter: null }; };
// le voci di preparazione di un livello (solo le parti di preparazione, mai l'andamento)
function layerItems(fp, layer) {
  const L = (fp && fp[layer]) || {};
  const out = [];
  const lab = (f, part) => (part && isRecord(f.labels) && f.labels[part]) || f.label || null;
  const nm = (id, part, key) => D.partName({ id, part, key });
  if (layer === 'prompt') {
    const P2 = L.P2, P4 = L.P4, P5 = L.P5;
    if (has(P2) && Number.isFinite(P2.value.chars)) out.push(item(tr('prima richiesta: {c} caratteri', { c: fmtNum(P2.value.chars) }) + (Number.isFinite(P2.value.tokens) ? ', ' + tr('{t} token', { t: fmtEst(P2.value.tokens) }) : ''), lab(P2, 'tokens')));
    if (has(L.P3)) { const v = L.P3.value; out.push(item(tr('titoli {h} · elenchi {l} · blocchi di codice {f} · riferimenti a file {r}', { h: fmtNum(v.headings || 0), l: fmtNum(v.lists || 0), f: fmtNum(v.fences || 0), r: fmtNum(v.refs || 0) }), L.P3.label)); }
    if (has(P4)) out.push(item(nm('P4', 'flag') + ': ' + D.fmtValue('flag', !!P4.value.flag), lab(P4, 'flag')));
    if (has(P5)) out.push(item(nm('P5', null) + ': ' + D.fmtValue('enum:lang', P5.value), P5.label));
  } else if (layer === 'context') {
    const C2 = L.C2, C3 = L.C3, C11 = L.C11;
    if (has(C11) && Number.isFinite(C11.value.fixed0)) out.push(item(nm('C11', 'fixed0') + ': ' + fmtEst(C11.value.fixed0), lab(C11, 'fixed0')));
    if (has(C11) && Number.isFinite(C11.value.memory0)) out.push(item(nm('C11', 'memory0') + ': ' + fmtEst(C11.value.memory0), lab(C11, 'memory0')));
    if (has(C2)) {
      const files = (Array.isArray(C2.value) ? C2.value : []).filter(c => isRecord(c) && D.atStart(c));
      const list = files.map(c => (typeof c.path === 'string' ? c.path : D.MEM_ROLE()[c.role] || c.role) + (Number.isFinite(c.lines) ? ' (' + trn('{n} riga', '{n} righe', c.lines, { n: fmtNum(c.lines) }) + ')' : ''));
      out.push(item(files.length ? trn('{n} file di memoria all\'avvio: {list}', 'file di memoria all\'avvio ({n}): {list}', files.length, { n: files.length, list: names(list) }) : tr('nessun file di memoria all\'avvio'), C2.label));
    }
    if (has(C3) && Number.isFinite(C3.value.listingChars)) out.push(item(nm('C3', 'listingChars') + ': ' + fmtNum(C3.value.listingChars), lab(C3, 'listingChars')));
  } else if (layer === 'harness') {
    const { H1, H2, H3, H4, H5, H6, H7, H8, H9 } = L;
    if (has(H1) && isRecord(H1.value.models)) {
      const by = {};
      for (const k of Object.keys(H1.value.models)) { const i = k.lastIndexOf(':'); if (i <= 0) continue; (by[k.slice(0, i)] = by[k.slice(0, i)] || []).push(k.slice(i + 1)); }
      for (const [agent, ms] of Object.entries(by).sort((a, b) => (a[0] === 'lead' ? -1 : b[0] === 'lead' ? 1 : a[0] < b[0] ? -1 : 1)).slice(0, MAX_LIST)) out.push(item(nm('H1', 'models', agent) + ': ' + names(ms), lab(H1, 'models')));
      if (isRecord(H1.value.effort) && H1.value.effort.lead) out.push(item(nm('H1', 'effort', 'lead') + ': ' + H1.value.effort.lead, lab(H1, 'effort')));
    }
    if (has(H2) && H2.value.default) out.push(item(nm('H2', 'default') + ': ' + D.fmtValue('enum:perm', H2.value.default), lab(H2, 'default')));
    if (has(H3) && isRecord(H3.value.tools)) {
      const srv = Object.entries(H3.value.tools).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, n]) => trn('{name} ({n} strumento)', '{name} ({n} strumenti)', n, { name: k, n: fmtNum(n) }));
      out.push(item(srv.length ? nm('H3', 'servers') + ': ' + names(srv) : tr('nessun server MCP'), H3.label));
    }
    if (has(H4) && isRecord(H4.value.handlers)) {
      const n = Object.values(H4.value.handlers).reduce((s, x) => s + (Number.isFinite(x) ? x : 0), 0);
      out.push(item(trn('{n} hook definito', '{n} hook definiti', n, { n: fmtNum(n) }) + (n ? ' (' + names(Object.keys(H4.value.handlers).sort()) + ')' : '') + (H4.value.ours ? ' · ' + tr('anche quelli di Platypus') : ''), lab(H4, 'handlers')));
    }
    if (has(H5)) {
      const ag = names(H5.value.agents), sk = names(H5.value.skills);
      out.push(item(nm('H5', 'agents') + ': ' + (ag || tr('nessuno')) + ' · ' + nm('H5', 'skills') + ': ' + (sk || tr('nessuna')), H5.label));
    }
    if (has(H6) && H6.value.runner) out.push(item(nm('H6', 'runner') + ': ' + D.fmtValue('enum:runner', H6.value.runner), lab(H6, 'runner')));
    if (has(H7) && H7.value.guard) out.push(item(nm('H7', 'guard') + ': ' + D.fmtValue('enum:guard', H7.value.guard), lab(H7, 'guard')));
    if (has(H8) && H8.value.version) out.push(item(tr('Claude Code {v}', { v: H8.value.version }), lab(H8, 'version')));
    if (has(H9) && Array.isArray(H9.value.enabled) && H9.value.enabled.length) out.push(item(nm('H9', 'enabled') + ': ' + names(H9.value.enabled), lab(H9, 'enabled')));
  } else if (layer === 'loop') {
    const { L1, L3, L4 } = L;
    if (has(L1) && L1.value.kind) out.push(item(nm('L1', 'kind') + ': ' + D.fmtValue('enum:loop', L1.value.kind), lab(L1, 'kind')));
    if (has(L3) && Array.isArray(L3.value.types)) out.push(item(L3.value.types.length ? nm('L3', 'types') + ': ' + names(L3.value.types.map(D.AGENT_WORD)) : tr('nessun sottoagente'), L3.label));
    if (has(L4)) out.push(item(nm('L4', 'plan') + ': ' + D.fmtValue('flag', !!L4.value.plan), lab(L4, 'plan')));
  }
  return out;
}
const LAYER_NAME = () => ({ prompt: tr('PROMPT'), context: tr('CONTESTO'), harness: tr('HARNESS'), loop: tr('LOOP') });
// la carta: un livello per riga, solo la preparazione
function cardLines(fp) {
  const LN = LAYER_NAME();
  return D.LAYERS.map(layer => {
    const items = layerItems(fp, layer);
    return { layer, name: LN[layer], items, empty: items.length ? null : tr('non misurato in questa sessione') };
  });
}
const dayOf = t => { try { return new Date(t).toLocaleDateString(i18n.localeTag(), { day: '2-digit', month: '2-digit' }); } catch { return ''; } };
// il segno in parole (regola 3.3): che cosa è cambiato, che cosa non si è controllato; mai un esito
function signText(s, prev, { between = 0 } = {}) {
  const out = { changed: !!(s && s.changed), head: null, lines: [], more: null, notChecked: null, version: null, fallback: null };
  if (!s) return out;
  const date = dayOf(prev.t);
  // i due lati dentro «solo in {side}» e «in {side} +n righe»: nomi, non complementi
  const sides = { a: tr('quella del {date}', { date }), b: tr('questa') };
  if (between > 0) out.fallback = trn('Confrontata con la sessione del {date}, l\'ultima con un\'impronta: {k} sessione in mezzo non letta.', 'Confrontata con la sessione del {date}, l\'ultima con un\'impronta: {k} sessioni in mezzo non lette.', between, { date, k: between });
  if (s.changed) {
    out.head = tr('HARNESS CAMBIATO rispetto alla sessione precedente del progetto ({date}). È un fatto della preparazione: non dice niente sugli esiti.', { date });
    out.lines = s.changes.slice(0, MAX_CHANGES).map(c => D.changeText(c, c.type === 'set' || c.type === 'file' ? sides : null));
    if (s.changes.length > MAX_CHANGES) out.more = trn('e {n} altro cambio: in CONFRONTA', 'e altri {n} cambi: in CONFRONTA', s.changes.length - MAX_CHANGES, { n: s.changes.length - MAX_CHANGES });
  } else out.head = tr('Nessun cambio nella preparazione dell\'harness rispetto alla sessione precedente del progetto ({date}), nelle parti controllate.', { date });
  if (s.version) out.version = tr('Claude Code è passato da {a} a {b}: da solo non accende il segno (si aggiorna spesso da sé).', { a: s.version.a, b: s.version.b });
  if (s.notChecked.length) {
    // le parti con una chiave (un evento, un file, una classe) si dicono per gruppo: qui non c'è una chiave sola
    const GROUP = { 'H4.handlers': 'H4.hooks', 'H4.commands': 'H4.hooks', 'H5.agentFile': 'H5.agents', 'H5.skillFile': 'H5.skills', 'H6.available': 'H6.available' };
    const word = k => {
      const g = GROUP[k] || k;
      if (g === 'H4.hooks') return tr('hook definiti');
      if (g === 'H6.available') return tr('strumenti disponibili nel progetto');
      const [id, part] = g.split('.');
      return D.partName({ id, part: part || null, key: id === 'H1' ? 'lead' : null });
    };
    const nm = [...new Set(s.notChecked.map(word))];
    out.notChecked = tr('Non controllato: {list} (stimato, mancante o in errore da una delle due parti, o letto dalle opzioni più di un giorno dopo la sessione).', { list: nm.join(', ') });
  }
  return out;
}

// le sessioni di un progetto dai riassunti (sessions) e dalle impronte, insieme, dalla più recente: [{ sid, t, fp, cowork, exp }]
// (fp: i soli campi per dire se si può usare; il documento intero si legge solo per quella scelta)
function mergeCands(fps, ses, expOf) {
  const by = new Map();
  for (const s of ses) by.set(s._id, { sid: s._id, t: Number(s.t) || 0, fp: null, cowork: s.kind === 'cowork', exp: expOf(s._id) });
  for (const d of fps) {
    const c = by.get(d._id) || { sid: d._id, t: Number(d.t) || 0, fp: null, cowork: false, exp: expOf(d._id) };
    c.cowork = c.cowork || d.source === 'cowork';
    c.fp = { v: d.v, skipped: d.skipped, old: d.old, harness: {} };
    by.set(d._id, c);
  }
  return [...by.values()].sort((x, y) => y.t - x.t || (x.sid < y.sid ? 1 : -1)); // come previousOf
}

// ---------------------------------------------------------------- il servizio (motore)
class Cards {
  // history: lo storico; fingerprintOf(sid, { compute, store }) → Promise come compare/history.js fingerprintOf;
  // experimentOf(sid): { id } dell'esperimento di una sessione o null; liveOf(sid): la sessione è viva nell'ufficio;
  // projectOf(sid): la chiave del progetto di una sessione viva (non ancora nello storico) o null
  constructor({ history, fingerprintOf, experimentOf = () => null, liveOf = () => false, projectOf = () => null, clock = Date.now, signsMs = SIGNS_MS, sliceMs = SLICE_MS } = {}) {
    this.history = history;
    this.fingerprintOf = fingerprintOf;
    this.experimentOf = experimentOf;
    this.liveOf = liveOf;
    this.projectOf = projectOf;
    this.clock = clock;
    this.signsMs = signsMs;
    this.sliceMs = sliceMs;
    this.signsRun = null;
    this.signsCache = null;
  }
  canon(k) { try { return this.history.keys && typeof this.history.keys.canonical === 'function' ? this.history.keys.canonical(k) || k : k; } catch { return k; } }
  keysOf(k) { try { return this.history.keys && typeof this.history.keys.allKeys === 'function' ? [...new Set([k, ...this.history.keys.allKeys(k)])] : [k]; } catch { return [k]; } }
  expOf(sid) { try { const e = this.experimentOf(sid); return e && e.id ? e.id : null; } catch { return null; } }
  // le sessioni del progetto prima di t: dai riassunti (sessions) e dalle impronte, insieme
  candidates(project, t) {
    const keys = this.keysOf(project);
    let fps = [], ses = [];
    try { fps = this.history.store.collection('fingerprints').find({ project: { $in: keys }, t: { $lt: t } }, { sort: { t: -1 }, limit: SCAN, fields: ['v', 'source', 'skipped', 'old', 't', 'project'] }); } catch {}
    try { ses = this.history.store.collection('sessions').find({ project: { $in: keys }, t: { $lt: t } }, { sort: { t: -1 }, limit: SCAN, fields: ['t', 'kind'] }); } catch {}
    return mergeCands(fps, ses, sid => this.expOf(sid));
  }
  prevFp(sid) {
    try { const d = this.history.store.collection('fingerprints').get(sid); return d && d.v === F.VERSION && !d.skipped && !d.old ? CS.fromDoc(d) : null; } catch { return null; }
  }
  // GET /api/compare?card=<sid>&compute=0|1 → { status, body }
  async card(sid, { compute = true } = {}) {
    if (typeof sid !== 'string' || !SID_RE.test(sid)) return { status: 400, body: { ok: false, reason: 'session' } };
    let live = false;
    try { live = !!this.liveOf(sid); } catch {}
    // una sessione viva: in memoria, mai nello storico (regola 3.5: "finora")
    const g = await this.fingerprintOf(sid, { compute, store: !live });
    if (!g || g.status === 'invalid') return { status: 400, body: { ok: false, reason: 'session' } };
    if (g.status === 'missing' && compute) return { status: 404, body: { ok: false, reason: 'missing' } };
    const fp = g.fingerprint;
    const body = { ok: true, sid, live, why: null, card: null, sign: null, prev: null };
    if (!fp || (!compute && g.status === 'old')) { body.why = 'pending'; return { status: 200, body }; }
    if (fp.skipped || !fp.harness) { body.why = 'skipped'; return { status: 200, body }; }
    if (fp.source === 'cowork') { body.why = 'cowork'; return { status: 200, body }; }
    body.card = { head: tr('CARTA D\'IDENTITÀ — come era preparata questa sessione: numeri e nomi, nessun testo'), layers: cardLines(fp), legend: ['derived', 'estimated'].map(l => D.LETTER()[l] + ' ' + D.LABEL_WORD()[l]).join(' · '), live: live ? tr('Sessione in corso: la carta dice com\'è finora.') : null };
    // la corsa di un esperimento: niente segno (le varianti differiscono apposta, la pulizia la controlla ESPERIMENTI)
    if (this.expOf(sid)) { body.sign = { changed: false, experiment: true, text: { none: tr('Corsa di un esperimento: la pulizia la controlla ESPERIMENTI') } }; return { status: 200, body }; }
    // il progetto e l'inizio: dallo storico, o dal calcolo (sessione non salvata), o dall'ufficio
    let doc = null, sdoc = null;
    try { doc = this.history.store.collection('fingerprints').get(sid); } catch {}
    try { sdoc = this.history.store.collection('sessions').get(sid); } catch {}
    let project = (doc && doc.project) || (sdoc && sdoc.project) || (typeof g.project === 'string' && g.project) || null;
    if (!project) { try { project = this.projectOf(sid) || null; } catch {} }
    const t = (doc && Number(doc.t)) || (sdoc && Number(sdoc.t)) || Number(g.t) || 0;
    if (!project || !t) { body.sign = { text: { head: null, lines: [], none: tr('Nessuna sessione recente del progetto da confrontare.') } }; return { status: 200, body }; }
    const p = previousOf(this.candidates(this.canon(project), t), { t });
    const prevFp = p.prev ? this.prevFp(p.prev.sid) : null;
    if (!p.prev || !prevFp) {
      body.sign = { changed: false, text: { none: p.why === 'first' ? tr('Nessuna sessione precedente del progetto da confrontare.') : tr('Nessuna sessione recente del progetto da confrontare: le ultime non hanno un\'impronta.') } };
      return { status: 200, body };
    }
    const s = sign(fp, prevFp);
    body.prev = { sid: p.prev.sid, t: p.prev.t };
    body.sign = { changed: !!(s && s.changed), versionOnly: !!(s && !s.changed && s.version), between: p.between, text: signText(s, p.prev, { between: p.between }) };
    return { status: 200, body };
  }
  // il timbro della cache del segno: quante scritture di impronte ha fatto lo storico e quante ce ne sono (COUNT in SQL,
  // senza leggere documenti): un'impronta nuova, ricalcolata o tolta lo cambia (CMP-OFFICE-1)
  signsStamp() {
    let w = 0, n = 0;
    try { w = typeof this.history.writesOf === 'function' ? this.history.writesOf('fingerprints') : 0; } catch {}
    try { n = this.history.store.collection('fingerprints').count({}); } catch {}
    return w + ':' + n;
  }
  // GET /api/compare?signs=1 → Promise { ok, signs: { sid: prev } }: il segno per l'archivio, solo dalle impronte nello
  // storico. Un giro solo alla volta; a pezzi da SLICE_MS, così il motore (hook, SSE) non si ferma (CMP-OFFICE-1)
  signs() {
    const stamp = this.signsStamp();
    if (this.signsCache && this.signsCache.stamp === stamp && this.clock() - this.signsCache.at < this.signsMs) return Promise.resolve(this.signsCache.body);
    if (this.signsRun) return this.signsRun;
    this.signsRun = this.computeSigns(stamp).finally(() => { this.signsRun = null; });
    return this.signsRun;
  }
  async computeSigns(stamp) {
    // il primo pezzo non gira nella fase di chi chiama: subito dopo verrebbe il pezzo della fase check, due di fila
    await new Promise(r => setImmediate(r));
    const at = this.clock();
    let t0 = Date.now();
    const slice = async () => { if (Date.now() - t0 >= this.sliceMs) { await new Promise(r => setImmediate(r)); t0 = Date.now(); } };
    const fpc = this.history.store.collection('fingerprints'), sesc = this.history.store.collection('sessions');
    let recent = [];
    try { recent = fpc.find({ v: F.VERSION }, { sort: { t: -1 }, limit: SIGNS_MAX, fields: ['t', 'project', 'source', 'skipped', 'old'] }); } catch {}
    // per progetto (chiave canonica): le sessioni recenti da segnare
    const byProject = new Map();
    for (const d of recent) {
      if (d.skipped || d.old || d.source === 'cowork' || !d.project || !Number(d.t) || this.expOf(d._id)) continue;
      const pk = this.canon(d.project);
      if (!byProject.has(pk)) byProject.set(pk, []);
      byProject.get(pk).push({ sid: d._id, t: Number(d.t) });
    }
    await slice();
    const docs = new Map();
    const full = sid => {
      if (!docs.has(sid)) { let d = null; try { d = fpc.get(sid); } catch {} docs.set(sid, d && d.v === F.VERSION && !d.skipped && !d.old ? CS.fromDoc(d) : null); }
      return docs.get(sid);
    };
    const out = {};
    for (const [pk, mine] of byProject) {
      // una lettura per progetto: le impronte e i riassunti prima della più recente, al più quanti servono
      const keys = this.keysOf(pk), top = Math.max(...mine.map(x => x.t)) + 1, oldest = Math.min(...mine.map(x => x.t));
      // a pagine dalla più recente, fino a 30 giorni prima della più vecchia da segnare (o SCAN oltre): una pagina è
      // un pezzo breve (il documento intero si legge anche per pochi campi)
      const pages = async (coll, fields) => {
        const got = new Map();
        let before = top, op = '$lt';
        for (;;) {
          let page = [];
          try { page = coll.find({ project: { $in: keys }, t: { [op]: before } }, { sort: { t: -1 }, limit: PAGE, fields }); } catch { break; }
          let added = 0;
          for (const d of page) if (!got.has(d._id)) { got.set(d._id, d); added++; }
          await slice();
          if (page.length < PAGE || !added) break;
          const lastT = Number(page[page.length - 1].t) || 0;
          let beyond = 0;
          for (const d of got.values()) if (Number(d.t) < oldest) beyond++;
          if (lastT < oldest - BACK_MS || beyond >= SCAN) break;
          before = lastT; op = '$lte'; // a pari t, la pagina dopo ricomincia da lì (i doppi si saltano)
        }
        return [...got.values()];
      };
      const fps = await pages(fpc, ['v', 'source', 'skipped', 'old', 't']);
      const ses = await pages(sesc, ['t', 'kind']);
      const list = mergeCands(fps, ses, sid => this.expOf(sid));
      for (const m of mine) {
        // le candidate prima di questa: la lista è già in ordine, da qui in giù
        let i = 0;
        while (i < list.length && list[i].t >= m.t) i++;
        const p = previousOf(list.slice(i, i + SCAN), { t: m.t });
        if (p.prev) {
          const cur = full(m.sid), prev = full(p.prev.sid);
          const s = cur && prev ? sign(cur, prev) : null;
          if (s && s.changed) out[m.sid] = p.prev.sid;
        }
        await slice();
      }
    }
    const body = { ok: true, signs: out };
    this.signsCache = { stamp, at, body };
    return body;
  }
  invalidate() { this.signsCache = null; }
}

module.exports = { Cards, sign, previousOf, cardLines, layerItems, signText, usableDoc, SETUP_KEYS, BACK_SESSIONS, BACK_MS };
