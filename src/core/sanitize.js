'use strict';
// Pulizia del testo che viene da fuori (righe d'errore, nomi di file, comandi) prima che arrivi a un agente o nel
// CLAUDE.md di un progetto (2.18, SEC-PI-2). Un posto solo, senza dipendenze: lo usano il Libro (bottega.js) e i
// messaggi agli agenti (feedback.js).
//   clean(testo, max)      il testo su una riga: gli spazi di fila diventano uno, i caratteri che non si vedono
//                          spariscono, la lunghezza ha un tetto
//   cleanInfo(testo, max)  lo stesso, con quanti caratteri nascosti ha tolto: { text, removed }
//   safeKey(chiave)        la chiave di una lezione si può usare così com'è? Se no, la lezione non si impara e non si mostra
//   errorClass(schema)     di uno schema d'errore solo il nome della classe («TypeError», «ENOENT»), oppure ''
// Tempo lineare: ogni testo si taglia prima di qualunque espressione regolare, e nessuna ha ripetizioni annidate.

// i caratteri che non si vedono: tutta la categoria C di Unicode (controllo, formato con larghezza zero e direzione
// del testo, uso privato, surrogati spaiati, non assegnati, i «tag» U+E0000–E007F) e quelli che Unicode chiede di non
// disegnare (selettori di variante, riempitivi, trattino morbido)
const HIDDEN = /[\p{C}\p{Default_Ignorable_Code_Point}]/gu;
const HIDDEN_1 = /[\p{C}\p{Default_Ignorable_Code_Point}]/u;
const MAX_KEY = 200;   // digest() taglia le chiavi a 160
const MAX_TEXT = 400;

// un taglio non lascia mezza coppia di surrogati in fondo
const sliceWhole = (s, n) => { const t = s.length > n ? s.slice(0, n) : s; return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t; };

function cleanInfo(text, max = MAX_TEXT) {
  const lim = Math.max(1, Number(max) || MAX_TEXT);
  let removed = 0;
  const raw = sliceWhole(String(text == null ? '' : text), lim * 4 + 64); // prima il taglio, poi le espressioni regolari
  const out = raw.replace(/\s+/g, ' ').replace(HIDDEN, () => { removed++; return ''; }).replace(/ {2,}/g, ' ').trim();
  return { text: sliceWhole(out, lim).trimEnd(), removed };
}
const clean = (text, max) => cleanInfo(text, max).text;

// sicura: una stringa non vuota e non troppo lunga, senza caratteri nascosti (anche a capo e tabulazioni lo sono),
// senza spazi che non siano spazi singoli in mezzo, senza accenti gravi (aprono e chiudono il codice in Markdown)
function safeKey(key) {
  if (typeof key !== 'string' || !key || key.length > MAX_KEY) return false;
  if (HIDDEN_1.test(key) || key.includes('`')) return false;
  if (/[^\S ]| {2}|^ | $/.test(key)) return false;
  return true;
}

// il nome della classe in testa a uno schema d'errore: «QualcosaError», «pkg.QualcosaException», oppure un codice come
// ENOENT. Una parola sola, corta: tutto il resto della riga è testo libero e non si porta in giro
function errorClass(pattern) {
  const m = /^(?:[A-Za-z_][A-Za-z0-9_.]{0,32}(?:Error|Exception)|E[A-Z]{2,15})(?![A-Za-z0-9_.])/.exec(String(pattern == null ? '' : pattern).slice(0, 64));
  return m ? m[0] : '';
}

module.exports = { clean, cleanInfo, safeKey, errorClass, MAX_KEY };
