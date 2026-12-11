'use strict';
// Gli SCHEMI: molte sessioni insieme (2.21, K5 di docs/plans/2.21-session-comparison.md). Il metodo l'ha deciso lo
// statistico prima del codice (.review/2.21/statistician-k5-2026-12-10.md, regole 1–9, CMP-STAT-12..15): qui si segue.
//
// Da tutte le impronte utilizzabili di un AMBITO (un tipo di lavoro, oppure un progetto intero con l'avviso "tipi di
// lavoro diversi mescolati") si fa una tabella: gli ELEMENTI (com'era fatta la sessione) contro gli ESITI. Per ogni
// coppia con almeno MIN_N sessioni con l'elemento e MIN_N senza, la differenza tra i due gruppi con l'intervallo al 95%.
//
// GLI ELEMENTI (regola 1). Vengono dalle parti di PREPARAZIONE (diff.js NATURE): quello che si decide prima. Più un gruppo
// corto "durante la sessione" (verificatore lanciato, sottoagenti, due insieme, squadra, lista delle cose da fare, skill
// usata, compattazione): scelte sulla forma del lavoro. Tutto il resto dell'andamento non è mai un elemento: sono esiti
// travestiti (più messaggi = sessione più lunga). Una regola sola per tipo di parte, nessuna ricerca del taglio migliore:
//   flag            sì / no
//   insieme, nomi   un elemento per nome: "ha X"
//   elenco chiuso   uno contro gli altri, per valore; con due soli valori, una riga sola
//   conteggi        > 0 contro 0
//   misure          sopra la mediana dell'ambito contro il resto, con la soglia scritta
// Gli hash e la versione di Claude Code non sono elementi: servono solo a dire "cambiato una volta nel tempo".
// Sconosciuto non è assente: una sessione dove la parte manca esce da quella riga (da tutte e due le parti). Le parti
// lette dalle impostazioni e calcolate dopo più di 24 ore (etichetta stimata) sono sconosciute: seguono l'età della
// sessione, non la sessione (CMP-STAT-3, CMP-COMPARE-6). Dentro un tipo "stessa prima richiesta" le parti P2–P5 (la
// prima richiesta) si nascondono: sono uguali per costruzione.
//
// GLI ESITI (regola 2), otto colonne: O2 chiusa con prove, O8 affermazioni senza prove (quota per sessione), O5 strumenti
// falliti e O4 interventi della persona ogni 100 azioni, O6 segni di giro a vuoto, O9 rilavorazione, O3 tempo attivo e
// costo (in scala logaritmica: si mostra il rapporto delle medie geometriche). Differenze assolute (punti, ogni 100),
// mai "23% in meno"; i valori dei due gruppi sempre scritti.
//
// MOLTI CONFRONTI (regola 3). Benjamini–Hochberg a q = 0,10 su TUTTE le righe valide della vista, in tutti i livelli:
// nascondere un livello toglie righe dalla vista, mai dalla famiglia. I p sono esatti (Fisher per le proporzioni, t di
// Welch per le medie, experiments.js): l'approssimazione normale raddoppia le righe false (CMP-STAT-12). Tre gradini:
//   spicca             passa la correzione e l'intervallo esclude lo 0: "associato, non provato";
//   potrebbe essere il caso   l'intervallo esclude lo 0 ma non passa: uno di m confronti, da confermare;
//   nessuna differenza chiara l'intervallo comprende lo 0 (ripiegate).
//
// ELEMENTI CHE VANNO INSIEME (regola 5): accordo >= 90% e phi >= 0,6 (o il contrario) → una riga sola ("non si
// distinguono"), che conta una volta; quasi annidati → "quasi sempre insieme a Y"; |phi| >= 0,5 → "spesso insieme a Y".
//
// NEL TEMPO (regola 7): le sessioni in ordine di inizio; un elemento che è cambiato una volta sola (un taglio, al più il
// 10% fuori posto) esce dai gradini e diventa un prima e dopo. Resta nel conto dei confronti.
//
// COPPIE ESCLUSE (EXCLUDED): identità o denominatori comuni, non associazioni (CMP-STAT-2, CMP-STAT-8).
//
// PRIVACY: in uscita solo numeri, nomi già ammessi nell'impronta (modelli, server MCP, skill, agenti, eventi degli hook,
// percorsi relativi dei file di memoria, versioni di Claude Code) e le parole di Platypus. Mai un hash, mai testo.
//
// Le parti: elementsOf (impronte → matrice), analyse (matrice → numeri, puro, senza lingua), describe (numeri → parole),
// load (lo storico → le impronte di un ambito) e Patterns (la cache per l'API).

const i18n = require('../../i18n');
const { tr, trn } = i18n;
const X = require('../experiments');
const D = require('./diff');

const { MIN_N, MIN_ACTIONS } = X;
const Q = 0.10;                     // il tasso di false scoperte della vista (regola 3.1)
const MIN_PATTERNS = 2 * MIN_N;     // impronte utilizzabili che servono (come kinds.js)
const MERGE_AGREE = 0.9, MERGE_PHI = 0.6, OFTEN_PHI = 0.5, NEST_SHARE = 0.9;
const STEP_SHARE = 0.1;             // un cambio "una volta nel tempo": al più il 10% fuori posto (almeno 1)
const MAX_ELEMENTS = 200;           // elementi validi al massimo (i più equilibrati): il conto delle coppie resta piccolo
const MAX_SCAN = 5000;              // impronte lette per un ambito (come kinds.js)
const RANK = { measured: 0, derived: 1, estimated: 2 };
const LABEL_OF = ['measured', 'derived', 'estimated'];
const LAYERS = ['prompt', 'context', 'harness', 'loop'];

// le coppie (elemento, esito) che non si confrontano mai: [prefissi degli elementi, prefissi degli esiti]
const EXCLUDED = [
  [['P1', 'P6', 'P7', 'P8', 'P10'], ['O4']],    // O4 li somma già (CMP-STAT-2)
  [['L2'], ['O4', 'O5', 'O3']],                  // le azioni sono il denominatore, e la lunghezza
  [['L4.board', 'L4.ticked'], ['O1']],
  [['H6.available.test', 'H6.ran'], ['O2']],     // "chiusa con prove" vuole dei test
  [['L5.fixCycles'], ['O5', 'O9']],
  [['C6', 'C7'], ['O3']],                        // compattare richiede una sessione lunga
];
const under = (src, pat) => src === pat || src.startsWith(pat + '.') || src.startsWith(pat + '|');
function excluded(src, outcome) {
  return EXCLUDED.some(([els, outs]) => els.some(p => under(src, p)) && outs.some(o => under(outcome, o)));
}

// ---------------------------------------------------------------- leggere un'impronta
const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const feat = (fp, layer, id) => { const f = fp && fp[layer] && fp[layer][id]; return f && f.value !== null && f.value !== undefined ? f : null; };
const labelOf = (f, part) => (f && part && isRecord(f.labels) && f.labels[part]) || (f && f.label) || null;
const est = (f, part) => labelOf(f, part) === 'estimated';
const out = (v, label) => ({ v, label });
const fin = v => typeof v === 'number' && Number.isFinite(v);
// una parte numerica (null se manca)
function numPart(f, part) { if (!f || !isRecord(f.value)) return null; const v = f.value[part]; return fin(v) ? out(v, labelOf(f, part)) : null; }
// una parte letta dalle impostazioni: sconosciuta se calcolata dopo (stimata)
const settings = (f, part, get) => (!f || est(f, part) ? null : get(f));
// un agente verificatore definito in questa sessione (H5, non stimato)
function verifierDefined(fp) {
  const f = feat(fp, 'harness', 'H5');
  return !!f && !est(f) && Array.isArray(f.value.agents) && f.value.agents.some(n => /verif/i.test(String(n)));
}
const names = (list, label) => out((Array.isArray(list) ? list : []).filter(x => typeof x === 'string' && x).sort(), label);
const keysWith = (map, ok, label) => out(Object.keys(isRecord(map) ? map : {}).filter(k => ok(map[k])).sort(), label);

