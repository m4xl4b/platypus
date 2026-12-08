'use strict';
// La richiesta come è partita davvero (2.19.1, K5–K7). Claude Code 2.1.3xx scrive nel transcript, oltre alle righe
// della conversazione, la richiesta all'API:
//   api-request-shape  shapeHash, shape.system (il prompt di sistema), shape.tools (gli strumenti: nome, descrizione, schema)
//   api-request        una per chiamata: id, base, keep, tail (hash dei messaggi), shapeHash, params, cacheControl
//   api-request-blob   uno per messaggio distinto: hash, message.role, message.content
// I messaggi di una chiamata: quelli della richiesta `base` (un'api-request precedente), i primi `keep`, più i messaggi
// di `tail`. Una richiesta senza base parte da zero; con una base e senza keep la tiene tutta.
// Il formato non è documentato: tutto questo è ricostruito su transcript sintetici (docs/plans/transcript-anatomy.md) e
// va confermato sulla struttura vera (solo con il permesso di Max). Dove una forma non è quella attesa, qui si dice
// "non so" (null), e il pacco resta quello stimato della 2.19.
//
// Gli hash che mancano nel file (C0: circa la metà): Claude Code non riscrive un messaggio che ha già scritto. Si
// cercano, in quest'ordine, nel file stesso, nella sessione del capo (sottoagente, fork: parentSessionId), negli altri
// sottoagenti della stessa sessione, nelle altre sessioni del progetto (una ripresa, un blob scritto una volta per
// progetto). Ogni file si indicizza solo quando serve (pigro), una volta, entro un tetto di byte.
//
// Confermato sulla struttura vera (2.19.1, con il permesso di Max, solo forme e conteggi): l'hash di un messaggio è
// sha256 del JSON a chiavi ordinate di { role, content } (un contenuto testo come [{ type: 'text', text }]); base è
// l'id di un'api-request precedente e keep è la sua lunghezza; senza base, keep 0 (da zero); id è un uuid senza legame
// con la chiamata (si collega per ordine); cacheControl è [{ path: 'system.N' | 'messages.N.content.N', value }].
// Un messaggio che c'è già nel transcript come riga (user; le righe di un assistant con lo stesso message.id; le righe
// user di fila fra due assistant, unite, senza gli allegati) non ha un blob: si trova calcolando l'hash delle righe (msgs), una volta, quando la vista apre una chiamata.
//
// Limitato e riservato: degli indici si tengono solo posizioni nel file (offset, lunghezza), gli hash e le richieste;
// il testo di un messaggio si rilegge dal file quando serve e se ne tengono solo i caratteri per categoria (numeri),
// per hash, con un tetto (LRU). Nessun testo resta in memoria, niente va nello storico.
//
// Uso:
//   const w = wire.open(file, { sources })      // null se il file non ha api-request
//   w.status(callId)                             // { exact, missing } senza leggere i messaggi
//   w.split(callId, { cpt, blocks })             // null | la divisione per categoria del testo inviato
//   w.mcp()                                      // il costo degli strumenti per server MCP (K6), null senza shape
//   w.locate()                                   // dove stanno gli hash e le basi (solo numeri: per la conferma)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { lineAt } = require('./reader');
const tk = require('./tokens');

const CHUNK = 4 * 1024 * 1024;
const MAX_FILE = 200 * 1024 * 1024;     // come reader.js: oltre si legge solo la coda
const MAX_LINE = 64 * 1024 * 1024;
const MAX_REQS = 50000;                 // richieste tenute per file
const MAX_TAIL = 100000;                // hash per richiesta
const MAX_INDEX = 500000;               // posizioni (blob, forme, richieste) per file
const MAX_SUMMARIES = 50000;            // riassunti numerici di messaggi tenuti (LRU), per sessione
const MAX_SOURCES = 8;                  // file cercati oltre al proprio (ci si ferma al primo che ha l'hash)
const MAX_SOURCE_BYTES = 128 * 1024 * 1024; // byte nuovi letti dagli altri file per richiesta (gli indici già fatti non contano)
const LOCAL_BYTES = 4 * 1024 * 1024;   // righe del file proprio indicizzate per richiesta del riepilogo (~30 ms)
const SRC_CACHE = 16;                   // indici di altri file tenuti (SourceCache), aggiornati solo nella parte aggiunta
const HEAD = 2048;                      // i primi byte di una riga, dove stanno il tipo e l'hash
const MEMO = 64;
const MAX_RUN = 200;                    // righe user di fila unite in un messaggio, al massimo
const MAX_NEG = 100000;                 // hash cercati senza trovarli, tenuti (negative cache)                        // liste di hash ricostruite tenute (le chiamate di fila si appoggiano alla precedente)
const BLOCK_OVERHEAD = 4;               // come calls.js
const IMAGE_TOKENS = 1500;              // come calls.js
// caratteri per token della parte fissa (prompt di sistema e schemi degli strumenti): misurato in C0 (circa 3) contro
// la parte fissa derivata; i rapporti calibrati sulla conversazione non valgono per gli schemi
const FIXED_CPT = 3;
const SUMMARY_PREFIX = /^This session is being continued from a previous conversation/;
const MEMORY_SIG = /# claudeMd\b|Contents of [^\n]{0,300}CLAUDE(?:\.local)?\.md/;
const HOOK_SIG = /^(?:Stop hook feedback|[A-Za-z]+ hook (?:feedback|additional context|blocking error|stopped continuation))/i;
const LISTING_SIG = /^(?:The following (?:skills|deferred tools|agents|subagent types|MCP servers?)\b|Available agent types\b)/;

let C_ = null;
const C = () => C_ || (C_ = require('./calls')); // pigro: calls.js potrà richiedere questo file

// ---------------------------------------------------------------- lettura grezza
// il tipo e l'hash di una riga blob o forma, dai suoi primi byte, senza il parse della riga intera (che porta tutto il
// messaggio o tutti gli strumenti). Solo se l'hash viene prima del contenuto; altrimenti null (si fa il parse)
const HEAD_TYPE = /"type"\s*:\s*"(api-request-blob|api-request-shape)"/;
const HEAD_HASH = { 'api-request-blob': [/"hash"\s*:\s*"([^"\\]{1,200})"/, '"message"'], 'api-request-shape': [/"shapeHash"\s*:\s*"([^"\\]{1,200})"/, '"shape"'] };
function headOf(sl) {
  const h = sl.subarray(0, Math.min(HEAD, sl.length)).toString('latin1');
  const tm = HEAD_TYPE.exec(h);
  if (!tm) return null;
  const [re, body] = HEAD_HASH[tm[1]];
  const km = re.exec(h), cut = h.indexOf(body);
  if (!km || (cut >= 0 && (km.index > cut || tm.index > cut))) return null;
  return tm[1] === 'api-request-blob' ? { type: tm[1], hash: km[1] } : { type: tm[1], shapeHash: km[1] };
}

// scorre un file JSONL e fa il parse solo delle righe che contengono uno dei segni (le righe della conversazione, la
// grande maggioranza dei byte, non si toccano). fn(oggetto, offset, byte). from: da dove riprendere (un file che
// cresce si legge solo nella parte nuova); head: blob e forme si riconoscono dai primi byte, senza parse.
// limit: si ferma (a fine riga) dopo circa tanti byte; il resto alla prossima volta.
// Restituisce { size, end, read, stopped, truncated, skipped }: end è dove riprendere la prossima volta
function scanRaw(file, markers, fn, { maxFile = MAX_FILE, from = 0, head = false, limit = 0 } = {}) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }
  const mk = markers.map(m => Buffer.from(m));
  let skipped = 0;
  const line = (data, a, z, off) => {
    const sl = data.subarray(a, z);
    if (!mk.some(m => sl.indexOf(m) >= 0)) return true;
    if (head) { const ho = headOf(sl); if (ho) { fn(ho, off, z - a); return true; } }
    let o;
    try { o = JSON.parse(sl.toString('utf8')); } catch { skipped++; return false; }
    if (o && typeof o === 'object' && !Array.isArray(o)) fn(o, off, z - a);
    return true;
  };
  try {
    const size = fs.fstatSync(fd).size;
    let pos = Math.max(0, Math.min(from, size)), truncated = false, dropping = false;
    if (size - pos > maxFile) { pos = size - maxFile; truncated = true; dropping = true; } // la prima riga della coda è a metà
    const buf = Buffer.allocUnsafe(CHUNK);
    const startPos = pos;
    let carry = null, carryStart = pos, stopped = false;
    while (pos < size) {
      if (limit && pos - startPos >= limit && !dropping) { stopped = true; break; }
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (!n) break;
      const chunk = buf.subarray(0, n);
      const data = carry ? Buffer.concat([carry, chunk]) : chunk;
      const dataStart = carry ? carryStart : pos;
      pos += n;
      let s = 0, i;
      while ((i = data.indexOf(10, s)) >= 0) {
        if (dropping) dropping = false; else line(data, s, i, dataStart + s);
        s = i + 1;
      }
      const rest = data.length - s;
      if (rest > MAX_LINE) { carry = null; dropping = true; skipped++; } // una riga enorme: si salta fino al prossimo a capo
      else if (rest) { carry = Buffer.from(data.subarray(s)); carryStart = dataStart + s; }
      else carry = null;
    }
    if (stopped) return { size, end: carry ? carryStart : pos, read: pos - startPos, stopped, truncated, skipped };
    // l'ultima riga senza a capo, se è JSON completo; se no (il file sta crescendo) si riprende da lei
    let end = size;
    if (carry && !dropping && !line(carry, 0, carry.length, carryStart)) { end = carryStart; skipped--; }
    return { size, end, read: pos - startPos, stopped, truncated, skipped };
  } finally { try { fs.closeSync(fd); } catch {} }
}

