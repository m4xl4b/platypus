'use strict';
// Il confronto di due sessioni (2.21, K4 di docs/plans/2.21-session-comparison.md): da due impronte (fingerprint.js,
// o compare/store.js fromDoc) a che cosa è cambiato per livello, gli esiti affiancati con la differenza e una frase di
// lettura, sempre prudente. Lo riusano PATTERNS (K5) ed EXPERIMENTS (K6).
//
// DUE PARTI:
//   diff(a, b)            puro: solo strutture (id, sotto-chiave, tipo, i due valori), nessun testo, nessun I/O;
//   describe(d, opts)     le parole, nella lingua di Platypus (i18n): una riga per caratteristica cambiata, le righe
//                         "non misurato", gli esiti con unità e differenza, la frase di lettura.
//
// LE REGOLE:
//   - ogni parte di ogni caratteristica è "preparazione" (setup: decisa prima o fuori dalla sessione: modello, effort,
//     file di memoria, skill e agenti definiti, server MCP, hook configurati, modo dei permessi, feedback, la forma della
//     prima richiesta…) o "andamento" (behaviour: quello che è successo durante: messaggi, correzioni, interruzioni, cache,
//     hook partiti, azioni, iterazioni, come è finita…). La tabella NATURE le elenca tutte. Solo la preparazione dice se un
//     livello è "diverso"; l'andamento va in un gruppo a parte ("è andato diversamente durante la sessione") e non entra
//     nella frase. Due sessioni con la stessa preparazione vanno quasi sempre un po' diversamente: non è un cambiamento;
//   - una caratteristica che manca (value null, reason) da una parte NON è un cambiamento: va tra le "non misurate",
//     con il motivo; se manca da entrambe le parti non si conta. Un livello dove meno della metà delle caratteristiche di
//     preparazione si possono confrontare dice "troppo pochi dati", mai "uguale";
//   - gli hash (P9, C2, H3, H4, H5, L4, harnessHash) si confrontano e basta: in uscita solo "uguale / diverso", mai il
//     valore;
//   - la tolleranza (TOL): i conteggi misurati e derivati si confrontano esatti; un numero stimato è diverso solo se la
//     differenza arriva al 10% del più grande dei due (con un minimo: 1 per i conteggi, un punto per le quote, 0,1 per i
//     tassi), così 12.499 e 12.501 sono uguali e anche 10.600 e 11.400 (7%); una quota misurata conta da mezzo punto. La
//     differenza di una stima si scrive arrotondata dalla differenza vera, non come differenza di due arrotondamenti;
//   - le cose che si vedrebbero due volte si mostrano una volta: C8 "parte fissa" è C1.share, P10 "la persona" è
//     P1.typed, H10 tiene solo chi ha deciso (non anche il perché);
//   - gli esiti (O1–O11) si mettono uno accanto all'altro con la differenza B − A, ognuno con la sua unità; le affermazioni
//     senza prove (O8, "x su n") come differenza in punti della quota; i valori ogni 100 azioni solo da RATE_MIN azioni
//     per parte, sempre con il denominatore; nessun verdetto, nessun "meglio"; una sessione per parte: nessun intervallo;
//   - la frase di lettura dice in che cosa le due sessioni differiscono, mai che cosa ha causato che cosa né che un
//     livello uguale sia escluso; finisce sempre con il compito, il caso e quello che Platypus non misura. Se i tipi di
//     lavoro (o i progetti) sono diversi lo dice per prima cosa.
//
// PRIVACY: in uscita solo numeri, flag, nomi già ammessi nell'impronta (modelli, server MCP, skill, agenti, eventi degli
// hook, percorsi relativi dei file di memoria) e le parole di Platypus. Mai un hash, mai testo della sessione.

const i18n = require('../../i18n');
const { tr, trn } = i18n;

const LAYERS = ['prompt', 'context', 'harness', 'loop'];
const IDS = {
  prompt: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'],
  context: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11'],
  harness: ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10'],
  loop: ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'],
};
const RANK = { measured: 0, derived: 1, estimated: 2 };

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (f) => !!f && f.value !== null && f.value !== undefined;
// l'etichetta più debole tra quelle date (measured < derived < estimated)
function weakest(...ls) { return ls.filter(l => l in RANK).sort((x, y) => RANK[y] - RANK[x])[0] || null; }
const labelOf = (f, part) => (f && isRecord(f.labels) && part && f.labels[part]) || (f && f.label) || null;
// perché una parte manca: dalla caratteristica (missing, reasons) o, se non lo dice, 'no-source'
const reasonOf = (f, part) => (f && f.value == null ? f.reason : (part && ((isRecord(f.missing) && f.missing[part]) || (isRecord(f.reasons) && f.reasons[part])))) || 'no-source';

// ---------------------------------------------------------------- i confronti
// la tolleranza: quando due numeri sono "diversi" (vedi LE REGOLE)
// (usd: dollari stimati, K7 C11.costBy: diversi da un centesimo e dal 10%)
const TOL = { rel: 0.10, floor: { num: 1, est: 1, share: 0.01, rate: 0.1, usd: 0.01 }, exact: { share: 0.005, rate: 0.05 } };
function sig2(n) { return !Number.isFinite(n) || n === 0 ? n : Number(n.toPrecision(2)); }
const NUM_TYPES = new Set(['num', 'est', 'share', 'rate', 'usd']);
const numType = t => NUM_TYPES.has(t);
function numSame(type, x, y, label) {
  const d = Math.abs(y - x);
  if (label === 'estimated' || type === 'est') return d < Math.max(TOL.rel * Math.max(Math.abs(x), Math.abs(y)), TOL.floor[type] || 1);
  if (type in TOL.exact) return d < TOL.exact[type];
  return x === y;
}

// le parti di ogni caratteristica: [sotto-chiave (null: il valore intero), tipo]. Tipi: num, est, share, rate, flag,
// enum:<famiglia>, name, hash, set (elenco di nomi), map:<tipo> (chiave → valore). Le caratteristiche speciali (C2, H1,
// H3, H4, H5, L3) hanno la loro funzione qui sotto e le loro parti in SPECIAL_PARTS
const PARTS = {
  P1: [['typed', 'num'], ['queued', 'num']],
  P2: [['chars', 'num'], ['tokens', 'est']],
  P3: [['headings', 'num'], ['lists', 'num'], ['fences', 'num'], ['refs', 'num']],
  P4: [['flag', 'flag'], ['count', 'num']],
  P5: [[null, 'enum:lang']],
  P6: [[null, 'num']],
  P7: [['asked', 'num'], ['answered', 'num'], ['exitPlan', 'num']],
  P8: [[null, 'num']],
  P9: [[null, 'hash']],
  P10: [[null, 'map:num']],
  C1: [['mean', 'est'], ['max', 'est'], ['share', 'share']],
  C3: [['calls', 'num'], ['by', 'map:num'], ['listingChars', 'est']],
  C4: [['share', 'share']],
  C5: [['per100Calls', 'est'], ['perBlock', 'est']],
  C6: [['count', 'num'], ['auto', 'num'], ['manual', 'num'], ['meanPreTokens', 'est']],
  C7: [['max', 'share'], ['p90', 'share'], ['limit', 'enum:limit']],
  C8: [[null, 'map:share']],
  C9: [[null, 'share']],
  C10: [['cacheReadRate', 'share'], ['shapes', 'num'], ['cwAfterChange', 'est'], ['deferredLoaded', 'num']],
  H2: [['default', 'enum:perm'], ['last', 'enum:perm'], ['changes', 'num']],
  H6: [['available', 'map:flag'], ['runner', 'enum:runner'], ['ran', 'map:num']],
  H7: [['feedback', 'map:enum:fb'], ['guard', 'enum:guard']],
  H8: [['version', 'name'], ['entrypoint', 'enum:entry']],
  H9: [['used', 'set'], ['defined', 'set'], ['enabled', 'set'], ['other', 'num']],
  H10: [['source', 'map:num'], ['subagents', 'num']], // il perché (reason) conta le stesse decisioni: non si mostra due volte
  L1: [['kind', 'enum:loop'], ['certainty', 'enum:certainty']],
  L2: [['actions', 'num'], ['perMessage', 'rate']],
  L4: [['plan', 'flag'], ['board', 'flag'], ['ticked', 'num'], ['open', 'num'], ['pathHash', 'hash']],
  L5: [['turnsEnded', 'num'], ['fixCycles', 'num']],
  L6: [[null, 'enum:ending']],
  L7: [[null, 'num']],
};
const SPECIAL_PARTS = {
  C2: ['file'], C11: ['fixed0', 'memory0', 'fixedGrowth', 'carried', 'produced', 'costBy'], H1: ['models', 'effort'], H3: ['servers', 'tools', 'toolList', 'unloaded'],
  H4: ['handlers', 'commands', 'ours', 'ran', 'failed', 'stopped'], H5: ['agents', 'skills', 'agentFile', 'skillFile'],
  L3: ['verifier', 'count', 'parallel', 'forks', 'teams', 'roles', 'types'],
};

