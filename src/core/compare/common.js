'use strict';
// L'impronta di una sessione (2.21, K1 di docs/plans/2.21-session-comparison.md): le parti comuni ai cinque estrattori
// (prompt, context, harness, loop, outcomes). Il catalogo delle caratteristiche è docs/plans/comparison-features.md.
//
// PRIVACY. Un'impronta tiene solo numeri, flag, valori di elenchi chiusi, nomi e hash. Il testo (prompt, risposte,
// file di memoria, risultati degli strumenti) si legge per contarlo o per farne un hash, mai per restituirlo.
// Gli hash sono HMAC-SHA256 con un segreto dell'installazione (decisione 1 di K0), tagliati a 16 caratteri esadecimali.

const crypto = require('crypto');

// le etichette di una caratteristica: letta così com'è, calcolata esattamente da dati letti, stimata (euristica)
const M = 'measured', D = 'derived', E = 'estimated';
const LABELS = [M, D, E];
const RANK = { [M]: 0, [D]: 1, [E]: 2 };

// perché una caratteristica manca (value null): la fonte non c'è (versione vecchia, campo assente), Platypus non ha
// visto la sessione, il testo è troppo corto per un hash, l'estrattore è fallito, non si applica (niente da contare)
const REASONS = ['no-source', 'not-watched', 'too-short', 'error', 'not-applicable'];

// una caratteristica: { value, label } (più, se servono, labels per le sotto-chiavi e certainty);
// value è un numero, un booleano, una stringa di un elenco chiuso o un nome, o un oggetto di questi (un livello o due)
function feat(value, label, extra = null) {
  if (!LABELS.includes(label)) throw new Error('etichetta sconosciuta: ' + label);
  return extra ? { value, label, ...extra } : { value, label };
}
function none(reason) {
  if (!REASONS.includes(reason)) throw new Error('motivo sconosciuto: ' + reason);
  return { value: null, label: null, reason };
}
// l'etichetta più debole di un elenco (measured < derived < estimated)
function weakest(...labels) {
  return labels.filter(l => l in RANK).sort((a, b) => RANK[b] - RANK[a])[0] || E;
}

// ---------------------------------------------------------------- nomi
// un nome che si può tenere: niente spazi, niente @, al massimo 60 caratteri (come label() di ledger.js)
const NAME_RE = /^[A-Za-z0-9_.:-]{1,60}$/;
const isName = v => typeof v === 'string' && NAME_RE.test(v);
// il nome se è un nome, altrimenti prefix-<hash> (per esempio un server MCP dal nome strano: server-<hash>)
function nameOr(secret, v, prefix) {
  if (isName(v)) return v;
  return prefix + '-' + hmac(secret, String(v == null ? '' : v)).slice(0, 8);
}
// un nome solo se sta nell'insieme chiuso (agenti e skill definiti o di serie), altrimenti 'other' (CMP-PRIV-3)
function closedName(v, known) {
  return isName(v) && known && known.has(v) ? v : 'other';
}
// un elenco di nomi senza doppioni, ordinato e limitato (la guardia dello store rifiuta elenchi oltre 200)
const MAX_LIST = 100;
function nameList(values, max = MAX_LIST) {
  const all = [...new Set([...values].filter(isName))].sort();
  return { names: all.slice(0, max), more: Math.max(0, all.length - max) };
}