// ---------------------------------------------------------------- indice di un file
const str = v => (typeof v === 'string' && v ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
const num = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
// la forma di un valore, senza il valore (per la conferma sulla struttura vera): "array<object{index,ttl}>"
function sig(v, d = 0) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array<' + (v.length && d < 2 ? sig(v[0], d + 1) : '') + '>';
  if (typeof v === 'object') return 'object{' + (d < 2 ? Object.keys(v).sort().slice(0, 12).join(',') : '…') + '}';
  return typeof v;
}

// raccoglie le righe api-request* (e, nel file proprio, le chiamate dell'assistente per collegarle alle richieste).
// Si può nutrire riga per riga da un'altra passata (calls.scan): feed(o, off, bytes); poi done()
// lines: anche gli hash dei messaggi del transcript (righe user; righe assistant unite per message.id), con le loro
// posizioni: { role, parts: [[offset, byte], …] }. Il testo serve solo per l'hash, non si tiene
function collector(file, { kind = 'own', budget = null, lines = false } = {}) {
  const ix = { file, kind, blobs: new Map(), msgs: new Map(), cats: new Map(), kinds: new Map(), reqs: new Map(), shapes: new Map(), order: [], fork: null, types: {}, byCall: new Map(), calls: [], truncated: false };
  let cur = null; // l'assistant in corso: { id, parts, blocks } (blocks null dopo done: si rileggono dalle parti)
  // le righe user di fila fra due assistant, unite in un messaggio solo (gli allegati restano fuori): confermato sulle
  // sessioni vere, spiega tutti gli hash che non sono un blob né una riga sola. Ogni prefisso di 2+ righe ha il suo hash,
  // da un solo sha256 che cresce con la corsa (lineare, non quadratico; il testo non si tiene), fino a MAX_RUN righe
  let urun = null; // { parts, h: lo sha256 di '{"content":[' + i blocchi finora, n: i blocchi }
  // kind: il tipo dell'allegato (skill_listing, environment…), per la parte fissa aperta (2.19.6)
  const putCat = (text, cat, kind = null) => { for (const [, f] of fpsOf(text)) if (!ix.cats.has(f) && room()) { ix.cats.set(f, cat); if (kind) ix.kinds.set(f, kind); take(); } };
  const putHash = (role, h, parts) => { if (!room()) return; if (!ix.msgs.has(h)) { ix.msgs.set(h, { role, parts: parts.slice(0, 2000) }); take(); } };
  const putMsg = (role, content, parts) => putHash(role, msgHash(role, content), parts);
  const endAsst = () => { if (cur && cur.blocks) putMsg('assistant', cur.blocks, cur.parts); cur = null; };
  const bud = budget || { entries: 0 };
  const room = () => bud.entries < MAX_INDEX;
  const take = () => { bud.entries++; };
  const note = (k, v) => { const t = ix.types[k] || (ix.types[k] = new Set()); if (t.size < 8) t.add(v); };
  let pending = null;
  const seen = new Set(), usage = new Map(), rid = new Map(), posLink = new Map();
  return {
    ix,
    feed(o, off, bytes) {
      const t = o.type;
      if (t === 'api-request-blob') {
        const h = str(o.hash);
        if (h) note('hash', 'len' + h.length);
        if (h && !ix.blobs.has(h) && room()) { ix.blobs.set(h, [off, bytes]); take(); }
        return;
      }
      if (t === 'api-request') {
        const id = str(o.id);
        note('id', sig(o.id)); note('base', sig(o.base)); note('keep', sig(o.keep)); note('tail', sig(o.tail));
        note('cacheControl', sig(o.cacheControl)); note('params', sig(o.params));
        if (!id || ix.reqs.size >= MAX_REQS || !room()) return;
        const tail = Array.isArray(o.tail) ? o.tail.slice(0, MAX_TAIL).map(str).filter(Boolean) : [];
        const keep = typeof o.keep === 'number' && o.keep >= 0 ? Math.floor(o.keep) : null;
        ix.reqs.set(id, { id, base: str(o.base), keep, tail, shapeHash: str(o.shapeHash), cc: o.cacheControl ?? null, off, pos: ix.order.length });
        ix.order.push(id); take();
        if (ix.kind === 'own') pending = id;
        return;
      }
      if (t === 'api-request-shape') {
        const h = str(o.shapeHash);
        if (h && !ix.shapes.has(h) && room()) { ix.shapes.set(h, [off, bytes]); take(); }
        return;
      }
      if (t === 'fork-context-ref') { ix.fork = { parentSessionId: str(o.parentSessionId) }; return; }
      // le impronte dei testi che il transcript sa classificare: gli allegati (con il loro tipo), le righe meta e il
      // riassunto. Servono a dare la categoria della 2.19 ai blocchi dei messaggi inviati (un allegato dentro un blob)
      if (lines && t === 'attachment' && Array.isArray(o.rendered)) {
        const at = o.attachment && typeof o.attachment === 'object' ? String(o.attachment.type || '') : '';
        const texts = o.rendered.map(x => (x && typeof x.content === 'string' ? x.content : textOfContent(x && x.content)));
        for (const tx of [...texts, texts.join('\n')]) putCat(tx, attachCat(at, tx), at.slice(0, 60) || null);
        return;
      }
      if (lines && t === 'user' && o.message && (o.isCompactSummary || o.isMeta)) {
        for (const b of blocksOf(o.message.content)) if (b && b.type === 'text') putCat(b.text, o.isCompactSummary ? 'summary' : C().isAgentMail(b.text) ? 'agent-mail' : C().PLATYPUS_SIG.test(b.text || '') ? 'platypus' : 'reminders');
      }
      if (lines && (t === 'user' || t === 'assistant') && o.message && typeof o.message === 'object') {
        if (t === 'user') {
          endAsst();
          const b = blocksOf(o.message.content);
          putMsg('user', b, [[off, bytes]]);
          if (!urun) urun = { parts: [], h: crypto.createHash('sha256').update('{"content":['), n: 0 };
          if (urun.parts.length < MAX_RUN) {
            // la stessa serializzazione di msgHash: {"content":[…blocchi a chiavi ordinate…],"role":"user"}
            for (const x of b) urun.h.update((urun.n++ ? ',' : '') + JSON.stringify(sortKeys(x)));
            urun.parts.push([off, bytes]);
            if (urun.parts.length >= 2) putHash('user', urun.h.copy().update('],"role":"user"}').digest('hex'), urun.parts);
          }
        }
        else {
          const id = str(o.message.id) || str(o.requestId) || '#' + off;
          urun = null;
          if (cur && cur.id !== id) endAsst();
          if (!cur) cur = { id, parts: [], blocks: [] };
          if (!cur.blocks) cur.blocks = reread(file, cur.parts); // un file che cresce: il messaggio continua
          cur.parts.push([off, bytes]);
          cur.blocks.push(...blocksOf(o.message.content));
        }
      }
      if (t !== 'assistant' || ix.kind !== 'own') return;
      const m = o.message && typeof o.message === 'object' ? o.message : null;
      if (!m || /synthetic/i.test(String(m.model || '')) || o.isApiErrorMessage) return;
      const id = str(m.id) || str(o.requestId);
      if (!id) return;
      if (!seen.has(id)) {
        seen.add(id); ix.calls.push(id);
        // la richiesta scritta per ultima prima della chiamata (un nuovo tentativo sostituisce il precedente)
        if (pending) { posLink.set(id, pending); pending = null; }
      }
      const rq = str(o.requestId);
      if (rq) rid.set(rq, id);
      const u = m.usage;
      if (u && typeof u === 'object') {
        const p = usage.get(id) || { in: 0, cw: 0, cr: 0 };
        usage.set(id, { in: Math.max(p.in, num(u.input_tokens)), cw: Math.max(p.cw, num(u.cache_creation_input_tokens)), cr: Math.max(p.cr, num(u.cache_read_input_tokens)) });
      }
    },
    done() {
      // l'ultimo assistant: il suo hash com'è ora; se il file cresce e il messaggio continua, si rifà
      if (cur && cur.blocks) { putMsg('assistant', cur.blocks, cur.parts); cur.blocks = null; }
      if (ix.kind !== 'own') return ix;
      // il collegamento per id vale più di quello per posizione
      const byId = new Map();
      for (const id of ix.order) { const c = rid.get(id) || (seen.has(id) ? id : null); if (c) byId.set(c, id); }
      const used = new Set(byId.values());
      for (const c of ix.calls) {
        let req = byId.get(c), how = 'id';
        if (!req) { req = posLink.get(c); how = 'order'; if (req && used.has(req)) req = null; }
        if (!req) continue;
        const u = usage.get(c);
        ix.byCall.set(c, { req, link: how, total: u ? u.in + u.cw + u.cr : null, u: u || null });
      }
      return ix;
    },
  };
}