// preparazione (S) o andamento (B), per ogni parte (o per la caratteristica intera, se non ha parti). Il verificatore
// (L3.verifier) è preparazione solo se un agente verificatore è definito (H5) da una delle due parti: altrimenti
// lanciarlo o no è andamento (VERIFIER). Un file di memoria che c'è da una parte sola è preparazione solo se Claude Code
// lo carica all'avvio (AT_START, vedi atStart); il piano a caselle solo se il file c'era già (EXISTED, vedi planExisted)
const S = 'setup', B = 'behaviour', VERIFIER = 'setup-if-defined', AT_START = 'setup-if-at-start', EXISTED = 'setup-if-existed';
const NATURE = {
  'P1.typed': B, 'P1.queued': B, 'P2.chars': S, 'P2.tokens': S, 'P3.headings': S, 'P3.lists': S, 'P3.fences': S, 'P3.refs': S,
  'P4.flag': S, 'P4.count': S, P5: S, P6: B, 'P7.asked': B, 'P7.answered': B, 'P7.exitPlan': B, P8: B, P9: S, P10: B,
  // C1.mean e C1.max mescolano i sottoagenti e gli strumenti caricati durante: andamento; la parte fissa della
  // preparazione è C11.fixed0, la prima chiamata del capo (K7, CMP-STAT-26)
  'C1.mean': B, 'C1.max': B, 'C1.share': B, 'C2.file': AT_START, 'C3.calls': B, 'C3.by': B, 'C3.listingChars': S, 'C4.share': B,
  'C5.per100Calls': B, 'C5.perBlock': B, 'C6.count': B, 'C6.auto': B, 'C6.manual': B, 'C6.meanPreTokens': B,
  'C7.max': B, 'C7.p90': B, 'C7.limit': B, C8: B, C9: B,
  'C10.cacheReadRate': B, 'C10.shapes': B, 'C10.cwAfterChange': B, 'C10.deferredLoaded': B,
  // K7 (regole 2.1, 3.1, 3.2): per chiamata del capo all'inizio è preparazione; per sessione è andamento
  'C11.fixed0': S, 'C11.memory0': S, 'C11.fixedGrowth': B, 'C11.carried': B, 'C11.produced': B, 'C11.costBy': B,
  // H1: del capo è preparazione; di un sottoagente è quello che è girato (natureOf, SUB_AGENT), come l'hash dell'harness
  // (fingerprint.js configOf, CMP-HARNESS-1) e gli SCHEMI (patterns.js H1.lead) (CMP-REAL-2)
  'H1.models': S, 'H1.effort': S, 'H2.default': S, 'H2.last': B, 'H2.changes': B,
  // H3: i server, per presenza, sono preparazione; quanti strumenti ha un server, e quali, seguono gli strumenti differiti
  // che la sessione ha caricato (C10.deferredLoaded): andamento, come negli SCHEMI (patterns.js H3.servers) (CMP-REAL-2)
  'H3.servers': S, 'H3.tools': B, 'H3.toolList': B, 'H3.unloaded': S,
  'H4.handlers': S, 'H4.commands': S, 'H4.ours': S, 'H4.ran': B, 'H4.failed': B, 'H4.stopped': B,
  'H5.agents': S, 'H5.skills': S, 'H5.agentFile': S, 'H5.skillFile': S,
  'H6.available': S, 'H6.runner': S, 'H6.ran': B, 'H7.feedback': S, 'H7.guard': S, 'H8.version': S, 'H8.entrypoint': S,
  'H9.used': B, 'H9.defined': S, 'H9.enabled': S, 'H9.other': B, 'H10.source': B, 'H10.subagents': B,
  'L1.kind': S, 'L1.certainty': B, 'L2.actions': B, 'L2.perMessage': B,
  'L3.verifier': VERIFIER, 'L3.count': B, 'L3.parallel': B, 'L3.forks': B, 'L3.teams': B, 'L3.roles': B, 'L3.types': B,
  'L4.plan': EXISTED, 'L4.board': B, 'L4.pathHash': EXISTED, 'L4.ticked': B, 'L4.open': B,
  'L5.turnsEnded': B, 'L5.fixCycles': B, L6: B, L7: B,
};
// le parti di una caratteristica (null: la caratteristica intera)
const partsOf = id => (SPECIAL_PARTS[id] || (PARTS[id] || []).map(([p]) => p));
const natureKey = (id, part) => (part === null || part === undefined ? id : id + '.' + part);
// un verificatore definito (H5) da una delle due parti
function verifierDefined(a, b) {
  const def = fp => { const f = fp && fp.harness && fp.harness.H5; return has(f) && Array.isArray(f.value.agents) && f.value.agents.some(n => /verif/i.test(String(n))); };
  return def(a) || def(b);
}
// il piano a caselle c'era già prima della sessione: letto e mai modificato (l'impronta non dice se è stato letto prima
// o dopo averlo scritto: letto e modificato non si sa, e conta come andamento). Preparazione solo se è così per ogni parte
// che ha un piano (e almeno una lo ha): un piano scritto dall'agente durante la sessione è andamento
function planExisted(a, b) {
  const sides = [a, b].map(fp => fp && fp.loop && fp.loop.L4).filter(f => has(f) && isRecord(f.value) && f.value.plan === true);
  return sides.length > 0 && sides.every(f => f.value.read === true && f.value.edited !== true);
}
// un file di memoria caricato all'avvio: fuori dal progetto (utente, memoria automatica, cartelle sopra il progetto,
// import) o nella radice del progetto. Un file in una sottocartella è un CLAUDE.md annidato, che Claude Code manda
// quando l'agente entra in quella cartella (nested_memory): andamento. L'impronta non tiene il tipo di allegato; un file
// del progetto senza percorso (solo hash) o senza ruolo non si sa dove stia, e conta come andamento
function atStart(c) {
  if (typeof c.path === 'string') return /^(CLAUDE\.md|CLAUDE\.local\.md|\.claude\/CLAUDE\.md)$/i.test(c.path);
  return ['user', 'auto-memory', 'other'].includes(c.role);
}
// la natura di una parte; change: la differenza (per i file di memoria)
function natureOf(id, part, ctx = {}, change = null) {
  const n = NATURE[natureKey(id, part)];
  // il modello e l'effort di un sottoagente (la chiave non è il capo): andamento (CMP-REAL-2)
  if (id === 'H1' && change && change.key && change.key !== 'lead') return B;
  if (n === VERIFIER) return ctx.verifierDefined ? S : B;
  if (n === EXISTED) return ctx.planExisted ? S : B;
  // un file con lo stesso percorso e un contenuto diverso resta preparazione; uno da una parte sola dipende da dove sta
  if (n === AT_START) return !change || change.status === 'changed' || atStart(change) ? S : B;
  return n || null;
}
// la caratteristica ha almeno una parte di preparazione?
const isSetupFeature = (id, ctx) => partsOf(id).some(p => natureOf(id, p, ctx) === S);

// una parte: gli elementi cambiati (una mappa ne dà uno per chiave) e quelli non misurati
function comparePart(id, fa, fb, part, type, out) {
  const va = part === null ? fa.value : fa.value[part], vb = part === null ? fb.value : fb.value[part];
  const label = weakest(labelOf(fa, part), labelOf(fb, part));
  const base = { id, part, type, label };
  const missA = va === undefined || va === null, missB = vb === undefined || vb === null;
  if (type === 'hash') {
    // un hash che manca (niente piano, prima richiesta troppo corta) non dice niente; uguale o diverso, mai il valore
    if (!missA && !missB && va !== vb) out.changes.push({ ...base, same: false });
    return;
  }
  if (missA || missB) {
    if (missA && missB) return;
    out.none.push({ ...base, side: missA ? 'a' : 'b', reason: missA ? reasonOf(fa, part) : reasonOf(fb, part) });
    return;
  }
  if (type.startsWith('map:')) {
    const t = type.slice(4);
    const A = isRecord(va) ? va : {}, B = isRecord(vb) ? vb : {};
    const keys = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort();
    for (const k of keys) {
      let x = A[k], y = B[k];
      if (numType(t)) { x = Number.isFinite(x) ? x : 0; y = Number.isFinite(y) ? y : 0; if (numSame(t, x, y, label)) continue; }
      else if (t === 'flag') { x = !!x; y = !!y; if (x === y) continue; }
      else if (x === y) continue;
      out.changes.push({ ...base, type: t, key: k, a: x === undefined ? null : x, b: y === undefined ? null : y });
    }
    return;
  }
  if (type === 'set') {
    const A = new Set(Array.isArray(va) ? va : []), B = new Set(Array.isArray(vb) ? vb : []);
    const onlyA = [...A].filter(x => !B.has(x)).sort(), onlyB = [...B].filter(x => !A.has(x)).sort();
    if (onlyA.length || onlyB.length) out.changes.push({ ...base, onlyA, onlyB });
    return;
  }
  if (numType(type)) { if (!Number.isFinite(va) || !Number.isFinite(vb) || numSame(type, va, vb, label)) return; }
  else if (va === vb) return;
  out.changes.push({ ...base, a: va, b: vb });
}