// ---------------------------------------------------------------- hash
function hmac(secret, text) {
  if (!secret) throw new Error('manca il segreto dell\'installazione');
  return crypto.createHmac('sha256', secret).update(String(text), 'utf8').digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------- il prompt
// la riga marcatore di un esperimento (K6): [platypus-exp: <esperimento> / <variante>], da sola su una riga
const MARKER_RE = /^[ \t]*\[platypus-exp:[ \t]*([A-Za-z0-9_.-]{1,40})[ \t]*\/[ \t]*([A-Za-z0-9_.-]{1,20})[ \t]*\][ \t]*\r?$/m;
const MARKER_ALL = new RegExp(MARKER_RE.source + '\\r?\\n?', 'gm');
function parseMarker(text) {
  const m = MARKER_RE.exec(String(text || ''));
  return m ? { experiment: m[1], variant: m[2] } : null;
}
function stripMarker(text) { return String(text || '').replace(MARKER_ALL, ''); }
// K6: gli id del marcatore come li scrive Max nelle opzioni (lo slug dell'esperimento, il nome corto della variante)
const EXP_SLUG_RE = /^[A-Za-z0-9_.-]{1,40}$/, VARIANT_SLUG_RE = /^[A-Za-z0-9_.-]{1,20}$/;
// l'HMAC di un marcatore (K6, regola 5.3 dello statistico): l'unica cosa del marcatore che va nello storico, così un
// esperimento creato dopo con quel nome può riconoscere la sessione. Senza distinzione di maiuscole
function markerHash(secret, experiment, variant) {
  return hmac(secret, 'exp-marker\n' + String(experiment).toLowerCase() + '\n' + String(variant).toLowerCase());
}

// i blocchi che non sono parole della persona: promemoria di sistema e quelli che inserisce l'IDE o l'app
const INJECTED = /<(system-reminder|ide_[a-z_]+|command-name|command-message|command-args|local-command-[a-z]+|task-notification)>[\s\S]*?<\/\1>/g;
// il testo della persona, senza marcatore e blocchi inseriti (per contare e per l'hash; mai da restituire)
function personText(text) { return stripMarker(String(text || '').replace(INJECTED, '')).trim(); }
// la forma normalizzata del primo prompt per la chiave "stesso compito" (P9)
function normalise(text) { return personText(text).toLowerCase().replace(/\s+/g, ' ').trim(); }
const KEY_MIN_CHARS = 40, KEY_MIN_WORDS = 8;
// la chiave "stesso compito": null se il testo è troppo corto per non essere indovinato (CMP-PRIV-2)
function taskKey(secret, text) {
  const n = normalise(text);
  if (n.length < KEY_MIN_CHARS || n.split(' ').length < KEY_MIN_WORDS) return null;
  return hmac(secret, n);
}

// il testo di un contenuto utente (stringa o blocchi di testo), senza i risultati degli strumenti
function textOf(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n');
  return '';
}
const hasToolResult = c => Array.isArray(c) && c.some(b => b && b.type === 'tool_result');
const isRecord = o => !!o && typeof o === 'object' && !Array.isArray(o);

// i punti d'ingresso con una persona davanti (come guard.js INTERACTIVE): la riga di comando, l'app desktop, gli IDE.
// L'app desktop e le estensioni parlano con Claude Code attraverso l'SDK: i prompt della persona arrivano con
// promptSource 'sdk' (e turnOrigin 'sdk'), ma non sono uno script (CMP-REAL-1)
const INTERACTIVE_ENTRIES = new Set(['cli', 'claude-desktop', 'claude-vscode', 'claude-jetbrains']);
const sdkEntry = ep => typeof ep === 'string' && ep.startsWith('sdk');

// una riga utente del transcript principale scritta da una persona: { text, how } oppure null.
// how: 'origin' quando lo dice origin.kind / turnOrigin (2.1.3xx, misurato), 'entry' quando turnOrigin è 'sdk' su una
// riga di un punto d'ingresso interattivo (l'app desktop: derivato), 'guess' quando si deduce dal testo (versioni
// vecchie: non comincia con "<" e non è un'interruzione). Le interruzioni non sono prompt (P8).
// origin.kind 'human' dice chi ha scritto e vince su turnOrigin, che dice da che canale è partito il turno (come il
// pacco, parcel/calls.js lineTextCat): nell'app desktop una riga della persona porta origin.kind 'human' e turnOrigin
// 'sdk' (CMP-REAL-1). Una riga con promptSource 'system' l'ha scritta il sistema, non la persona. Nella via 'entry' (senza
// origin) non contano nemmeno le righe che si aprono con un tag di un agente o dell'ambiente (la classificazione del pacco,
// parcel/calls.js tagCat: lettere di altri agenti, notifiche dei compiti, attività dell'app desktop) né quelle senza
// parole della persona una volta tolti i blocchi inseriti (un promemoria da solo) (CMP-REAL-4)
function humanPrompt(o) {
  if (!isRecord(o) || o.type !== 'user' || !isRecord(o.message)) return null;
  if (o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) return null;
  const c = o.message.content;
  if (hasToolResult(c)) return null;
  const text = textOf(c);
  if (!text.trim() || isInterruption(text)) return null;
  const kind = isRecord(o.origin) && typeof o.origin.kind === 'string' ? o.origin.kind : null;
  if (kind === 'human') return { text, how: 'origin' };
  const turn = typeof o.turnOrigin === 'string' ? o.turnOrigin : null;
  if (turn === 'sdk' && !kind && o.promptSource !== 'system' && INTERACTIVE_ENTRIES.has(o.entrypoint)) {
    return !require('../parcel/calls').tagCat(text) && personText(text) ? { text, how: 'entry' } : null;
  }
  const origin = turn || kind;
  if (origin) return origin === 'human' ? { text, how: 'origin' } : null;
  return /^\s*</.test(text) ? null : { text, how: 'guess' };
}
const isInterruption = text => /^\s*\[Request interrupted/.test(String(text || ''));

// il prompt di una corsa del runner degli esperimenti (K9): `claude -p` lo scrive come quello di uno script (turnOrigin
// 'sdk', entrypoint 'sdk-cli', promptSource 'sdk'), quindi humanPrompt non lo prende e il marcatore non si leggeva mai
// (CMP-CLI-4). Vale come primo prompt della sessione (solo il primo: lo decide prompt.js) se porta un marcatore valido;
// uno script senza marcatore resta uno script. { text, how: 'marker' } oppure null
function runnerPrompt(o) {
  if (!isRecord(o) || o.type !== 'user' || !isRecord(o.message) || o.turnOrigin !== 'sdk') return null;
  if (o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly || o.promptSource === 'system' || o.origin !== undefined) return null;
  const c = o.message.content;
  if (hasToolResult(c)) return null;
  const text = textOf(c);
  return parseMarker(text) ? { text, how: 'marker' } : null;
}

// ---------------------------------------------------------------- errori
// nel log solo la classe dell'errore, mai il messaggio (un errore di JSON.parse può riportare un pezzo di riga, CMP-PRIV-7)
const errClass = e => (e && e.constructor && /^[A-Za-z]{1,40}$/.test(e.constructor.name) ? e.constructor.name : 'Error');

module.exports = {
  M, D, E, LABELS, REASONS, feat, none, weakest,
  NAME_RE, isName, nameOr, closedName, nameList, MAX_LIST,
  hmac, MARKER_RE, parseMarker, stripMarker, markerHash, EXP_SLUG_RE, VARIANT_SLUG_RE, personText, normalise, taskKey, KEY_MIN_CHARS, KEY_MIN_WORDS,
  textOf, hasToolResult, isRecord, humanPrompt, runnerPrompt, isInterruption, errClass, INTERACTIVE_ENTRIES, sdkEntry,
};
