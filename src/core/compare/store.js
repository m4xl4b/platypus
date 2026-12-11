'use strict';
// L'impronta nello storico (2.21, K2 di docs/plans/2.21-session-comparison.md): la collezione `fingerprints`, un
// documento per sessione, con soli numeri, flag, nomi, hash e valori di elenchi chiusi (CMP-PRIV-1).
//
// Qui c'è lo schema di ogni caratteristica, scritto una volta sola, da cui vengono:
//   FIELDS        la dichiarazione per la guardia dello store (store/collections.js), campo per campo, con i tipi
//                 stretti di privacy.js (number, boolean, name, hash, relpath, enum:…): mai string, id, excerpt, note, path;
//   toDoc(fp)     dall'impronta (fingerprint.js) al documento da salvare;
//   fromDoc(doc)  dal documento all'impronta, con la stessa forma (senza il marcatore).
//
// LE MAPPE CON CHIAVI LIBERE (nomi di modelli, agente:modello, skill, gruppi di strumenti, server MCP, eventi degli hook,
// gli hash per nome, gli errori) diventano elenchi di coppie [{ k, v }] ordinati per k: lo store non vuole "." né "$" nei
// nomi dei campi, e un vecchio id di modello può avere un punto (claude-3.5-…). Le mappe con chiavi fisse restano oggetti.
//
// IL MARCATORE di un esperimento (fp.marker) non si salva qui (CMP-PRIV-13). Resta solo `mk`, il suo HMAC con la chiave
// dell'installazione (K6, regola 5.3: common.markerHash), che chi salva passa a toDoc; l'esperimento lo riconosce
// confrontandolo con gli slug delle opzioni (compare/experiments.js) e tiene solo i suoi id generati.
//
// Ogni caratteristica è { value, label, reason, labels: { sotto: etichetta }, reasons, missing, more } (common.js):
// value null con reason quando manca. Gli elenchi chiusi copiano quelli degli estrattori; unit-compare-store.js controlla
// che siano gli stessi.
//
// Leggero di proposito: lo richiede store/collections.js, quindi niente estrattori qui (la versione si chiede a
// fingerprint.js solo quando serve).

const { LABELS, REASONS } = require('./common');
const { FEATURES, MODES: FB_MODES } = require('../feedback');
const { INPUT_CATS } = require('../parcel/calls');

// ---------------------------------------------------------------- gli elenchi chiusi degli estrattori
const OTHER = 'other';
const ORIGINS = ['human', 'peer', 'task_notification', 'scheduled', 'auto_continuation', 'host_synthetic', 'sdk', OTHER]; // prompt.js P10
const LANGS = ['unknown', 'other', 'it', 'en'];                                                                           // prompt.js P5
const MEMORY_ROLES = ['project', 'project-local', 'auto-memory', 'user', 'other', 'unknown'];                             // context.js C2
const FILL_LIMITS = ['known', 'inferred'];                                                                                // context.js C7
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];                                                                // harness.js H1
const PERM_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'dontAsk', OTHER];                     // harness.js H2
const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'Notification', 'Stop', 'SubagentStart',
  'SubagentStop', 'PreCompact', 'SessionStart', 'SessionEnd', 'PermissionRequest', 'PermissionDenied', 'Setup', 'TeammateIdle', 'TaskCompleted', OTHER]; // harness.js H4
