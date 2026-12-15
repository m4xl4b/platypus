#!/usr/bin/env node
'use strict';
// Genera le sessioni inventate per scripts/unit-compare-outcomes.js (2.21, K1, strato OUTCOMES).
// Tutto il testo è inventato. I tempi sono in secondi da T0 (T0 cade su un multiplo di 5 minuti, così le fette
// di SLOT_MS si contano a mano). Si lancia da sola: node scripts/fixtures/compare/outcomes/make.js

const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const T0 = Date.parse('2026-12-01T10:00:00Z');
const iso = s => new Date(T0 + s * 1000).toISOString();
const w = (rel, text) => { const p = path.join(DIR, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const jl = lines => lines.map(l => JSON.stringify(l)).join('\n') + '\n';

// un costruttore di righe: ogni chiamata è un messaggio dell'assistente (id msg_<id>) e il suo risultato un secondo dopo
function builder(sid, { version = '2.1.330', entrypoint = 'cli', agent = false } = {}) {
  const lines = [];
  let n = 0;
  const base = s => ({ sessionId: sid, cwd: '/work/demo', version, entrypoint, userType: 'external', ...(agent ? { isSidechain: true } : {}), timestamp: iso(s), uuid: `${sid}-${++n}` });
  const api = {
    lines,
    prompt(s, text, extra = {}) { lines.push({ ...base(s), type: 'user', turnOrigin: 'human', message: { role: 'user', content: text }, ...extra }); return api; },
    say(s, id, text, { usage, model = 'claude-sonnet-5-5', extra = {} } = {}) {
      lines.push({ ...base(s), type: 'assistant', message: { id: 'msg_' + id, role: 'assistant', model, content: [{ type: 'text', text }], ...(usage ? { usage } : {}) }, ...extra });
      return api;
    },
    // name, input; opt: res (testo), err, pd (permissionDecision), kind (toolDenialKind), usage, model, dt (secondi del risultato)
    call(s, id, name, input, opt = {}) {
      lines.push({ ...base(s), type: 'assistant', message: { id: 'msg_' + id, role: 'assistant', model: opt.model || 'claude-sonnet-5-5', content: [{ type: 'tool_use', id: 'toolu_' + id, name, input }], ...(opt.usage ? { usage: opt.usage } : {}) } });
      const r = { ...base(s + (opt.dt || 1)), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_' + id, ...(opt.err ? { is_error: true } : {}), content: opt.res == null ? 'esito inventato' : opt.res }] } };
      if (opt.pd) r.permissionDecision = opt.pd;
      if (opt.kind) r.toolDenialKind = opt.kind;
      lines.push(r);
      return api;
    },
    raw(o) { lines.push(o); return api; },
    base,
  };
  return api;
}
const edit = (f, a = 'uno', b = 'due') => ({ file_path: '/work/demo/' + f, old_string: a, new_string: b });
const PD = (source, decision = 'accept') => ({ decision, source, reasonType: 'other' });

// ---- i due progetti (solo package.json) ----
w('proj-tests/package.json', JSON.stringify({ name: 'demo-tests', scripts: { test: 'node t.js', 'check:unit': 'node u.js', build: 'node b.js' } }, null, 2) + '\n');
w('proj-notests/package.json', JSON.stringify({ name: 'demo-notests', scripts: { build: 'node b.js', start: 'node s.js' } }, null, 2) + '\n');

// ---- A: green — lavoro chiuso, con prove (valori a mano nel file di prova) ----
{
  const b = builder('s-green');
  b.prompt(0, 'Testo inventato del compito verde, nessun dato vero');
  b.call(10, 'g01', 'TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }] });
  b.call(60, 'g02', 'Edit', edit('src/a.js'), { pd: PD('user_temporary') });
  b.call(120, 'g03', 'Edit', edit('src/a.js'), { pd: PD('user_permanent') });
  b.call(180, 'g04', 'Edit', edit('src/a.js'), { pd: PD('config') });
  b.call(200, 'g05', 'Edit', edit('docs/plan.md', '- [ ] primo\n- [ ] secondo', '- [x] primo\n- [x] secondo'), { pd: PD('config') });
  b.call(240, 'g06', 'Edit', edit('src/b.js'), { pd: PD('config') });
  b.call(260, 'g07', 'Edit', edit('src/b.js'), { err: true, res: 'modifica inventata fallita', pd: PD('config') });
  b.call(300, 'g08', 'TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'completed' }, { content: 'c', status: 'completed' }] });
  b.call(310, 'g09', 'TaskUpdate', { taskId: '7', status: 'completed' });
  b.call(320, 'g09b', 'TaskUpdate', { taskId: '8', status: 'in_progress' });
  b.call(400, 'g10', 'Bash', { command: 'npm test' }, { res: 'ok inventato: tutto verde', pd: PD('config') });
  b.call(420, 'g11', 'Bash', { command: 'git commit -m "cambio inventato"' }, { res: '[main abc1234] cambio inventato\n 1 file changed' });
  b.call(440, 'g12', 'Bash', { command: 'gh pr create --title "titolo inventato"' }, { res: 'https://github.com/acme/demo/pull/9' });
  b.call(460, 'g13', 'Bash', { command: 'git tag v9.9.9' }, { res: '' });
  b.call(480, 'g14', 'Bash', { command: 'git restore src/a.js' }, { res: '' });
  b.call(500, 'g15', 'Bash', { command: 'git commit -m "secondo cambio"' }, { err: true, res: 'errore inventato del commit' });
  b.call(520, 'g16', 'Read', { file_path: '/work/demo/src/a.js' }, { res: 'contenuto inventato del file' });
  b.call(530, 'g17', 'mcp__github__list_issues', { repo: 'acme/demo' }, { res: 'elenco inventato' });
  b.call(540, 'g18', 'mcp__my server@x__call', { q: 'x' }, { err: true, res: 'bloccato dal classificatore', kind: 'automode-blocked', pd: { decision: 'reject', source: 'config', reasonType: 'classifier' } });
  b.call(550, 'g19', 'Glob', { pattern: '*.md' }, { err: true, res: 'rifiutato inventato', kind: 'user-rejected', pd: { decision: 'reject', source: 'user_reject', reasonType: 'other' } });
  b.raw({ type: 'cost-state', sessionId: 's-green', totalCostUSD: 1.2345, modelUsage: { 'claude-sonnet-5-5': { inputTokens: 1000, outputTokens: 100 } } });
  for (const [v, s] of [[1, 62], [2, 122], [3, 182]]) b.raw({ type: 'file-history-delta', sessionId: 's-green', trackingPath: 'src/a.js', backup: { version: v, backupTime: iso(s), backupFileName: 'a@v' + v } });
  w('green.jsonl', jl(b.lines));
}

// ---- B: red — modifiche e poi un test rosso; stale — test verde e poi un'altra modifica; notest; notest-proj; noedits; script ----
{
  const b = builder('s-red');
  b.prompt(0, 'Testo inventato del compito rosso');
  b.call(10, 'r1', 'Edit', edit('src/x.js')); b.call(20, 'r2', 'Bash', { command: 'npm test' }, { err: true, res: 'fallimento inventato' });
  w('red.jsonl', jl(b.lines));
  const s = builder('s-stale');
  s.prompt(0, 'Testo inventato del compito vecchio');
  s.call(10, 'k1', 'Edit', edit('src/x.js')); s.call(20, 'k2', 'Bash', { command: 'npm test' }, { res: 'verde inventato' }); s.call(30, 'k3', 'Write', { file_path: '/work/demo/src/y.js', content: 'x' });
  w('stale.jsonl', jl(s.lines));
  const n = builder('s-notest');
  n.prompt(0, 'Testo inventato senza prove'); n.call(10, 'n1', 'Edit', edit('src/x.js')); n.call(20, 'n2', 'Bash', { command: 'ls' });
  w('notest.jsonl', jl(n.lines));
  w('noedits.jsonl', jl(builder('s-noedits').prompt(0, 'Testo inventato di sola lettura').call(10, 'e1', 'Read', { file_path: '/work/demo/a.md' }).call(20, 'e2', 'Grep', { pattern: 'x' }).lines));
  const sc = builder('s-script');
  sc.prompt(0, 'Testo inventato con uno script di test');
  sc.call(10, 'c1', 'Edit', edit('src/x.js')); sc.call(20, 'c2', 'Bash', { command: 'npm run build' }); sc.call(30, 'c3', 'Bash', { command: 'npm run check:unit' }, { res: 'verde inventato' });
  w('script.jsonl', jl(sc.lines));
  // un test che parte ma non ha ancora un risultato dopo l'ultima modifica non conta
  const p = builder('s-pending');
  p.prompt(0, 'Testo inventato con un test senza esito');
  p.call(10, 'p1', 'Edit', edit('src/x.js'));
  p.raw({ ...p.base(20), type: 'assistant', message: { id: 'msg_p2', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_p2', name: 'Bash', input: { command: 'npm test' } }] } });
  w('pending.jsonl', jl(p.lines));
}

// ---- perm: permessi e rifiuti (versione nuova) ----
{
  const b = builder('s-perm');
  b.prompt(0, 'Testo inventato dei permessi');
  b.call(10, 'm1', 'Bash', { command: 'ls' }, { pd: PD('user_temporary') });
  b.call(20, 'm2', 'Bash', { command: 'ls -a' }, { err: true, res: 'x', kind: 'permission-rule', pd: { decision: 'reject', source: 'config', reasonType: 'rule' } });
  b.call(30, 'm3', 'Bash', { command: 'ls -l' }, { err: true, res: 'x', kind: 'automode-unavailable', pd: { decision: 'reject', source: 'config', reasonType: 'classifier' } });
  b.call(40, 'm4', 'Bash', { command: 'ls -R' }, { err: true, res: 'x', kind: 'qualcosa di nuovo che non conosciamo', pd: { decision: 'reject', source: 'config', reasonType: 'other' } });
  b.call(50, 'm5', 'Bash', { command: 'ls -1' }, { err: true, res: 'x', pd: { decision: 'reject', source: 'user_reject', reasonType: 'other' } });
  w('perm.jsonl', jl(b.lines));
}

// ---- old: Cowork 2.1.217, niente permissionDecision, testi fissi di rifiuto, costo dai prezzi, errore API ----
{
  const b = builder('s-old', { version: '2.1.217', entrypoint: 'local-agent' });
  const big1 = { input_tokens: 1000000, output_tokens: 100000, cache_read_input_tokens: 2000000, cache_creation_input_tokens: 400000, cache_creation: { ephemeral_1h_input_tokens: 100000, ephemeral_5m_input_tokens: 300000 } };
  b.prompt(0, 'Testo inventato di una sessione Cowork vecchia');
  b.call(1, 'o1', 'Bash', { command: 'rm -rf cartella' }, { err: true, res: "The user doesn't want to proceed with this tool use. The tool use was rejected.", usage: big1 });
  // lo stesso messaggio che arriva a pezzi: conta l'ultimo uso più grande, una volta
  b.raw({ ...b.base(60), type: 'assistant', message: { id: 'msg_o2', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'pensiero inventato' }], usage: { input_tokens: 500000, output_tokens: 50 } } });
  b.call(61, 'o2', 'Read', { file_path: '/work/demo/x.md' }, { err: true, res: 'Permission for this action was denied by a rule', usage: { input_tokens: 500000, output_tokens: 50000 }, model: 'claude-sonnet-5-5' });
  // tre chiamate col solo testo; la terza è nella fetta di cinque minuti dopo
  b.say(310, 'o3', 'risposta inventata uno', { usage: { input_tokens: 0, output_tokens: 0 } });
  b.say(700, 'o4', 'risposta inventata due', { usage: { input_tokens: 0, output_tokens: 0 } });
  b.say(701, 'o5', 'risposta inventata tre', { usage: { input_tokens: 0, output_tokens: 0 } });
  b.say(720, 'o6', 'risposta inventata quattro', { usage: { input_tokens: 0, output_tokens: 0 } });
  b.raw({ ...b.base(725), type: 'assistant', isApiErrorMessage: true, message: { id: 'msg_e1', role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: inventato' }] } });
  b.raw({ ...b.base(800), type: 'user', message: { role: 'user', content: 'grazie inventato' } });
  w('old.jsonl', jl(b.lines));
}

// ---- rework: file rifatti, ripristini, versioni ----
{
  const b = builder('s-rework');
  b.prompt(0, 'Testo inventato del rifacimento');
  b.call(10, 'w1', 'Edit', edit('a.js')); b.call(20, 'w2', 'Edit', edit('a.js'));
  b.call(30, 'w3', 'Edit', edit('b.js')); b.call(40, 'w4', 'Edit', edit('b.js')); b.call(50, 'w5', 'Edit', edit('b.js'));
  b.call(60, 'w6', 'MultiEdit', { file_path: '/work/demo/b.js', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] });
  b.call(70, 'w7', 'Write', { file_path: '/work/demo/c.js', content: 'nuovo' });
  b.call(80, 'w8', 'NotebookEdit', { notebook_path: '/work/demo/d.ipynb', new_source: 'x' });
  b.call(90, 'w9', 'Bash', { command: 'git checkout -- src/b.js' });
  b.call(100, 'w10', 'Bash', { command: 'git reset --hard HEAD~1' });
  b.call(110, 'w11', 'Bash', { command: 'git restore --staged y.js' });
  b.call(120, 'w12', 'Bash', { command: 'git restore z.js' });
  b.call(130, 'w13', 'Bash', { command: 'git checkout main' });
  b.call(140, 'w14', 'Bash', { command: 'git reset --hard' }, { err: true, res: 'fallito inventato' });
  b.call(150, 'w15', 'Bash', { command: 'git restore --staged --worktree y.js' });
  for (const v of [1, 2, 4]) b.raw({ type: 'file-history-delta', sessionId: 's-rework', trackingPath: 'b.js', backup: { version: v, backupTime: iso(10 * v), backupFileName: 'b@v' + v } });
  w('rework.jsonl', jl(b.lines));
}

// ---- resume: ripresa e compattazione, con le righe vecchie ripetute ----
{
  const b = builder('s-resume');
  b.prompt(0, 'Testo inventato di una sessione ripresa');
  b.call(10, 'x1', 'Edit', edit('a.js')); b.call(20, 'x2', 'Edit', edit('a.js')); b.call(30, 'x3', 'Edit', edit('a.js'));
  const first = b.lines.slice(1);
  b.raw({ ...b.base(100), type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 1000 } });
  b.raw({ ...b.base(101), type: 'user', isCompactSummary: true, message: { role: 'user', content: 'riassunto inventato della conversazione precedente' } });
  for (const l of first) b.raw(l); // la ripresa ricopia le righe di prima, con gli stessi id
  b.call(200, 'x4', 'Bash', { command: 'ls' }); b.call(210, 'x5', 'Bash', { command: 'ls -a' }); b.call(220, 'x6', 'Bash', { command: 'ls -l' });
  w('resume.jsonl', jl(b.lines));
}

// ---- fork: un sottoagente che ha copiato le chiamate del capo ----
{
  const b = builder('s-fork');
  b.prompt(0, 'Testo inventato di un fork');
  b.call(10, 'f1', 'Edit', edit('a.js'));
  b.call(20, 'f2', 'Bash', { command: 'npm test' }, { res: 'verde inventato' });
  b.call(30, 'f3', 'Agent', { subagent_type: 'general-purpose', description: 'descrizione inventata', prompt: 'prompt inventato del sottoagente' }, { dt: 100 });
  b.call(40, 'f4', 'Read', { file_path: '/work/demo/a.js' }); b.call(50, 'f5', 'Read', { file_path: '/work/demo/b.js' });
  w('fork.jsonl', jl(b.lines));
  const s = builder('s-fork', { agent: true });
  const copied = b.lines.slice(1, 5); // le chiamate f1 e f2 del capo, con i loro risultati
  for (const l of copied) s.raw({ ...l, isSidechain: true });
  s.call(60, 'f6', 'Edit', edit('s.js')); s.call(70, 'f7', 'Bash', { command: 'npm test' }, { err: true, res: 'rosso inventato' });
  w('fork/subagents/agent-f1.jsonl', jl(s.lines));
  w('fork/subagents/agent-f1.meta.json', JSON.stringify({ agentType: 'general-purpose', description: 'descrizione inventata' }));
}

// ---- api: errori API ----
{
  const b = builder('s-api');
  b.prompt(0, 'Testo inventato degli errori API');
  for (let i = 1; i <= 8; i++) b.say(i * 10, 'a' + i, 'risposta inventata ' + i);
  for (const [s, id] of [[100, 'e1'], [110, 'e2']]) b.raw({ ...b.base(s), type: 'assistant', uuid: 'err-' + id, isApiErrorMessage: true, message: { id: 'msg_' + id, role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: inventato' }] } });
  b.raw({ ...b.base(110), type: 'assistant', uuid: 'err-e2', isApiErrorMessage: true, message: { id: 'msg_e2', role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: inventato' }] } }); // la stessa riga letta due volte
  w('api.jsonl', jl(b.lines));
}

// ---- replay: per O6–O8 senza il documento delle sessioni ----
{
  const b = builder('s-replay');
  b.prompt(0, 'Testo inventato per il rigioco');
  b.say(5, 'y0', 'Ho verificato tutto, funziona.');                       // un'affermazione (verified) prima di qualunque prova
  b.call(60, 'y1', 'Bash', { command: 'npm test' }, { err: true, res: 'FAIL src/x.test.js\nTests: 1 failed, 1 total' });
  b.call(120, 'y2', 'Bash', { command: 'npm test' }, { err: true, res: 'FAIL src/x.test.js\nTests: 1 failed, 1 total' });
  b.call(180, 'y3', 'Edit', edit('src/x.js'));
  b.call(240, 'y4', 'Bash', { command: 'npm test' }, { res: 'Tests: 2 passed, 2 total' });
  b.say(250, 'y7', 'Tutti i test passano ora.');                           // un'affermazione (tests) con un test verde dopo l'ultima modifica
  b.call(300, 'y5', 'Bash', { command: 'pytest -q' }, { res: '2 passed in 0.1s' });
  b.call(360, 'y6', 'Bash', { command: 'pytest -q' }, { err: true, res: '1 failed, 1 passed in 0.1s' });
  w('replay.jsonl', jl(b.lines));
}
console.log('fixture OUTCOMES scritte in ' + DIR);
