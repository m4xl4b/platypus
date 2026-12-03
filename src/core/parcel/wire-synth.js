'use strict';
// Le righe della richiesta sul filo (2.19.1, K5) per i transcript sintetici: api-request-shape, api-request,
// api-request-blob, come le scrive Claude Code 2.1.3xx secondo l'ipotesi di wire.js (da confermare sulla struttura
// vera). Per ogni chiamata: i messaggi che ha ricevuto (la catena di calls.js, gli allegati come testo in
// <system-reminder>, il riassunto con il suo prefisso), i loro hash, e la richiesta come base + keep + tail. Un blob si
// scrive una volta sola per gruppo di file (`written` condiviso): così gli hash che mancano in un file stanno in un
// altro (il capo per un fork, un fratello, una sessione di prima), come nelle sessioni vere.
// Usato dalla demo (demo.js, attraverso Synth.wire), dalle fixture (scripts/fixtures/parcel/wire-make.js) e dalle prove.
// Testi finti: nessun dato vero.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const C = require('./calls');
const { fake } = require('./synth');

const SUMMARY = 'This session is being continued from a previous conversation that ran out of context. ';
const hashOf = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);

function renderAttachment(o) {
  const at = o.attachment || {};
  const text = o.rendered.map(r => (r && typeof r.content === 'string' ? r.content : '')).join('\n');
  if (/^hook_/.test(at.type)) return '<system-reminder>\n' + (at.hookName || 'UserPromptSubmit') + ' hook additional context:\n' + text + '\n</system-reminder>';
  if (['instructions', 'memory', 'nested_memory'].includes(at.type)) return '<system-reminder>\nContents of /work/demo/CLAUDE.md:\n' + text + '\n</system-reminder>';
  if (at.type === 'queued_command') return text;
  return '<system-reminder>\n' + text + '\n</system-reminder>';
}

// le righe della catena → i messaggi dell'API (righe di fila dello stesso ruolo si uniscono, come fa l'API)
function toMessages(objs) {
  const msgs = [];
  const user = content => { const last = msgs[msgs.length - 1]; if (last && last.role === 'user') last.content.push(...content); else msgs.push({ role: 'user', content: [...content] }); };
  for (const o of objs) {
    if (!o) continue;
    if (o.type === 'assistant') {
      const m = o.message, last = msgs[msgs.length - 1];
      if (last && last.role === 'assistant' && last._id === m.id) last.content.push(...m.content);
      else msgs.push({ role: 'assistant', _id: m.id, content: [...m.content] });
    } else if (o.type === 'user') {
      const c = o.message.content;
      if (o.isCompactSummary) user([{ type: 'text', text: SUMMARY + (typeof c === 'string' ? c : '') }]);
      else user(typeof c === 'string' ? [{ type: 'text', text: c }] : c);
    } else if (o.type === 'attachment' && Array.isArray(o.rendered)) user([{ type: 'text', text: renderAttachment(o) }]);
  }
  return msgs.map(m => ({ role: m.role, content: m.content }));
}

// una forma con il prompt di sistema e gli strumenti (nativi e di due server MCP), lunga circa fixed × 3 caratteri
function makeShape(fixed, { servers = { github: 6, linear: 3 }, builtins = ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'Agent'] } = {}) {
  const total = fixed * 3, sysChars = Math.round(total * 0.25);
  // servers: { nome: quanti strumenti } (tool_0, tool_1, …) oppure { nome: ['search', …] } (i nomi degli strumenti)
  const names = [...builtins, ...Object.entries(servers).flatMap(([s, n]) => (Array.isArray(n) ? n.map(t => 'mcp__' + s + '__' + t) : Array.from({ length: n }, (_, i) => 'mcp__' + s + '__tool_' + i)))];
  // i server MCP pesano di più (descrizioni lunghe), come capita davvero
  const weight = n => (n.startsWith('mcp__') ? 2 : 1);
  const wsum = names.reduce((s, n) => s + weight(n), 0);
  const toolChars = total - sysChars;
  const tools = names.map(name => {
    const schema = { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] };
    const target = Math.round(toolChars * weight(name) / wsum);
    const empty = JSON.stringify({ name, description: '', input_schema: schema }).length;
    return { name, description: fake('en', Math.max(10, target - empty)), input_schema: schema };
  });
  const shape = { system: [{ type: 'text', text: fake('en', sysChars) }], tools };
  return { shape, shapeHash: hashOf(shape) };
}

