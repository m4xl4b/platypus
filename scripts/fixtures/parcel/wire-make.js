'use strict';
// Le righe della richiesta sul filo (2.19.1, K5) per i transcript sintetici: api-request-shape, api-request,
// api-request-blob, come le scrive Claude Code 2.1.3xx secondo l'ipotesi di src/core/parcel/wire.js (da confermare
// sulla struttura vera). Per ogni chiamata: i messaggi che ha ricevuto (la catena di calls.js, gli allegati come testo
// in <system-reminder>, il riassunto con il suo prefisso), i loro hash, e la richiesta come base + keep + tail. Un blob
// si scrive una volta sola per gruppo di file (`written` condiviso): così gli hash che mancano in un file stanno in un
// altro (il capo per un fork, un fratello, una sessione di prima), come nelle sessioni vere.
// Usato da make.js (le fixture in wire/) e da scripts/unit-parcel-wire.js (i casi nella cartella temporanea).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const C = require('../../../src/core/parcel/calls');
const { Synth, fake } = require('../../../src/core/parcel/synth');

const SUMMARY = 'This session is being continued from a previous conversation that ran out of context. ';
const TRUTH = { en: 4, it: 3.3, code: 2.7, json: 2.3, b64: 1.5 };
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
  const names = [...builtins, ...Object.entries(servers).flatMap(([s, n]) => Array.from({ length: n }, (_, i) => 'mcp__' + s + '__tool_' + i))];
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
// Restituisce { lines, requests: [{ id, callId, hashes, msgs }], dropped: Set }
function addWire(lines, opts = {}) {
  const { shape, written = new Set(), prefix = [], skipIds = null, link = 'order', cc = 'object', drop = new Set(), idPrefix = 'areq_' } = opts;
  let prev = opts.prev || null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-wire-make-'));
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

const digest = hs => hashOf(hs.join(','));
const writeLines = (f, lines) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); };