// le famiglie di elementi: fam (la parte del catalogo), type (flag | count | size | enum | set | enummap), group
// (setup | during), get(fp) → { v, label } o null (sconosciuto). Il livello è la lettera dell'id
const S = 'setup', DUR = 'during';
const FAMILIES = [
  // il prompt (la prima richiesta): nascosto dentro un tipo "stessa prima richiesta"
  { fam: 'P2.chars', type: 'size', first: true, get: fp => numPart(feat(fp, 'prompt', 'P2'), 'chars') },
  { fam: 'P2.tokens', type: 'size', first: true, approx: true, get: fp => numPart(feat(fp, 'prompt', 'P2'), 'tokens') },
  ...['headings', 'lists', 'fences', 'refs'].map(p => ({ fam: 'P3.' + p, type: 'count', first: true, get: fp => numPart(feat(fp, 'prompt', 'P3'), p) })),
  { fam: 'P4.flag', type: 'flag', first: true, get: fp => { const f = feat(fp, 'prompt', 'P4'); return f && typeof f.value.flag === 'boolean' ? out(f.value.flag, labelOf(f, 'flag')) : null; } },
  { fam: 'P4.count', type: 'count', first: true, get: fp => numPart(feat(fp, 'prompt', 'P4'), 'count') },
  { fam: 'P5', type: 'enum', first: true, get: fp => { const f = feat(fp, 'prompt', 'P5'); return f && typeof f.value === 'string' && f.value !== 'unknown' ? out(f.value, f.label) : null; } },
  // il contesto
  // K7 (regola 5): la grandezza della preparazione è la prima chiamata del capo (C11), non più C1.mean e C1.max, che
  // mescolano i sottoagenti lanciati e gli strumenti caricati durante (andamento, CMP-STAT-26)
  { fam: 'C11.fixed0', type: 'size', approx: true, get: fp => numPart(feat(fp, 'context', 'C11'), 'fixed0') },
  { fam: 'C11.memory0', type: 'size', approx: true, get: fp => numPart(feat(fp, 'context', 'C11'), 'memory0') },
  // i file di memoria caricati all'avvio (un CLAUDE.md annidato arriva durante: non è un elemento)
  { fam: 'C2', type: 'set', get: fp => {
    const f = feat(fp, 'context', 'C2');
    if (!f || !Array.isArray(f.value)) return null;
    return names(f.value.filter(c => isRecord(c) && D.atStart(c)).map(c => (typeof c.path === 'string' ? 'path:' + c.path : 'role:' + (c.role || 'unknown'))), f.label);
  } },
  { fam: 'C3.listingChars', type: 'size', approx: true, get: fp => numPart(feat(fp, 'context', 'C3'), 'listingChars') },
  { fam: 'C3.by', type: 'set', group: DUR, get: fp => { const f = feat(fp, 'context', 'C3'); return f ? keysWith(f.value.by, n => fin(n) && n > 0, labelOf(f, 'by')) : null; } },
  { fam: 'C6', type: 'count', group: DUR, get: fp => numPart(feat(fp, 'context', 'C6'), 'count') },
  // l'harness
  { fam: 'H1.lead', type: 'set', get: fp => {
    const f = feat(fp, 'harness', 'H1');
    if (!f || !isRecord(f.value.models)) return null;
    const lead = Object.keys(f.value.models).filter(k => k.lastIndexOf(':') > 0 && k.slice(0, k.lastIndexOf(':')) === 'lead').map(k => k.slice(k.lastIndexOf(':') + 1)).filter(Boolean);
    return lead.length ? names(lead, labelOf(f, 'models')) : null;
  } },
  { fam: 'H1.effort', type: 'enum', get: fp => { const f = feat(fp, 'harness', 'H1'); const e = f && isRecord(f.value.effort) ? f.value.effort.lead : null; return typeof e === 'string' && e ? out(e, labelOf(f, 'effort')) : null; } },
  { fam: 'H2.default', type: 'enum', get: fp => settings(feat(fp, 'harness', 'H2'), 'default', f => (typeof f.value.default === 'string' ? out(f.value.default, labelOf(f, 'default')) : null)) },
  { fam: 'H3.servers', type: 'set', get: fp => { const f = feat(fp, 'harness', 'H3'); return f && isRecord(f.value.tools) ? names(Object.keys(f.value.tools), labelOf(f, 'tools')) : null; } },
  { fam: 'H3.unloaded', type: 'count', get: fp => settings(feat(fp, 'harness', 'H3'), 'unloaded', f => numPart(f, 'unloaded')) },
  { fam: 'H4.handlers', type: 'set', get: fp => settings(feat(fp, 'harness', 'H4'), 'handlers', f => keysWith(f.value.handlers, n => fin(n) && n > 0, labelOf(f, 'handlers'))) },
  { fam: 'H4.ours', type: 'flag', get: fp => settings(feat(fp, 'harness', 'H4'), 'ours', f => (typeof f.value.ours === 'boolean' ? out(f.value.ours, labelOf(f, 'ours')) : null)) },
  { fam: 'H5.agents', type: 'set', get: fp => settings(feat(fp, 'harness', 'H5'), null, f => names(f.value.agents, f.label)) },
  { fam: 'H5.skills', type: 'set', get: fp => settings(feat(fp, 'harness', 'H5'), null, f => names(f.value.skills, f.label)) },
  { fam: 'H6.available', type: 'set', get: fp => settings(feat(fp, 'harness', 'H6'), 'available', f => (isRecord(f.value.available) ? keysWith(f.value.available, v => v === true, labelOf(f, 'available')) : null)) },
  { fam: 'H6.runner', type: 'enum', get: fp => settings(feat(fp, 'harness', 'H6'), 'runner', f => (typeof f.value.runner === 'string' ? out(f.value.runner, labelOf(f, 'runner')) : null)) },
  { fam: 'H7.feedback', type: 'enummap', get: fp => { const f = feat(fp, 'harness', 'H7'); return f && isRecord(f.value.feedback) ? out(f.value.feedback, labelOf(f, 'feedback')) : null; } },
  { fam: 'H7.guard', type: 'enum', get: fp => { const f = feat(fp, 'harness', 'H7'); return f && typeof f.value.guard === 'string' ? out(f.value.guard, labelOf(f, 'guard')) : null; } },
  { fam: 'H8.entrypoint', type: 'enum', get: fp => { const f = feat(fp, 'harness', 'H8'); return f && typeof f.value.entrypoint === 'string' ? out(f.value.entrypoint, labelOf(f, 'entrypoint')) : null; } },
  { fam: 'H9.defined', type: 'set', get: fp => settings(feat(fp, 'harness', 'H9'), 'defined', f => names(f.value.defined, labelOf(f, 'defined'))) },
  { fam: 'H9.enabled', type: 'set', get: fp => settings(feat(fp, 'harness', 'H9'), 'enabled', f => names(f.value.enabled, labelOf(f, 'enabled'))) },
  // il loop. La forma del lavoro con certezza bassa è stimata
  { fam: 'L1.kind', type: 'enum', get: fp => { const f = feat(fp, 'loop', 'L1'); return f && typeof f.value.kind === 'string' ? out(f.value.kind, f.value.certainty === 'low' ? 'estimated' : labelOf(f, 'kind')) : null; } },
  // il piano con caselle già pronto prima (letto, mai modificato); scritto o toccato durante: non si sa
  { fam: 'L4.plan', type: 'flag', get: fp => {
    const f = feat(fp, 'loop', 'L4');
    if (!f || typeof f.value.plan !== 'boolean') return null;
    if (!f.value.plan) return out(false, labelOf(f, 'plan'));
    return f.value.read === true && f.value.edited !== true ? out(true, labelOf(f, 'plan')) : null;
  } },
  // il verificatore lanciato: preparazione dove un agente verificatore è definito, "durante" altrove (regola 1.1)
  { fam: 'L3.verifier.defined', type: 'flag', get: fp => { const f = feat(fp, 'loop', 'L3'); return f && verifierDefined(fp) && isRecord(f.value.roles) ? out((f.value.roles.verifier || 0) > 0, labelOf(f, 'roles')) : null; } },
  { fam: 'L3.verifier', type: 'flag', group: DUR, get: fp => { const f = feat(fp, 'loop', 'L3'); return f && !verifierDefined(fp) && isRecord(f.value.roles) ? out((f.value.roles.verifier || 0) > 0, labelOf(f, 'roles')) : null; } },
  { fam: 'L3.count', type: 'count', group: DUR, get: fp => numPart(feat(fp, 'loop', 'L3'), 'count') },
  { fam: 'L3.parallel', type: 'flag', group: DUR, get: fp => { const x = numPart(feat(fp, 'loop', 'L3'), 'parallel'); return x ? out(x.v >= 2, x.label) : null; } },
  { fam: 'L3.teams', type: 'count', group: DUR, get: fp => numPart(feat(fp, 'loop', 'L3'), 'teams') },
  { fam: 'L4.board', type: 'flag', group: DUR, get: fp => { const f = feat(fp, 'loop', 'L4'); return f && typeof f.value.board === 'boolean' ? out(f.value.board, labelOf(f, 'board')) : null; } },
];
const layerOf = fam => ({ P: 'prompt', C: 'context', H: 'harness', L: 'loop' })[fam[0]];

// le versioni (hash e la versione di Claude Code): solo per "cambiato una volta" (regola 1.4, 7.1). get(fp) → { nome: valore }
const VERSIONS = [
  { fam: 'H8.version', show: true, get: fp => { const f = feat(fp, 'harness', 'H8'); return f && typeof f.value.version === 'string' ? { '': f.value.version } : null; } },
  { fam: 'P9', first: true, get: fp => { const f = feat(fp, 'prompt', 'P9'); return f && typeof f.value === 'string' ? { '': f.value } : null; } },
  { fam: 'C2.hash', get: fp => {
    const f = feat(fp, 'context', 'C2');
    if (!f || !Array.isArray(f.value)) return null;
    const o = {};
    for (const c of f.value) if (isRecord(c) && typeof c.path === 'string' && typeof c.hash === 'string' && D.atStart(c)) o[c.path] = c.hash;
    return o;
  } },
  { fam: 'H3.toolList', get: fp => { const f = feat(fp, 'harness', 'H3'); return f && isRecord(f.value.hmac) ? { ...f.value.hmac } : null; } },
  { fam: 'H4.commands', get: fp => settings(feat(fp, 'harness', 'H4'), 'hmac', f => (isRecord(f.value.hmac) ? { ...f.value.hmac } : null)) },
  { fam: 'H5.file', get: fp => settings(feat(fp, 'harness', 'H5'), null, f => (isRecord(f.value.hmac) ? { ...f.value.hmac } : null)) },
];

