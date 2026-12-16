'use strict';
// L'estrattore del livello PROMPT dell'impronta (2.21, K1): le istruzioni della persona. Catalogo: docs/plans/comparison-features.md.
//
// PRIVACY. Il testo di un prompt si legge per contarlo o per farne un hash, mai per restituirlo. L'uscita ha solo numeri,
// flag, valori di elenchi chiusi e hash. Il marcatore degli esperimenti (K6) esce come { experiment, variant } in _marker
// (non è una caratteristica: lo legge K6); i suoi id sono opachi per costruzione, ma il prompt vero non esce mai.
//
// SESSIONE RIPRESA. Un transcript ripreso comincia con righe copiate da una sessione più vecchia: portano il loro
// sessionId, diverso dal nome del file. Come fa il pacco (parcel/calls.js scan(..., { own })): se almeno una riga del
// principale porta sessionId = nome del file, la sessione è ripresa e ogni riga con un sessionId diverso è copiata e non
// conta (né il primo prompt, né i conteggi). Se nessuna riga porta il nome del file (file rinominato) non si scarta niente.

const path = require('path');
const calls = require('../parcel/calls');
const tk = require('../parcel/tokens');
const { pathsInReply } = require('../grounding');
const C = require('./common');
const { feat, none, M, D, E, textOf, isRecord, personText, isInterruption } = C;

const LAYER = 'prompt';
const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];

// P4: parole di vincolo e di accettazione, italiane e inglesi (la lista è stampata anche nei documenti). Parole intere,
// senza distinzione di maiuscole; le espressioni più lunghe vincono su quelle contenute (non deve prima di deve).
const CONSTRAINT_WORDS = Object.freeze([
  'must', 'must not', 'should', 'shall', 'required', 'acceptance', 'criteria', 'done when', 'definition of done',
  'test', 'tests', 'verify',
  'deve', 'devono', 'non deve', 'dovrebbe', 'obbligatorio', 'verifica', 'verificare', 'criteri', 'accettazione', 'prove',
]);
// P6: come cominciano le correzioni (all'inizio del messaggio, dopo spazi e virgolette)
const CORRECTION_STARTS = Object.freeze([
  'no,', 'no.', 'no!', 'no:', 'sbagliato', 'errato', 'non è quello', 'non è questo', 'non era questo', 'non intendevo',
  'ho detto', 'ti ho detto', 'not what i asked', 'not what i meant', 'wrong', "that's not", 'that is not', 'i said', 'i told you', "i didn't ask",
]);
// P10: i valori di turnOrigin che il catalogo elenca; gli altri sono other
const ORIGINS = Object.freeze(['human', 'peer', 'task_notification', 'scheduled', 'auto_continuation', 'host_synthetic', 'sdk']);

const edge = e => (/[\p{L}\p{N}]$/u.test(e) ? '(?![\\p{L}\\p{N}])' : '');
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byLength = list => [...list].sort((a, b) => b.length - a.length);
const CONSTRAINT_RE = new RegExp('(?<![\\p{L}\\p{N}_])(?:' + byLength(CONSTRAINT_WORDS).map(w => esc(w) + edge(w)).join('|') + ')', 'giu');
const CORRECTION_RE = new RegExp('^[\\s"\'«“]*(?:' + byLength(CORRECTION_STARTS).map(w => esc(w) + edge(w)).join('|') + ')', 'iu');