// l'indice di un file letto da solo (il proprio: anche le righe dell'assistente; gli altri: solo api-request*)
function indexFile(file, { kind = 'own', budget = null, maxFile = MAX_FILE } = {}) {
  const col = collector(file, { kind, budget });
  const markers = markersOf(kind);
  const res = scanRaw(file, markers, col.feed, { maxFile, head: true });
  if (!res) return null;
  const ix = col.done();
  ix.size = res.size; ix.truncated = res.truncated;
  return ix;
}
const markersOf = (kind, lines = false) => (kind === 'own' ? ['"api-request', '"assistant"', '"fork-context-ref"'] : kind === 'own-lines' ? ['"user"', '"assistant"', '"attachment"'] : lines ? ['"api-request', '"user"', '"assistant"', '"attachment"'] : ['"api-request']);
// l'impronta di un testo, normalizzato (senza spazi ai bordi né <system-reminder> intorno): intero, e i primi e gli
// ultimi 64 caratteri (un allegato può arrivare dentro un blocco con altro testo intorno). Solo hash, mai il testo
const normText = t => String(t || '').trim().replace(/^<system-reminder(?:\s[^>\n]{0,200})?>\s*/, '').replace(/\s*<\/system-reminder>$/, '').trim();
const fpOf = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
function fpsOf(text) {
  const s = normText(text);
  if (s.length < 16) return [];
  const out = [['full', fpOf('F' + s)]];
  if (s.length > 64) out.push(['head', fpOf('H' + s.slice(0, 64))], ['tail', fpOf('T' + s.slice(-64))]);
  return out;
}
// la categoria della 2.19 di un allegato (calls.js, ATTACH_CAT)
function attachCat(type, text) {
  const c = C();
  let cat = c.ATTACH_CAT[type] || 'reminders';
  if ((cat === 'hook-context' || cat === 'reminders') && c.PLATYPUS_SIG.test(text || '')) cat = 'platypus';
  if (cat === 'your-prompt' && String(text || '').includes('<task-notification')) cat = 'reminders';
  if (cat === 'your-prompt' || cat === 'reminders') { const tc = c.tagCat(text); if (tc) cat = tc; }
  return cat;
}
const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);
const blocksOf = c => (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []);
// l'hash di un messaggio come lo scrive Claude Code (confermato sui blob veri)
function msgHash(role, content) { return crypto.createHash('sha256').update(JSON.stringify(sortKeys({ role, content }))).digest('hex'); }
// i blocchi di un messaggio, riletti dalle sue righe
function reread(file, parts) {
  const out = [];
  for (const [off, bytes] of parts) { const o = lineAt(file, off, bytes); if (o && o.message) out.push(...blocksOf(o.message.content)); }
  return out;
}

// gli indici degli altri file, fuori da Wire: per file, con dimensione, data e i primi byte. Un file che è solo
// cresciuto (i primi byte sono gli stessi) si legge dal punto in cui ci si era fermati; uno cambiato si rifà.
class SourceCache {
  constructor(max = SRC_CACHE) { this.max = max; this.map = new Map(); }
  // { ix, read, partial } (read: i byte letti ora; partial: il file è letto solo in parte, entro maxBytes, e la
  // prossima volta si continua da lì); null se non si apre
  // solo quello che c'è già, senza leggere (il riepilogo): l'indice com'è, anche se il file è cresciuto
  peek(file, kind) { const e = this.map.get(kind + '|' + file); return e ? e.col.ix : null; }
  index(file, kind, { maxBytes = Infinity } = {}) {
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    const key = kind + '|' + file;
    let e = this.map.get(key);
    if (e) { this.map.delete(key); this.map.set(key, e); }
    if (e && st.size === e.size && st.mtimeMs === e.mtime && !e.partial) return { ix: e.col.ix, read: 0, partial: false };
    if (e && (st.size < e.size || headBytes(file) !== e.head)) e = null; // riscritto, non solo cresciuto
    const from = e ? e.end : 0;
    const need = Math.min(st.size - from, MAX_FILE);
    if (need > 0 && !(maxBytes > 0)) return { ix: e ? e.col.ix : null, read: 0, partial: true };
    // gli altri file e il proprio (own-lines): anche gli hash delle righe dei messaggi
    const col = e ? e.col : collector(file, { kind, budget: { entries: 0 }, lines: true });
    const res = scanRaw(file, markersOf(kind, true), col.feed, { from, head: true, limit: need > maxBytes ? maxBytes : 0 });
    if (!res) return null;
    col.done();
    col.ix.size = res.size; col.ix.truncated = col.ix.truncated || res.truncated;
    this.map.set(key, { col, size: res.size, mtime: st.mtimeMs, end: res.end, partial: res.stopped, head: e ? e.head : headBytes(file) });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    return { ix: col.ix, read: res.read, partial: res.stopped };
  }
}
function headBytes(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); const b = Buffer.alloc(64); const n = fs.readSync(fd, b, 0, 64, 0); return b.subarray(0, n).toString('hex'); } catch { return ''; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

// ---------------------------------------------------------------- dove cercare gli hash che mancano
// i file candidati per un transcript, in ordine: il capo (per un sottoagente o un fork), gli altri sottoagenti della
// stessa sessione, le altre sessioni del progetto (le più recenti prima). [{ file, kind }]
function sourcesFor(file, { forkParent = null, maxOther = MAX_SOURCES } = {}) {
  const out = [], seen = new Set([path.resolve(file)]);
  const add = (f, kind) => { const r = path.resolve(f); if (seen.has(r)) return; seen.add(r); try { if (!fs.statSync(r).isFile()) return; } catch { return; } out.push({ file: r, kind }); };
  const m = /^(.*)[\\/]subagents[\\/](?:workflows[\\/][^\\/]+[\\/])?agent-[^\\/]+\.jsonl$/.exec(path.resolve(file));
  const sessionDir = m ? m[1] : path.resolve(file).replace(/\.jsonl$/, '');
  const projectDir = path.dirname(sessionDir);
  if (m) add(sessionDir + '.jsonl', 'parent');
  if (forkParent && /^[A-Za-z0-9._-]{1,120}$/.test(forkParent)) add(path.join(projectDir, forkParent + '.jsonl'), 'parent');
  const subsOf = (dir, kind) => {
    const list = [];
    const walk = (d, depth) => {
      let es = [];
      try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        if (e.isFile() && /^agent-[A-Za-z0-9._-]{1,100}\.jsonl$/.test(e.name)) list.push(path.join(d, e.name));
        else if (e.isDirectory() && depth < 2 && (e.name === 'workflows' || depth === 1)) walk(path.join(d, e.name), depth + 1);
      }
    };
    walk(path.join(dir, 'subagents'), 0);
    for (const f of list.slice(0, maxOther)) add(f, kind);
  };
  subsOf(sessionDir, m ? 'sibling' : 'child');
  let others = [];
  try {
    others = fs.readdirSync(projectDir, { withFileTypes: true })
      .filter(e => e.isFile() && /\.jsonl$/.test(e.name))
      .map(e => { const f = path.join(projectDir, e.name); let t = 0; try { t = fs.statSync(f).mtimeMs; } catch {} return { f, t }; })
      .sort((a, b) => b.t - a.t);
  } catch {}
  for (const o of others.slice(0, maxOther + 1)) add(o.f, 'session');
  return out.slice(0, maxOther);
}

// ---------------------------------------------------------------- categorie del testo inviato
// la categoria di un testo dell'utente come parte sul filo (gli allegati arrivano come testo, di solito in <system-reminder>)
function wireTextCat(t) {
  const s = String(t || '').trimStart();
  if (SUMMARY_PREFIX.test(s)) return 'summary';
  const tc = C().tagCat(s); // un altro agente, un avviso dell'ambiente, un riassunto (2.19.2, 2.19.3)
  if (tc) return tc;
  const inner = s.replace(C().REMINDER_OPEN, '');
  if (C().PLATYPUS_SIG.test(inner)) return 'platypus';
  if (MEMORY_SIG.test(inner.slice(0, 2000))) return 'memory';
  if (HOOK_SIG.test(inner)) return 'hook-context';
  if (LISTING_SIG.test(inner)) return 'fixed';
  if (C().REMINDER_AT.test(s) || s.startsWith('[Request interrupted') || s.startsWith('<task-notification')) return 'reminders';
  return 'your-prompt';
}
function textOfContent(c) {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return c == null ? '' : safeJson(c);
  let s = '';
  for (const b of c) if (b && b.type === 'text' && typeof b.text === 'string') s += (s ? '\n' : '') + b.text;
  return s;
}
function safeJson(v) { try { return JSON.stringify(v ?? '') || ''; } catch { return ''; } }