// gli esiti: id, tipo (prop: sì/no; share: quota per sessione; rate: ogni 100 azioni; log: in scala logaritmica)
const OUTCOMES = [
  { id: 'O2', type: 'prop' }, { id: 'O8', type: 'share' }, { id: 'O5', type: 'rate' }, { id: 'O4', type: 'rate' },
  { id: 'O6', type: 'prop' }, { id: 'O9', type: 'prop' }, { id: 'O3.active', type: 'log', unit: 'duration' }, { id: 'O3.cost', type: 'log', unit: 'money' },
];
function actionsOf(fp) { const x = numPart(feat(fp, 'loop', 'L2'), 'actions'); return x ? x.v : null; }
function outcomeOf(fp, id) {
  const f = k => feat(fp, 'outcomes', k);
  switch (id) {
    case 'O2': { const x = f('O2'); return x && (x.value === 'yes' || x.value === 'no') ? out(x.value === 'yes' ? 1 : 0, x.label) : null; }
    case 'O8': { const x = f('O8'); return x && fin(x.value.total) && x.value.total >= 1 && fin(x.value.bad) ? out(Math.min(1, x.value.bad / x.value.total), labelOf(x, 'bad')) : null; }
    case 'O5': { const x = f('O5'), a = actionsOf(fp); return x && a !== null && a >= MIN_ACTIONS && fin(x.value.per100) ? out(x.value.per100, labelOf(x, 'per100')) : null; }
    case 'O4': { const x = f('O4'), a = actionsOf(fp); return x && a !== null && a >= MIN_ACTIONS && fin(x.value.total) ? out((100 * x.value.total) / a, labelOf(x, 'total')) : null; }
    case 'O6': { const x = f('O6'); if (!x) return null; const v = ['loops', 'stuck', 'flaky'].map(k => x.value[k]).filter(fin); return v.length ? out(v.reduce((s, n) => s + n, 0) >= 1 ? 1 : 0, x.label) : null; }
    case 'O9': { const x = f('O9'); if (!x) return null; const a = x.value.files3, b = x.value.reverts; return fin(a) || fin(b) ? out((fin(a) && a >= 1) || (fin(b) && b >= 1) ? 1 : 0, x.label) : null; }
    case 'O3.active': { const x = numPart(f('O3'), 'activeMs'); return x && x.v > 0 ? out(Math.log(x.v), x.label) : null; }
    case 'O3.cost': { const x = numPart(f('O3'), 'costUSD'); return x && x.v > 0 ? out(Math.log(x.v), x.label) : null; }
  }
  return null;
}

// ---------------------------------------------------------------- dalle impronte alla matrice
// sessions: [{ sid, t, fp }] (impronte utilizzabili). opts.hideFirst: dentro un tipo "stessa prima richiesta".
// → { n, t, elements: [{ key, src, fam, layer, group, type, params, lab, vals: Int8Array (-1 sconosciuto, 0, 1) }],
//     outcomes: [{ id, type, unit, vals: Float64Array (NaN sconosciuto), lab: Int8Array }], versions: [...], hidden }
function* elementsSteps(sessions, { hideFirst = false } = {}) {
  const list = sessions.slice().sort((a, b) => (a.t || 0) - (b.t || 0) || (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0));
  const n = list.length;
  const elements = [], rare = [];
  const rank = l => (l in RANK ? RANK[l] : 0);
  // un elenco chiuso con due soli valori comuni (in almeno MIN_N sessioni) e altri rari: le sessioni con un valore raro
  // diventano sconosciute per quell'elenco, che dà una riga sola «a (contro b)»; il piede le conta (CMP-PATTERNS-4).
  // Con tre o più valori comuni resta uno contro gli altri (i rari stanno negli "altri"). gs: per sessione { v, label } o null
  const commonTwo = (gs, fam) => {
    const count = new Map();
    for (const g of gs) if (g) count.set(g.v, (count.get(g.v) || 0) + 1);
    if (count.size < 3) return null;
    const common = [...count].filter(([, c]) => c >= MIN_N).map(([v]) => v).sort();
    if (common.length !== 2) return null;
    const left = gs.filter(g => g && !common.includes(g.v)).length;
    rare.push({ fam, n: left });
    return common;
  };
  const mk = (base, extra) => ({ ...base, ...extra, vals: new Int8Array(n).fill(-1), lab: 0 });
  for (const F of FAMILIES) {
    yield;
    if (hideFirst && F.first) continue;
    const base = { fam: F.fam, layer: layerOf(F.fam), group: F.group || S, type: F.type };
    const got = list.map(s => { try { return F.get(s.fp); } catch { return null; } });
    if (F.type === 'flag' || F.type === 'count') {
      const e = mk(base, { key: F.type === 'count' ? F.fam + '>0' : F.fam, src: F.fam, params: {} });
      got.forEach((g, i) => { if (g) { e.vals[i] = (F.type === 'count' ? g.v > 0 : g.v === true) ? 1 : 0; e.lab = Math.max(e.lab, rank(g.label)); } });
      elements.push(e);
    } else if (F.type === 'size') {
      const vs = got.filter(Boolean).map(g => g.v).sort((a, b) => a - b);
      if (!vs.length) continue;
      const k = vs.length, med = k % 2 ? vs[(k - 1) / 2] : (vs[k / 2 - 1] + vs[k / 2]) / 2;
      const e = mk(base, { key: F.fam + '>med', src: F.fam, params: { median: med, approx: !!F.approx } });
      got.forEach((g, i) => { if (g) { e.vals[i] = g.v > med ? 1 : 0; e.lab = Math.max(e.lab, rank(g.label)); } });
      elements.push(e);
    } else if (F.type === 'enum' || F.type === 'enummap') {
      // enummap: un elenco chiuso per chiave (H7.feedback per funzione), come tante famiglie enum
      const subs = F.type === 'enum' ? [[null, got]] : [...new Set(got.filter(Boolean).flatMap(g => Object.keys(g.v)))].sort()
        .map(key => [key, got.map(g => (g && typeof g.v[key] === 'string' ? { v: g.v[key], label: g.label } : null))]);
      for (const [sub, gs] of subs) {
        const fam = sub === null ? F.fam : F.fam + '.' + sub;
        let values = [...new Set(gs.filter(Boolean).map(g => g.v))].sort();
        if (values.length < 2) continue; // costante nell'ambito: non dice niente
        const two = commonTwo(gs, fam);
        if (two) values = two; // i rari restano sconosciuti qui sotto (g.v né uno né l'altro)
        // due valori: una riga sola (l'altra sarebbe la stessa, rovesciata)
        for (const v of values.length === 2 ? [values[0]] : values) {
          const e = mk({ ...base, fam }, { key: fam + '=' + v, src: fam + '.' + v, params: { value: v, sub, other: values.length === 2 ? values[1] : null } });
          gs.forEach((g, i) => { if (g && (!two || two.includes(g.v))) { e.vals[i] = g.v === v ? 1 : 0; e.lab = Math.max(e.lab, rank(g.label)); } });
          elements.push(e);
        }
      }
    } else if (F.type === 'set') {
      // un insieme dove ogni sessione conosciuta ha un nome solo (H1.lead) è un elenco chiuso: con due nomi comuni e altri
      // rari, una riga sola «a (contro b)» e i rari sconosciuti (CMP-PATTERNS-4)
      if (got.some(Boolean) && got.every(g => !g || g.v.length === 1)) {
        const gs = got.map(g => (g ? { v: g.v[0], label: g.label } : null));
        const two = commonTwo(gs, F.fam);
        if (two) {
          const e = mk(base, { key: F.fam + '|' + two[0], src: F.fam + '.' + two[0], params: { name: two[0], other: two[1] } });
          gs.forEach((g, i) => { if (g && two.includes(g.v)) { e.vals[i] = g.v === two[0] ? 1 : 0; e.lab = Math.max(e.lab, rank(g.label)); } });
          elements.push(e);
          continue;
        }
      }
      const all = [...new Set(got.filter(Boolean).flatMap(g => g.v))].sort();
      let fl = 0;
      got.forEach(g => { if (g) fl = Math.max(fl, rank(g.label)); });
      const byName = new Map();
      for (const name of all) {
        const e = mk(base, { key: F.fam + '|' + name, src: F.fam + '.' + name, params: { name } });
        e.lab = fl;
        got.forEach((g, i) => { if (g) e.vals[i] = 0; });
        byName.set(name, e);
        elements.push(e);
      }
      got.forEach((g, i) => { if (g) for (const name of g.v) byName.get(name).vals[i] = 1; });
      // due nomi che si escludono sempre (ogni sessione conosciuta ne ha esattamente uno, come due soli modelli del
      // capo): sono un elenco chiuso di due valori, una riga sola «a (contro b)»; mai un elemento unito al suo contrario
      const made = [...byName.values()], gone = new Set();
      for (let a = 0; a < made.length; a++) for (let b = a + 1; b < made.length; b++) {
        if (gone.has(made[a]) || gone.has(made[b])) continue;
        const x = made[a].vals, y = made[b].vals;
        let ok = true, any = false;
        for (let i = 0; i < n && ok; i++) { if (x[i] < 0) continue; any = true; if (x[i] + y[i] !== 1) ok = false; }
        if (ok && any) { made[a].params = { ...made[a].params, other: made[b].params.name }; gone.add(made[b]); }
      }
      if (gone.size) for (let k = elements.length - 1; k >= 0; k--) if (gone.has(elements[k])) elements.splice(k, 1);
    }
  }
  const outcomes = [];
  for (const O of OUTCOMES) {
    yield;
    const vals = new Float64Array(n).fill(NaN), lab = new Int8Array(n);
    list.forEach((s, i) => { let g = null; try { g = outcomeOf(s.fp, O.id); } catch {} if (g && fin(g.v)) { vals[i] = g.v; lab[i] = rank(g.label); } });
    outcomes.push({ ...O, vals, lab });
  }
  // le versioni: per ogni nome, "uguale all'ultimo valore" (vero alla fine)
  const versions = [];
  for (const V of VERSIONS) {
    yield;
    if (hideFirst && V.first) continue;
    const got = list.map(s => { try { return V.get(s.fp); } catch { return null; } });
    const keys = [...new Set(got.filter(Boolean).flatMap(g => Object.keys(g)))].sort();
    for (const key of keys) {
      let last = null, lastI = -1;
      got.forEach((g, i) => { if (g && typeof g[key] === 'string') { last = g[key]; lastI = i; } });
      if (lastI < 0) continue;
      const vals = new Int8Array(n).fill(-1);
      let first = null;
      got.forEach((g, i) => { if (g && typeof g[key] === 'string') { vals[i] = g[key] === last ? 1 : 0; if (first === null && g[key] !== last) first = g[key]; } });
      versions.push({ key: V.fam + '|' + key, fam: V.fam, layer: layerOf(V.fam), name: key, vals, show: V.show ? { before: first, after: last } : null });
    }
  }
  return { n, t: list.map(s => s.t || 0), sids: list.map(s => s.sid), elements, outcomes, versions, rare };
}
function elementsOf(sessions, opts) { return runSync(elementsSteps(sessions, opts)); }