// C2: i file di memoria, appaiati per percorso relativo (o, fuori dal progetto, per l'hash del percorso: mai mostrato)
function memoryFiles(id, fa, fb, out) {
  const label = weakest(fa.label, fb.label);
  const keyOf = m => (m.path ? 'p:' + m.path : 'h:' + (m.pathHash || '') + ':' + (m.role || ''));
  const map = list => new Map((Array.isArray(list) ? list : []).filter(isRecord).map(m => [keyOf(m), m]));
  const A = map(fa.value), B = map(fb.value);
  const keys = [...new Set([...A.keys(), ...B.keys()])].sort();
  for (const k of keys) {
    const x = A.get(k), y = B.get(k);
    const who = (x || y).path ? { path: (x || y).path } : { role: (x || y).role || 'unknown' };
    if (x && !y) out.changes.push({ id, part: 'file', type: 'file', label, ...who, status: 'onlyA', linesA: x.lines });
    else if (!x && y) out.changes.push({ id, part: 'file', type: 'file', label, ...who, status: 'onlyB', linesB: y.lines });
    else if (x.hash !== y.hash) out.changes.push({ id, part: 'file', type: 'file', label, ...who, status: 'changed', linesA: x.lines, linesB: y.lines });
  }
}

// H1: i modelli per tipo di agente (l'insieme, non le chiamate) e l'effort. Il capo sempre; un altro agente solo se c'è
// da tutte e due le parti (un sottoagente lanciato o no è comportamento: L3)
function models(id, fa, fb, out) {
  const label = weakest(fa.label, fb.label);
  const by = v => {
    const m = new Map();
    for (const k of Object.keys((isRecord(v) && isRecord(v.models) && v.models) || {})) {
      const i = k.lastIndexOf(':');
      const agent = i > 0 ? k.slice(0, i) : k, model = i > 0 ? k.slice(i + 1) : '';
      if (!m.has(agent)) m.set(agent, new Set());
      if (model) m.get(agent).add(model);
    }
    return m;
  };
  const A = by(fa.value), B = by(fb.value);
  const agents = [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => (x === 'lead' ? -1 : y === 'lead' ? 1 : x < y ? -1 : 1));
  for (const ag of agents) {
    const x = A.get(ag), y = B.get(ag);
    if (!x || !y) { if (ag === 'lead') out.none.push({ id, part: 'models', type: 'models', key: ag, label, side: x ? 'b' : 'a', reason: 'no-source' }); continue; }
    const xs = [...x].sort(), ys = [...y].sort();
    if (xs.join('|') !== ys.join('|')) out.changes.push({ id, part: 'models', type: 'models', key: ag, label, a: xs, b: ys });
  }
  const ea = (isRecord(fa.value) && isRecord(fa.value.effort) && fa.value.effort) || {}, eb = (isRecord(fb.value) && isRecord(fb.value.effort) && fb.value.effort) || {};
  for (const ag of [...new Set([...Object.keys(ea), ...Object.keys(eb)])].sort()) {
    if (ag !== 'lead' && !(ag in ea && ag in eb)) continue;
    if (ea[ag] !== eb[ag]) out.changes.push({ id, part: 'effort', type: 'enum:effort', key: ag, label, a: ea[ag] || null, b: eb[ag] || null });
  }
}

// H3: i server MCP. Uno da una parte sola; lo stesso server con un numero di strumenti diverso; stesso numero ma elenco
// diverso (l'hash dell'elenco, mai mostrato); i server configurati e non caricati
function mcp(id, fa, fb, out) {
  const ta = (fa.value && fa.value.tools) || {}, tb = (fb.value && fb.value.tools) || {};
  const ha = (fa.value && fa.value.hmac) || {}, hb = (fb.value && fb.value.hmac) || {};
  const lab = p => weakest(labelOf(fa, p), labelOf(fb, p));
  const onlyA = Object.keys(ta).filter(s => !(s in tb)).sort(), onlyB = Object.keys(tb).filter(s => !(s in ta)).sort();
  if (onlyA.length || onlyB.length) out.changes.push({ id, part: 'servers', type: 'set', label: lab('tools'), onlyA, onlyB });
  for (const s of Object.keys(ta).filter(k => k in tb).sort()) {
    if (ta[s] !== tb[s]) out.changes.push({ id, part: 'tools', type: 'num', key: s, label: lab('tools'), a: ta[s], b: tb[s] });
    else if (ha[s] && hb[s] && ha[s] !== hb[s]) out.changes.push({ id, part: 'toolList', type: 'hash', key: s, label: lab('hmac'), same: false });
  }
  comparePart(id, fa, fb, 'unloaded', 'num', out);
}

// H4: gli hook per evento (quanti, e i loro comandi come hash: "comandi diversi"); quelli di Platypus; quanti sono partiti
function hooks(id, fa, fb, out) {
  const na = (fa.value && fa.value.handlers) || {}, nb = (fb.value && fb.value.handlers) || {};
  const ha = (fa.value && fa.value.hmac) || {}, hb = (fb.value && fb.value.hmac) || {};
  const lab = p => weakest(labelOf(fa, p), labelOf(fb, p));
  for (const ev of [...new Set([...Object.keys(na), ...Object.keys(nb)])].sort()) {
    const x = na[ev] || 0, y = nb[ev] || 0;
    if (x !== y) out.changes.push({ id, part: 'handlers', type: 'num', key: ev, label: lab('handlers'), a: x, b: y });
    else if (ha[ev] && hb[ev] && ha[ev] !== hb[ev]) out.changes.push({ id, part: 'commands', type: 'hash', key: ev, label: lab('hmac'), same: false });
  }
  for (const [p, t] of [['ours', 'flag'], ['ran', 'num'], ['failed', 'num'], ['stopped', 'num']]) comparePart(id, fa, fb, p, t, out);
}

// H5: agenti e skill definiti (i nomi), e il file cambiato a parità di nome (l'hash, mai mostrato)
function defined(id, fa, fb, out) {
  comparePart(id, fa, fb, 'agents', 'set', out);
  comparePart(id, fa, fb, 'skills', 'set', out);
  const ha = (fa.value && fa.value.hmac) || {}, hb = (fb.value && fb.value.hmac) || {};
  for (const k of Object.keys(ha).filter(x => x in hb).sort()) {
    if (ha[k] === hb[k]) continue;
    const i = k.indexOf(':');
    out.changes.push({ id, part: k.slice(0, i) === 'agent' ? 'agentFile' : 'skillFile', type: 'hash', key: k.slice(i + 1), label: weakest(fa.label, fb.label), same: false });
  }
}

// L3: il verificatore c'è o no (dal ruolo), quanti sottoagenti, insieme, fork, squadre, gli altri ruoli, i tipi
function subagents(id, fa, fb, out) {
  const ra = (fa.value && fa.value.roles) || {}, rb = (fb.value && fb.value.roles) || {};
  const va = (ra.verifier || 0) > 0, vb = (rb.verifier || 0) > 0;
  if (va !== vb) out.changes.push({ id, part: 'verifier', type: 'presence', label: weakest(labelOf(fa, 'roles'), labelOf(fb, 'roles')), a: va, b: vb });
  for (const [p, t] of [['count', 'num'], ['parallel', 'num'], ['forks', 'num'], ['teams', 'num']]) comparePart(id, fa, fb, p, t, out);
  const rest = v => Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'verifier'));
  comparePart(id, { ...fa, value: { roles: rest(ra) } }, { ...fb, value: { roles: rest(rb) } }, 'roles', 'map:num', out);
  comparePart(id, fa, fb, 'types', 'set', out);
}

// C11 (K7): la parte fissa e la memoria della prima chiamata del capo (preparazione); la crescita della parte fissa, i
// token portati e prodotti e il costo per gruppo nella sessione (andamento). Una differenza della parte fissa, se tutte e
// due le parti registrano la forma della richiesta, si divide per server MCP: una divisione contabile, con il resto
// scritto (regola 3.1, CMP-STAT-29), mai il perché di un esito
function weights(id, fa, fb, out) {
  const n0 = out.changes.length;
  comparePart(id, fa, fb, 'fixed0', 'est', out);
  if (out.changes.length > n0) out.changes[out.changes.length - 1].split = fixedSplit(fa.value, fb.value);
  comparePart(id, fa, fb, 'memory0', 'est', out);
  comparePart(id, fa, fb, 'fixedGrowth', 'est', out);
  comparePart(id, fa, fb, 'carried', 'map:est', out);
  comparePart(id, fa, fb, 'produced', 'map:est', out);
  comparePart(id, fa, fb, 'costBy', 'map:usd', out);
}
// la divisione della differenza della parte fissa (B − A) per server MCP: { available: false } senza la forma da una
// delle due parti; altrimenti i server che cambiano (dal più grande), solo da una parte o no, e il resto (prompt di
// sistema, strumenti di serie, elenchi; può essere negativo: la parte fissa è una stima, i server caratteri ÷ 3)
function fixedSplit(va, vb) {
  const sa = isRecord(va) && isRecord(va.servers0) ? va.servers0 : null, sb = isRecord(vb) && isRecord(vb.servers0) ? vb.servers0 : null;
  if (!sa || !sb || !Number.isFinite(va.fixed0) || !Number.isFinite(vb.fixed0)) return { available: false };
  const n = x => (Number.isFinite(x) ? x : 0);
  const servers = [...new Set([...Object.keys(sa), ...Object.keys(sb)])].sort()
    .map(k => ({ name: k, a: n(sa[k]), b: n(sb[k]), d: n(sb[k]) - n(sa[k]), only: !(k in sa) ? 'b' : !(k in sb) ? 'a' : null }))
    .filter(x => x.d !== 0).sort((x, y) => Math.abs(y.d) - Math.abs(x.d) || (x.name < y.name ? -1 : 1));
  const total = vb.fixed0 - va.fixed0;
  return { available: true, total, servers, rest: total - servers.reduce((s, x) => s + x.d, 0) };
}

