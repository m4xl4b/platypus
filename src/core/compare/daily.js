'use strict';
// Le righe del REPORT GIORNALIERO (2.21, K8 di docs/plans/2.21-session-comparison.md): una riga quando una riga degli
// SCHEMI spicca in un tipo di lavoro, e una quando un esperimento arriva alle corse previste. Le regole sono dello
// statistico (.review/2.21/statistician-k8-2026-12-11.md, regole 1 e 2, CMP-STAT-14, CMP-STAT-33, CMP-STAT-34): qui si
// seguono; le parole sono del capo (niente "pista", CMP-UX-20; mai "significativo", "causa", "perché").
//
// GLI SCHEMI (regola 1). Guardare ogni giorno e annunciare una riga la prima volta che "spicca" dà, su tipi senza nessun
// effetto, una riga falsa in metà dei tipi entro due mesi (k8s/daily.js: 0,48–0,53). Per questo:
//   1.1 solo i tipi con un'etichetta di Max o la stessa prima richiesta (sorgente label o p9); mai un progetto intero
//       (un'altra famiglia sulle stesse sessioni), mai un esperimento (ha la sua riga);
//   1.2 punti di controllo, non giorni: per (tipo, rev) si tiene { n, righe che spiccano } dell'ultimo punto; il punto
//       nuovo quando le impronte utilizzabili del tipo sono cresciute di almeno MIN_N, il primo a 2 × MIN_N. Ogni quanto il
//       motore guarda non conta: 25 sessioni in un colpo sono un punto solo;
//   1.3 una riga (elemento, esito) dà una riga del report se spiccava al punto prima E al punto di adesso passa BH a
//       q = 0,02 su tutta la vista (tutte le celle, tutti i livelli) con l'intervallo al 95% che esclude lo 0 e almeno
//       MIN_N sessioni per parte. La prima riga arriva quindi da 30 sessioni. Righe false in 60 giorni: 3,8% (una
//       sessione al giorno), 6,8% (due);
//   1.4 una volta per (tipo, rev, riga, esito), per sempre: se torna giù e poi su, niente; nemmeno "non spicca più";
//       negli SCHEMI la riga dice "notata nel report del …";
//   1.5 una rev nuova (unire, dividere, cambiare) o meno sessioni di prima (dimentica, conservazione) ricominciano i
//       punti del tipo; le righe già annunciate restano nei loro report;
//   1.6 nel report di un giorno al massimo una riga per tipo (quella con il p più piccolo, poi "spiccano anche altre k
//       righe") e tre tipi, poi "e altri N tipi". Ogni riga è comunque salvata con il suo giorno;
//   1.7 la riga si salva con il suo giorno (id, chiavi e numeri): il report di un giorno passato mostra la stessa riga, e
//       l'"una volta sola" resiste a un riavvio.
//
// GLI ESPERIMENTI (regola 2): una riga, una volta per esperimento, la prima volta che ogni variante ha le corse previste
// (compare/experiments.js plannedOf, fissate nelle opzioni), qualunque sia l'esito: un risultato nullo si dice come uno
// positivo. Più corse dopo: niente di nuovo.
//
// PRIVACY (CMP-UX-21, CMP-PRIV-5). La collezione `daily_lines` tiene l'id del tipo (o dell'esperimento e delle varianti),
// la rev, l'HMAC della riga, l'esito, gli elementi come nomi già ammessi nelle impronte (modelli, server MCP, skill,
// eventi degli hook, percorsi relativi dei file di memoria, valori di elenchi chiusi) e i numeri; mai il nome di un tipo
// o di un esperimento scritto da Max, che si legge dalle opzioni quando il report si mostra o si copia. Un tipo senza
// nome ha la stessa etichetta neutra dei TIPI DI LAVORO. "Dimentica" toglie le righe del progetto; la conservazione è
// quella delle impronte. I punti di controllo stanno nei meta dello store (fuori dalla guardia): id, rev, numeri e HMAC.

