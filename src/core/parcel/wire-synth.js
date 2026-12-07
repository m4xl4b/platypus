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

// le righe della catena → i messaggi dell'API (righe di fila dello stesso ruolo si uniscono, come fa l'API).
// systemBundle (2.19.6, come nelle sessioni vere): gli allegati con ruolo system di fila partono in un messaggio solo con
// ruolo system, i testi senza <system-reminder> uniti da una riga vuota. Senza, restano fuori (l'ipotesi della 2.19.1)
const unwrap = t => String(t || '').trim().replace(/^<system-reminder>\s*/, '').replace(/\s*<\/system-reminder>$/, '').trim();
function toMessages(objs, { systemBundle = false } = {}) {
  const msgs = [];
  const user = content => { const last = msgs[msgs.length - 1]; if (last && last.role === 'user') last.content.push(...content); else msgs.push({ role: 'user', content: [...content] }); };
  const sys = text => { const last = msgs[msgs.length - 1]; if (last && last.role === 'system') last.content[0].text += '\n\n' + text; else msgs.push({ role: 'system', content: [{ type: 'text', text }] }); };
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
    } else if (o.type === 'attachment' && Array.isArray(o.rendered) && o.renderedRole === 'user') {
      // un allegato con ruolo user (la memoria, un file) parte dentro il messaggio user, con il suo testo (sessioni vere:
      // dentro i blob); quelli con ruolo system non sono nei messaggi della richiesta
      user(o.rendered.map(x => ({ type: 'text', text: x && typeof x.content === 'string' ? x.content : '' })));
    } else if (systemBundle && o.type === 'attachment' && Array.isArray(o.rendered) && o.renderedRole === 'system') {
      sys(unwrap(o.rendered.map(x => (x && typeof x.content === 'string' ? x.content : '')).join('\n')));
    }
  }
  return msgs.map(m => ({ role: m.role, content: m.content }));
}

// una forma con il prompt di sistema e gli strumenti (nativi e di due server MCP), lunga circa fixed × 3 caratteri.
// 2.19.6: deferred, nomi di strumenti differiti in coda (defer_loading, fuori dai caratteri della parte fissa); serverTool,
// uno strumento del server ({ name, type }); titled, il prompt di sistema in tre blocchi con titoli markdown (come i veri);
// drop, nomi di strumenti da togliere (per un cambio di forma)
function makeShape(fixed, { servers = { github: 6, linear: 3 }, builtins = ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'Agent'], deferred = [], serverTool = null, titled = false, drop = [] } = {}) {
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
  }).filter(t => !drop.includes(t.name));
  for (const name of deferred) tools.push({ name, description: fake('en', 400), input_schema: { type: 'object', properties: { q: { type: 'string' } } }, defer_loading: true });
  if (serverTool) tools.push({ type: serverTool.type, name: serverTool.name });
  // con i titoli: 94 caratteri, poi "# Harness", poi tre sezioni (le lunghezze sommano a sysChars)
  const sec = (title, n) => { const head = title + '\n'; return head + fake('en', Math.max(10, n - head.length)); };
  const b1 = sec('# Harness', Math.round(sysChars * 0.08));
  const s1 = sec('# Session-specific guidance', Math.round(sysChars * 0.3)), s2 = sec('# Environment', Math.round(sysChars * 0.2));
  const s3 = sec('## Starting other sessions', Math.max(40, sysChars - 94 - b1.length - s1.length - s2.length - 2));
  const system = titled
    ? [{ type: 'text', text: fake('en', 94) }, { type: 'text', text: b1 }, { type: 'text', text: [s1, s2, s3].join('\n') }]
    : [{ type: 'text', text: fake('en', sysChars) }];
  const shape = { system, tools };
  return { shape, shapeHash: hashOf(shape) };
}