const SPECIAL = { C2: memoryFiles, C11: weights, H1: models, H3: mcp, H4: hooks, H5: defined, L3: subagents };

// una caratteristica: { changes, none }; se manca da una parte sola è "non misurata" per intero
function compareFeature(id, fa, fb) {
  const out = { changes: [], none: [] };
  const okA = has(fa), okB = has(fb);
  if (!okA || !okB) {
    const missing = okA ? fb : fa;
    if (okA || okB) out.none.push({ id, part: null, side: okA ? 'b' : 'a', reason: (missing && missing.reason) || 'no-source' });
    else out.both = true; // non misurata da nessuna delle due parti
    return out;
  }
  if (SPECIAL[id]) SPECIAL[id](id, fa, fb, out);
  else for (const [part, type] of PARTS[id] || []) comparePart(id, fa, fb, part, type, out);
  return out;
}
// le cose che si vedrebbero due volte: C8 "parte fissa" (= C1.share) e P10 "la persona" (= P1.typed), se l'altra c'è
function twice(c, a, b) {
  const both = (layer, id, part) => [a, b].every(fp => { const f = fp && fp[layer] && fp[layer][id]; return has(f) && f.value[part] !== undefined && f.value[part] !== null; });
  if (c.id === 'C8' && c.key === 'fixed') return both('context', 'C1', 'share');
  if (c.id === 'P10' && c.key === 'human') return both('prompt', 'P1', 'typed');
  return false;
}

// ---------------------------------------------------------------- gli esiti
// le righe degli esiti: [id, sotto-chiave, unità]. Unità: count, rate (ogni 100), duration (ms), money, enum, ratio
const OUTCOME_ROWS = [
  ['O1', 'todosDone', 'count'], ['O1', 'releases', 'count'], ['O1', 'boxesTicked', 'count'],
  ['O2', null, 'enum'],
  ['O3', 'wallMs', 'duration'], ['O3', 'activeMs', 'duration'], ['O3', 'costUSD', 'money'],
  ['O4', 'total', 'count'], ['O4', 'answered', 'count'], ['O4', 'userRejected', 'count'], ['O4', 'corrections', 'count'], ['O4', 'interruptions', 'count'],
  ['O5', 'per100', 'rate'],
  ['O6', 'loops', 'count'], ['O6', 'stuck', 'count'], ['O6', 'flaky', 'count'],
  ['O7', null, 'count'],
  ['O8', 'bad', 'ratio'],
  ['O9', 'files3', 'count'], ['O9', 'maxEdits', 'count'], ['O9', 'reverts', 'count'],
  ['O10', null, 'count'],
  // K7 (regola 6.1, CMP-STAT-31): "x su n chiamate", e ogni 100 chiamate solo da RATE_MIN chiamate per parte
  ['O11', 'per100', 'calls'],
];
// i conteggi che si leggono anche ogni 100 azioni (sessioni lunghe e corte); O5 è già ogni 100 azioni. Un valore ogni 100
// azioni si dà solo da RATE_MIN azioni per parte: con 5 azioni un solo evento fa 20 ogni 100 (intervallo 4–62)
const PER_ACTION = new Set(['O4.total', 'O6.loops', 'O6.stuck', 'O7', 'O9.files3', 'O10']);
const PER_100_ACTIONS = new Set(['O5.per100']);
const RATE_MIN = 30;

function outcomeSide(f, part, unit) {
  if (!has(f)) return { value: null, reason: (f && f.reason) || 'no-source' };
  const v = part === null ? f.value : f.value[part];
  if (v === undefined || v === null) return { value: null, reason: reasonOf(f, part) };
  const out = { value: v, label: labelOf(f, part) };
  if (unit === 'ratio') {
    out.of = Number.isFinite(f.value.total) ? f.value.total : null;
    // "0 su 0" non è un'affermazione: non misurato, non zero
    if (out.of === 0) return { value: null, reason: 'not-applicable', empty: true };
    out.share = out.of ? v / out.of : null;
  }
  if (unit === 'money') { out.subscription = f.value.subscription === true; out.source = f.value.source || null; }
  if (unit === 'calls') {
    out.errors = Number.isFinite(f.value.errors) ? f.value.errors : null;
    out.of = Number.isFinite(f.value.calls) ? f.value.calls : null;
  }
  return out;
}
function outcomes(a, b) {
  const oa = (a && a.outcomes) || {}, ob = (b && b.outcomes) || {};
  const acts = fp => { const l = fp && fp.loop && fp.loop.L2; return has(l) && Number.isFinite(l.value.actions) ? l.value.actions : null; };
  const actA = acts(a), actB = acts(b);
  const enough = n => n !== null && n >= RATE_MIN;
  const rows = [], neither = [];
  for (const [id, part, unit] of OUTCOME_ROWS) {
    const key = part ? id + '.' + part : id;
    const A = outcomeSide(oa[id], part, unit), B = outcomeSide(ob[id], part, unit);
    if (A.value === null && B.value === null) { neither.push(key); continue; } // si dice in una riga, sotto
    const row = { id, part, unit, a: A, b: B, label: weakest(A.label, B.label) };
    if (PER_100_ACTIONS.has(key)) { row.actions = { a: actA, b: actB }; row.few = { a: !enough(actA), b: !enough(actB) }; }
    if (unit === 'calls') { row.calls = { a: A.value === null ? null : A.of, b: B.value === null ? null : B.of }; row.few = { a: !enough(row.calls.a), b: !enough(row.calls.b) }; }
    if (A.value !== null && B.value !== null) {
      if (unit === 'enum') row.same = A.value === B.value;
      else if (unit === 'calls') { if (!row.few.a && !row.few.b) row.diff = B.value - A.value; }
      else if (unit === 'ratio') { if (A.share !== null && B.share !== null) row.diff = B.share - A.share; } // in punti della quota
      else if (PER_100_ACTIONS.has(key)) { if (!row.few.a && !row.few.b) row.diff = B.value - A.value; }
      else if (Number.isFinite(A.value) && Number.isFinite(B.value)) row.diff = B.value - A.value;
      if (PER_ACTION.has(key) && actA !== null && actB !== null) {
        row.per100 = { ok: enough(actA) && enough(actB), actA, actB };
        if (row.per100.ok) { row.per100.a = (100 * A.value) / actA; row.per100.b = (100 * B.value) / actB; }
      }
    }
    rows.push(row);
  }
  return { rows, neither, actions: { a: actA, b: actB }, rated: enough(actA) && enough(actB), rateMin: RATE_MIN };
}

// ---------------------------------------------------------------- il confronto intero
// a, b: due impronte (con i livelli). Per livello: changes (con nature), none, e lo stato della preparazione:
// setup.changed / same (id), compared / total (quante caratteristiche di preparazione si confrontano, su quante),
// status: changed | same | thin (troppo poche confrontabili) | unmeasured (nessuna); behaviour.changed (id).
// reading: i livelli per stato, e quante caratteristiche di preparazione e di andamento sono diverse
function diff(a, b) {
  const ctx = { verifierDefined: verifierDefined(a, b), planExisted: planExisted(a, b) };
  const layers = {};
  const reading = { changed: [], same: [], thin: [], unmeasured: [], setupChanges: 0, behaviourChanges: 0 };
  for (const layer of LAYERS) {
    const la = (a && a[layer]) || {}, lb = (b && b[layer]) || {};
    const L = { changes: [], none: [], unmeasured: [], both: [], setup: { changed: [], same: [], compared: 0, total: 0, status: null }, behaviour: { changed: [] } };
    for (const id of IDS[layer]) {
      const r = compareFeature(id, la[id], lb[id]);
      const changes = r.changes.filter(c => !twice(c, a, b)).map(c => ({ ...c, nature: natureOf(c.id, c.part, ctx, c) || B }));
      L.changes.push(...changes);
      L.none.push(...r.none);
      const setupFeature = isSetupFeature(id, ctx);
      if (r.both) { L.both.push(id); if (setupFeature) L.setup.total++; continue; }
      const whole = r.none.some(n => n.part === null);
      if (whole) L.unmeasured.push(id);
      if (setupFeature) {
        L.setup.total++;
        if (!whole) {
          L.setup.compared++;
          if (changes.some(c => c.nature === S)) L.setup.changed.push(id); else L.setup.same.push(id);
        }
      }
      if (!whole && changes.some(c => c.nature === B)) L.behaviour.changed.push(id);
    }
    const st = L.setup;
    st.status = st.changed.length ? 'changed' : st.compared === 0 ? 'unmeasured' : st.compared * 2 < st.total ? 'thin' : 'same';
    L.changed = st.changed; L.same = st.same; // le caratteristiche di preparazione diverse e uguali (come le legge K5)
    reading[st.status].push(layer);
    reading.setupChanges += st.changed.length;
    reading.behaviourChanges += L.behaviour.changed.length;
    layers[layer] = L;
  }
  return { layers, outcomes: outcomes(a, b), reading };
}