const i18n = require('../../i18n');
const { tr, trn } = i18n;
const X = require('../experiments');
const PT = require('./patterns');
const C = require('./common');
const { isName, isRelpath } = require('../store/privacy');

const { MIN_N } = X;
const FIRST = PT.MIN_PATTERNS;        // il primo punto di controllo (2 × MIN_N)
const STEP = MIN_N;                   // un punto nuovo ogni MIN_N impronte utilizzabili in più
const Q_STRICT = 0.02;                // BH al punto di adesso (regola 1.3)
const MAX_KINDS = 3;                  // tipi per giorno nel report (regola 1.6)
const SOURCES = ['label', 'p9'];      // regola 1.1
const META = 'compare.daily';
const EVERY_MS = 5 * 60000;           // un giro al massimo ogni 5 minuti (il motore chiama ogni minuto)
const EXP_EVERY_MS = 30 * 60000;      // un esperimento senza cambi si riguarda ogni 30 minuti
const ID_RE = /^[0-9a-f]{16}$/;
const MAX_PROJECTS = 200;             // le chiavi dei progetti in una riga: quante la guardia tiene in un elenco (CMP-PRIV-23)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const OUT_IDS = PT.OUTCOMES.map(o => o.id);
const LAYERS = ['prompt', 'context', 'harness', 'loop'];
const STATES = ['supports', 'confirm', 'none', 'unclean', 'version', 'nothing', 'blocked', 'few', 'partly'];

// ---------------------------------------------------------------- la dichiarazione per la guardia (le due modalità)
const MEMBER = {
  fam: 'name', type: 'enum:flag|count|size|enum|enummap|set', flip: 'boolean',
  name: 'name', path: 'relpath', role: 'name', other: 'name', otherPath: 'relpath', otherRole: 'name',
  value: 'name', sub: 'name', median: 'number', approx: 'boolean',
};
const FIELDS = {
  what: 'enum:pattern|experiment', day: 'name',
  // una riga degli SCHEMI
  kind: 'hash', rev: 'number', cell: 'hash', outcome: 'enum:' + OUT_IDS.join('|'), type: 'enum:prop|share|rate|log', unit: 'enum:duration|money',
  members: [MEMBER], with: [MEMBER], projects: ['hash'],
  a: 'number', b: 'number', diff: 'number', lo: 'number', hi: 'number', nA: 'number', nB: 'number', p: 'number', m: 'number',
  // un esperimento
  experiment: 'hash', planned: 'number', plannedFrom: 'enum:advised|min|declared', primaryChanged: 'boolean',
  variants: [{ variant: 'hash', layer: 'enum:' + LAYERS.join('|'), state: 'enum:' + STATES.join('|'), changed: 'enum:' + LAYERS.join('|'),
    a: 'number', b: 'number', diff: 'number', lo: 'number', hi: 'number', nC: 'number', nV: 'number' }],
};