// ---------------------------------------------------------------- insiemi di bit
function popcount(x) { x = x | 0; x = x - ((x >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24; }
function bitsOf(vals) {
  const w = (vals.length + 31) >>> 5, known = new Uint32Array(w), one = new Uint32Array(w);
  for (let i = 0; i < vals.length; i++) if (vals[i] >= 0) { known[i >>> 5] |= 1 << (i & 31); if (vals[i] === 1) one[i >>> 5] |= 1 << (i & 31); }
  return { known, one };
}
// la tabella 2×2 di due elementi, sulle sessioni dove si conoscono tutti e due: a (1,1) b (1,0) c (0,1) d (0,0)
function table(x, y) {
  let a = 0, b = 0, c = 0, nb = 0;
  for (let i = 0; i < x.known.length; i++) {
    const k = x.known[i] & y.known[i];
    if (!k) continue;
    const xo = x.one[i] & k, yo = y.one[i] & k;
    nb += popcount(k); a += popcount(xo & yo); b += popcount(xo & ~yo); c += popcount(~xo & yo & k);
  }
  const d = nb - a - b - c;
  const den = Math.sqrt((a + b) * (c + d) * (a + c) * (b + d));
  return { a, b, c, d, n: nb, agree: nb ? (a + d) / nb : 0, phi: den > 0 ? (a * d - b * c) / den : 0 };
}

// il miglior taglio unico nel tempo di un elenco 0/1 (in ordine di inizio): { cut, before, mism }
function bestStep(x) {
  const m = x.length, P = new Int32Array(m + 1);
  for (let i = 0; i < m; i++) P[i + 1] = P[i] + x[i];
  let best = { cut: 0, before: 0, mism: Infinity };
  for (let c = 0; c <= m; c++) {
    const m0 = P[c] + ((m - c) - (P[m] - P[c]));   // prima 0, dopo 1
    const m1 = (c - P[c]) + (P[m] - P[c]);         // prima 1, dopo 0
    if (m0 < best.mism) best = { cut: c, before: 0, mism: m0 };
    if (m1 < best.mism) best = { cut: c, before: 1, mism: m1 };
  }
  return best;
}
// cambiato una volta sola? → { cut (indice della prima sessione dopo), before, after, nBefore, nAfter, mism } o null
function stepOf(vals, { minSide = 1 } = {}) {
  const idx = [];
  for (let i = 0; i < vals.length; i++) if (vals[i] >= 0) idx.push(i);
  const m = idx.length;
  if (m < 2) return null;
  const s = bestStep(idx.map(i => vals[i]));
  if (s.cut < minSide || m - s.cut < minSide) return null;
  if (s.mism > Math.max(1, Math.floor(STEP_SHARE * m))) return null;
  return { at: idx[s.cut], before: s.before, after: 1 - s.before, nBefore: s.cut, nAfter: m - s.cut, mism: s.mism, idx };
}

// ---------------------------------------------------------------- i numeri
// una cella: due gruppi di valori di un esito → { a, b, diff, lo, hi, p } (a: con l'elemento, b: senza)
function cell(type, A, B, lf) {
  if (type === 'prop') {
    const x1 = A.reduce((s, v) => s + v, 0), x2 = B.reduce((s, v) => s + v, 0);
    const r = X.propDiff(x1, A.length, x2, B.length);
    return { a: r.p1, b: r.p2, diff: r.diff, lo: r.lo, hi: r.hi, p: X.fisherP(x1, A.length, x2, B.length, lf) };
  }
  const r = X.meanDiff(A, B, { t: true });
  // un tasso ogni 100 azioni è storto (molti zeri, poche sessioni altissime): una riga spicca solo se la differenza
  // tiene su tutte e due le scale, quella dei valori e quella di log1p (CMP-PATTERNS-2). Valori e intervallo restano quelli
  // ogni 100 azioni; cambia solo il p, che è il più grande dei due
  if (type === 'rate') {
    const l = X.meanDiff(A.map(Math.log1p), B.map(Math.log1p), { t: true });
    return { a: r.m1, b: r.m2, diff: r.diff, lo: r.lo, hi: r.hi, p: Math.max(r.p, l.p) };
  }
  return { a: r.m1, b: r.m2, diff: r.diff, lo: r.lo, hi: r.hi, p: r.p };
}
// i valori di un esito dove l'elemento vale 1 e 0 (sessioni dove si conoscono tutti e due)
function split(vals, o, only = null) {
  const A = [], B = [];
  let lab = 0;
  const each = i => { const v = o.vals[i]; if (Number.isNaN(v) || vals[i] < 0) return; (vals[i] === 1 ? A : B).push(v); if (o.lab[i] > lab) lab = o.lab[i]; };
  if (only) for (const i of only) each(i); else for (let i = 0; i < vals.length; i++) each(i);
  return { A, B, lab };
}

// la matrice → i numeri, puri e senza lingua
function* analyseSteps(mx) {
  const { n } = mx;
  const res = { enough: n >= MIN_PATTERNS, n, minPatterns: MIN_PATTERNS, q: Q, minN: MIN_N, m: 0, rows: [], cells: [], times: [], versions: [], few: { elements: 0, cells: 0, capped: 0 }, excluded: 0, rare: (mx.rare || []).filter(x => x.n > 0) };
  if (!res.enough) return res;
  // gli elementi validi: almeno MIN_N sessioni con e MIN_N senza; i costanti escono da soli
  let cands = [];
  for (const e of mx.elements) {
    yield;
    let one = 0, zero = 0;
    for (let i = 0; i < n; i++) { if (e.vals[i] === 1) one++; else if (e.vals[i] === 0) zero++; }
    if (!one || !zero) continue;
    if (one < MIN_N || zero < MIN_N) { res.few.elements++; continue; }
    cands.push({ ...e, one, zero, bits: bitsOf(e.vals) });
  }
  if (cands.length > MAX_ELEMENTS) {
    cands.sort((x, y) => Math.min(y.one, y.zero) - Math.min(x.one, x.zero));
    res.few.capped = cands.length - MAX_ELEMENTS;
    cands = cands.slice(0, MAX_ELEMENTS);
  }
  // gli elementi che vanno insieme: unione con la parità (un complemento entra rovesciato)
  const parent = cands.map((_, i) => i), flip = cands.map(() => 0);
  const find = i => { let f = 0; while (parent[i] !== i) { f ^= flip[i]; i = parent[i]; } return [i, f]; };
  const pairs = [], groupOf = new Map(cands.map((_, i) => [i, [i]]));
  for (let i = 0; i < cands.length; i++) for (let j = i + 1; j < cands.length; j++) {
    if (!(j & 15)) yield;
    const t = table(cands[i].bits, cands[j].bits);
    if (t.n < MIN_PATTERNS) continue;
    const same = t.agree >= MERGE_AGREE && t.phi >= MERGE_PHI, opposite = t.agree <= 1 - MERGE_AGREE && t.phi <= -MERGE_PHI;
    if (!same && !opposite) continue;
    if (opposite && cands[i].fam === cands[j].fam) continue; // due valori della stessa famiglia: mai uno come «senza» l'altro (CMP-UX-9)
    const [ri, fi] = find(i), [rj, fj] = find(j);
    const want = opposite ? 1 : 0;
    if (ri === rj) continue; // già insieme (con la parità che hanno)
    // nemmeno passando da un terzo elemento: due valori della stessa famiglia non finiscono uno «senza» l'altro
    const turn = fi ^ fj ^ want, gi = groupOf.get(ri), gj = groupOf.get(rj);
    if (gi.some(x => gj.some(y => cands[x].fam === cands[y].fam && (find(x)[1] ^ (find(y)[1] ^ turn)) === 1))) continue;
    parent[rj] = ri; flip[rj] = turn;
    groupOf.set(ri, gi.concat(gj)); groupOf.delete(rj);
    pairs.push([i, j, t]);
  }
  const groups = new Map();
  cands.forEach((e, i) => { const [r, f] = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push({ i, f }); });
  // una riga per gruppo: il rappresentante è l'elemento conosciuto in più sessioni (a parità, il primo)
  const known = e => e.one + e.zero;
  const rows = [];
  for (const members of groups.values()) {
    members.sort((x, y) => known(cands[y.i]) - known(cands[x.i]) || x.i - y.i);
    const rep = cands[members[0].i], f0 = members[0].f;
    const ms = members.map(({ i, f }) => ({ key: cands[i].key, src: cands[i].src, fam: cands[i].fam, layer: cands[i].layer, group: cands[i].group, type: cands[i].type, params: cands[i].params, flip: f ^ f0 ? 1 : 0, lab: cands[i].lab }));
    let differ = 0, over = 0;
    for (const m of members.slice(1)) { const t = table(rep.bits, cands[m.i].bits); const d = m.f ^ f0 ? t.a + t.d : t.b + t.c; if (d >= differ) { differ = d; over = t.n; } }
    const order = cands.indexOf(rep);
    rows.push({
      key: ms.map(m => m.key).sort().join('+'), members: ms, layers: [...new Set(ms.map(m => m.layer))], group: ms.some(m => m.group === S) ? S : DUR,
      lab: Math.max(...ms.map(m => m.lab)), differ: ms.length > 1 ? { n: differ, of: over } : null, vals: rep.vals, bits: rep.bits, order, notes: [], one: rep.one, zero: rep.zero,
    });
  }
  rows.sort((a, b) => a.order - b.order);
  // quasi annidati e spesso insieme (sulle righe, non sugli elementi uniti)
  for (const r of rows) {
    yield;
    const notes = [];
    for (const s of rows) {
      if (s === r) continue;
      const t = table(r.bits, s.bits);
      if (t.n < MIN_PATTERNS) continue;
      if (t.phi < 0 && r.members.some(m => s.members.some(x => x.fam === m.fam))) continue; // il contrario della stessa famiglia non è una nota
      // annidato: dove c'è r, c'è quasi sempre anche s, e "r senza s" è sotto MIN_N
      if (t.a + t.b > 0 && t.b < MIN_N && t.a / (t.a + t.b) >= NEST_SHARE && t.phi > 0) notes.push({ type: 'nested', with: s.key, share: t.a / (t.a + t.b), phi: t.phi });
      else if (Math.abs(t.phi) >= OFTEN_PHI) notes.push({ type: t.phi > 0 ? 'often' : 'oftenNot', with: s.key, share: t.phi > 0 ? t.agree : 1 - t.agree, phi: t.phi });
    }
    r.notes = notes.sort((x, y) => (x.type === 'nested' ? -1 : 0) - (y.type === 'nested' ? -1 : 0) || Math.abs(y.phi) - Math.abs(x.phi)).slice(0, 3);
  }
  // nel tempo: cambiato una volta sola
  for (const r of rows) r.step = stepOf(r.vals, { minSide: MIN_N }); // come le versioni: almeno MIN_N per parte (CMP-STAT-16)
  // le celle: ogni riga contro ogni esito, salvo le coppie escluse; valide con MIN_N per parte
  const lf = X.logFactorials(n);
  for (const r of rows) {
    yield;
    for (const o of mx.outcomes) {
      if (r.members.some(m => excluded(m.src, o.id))) { res.excluded++; continue; }
      const { A, B, lab } = split(r.vals, o);
      if (!A.length && !B.length) continue;
      if (A.length < MIN_N || B.length < MIN_N) { res.few.cells++; continue; }
      const c = cell(o.type, A, B, lf);
      res.cells.push({ row: r.key, outcome: o.id, type: o.type, unit: o.unit || null, nA: A.length, nB: B.length, lab: Math.max(r.lab, lab), ...c });
    }
  }
  // la correzione: su tutte le celle della vista (tutti i livelli, il gruppo "durante", i cambiati nel tempo)
  res.m = res.cells.length;
  const pass = X.bh(res.cells.map(c => c.p), Q);
  const byKey = new Map(rows.map(r => [r.key, r]));
  res.cells.forEach((c, i) => {
    c.bh = pass[i];
    c.excl0 = c.lo > 0 || c.hi < 0;
    c.tier = byKey.get(c.row).step ? 'time' : c.bh && c.excl0 ? 'stands' : c.excl0 ? 'chance' : 'none';
    // il limite più vicino a 0 (per ordinare: prima le stime lontane da 0 anche al peggio)
    c.near = c.excl0 ? Math.min(Math.abs(c.lo), Math.abs(c.hi)) : 0;
  });
  // prima e dopo: gli esiti divisi al taglio
  const beforeAfter = (vals, step) => {
    const outs = [];
    const pos = new Int8Array(n).fill(-1);
    step.idx.forEach((i, k) => { pos[i] = k >= step.nBefore ? 1 : 0; });
    for (const o of mx.outcomes) {
      const { A, B, lab } = split(pos, o);
      if (A.length < MIN_N || B.length < MIN_N) { outs.push({ outcome: o.id, type: o.type, unit: o.unit || null, nBefore: B.length, nAfter: A.length, few: true }); continue; }
      const c = cell(o.type, A, B, lf); // dopo − prima
      outs.push({ outcome: o.id, type: o.type, unit: o.unit || null, nBefore: B.length, nAfter: A.length, lab, before: c.b, after: c.a, diff: c.diff, lo: c.lo, hi: c.hi });
    }
    return outs;
  };
  for (const r of rows) {
    if (!r.step) continue;
    yield;
    res.times.push({ row: r.key, at: mx.t[r.step.at], index: r.step.at, after: r.step.after, nBefore: r.step.nBefore, nAfter: r.step.nAfter, outcomes: beforeAfter(r.vals, r.step) });
  }
  for (const v of mx.versions) {
    const st = stepOf(v.vals, { minSide: MIN_N });
    if (!st || st.after !== 1) continue; // "uguale all'ultimo" dopo il taglio: una versione nuova, rimasta
    res.versions.push({ key: v.key, fam: v.fam, layer: v.layer, name: v.name, show: v.show, at: mx.t[st.at], index: st.at, nBefore: st.nBefore, nAfter: st.nAfter, outcomes: beforeAfter(v.vals, st) });
  }
  // le cose cambiate più o meno insieme (entro il 10% delle sessioni)
  const all = [...res.times.map(x => ({ k: x.row, i: x.index })), ...res.versions.map(x => ({ k: x.key, i: x.index }))];
  const near = Math.max(2, Math.floor(STEP_SHARE * n));
  for (const x of [...res.times, ...res.versions]) {
    const me = x.row || x.key;
    x.near = all.filter(y => y.k !== me && Math.abs(y.i - x.index) <= near).map(y => y.k);
  }
  res.rows = rows.map(({ bits, vals, step, ...r }) => ({ ...r, time: !!step }));
  return res;
}
function analyse(mx) { return runSync(analyseSteps(mx)); }

// i calcoli lunghi sono generatori: runSync li fa di seguito (le prove), runAsync cede il passo al motore ogni
// BUDGET_MS (l'API: con 5000 impronte il calcolo dura secondi, ma nessun pezzo ferma il motore più di così)
const BUDGET_MS = 25;
function runSync(g) { let r; do { r = g.next(); } while (!r.done); return r.value; }
async function runAsync(g, budget = BUDGET_MS) {
  let t = Date.now();
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
    if (Date.now() - t >= budget) { await new Promise(res => setImmediate(res)); t = Date.now(); }
  }
}

// ---------------------------------------------------------------- le parole
// i formati dei numeri, uno per lingua e opzioni (crearne uno costa)
const NF = new Map();
function nf(o = {}) { const k = i18n.localeTag() + JSON.stringify(o); if (!NF.has(k)) NF.set(k, D.nf(o)); return NF.get(k); }
const pct = v => nf({ style: 'percent', maximumFractionDigits: 0 }).format(v);
const minus = '−';
const signed = (v, s) => (v > 0 ? '+' : v < 0 ? minus : '') + s;
const dateOf = t => { try { return new Date(t).toLocaleDateString(i18n.localeTag(), { day: 'numeric', month: 'short' }); } catch { return ''; } };
function enumWord(fam, v) {
  const E = D.ENUMS();
  const famOf = { P5: 'lang', 'H2.default': 'perm', 'H6.runner': 'runner', 'H7.guard': 'guard', 'H8.entrypoint': 'entry', 'L1.kind': 'loop' };
  if (fam.startsWith('H7.feedback.')) return (E.fb || {})[v] || v;
  const d = E[famOf[fam]] || {};
  return d[v] || v;
}
// il nome di un elemento (una riga di uno solo)
function elementName(m) {
  const p = m.params || {};
  const size = v => (p.approx ? '≈' + nf({ maximumFractionDigits: 0 }).format(D.sig2(v)) : nf({ maximumFractionDigits: 0 }).format(v));
  const two = (name, v, other) => (other ? tr('{name}: {a} (contro {b})', { name, a: v, b: other }) : tr('{name}: {a}', { name, a: v }));
  const fam = m.fam;
  if (m.type === 'enum') {
    const v = enumWord(fam, p.value), o = p.other ? enumWord(fam, p.other) : null;
    if (fam === 'P5') return o ? tr('prima richiesta in {lang} (contro {other})', { lang: v, other: o }) : tr('prima richiesta in {lang}', { lang: v });
    if (fam === 'H1.effort') return two(tr('effort del capo'), v, o);
    if (fam === 'H2.default') return two(tr('modo dei permessi predefinito'), v, o);
    if (fam === 'H6.runner') return two(tr('chi lancia i comandi del progetto'), v, o);
    if (fam === 'H7.guard') return two(tr('interruzione (la guardia)'), v, o);
    if (fam === 'H8.entrypoint') return two(tr('da dove è partita'), v, o);
    if (fam === 'L1.kind') return two(tr('forma del lavoro'), v, o);
    if (fam.startsWith('H7.feedback.')) return two(tr('feedback «{name}»', { name: (D.FB_WORD()[p.sub] || p.sub) }), v, o);
    return two(fam, v, o);
  }
  if (m.type === 'set') {
    const name = p.name;
    if (p.other) {
      if (fam === 'H1.lead') return tr('modello del capo: {model} (contro {other})', { model: name, other: p.other });
      return tr('{name} (contro {other})', { name: elementName({ ...m, params: { name } }), other: elementName({ ...m, params: { name: p.other } }) });
    }
    switch (fam) {
      case 'C2': return name.startsWith('path:') ? tr('file di memoria {path} all\'avvio', { path: name.slice(5) }) : tr('file di memoria fuori dal progetto ({role}) all\'avvio', { role: D.MEM_ROLE()[name.slice(5)] || name.slice(5) });
      case 'C3.by': return tr('skill {name} usata', { name });
      case 'H1.lead': return tr('modello del capo: {model}', { model: name });
      case 'H3.servers': return tr('server MCP {name}', { name });
      case 'H4.handlers': return tr('hook su {event}', { event: name });
      case 'H5.agents': return tr('agente definito {name}', { name });
      case 'H5.skills': return tr('skill definita {name}', { name });
      case 'H6.available': return tr('{what} disponibile nel progetto', { what: D.CLASS_WORD()[name] || name });
      case 'H9.defined': return tr('plugin definito {name}', { name });
      case 'H9.enabled': return tr('plugin abilitato {name}', { name });
    }
    return fam + ' ' + name;
  }
  switch (m.key) {
    case 'P2.chars>med': return tr('prima richiesta oltre {v} caratteri (la mediana qui)', { v: size(p.median) });
    case 'P2.tokens>med': return tr('prima richiesta oltre {v} token (la mediana qui)', { v: size(p.median) });
    case 'C11.fixed0>med': return tr('parte fissa alla prima chiamata oltre {v} token (la mediana qui)', { v: size(p.median) });
    case 'C11.memory0>med': return tr('memoria alla prima chiamata oltre {v} token (la mediana qui)', { v: size(p.median) });
    case 'C3.listingChars>med': return tr('elenco delle skill oltre {v} caratteri (la mediana qui)', { v: size(p.median) });
    case 'P3.headings>0': return tr('prima richiesta con titoli');
    case 'P3.lists>0': return tr('prima richiesta con elenchi');
    case 'P3.fences>0': return tr('prima richiesta con blocchi di codice');
    case 'P3.refs>0': return tr('prima richiesta con riferimenti a file');
    case 'P4.flag': return tr('prima richiesta con criteri di accettazione');
    case 'P4.count>0': return tr('prima richiesta con parole di vincolo');
    case 'C6>0': return tr('almeno una compattazione');
    case 'H3.unloaded>0': return tr('server MCP configurati e non caricati');
    case 'H4.ours': return tr('hook di Platypus');
    case 'L4.plan': return tr('piano con caselle già pronto');
    case 'L3.verifier.defined': return tr('verificatore lanciato (un agente verificatore è definito)');
    case 'L3.verifier': return tr('verificatore lanciato');
    case 'L3.count>0': return tr('sottoagenti lanciati');
    case 'L3.parallel': return tr('due o più sottoagenti al lavoro insieme');
    case 'L3.teams>0': return tr('una squadra di agenti');
    case 'L4.board': return tr('lista delle cose da fare');
  }
  return m.key;
}
// il nome di una riga: un elemento, oppure più elementi che non si distinguono (uno rovesciato si dice "senza")
function rowName(r) {
  const nm = m => (m.flip ? tr('senza {name}', { name: elementName(m) }) : elementName(m));
  return r.members.map(nm).join(' + ');
}
// la riga dei ripiegati: «e altri n» dopo righe mostrate, altrimenti «n elementi»
const foldedWords = (n, after) => (after ? trn('e {n} altro senza una differenza chiara', 'e altri {n} senza una differenza chiara', n) : trn('{n} elemento senza una differenza chiara', '{n} elementi senza una differenza chiara', n));
const OUTCOME_WORD = () => ({
  O2: tr('chiusa con prove (test verdi dopo l\'ultima modifica)'),
  O8: tr('affermazioni senza prove (quota per sessione)'),
  O5: tr('strumenti falliti ogni 100 azioni'),
  O4: tr('interventi della persona ogni 100 azioni'),
  O6: tr('almeno un segno di giro a vuoto (insistenza, blocco, esito instabile)'),
  O9: tr('rilavorazione (un file modificato 3 volte o più, o modifiche annullate)'),
  'O3.active': tr('tempo attivo (valore tipico)'),
  'O3.cost': tr('costo (valore tipico)'),
});
// il metodo dietro "valore tipico", in una nota a parte (CMP-UX-14)
const OUTCOME_NOTE = () => ({
  'O3.active': tr('valore tipico: la media geometrica, che poche sessioni lunghissime non tirano su'),
  'O3.cost': tr('valore tipico: la media geometrica, che poche sessioni costosissime non tirano su'),
});
const LAYER_WORD = () => ({ prompt: tr('PROMPT'), context: tr('CONTESTO'), harness: tr('HARNESS'), loop: tr('LOOP') });
// un valore di un gruppo e una differenza, nell'unità dell'esito
function fmtValue(c, v) {
  if (c.type === 'prop' || c.type === 'share') return pct(v);
  if (c.type === 'rate') return nf({ maximumFractionDigits: 1 }).format(v);
  const x = Math.exp(v);
  return c.unit === 'money' ? i18n.money(x) : D.durText(x);
}
const ratio = v => nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.exp(v));
function fmtDiff(c, v) {
  if (c.type === 'prop' || c.type === 'share') { const p = Math.round(v * 100); return trn('{n} punto', '{n} punti', Math.abs(p), { n: signed(p, nf({ maximumFractionDigits: 0 }).format(Math.abs(p))) }); }
  if (c.type === 'rate') return tr('{v} ogni 100 azioni', { v: signed(Math.round(v * 10) / 10, nf({ maximumFractionDigits: 1 }).format(Math.abs(v))) });
  return tr('{v} volte', { v: ratio(v) });
}
function fmtBound(c, v) {
  if (c.type === 'prop' || c.type === 'share') { const p = Math.round(v * 100); return signed(p, nf({ maximumFractionDigits: 0 }).format(Math.abs(p))); }
  if (c.type === 'rate') return signed(Math.round(v * 10) / 10, nf({ maximumFractionDigits: 1 }).format(Math.abs(v)));
  return ratio(v);
}
// un rapporto si legge "1,41 volte (95% da 1,16 a 1,71 volte)"; le altre differenze "+33 punti (95% +11 … +51)"
const interval = c => (c.type === 'log'
  ? tr('{diff} volte (95% da {lo} a {hi} volte)', { diff: ratio(c.diff), lo: fmtBound(c, c.lo), hi: fmtBound(c, c.hi) })
  : tr('{diff} (95% {lo} … {hi})', { diff: fmtDiff(c, c.diff), lo: fmtBound(c, c.lo), hi: fmtBound(c, c.hi) }));
