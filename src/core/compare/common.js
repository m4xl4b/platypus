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

// una riga utente del transcript principale scritta da una persona: { text, how } oppure null.
// how: 'origin' quando lo dice turnOrigin / origin.kind (2.1.3xx, misurato), 'guess' quando si deduce dal testo
// (versioni vecchie: non comincia con "<" e non è un'interruzione). Le interruzioni non sono prompt (P8).
function humanPrompt(o) {
  if (!isRecord(o) || o.type !== 'user' || !isRecord(o.message)) return null;
  if (o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) return null;
  const c = o.message.content;
  if (hasToolResult(c)) return null;
  const text = textOf(c);
  if (!text.trim() || isInterruption(text)) return null;
  const origin = typeof o.turnOrigin === 'string' ? o.turnOrigin : isRecord(o.origin) && typeof o.origin.kind === 'string' ? o.origin.kind : null;
  if (origin) return origin === 'human' ? { text, how: 'origin' } : null;
  return /^\s*</.test(text) ? null : { text, how: 'guess' };
}
const isInterruption = text => /^\s*\[Request interrupted/.test(String(text || ''));

// ---------------------------------------------------------------- errori
// nel log solo la classe dell'errore, mai il messaggio (un errore di JSON.parse può riportare un pezzo di riga, CMP-PRIV-7)
const errClass = e => (e && e.constructor && /^[A-Za-z]{1,40}$/.test(e.constructor.name) ? e.constructor.name : 'Error');

module.exports = {
  M, D, E, LABELS, REASONS, feat, none, weakest,
  NAME_RE, isName, nameOr, closedName, nameList, MAX_LIST,
  hmac, MARKER_RE, parseMarker, stripMarker, markerHash, EXP_SLUG_RE, VARIANT_SLUG_RE, personText, normalise, taskKey, KEY_MIN_CHARS, KEY_MIN_WORDS,
  textOf, hasToolResult, isRecord, humanPrompt, isInterruption, errClass,
};