// ---------------------------------------------------------------- gli elementi: dalla riga degli SCHEMI ai campi e ritorno
// un nome di un insieme: C2 tiene "path:<percorso relativo>" o "role:<ruolo>"; gli altri sono nomi
function setName(v, pre) {
  const k = s => (pre ? pre + s.charAt(0).toUpperCase() + s.slice(1) : s);
  if (typeof v !== 'string') return null;
  if (v.startsWith('path:')) return isRelpath(v.slice(5)) ? { [k('path')]: v.slice(5) } : null;
  if (v.startsWith('role:')) return isName(v.slice(5)) ? { [k('role')]: v.slice(5) } : null;
  return isName(v) ? { [pre ? pre : 'name']: v } : null;
}
// un elemento (members di una riga di patterns.analyse) → i campi da salvare, o null se un valore non è un nome
function encodeMember(m) {
  if (!m || !isName(m.fam) || !['flag', 'count', 'size', 'enum', 'enummap', 'set'].includes(m.type)) return null;
  const p = m.params || {};
  const o = { fam: m.fam, type: m.type, flip: !!m.flip };
  if (m.type === 'size') { if (!Number.isFinite(p.median)) return null; o.median = p.median; o.approx = !!p.approx; }
  if (m.type === 'enum' || m.type === 'enummap') {
    if (!isName(String(p.value))) return null;
    o.value = String(p.value);
    if (p.sub !== null && p.sub !== undefined) { if (!isName(p.sub)) return null; o.sub = p.sub; }
    if (p.other !== null && p.other !== undefined) { if (!isName(String(p.other))) return null; o.other = String(p.other); }
  }
  if (m.type === 'set') {
    const a = setName(p.name, '');
    if (!a) return null;
    Object.assign(o, a);
    if (p.other !== null && p.other !== undefined) { const b = setName(p.other, 'other'); if (!b) return null; Object.assign(o, b); }
  }
  return o;
}
// i campi salvati → un elemento con la sua chiave, come lo vuole patterns.rowName
function decodeMember(o) {
  const fam = o.fam, type = o.type;
  const nm = (n, pth, role) => (pth ? 'path:' + pth : role ? 'role:' + role : n);
  let key = fam, params = {};
  if (type === 'count') key = fam + '>0';
  else if (type === 'size') { key = fam + '>med'; params = { median: o.median, approx: !!o.approx }; }
  else if (type === 'enum' || type === 'enummap') { key = fam + '=' + o.value; params = { value: o.value, sub: o.sub || null, other: o.other || null }; }
  else if (type === 'set') { const name = nm(o.name, o.path, o.role); const other = nm(o.other, o.otherPath, o.otherRole); key = fam + '|' + name; params = other ? { name, other } : { name }; }
  return { key, fam, type, flip: o.flip ? 1 : 0, params };
}
const rowKeyOf = members => members.map(m => m.key).sort().join('+');

// ---------------------------------------------------------------- la regola (pura: la provano le prove con la simulazione)
const cellKey = c => c.row + '\n' + c.outcome;
// le celle che passano al punto di adesso: BH a q = 0,02 su tutta la vista, intervallo che esclude lo 0, MIN_N per parte;
// mai una riga "cambiata una volta nel tempo" (è un prima e dopo)
function strict(res) {
  const pass = X.bh(res.cells.map(c => c.p), Q_STRICT);
  return res.cells.filter((c, i) => pass[i] && (c.lo > 0 || c.hi < 0) && c.tier !== 'time' && c.nA >= MIN_N && c.nB >= MIN_N);
}
// prev: { rev, n, standing } dell'ultimo punto, o null. → { base: il punto da cui partire (null se si ricomincia),
// reset, take: se adesso è un punto nuovo }
function due(prev, { rev, n }) {
  const reset = !!prev && (prev.rev !== rev || n < prev.n);
  const base = !prev || reset ? null : prev;
  return { base, reset, take: n >= FIRST && (!base || n - base.n >= STEP) };
}
// un punto: le celle che spiccano adesso (per il prossimo) e quelle da annunciare (spiccavano al punto prima e passano
// adesso). hashOf: la chiave di una cella → HMAC. once(h): già annunciata? (regola 1.4)
function step(base, res, { rev, n = res.n, hashOf, once = () => false }) {
  const standing = res.cells.filter(c => c.tier === 'stands').map(c => hashOf(cellKey(c)));
  const before = new Set(base ? base.standing : []);
  const leads = base ? strict(res).filter(c => { const h = hashOf(cellKey(c)); return before.has(h) && !once(h); }) : [];
  return { state: { rev, n, standing }, leads };
}