// la relazione tra i tipi di lavoro delle due sessioni: 'same' | 'different' | 'unknown' (uno dei due senza tipo)
function kindRelation(ka, kb) {
  if (!ka || !kb || !ka.id || !kb.id) return 'unknown';
  return ka.id === kb.id ? 'same' : 'different';
}

// ---------------------------------------------------------------- le parole
const LABEL_WORD = () => ({ measured: tr('misurato'), derived: tr('derivato'), estimated: tr('stimato') });
const REASON_WORD = () => ({
  'no-source': tr('la fonte manca (una versione vecchia di Claude Code, o un campo che non c\'è)'),
  'not-watched': tr('Platypus non ha seguito questa sessione dal vivo'),
  'too-short': tr('la prima richiesta è troppo corta'),
  error: tr('il calcolo non è riuscito'),
  'not-applicable': tr('troppo poco da contare'),
});
const ENUMS = () => ({
  lang: { it: tr('italiano'), en: tr('inglese'), other: tr('altra lingua'), unknown: tr('non si sa (troppo corta)') },
  limit: { known: tr('noto'), inferred: tr('dedotto') },
  perm: { default: tr('chiede ogni volta'), acceptEdits: tr('accetta le modifiche'), plan: tr('piano'), auto: tr('automatico'), bypassPermissions: tr('senza permessi'), dontAsk: tr('non chiede'), other: tr('altro') },
  runner: { other: tr('altro') },
  fb: { off: tr('spento'), shadow: tr('in ombra'), on: tr('acceso'), experiment: tr('esperimento'), other: tr('altro') },
  guard: { off: tr('spenta'), on: tr('accesa'), auto: tr('automatica'), other: tr('altro') },
  entry: { other: tr('altro') },
  loop: { interactive: tr('interattivo'), loop: tr('/loop'), scripted: tr('da script'), scheduled: tr('programmato'), cowork: tr('Cowork') },
  certainty: { certain: tr('certa'), high: tr('alta'), medium: tr('media'), low: tr('bassa') },
  ending: { finished: tr('finita'), interrupted: tr('interrotta'), 'api-error': tr('errore dell\'API'), 'stopped-by-hook': tr('fermata da un hook'), open: tr('rimasta aperta') },
  effort: {},
  verified: { yes: tr('sì'), no: tr('no'), 'no-tests': tr('il progetto non ha test'), 'no-edits': tr('nessuna modifica') },
});
const ORIGIN_WORD = () => ({ human: tr('la persona'), peer: tr('un altro agente'), task_notification: tr('la notifica di un compito'), scheduled: tr('un orario'), auto_continuation: tr('una continuazione automatica'), host_synthetic: tr('l\'app'), sdk: tr('l\'SDK'), other: tr('altro') });
const CAT_WORD = () => ({ fixed: tr('parte fissa'), memory: tr('memoria'), summary: tr('riassunto'), 'history-text': tr('risposte precedenti'), 'history-thinking': tr('ragionamenti precedenti'), 'tool-calls': tr('chiamate agli strumenti'), 'tool-results': tr('risultati degli strumenti'), reminders: tr('promemoria di sistema'), 'hook-context': tr('contesto degli hook'), platypus: tr('contesto di Platypus'), 'agent-mail': tr('messaggi di altri agenti'), 'your-prompt': tr('il tuo prompt') });
const CLASS_WORD = () => ({ test: tr('test'), lint: tr('lint'), typecheck: tr('controllo dei tipi'), build: tr('build'), format: tr('formattazione') });
const FB_WORD = () => ({ sessionLessons: tr('lezioni della sessione'), elder: tr('il Nonno'), loop: tr('giri a vuoto'), stale: tr('ricordi scaduti'), claims: tr('affermazioni senza prove'), drift: tr('deriva'), fear: tr('paura'), contextDiet: tr('dieta del contesto') });
// il tipo di un sottoagente che non è definito né di serie: l'impronta lo tiene come 'other' (CMP-PRIV-3); in parole
// "altri sottoagenti", mai la parola grezza (CMP-REAL-3)
const AGENT_WORD = k => (k === 'other' ? tr('altri sottoagenti') : k);
const ROLE_WORD = () => ({ review: tr('revisore'), implement: tr('esecutore'), explore: tr('esplorazione'), other: tr('altro') });
const MEM_ROLE = () => ({ project: tr('del progetto'), 'project-local': tr('locale del progetto'), 'auto-memory': tr('memoria automatica'), user: tr('dell\'utente'), other: tr('altro'), unknown: tr('sconosciuto') });
// i gruppi di C11 (K7): le categorie dell'ingresso del pacco in cinque, più l'uscita per il costo
const GROUP_WORD = () => ({ fixed: tr('parte fissa'), memory: tr('memoria'), toolResults: tr('risultati degli strumenti'), prompt: tr('parole della persona'), other: tr('il resto (storia, promemoria, altri agenti)'), output: tr('uscita') });
const DECISION_WORD = () => ({ config: tr('regola'), user_temporary: tr('persona, una volta'), user_permanent: tr('persona, per sempre'), hook: tr('hook'), rule: tr('regola'), classifier: tr('classificatore'), mode: tr('modo'), safetyCheck: tr('controllo di sicurezza'), subcommandResults: tr('sottocomandi'), other: tr('altro') });

// il nome di una parte (con la chiave, per le mappe)
function partName(c) {
  const k = c.key;
  const N = {
    'P1.typed': tr('messaggi della persona'), 'P1.queued': tr('messaggi scritti mentre l\'agente lavorava'),
    'P2.chars': tr('lunghezza della prima richiesta (caratteri)'), 'P2.tokens': tr('lunghezza della prima richiesta (token)'),
    'P3.headings': tr('titoli nella prima richiesta'), 'P3.lists': tr('voci di elenco nella prima richiesta'), 'P3.fences': tr('blocchi di codice nella prima richiesta'), 'P3.refs': tr('riferimenti a file nella prima richiesta'),
    'P4.flag': tr('prima richiesta: criteri di accettazione'), 'P4.count': tr('parole di vincolo nella prima richiesta'),
    P5: tr('lingua della prima richiesta'), P6: tr('correzioni probabili'),
    'P7.asked': tr('domande dell\'agente alla persona'), 'P7.answered': tr('domande con risposta'), 'P7.exitPlan': tr('piani proposti (ExitPlanMode)'),
    P8: tr('interruzioni'), P9: tr('testo della prima richiesta'),
    'C1.mean': tr('parte fissa per chiamata, tutti gli agenti (media, token)'), 'C1.max': tr('parte fissa per chiamata, tutti gli agenti (massimo, token)'), 'C1.share': tr('parte fissa sull\'ingresso'),
    'C3.calls': tr('chiamate alle skill'), 'C3.listingChars': tr('elenco delle skill (caratteri)'),
    'C4.share': tr('risultati degli strumenti sull\'ingresso'),
    'C5.per100Calls': tr('affitto dei blocchi (token ogni 100 chiamate)'), 'C5.perBlock': tr('affitto medio di un blocco (token)'),
    'C6.count': tr('compattazioni'), 'C6.auto': tr('compattazioni automatiche'), 'C6.manual': tr('compattazioni a mano'), 'C6.meanPreTokens': tr('token prima di una compattazione (media)'),
    'C7.max': tr('riempimento massimo del contesto'), 'C7.p90': tr('riempimento del contesto (90° percentile)'), 'C7.limit': tr('limite del contesto'),
    C9: tr('ragionamento sull\'uscita'),
    'C10.cacheReadRate': tr('ingresso letto dalla cache'), 'C10.shapes': tr('forme diverse della richiesta'), 'C10.cwAfterChange': tr('cache scritta dopo un cambio di forma (token)'), 'C10.deferredLoaded': tr('strumenti differiti caricati'),
    'C11.fixed0': tr('parte fissa per chiamata all\'inizio, capo (token)'), 'C11.memory0': tr('memoria per chiamata all\'inizio, capo (token)'),
    'C11.fixedGrowth': tr('parte fissa cresciuta durante la sessione, capo (token)'),
    'H2.default': tr('modo dei permessi predefinito'), 'H2.last': tr('modo dei permessi alla fine'), 'H2.changes': tr('cambi del modo dei permessi'),
    'H3.servers': tr('server MCP'), 'H3.unloaded': tr('server MCP configurati e non caricati'),
    'H4.ours': tr('hook di Platypus'), 'H4.ran': tr('hook partiti'), 'H4.failed': tr('hook falliti'), 'H4.stopped': tr('volte che un hook ha fermato l\'agente'),
    'H5.agents': tr('agenti definiti'), 'H5.skills': tr('skill definite'),
    'H6.runner': tr('chi lancia i comandi del progetto'),
    'H7.guard': tr('interruzione (la guardia)'),
    'H8.version': tr('versione di Claude Code'), 'H8.entrypoint': tr('da dove è partita'),
    'H9.used': tr('plugin usati'), 'H9.defined': tr('plugin definiti'), 'H9.enabled': tr('plugin abilitati'), 'H9.other': tr('skill di plugin non installati'),
    'H10.subagents': tr('decisioni sui permessi nei sottoagenti'),
    'L1.kind': tr('forma del lavoro'), 'L1.certainty': tr('certezza della forma'),
    'L2.actions': tr('azioni'), 'L2.perMessage': tr('azioni per messaggio della persona'),
    'L3.verifier': tr('verificatore'), 'L3.count': tr('sottoagenti'), 'L3.parallel': tr('sottoagenti al lavoro insieme (al massimo)'), 'L3.forks': tr('fork'), 'L3.teams': tr('squadre'), 'L3.types': tr('tipi di sottoagente'),
    'L4.plan': tr('piano con caselle'), 'L4.board': tr('lista delle cose da fare'), 'L4.ticked': tr('caselle spuntate'), 'L4.open': tr('caselle aperte alla fine'), 'L4.pathHash': tr('file del piano'),
    'L5.turnsEnded': tr('turni finiti dall\'agente'), 'L5.fixCycles': tr('cicli di correzione'),
    L6: tr('come è finita'), L7: tr('volte che un hook ha impedito di finire'),
  };
  const key = c.part ? c.id + '.' + c.part : c.id;
  switch (key) {
    case 'P10': return tr('turni che vengono da {origin}', { origin: ORIGIN_WORD()[k] || k });
    case 'C3.by': return tr('chiamate alla skill {name}', { name: k });
    case 'C8': return tr('ingresso: {cat}', { cat: CAT_WORD()[k] || k });
    case 'C11.carried': return tr('token portati nella sessione: {what}', { what: GROUP_WORD()[k] || k });
    case 'C11.produced': return tr('token prodotti nella sessione: {what}', { what: GROUP_WORD()[k] || k });
    case 'C11.costBy': return tr('costo stimato: {what}', { what: GROUP_WORD()[k] || k });
    case 'H1.models': return k === 'lead' ? tr('modello del capo') : tr('modello di {agent}', { agent: AGENT_WORD(k) });
    case 'H1.effort': return k === 'lead' ? tr('effort del capo') : tr('effort di {agent}', { agent: AGENT_WORD(k) });
    case 'H3.tools': return tr('server MCP {name}', { name: k });
    case 'H3.toolList': return tr('server MCP {name}', { name: k });
    case 'H4.handlers': return tr('hook su {event}', { event: k });
    case 'H4.commands': return tr('hook su {event}', { event: k });
    case 'H5.agentFile': return tr('agente definito {name}', { name: k });
    case 'H5.skillFile': return tr('skill definita {name}', { name: k });
    case 'H6.available': return tr('{what} disponibile nel progetto', { what: CLASS_WORD()[k] || k });
    case 'H6.ran': return tr('{what} lanciati dall\'agente', { what: CLASS_WORD()[k] || k });
    case 'H7.feedback': return tr('feedback «{name}»', { name: FB_WORD()[k] || k });
    case 'H10.source': return tr('decisioni sui permessi: {who}', { who: DECISION_WORD()[k] || k });
    case 'L3.roles': return tr('sottoagenti con ruolo {role}', { role: ROLE_WORD()[k] || k });
  }
  return N[key] || key;
}