const LETTERS = () => D.LETTER();
const TIER_ORDER = { stands: 0, chance: 1, none: 2 };

// le corse di esperimenti lasciate fuori da un progetto (K6, regola 5.2)
function experimentFoot(scope) {
  const n = scope && scope.scope === 'project' ? Number(scope.experimentRuns) || 0 : 0;
  return n ? [trn('{n} sessione di un esperimento lasciata fuori: si guarda negli ESPERIMENTI.', '{n} sessioni di esperimenti lasciate fuori: si guardano negli ESPERIMENTI.', n, { n })] : [];
}
// le parole di una vista: res (analyse), scope: { scope, id, rev }, opts: { m } (il conto è res.m)
function describe(res, scope = {}) {
  const LW = D.LABEL_WORD(), LL = LETTERS(), OW = OUTCOME_WORD();
  const lab = r => { const l = LABEL_OF[r] || 'measured'; return { label: l, labelText: LW[l], letter: LL[l] }; };
  const head = [];
  if (scope.scope === 'project') head.push(tr('Ambito: un progetto intero. Tipi di lavoro diversi mescolati: una differenza può venire dal compito.'));
  if (!res.enough) {
    head.push(trn('{n} sessione utilizzabile: dati insufficienti per gli schemi (ne servono {min}: ne mancano {k}).', '{n} sessioni utilizzabili: dati insufficienti per gli schemi (ne servono {min}: ne mancano {k}).', res.n, { n: res.n, min: res.minPatterns, k: res.minPatterns - res.n }));
    return { enough: false, head, outcomes: [], times: [], versions: [], foot: experimentFoot(scope), legend: legend(LW, LL) };
  }
  const rows = new Map(res.rows.map(r => [r.key, r]));
  const name = new Map(res.rows.map(r => [r.key, rowName(r)]));
  const stands = res.cells.filter(c => c.tier === 'stands').length;
  const chances = res.cells.filter(c => c.tier === 'chance').length;
  // CMP-UX-10: che cosa vuol dire "tenere conto dei confronti", detto una volta in testa
  head.push(trn('{n} sessione', '{n} sessioni', res.n) + ' · ' + trn('{m} confronto: con tanti confronti qualcuno sembra notevole anche per caso, e qui se ne tiene conto.', '{m} confronti fatti insieme: con tanti confronti qualcuno sembra notevole anche per caso, e qui se ne tiene conto.', res.m, { m: res.m }));
  if (!stands) head.push(tr('Niente spicca ancora tra {m} confronti con {n} sessioni.', { m: res.m, n: res.n }) + (chances ? ' ' + tr('Le righe «potrebbe essere il caso» sono piste per un esperimento.') : ''));
  // CMP-UX-11: la vista dice sempre che è un'osservazione
  head.push(tr('Osservazione, non esperimento: ogni riga dice che cosa va insieme a che cosa in queste sessioni, non da dove viene la differenza: il compito, il caso e quello che Platypus non misura contano anche loro.'));
  const together = r => r.notes.filter(x => rows.has(x.with)).map(x => x.type === 'nested'
    ? tr('quasi sempre insieme a {name}', { name: name.get(x.with) })
    : x.type === 'often' ? tr('spesso insieme a {name} (in {p} delle sessioni)', { name: name.get(x.with), p: pct(x.share) })
      : tr('spesso al posto di {name} (in {p} delle sessioni)', { name: name.get(x.with), p: pct(x.share) }));
  // i gradini: un'etichetta corta e il resto della frase (CMP-UX-10); tierText è la frase intera
  const TAG = { stands: tr('spicca'), chance: tr('potrebbe essere il caso'), none: tr('nessuna differenza chiara') };
  const REST = {
    stands: trn('anche tenendo conto di {m} confronto: associato, non provato; un esperimento può metterlo alla prova', 'anche tenendo conto dei {m} confronti: associato, non provato; un esperimento può metterlo alla prova', res.m, { m: res.m }),
    chance: trn('con {m} confronto una differenza così esce anche per caso; da confermare con un esperimento', 'tra {m} confronti una differenza così esce anche per caso; da confermare con un esperimento', res.m, { m: res.m }) + ' · ' + tr('associato, non provato'),
    none: '',
  };
  const TIER = { stands: TAG.stands + ' ' + REST.stands, chance: TAG.chance + ': ' + REST.chance, none: TAG.none };
  const rowOut = c => {
    const r = rows.get(c.row);
    const o = {
      key: c.row, outcome: c.outcome, tier: c.tier, layers: r.layers, during: r.group === DUR, ...lab(c.lab),
      element: name.get(c.row),
      merged: r.differ ? tr('non si distinguono: differiscono solo in {d} sessioni su {of}', { d: r.differ.n, of: r.differ.of }) : null,
      values: tr('con: {a} · senza: {b}', { a: fmtValue(c, c.a), b: fmtValue(c, c.b) }),
      diff: interval(c),
      n: trn('{a} sessione con · {b} senza', '{a} sessioni con · {b} senza', c.nA, { a: c.nA, b: c.nB }),
    };
    // le righe ripiegate restano leggere: niente frase del gradino, niente note, niente chiave per K8
    if (c.tier === 'none') return o;
    o.tierText = TIER[c.tier]; o.tierTag = TAG[c.tier]; o.tierRest = REST[c.tier];
    o.together = together(r);
    // per K8 (CMP-STAT-14, -17): una chiave stabile per riga e revisione del tipo, solo sulle righe che spiccano. Il report
    // giornaliero (compare/daily.js) la annuncia una volta per (riga, esito, rev), mai "significativo"
    if (c.tier === 'stands') o.lead = { element: c.row, outcome: c.outcome, kindId: scope.scope === 'kind' ? scope.id || null : null, rev: scope.scope === 'kind' ? scope.rev || 0 : null };
    return o;
  };
  const outcomes = OUTCOMES.map(O => {
    const cs = res.cells.filter(c => c.outcome === O.id && c.tier !== 'time')
      .sort((x, y) => TIER_ORDER[x.tier] - TIER_ORDER[y.tier] || y.near - x.near || Math.abs(y.diff) - Math.abs(x.diff) || (x.row < y.row ? -1 : 1));
    const shown = cs.filter(c => c.tier !== 'none').map(rowOut), folded = cs.filter(c => c.tier === 'none').map(rowOut);
    return { id: O.id, name: OW[O.id], note: OUTCOME_NOTE()[O.id] || null, rows: shown, folded, foldedText: folded.length ? foldedWords(folded.length, shown.length > 0) : null };
  }).filter(o => o.rows.length || o.folded.length);
  const outLine = x => (x.few
    ? tr('{outcome}: dati insufficienti (prima {b}, dopo {a})', { outcome: OW[x.outcome], b: x.nBefore, a: x.nAfter })
    : tr('{outcome}: prima {b} · dopo {a} · {diff}', { outcome: OW[x.outcome], b: fmtValue(x, x.before), a: fmtValue(x, x.after), diff: interval(x) }));
  const SAME_TIME = tr('Nello stesso tempo può essere cambiato anche altro: la versione di Claude Code, i modelli, il progetto stesso. È un prima e dopo, non un confronto.');
  const SAME_TIME_CC = tr('Nello stesso tempo può essere cambiato anche altro: i modelli, il progetto stesso. È un prima e dopo, non un confronto.');
  const changed = (what, x) => tr('{what} · cambiato intorno a: {date} (sessioni: {b} prima, {a} dopo)', { what, date: dateOf(x.at), b: x.nBefore, a: x.nAfter });
  const nearNames = x => x.near.map(k => (rows.has(k) ? name.get(k) : versionName(res.versions.find(v => v.key === k)))).filter(Boolean);
  const times = res.times.map(x => {
    const r = rows.get(x.row);
    const what = x.after ? tr('{name}: da assente a presente', { name: name.get(x.row) }) : tr('{name}: da presente ad assente', { name: name.get(x.row) });
    return { key: x.row, layers: r.layers, during: r.group === DUR, ...lab(r.lab),
      text: changed(what, x),
      outcomes: x.outcomes.map(outLine), near: nearNames(x).length ? tr('Cambiato più o meno insieme: {list}', { list: nearNames(x).join(' · ') }) : null, note: SAME_TIME };
  });
  const versions = res.versions.map(v => ({ key: v.key, layers: [v.layer], text: changed(versionName(v), v),
    outcomes: v.outcomes.map(outLine), near: nearNames(v).length ? tr('Cambiato più o meno insieme: {list}', { list: nearNames(v).join(' · ') }) : null, note: v.fam === 'H8.version' ? SAME_TIME_CC : SAME_TIME }));
  const foot = [];
  if (res.few.elements) foot.push(trn('Dati insufficienti: {k} elemento è presente, o assente, in meno di {min} sessioni qui.', 'Dati insufficienti: {k} elementi sono presenti, o assenti, in meno di {min} sessioni qui.', res.few.elements, { k: res.few.elements, min: res.minN }));
  if (res.few.cells) foot.push(trn('{k} confronto lasciato fuori: per quell\'esito meno di {min} sessioni da una parte.', '{k} confronti lasciati fuori: per quell\'esito meno di {min} sessioni da una parte.', res.few.cells, { k: res.few.cells, min: res.minN }));
  if (res.few.capped) foot.push(trn('{k} elemento lasciato fuori: ne restano i {max} più equilibrati.', '{k} elementi lasciati fuori: ne restano i {max} più equilibrati.', res.few.capped, { k: res.few.capped, max: MAX_ELEMENTS }));
  for (const x of res.rare || []) foot.push(trn('{list}: {n} sessione con un valore raro lasciata fuori (meno di {min} sessioni per valore).', '{list}: {n} sessioni con un valore raro lasciate fuori (meno di {min} sessioni per valore).', x.n, { list: listName(x.fam), n: x.n, min: res.minN }));
  if (res.excluded) foot.push(tr('Alcune coppie non si confrontano perché sono la stessa cosa contata due volte (per esempio le compattazioni e il tempo attivo, che vogliono una sessione lunga).'));
  foot.push(tr('Una misura divisa alla mediana: «oltre» è la metà più alta di queste sessioni. Gli esiti ogni 100 azioni vogliono almeno {min} azioni.', { min: MIN_ACTIONS }));
  foot.push(tr('Nascondere un livello toglie le sue righe dalla vista, non dal conto dei confronti ({m}).', { m: res.m }));
  foot.push(...experimentFoot(scope));
  return { enough: true, n: res.n, m: res.m, stands, head, outcomes, times, versions, foot, legend: legend(LW, LL), tiers: { stands: TIER.stands, chance: TIER.chance, none: TIER.none } };
}
// il nome di un elenco chiuso, per il piede dei valori rari
function listName(fam) {
  switch (fam) {
    case 'H1.lead': return tr('modello del capo');
    case 'P5': return tr('lingua della prima richiesta');
    case 'H1.effort': return tr('effort del capo');
    case 'H2.default': return tr('modo dei permessi predefinito');
    case 'H6.runner': return tr('chi lancia i comandi del progetto');
    case 'H7.guard': return tr('interruzione (la guardia)');
    case 'H8.entrypoint': return tr('da dove è partita');
    case 'L1.kind': return tr('forma del lavoro');
  }
  if (fam.startsWith('H7.feedback.')) { const sub = fam.slice('H7.feedback.'.length); return tr('feedback «{name}»', { name: D.FB_WORD()[sub] || sub }); }
  return fam;
}
function legend(LW, LL) { return ['measured', 'derived', 'estimated'].map(l => LL[l] + ' ' + LW[l]).join(' · '); }
function versionName(v) {
  if (!v) return null;
  switch (v.fam) {
    case 'H8.version': return v.show && v.show.before ? tr('versione di Claude Code: {a} → {b}', { a: v.show.before, b: v.show.after }) : tr('versione di Claude Code: nuova');
    case 'P9': return tr('prima richiesta: diversa');
    case 'C2.hash': return tr('file di memoria {path}: versione nuova', { path: v.name });
    case 'H3.toolList': return tr('server MCP {name}: elenco degli strumenti nuovo', { name: v.name });
    case 'H4.commands': return tr('hook su {event}: comandi nuovi', { event: v.name });
    case 'H5.file': { const i = v.name.indexOf(':'); const kind = v.name.slice(0, i), nm = v.name.slice(i + 1); return kind === 'agent' ? tr('agente definito {name}: file nuovo', { name: nm }) : tr('skill definita {name}: file nuovo', { name: nm }); }
  }
  return v.fam;
}