// il progetto sintetico di K5, in dir (di solito scripts/fixtures/parcel/wire/proj):
//   wire-a.jsonl                 sessione con un MCP, una compattazione, tre sottoagenti
//   wire-a/subagents/agent-wk1   un fork: base nulla, i messaggi del capo nel tail, i loro blob nel file del capo
//   wire-a/subagents/agent-wn2   un sottoagente
//   wire-a/subagents/agent-wn3   lo stesso compito di wn2: il blob del primo messaggio sta nel file del fratello
//   wire-b.jsonl                 una ripresa di wire-a: la prima base è l'ultima richiesta di wire-a
//   wire-c.jsonl                 blob persi (chiamata 2): non esatte fino alla compattazione; id = requestId; cacheControl array
// Restituisce l'attesa (expect.json): per file le richieste con il digest dei loro hash, quante esatte, dove stanno.
function makeProject(dir, { t0 = Date.parse('2026-11-21T10:00:00Z') } = {}) {
  const written = new Set();
  const expect = { files: {} };
  const rec = (rel, w, extra = {}) => {
    const lost = w.dropped;
    expect.files[rel] = {
      requests: w.requests.length,
      exact: w.requests.filter(r => !r.hashes.some(h => lost.has(h))).length,
      digests: Object.fromEntries(w.requests.map(r => [r.callId, { n: r.hashes.length, d: digest(r.hashes) }])),
      ...extra,
    };
  };
  // A: la sessione
  const A = new Synth({ truth: TRUTH, fixed: 12000, t0, sid: 'wire-a' });
  A.prompt('Find the slow query in the orders module and fix it.');
  A.attach('hook_additional_context', ['Platypus: the tests took twice as long today.']);
  let ids = A.call([{ thinking: 200 }, { tool: 'Read', input: { file_path: '/work/demo/src/orders.js' } }]);
  A.results([{ id: ids[0], text: fake('code', 6000) }]);
  ids = A.call([{ tool: 'mcp__github__tool_0', input: { q: 'slow query orders' } }]);
  A.results([{ id: ids[0], text: fake('json', 3000) }]);
  const task = 'Review the orders module for slow queries and report back in five lines.';
  ids = A.call([{ thinking: 100 }, { tool: 'Agent', input: { description: 'Second look', prompt: fake('en', 400) } }, { tool: 'Agent', input: { description: 'Review A', prompt: task, subagent_type: 'reviewer' } }, { tool: 'Agent', input: { description: 'Review B', prompt: task, subagent_type: 'reviewer' } }]);
  const agentCall = A.truthCalls.length - 1;
  const fk = A.spawn(ids[0], { agentId: 'wk1', prompt: fake('en', 400), fork: true });
  const s2 = A.spawn(ids[1], { agentId: 'wn2', type: 'reviewer', prompt: task });
  const s3 = A.spawn(ids[2], { agentId: 'wn3', type: 'reviewer', prompt: task });
  for (const sub of [fk, s2, s3]) {
    const t = sub.call([{ tool: 'Read', input: { file_path: '/work/demo/src/orders.js' } }]);
    sub.results([{ id: t[0], text: fake('code', 5000) }]);
    sub.call([{ text: fake('en', 400) }]);
  }
  A.results([{ id: ids[0], text: fake('en', 300) }, { id: ids[1], text: fake('en', 300) }, { id: ids[2], text: fake('en', 300) }]);
  A.call([{ text: 'The index on orders.created_at was missing; added it.' }]);
  A.compact(fake('en', 2000), 0, { keep: 2 });
  A.prompt('Now update the docs for the new index.');
  ids = A.call([{ tool: 'Read', input: { file_path: '/work/demo/README.md' } }]);
  A.results([{ id: ids[0], text: fake('en', 2500) }]);
  A.call([{ text: 'Docs updated.' }]);
  const wa = addWire(A.lines, { shape: makeShape(A.fixed), written, idPrefix: 'areq_a' });
  writeLines(path.join(dir, 'wire-a.jsonl'), wa.lines);
  rec('wire-a.jsonl', wa);

  // il fork: il contesto del capo (i messaggi della chiamata Agent) in testa, base nulla
  const parentReq = wa.requests[agentCall];
  const copied = fk.lines.find(l => l.type === 'assistant');
  const wk = addWire(fk.lines, { shape: makeShape(fk.fixed), written, prefix: parentReq.msgs, skipIds: new Set([copied.message.id]), idPrefix: 'areq_k' });
  const subDir = path.join(dir, 'wire-a', 'subagents');
  writeLines(path.join(subDir, 'agent-wk1.jsonl'), wk.lines);
  fs.writeFileSync(path.join(subDir, 'agent-wk1.meta.json'), JSON.stringify(fk.meta) + '\n');
  rec('wire-a/subagents/agent-wk1.jsonl', wk, { inParent: parentReq.hashes.length });
  for (const [sub, name] of [[s2, 'wn2'], [s3, 'wn3']]) {
    const w = addWire(sub.lines, { shape: makeShape(sub.fixed), written, idPrefix: 'areq_' + name });
    writeLines(path.join(subDir, 'agent-' + name + '.jsonl'), w.lines);
    fs.writeFileSync(path.join(subDir, 'agent-' + name + '.meta.json'), JSON.stringify(sub.meta) + '\n');
    rec('wire-a/subagents/agent-' + name + '.jsonl', w);
  }

  // B: la ripresa di A
  const B = new Synth({ truth: TRUTH, fixed: 12000, t0: t0 + 3600e3, sid: 'wire-b' });
  B.prompt('Continue: also add a test for the new index.');
  ids = B.call([{ tool: 'Read', input: { file_path: '/work/demo/test/orders.test.js' } }]);
  B.results([{ id: ids[0], text: fake('code', 3000) }]);
  B.call([{ text: 'Test added.' }]);
  const lastA = wa.requests[wa.requests.length - 1];
  const wb = addWire(B.lines, { shape: makeShape(A.fixed), written, prev: { id: lastA.id, hashes: lastA.hashes }, prefix: lastA.msgs, idPrefix: 'areq_b' });
  writeLines(path.join(dir, 'wire-b.jsonl'), wb.lines);
  rec('wire-b.jsonl', wb, { baseInSession: 1 });

  // C: blob persi, poi una compattazione che li toglie dal contesto
  const Cs = new Synth({ truth: TRUTH, fixed: 10000, t0: t0 + 7200e3, sid: 'wire-c' });
  Cs.prompt('List the open issues and group them.');
  for (let i = 0; i < 4; i++) {
    ids = Cs.call([{ tool: 'mcp__linear__tool_' + (i % 3), input: { q: 'issues page ' + i } }]);
    Cs.results([{ id: ids[0], text: fake('json', 1500 + i * 200) }]);
  }
  Cs.call([{ text: 'Grouped.' }]);
  Cs.compact(fake('en', 1200));
  Cs.prompt('Thanks. Now the closed ones.');
  ids = Cs.call([{ tool: 'mcp__linear__tool_1', input: { q: 'closed' } }]);
  Cs.results([{ id: ids[0], text: fake('json', 1800) }]);
  Cs.call([{ text: 'Done.' }]);
  const wc = addWire(Cs.lines, { shape: makeShape(Cs.fixed, { servers: { linear: 3 } }), written, link: 'requestId', cc: 'array', drop: new Set([1]), idPrefix: 'areq_c' });
  writeLines(path.join(dir, 'wire-c.jsonl'), wc.lines);
  rec('wire-c.jsonl', wc, { dropped: wc.dropped.size });
  return expect;
}

function make(OUT) {
  const dir = path.join(OUT, 'wire', 'proj');
  fs.rmSync(path.join(OUT, 'wire'), { recursive: true, force: true });
  const expect = makeProject(dir);
  fs.writeFileSync(path.join(OUT, 'wire', 'expect.json'), JSON.stringify(expect, null, 1) + '\n');
}

module.exports = { addWire, makeShape, makeProject, make, toMessages, hashOf, digest, SUMMARY, TRUTH };

// da sola: rigenera tutte le fixture (gli uuid di Synth dipendono dall'ordine, che è quello di make.js)
if (require.main === module) require('./make');