// i numeri nella lingua di Platypus (con il separatore delle migliaia anche a quattro cifre: "1.000", non "1000")
function nf(opts) {
  try { return new Intl.NumberFormat(i18n.localeTag(), { useGrouping: 'always', ...opts }); } catch { return new Intl.NumberFormat(i18n.localeTag(), opts); }
}
function fmtValue(type, v, fam) {
  if (v === null || v === undefined) return '—';
  switch (type) {
    case 'num': return nf({ maximumFractionDigits: 2 }).format(v);
    case 'est': return '≈' + nf({ maximumFractionDigits: 0 }).format(sig2(v));
    case 'share': return nf({ style: 'percent', maximumFractionDigits: 0 }).format(v);
    case 'rate': return nf({ maximumFractionDigits: 1 }).format(v);
    case 'usd': return '≈' + usd(v);
    case 'flag': return v ? tr('sì') : tr('no');
    case 'presence': return v ? tr('presente') : tr('assente');
    case 'name': return String(v);
    case 'models': return Array.isArray(v) && v.length ? v.join(' + ') : '—';
  }
  if (type.startsWith('enum:')) { const d = ENUMS()[type.slice(5)] || {}; return d[v] || String(v); }
  if (fam) { const d = ENUMS()[fam] || {}; return d[v] || String(v); }
  return String(v);
}
const minus = '−';
// dollari con le cifre che servono: una parte di una sessione può valere qualche decimo di centesimo
const usd = v => i18n.money(v, Math.abs(v) >= 1 ? 2 : Math.abs(v) >= 0.01 ? 3 : 4);
function signed(n, s) { return (n > 0 ? '+' : n < 0 ? minus : '') + s; }
const points = d => { const p = Math.round(d * 100); return trn('{n} punto', '{n} punti', Math.abs(p), { n: signed(p, nf({ maximumFractionDigits: 0 }).format(Math.abs(p))) }); };
// la differenza B − A; di una stima, la differenza vera arrotondata (non la differenza di due arrotondamenti)
function fmtDelta(type, a, b, label) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const d = b - a;
  if (type === 'share') return points(d);
  if (type === 'usd') return signed(d, '≈' + usd(Math.abs(d)));
  if (type === 'est' || (label === 'estimated' && type === 'num' && Math.abs(d) >= 100)) return signed(d, '≈' + nf({ maximumFractionDigits: 0 }).format(sig2(Math.abs(d))));
  return signed(d, nf({ maximumFractionDigits: type === 'rate' ? 1 : 2 }).format(Math.abs(d)));
}