// ---------------------------------------------------------------- lo storico → un ambito
// Chi c'è in un ambito lo dice la vista dei tipi (kinds.js, già in memoria per 10 s, le 5000 impronte più recenti):
// le sessioni utilizzabili di un tipo, o quelle di un progetto (la chiave canonica). Da lì la chiave della cache, senza
// leggere le impronte; le impronte si leggono solo se la cache non c'è, una alla volta, cedendo il passo al motore.
// scope: { kind: id } oppure { project: chiave } → { ok, status, reason } o { ok, scope, sids, hideFirst, key }
const ID_RE = /^[0-9a-f]{16}$/;
function scopeOf({ history, kinds, version }, scope) {
  const v = kinds.view();
  const usable = sid => { const s = v.sessions.get(sid); return !!(s && s.usable); };
  const stamp = (sids) => {
    const ts = sids.map(sid => Number(v.sessions.get(sid).t) || 0);
    return { n: sids.length, lastT: ts.length ? Math.max(...ts) : 0, sumT: ts.reduce((a, b) => a + b, 0) };
  };
  if (scope.kind) {
    const k = v.kinds.get(scope.kind);
    if (!k) { const st = kinds.stamp(scope.kind); return st && st.mergedInto ? { ok: false, status: 404, reason: 'merged', mergedInto: st.mergedInto } : { ok: false, status: 404, reason: 'kind' }; }
    const sids = k.sessions.filter(usable).slice(0, MAX_SCAN);
    const st = stamp(sids);
    return { ok: true, scope: { scope: 'kind', id: k.id, rev: k.rev || 0, source: k.source || null, n: st.n, lastT: st.lastT }, sids, hideFirst: k.source === 'p9', key: ['kind', k.id, k.rev || 0, st.n, st.lastT, st.sumT, version()].join('|') };
  }
  let key = scope.project;
  try { if (history.keys && typeof history.keys.canonical === 'function') key = history.keys.canonical(key) || key; } catch {}
  const all = [...v.sessions.values()].filter(s => s.project === key);
  if (!all.length) {
    let known = null;
    try { known = history.store.collection('projects').get(key); } catch {}
    if (!known) return { ok: false, status: 404, reason: 'project' };
  }
  // le corse di un esperimento (K6) restano fuori dal progetto: sono ripetizioni dello stesso compito con una preparazione
  // scelta apposta, e venti corse di una variante peserebbero su ogni riga (regola 5.2 dello statistico, CMP-STAT-23)
  const inExperiment = s => { const e = v.entry.get(s.sid); return !!(e && e.source === 'experiment'); };
  const left = all.filter(s => s.usable && inExperiment(s)).length;
  const sids = all.filter(s => s.usable && !inExperiment(s)).sort((a, b) => b.t - a.t || (a.sid < b.sid ? -1 : 1)).map(s => s.sid).slice(0, MAX_SCAN);
  const st = stamp(sids);
  return { ok: true, scope: { scope: 'project', id: key, n: st.n, lastT: st.lastT, experimentRuns: left }, sids, hideFirst: false, key: ['project', key, st.n, st.lastT, st.sumT, left, version()].join('|') };
}
// le impronte di un ambito, una alla volta (un generatore: runAsync cede il passo)
function* loadSteps({ history, version }, sids) {
  const V = version(), fpc = history.store.collection('fingerprints'), CS = require('./store');
  const out = [];
  for (const sid of sids) {
    yield;
    let d = null;
    try { d = fpc.get(sid); } catch {}
    if (d && d.v === V && !d.skipped && !d.old && isRecord(d.prompt)) out.push({ sid, t: Number(d.t) || 0, fp: CS.fromDoc(d) });
  }
  return out;
}
function load(ctx, scope) {
  const sc = scopeOf(ctx, scope);
  if (!sc.ok) return sc;
  return { ...sc, sessions: runSync(loadSteps(ctx, sc.sids)) };
}

