'use strict';
// La lettura dei transcript per il pacco (2.19): pigra, a pezzi e limitata. Non tiene le righe: chiama fn(oggetto,
// posizione, lunghezza) per ognuna, e chi la usa si tiene solo i numeri e la posizione. Il testo di un blocco si
// rilegge dopo, solo se qualcuno lo chiede (lineAt), direttamente dal file. In sola lettura.

const fs = require('fs');
const { StringDecoder } = require('string_decoder');

const CHUNK = 4 * 1024 * 1024;       // come sources.js
const MAX_FILE = 200 * 1024 * 1024;   // oltre si legge solo la coda: il pacco di sessioni enormi è parziale
const MAX_LINE = 64 * 1024 * 1024;    // una riga più lunga si salta (un'immagine enorme): conta solo la lunghezza

function isRecord(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }

// scorre le righe di un file JSONL dall'inizio (o da from). fn(line, offset, bytes, raw?) → false per fermarsi.
// Restituisce { size, end, skipped, truncated }. Le righe guaste o troppo lunghe si contano in skipped (con
// onSkip(offset, bytes) per chi vuole almeno la lunghezza)
function forEachLine(file, fn, { from = 0, onSkip = null, maxFile = MAX_FILE } = {}) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }
  try {
    const size = fs.fstatSync(fd).size;
    let pos = Math.max(0, Math.min(from, size)), truncated = false;
    if (size - pos > maxFile) { pos = size - maxFile; truncated = true; }
    const dec = new StringDecoder('utf8');
    const buf = Buffer.allocUnsafe(CHUNK);
    let partial = '', partialStart = pos, skipped = 0, first = truncated, stop = false;
    let byteAt = pos; // posizione in byte dell'inizio di `partial`
    const handle = (text, startByte) => {
      const bytes = Buffer.byteLength(text, 'utf8');
      if (first) { first = false; return bytes; } // la prima riga di una coda è a metà
      const t = text.trim();
      if (!t) return bytes;
      if (bytes > MAX_LINE) { skipped++; if (onSkip) onSkip(startByte, bytes); return bytes; }
      let o;
      try { o = JSON.parse(t); } catch { skipped++; if (onSkip) onSkip(startByte, bytes); return bytes; }
      if (!isRecord(o)) return bytes;
      if (fn(o, startByte, bytes) === false) stop = true;
      return bytes;
    };
    while (pos < size && !stop) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (!n) break;
      pos += n;
      partial += dec.write(buf.subarray(0, n));
      let i;
      while (!stop && (i = partial.indexOf('\n')) >= 0) {
        const line = partial.slice(0, i);
        partial = partial.slice(i + 1);
        byteAt += handle(line, byteAt) + 1;
      }
      // una riga lunghissima senza fine: si scarta il testo man mano, contando i byte
      if (partial.length > MAX_LINE) { byteAt += Buffer.byteLength(partial, 'utf8'); partial = ''; skipped++; first = true; }
    }
    partialStart = byteAt;
    // l'ultima riga senza a capo: solo se è JSON completo (il file può star crescendo)
    if (!stop && partial.trim()) {
      try { const o = JSON.parse(partial.trim()); if (isRecord(o)) fn(o, partialStart, Buffer.byteLength(partial, 'utf8')); partialStart += Buffer.byteLength(partial, 'utf8'); } catch {}
    }
    return { size, end: partialStart, skipped, truncated };
  } finally { try { fs.closeSync(fd); } catch {} }
}

// una riga sola, riletta dal file alla sua posizione (per il testo di un blocco, solo quando lo si chiede)
function lineAt(file, offset, bytes) {
  if (!(bytes > 0) || bytes > MAX_LINE) return null;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(bytes);
    const n = fs.readSync(fd, b, 0, bytes, offset);
    const o = JSON.parse(b.subarray(0, n).toString('utf8'));
    return isRecord(o) ? o : null;
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

// data e dimensione: per sapere se un risultato calcolato vale ancora
function stamp(file) {
  try { const st = fs.statSync(file); return st.size + ':' + Math.floor(st.mtimeMs); } catch { return ''; }
}

module.exports = { forEachLine, lineAt, stamp, isRecord, MAX_FILE };