const CLASSES = ['test', 'lint', 'typecheck', 'build', 'format'];                                                         // harness.js H6
const RUNNERS = ['npm', 'pnpm', 'yarn', 'pytest', 'cargo', 'go', 'make', OTHER];                                          // harness.js H6
const GUARD_MODES = ['off', 'on', 'auto', OTHER];                                                                         // harness.js H7 (guard.js)
const ENTRYPOINTS = ['cli', 'claude-desktop', 'claude-vscode', 'claude-jetbrains', 'sdk-ts', 'sdk-py', 'sdk-cli', 'local-agent', 'remote', 'github-action', 'mcp', OTHER]; // harness.js H8
const DECISION_SOURCES = ['config', 'user_temporary', 'user_permanent', 'hook', OTHER];                                   // harness.js H10
const DECISION_REASONS = ['rule', 'classifier', 'mode', 'hook', 'safetyCheck', 'subcommandResults', OTHER];               // harness.js H10
const KINDS = ['cowork', 'scripted', 'scheduled', 'loop', 'interactive'];                                                 // loop.js L1
const CERTAINTY = ['certain', 'high', 'medium', 'low'];                                                                   // loop.js L1
const ROLES = ['verifier', 'review', 'implement', 'explore', OTHER];                                                      // loop.js L3
const ENDINGS = ['api-error', 'interrupted', 'stopped-by-hook', 'finished', 'open'];                                       // loop.js L6
const VERIFIED = ['no-edits', 'no-tests', 'no', 'yes'];                                                                   // outcomes.js O2
const COST_SOURCES = ['cost-state', 'prices'];                                                                            // outcomes.js O3
const LAYERS = ['prompt', 'context', 'harness', 'loop', 'outcomes'];
const SOURCES = ['code', 'cowork'];
const SKIPPED = ['too-big', 'error', 'timeout'];
const HARNESS_IDS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9'];
const C11_GROUPS = ['fixed', 'memory', 'toolResults', 'prompt', 'other'];                                                // context.js C11 (K7)

// ---------------------------------------------------------------- lo schema
// un nodo: un tipo della guardia (stringa), oppure { $: 'obj', f } · { $: 'list', of } · { $: 'pairs', k, v } · { $: 'map', k, v }
const N = 'number', B = 'boolean', NAME = 'name', HASH = 'hash', REL = 'relpath';
const en = list => 'enum:' + list.join('|');
const obj = f => ({ $: 'obj', f });
const list = of => ({ $: 'list', of });
const pairs = (k, v) => ({ $: 'pairs', k, v });  // chiavi libere: elenco di coppie ordinate
const map = (k, v) => ({ $: 'map', k, v });      // chiavi di un elenco chiuso (senza punti): un oggetto con il tipo della chiave
const nums = keys => obj(Object.fromEntries(keys.map(k => [k, N])));
const LABEL = en(LABELS), REASON = en(REASONS);

// la cornice di una caratteristica: le etichette e i motivi per sotto-chiave sono quelli delle chiavi del valore
function feature(value) {
  const f = { value, label: LABEL, reason: REASON, more: N };
  if (value && value.$ === 'obj') {
    const keys = Object.keys(value.f);
    f.labels = obj(Object.fromEntries(keys.map(k => [k, LABEL])));
    f.reasons = obj(Object.fromEntries(keys.map(k => [k, REASON])));
    f.missing = obj(Object.fromEntries(keys.map(k => [k, REASON])));
  }
  return obj(f);
}