// il riassunto numerico di un messaggio: per blocco la categoria (provvisoria per i risultati: lo strumento si sa solo
// dentro la richiesta), i caratteri per tipo, le immagini, gli id per collegare chiamate e risultati. Niente testo.
// catOf(impronta) → categoria: per i testi che il transcript sa classificare (allegati, righe meta, riassunto)
// kindOf(impronta) → il tipo dell'allegato, se l'impronta è di un allegato
function summarise(message, catOf = null, kindOf = null) {
  if (!message || typeof message !== 'object') return null;
  const role = message.role === 'assistant' ? 'assistant' : 'user';
  const content = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : Array.isArray(message.content) ? message.content : [];
  const blocks = [];
  for (const bl of content) {
    if (!bl || typeof bl !== 'object') continue;
    if (role === 'assistant') {
      if (bl.type === 'thinking' || bl.type === 'redacted_thinking') blocks.push({ cat: 'history-thinking', chars: { en: String(bl.thinking || '').length }, think: 1 });
      else if (bl.type === 'text') blocks.push({ cat: 'history-text', chars: tk.charsOf(bl.text) });
      else if (bl.type === 'tool_use' || bl.type === 'server_tool_use') blocks.push({ cat: 'tool-calls', chars: { json: String(bl.name || '').length + safeJson(bl.input).length }, tool: C().toolKey(bl.name), id: str(bl.id) });
      continue;
    }
    if (bl.type === 'tool_result') {
      const imgs = Array.isArray(bl.content) ? bl.content.filter(x => x && (x.type === 'image' || x.type === 'document')).length : 0;
      blocks.push({ cat: 'tool-results', chars: tk.charsOf(textOfContent(bl.content)), img: imgs, tuid: str(bl.tool_use_id) });
    } else if (bl.type === 'text') {
      // più allegati in un testo solo (il primo messaggio di sistema della richiesta, 2.19.6): un pezzo per allegato
      const parts = catOf ? splitBundle(bl.text, catOf, kindOf) : null;
      if (parts) { blocks.push(...parts); continue; }
      let cat = null, by = null, kind = null;
      if (catOf) for (const [k, f] of fpsOf(bl.text)) { const c = catOf(f); if (c) { cat = c; by = k; kind = kindOf ? kindOf(f) : null; break; } }
      blocks.push({ cat: cat || wireTextCat(bl.text), chars: tk.charsOf(bl.text), ...(by ? { by } : {}), ...(kind ? { kind } : {}) });
    }
    else if (bl.type === 'image' || bl.type === 'document') blocks.push({ cat: 'your-prompt', chars: {}, img: 1 });
  }
  return { role, blocks };
}

// Claude Code 2.1.3xx manda gli allegati di sistema (ambiente, modello, elenchi di strumenti differiti, agenti, istruzioni
// MCP, skill, auto mode, data…) in un messaggio solo, uniti da una riga vuota e senza <system-reminder> (2.19.6, sulle
// sessioni vere). Il testo si taglia dove, dopo una riga vuota, comincia un allegato noto: l'impronta della testa
// (o, per l'ultimo pezzo corto, quella intera). Ogni pezzo prende la categoria e il tipo del suo allegato; quello che
// non si riconosce resta con il pezzo prima. null se non si trova almeno un taglio (vale la classificazione di prima)
const BUNDLE_MIN = 200;   // caratteri: sotto, un testo è un allegato solo
const BUNDLE_SCAN = 4000; // righe vuote provate al massimo per testo
function splitBundle(text, catOf, kindOf = null) {
  const t = String(text || '');
  if (t.length < BUNDLE_MIN || t.indexOf('\n\n') < 0) return null;
  // la categoria e il tipo di un allegato che comincia in p (e, per l'ultimo pezzo, finisce con il testo)
  const at = p => {
    const s = normText(t.slice(p, p + 200));
    if (s.length < 16) return null;
    const keys = [];
    if (t.length - p > 80 && s.length > 64) keys.push(fpOf('H' + s.slice(0, 64)));
    else keys.push(fpOf('F' + normText(t.slice(p))));
    for (const f of keys) { const c = catOf(f); if (c) return { cat: c, kind: kindOf ? kindOf(f) : null }; }
    return null;
  };
  const cuts = [];
  let tries = 0;
  for (let i = t.indexOf('\n\n'); i >= 0 && tries < BUNDLE_SCAN; i = t.indexOf('\n\n', i + 2), tries++) {
    let p = i + 2;
    while (p < t.length && t[p] === '\n') p++;
    if (p >= t.length) break;
    if (cuts.length && cuts[cuts.length - 1].p === p) continue;
    const m = at(p);
    if (m) cuts.push({ p, ...m });
  }
  if (!cuts.length) return null;
  const first = at(0);
  const pieces = [{ p: 0, ...(first || { cat: null, kind: null }) }, ...cuts];
  return pieces.map((x, j) => {
    const piece = t.slice(x.p, j + 1 < pieces.length ? pieces[j + 1].p : t.length);
    return { cat: x.cat || wireTextCat(piece), chars: tk.charsOf(piece), ...(x.cat ? { by: 'split' } : {}), ...(x.kind ? { kind: x.kind } : {}) };
  });
}

// i punti di cache di una richiesta, in forma normale [{ at: 'tools'|'system'|'messages', index, block, ttl }].
// Formati accettati (da confermare): un array di segni (numeri = indice del messaggio, o oggetti), un oggetto con
// breakpoints/markers, o { system, tools, messages }. Altrimenti known: false.
function breakpointsOf(cc, hashes = []) {
  if (cc == null) return { known: true, list: [] };
  const list = [];
  const one = (x, at = 'messages') => {
    if (typeof x === 'number' && Number.isInteger(x)) { list.push({ at, index: x, block: null, ttl: null }); return true; }
    if (x === true) { list.push({ at, index: null, block: null, ttl: null }); return true; }
    if (!x || typeof x !== 'object') return false;
    // la forma vera (2.19.1): { path: 'system.N' | 'tools.N' | 'messages.N.content.M', value: { type, ttl?, scope? } }
    if (x.path !== undefined) {
      // un array (['messages', 3, 'content', 0], la forma più probabile nelle sessioni vere) o una stringa con i punti
      // ('messages.3.content.0'); un ultimo 'cache_control' si accetta
      const p = Array.isArray(x.path) ? x.path.map(v => String(v)).join('.') : typeof x.path === 'string' ? x.path : '';
      const m = /^(system|tools|messages)\.(\d+)(?:\.content\.(\d+))?(?:\.cache_control)?$/.exec(p);
      if (!m) return false;
      const v = x.value && typeof x.value === 'object' ? x.value : {};
      list.push({ at: m[1], index: Number(m[2]), block: m[3] != null ? Number(m[3]) : null, ttl: typeof v.ttl === 'string' ? v.ttl : null });
      return true;
    }
    const where = typeof x.at === 'string' ? x.at : typeof x.where === 'string' ? x.where : typeof x.kind === 'string' ? x.kind : at;
    let index = [x.index, x.messageIndex, x.message, x.msg, x.i].find(v => Number.isInteger(v));
    if (index === undefined && typeof x.hash === 'string') { const i = hashes.lastIndexOf(x.hash); if (i >= 0) index = i; }
    const block = [x.block, x.blockIndex, x.contentIndex].find(v => Number.isInteger(v));
    const ttl = typeof x.ttl === 'string' ? x.ttl : x.cache_control && typeof x.cache_control.ttl === 'string' ? x.cache_control.ttl : null;
    if (index === undefined && !['system', 'tools'].includes(where)) return false;
    list.push({ at: ['system', 'tools', 'messages'].includes(where) ? where : 'messages', index: index ?? null, block: block ?? null, ttl });
    return true;
  };
  let ok = true;
  if (Array.isArray(cc)) ok = cc.every(x => one(x));
  else if (typeof cc === 'object') {
    const arr = Array.isArray(cc.breakpoints) ? cc.breakpoints : Array.isArray(cc.markers) ? cc.markers : null;
    if (arr) ok = arr.every(x => one(x));
    else {
      let any = false;
      for (const at of ['tools', 'system', 'messages']) {
        const v = cc[at];
        if (v == null || v === false) continue;
        any = true;
        if (Array.isArray(v)) ok = ok && v.every(x => one(x, at)); else ok = ok && one(v, at);
      }
      ok = ok && any;
    }
    if (ok && typeof cc.ttl === 'string') for (const b of list) if (!b.ttl) b.ttl = cc.ttl;
  } else ok = false;
  return ok ? { known: true, list: list.slice(0, 64) } : { known: false, list: [] };
}