const normQuote = s => String(s || '').replace(/[’‘`]/g, "'");
// un risultato di strumento rifiutato dalla persona o da una regola (i testi fissi di Claude Code)
const REFUSAL_RE = /^\s*(Permission for this action was denied|The user doesn't want to proceed|User rejected tool use|The user rejected)/i;
// un risultato rifiutato dalla persona al permesso (non da una regola o da un hook): toolDenialKind, la decisione, o
// nelle versioni vecchie il testo fisso del rifiuto
const USER_REFUSAL_RE = /^\s*(The user doesn't want to proceed|User rejected tool use|The user rejected)/i;
function userRefusal(o, content) {
  if (typeof o.toolDenialKind === 'string') return o.toolDenialKind === 'user-rejected';
  const pd = isRecord(o.permissionDecision) ? o.permissionDecision : null;
  if (pd) return pd.decision === 'reject' && /^user_/.test(String(pd.source));
  return content.some(x => isRecord(x) && x.type === 'tool_result' && USER_REFUSAL_RE.test(textOf(x.content)));
}

// la struttura di un testo: titoli, voci di elenco, blocchi di codice (a coppie di righe ```); dentro un blocco non si contano
function structure(text) {
  let headings = 0, lists = 0, fenceLines = 0, inFence = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*```/.test(line)) { fenceLines++; inFence = !inFence; continue; }
    if (inFence) continue;
    if (/^#{1,6} /.test(line)) headings++;
    else if (/^\s*([-*+]|\d+[.)]) /.test(line)) lists++;
  }
  return { headings, lists, fences: fenceLines >> 1 };
}
// la lingua: italiano o inglese secondo le parole frequenti del pacco; other se non ce n'è nessuna delle due (kindOf
// direbbe en anche per uno spagnolo) o se il testo è codice
const language = text => {
  if (text.length < 80) return 'unknown';
  const k = tk.kindOf(text);
  if (k !== 'it' && k !== 'en') return 'other';
  const words = (text.match(tk.IT_WORDS) || []).length + (text.match(tk.EN_WORDS) || []).length;
  return words ? k : 'other';
};
const countConstraints = text => (String(text).match(CONSTRAINT_RE) || []).length;
const isCorrection = text => CORRECTION_RE.test(normQuote(personText(text)));

// i token del primo prompt dal pacco: la somma dei blocchi "your-prompt" della sua riga. Non la categoria della prima
// chiamata: in una sessione ripresa quella contiene anche i prompt copiati. Stima (anche un blocco misurato dal pacco è
// la differenza tra due chiamate, non un conteggio dell'API). Il marcatore di un esperimento si toglie prima: si
// sottrae la stima del testo con il marcatore e si aggiunge quella dello stesso testo senza (tipo di testo e caratteri
// per token del pacco), così due prompt che differiscono solo per il marcatore hanno gli stessi token (CMP-PRIV-6, K6).
// Poi ratio = testo della persona / testo della riga senza marcatore: i blocchi inseriti nella stessa riga non contano.
// null se il pacco non sa dirlo.
// Nel livello contesto (C1, C5, C8) il marcatore invece resta: vedi context.js (CMP-EXP-4).
function firstPromptTokens(file, own, uuid, full, text) {
  if (!file || typeof uuid !== 'string') return null;
  try {
    const S = calls.scan(file, { main: true, own });
    const r = calls.analyse(S, {}) || {};
    const li = S.byUuid.get(uuid);
    if (li === undefined) return null;
    const bl = S.lines[li].b.map(i => S.blocks[i]).filter(b => b && b.cat === 'your-prompt');
    if (!bl.length) return null;
    let tokens = bl.reduce((s, b) => s + (Number.isFinite(b.tokens) ? b.tokens : 0), 0);
    const raw = String(full || ''), noMarker = C.stripMarker(raw);
    if (raw.length > noMarker.length) tokens = Math.max(0, tokens - tk.estimate(tk.charsOf(raw), r.cpt) + tk.estimate(tk.charsOf(noMarker), r.cpt));
    const ratio = noMarker.length ? Math.min(1, String(text || '').length / noMarker.length) : 1;
    return Math.round(tokens * ratio);
  } catch { return null; }
}

function create(ctx) {
  const file = ctx.files.main;
  const own = path.basename(file).replace(/\.jsonl$/i, '');
  let resumed = false;
  const buckets = new Map();  // sessionId → conteggi delle righe principali
  const bucket = sid => { let b = buckets.get(sid); if (!b) buckets.set(sid, b = { interr: 0, queued: 0, origins: {}, seen: 0, refused: false }); return b; };
  const prompts = [];         // { sid, how, corr, text (solo il primo di ogni sessionId), uuid }
  const firstOf = new Set();
  const asked = new Map();    // id → nome (AskUserQuestion, ExitPlanMode)
  let askedNoId = 0;
  const results = new Map();  // id → { refused }

  function tools(o) {
    const m = o.message;
    if (!isRecord(m) || !Array.isArray(m.content)) return;
    for (const b of m.content) {
      if (!isRecord(b)) continue;
      if (o.type === 'assistant' && b.type === 'tool_use' && (b.name === 'AskUserQuestion' || b.name === 'ExitPlanMode')) {
        if (typeof b.id === 'string') asked.set(b.id, b.name); else if (b.name === 'AskUserQuestion') askedNoId++;
      } else if (o.type === 'user' && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        const text = typeof b.content === 'string' ? b.content : textOf(b.content);
        const refused = b.is_error === true || typeof o.toolDenialKind === 'string' || REFUSAL_RE.test(text) || (typeof o.toolUseResult === 'string' && REFUSAL_RE.test(o.toolUseResult));
        results.set(b.tool_use_id, { refused });
      }
    }
  }

  return {
    line(o, at) {
      if (!isRecord(o)) return;
      tools(o);                                   // principale e sottoagenti
      if (!at || at.aid !== 'main' || o.isSidechain === true) return;
      const sid = typeof o.sessionId === 'string' ? o.sessionId : '';
      if (sid === own) resumed = true;
      const b = bucket(sid);
      if (o.type === 'attachment') {
        const a = o.attachment;
        if (isRecord(a) && a.type === 'queued_command') {
          const t = typeof a.prompt === 'string' ? a.prompt : textOf(a.prompt);
          if (!t.includes('<task-notification')) b.queued++;
        }
        return;
      }
      if (o.type === 'assistant') { b.refused = false; return; }
      if (o.type !== 'user') return;
      const content = isRecord(o.message) ? o.message.content : null;
      // un rifiuto della persona (al permesso) scrive anche "[Request interrupted by user for tool use]": è lo stesso atto,
      // già contato in O4 come rifiuto; un'interruzione vera (Esc) non segue un rifiuto (CMP-OUTCOMES-1)
      // il rifiuto e l'interruzione possono stare nella stessa riga, e tra loro il risultato di un'altra chiamata in parallelo
      const itext = textOf(content);
      const isResult = Array.isArray(content) && content.some(x => isRecord(x) && x.type === 'tool_result');
      if (isResult && userRefusal(o, content)) b.refused = true;
      if (isInterruption(itext) && b.refused && /for tool use/.test(itext)) b.refused = false;
      else if (isInterruption(itext) || o.interruptedByShutdown === true) b.interr++;
      const origin = typeof o.turnOrigin === 'string' ? o.turnOrigin : isRecord(o.origin) && typeof o.origin.kind === 'string' ? o.origin.kind.replace(/-/g, '_') : null;
      if (origin) { const k = ORIGINS.includes(origin) ? origin : 'other'; b.origins[k] = (b.origins[k] || 0) + 1; b.seen++; }
      // il primo prompt può essere quello del runner (claude -p con il marcatore, CMP-CLI-4): lo script vale come la persona
      const hp = C.humanPrompt(o) || (firstOf.has(sid) ? null : C.runnerPrompt(o));
      if (hp) {
        const p = { sid, how: hp.how, corr: isCorrection(hp.text), text: null, uuid: typeof o.uuid === 'string' ? o.uuid : null };
        if (!firstOf.has(sid)) { firstOf.add(sid); p.text = hp.text; }
        prompts.push(p);
      }
    },

    end() {
      const copied = sid => resumed && !!sid && sid !== own;
      const mine = prompts.filter(p => !copied(p.sid));
      const kept = [...buckets].filter(([sid]) => !copied(sid)).map(([, b]) => b);
      const sum = f => kept.reduce((s, b) => s + f(b), 0);
      const out = {};

      // P1
      // misurato se ogni prompt lo dice origin.kind / turnOrigin; derivato se qualcuno viene dall'entrypoint (l'app desktop,
      // CMP-REAL-1); stimato se qualcuno si deduce dal testo
      out.P1 = feat({ typed: mine.length, queued: sum(b => b.queued) }, mine.some(p => p.how === 'guess') ? E : mine.some(p => p.how === 'entry') ? D : M);

      const first = mine[0] || null;
      const text = first ? personText(first.text) : '';
      if (!first) {
        for (const id of ['P2', 'P3', 'P4', 'P5', 'P6', 'P9']) out[id] = none('not-applicable');
        out._marker = null;
      } else {
        // P2
        const tokens = firstPromptTokens(file, own, first.uuid, first.text, text);
        out.P2 = feat({ chars: text.length, tokens }, E, { labels: { chars: M, tokens: E }, ...(tokens == null ? { reasons: { tokens: 'no-source' } } : {}) });
        // P3
        const st = structure(text);
        out.P3 = feat({ headings: st.headings, lists: st.lists, fences: st.fences, refs: pathsInReply(text).length }, E, { labels: { headings: D, lists: D, fences: D, refs: E } });
        // P4
        const n = countConstraints(text);
        out.P4 = feat({ count: n, flag: n >= 1 }, E);
        // P5
        out.P5 = feat(language(text), E);
        // P6: i prompt dopo il primo della sessione (le interruzioni non sono prompt: humanPrompt le scarta)
        out.P6 = feat(mine.slice(1).filter(p => p.corr).length, E);
        // P9
        const key = C.taskKey(ctx.secret, first.text);
        out.P9 = key ? feat(key, D) : none('too-short');
        out._marker = C.parseMarker(first.text);
      }

      // P7
      let answered = 0, askedN = askedNoId, plan = 0;
      for (const [id, name] of asked) {
        if (name === 'ExitPlanMode') { plan++; continue; }
        askedN++;
        const r = results.get(id);
        if (r && !r.refused) answered++;
      }
      out.P7 = feat({ asked: askedN, answered, exitPlan: plan }, M);

      // P8
      out.P8 = feat(sum(b => b.interr), M);

      // P10
      if (!sum(b => b.seen)) out.P10 = none('no-source');
      else {
        const o = {};
        for (const k of [...ORIGINS, 'other']) o[k] = sum(b => b.origins[k] || 0);
        out.P10 = feat(o, M);
      }
      return out;
    },
  };
}

module.exports = { LAYER, IDS, create, CONSTRAINT_WORDS, CORRECTION_STARTS, ORIGINS, language };