// aggiunge le righe sul filo alle righe di un transcript. opts:
//   shape        { shape, shapeHash } (di solito makeShape(fixed))
//   written      Set degli hash già scritti (condiviso tra i file dello stesso gruppo)
//   prev         { id, hashes }: la richiesta da cui parte la prima (una ripresa); null = da zero
//   prefix       messaggi che precedono la catena del file (il contesto del capo per un fork, la sessione ripresa)
//   skipIds      i message.id copiati (la riga copiata di un fork): non sono chiamate
//   drop         Set degli indici di chiamata i cui messaggi nuovi si perdono: il loro hash (da lì in poi) non si trova
//                né tra i blob né tra le righe (come gli hash che le sessioni vere non spiegano ancora)
//   idPrefix     prefisso degli id delle richieste
//   scratch      cartella (esistente) per il file di lavoro della scansione; senza, quella temporanea del sistema
// Restituisce { lines, requests: [{ id, callId, hashes, msgs }], dropped: Set }
function addWire(lines, opts = {}) {
  // shapeAt(k): la forma della chiamata k (un cambio di forma a metà); systemBundle: vedi toMessages (2.19.6)
  const { shape, written = new Set(), prefix = [], skipIds = null, drop = new Set(), idPrefix = 'areq_', shapeAt = null, systemBundle = false } = opts;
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
  // i messaggi che il transcript ha già come righe (user; assistant per message.id; user di fila uniti) non hanno un
  // blob (come in Claude Code 2.1.3xx): i loro hash, calcolati come li cerca wire.js, entrano in `written` (condiviso:
  // un fork li trova nel file del capo)
  {
    const col = require('./wire').collector('', { kind: 'lines', lines: true });
    let off = 0;
    for (const l of lines) { const b = Buffer.byteLength(JSON.stringify(l)); col.feed(l, off, b); off += b + 1; }
    col.done();
    for (const h of col.ix.msgs.keys()) written.add(h);
  }
  const before = new Map(); // indice della riga → righe da mettere prima
  const requests = [], dropped = new Set(), lost = new Map();
  let n = 0;
  S.calls.forEach((c, k) => {
    const objs = C.chainOf(S, c).map(li => byUuid.get(S.lines[li].u));
    const msgs = prefix.concat(toMessages(objs, { systemBundle }));
    const sh = (shapeAt && shapeAt(k)) || shape;
    // un messaggio perso (drop): da quella chiamata il suo hash non si trova da nessuna parte, finché resta nel contesto
    let hashes = msgs.map(m => msgHash(m.role, m.content)).map(h => lost.get(h) || h);
    let keep = 0;
    if (prev) while (keep < prev.hashes.length && keep < hashes.length && prev.hashes[keep] === hashes[keep]) keep++;
    if (drop.has(k)) {
      for (let i = keep; i < hashes.length; i++) { const h2 = msgHash('lost', [{ type: 'text', text: hashes[i] }]); lost.set(hashes[i], h2); dropped.add(h2); hashes[i] = h2; }
    }
    const base = prev && keep > 0 ? prev.id : null;
    const tail = hashes.slice(base ? keep : 0);
    const first = lines[at.get(S.lines[c.first].u)];
    const out = [];
    if (!written.has(sh.shapeHash)) { written.add(sh.shapeHash); out.push({ type: 'api-request-shape', shapeHash: sh.shapeHash, shape: sh.shape, timestamp: first.timestamp, sessionId: first.sessionId }); }
    tail.forEach((h, i) => {
      if (written.has(h) || dropped.has(h)) return;
      written.add(h);
      out.push({ type: 'api-request-blob', hash: h, message: msgs[(base ? keep : 0) + i], sessionId: first.sessionId });
    });
    // l'id: un uuid senza legame con la chiamata (come nelle sessioni vere: si collega per ordine)
    const id = uuidOf(idPrefix + (++n));
    const last = msgs.length - 1, lastBlock = last >= 0 ? Math.max(0, msgs[last].content.length - 1) : 0;
    const cacheControl = [
      // il percorso come array (le sessioni vere: una regex su String(path) non vi trova 'system.N'); wire.js legge anche
      // la stringa con i punti
      { path: ['system', 0], value: { type: 'ephemeral', ttl: '1h' } },
      { path: ['system', 1], value: { type: 'ephemeral', ttl: '1h', scope: 'global' } },
      { path: ['messages', last, 'content', lastBlock], value: { type: 'ephemeral' } },
    ];
    const req = { type: 'api-request', id };
    if (base) req.base = base; // senza base, la chiave manca (da zero)
    Object.assign(req, { keep: base ? keep : 0, tail, shapeHash: sh.shapeHash, params: { model: first.message.model, max_tokens: 32000 }, cacheControl, requestDigest: hashOf(hashes.join(',')), thread: 'main', querySource: 'synthetic', version: 1, echoWireToolInputs: false, timestamp: first.timestamp, sessionId: first.sessionId });
    out.push(req);
    const i = at.get(first.uuid);
    before.set(i, (before.get(i) || []).concat(out));
    requests.push({ id, callId: first.message.id, hashes, msgs, base, keep });
    prev = { id, hashes };
  });
  const result = [];
  lines.forEach((l, i) => { if (before.has(i)) result.push(...before.get(i)); result.push(l); });
  return { lines: result, requests, dropped };
}
const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);
const blocksOf = c => (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []);
// l'hash di un messaggio come Claude Code: sha256 del JSON a chiavi ordinate di { role, content }
function msgHash(role, content) { return crypto.createHash('sha256').update(JSON.stringify(sortKeys({ role, content }))).digest('hex'); }
// un uuid deterministico da un nome (le fixture si rigenerano uguali)
function uuidOf(name) { const h = crypto.createHash('sha256').update(name).digest('hex'); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32); }

module.exports = { addWire, makeShape, toMessages, renderAttachment, hashOf, msgHash, uuidOf, SUMMARY };