// ---------------------------------------------------------------- gli strumenti per server (K6)
// tools: [{ name, chars, deferred? }] → per gruppo (i nativi insieme, poi un gruppo per server MCP), caratteri e token
// stimati. Gli strumenti differiti contano fra gli strumenti del gruppo (deferred) ma non nei caratteri né nei token (2.19.6)
function groupTools(tools, { cpt = FIXED_CPT } = {}) {
  const groups = new Map();
  let chars = 0;
  for (const t of tools || []) {
    const m = /^mcp__(.+?)__(.+)$/.exec(String(t.name || ''));
    const key = m ? 'mcp:' + m[1].slice(0, 60) : 'built-in';
    const g = groups.get(key) || { key, server: m ? m[1].slice(0, 60) : null, tools: 0, chars: 0, tokens: 0, deferred: 0, deferredChars: 0 };
    g.tools++;
    if (t.deferred) { g.deferred++; g.deferredChars += t.chars || 0; } else { g.chars += t.chars || 0; chars += t.chars || 0; }
    groups.set(key, g);
  }
  const list = [...groups.values()];
  for (const g of list) g.tokens = Math.round(g.chars / cpt);
  list.sort((a, b) => (a.server === null) - (b.server === null) || b.chars - a.chars);
  return { groups: list, chars, tokens: Math.round(chars / cpt) };
}