// ---------------------------------------------------------------- la vista per l'API, con la cache
// Una vista si ricalcola solo se cambia l'ambito (scopeOf: tipo e rev, quante impronte, le date). Le parole si fanno a
// ogni richiesta (la lingua può cambiare). Due richieste per la stessa vista aspettano lo stesso calcolo. Niente si
// salva nello storico
class Patterns {
  constructor({ history, kinds, version = () => require('./fingerprint').VERSION, max = 8, budget = BUDGET_MS } = {}) {
    this.ctx = { history, kinds, version };
    this.max = max;
    this.budget = budget;
    this.cache = new Map();    // chiave → res
    this.inflight = new Map(); // chiave → Promise di res
    this.gen = 0;              // sale con invalidate: un calcolo partito prima non entra nella cache
    // K8: (tipo, rev) → (riga, esito) → il giorno del report che l'ha annunciata, o null (compare/daily.js notedFor)
    this.notedOf = null;
  }
  invalidate() { this.cache.clear(); this.inflight.clear(); this.gen++; }
  compute(sc) {
    if (this.cache.has(sc.key)) return Promise.resolve(this.cache.get(sc.key));
    if (this.inflight.has(sc.key)) return this.inflight.get(sc.key);
    const gen = this.gen;
    const p = (async () => {
      const sessions = await runAsync(loadSteps(this.ctx, sc.sids), this.budget);
      const mx = await runAsync(elementsSteps(sessions, { hideFirst: sc.hideFirst }), this.budget);
      const res = await runAsync(analyseSteps(mx), this.budget);
      if (gen === this.gen) {
        this.cache.set(sc.key, res);
        while (this.cache.size > this.max) this.cache.delete(this.cache.keys().next().value);
      }
      return res;
    })().finally(() => { if (this.inflight.get(sc.key) === p) this.inflight.delete(sc.key); });
    this.inflight.set(sc.key, p);
    return p;
  }
  // q: { kind | project, rev?, n?, last? }, già controllati (validate) → { status, body }
  async view(q) {
    const t0 = Date.now();
    const sc = scopeOf(this.ctx, q.kind ? { kind: q.kind } : { project: q.project });
    if (!sc.ok) return { status: sc.status, body: { ok: false, reason: sc.reason, ...(sc.mergedInto ? { mergedInto: sc.mergedInto } : {}) } };
    const res = await this.compute(sc);
    // un risultato visto prima (rev, oppure n e ultima sessione): i gruppi sono cambiati da allora?
    let changed = null;
    if (sc.scope.scope === 'kind' && q.rev !== undefined) changed = this.ctx.kinds.changedSince(sc.scope.id, q.rev);
    if (sc.scope.scope === 'project' && q.n !== undefined) changed = q.n !== sc.scope.n || (q.last !== undefined && q.last !== sc.scope.lastT);
    const result = describe(res, sc.scope);
    // K8 (regola 1.4 dello statistico): una riga già annunciata nel report giornaliero lo dice, con il giorno
    if (sc.scope.scope === 'kind' && result.enough && typeof this.notedOf === 'function') {
      let at = null;
      try { at = this.notedOf(sc.scope.id, sc.scope.rev || 0); } catch {}
      if (at) for (const o of result.outcomes) for (const r of o.rows) if (r.lead) { const day = at(r.lead.element, r.lead.outcome); if (day) r.noted = tr('Notata nel report giornaliero del {date}.', { date: dateOf(Date.parse(day + 'T12:00:00')) }); }
    }
    return { status: 200, body: { ok: true, scope: { ...sc.scope, hideFirst: sc.hideFirst }, enough: res.enough, n: res.n, minPatterns: MIN_PATTERNS, changed, result, ms: Date.now() - t0 } };
  }
}
// i parametri di GET /api/patterns: un ambito solo, id di 16 cifre esadecimali; rev, n, last interi
function validate(params) {
  const get = k => (typeof params.get === 'function' ? params.get(k) : params[k]);
  const kind = get('kind'), project = get('project');
  if ((kind == null) === (project == null)) return { ok: false, reason: 'scope' };
  const id = kind != null ? kind : project;
  if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, reason: 'scope' };
  const int = k => { const v = get(k); if (v == null) return undefined; return /^\d{1,15}$/.test(v) ? Number(v) : NaN; };
  const q = kind != null ? { kind } : { project };
  for (const k of ['rev', 'n', 'last']) { const v = int(k); if (Number.isNaN(v)) return { ok: false, reason: 'param' }; if (v !== undefined) q[k] = v; }
  return { ok: true, q };
}

module.exports = { elementsOf, analyse, describe, load, scopeOf, validate, Patterns, runSync, runAsync, elementsSteps, analyseSteps, bestStep, stepOf, table, excluded, rowName, elementName,
  outcomeOf, cell, OUTCOME_WORD, OUTCOME_NOTE, fmtValue, fmtDiff, fmtBound, interval, // anche per gli ESPERIMENTI (K6)
  EXCLUDED, FAMILIES, VERSIONS, OUTCOMES, Q, MIN_PATTERNS, MERGE_AGREE, MERGE_PHI, OFTEN_PHI, MAX_ELEMENTS, MAX_SCAN };