// ---------------------------------------------------------------- le parole
function dayKey(t) {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
const dateOf = day => { try { return new Date(day + 'T12:00:00').toLocaleDateString(i18n.localeTag(), { day: 'numeric', month: 'short' }); } catch { return day; } };
const LAYER_IN = () => ({ prompt: tr('nel prompt'), context: tr('nel contesto'), harness: tr('nell\'harness'), loop: tr('nel loop') });
const LAYER_ONLY = () => ({ prompt: tr('è cambiato solo il prompt'), context: tr('è cambiato solo il contesto'), harness: tr('è cambiato solo l\'harness'), loop: tr('è cambiato solo il loop') });
// la riga di uno schema: gli elementi, i valori, la differenza con l'intervallo, n
function patternText(d, kindName) {
  const members = (d.members || []).map(decodeMember);
  const element = PT.rowName({ members });
  const c = { type: d.type, unit: d.unit || null };
  const OW = PT.OUTCOME_WORD();
  let text = tr('Spicca in «{kind}»: le sessioni con {element} hanno {outcome} {a} contro {b} ({diff}, intervallo al 95% {lo} … {hi}; n = {nA} contro {nB}). Associato, non provato: un esperimento può metterlo alla prova.', {
    kind: kindName, element, outcome: OW[d.outcome] || d.outcome, a: PT.fmtValue(c, d.a), b: PT.fmtValue(c, d.b),
    diff: PT.fmtDiff(c, d.diff), lo: PT.fmtBound(c, d.lo), hi: PT.fmtBound(c, d.hi), nA: d.nA, nB: d.nB,
  });
  if (Array.isArray(d.with) && d.with.length) text += ' ' + tr('Spesso insieme a {name}.', { name: PT.rowName({ members: d.with.map(decodeMember) }) });
  return text;
}
function variantText(v, name, outcome, declared) {
  const c = { type: v.type || 'prop', unit: v.unit || null };
  switch (v.state) {
    case 'supports': {
      const cl = { ...c, diff: v.diff, lo: v.lo, hi: v.hi };
      return tr('sostiene una differenza con {v} ({only}): {a} contro {b}, {diff}, n = {nc} contro {nv}; le corse non sono state assegnate a caso',
        { v: name, only: LAYER_ONLY()[declared] || '', a: PT.fmtValue(c, v.b), b: PT.fmtValue(c, v.a), diff: PT.interval(cl), nc: v.nC, nv: v.nV });
    }
    case 'unclean': return v.changed ? tr('non pulito: {v} differisce anche {layer}', { v: name, layer: LAYER_IN()[v.changed] })
      : tr('non pulito: {v} differisce anche nelle opzioni registrate al momento delle corse', { v: name });
    case 'version': return tr('non pulito: {v} ha quote diverse di una versione di Claude Code', { v: name });
    case 'nothing': return tr('{v} non differisce dal controllo nel livello che dichiara: niente da confrontare', { v: name });
    case 'blocked': return tr('corse a blocchi con {v}: nessun verdetto', { v: name });
    case 'partly': return tr('controllato in parte con {v}: nessun verdetto', { v: name });
    case 'confirm': return tr('una differenza con {v}, da confermare: le condizioni per dire di più non ci sono tutte', { v: name });
    case 'few': return tr('dati insufficienti con {v}', { v: name });
    default: return tr('nessuna differenza chiara in {outcome} con {v}', { v: name, outcome });
  }
}

// ---------------------------------------------------------------- il servizio (motore)
class Daily {
  // history: lo storico; kinds (compare/kinds.js), patterns (compare/patterns.js Patterns), experiments
  // (compare/experiments.js Experiments, o null); secret(): compare-key; projectName(key): il nome di un progetto
  // scopeOf: per le prove (di base patterns.scopeOf sul contesto degli SCHEMI)
  constructor({ history, kinds, patterns, experiments = null, secret, clock = Date.now, log = () => {}, everyMs = EVERY_MS, expEveryMs = EXP_EVERY_MS, scopeOf = null } = {}) {
    this.history = history;
    this.kinds = kinds;
    this.patterns = patterns;
    this.experiments = experiments;
    this.secretOf = typeof secret === 'function' ? secret : () => secret;
    this.clock = clock;
    this.log = log;
    this.everyMs = everyMs;
    this.expEveryMs = expEveryMs;
    this.last = 0;
    this.running = null;
    this.expSeen = new Map(); // id → { rev, at }
    this.scopeOf = scopeOf || (q => PT.scopeOf(this.patterns.ctx, q));
  }
  coll() { return this.history.store.collection('daily_lines'); }
  hashOf(text) { return C.hmac(this.secretOf(), 'daily\n' + text); }
  loadState() {
    let s = null;
    try { s = JSON.parse(this.history.store.getMeta(META) || 'null'); } catch {}
    const kinds = {};
    if (s && s.kinds && typeof s.kinds === 'object') {
      for (const [id, k] of Object.entries(s.kinds)) {
        if (!ID_RE.test(id) || !k || !Number.isFinite(k.rev) || !Number.isFinite(k.n) || !Array.isArray(k.standing)) continue;
        kinds[id] = { rev: k.rev, n: k.n, standing: k.standing.filter(h => typeof h === 'string' && ID_RE.test(h)) };
      }
    }
    return { kinds };
  }
  saveState(st) { try { this.history.store.setMeta(META, JSON.stringify(st)); } catch {} }

  // un giro: dal timer del motore (ogni minuto), al massimo ogni everyMs. force: subito (le prove)
  sweep({ force = false } = {}) {
    if (this.running) return this.running;
    const now = this.clock();
    if (!force && now - this.last < this.everyMs) return Promise.resolve(null);
    this.last = now;
    this.running = (async () => {
      const out = { kinds: 0, lines: 0, experiments: 0 };
      try { await this.sweepKinds(now, out); } catch (e) { this.log('report: schemi non guardati (' + C.errClass(e) + ')'); }
      try { await this.sweepExperiments(now, out, force); } catch (e) { this.log('report: esperimenti non guardati (' + C.errClass(e) + ')'); }
      return out;
    })().finally(() => { this.running = null; });
    return this.running;
  }
  async sweepKinds(now, out) {
    const st = this.loadState();
    const alive = new Set();
    let list = [];
    try { list = this.kinds.kinds(); } catch { return; }
    for (const k of list) {
      if (!SOURCES.includes(k.source) || !ID_RE.test(k.id)) continue;
      alive.add(k.id);
      const sc = this.scopeOf({ kind: k.id });
      if (!sc.ok) continue;
      const rev = sc.scope.rev || 0, n = sc.scope.n;
      const d = due(st.kinds[k.id] || null, { rev, n });
      if (d.reset) delete st.kinds[k.id];
      if (!d.take) continue;
      const res = await this.patterns.compute(sc);
      if (!res || !res.enough) continue;
      out.kinds++;
      const coll = this.coll();
      const idOf = h => 'p:' + k.id + ':' + rev + ':' + h;
      const { state, leads } = step(d.base, res, { rev, n, hashOf: t => this.hashOf(t), once: h => { try { return !!coll.get(idOf(h)); } catch { return false; } } });
      st.kinds[k.id] = state;
      for (const c of leads) if (this.storeLead({ k, rev, res, c, now, id: idOf(this.hashOf(cellKey(c))) })) out.lines++;
    }
    for (const id of Object.keys(st.kinds)) if (!alive.has(id)) delete st.kinds[id];
    this.saveState(st);
  }
  storeLead({ k, rev, res, c, now, id }) {
    const row = res.rows.find(r => r.key === c.row);
    if (!row) return false;
    const members = row.members.map(encodeMember);
    if (members.some(m => !m)) return false; // un valore che non è un nome: la riga non si salva (e non si scrive nel registro)
    const note = (row.notes || []).find(x => x.type === 'often' || x.type === 'nested');
    const wr = note ? res.rows.find(r => r.key === note.with) : null;
    const withM = wr ? wr.members.map(encodeMember) : null;
    // tutte le chiavi dei progetti, perché "Dimentica" di ognuno tolga la riga; oltre quelle che la guardia tiene, niente
    // riga (CMP-PRIV-23)
    const projects = [...new Set((k.projects || []).filter(p => ID_RE.test(p)))];
    if (projects.length > MAX_PROJECTS) return false;
    const doc = {
      _id: id, t: now, what: 'pattern', day: dayKey(now), kind: k.id, rev, cell: id.slice(id.lastIndexOf(':') + 1), outcome: c.outcome, type: c.type, unit: c.unit || null,
      members, with: withM && withM.every(Boolean) ? withM : null, projects,
      a: c.a, b: c.b, diff: c.diff, lo: c.lo, hi: c.hi, nA: c.nA, nB: c.nB, p: c.p, m: res.m,
    };
    if (projects.length) doc.project = projects[0];
    try { this.coll().put(doc); return true; } catch (e) { this.log('report: riga non salvata (' + C.errClass(e) + ')'); return false; }
  }

  // gli esperimenti (regola 2): la riga quando ogni variante ha le corse previste
  async sweepExperiments(now, out, force) {
    const E = this.experiments;
    if (!E) return;
    for (const def of Object.values(E.defs)) {
      const id = 'e:' + def.id;
      let had = null;
      try { had = this.coll().get(id); } catch {}
      if (had) continue;
      const seen = this.expSeen.get(def.id);
      if (!force && seen && seen.rev === def.rev && now - seen.at < this.expEveryMs) continue;
      this.expSeen.set(def.id, { rev: def.rev, at: now });
      let r = null;
      try { r = await E.results(def.id, { recompute: 0 }); } catch { r = null; }
      if (!r || !r.ok) continue;
      out.experiments++;
      const doc = this.experimentLine(def, r.numbers, now);
      if (!doc) continue;
      const projects = this.projectsOf(def.id);
      if (projects.length > MAX_PROJECTS) continue; // CMP-PRIV-23: mai una riga con una parte dei progetti
      doc.projects = projects;
      if (projects.length) doc.project = projects[0];
      try { this.coll().put(doc); out.lines++; } catch (e) { this.log('report: riga non salvata (' + C.errClass(e) + ')'); }
    }
  }
  projectsOf(expId) {
    try {
      const count = new Map();
      for (const [, e] of this.experiments.map().eff) if (e.exp === expId && e.project && ID_RE.test(e.project)) count.set(e.project, (count.get(e.project) || 0) + 1);
      return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]);
    } catch { return []; }
  }
  // i numeri di un esperimento (experiments.numbersOf) → il documento della riga, o null se non è ancora il momento
  experimentLine(def, n, now) {
    if (!n || !n.planned || !n.planned.frozen || !n.comparisons.length) return null;
    const prim = n.declaredPrimary || def.primary;
    const rows = n.comparisons.map(c => c.rows.find(r => r.outcome === prim));
    if (rows.some(r => !r || Math.min(r.nC, r.nV) < n.planned.n)) return null;
    const variants = n.comparisons.map((c, i) => {
      const r = rows[i];
      const v = { variant: c.variant, layer: LAYERS.includes(c.layer) ? c.layer : null, nC: r.nC, nV: r.nV };
      if (!c.ready) v.state = 'few';
      else if (c.notClean.length) { v.state = 'unclean'; v.changed = c.notClean[0]; }
      else if (c.versionBad) v.state = 'version';
      else if (c.nothing) v.state = 'nothing';
      else if (c.blocked) v.state = 'blocked';
      else if (c.partly) v.state = 'partly'; // CMP-STAT-39: nessuna lettura, nemmeno nulla
      else v.state = ['supports', 'confirm', 'none', 'few'].includes(r.tier) ? r.tier : r.tier === 'sofar' || r.tier === 'chance' ? 'confirm' : 'none';
      if (v.state === 'supports') Object.assign(v, { a: r.a, b: r.b, diff: r.diff, lo: r.lo, hi: r.hi });
      return v;
    });
    const row0 = rows[0];
    return { _id: 'e:' + def.id, t: now, what: 'experiment', day: dayKey(now), experiment: def.id, outcome: prim, type: row0.type, unit: row0.unit || null,
      planned: n.planned.n, plannedFrom: n.planned.from, primaryChanged: !!n.primaryChanged, variants };
  }

  // ---------------------------------------------------------------- per il report e per gli SCHEMI
  // le righe di un giorno, con le parole e i nomi di adesso. names: { kind(id) → nome o null, kindSource(id) → sorgente,
  // project(key) → nome, experiment(id) → { name, variants: { id: nome } } o null, changed(id, rev) → i gruppi sono cambiati }
  report(day, names = {}) {
    if (!DAY_RE.test(String(day || ''))) return { items: [], more: null };
    let docs = [];
    try { docs = this.coll().find({ day }, { limit: 500 }); } catch { return { items: [], more: null }; }
    const items = [];
    const kindName = (id, projects) => {
      let n = null;
      try { n = names.kind ? names.kind(id) : null; } catch {}
      if (n) return n;
      let src = null;
      try { src = names.kindSource ? names.kindSource(id) : null; } catch {}
      if (src === 'p9') { let p = null; try { p = projects && projects[0] && names.project ? names.project(projects[0]) : null; } catch {} return tr('Stessa prima richiesta · {project}', { project: p || tr('progetto') }); }
      return tr('Tipo senza nome · {tag}', { tag: id.slice(0, 4) });
    };
    // gli schemi: per tipo la riga con il p più piccolo; i tipi per il loro p più piccolo; tre al massimo (regola 1.6)
    const byKind = new Map();
    for (const d of docs.filter(x => x.what === 'pattern' && ID_RE.test(x.kind))) { if (!byKind.has(d.kind)) byKind.set(d.kind, []); byKind.get(d.kind).push(d); }
    const groups = [...byKind.values()].map(list => list.sort((a, b) => a.p - b.p || (a._id < b._id ? -1 : 1))).sort((a, b) => a[0].p - b[0].p || (a[0]._id < b[0]._id ? -1 : 1));
    for (const list of groups.slice(0, MAX_KINDS)) {
      const d = list[0];
      const kn = kindName(d.kind, d.projects);
      let changed = false;
      try { changed = names.changed ? !!names.changed(d.kind, d.rev) : false; } catch {}
      items.push({
        what: 'pattern', text: patternText(d, kn),
        more: list.length > 1 ? trn('In «{kind}» spicca anche {n} altra riga: la trovi negli SCHEMI.', 'In «{kind}» spiccano anche altre {n} righe: le trovi negli SCHEMI.', list.length - 1, { kind: kn, n: list.length - 1 }) : null,
        changed: changed ? tr('I gruppi di questo tipo sono cambiati da allora.') : null,
        place: tr('Nell\'ufficio: archivio, TIPI DI LAVORO, SCHEMI di «{kind}».', { kind: kn }),
      });
    }
    const extra = groups.length - Math.min(groups.length, MAX_KINDS);
    const more = extra > 0 ? trn('E {n} altro tipo di lavoro con una riga che spicca: vedi gli SCHEMI.', 'E altri {n} tipi di lavoro con righe che spiccano: vedi gli SCHEMI.', extra, { n: extra }) : null;
    // gli esperimenti: una riga ciascuno
    const OW = PT.OUTCOME_WORD();
    for (const d of docs.filter(x => x.what === 'experiment' && ID_RE.test(x.experiment)).sort((a, b) => a.t - b.t || (a._id < b._id ? -1 : 1))) {
      let e = null;
      try { e = names.experiment ? names.experiment(d.experiment) : null; } catch {}
      const name = (e && e.name) || tr('(cancellato)');
      const vn = id => (e && e.variants && e.variants[id]) || '?';
      const outcome = OW[d.outcome] || d.outcome;
      const parts = (d.variants || []).map(v => variantText({ ...v, type: d.type, unit: d.unit }, vn(v.variant), outcome, v.layer));
      let result = parts.join('; ');
      if (d.primaryChanged) result = tr('l\'esito principale è cambiato dopo le prime corse e tutti gli esiti contano come secondari') + '; ' + result;
      const text = d.plannedFrom === 'min'
        ? tr('L\'esperimento «{name}» ha {n} corse per variante, il minimo (il numero non era stato pianificato): {result}.', { name, n: d.planned, result })
        : tr('L\'esperimento «{name}» ha le {n} corse previste per variante: {result}.', { name, n: d.planned, result });
      items.push({ what: 'experiment', text, more: null, changed: null, place: tr('Nell\'ufficio: archivio, ESPERIMENTI.') });
    }
    return { items, more };
  }
  // per gli SCHEMI (regola 1.4): (riga, esito) → il giorno in cui è stata annunciata, per un tipo a una rev
  notedFor(kindId, rev) {
    if (!ID_RE.test(String(kindId))) return () => null;
    let docs = [];
    try { docs = this.coll().find({ kind: kindId, rev }, { limit: 500 }); } catch { return () => null; }
    if (!docs.length) return () => null;
    const by = new Map(docs.map(d => [d.cell, d.day]));
    return (rowKey, outcome) => { try { return by.get(this.hashOf(rowKey + '\n' + outcome)) || null; } catch { return null; } };
  }
  // "Dimentica questo progetto": le righe che toccano il progetto se ne vanno (anche quelle con più progetti)
  forget(keys) {
    const k = keys instanceof Set ? keys : new Set(keys || []);
    let docs = [];
    try { docs = this.coll().find({}, { limit: 20000, fields: ['projects', 'project', 'kind'] }); } catch { return 0; }
    const gone = docs.filter(d => Array.isArray(d.projects) && d.projects.some(p => k.has(p)) || k.has(d.project));
    try { this.history.store.transaction(() => { for (const d of gone) this.coll().delete(d._id); }); } catch (e) { this.log('report: dimentica non riuscito (' + C.errClass(e) + ')'); }
    // CMP-PRIV-25: subito anche i punti di controllo dei tipi che il progetto toccava (nei meta dello store), non al
    // giro dopo. kinds.forget viene prima: un tipo toccato è sparito o ha una rev nuova
    try {
      const st = this.loadState();
      const now = new Map();
      // la vista dei tipi letta qui è di prima che lo store dimentichi: non deve restare nella cache dei tipi
      try { for (const x of this.kinds.kinds()) now.set(x.id, x); } catch {} finally { try { if (this.kinds.invalidate) this.kinds.invalidate(); } catch {} }
      const hit = new Set();
      for (const d of gone) if (typeof d.kind === 'string') hit.add(d.kind);
      for (const [id, x] of Object.entries(st.kinds)) {
        const cur = now.get(id);
        if (!cur || hit.has(id) || (cur.rev || 0) !== x.rev || (cur.projects || []).some(p => k.has(p))) delete st.kinds[id];
      }
      this.saveState(st);
    } catch (e) { this.log('report: punti di controllo non tolti (' + C.errClass(e) + ')'); }
    return gone.length;
  }
}

module.exports = { Daily, FIELDS, MEMBER, encodeMember, decodeMember, rowKeyOf, strict, due, step, cellKey, dayKey, patternText, variantText, dateOf,
  FIRST, STEP, Q_STRICT, MAX_KINDS, SOURCES, META };