// aggiunge le righe sul filo alle righe di un transcript. opts:
//   shape        { shape, shapeHash } (di solito makeShape(fixed))
//   written      Set degli hash già scritti (condiviso tra i file dello stesso gruppo)
//   prev         { id, hashes }: la richiesta da cui parte la prima (una ripresa); null = da zero
//   prefix       messaggi che precedono la catena del file (il contesto del capo per un fork, la sessione ripresa)
//   skipIds      i message.id copiati (la riga copiata di un fork): non sono chiamate
//   link         'order' (id propri, la richiesta subito prima della chiamata) | 'requestId' (id = requestId)
//   cc           'object' | 'array' (la forma di cacheControl)
//   drop         Set degli indici di chiamata i cui blob nuovi non si scrivono da nessuna parte (hash che mancano)
//   idPrefix     prefisso degli id delle richieste
//   scratch      cartella (esistente) per il file di lavoro della scansione; senza, quella temporanea del sistema
// Restituisce { lines, requests: [{ id, callId, hashes, msgs }], dropped: Set }
function addWire(lines, opts = {}) {
  const { shape, written = new Set(), prefix = [], skipIds = null, link = 'order', cc = 'object', drop = new Set(), idPrefix = 'areq_' } = opts;
  let prev = opts.prev || null;
  const tmp = fs.mkdtempSync(path.join(opts.scratch || os.tmpdir(), 'platypus-wire-make-'));
  let S;
  try {
    const f = path.join(tmp, 't.jsonl');
    fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    S = C.scan(f, { skipIds });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const byUuid = new Map(lines.filter(l => l.uuid).map(l => [l.uuid, l]));
  const at = new Map(lines.map((l, i) => [l.uuid, i]));
  const before = new Map(); // indice della riga → righe da mettere prima
  const requests = [], dropped = new Set();
  let n = 0;
  S.calls.forEach((c, k) => {
    const objs = C.chainOf(S, c).map(li => byUuid.get(S.lines[li].u));
    const msgs = prefix.concat(toMessages(objs));
    const hashes = msgs.map(hashOf);
    let keep = 0;
    if (prev) while (keep < prev.hashes.length && keep < hashes.length && prev.hashes[keep] === hashes[keep]) keep++;
    const base = prev && keep > 0 ? prev.id : null;
    const tail = hashes.slice(base ? keep : 0);
    const first = lines[at.get(S.lines[c.first].u)];
    const out = [];
    if (!written.has(shape.shapeHash)) { written.add(shape.shapeHash); out.push({ type: 'api-request-shape', shapeHash: shape.shapeHash, shape: shape.shape, timestamp: first.timestamp, sessionId: first.sessionId }); }
    tail.forEach((h, i) => {
      if (written.has(h)) return;
      if (drop.has(k)) { dropped.add(h); return; }
      written.add(h);
      out.push({ type: 'api-request-blob', hash: h, message: msgs[(base ? keep : 0) + i], timestamp: first.timestamp, sessionId: first.sessionId });
    });
    const id = link === 'requestId' ? first.requestId : idPrefix + String(++n).padStart(4, '0');
    const last = hashes.length - 1;
    const cacheControl = cc === 'array' ? [last] : { ttl: '5m', breakpoints: [{ at: 'tools' }, { at: 'system' }, { at: 'messages', index: last }] };
    out.push({ type: 'api-request', id, base, keep: base ? keep : 0, tail, shapeHash: shape.shapeHash, params: { model: first.message.model, max_tokens: 32000, stream: true }, cacheControl, timestamp: first.timestamp, sessionId: first.sessionId });
    const i = at.get(first.uuid);
    before.set(i, (before.get(i) || []).concat(out));
    requests.push({ id, callId: first.message.id, hashes, msgs, base, keep });
    prev = { id, hashes };
  });
  const result = [];
  lines.forEach((l, i) => { if (before.has(i)) result.push(...before.get(i)); result.push(l); });
  return { lines: result, requests, dropped };
}

module.exports = { addWire, makeShape, toMessages, renderAttachment, hashOf, SUMMARY };