const LAYER_SCHEMA = {
  prompt: {
    P1: nums(['typed', 'queued']),
    P2: nums(['chars', 'tokens']),
    P3: nums(['headings', 'lists', 'fences', 'refs']),
    P4: obj({ count: N, flag: B }),
    P5: en(LANGS),
    P6: N,
    P7: nums(['asked', 'answered', 'exitPlan']),
    P8: N,
    P9: HASH,
    P10: nums(ORIGINS),
  },
  context: {
    C1: nums(['mean', 'max', 'share']),
    C2: list(obj({ path: REL, role: en(MEMORY_ROLES), pathHash: HASH, chars: N, lines: N, hash: HASH, sends: N })),
    C3: obj({ calls: N, by: pairs(NAME, N), listingChars: N }),
    C4: obj({ share: N, tokens: pairs(NAME, N) }),
    C5: nums(['per100Calls', 'perBlock']),
    C6: nums(['count', 'auto', 'manual', 'meanPreTokens', 'perHour']),
    C7: obj({ max: N, p90: N, limit: en(FILL_LIMITS) }),
    C8: nums(INPUT_CATS),
    C9: N,
    C10: nums(['cacheReadRate', 'shapes', 'cwAfterChange', 'deferredLoaded']),
    // K7: quanto pesa ogni strato. I server MCP con il nome come in H3 (nameOr: server-<hash> se non è un nome)
    C11: obj({
      calls: N, fixed0: N, memory0: N, fixedChars0: N, servers0: pairs(NAME, N), fixedGrowth: N,
      carried: nums(C11_GROUPS), inputTotal: N, produced: nums(['toolResults', 'prompt']), costBy: nums([...C11_GROUPS, 'output']),
    }),
  },
  harness: {
    H1: obj({ models: pairs(NAME, N), effort: pairs(NAME, en(EFFORTS)) }),
    H2: obj({ last: en(PERM_MODES), changes: N, default: en(PERM_MODES) }),
    H3: obj({ tools: pairs(NAME, N), deferred: pairs(NAME, N), hmac: pairs(NAME, HASH), unloaded: N, more: N }),
    H4: obj({ handlers: pairs(en(HOOK_EVENTS), N), hmac: pairs(en(HOOK_EVENTS), HASH), ours: B, ran: N, failed: N, stopped: N }),
    H5: obj({ agents: list(NAME), agentsMore: N, skills: list(NAME), skillsMore: N, hmac: pairs(NAME, HASH) }),
    H6: obj({ available: obj(Object.fromEntries(CLASSES.map(c => [c, B]))), runner: en(RUNNERS), ran: nums(CLASSES) }),
    H7: obj({ feedback: map(en(Object.keys(FEATURES)), en([...FB_MODES, OTHER])), guard: en(GUARD_MODES) }),
    H8: obj({ version: NAME, entrypoint: en(ENTRYPOINTS) }),
    H9: obj({ used: list(NAME), defined: list(NAME), enabled: list(NAME), other: N }),
    H10: obj({ source: map(en(DECISION_SOURCES), N), reason: map(en(DECISION_REASONS), N), subagents: N }),
  },
  loop: {
    L1: obj({ kind: en(KINDS), certainty: en(CERTAINTY) }),
    L2: nums(['messages', 'actions', 'perMessage']),
    L3: obj({ count: N, parallel: N, forks: N, teams: N, roles: nums(ROLES), types: list(NAME), typesMore: N }),
    L4: obj({ plan: B, read: B, edited: B, ticked: N, open: N, pathHash: HASH, board: B }),
    L5: nums(['turnsEnded', 'fixCycles']),
    L6: en(ENDINGS),
    L7: N,
  },
  outcomes: {
    O1: nums(['todosDone', 'releases', 'boxesTicked']),
    O2: en(VERIFIED),
    O3: obj({ wallMs: N, activeMs: N, costUSD: N, source: en(COST_SOURCES), subscription: B }),
    O4: nums(['answered', 'userRejected', 'permissionRule', 'automodeBlocked', 'automodeUnavailable', 'otherDenial', 'refusedText', 'corrections', 'answers', 'interruptions', 'total']),
    O5: obj({ per100: N, byGroup: pairs(NAME, N) }),
    O6: nums(['loops', 'stuck', 'flaky']),
    O7: N,
    O8: nums(['bad', 'total']),
    O9: nums(['files3', 'maxEdits', 'reverts', 'maxVersion']),
    O10: N,
    O11: nums(['per100', 'errors', 'calls']), // K7: con il denominatore (CMP-STAT-31)
  },
};

// il documento intero (oltre a _id = la sessione, t = il suo inizio, project)
const DOC = obj({
  v: N,                          // la versione degli estrattori (fingerprint.VERSION)
  at: N,                         // quando è stata calcolata
  source: en(SOURCES),
  skipped: en(SKIPPED),          // non calcolata: transcript troppo grande, errore o tempo scaduto (si riprova a VERSION nuova)
  old: B,                        // di una versione vecchia, e il transcript non c'è più: resta com'è
  mk: HASH,                      // l'HMAC del marcatore di un esperimento (K6), mai il marcatore
  ...Object.fromEntries(LAYERS.map(l => [l, obj(Object.fromEntries(Object.entries(LAYER_SCHEMA[l]).map(([id, v]) => [id, feature(v)])))])),
  harnessHash: obj({ hash: HASH, elements: obj(Object.fromEntries(HARNESS_IDS.map(id => [id, HASH]))) }),
  errors: pairs(en(LAYERS), NAME), // per estrattore fallito la classe dell'errore (mai il messaggio)
});