// la riga di una differenza. sides: { a, b } i nomi dei due lati al posto di A e B (K6: corse e varianti)
function changeText(c, sides = null) {
  const name = partName(c);
  switch (c.type) {
    case 'hash':
      if (c.id === 'H3') return tr('{name}: stesso numero di strumenti, elenco diverso', { name });
      if (c.id === 'H4') return tr('{name}: stesso numero di hook, comandi diversi', { name });
      if (c.id === 'H5') return tr('{name}: file diverso', { name });
      return tr('{name}: diverso', { name });
    case 'set': {
      const bits = [];
      if (c.id === 'L3' && c.part === 'types') c = { ...c, onlyA: c.onlyA.map(AGENT_WORD), onlyB: c.onlyB.map(AGENT_WORD) };
      if (sides) {
        // K6: i due lati hanno un nome (la corsa di riferimento e un'altra corsa, due varianti)
        if (c.onlyA.length) bits.push(tr('solo in {side}: {names}', { side: sides.a, names: c.onlyA.join(', ') }));
        if (c.onlyB.length) bits.push(tr('solo in {side}: {names}', { side: sides.b, names: c.onlyB.join(', ') }));
        return name + ': ' + bits.join(' · ');
      }
      if (c.onlyA.length) bits.push(tr('solo in A: {names}', { names: c.onlyA.join(', ') }));
      if (c.onlyB.length) bits.push(tr('solo in B: {names}', { names: c.onlyB.join(', ') }));
      return name + ': ' + bits.join(' · ');
    }
    case 'file': {
      const who = c.path ? tr('file di memoria {path}', { path: c.path }) : tr('file di memoria fuori dal progetto ({role})', { role: MEM_ROLE()[c.role] || c.role });
      if (sides) {
        if (c.status === 'onlyA') return trn('{file}: solo in {side} ({n} riga)', '{file}: solo in {side} ({n} righe)', c.linesA, { file: who, side: sides.a, n: fmtValue('num', c.linesA) });
        if (c.status === 'onlyB') return trn('{file}: solo in {side} ({n} riga)', '{file}: solo in {side} ({n} righe)', c.linesB, { file: who, side: sides.b, n: fmtValue('num', c.linesB) });
        const d = (c.linesB || 0) - (c.linesA || 0);
        return d ? trn('{file}: diverso, in {side} {delta} riga', '{file}: diverso, in {side} {delta} righe', Math.abs(d), { file: who, side: sides.b, delta: signed(d, fmtValue('num', Math.abs(d))) }) : tr('{file}: diverso (stesse righe, testo diverso)', { file: who });
      }
      if (c.status === 'onlyA') return trn('{file}: solo in A ({n} riga)', '{file}: solo in A ({n} righe)', c.linesA, { file: who, n: fmtValue('num', c.linesA) });
      if (c.status === 'onlyB') return trn('{file}: solo in B ({n} riga)', '{file}: solo in B ({n} righe)', c.linesB, { file: who, n: fmtValue('num', c.linesB) });
      const d = (c.linesB || 0) - (c.linesA || 0);
      return d ? trn('{file}: diverso, in B {delta} riga', '{file}: diverso, in B {delta} righe', Math.abs(d), { file: who, delta: signed(d, fmtValue('num', Math.abs(d))) }) : tr('{file}: diverso (stesse righe, testo diverso)', { file: who });
    }
  }
  if (c.id === 'H3' && c.part === 'tools') return tr('{name}: {a} → {b} strumenti', { name, a: fmtValue('num', c.a), b: fmtValue('num', c.b) });
  const a = fmtValue(c.type, c.a), b = fmtValue(c.type, c.b);
  const delta = numType(c.type) ? fmtDelta(c.type, c.a, c.b, c.label) : null;
  const line = delta ? tr('{name}: {a} → {b} ({delta})', { name, a, b, delta }) : tr('{name}: {a} → {b}', { name, a, b });
  if (c.id === 'C11' && c.part === 'fixed0') return line + '; ' + splitText(c.split, sides);
  return line;
}
// la divisione della differenza della parte fissa per server MCP (K7, regola 3.1): una divisione contabile, con il resto
// scritto; "solo in B" quando il server c'è da una parte sola. Al più quattro server per nome, gli altri insieme
const SPLIT_MAX = 4;
function splitText(s, sides = null) {
  if (!s || !s.available) return tr('la divisione per server MCP non c\'è (Claude Code più vecchio: la forma della richiesta non è registrata da tutte e due le parti)');
  const d = x => fmtDelta('est', 0, x, 'estimated');
  const side = w => (w === 'a' ? (sides ? sides.a : 'A') : (sides ? sides.b : 'B'));
  const shown = s.servers.slice(0, SPLIT_MAX).map(x => (x.only
    ? tr('gli strumenti di {server} {d} (solo in {side})', { server: x.name, d: d(x.d), side: side(x.only) })
    : tr('gli strumenti di {server} {d}', { server: x.name, d: d(x.d) })));
  const more = s.servers.slice(SPLIT_MAX);
  if (more.length) shown.push(trn('{n} altro server {d}', 'altri {n} server {d}', more.length, { n: more.length, d: d(more.reduce((t, x) => t + x.d, 0)) }));
  if (!shown.length) return tr('nessun server MCP cambia: la differenza è tutta nel resto (prompt di sistema, strumenti di serie, elenchi)');
  return tr('di cui {parts}; il resto {rest} (prompt di sistema, strumenti di serie, elenchi)', { parts: listOf(shown), rest: d(s.rest) });
}
// la riga di una caratteristica non misurata da una parte
const FEATURE_WORD = () => ({
  P1: tr('messaggi della persona'), P2: tr('lunghezza della prima richiesta'), P3: tr('struttura della prima richiesta'), P4: tr('vincoli e criteri di accettazione'), P5: tr('lingua della prima richiesta'),
  P6: tr('correzioni probabili'), P7: tr('domande dell\'agente'), P8: tr('interruzioni'), P9: tr('testo della prima richiesta'), P10: tr('origine dei turni'),
  C1: tr('parte fissa'), C2: tr('file di memoria'), C3: tr('skill usate'), C4: tr('risultati degli strumenti'), C5: tr('affitto dei blocchi'), C6: tr('compattazioni'), C7: tr('riempimento del contesto'),
  C8: tr('ingresso per categoria'), C9: tr('ragionamento'), C10: tr('cache'), C11: tr('peso degli strati'),
  H1: tr('modelli ed effort'), H2: tr('modo dei permessi'), H3: tr('server MCP'), H4: tr('hook'), H5: tr('agenti e skill definiti'), H6: tr('test e lint'), H7: tr('feedback e guardia di Platypus'),
  H8: tr('versione di Claude Code'), H9: tr('plugin'), H10: tr('decisioni sui permessi'),
  L1: tr('forma del lavoro'), L2: tr('autonomia'), L3: tr('sottoagenti'), L4: tr('piano con caselle'), L5: tr('iterazioni'), L6: tr('come è finita'), L7: tr('condizioni di arresto'),
});
// una riga di spiegazione per le parole meno ovvie (si vede passando sopra la riga)
const GLOSS = () => ({
  C1: tr('parte fissa: le istruzioni di sistema e degli strumenti, che partono uguali a ogni chiamata a Claude'),
  C5: tr('affitto dei blocchi: i token che un blocco del contesto costa per ogni chiamata in cui viaggia, finché una compattazione non lo toglie'),
  C6: tr('compattazione: Claude Code riassume la conversazione quando il contesto si riempie'),
  C10: tr('cache: la parte dell\'ingresso già vista nella chiamata prima, che costa meno'),
  C11: tr('peso degli strati: i token che ogni parte porta (stime dal pacco). Per chiamata del capo all\'inizio è preparazione; sommati sulla sessione è andamento'),
  H1: tr('effort: quanto ragiona il modello prima di rispondere, un\'impostazione di Claude Code'),
  H3: tr('MCP: server esterni che danno all\'agente strumenti in più'),
  H4: tr('hook: comandi che Claude Code lancia da solo in certi momenti (prima di uno strumento, alla fine di un turno…)'),
  L3: tr('sottoagenti: altri agenti che il capo lancia per una parte del lavoro; un fork parte con la conversazione del capo'),
});
function noneText(n) {
  const name = n.part === null ? FEATURE_WORD()[n.id] || n.id : partName(n);
  const why = REASON_WORD()[n.reason] || REASON_WORD()['no-source'];
  return n.side === 'a' ? tr('{name}: non misurato in A · {why}', { name, why }) : tr('{name}: non misurato in B · {why}', { name, why });
}

// gli esiti: il nome, le due cifre, la differenza (B − A), l'unità
const OUTCOME_WORD = () => ({
  'O1.todosDone': tr('cose da fare completate'), 'O1.releases': tr('commit, PR e tag'), 'O1.boxesTicked': tr('caselle del piano spuntate'),
  O2: tr('chiusa con prove (test verdi dopo l\'ultima modifica)'),
  'O3.wallMs': tr('durata'), 'O3.activeMs': tr('tempo attivo'), 'O3.costUSD': tr('costo'),
  'O4.total': tr('interventi della persona'), 'O4.answered': tr('permessi risposti'), 'O4.userRejected': tr('rifiuti della persona'), 'O4.corrections': tr('correzioni probabili'), 'O4.interruptions': tr('interruzioni'),
  'O5.per100': tr('strumenti falliti ogni 100 azioni'),
  'O6.loops': tr('insistenze (lo stesso errore di nuovo)'), 'O6.stuck': tr('segni di blocco'), 'O6.flaky': tr('esiti instabili'),
  O7: tr('sorprese'), 'O8.bad': tr('affermazioni senza prove'),
  'O9.files3': tr('file modificati 3 volte o più'), 'O9.maxEdits': tr('modifiche al file più toccato'), 'O9.reverts': tr('comandi che annullano modifiche'),
  O10: tr('paure mancate'), 'O11.per100': tr('chiamate finite in un errore dell\'API'),
});
function durText(ms) {
  const m = Math.round(Math.abs(ms) / 60000);
  return m < 60 ? tr('{m} min', { m }) : tr('{h} h {mm}', { h: Math.floor(m / 60), mm: String(m % 60).padStart(2, '0') });
}
const pct = v => nf({ style: 'percent', maximumFractionDigits: 0 }).format(v);
function outcomeValue(row, s, few) {
  if (s.empty) return '—';
  if (s.value === null) return tr('non misurato');
  // O11 (K7): sempre "x su n chiamate"; ogni 100 solo da RATE_MIN chiamate
  if (row.unit === 'calls') {
    const of = s.of === null || s.of === undefined ? null : s.of;
    if (of === null || s.errors === null) return nf({ maximumFractionDigits: 1 }).format(s.value);
    const base = trn('{n} su {of} chiamata', '{n} su {of} chiamate', of, { n: nf().format(s.errors), of: nf().format(of) });
    return few ? base : tr('{base} ({v} ogni 100)', { base, v: nf({ maximumFractionDigits: 1 }).format(s.value) });
  }
  if (few) return tr('troppo poche azioni');
  switch (row.unit) {
    case 'duration': return durText(s.value);
    case 'money': return i18n.money(s.value) + (s.subscription ? ' ' + tr('(equivalente, con l\'abbonamento)') : s.source === 'prices' ? ' ' + tr('(stima dai prezzi)') : '');
    case 'enum': return (ENUMS().verified)[s.value] || String(s.value);
    case 'rate': return nf({ maximumFractionDigits: 1 }).format(s.value);
    case 'ratio': return s.of === null ? nf().format(s.value) : tr('{n} su {of} ({p})', { n: nf().format(s.value), of: nf().format(s.of), p: pct(s.share) });
  }
  return nf({ maximumFractionDigits: 2 }).format(s.value);
}
function outcomeDiff(row) {
  if (row.unit === 'enum') return row.same === undefined ? null : row.same ? tr('uguale') : tr('diverso');
  if (row.diff === undefined) return null;
  if (row.unit === 'ratio') return points(row.diff);
  if (row.unit === 'duration') return signed(row.diff, durText(row.diff));
  if (row.unit === 'money') return signed(row.diff, i18n.money(Math.abs(row.diff)));
  if (row.unit === 'calls') return tr('{v} ogni 100 chiamate', { v: signed(row.diff, nf({ maximumFractionDigits: 1 }).format(Math.abs(row.diff))) });
  return signed(row.diff, nf({ maximumFractionDigits: row.unit === 'rate' ? 1 : 2 }).format(Math.abs(row.diff)));
}
// la nota sotto il nome di un esito: il denominatore di ogni valore ogni 100, e che cosa conta O4
function outcomeNote(row, key) {
  const n = v => (v === null || v === undefined ? '?' : nf().format(v));
  if (row.actions) return tr('su A {a} · B {b} azioni; un valore da circa {min} azioni per parte', { a: n(row.actions.a), b: n(row.actions.b), min: RATE_MIN });
  if (row.calls) return tr('su A {a} · B {b} chiamate a Claude; ogni 100 da circa {min} chiamate per parte', { a: n(row.calls.a), b: n(row.calls.b), min: RATE_MIN });
  if (key === 'O4.total') return tr('comprende le correzioni probabili e le interruzioni');
  return null;
}

