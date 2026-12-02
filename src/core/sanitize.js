'use strict';
// Pulizia del testo che viene da fuori (righe d'errore, nomi di file, comandi) prima che arrivi a un agente o nel
// CLAUDE.md di un progetto (2.18, SEC-PI-2). Un posto solo, senza dipendenze: lo usano il Libro (bottega.js) e i
// messaggi agli agenti (feedback.js).
//   clean(testo, max)      il testo su una riga: gli spazi di fila diventano uno, i caratteri che non si vedono
//                          spariscono, la lunghezza ha un tetto
//   cleanInfo(testo, max)  lo stesso, con quanti caratteri nascosti ha tolto: { text, removed }
//   safeKey(chiave)        la chiave di una lezione si può usare così com'è? Se no, la lezione non si impara e non si mostra
//   errorClass(schema)     di uno schema d'errore solo il nome della classe («TypeError», «ENOENT»), oppure ''
//   mdCode(valore, max)    il valore pulito, dentro un blocco di codice Markdown che non si chiude da dentro (SEC-MD-1)
//   plainName(nome, max)   un nome per un titolo Markdown: solo lettere, cifre, spazi, punti e trattini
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
// E senza «@» seguito da qualcosa che può essere un percorso (@README, @package.json, @.env, @~/x, @./x, @docs/a.md):
// in un CLAUDE.md, fuori da un blocco di codice, Claude Code lo legge come un file da importare (2.18, SEC-MD-1).
// La regola è larga apposta: rifiuta anche un indirizzo come a@b dentro un comando e i pacchetti @gruppo/nome.
// Più semplice, e sicura; «@» da solo o seguito da altro (git log @{u}) resta buono
// E senza l'inizio o la fine di un commento HTML («<!--», «-->»): chi guarda il CLAUDE.md su GitHub o in un editor non
// lo vedrebbe, Claude Code sì (2.18, SEC-MD-2).
// whyUnsafe dice perché una chiave non va ('' se va bene): l'anteprima lo mostra accanto alla lezione lasciata fuori
function whyUnsafe(key) {
  if (typeof key !== 'string' || !key) return 'empty';
  if (key.length > MAX_KEY) return 'long';
  if (HIDDEN_1.test(key.replace(/[\n\r\t]/g, ' '))) return 'hidden';
  if (/[^\S ]| {2}|^ | $/.test(key)) return 'space';
  if (key.includes('`')) return 'backtick';
  if (/@[\p{L}\p{N}_.~\/\\-]/u.test(key)) return 'import';
  if (key.includes('<!--') || key.includes('-->')) return 'comment';
  return '';
}
const safeKey = key => !whyUnsafe(key);

// un valore come blocco di codice Markdown su una riga (CommonMark): pulito, e chiuso tra due file di accenti gravi
// più lunghe di ogni fila che ha dentro, così da dentro non si può chiudere. Se comincia o finisce con un accento
// grave, uno spazio per parte (CommonMark lo toglie). Dentro un blocco di codice «@percorso» e «<!--» sono solo testo.
// Un valore vuoto dà ''
function mdCode(value, max = MAX_KEY) {
  const t = clean(value, max);
  if (!t) return '';
  let longest = 0, run = 0;
  for (let i = 0; i < t.length; i++) { run = t[i] === '`' ? run + 1 : 0; if (run > longest) longest = run; }
  const fence = '`'.repeat(longest + 1), pad = t[0] === '`' || t[t.length - 1] === '`' ? ' ' : '';
  return fence + pad + t + pad + fence;
}

// un nome da scrivere in un titolo, dove un blocco di codice non ci sta: solo lettere, cifre, spazi, punti, trattini e
// trattini bassi. Niente «@», accenti gravi, parentesi o altri segni di Markdown e HTML
function plainName(text, max = 80) {
  return clean(clean(text, max).replace(/[^\p{L}\p{N} ._-]/gu, ''), max);
}

// il nome della classe in testa a uno schema d'errore: «QualcosaError», «pkg.QualcosaException», oppure un codice come
// ENOENT. Una parola sola, corta: tutto il resto della riga è testo libero e non si porta in giro
function errorClass(pattern) {
  const m = /^(?:[A-Za-z_][A-Za-z0-9_.]{0,32}(?:Error|Exception)|E[A-Z]{2,15})(?![A-Za-z0-9_.])/.exec(String(pattern == null ? '' : pattern).slice(0, 64));
  return m ? m[0] : '';
}

module.exports = { clean, cleanInfo, safeKey, whyUnsafe, errorClass, mdCode, plainName, MAX_KEY };