// ---------------------------------------------------------------- dallo schema alla guardia
function specOf(node) {
  if (typeof node === 'string') return node;
  switch (node.$) {
    case 'obj': return Object.fromEntries(Object.entries(node.f).map(([k, v]) => [k, specOf(v)]));
    case 'list': return [specOf(node.of)];
    case 'pairs': return [{ k: specOf(node.k), v: specOf(node.v) }];
    case 'map': return { '*': specOf(node.v), '*key': specOf(node.k) };
  }
  throw new Error('nodo dello schema sconosciuto');
}
const FIELDS = specOf(DOC);

// ---------------------------------------------------------------- il codec
const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
// avanti (to) e indietro (from) lungo lo schema: cambiano solo le mappe a coppie; il resto passa così com'è (quello che
// lo schema non conosce lo ferma la guardia)
function to(v, node) {
  if (v == null || typeof node === 'string') return v;
  switch (node.$) {
    case 'obj': {
      if (!isRecord(v)) return v;
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = node.f[k] ? to(x, node.f[k]) : x;
      return out;
    }
    case 'list': return Array.isArray(v) ? v.map(x => to(x, node.of)) : v;
    case 'pairs': return isRecord(v) ? Object.keys(v).sort().map(k => ({ k, v: to(v[k], node.v) })) : v;
    default: return v;
  }
}
function from(v, node) {
  if (v == null || typeof node === 'string') return v;
  switch (node.$) {
    case 'obj': {
      if (!isRecord(v)) return v;
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = node.f[k] ? from(x, node.f[k]) : x;
      return out;
    }
    case 'list': return Array.isArray(v) ? v.map(x => from(x, node.of)) : v;
    case 'pairs': {
      if (!Array.isArray(v)) return v;
      const out = {};
      for (const p of v) if (isRecord(p) && typeof p.k === 'string') out[p.k] = from(p.v, node.v);
      return out;
    }
    default: return v;
  }
}

// l'impronta (fingerprint.js) → il documento: { _id, project, t } li mette chi salva. Il marcatore resta fuori; mk: il suo
// HMAC (K6), se c'è
function toDoc(fp, { at = null, mk = null } = {}) {
  const src = { v: fp.version, source: fp.source };
  if (at != null) src.at = at;
  if (mk) src.mk = mk;
  for (const l of LAYERS) if (fp[l] !== undefined) src[l] = fp[l];
  if (fp.harnessHash !== undefined) src.harnessHash = fp.harnessHash;
  if (fp.errors !== undefined) src.errors = fp.errors;
  return to(src, DOC);
}
// un documento non calcolato: troppo grande, errore, tempo scaduto
function skippedDoc(why, { source = null, at = null } = {}) {
  const d = { v: require('./fingerprint').VERSION, skipped: why };
  if (source) d.source = source;
  if (at != null) d.at = at;
  return d;
}
// il documento → l'impronta, con la forma di fingerprint() senza `marker`; più skipped/old/at se ci sono
function fromDoc(doc) {
  if (!isRecord(doc)) return null;
  const d = from(doc, DOC);
  const fp = { version: d.v };
  if (d.source !== undefined) fp.source = d.source;
  for (const l of LAYERS) if (d[l] !== undefined) fp[l] = d[l];
  if (d.harnessHash !== undefined) fp.harnessHash = d.harnessHash;
  if (d.errors !== undefined) fp.errors = d.errors;
  if (d.skipped) fp.skipped = d.skipped;
  if (d.old) fp.old = true;
  return fp;
}

module.exports = {
  FIELDS, LAYER_SCHEMA, toDoc, fromDoc, skippedDoc, specOf,
  // gli elenchi chiusi, per le prove che li confrontano con quelli degli estrattori
  LISTS: { C11_GROUPS, ORIGINS, LANGS, MEMORY_ROLES, FILL_LIMITS, EFFORTS, PERM_MODES, HOOK_EVENTS, CLASSES, RUNNERS, GUARD_MODES, ENTRYPOINTS, DECISION_SOURCES, DECISION_REASONS, KINDS, CERTAINTY, ROLES, ENDINGS, VERIFIED, COST_SOURCES, LAYERS, SOURCES, SKIPPED },
};