// la frase di lettura: i tipi di lavoro, in che cosa le due sessioni differiscono, e il limite di due sessioni.
// Mai "causa", mai "meglio"; un livello senza differenze non è escluso, e il compito, il caso e quello che Platypus non
// misura si dicono sempre
function listOf(words) {
  try { return new Intl.ListFormat(i18n.localeTag(), { style: 'long', type: 'conjunction' }).format(words); } catch { return words.join(', '); }
}
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const LAYER_IN = () => ({ prompt: tr('nel prompt'), context: tr('nel contesto'), harness: tr('nell\'harness'), loop: tr('nel loop') });
// kindNames: { a, b } i nomi dei due tipi (tipi diversi); projects: { a, b, same } i nomi dei progetti e se è lo stesso
// kindFirst: il progetto di un tipo "stessa prima richiesta" senza nome (la frase dice solo quello, senza ripetere
// "stesso tipo di lavoro: stessa prima richiesta")
function kindSentence({ kind = 'unknown', kindName = null, kindNames = null, projects = null, kindFirst = null } = {}) {
  if (kind === 'different') {
    return kindNames && kindNames.a && kindNames.b
      ? tr('Tipi di lavoro diversi ({a} · {b}): il confronto mescola il lavoro con il modo in cui è stato fatto.', { a: kindNames.a, b: kindNames.b })
      : tr('Tipi di lavoro diversi: il confronto mescola il lavoro con il modo in cui è stato fatto.');
  }
  if (kind === 'same' && kindFirst) return tr('Stessa prima richiesta in {project}.', { project: kindFirst });
  if (kind === 'same') return kindName ? tr('Stesso tipo di lavoro: {name}.', { name: kindName }) : tr('Stesso tipo di lavoro.');
  if (projects && projects.same === false) {
    return tr('Due progetti diversi ({a}, {b}) e nessun tipo di lavoro in comune: il confronto mescola il compito con il modo in cui è stato fatto.', { a: projects.a || tr('progetto'), b: projects.b || tr('progetto') });
  }
  return tr('Platypus non sa se le due sessioni sono lo stesso tipo di lavoro: il confronto può mescolare il lavoro con il modo in cui è stato fatto.');
}
function readingText(reading, opts = {}) {
  const IN = LAYER_IN();
  const out = [kindSentence(opts)];
  const ins = ls => listOf(ls.map(l => IN[l]));
  const { changed, same, thin, unmeasured } = reading;
  const m = reading.setupChanges || 0, beh = reading.behaviourChanges || 0;
  if (changed.length) {
    out.push(tr('Le due sessioni differiscono in quello che era stato preparato prima: {layers}.', { layers: ins(changed) }));
    if (same.length) out.push(tr('{layers} non differisce niente di quello che Platypus misura.', { layers: cap(ins(same)) }));
    if (beh) out.push(trn('Durante il lavoro è andata diversamente anche {n} cosa misurata.', 'Durante il lavoro sono andate diversamente anche {n} cose misurate.', beh, { n: beh }));
  } else if (same.length) {
    out.push(beh
      ? tr('La preparazione sembra la stessa, in quello che Platypus misura; le due sessioni sono andate diversamente durante il lavoro.')
      : tr('La preparazione sembra la stessa, in quello che Platypus misura, e anche durante il lavoro non differisce niente di quello che misura.'));
  }
  if (thin.length) out.push(tr('{layers} ci sono troppo pochi dati per confrontare la preparazione.', { layers: cap(ins(thin)) }));
  if (unmeasured.length) out.push(tr('{layers} mancano i dati: non si può confrontare.', { layers: cap(ins(unmeasured)) }));
  if (m > 1) out.push(tr('Con due sessioni non si può dire se questi cambiamenti abbiano a che fare con la differenza negli esiti, né quale: contano anche il compito, il caso e quello che Platypus non misura.'));
  else if (m === 1) out.push(tr('Con due sessioni non si può dire se questa differenza abbia a che fare con la differenza negli esiti: contano anche il compito, il caso e quello che Platypus non misura.'));
  else out.push(tr('Una differenza negli esiti può venire dal compito, dal caso o da quello che Platypus non misura.'));
  return out;
}

// le parole di tutto il confronto: { layers: { prompt: { status, compared, total, setupLines, behaviourLines, … } },
// outcomes, neither, reading }. Ogni riga ha l'etichetta (label), la sua parola e la sua lettera (M, D, S / M, D, E)
const LETTER = () => { const w = LABEL_WORD(); return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v.charAt(0).toUpperCase()])); };
function describe(d, opts = {}) {
  const LW = LABEL_WORD(), LL = LETTER(), FW = FEATURE_WORD(), G = GLOSS();
  const lab = l => ({ label: l || null, labelText: l ? LW[l] : null, letter: l ? LL[l] : null });
  const line = c => ({ id: c.id, nature: c.nature, ...lab(c.label), text: changeText(c, opts.sides || null), help: G[c.id] || null });
  const layers = {};
  for (const layer of LAYERS) {
    const L = d.layers[layer], st = L.setup;
    const setupLines = L.changes.filter(c => c.nature === S).map(line);
    const behaviourLines = L.changes.filter(c => c.nature !== S).map(line);
    layers[layer] = {
      status: st.status, compared: st.compared, total: st.total,
      changed: st.changed.length, same: st.same.length, behaviour: L.behaviour.changed.length,
      unmeasured: L.unmeasured.length, neither: L.both.length,
      sameNames: st.same.map(id => FW[id] || id), neitherNames: L.both.map(id => FW[id] || id),
      setupLines, behaviourLines,
      lines: [...setupLines, ...behaviourLines],
      notMeasured: L.none.map(n => ({ id: n.id, side: n.side, text: noneText(n) })),
    };
  }
  const OW = OUTCOME_WORD();
  const outcomesOut = d.outcomes.rows.map(r => {
    const key = r.part ? r.id + '.' + r.part : r.id;
    const o = { id: r.id, part: r.part, name: OW[key] || key, unit: r.unit, ...lab(r.label),
      a: outcomeValue(r, r.a, r.few && r.few.a), b: outcomeValue(r, r.b, r.few && r.few.b), diff: outcomeDiff(r), note: outcomeNote(r, key) };
    if (r.per100) {
      const f = v => nf({ maximumFractionDigits: 1 }).format(v), n = v => nf().format(v);
      o.per100 = r.per100.ok
        ? { ok: true, text: tr('ogni 100 azioni: A {a} (su {na}) · B {b} (su {nb})', { a: f(r.per100.a), b: f(r.per100.b), na: n(r.per100.actA), nb: n(r.per100.actB) }) }
        : { ok: false, text: tr('ogni 100 azioni: troppo poche azioni (A {na}, B {nb}; ne servono circa {min} per parte)', { na: n(r.per100.actA), nb: n(r.per100.actB), min: RATE_MIN }) };
    }
    return o;
  });
  const legend = ['measured', 'derived', 'estimated'].map(l => LL[l] + ' ' + LW[l]).join(' · ');
  return {
    layers, outcomes: outcomesOut, neither: d.outcomes.neither.map(k => OW[k] || k), actions: d.outcomes.actions, rated: d.outcomes.rated, rateMin: d.outcomes.rateMin,
    legend, letters: LL,
    reading: { kind: opts.kind || 'unknown', changed: d.reading.changed, same: d.reading.same, thin: d.reading.thin, unmeasured: d.reading.unmeasured,
      setupChanges: d.reading.setupChanges, behaviourChanges: d.reading.behaviourChanges, sentences: readingText(d.reading, opts) },
  };
}

module.exports = { diff, describe, kindRelation, readingText, kindSentence, LAYERS, IDS, PARTS, SPECIAL_PARTS, NATURE, OUTCOME_ROWS, TOL, RATE_MIN, partsOf, natureOf, atStart, planExisted, sig2,
  ENUMS, FB_WORD, CLASS_WORD, MEM_ROLE, LABEL_WORD, LETTER, durText, nf, // le parole dei valori, anche per gli SCHEMI (K5)
  FEATURE_WORD, changeText, // e per gli ESPERIMENTI (K6)
  fixedSplit, splitText, GROUP_WORD, fmtDelta, fmtValue, partName, AGENT_WORD }; // e per il peso degli strati negli ESPERIMENTI (K7)