// ---------------------------------------------------------------- la parte fissa aperta (2.19.6)
const CACHE_TTL_MS = 60 * 60 * 1000; // la cache del prompt di sistema dura un'ora (cacheControl, ttl 1h)
// un titolo di sezione: una riga markdown con lettere, cifre e punteggiatura semplice (mai percorsi, indirizzi, codice)
const TITLE = /^(#{1,3}) ([\p{L}\p{N} &()'’.,:!?-]{1,80})$/u;
const MAX_SECTIONS = 80;
// le sezioni di un blocco del prompt di sistema: [{ title (null prima del primo titolo), level, chars }]; i titoli dentro
// un blocco di codice (```) non contano. I caratteri delle sezioni sommano a quelli del blocco
function sectionsOf(text) {
  const out = [];
  let cur = { title: null, level: 0, chars: 0 }, fence = false;
  const lines = String(text || '').split('\n');
  lines.forEach((line, i) => {
    const n = line.length + (i < lines.length - 1 ? 1 : 0);
    if (/^\s*```/.test(line)) fence = !fence;
    const m = !fence && out.length < MAX_SECTIONS ? TITLE.exec(line.replace(/\r$/, '')) : null;
    if (m) {
      if (cur.chars || cur.title) out.push(cur);
      cur = { title: m[2].trim(), level: m[1].length, chars: 0 };
    }
    cur.chars += n;
  });
  if (cur.chars || cur.title) out.push(cur);
  return out;
}
// gli strumenti di una forma per gruppo, uno per uno (dal più pesante): nativi, un gruppo per server MCP; i differiti
// in fondo con 0 token. tok(caratteri) → token
function toolGroups(tools, tok) {
  const groups = new Map();
  for (const t of tools || []) {
    const m = /^mcp__(.+?)__(.+)$/.exec(String(t.name || ''));
    const key = m ? 'mcp:' + m[1].slice(0, 60) : 'built-in';
    const g = groups.get(key) || { key, server: m ? m[1].slice(0, 60) : null, chars: 0, tokens: 0, deferred: 0, deferredChars: 0, tools: [] };
    const tokens = t.deferred ? 0 : tok(t.chars);
    g.tools.push({ name: m ? m[2].slice(0, 120) : t.name, chars: t.chars, tokens, ...(t.deferred ? { deferred: true } : {}), ...(t.server ? { server: true } : {}) });
    if (t.deferred) { g.deferred++; g.deferredChars += t.chars; } else { g.chars += t.chars; g.tokens += tokens; }
    groups.set(key, g);
  }
  const list = [...groups.values()];
  for (const g of list) g.tools.sort((a, b) => (a.deferred ? 1 : 0) - (b.deferred ? 1 : 0) || b.chars - a.chars);
  list.sort((a, b) => b.tokens - a.tokens || b.deferredChars - a.deferredChars);
  const sum = k => list.reduce((s, g) => s + g[k], 0);
  return { groups: list, chars: sum('chars'), tokens: sum('tokens'), deferred: sum('deferred'), deferredChars: sum('deferredChars') };
}
// che cosa cambia da una forma all'altra: strumenti aggiunti, tolti, cambiati (caratteri), blocchi del prompt di
// sistema cambiati e, se si conoscono le sezioni, le sezioni cambiate per titolo. pd, nd: le sezioni (shapeDetail) o null
const MAX_DIFF = 50;
function shapeDiff(ps, ns, pd, nd, tok) {
  const short = n => { const m = /^mcp__(.+?)__(.+)$/.exec(n); return m ? { name: m[2].slice(0, 120), server: m[1].slice(0, 60) } : { name: n, server: null }; };
  const one = t => ({ ...short(t.name), chars: t.chars, tokens: t.deferred ? 0 : tok(t.chars), ...(t.deferred ? { deferred: true } : {}) });
  const pm = new Map(ps.tools.map(t => [t.name, t])), nm = new Map(ns.tools.map(t => [t.name, t]));
  const added = ns.tools.filter(t => !pm.has(t.name)), removed = ps.tools.filter(t => !nm.has(t.name));
  const resized = ns.tools.filter(t => pm.has(t.name) && (pm.get(t.name).chars !== t.chars || !!pm.get(t.name).deferred !== !!t.deferred));
  const system = [];
  const nb = Math.max(ps.blocks.length, ns.blocks.length);
  for (let i = 0; i < nb; i++) {
    const a = ps.blocks[i] || 0, b = ns.blocks[i] || 0;
    const secs = [];
    if (pd && nd && pd[i] && nd[i]) {
      const key = s => (s.title || '') + '|' + s.level;
      const before = new Map(pd[i].map(s => [key(s), s])), after = new Map(nd[i].map(s => [key(s), s]));
      for (const [k, s] of after) { const o = before.get(k); if (!o || o.chars !== s.chars) secs.push({ title: s.title, level: s.level, delta: s.chars - (o ? o.chars : 0), ...(o ? {} : { added: true }) }); }
      for (const [k, s] of before) if (!after.has(k)) secs.push({ title: s.title, level: s.level, delta: -s.chars, removed: true });
    }
    if (a !== b || secs.length) system.push({ i, delta: b - a, tokens: tok(b - a), sections: secs.slice(0, MAX_DIFF) });
  }
  return {
    added: added.slice(0, MAX_DIFF).map(one), removed: removed.slice(0, MAX_DIFF).map(one),
    resized: resized.slice(0, MAX_DIFF).map(t => ({ ...short(t.name), delta: t.chars - pm.get(t.name).chars, ...(t.deferred ? { deferred: true } : {}) })),
    counts: { added: added.length, removed: removed.length, resized: resized.length },
    system,
    // quanto pesa il cambio nella parte fissa (i differiti non pesano)
    tokens: tok(ns.systemChars + ns.toolChars - ps.systemChars - ps.toolChars),
  };
}

// ---------------------------------------------------------------- Wire: un transcript con le sue richieste
class Wire {
  // own: l'indice del file (indexFile o collector().done()); sources: [{ file, kind }] o null (calcolati da sourcesFor)
  // sums, shapeSums: i riassunti di un'analisi precedente dello stesso file (per hash: non cambiano), da riusare
  // local: solo il file proprio, mai gli altri (per il riepilogo, chiesto ogni 2 s). srcCache: una SourceCache
  // condivisa (gli indici degli altri file tra un'analisi e l'altra); maxSourceBytes: per richiesta (begin())
  constructor(own, { sources = null, maxSourceBytes = MAX_SOURCE_BYTES, maxSummaries = MAX_SUMMARIES, sums = null, shapeSums = null, srcCache = null, local = false, neg = null } = {}) {
    this.own = own;
    this.file = own.file;
    this.local = !!local;
    this.maxSourceBytes = maxSourceBytes;
    this.maxSummaries = maxSummaries;
    this.cands = [{ file: own.file, kind: 'own', ix: own }];
    this.srcList = sources;
    this.bytes = 0; this.capped = false; this.indexed = 0;
    this.sums = sums || new Map();   // hash → riassunto numerico (LRU)
    this.shapeSums = shapeSums || new Map();
    this.srcCache = srcCache || new SourceCache();
    // neg: gli hash cercati in tutti i file senza trovarli, con la firma (dimensioni e date) dei file in cui si sono
    // cercati: finché nessuno cambia, non si cercano di nuovo (condiviso tra le analisi dello stesso file)
    this.neg = neg || new Map();
    this.reqNo = 0; this.sig = null;
    this.memo = new Map();   // id richiesta → { hashes, missing } (LRU)
  }
  get requests() { return this.own.reqs.size; }

  // i candidati si calcolano solo la prima volta che un hash manca
  // una nuova richiesta dalla vista: il budget di byte riparte, e i file saltati per il tetto si possono riprovare
  begin() {
    this.bytes = 0; this.capped = false; this.reqNo++; this.sig = null;
    for (const c of this.cands) if (c.kind !== 'own' && (c.ix === null || c.partial)) { c.ix = undefined; c.partial = false; }
    for (const [k, v] of this.memo) if (!v.hashes) this.memo.delete(k);
    return this;
  }
  cand(i) {
    if (i === 1 && this.cands.length === 1 && !this.srcDone) {
      this.srcDone = true;
      // primo: le righe del file proprio (i messaggi che non hanno un blob perché sono già nel transcript)
      this.cands.push({ file: this.file, kind: 'own-lines', ix: undefined });
    }
    if (this.local) {
      // il riepilogo: solo il file proprio. Le sue righe si indicizzano poco per volta (LOCAL_BYTES per richiesta, solo
      // la parte nuova di un file che cresce): intanto vale la parte già letta
      if (i !== 1) return null;
      const c = this.cands[1];
      if (c.ix === undefined || c.req !== this.reqNo) {
        const r = this.srcCache.index(this.file, 'own-lines', { maxBytes: LOCAL_BYTES });
        c.ix = r ? r.ix : null; c.req = this.reqNo;
        if (r) { this.bytes += r.read; if (r.partial) this.capped = true; }
      }
      return c;
    }
    if (i === 2 && this.cands.length === 2 && !this.srcMore) {
      this.srcMore = true;
      const list = this.srcList || sourcesFor(this.file, { forkParent: this.own.fork && this.own.fork.parentSessionId });
      for (const s of list.slice(0, MAX_SOURCES)) this.cands.push({ file: s.file, kind: s.kind || 'session', ix: undefined });
    }
    const c = this.cands[i];
    if (!c) return null;
    // a ogni richiesta un altro file si ricontrolla una volta (dalla SourceCache: niente se non è cambiato, solo la
    // parte aggiunta se è cresciuto)
    if (c.kind !== 'own' && c.ix !== undefined && c.req !== this.reqNo && this.reqNo) { c.ix = undefined; c.partial = false; }
    if (c.kind !== 'own') c.req = this.reqNo;
    if (c.ix === undefined) {
      // un file grande si legge a pezzi, uno per richiesta (entro il tetto): intanto vale la parte già letta
      const r = this.srcCache.index(c.file, c.kind, { maxBytes: Math.max(0, this.maxSourceBytes - this.bytes) });
      if (!r) { c.ix = null; return c; }
      this.bytes += r.read;
      if (r.read) this.indexed++;
      if (r.partial) { c.partial = true; this.capped = true; }
      c.ix = r.ix;
    }
    return c;
  }
  // dove sta un messaggio: un blob, o le righe di un transcript (own-lines, o gli altri file)
  // (un file alla volta, i blob e le righe insieme: ci si ferma al primo file che ha il messaggio)
  where(h) { return this.find(['blobs', 'msgs'], h); }
  find(map, key) {
    const maps = Array.isArray(map) ? map : [map];
    const look = (ix, i, kind, file) => { if (!ix) return null; for (const m of maps) if (ix[m] && ix[m].has(key)) return { i, kind, file, map: m, v: ix[m].get(key) }; return null; };
    const mine = look(this.own, 0, 'own', this.file);
    if (mine) return mine;
    if (this.local) { const c = this.cand(1); return c ? look(c.ix, 1, c.kind, c.file) : null; }
    const nk = maps.join('+') + ':' + key;
    if (this.neg.has(nk) && this.neg.get(nk) === this.signature()) return null;
    for (let i = 1; ; i++) {
      const c = this.cand(i);
      if (!c) break;
      const hit = look(c.ix, i, c.kind, c.file);
      if (hit) return hit;
    }
    this.searched = (this.searched || 0) + 1; // ricerche in tutti i file finite senza trovare (per le prove)
    // cercato dappertutto senza tetti: non c'è, finché i file non cambiano
    if (!this.capped) { if (this.neg.size > MAX_NEG) this.neg.clear(); this.neg.set(nk, this.signature()); }
    return null;
  }
  // la firma dei file candidati (dimensione e data), una volta per richiesta
  signature() {
    if (this.sig != null) return this.sig;
    this.cand(1);
    this.cand(2);
    this.sig = this.cands.slice(1).map(c => { try { const st = fs.statSync(c.file); return st.size + ':' + st.mtimeMs; } catch { return '-'; } }).join('|');
    return this.sig;
  }
  request(id) { const r = this.own.reqs.get(id); if (r) return { i: 0, kind: 'own', v: r }; return this.find('reqs', id); }

  // gli hash dei messaggi di una richiesta: base (fino a keep) + tail. { hashes, missingBase } (hashes null se una base manca)
  resolve(id) {
    const hit = this.memo.get(id);
    if (hit) { this.memo.delete(id); this.memo.set(id, hit); return hit; }
    const frames = [];
    const seen = new Set();
    let cur = id, start = null;
    while (cur != null) {
      if (seen.has(cur) || frames.length > MAX_REQS) return this.remember(id, { hashes: null, missingBase: cur, cycle: true, depth: frames.length });
      seen.add(cur);
      if (cur !== id && this.memo.has(cur)) { start = this.memo.get(cur); if (!start.hashes) return this.remember(id, { hashes: null, missingBase: start.missingBase }); break; }
      const r = this.request(cur);
      if (!r) return this.remember(id, { hashes: null, missingBase: cur });
      frames.push(r.v);
      cur = r.v.base;
    }
    let list = start ? start.hashes : null;
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      if (list === null) list = f.tail.slice(); // la radice: nessuna base
      else list = list.slice(0, f.keep == null ? list.length : Math.min(f.keep, list.length)).concat(f.tail);
      if (i > 0) this.remember(f.id, { hashes: list, missingBase: null });
    }
    return this.remember(id, { hashes: list || [], missingBase: null });
  }
  remember(id, v) { this.memo.set(id, v); while (this.memo.size > MEMO) this.memo.delete(this.memo.keys().next().value); return v; }

  // il riassunto di un messaggio, dal suo blob (riletto dal file, solo i numeri restano)
  summary(h) {
    const hit = this.sums.get(h);
    if (hit) { this.sums.delete(h); this.sums.set(h, hit); return hit; }
    const f = this.where(h);
    if (!f) return null;
    if (f.map === 'msgs') return this.keepSum(h, { type: 'api-request-blob', message: { role: f.v.role, content: reread(f.file, f.v.parts) } });
    return this.keepSum(h, lineAt(f.file, f.v[0], f.v[1]));
  }
  // la categoria di un'impronta, negli indici già letti (il proprio, le sue righe, gli altri file aperti)
  catOf(f) { for (const c of this.cands) if (c.ix && c.ix.cats && c.ix.cats.has(f)) return c.ix.cats.get(f); return null; }
  kindOf(f) { for (const c of this.cands) if (c.ix && c.ix.kinds && c.ix.kinds.has(f)) return c.ix.kinds.get(f); return null; }
  keepSum(h, o) {
    if (!this.local) this.cand(1); // le impronte del file proprio prima di classificare
    const s = o && o.type === 'api-request-blob' ? summarise(o.message, f => this.catOf(f), f => this.kindOf(f)) : null;
    if (!s) return null;
    this.sums.set(h, s);
    while (this.sums.size > this.maxSummaries) this.sums.delete(this.sums.keys().next().value);
    return s;
  }
  // i riassunti che mancano, letti a gruppi: un file aperto una volta sola (aprire un file per riga costa)
  prefetch(hashes) {
    const byFile = new Map();
    let room = Math.max(0, this.maxSummaries - this.sums.size);
    for (const h of hashes) {
      if (!room) break;
      if (this.sums.has(h)) continue;
      const f = this.where(h);
      if (!f) continue;
      if (f.map === 'msgs') { this.summary(h); room--; continue; }
      const l = byFile.get(f.file) || [];
      if (!l.length) byFile.set(f.file, l);
      l.push([h, f.v[0], f.v[1]]); room--;
    }
    for (const [file, list] of byFile) {
      let fd;
      try {
        fd = fs.openSync(file, 'r');
        list.sort((a, b) => a[1] - b[1]);
        for (const [h, off, bytes] of list) {
          if (!(bytes > 0) || bytes > MAX_LINE) continue;
          const b = Buffer.alloc(bytes);
          const n = fs.readSync(fd, b, 0, bytes, off);
          let o = null;
          try { o = JSON.parse(b.subarray(0, n).toString('utf8')); } catch {}
          this.keepSum(h, o);
        }
      } catch {} finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
    }
  }
  // la forma (prompt di sistema e strumenti): caratteri per tipo e per blocco e, per strumento, nome, caratteri, se è
  // differito (defer_loading: non pesa nel prefisso finché non si carica, 2.19.6) e se è uno strumento del server (type).
  // toolChars: solo gli strumenti che partono davvero (non differiti); deferredChars a parte
  shape(h) {
    if (!h) return null;
    if (this.shapeSums.has(h)) return this.shapeSums.get(h);
    const f = this.find('shapes', h);
    let out = null;
    const o = f ? lineAt(f.file, f.v[0], f.v[1]) : null;
    if (o && o.shape && typeof o.shape === 'object') {
      const system = {}, blocks = [];
      for (const x of Array.isArray(o.shape.system) ? o.shape.system : []) {
        const n = x && typeof x.text === 'string' ? x.text.length : 0;
        blocks.push(n);
        if (n) tk.addChars(system, { [tk.kindOf(x.text)]: n });
      }
      const tools = (Array.isArray(o.shape.tools) ? o.shape.tools : []).filter(t => t && typeof t === 'object').slice(0, 2000)
        .map(t => ({
          name: String(t.name || '?').slice(0, 120), chars: safeJson({ name: t.name, description: t.description, input_schema: t.input_schema }).length,
          ...(t.defer_loading === true ? { deferred: 1 } : {}), ...(typeof t.type === 'string' && t.type && t.type !== 'custom' ? { server: 1 } : {}),
        }));
      const sum = l => l.reduce((s, t) => s + t.chars, 0);
      out = {
        hash: h, system, systemChars: blocks.reduce((s, v) => s + v, 0), blocks: blocks.slice(0, 64), tools,
        toolChars: sum(tools.filter(t => !t.deferred)), deferredChars: sum(tools.filter(t => t.deferred)), deferred: tools.filter(t => t.deferred).length,
      };
      // dove sta la riga (2.19.7): le sezioni si rileggono da qui anche quando la forma non si ritrova più negli indici
      // (un altro file uscito dalla cache, o letto a pezzi). Non enumerabile: fuori da ogni JSON, solo una posizione
      Object.defineProperty(out, 'at', { value: { file: f.file, off: f.v[0], bytes: f.v[1] }, enumerable: false });
    }
    // si tiene solo una forma trovata: una che manca può arrivare con il file che cresce
    if (out) { if (this.shapeSums.size > 64) this.shapeSums.clear(); this.shapeSums.set(h, out); }
    return out;
  }

  // ---------------------------------------------------------------- per chiamata
  // senza leggere i messaggi: la chiamata ha la sua richiesta e ogni hash si trova?
  status(callId) {
    const link = this.own.byCall.get(callId);
    if (!link) return { exact: false, reason: 'no-request' };
    const req = this.own.reqs.get(link.req);
    const res = this.resolve(link.req);
    const why = r => (this.capped ? 'too-big' : this.local ? 'elsewhere' : r);
    if (!res.hashes) return { exact: false, reason: why('missing-base'), link: link.link };
    let missing = 0;
    for (const h of res.hashes) if (!this.where(h)) missing++;
    const shapeOk = !req.shapeHash || !!this.find('shapes', req.shapeHash);
    const exact = !missing && shapeOk && !!req.shapeHash;
    return { exact, reason: exact ? null : why(missing ? 'missing-messages' : 'missing-shape'), missing, messages: res.hashes.length, link: link.link };
  }

  // la divisione per categoria di quello che la chiamata ha inviato davvero: null se manca qualcosa (vale la 2.19).
  // I caratteri sono esatti; i token sono stimati dai caratteri (cpt della sessione per la conversazione, FIXED_CPT per
  // la parte fissa); rest = il totale misurato meno la somma (il pensiero dei turni prima, i cui token il testo non dice)
  split(callId, { cpt = tk.DEFAULT_CPT, blocks = false, fixedCpt = FIXED_CPT } = {}) {
    const link = this.own.byCall.get(callId);
    if (!link) return null;
    const req = this.own.reqs.get(link.req);
    const res = this.resolve(link.req);
    if (!res.hashes) return null;
    const sh = this.shape(req.shapeHash);
    if (!sh) return null;
    const msgs = [];
    this.prefetch(res.hashes);
    for (const h of res.hashes) { const s = this.summary(h); if (!s) return null; msgs.push(s); }
    const cats = C().INPUT_CATS;
    const input = Object.fromEntries(cats.map(k => [k, 0]));
    const chars = Object.fromEntries(cats.map(k => [k, 0]));
    const tools = {};
    const fixedSys = sh.systemChars / fixedCpt, fixedTools = sh.toolChars / fixedCpt;
    input.fixed = fixedSys + fixedTools; chars.fixed = sh.systemChars + sh.toolChars;
    const toolOf = new Map();
    for (const m of msgs) for (const b of m.blocks) if (b.id) toolOf.set(b.id, b.tool);
    const list = blocks ? [] : null;
    const upTo = []; // token stimati alla fine di ogni messaggio (per i punti di cache)
    let pos = input.fixed, thinkingBlocks = 0;
    // i token di un blocco si tengono sul suo riassunto finché i rapporti non cambiano (le chiamate di fila
    // ripetono quasi tutti i messaggi: così il costo per chiamata è una somma)
    const key = cptKey(cpt);
    msgs.forEach((m, mi) => {
      m.blocks.forEach((b, bi) => {
        if (b.n === undefined) b.n = Object.values(b.chars).reduce((s, v) => s + v, 0);
        if (b.k !== key) { b.k = key; b.t = tk.estimate(b.chars, cpt) + (b.img || 0) * IMAGE_TOKENS + BLOCK_OVERHEAD; }
        const n = b.n, t = b.t;
        input[b.cat] += t; chars[b.cat] += n; pos += t;
        if (b.think) thinkingBlocks++;
        let tool = '';
        if (b.cat === 'tool-results') { tool = toolOf.get(b.tuid) || '?'; tools[tool] = (tools[tool] || 0) + t; }
        else if (b.cat === 'tool-calls') tool = b.tool || '';
        if (list) list.push({ msg: mi, bi, role: m.role, cat: b.cat, by: b.by || null, kind: b.kind || null, tool, id: b.id || b.tuid || null, chars: n, images: b.img || 0, tokens: t });
      });
      upTo.push(pos);
    });
    const sum = cats.reduce((s, k) => s + input[k], 0);
    const bp = breakpointsOf(req.cc, res.hashes);
    const cache = bp.known ? bp.list.map(b => ({ ...b, upTo: b.at === 'tools' ? fixedTools : b.at === 'system' ? input.fixed : b.index != null && upTo[b.index] != null ? upTo[b.index] : null })) : null;
    return {
      exact: true, tokensHow: 'estimated', link: link.link, messages: msgs.length,
      input, chars, tools, fixed: { system: fixedSys, tools: fixedTools, systemChars: sh.systemChars, toolChars: sh.toolChars, deferredChars: sh.deferredChars || 0 },
      total: link.total, rest: link.total != null ? link.total - sum : null, thinkingBlocks,
      cache, cacheKnown: bp.known, shapeHash: req.shapeHash,
      ...(list ? { blocks: list } : {}),
    };
  }

  // ---------------------------------------------------------------- la parte fissa aperta (2.19.6)
  // le sezioni dei blocchi del prompt di sistema (titoli markdown), rilette ora dalla riga della forma: non si tengono
  shapeDetail(h) {
    if (!h) return null;
    const sh = this.shape(h), at = sh && sh.at;
    let o = at ? lineAt(at.file, at.off, at.bytes) : null;
    if (!o || !o.shape || o.shapeHash !== h) { const f = this.find('shapes', h); o = f ? lineAt(f.file, f.v[0], f.v[1]) : null; }
    if (!o || !o.shape || typeof o.shape !== 'object') return null;
    return (Array.isArray(o.shape.system) ? o.shape.system : []).slice(0, 64).map(x => sectionsOf(x && typeof x.text === 'string' ? x.text : ''));
  }

  // la parte fissa di una chiamata esatta, pezzo per pezzo: i blocchi del prompt di sistema e le loro sezioni, gli
  // strumenti per gruppo (i differiti a parte, a 0), gli elenchi spediti nei messaggi (per tipo) e che cosa è cambiato
  // rispetto alla chiamata prima, con l'effetto sulla cache. ex: la divisione della chiamata (split con blocks);
  // prevId: la chiamata prima; scale: il fattore della chiamata (exactInput); u: { cr, cw, in } della chiamata;
  // gapMs: il tempo dalla chiamata prima. I token sono caratteri / FIXED_CPT × scale (la conversazione: quelli di split)
  fixedDetail(callId, ex, { prevId = null, scale = 1, fixedCpt = FIXED_CPT, u = null, gapMs = null } = {}) {
    const link = this.own.byCall.get(callId);
    if (!link || !ex) return null;
    const req = this.own.reqs.get(link.req);
    const sh = req && this.shape(req.shapeHash);
    if (!sh) return null;
    const tok = c => c / fixedCpt * scale;
    const det = this.shapeDetail(req.shapeHash);
    const system = sh.blocks.map((n, i) => ({
      i, chars: n, tokens: tok(n),
      sections: det && det[i] ? det[i].map(s => ({ title: s.title, level: s.level, chars: s.chars, tokens: tok(s.chars) })) : null,
    }));
    const tools = toolGroups(sh.tools, tok);
    const lists = new Map();
    for (const b of ex.blocks || []) {
      if (b.cat !== 'fixed') continue;
      const k = b.kind || 'listing';
      const l = lists.get(k) || { kind: k, pieces: 0, chars: 0, tokens: 0 };
      l.pieces++; l.chars += b.chars; l.tokens += b.tokens * scale;
      lists.set(k, l);
    }
    const listings = [...lists.values()].sort((a, b) => b.tokens - a.tokens);
    const sysT = system.reduce((s, b) => s + b.tokens, 0), toolT = tools.tokens, listT = listings.reduce((s, l) => s + l.tokens, 0);
    // il cambio rispetto alla chiamata prima: solo se la forma è un'altra
    let change = null;
    const pl = prevId ? this.own.byCall.get(prevId) : null;
    const preq = pl ? this.own.reqs.get(pl.req) : null;
    if (preq && preq.shapeHash && preq.shapeHash !== req.shapeHash) {
      const ps = this.shape(preq.shapeHash);
      if (ps) {
        const pd = this.shapeDetail(preq.shapeHash);
        change = shapeDiff(ps, sh, pd, det, tok);
        // il prefisso in cache è strumenti → sistema → messaggi: se la cache letta copre ancora la parte fissa di prima,
        // il cambio è stato aggiunto senza toccarla (gli strumenti differiti); se no la cache è stata riscritta, o è
        // scaduta (più di un'ora dalla chiamata prima)
        const prev = (ps.systemChars + ps.toolChars) / fixedCpt * scale;
        const cr = u ? Number(u.cr) || 0 : null;
        change.cache = {
          effect: cr == null ? null : gapMs != null && gapMs > CACHE_TTL_MS ? 'expired' : cr >= prev * 0.9 ? 'appended' : 'rewritten',
          read: cr, write: u ? Number(u.cw) || 0 : null, prefix: prev,
        };
      }
    }
    return {
      how: 'estimated', sectionsKnown: !!det, shapeHash: req.shapeHash, sameShape: !!(preq && preq.shapeHash === req.shapeHash),
      tokens: sysT + toolT + listT, system: { chars: sh.systemChars, tokens: sysT, blocks: system },
      tools, listings, change,
    };
  }

  // tutte le chiamate (per il riepilogo e per K7): Map callId → divisione | null. I blob si leggono prima, in una
  // passata per file, poi ogni chiamata è una somma
  splitAll(opts = {}, ids = null) {
    const list = ids || this.own.calls;
    const all = new Set();
    for (const c of list) {
      const link = this.own.byCall.get(c);
      const res = link ? this.resolve(link.req) : null;
      if (res && res.hashes) for (const h of res.hashes) all.add(h);
    }
    this.prefetch(all);
    const out = new Map();
    for (const c of list) out.set(c, this.split(c, opts));
    return out;
  }

  // ---------------------------------------------------------------- il costo dei server MCP (K6)
  // per gruppo di strumenti: i token in ogni chiamata (l'ultima forma) e sulla sessione, con quanto letto dalla cache.
  // Gli strumenti vengono primi nel prompt: la loro parte letta dalla cache è la sovrapposizione con cache_read.
  mcp({ cpt = FIXED_CPT } = {}) {
    let calls = 0, last = null;
    const acc = new Map();
    for (const c of this.own.calls) {
      const link = this.own.byCall.get(c);
      if (!link) continue;
      const req = this.own.reqs.get(link.req);
      const sh = this.shape(req && req.shapeHash);
      if (!sh) continue;
      calls++; last = sh;
      const u = link.u || { in: 0, cw: 0, cr: 0 };
      let pos = 0;
      for (const t of sh.tools) {
        if (t.deferred) continue; // un differito non è nel prefisso (2.19.6)
        const m = /^mcp__(.+?)__/.exec(t.name);
        const key = m ? 'mcp:' + m[1].slice(0, 60) : 'built-in';
        const len = t.chars / cpt, a = pos, z = pos + len;
        pos = z;
        const g = acc.get(key) || { key, server: m ? m[1].slice(0, 60) : null, tokens: 0, read: 0, write: 0, fresh: 0, calls: 0, lastCall: -1 };
        const read = overlap(a, z, 0, u.cr), write = overlap(a, z, u.cr, u.cr + u.cw);
        g.tokens += len; g.read += read; g.write += write; g.fresh += Math.max(0, len - read - write);
        if (g.lastCall !== calls) { g.calls++; g.lastCall = calls; }
        acc.set(key, g);
      }
    }
    if (!last) return null;
    const per = groupTools(last.tools, { cpt });
    const r = x => Math.round(x);
    const groups = per.groups.map(g => {
      const s = acc.get(g.key) || { tokens: 0, read: 0, write: 0, fresh: 0, calls: 0 };
      return { key: g.key, server: g.server, tools: g.tools, deferred: g.deferred, chars: g.chars, perCall: g.tokens, session: { tokens: r(s.tokens), read: r(s.read), write: r(s.write), fresh: r(s.fresh), calls: s.calls } };
    });
    return { calls, callsTotal: this.own.calls.length, shapes: new Set([...this.own.byCall.values()].map(l => (this.own.reqs.get(l.req) || {}).shapeHash).filter(Boolean)).size, tokensHow: 'estimated', cpt, groups, system: { chars: last.systemChars, tokens: r(last.systemChars / cpt) } };
  }

  // ---------------------------------------------------------------- dove stanno gli hash (solo numeri)
  locate() {
    const byKind = () => ({ own: 0, 'own-lines': 0, parent: 0, sibling: 0, child: 0, session: 0 });
    const tail = { hashes: 0, missing: 0, byKind: byKind() }, base = { refs: 0, missing: 0, byKind: byKind() }, shape = { refs: 0, missing: 0, byKind: byKind() };
    const seen = new Set(), seenShape = new Set();
    for (const r of this.own.reqs.values()) {
      for (const h of r.tail) {
        if (seen.has(h)) continue;
        seen.add(h); tail.hashes++;
        const f = this.where(h);
        if (f) tail.byKind[f.kind] = (tail.byKind[f.kind] || 0) + 1; else tail.missing++;
      }
      if (r.base) { base.refs++; const f = this.request(r.base); if (f) base.byKind[f.kind] = (base.byKind[f.kind] || 0) + 1; else base.missing++; }
      if (r.shapeHash && !seenShape.has(r.shapeHash)) { seenShape.add(r.shapeHash); shape.refs++; const f = this.find('shapes', r.shapeHash); if (f) shape.byKind[f.kind] = (shape.byKind[f.kind] || 0) + 1; else shape.missing++; }
    }
    let exact = 0;
    for (const c of this.own.calls) if (this.status(c).exact) exact++;
    const links = { id: 0, order: 0 };
    for (const l of this.own.byCall.values()) links[l.link]++;
    const types = Object.fromEntries(Object.entries(this.own.types).map(([k, v]) => [k, [...v]]));
    return {
      requests: this.own.reqs.size, calls: this.own.calls.length, linked: this.own.byCall.size, links, exact,
      tail, base, shape, sources: { candidates: this.cands.length - 1, indexed: this.indexed, bytes: this.bytes, capped: this.capped }, types,
    };
  }
}
const cptKeys = new WeakMap();
function cptKey(cpt) { let k = cptKeys.get(cpt); if (!k) { k = tk.KINDS.map(x => cpt[x]).join('|'); cptKeys.set(cpt, k); } return k; }
function overlap(a, z, lo, hi) { return Math.max(0, Math.min(z, hi) - Math.max(a, lo)); }

// apre un transcript: null se non ha nessuna api-request (Claude Code più vecchio: vale la 2.19)
function open(file, opts = {}) {
  const own = opts.index || indexFile(file, { kind: 'own' });
  if (!own || !own.reqs.size) return null;
  return new Wire(own, opts);
}

const LIMITS = Object.freeze({ MAX_RUN, LOCAL_BYTES, MAX_SOURCES, MAX_SOURCE_BYTES, MAX_INDEX, MAX_SUMMARIES, SRC_CACHE, IMAGE_TOKENS });
module.exports = { open, Wire, SourceCache, LIMITS, msgHash, headOf, collector, indexFile, scanRaw, sourcesFor, summarise, wireTextCat, breakpointsOf, groupTools, FIXED_CPT, SUMMARY_PREFIX, splitBundle, sectionsOf, toolGroups, shapeDiff, fpsOf };

// da sola, per la conferma sulla struttura vera (solo con il permesso di Max): stampa per ogni file dato solo tipi,
// forme, lunghezze e conteggi, mai un valore, un percorso o un testo.
//   node src/core/parcel/wire.js <transcript.jsonl> [altri…]
if (require.main === module) {
  process.argv.slice(2).forEach((f, i) => {
    const w = open(f);
    console.log(JSON.stringify({ file: i + 1, wire: w ? w.locate() : null }));
  });
}
