#!/usr/bin/env node
'use strict';
// Genera le fixture dello strato HARNESS dell'impronta (2.21, K1): sessioni sintetiche (.jsonl, con sottoagenti e
// .meta.json) e un ambiente finto (progetto con package.json, .mcp.json, impostazioni con hook, agenti e skill; cartella
// di configurazione con un plugin). Tutto con testo INVENTATO. Uso: node make.js [cartella] (di default ./generated).
// Le prove (scripts/unit-compare-harness.js) lo generano ogni volta in una cartella temporanea.

const fs = require('fs');
const path = require('path');

const T0 = Date.parse('2026-12-10T10:00:00Z');
const ts = i => new Date(T0 + i * 1000).toISOString();
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof t === 'string' ? t : JSON.stringify(t, null, 2)); };
const jl = (p, lines) => w(p, lines.map(l => typeof l === 'string' ? l : JSON.stringify(l)).join('\n') + '\n');

// i testi inventati che NON devono mai comparire nell'impronta (la prova di privacy li cerca)
const SECRETS = {
  prompt: 'Fix the secret-login prompt text for the invoice page please',
  reply: 'The invoice page is repaired and the secret-login flows are tested',
  result: 'tool output with secret-login credentials hidden inside',
  hookCmd: 'node check-secret-xyz.js --token',
  hookCmd2: 'node second-secret-hook.js',
  stopCmd: 'echo done-stop-secret',
  url: 'https://secret.example/mcp-endpoint',
  agentName: 'my secret agent',
  shellOther: 'cat the-secret-notes.txt',
  scriptBody: 'node scripts/very-secret-runner.js',
};

const asst = (i, id, model, content, extra = {}) => ({ type: 'assistant', uuid: 'as-' + id + '-' + i, timestamp: ts(i), sessionId: 'S', message: { id, model, role: 'assistant', content }, ...extra });
const user = (i, extra = {}, content) => ({ type: 'user', uuid: 'us-' + i, timestamp: ts(i), sessionId: 'S', message: { role: 'user', content: content || [{ type: 'tool_result', tool_use_id: 'x', content: SECRETS.result }] }, ...extra });
const tool = (id, name, input) => ({ type: 'tool_use', id, name, input });
const bash = (id, command) => tool(id, 'Bash', { command });

function shape(i, tools) {
  return { type: 'api-request-shape', uuid: 'sh-' + i, timestamp: ts(i), shapeHash: 'h' + i, shape: { system: [{ type: 'text', text: 'prompt di sistema inventato' }], tools: tools.map(t => typeof t === 'string' ? { name: t, description: 'd', input_schema: {} } : { name: t[0], description: 'd', input_schema: {}, defer_loading: true }) } };
}

function build(root) {
  const proj = path.join(root, 'proj'), proj2 = path.join(root, 'proj-bare'), home = path.join(root, 'home'), home2 = path.join(root, 'home2'), home3 = path.join(root, 'home-empty');
  fs.mkdirSync(home3, { recursive: true });
  // il progetto completo: pnpm, tutte e cinque le classi, un server MCP con URL, hook di Platypus e non
  w(path.join(proj, 'package.json'), { name: 'finto', scripts: { test: SECRETS.scriptBody, lint: 'x', 'lint:fix': 'x', typecheck: 'x', build: 'x', format: 'x', dev: 'x' } });
  w(path.join(proj, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  w(path.join(proj, '.mcp.json'), { mcpServers: { github: { url: SECRETS.url, args: ['--key', 'k-secret-value'] }, 'my server@acme': { command: 'x', env: { TOKEN: 'secret-env-value' } }, unused: { command: 'y' } } });
  w(path.join(proj, '.claude', 'settings.json'), {
    permissions: { defaultMode: 'acceptEdits', allow: ['Bash(git status)'] },
    mcpServers: { docs: { url: 'https://docs.example/never' } },
    enabledPlugins: { 'toolkit@market': true, 'off@market': false },
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: SECRETS.hookCmd }, { type: 'command', command: '"C:/x/platypus-hook/pre" --port 1' }] }],
      Stop: [{ hooks: [{ type: 'command', command: SECRETS.stopCmd }, { type: 'command', command: 'curl http://127.0.0.1:1/platypus-hook/feedback' }] }],
      WeirdEvent: [{ hooks: [{ type: 'command', command: 'foo' }] }],
    },
  });
  w(path.join(proj, '.claude', 'settings.local.json'), { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: SECRETS.hookCmd2 }] }] } });
  w(path.join(proj, '.claude', 'agents', 'verifier.md'), 'agente inventato che verifica');
  w(path.join(proj, '.claude', 'skills', 'deploy', 'SKILL.md'), 'skill inventata del progetto');
  w(path.join(home, 'settings.json'), { permissions: { defaultMode: 'default' } });
  w(path.join(home, 'agents', 'reviewer.md'), 'agente inventato che rivede');
  w(path.join(home, 'plugins', 'cache', 'market', 'toolkit', 'skills', 'lint', 'SKILL.md'), 'skill inventata del plugin');
  // un progetto senza niente (solo package.json con uno script che non è di nessuna classe) e una home con impostazioni senza hook
  w(path.join(proj2, 'package.json'), { name: 'nudo', scripts: { dev: 'x' } });
  w(path.join(home2, 'settings.json'), { theme: 'dark' });

  const S = {};
  // ---- A: una sessione 2.1.335 completa, con sottoagenti e un fork
  const A = path.join(root, 'a', 'sessione-a.jsonl');
  const subsDir = path.join(root, 'a', 'sessione-a', 'subagents');
  const a1 = asst(5, 'm1', 'claude-opus-4-8', [{ type: 'text', text: SECRETS.reply }, bash('t1', 'pnpm test'), tool('tu_ag1', 'Agent', { subagent_type: 'verifier', description: SECRETS.reply, prompt: SECRETS.prompt })], { effort: 'high', entrypoint: 'cli' });
  const main = [
    user(1, { permissionMode: 'default', version: '2.1.335', turnOrigin: 'human' }, SECRETS.prompt),
    shape(2, ['Read', 'mcp__github__a', ['mcp__github__b'], ['mcp__github__c'], 'mcp__my_server_acme__ping']),
    a1,
    { ...a1, uuid: 'as-m1-chunk2', message: { ...a1.message, content: [tool('tu_ag2', 'Agent', { subagent_type: SECRETS.agentName, prompt: SECRETS.prompt })] } },
    user(6, { permissionMode: 'default', permissionDecision: { decision: 'accept', source: 'config', reasonType: 'rule' } }),
    asst(7, 'm2', 'claude-opus-4-8', [bash('t2', 'pnpm run lint:fix'), bash('t3', 'npm run build'), bash('t4', 'cd sub && pnpm run format'), bash('t5', 'pnpm typecheck')], { effort: 'high', version: '2.1.999' }),
    shape(8, ['Read', 'mcp__github__a', ['mcp__github__b']]),
    user(9, { permissionMode: 'plan', permissionDecision: { decision: 'accept', source: 'user_temporary', reasonType: 'classifier' } }),
    asst(10, 'm3', '<synthetic>', [{ type: 'text', text: 'No response requested.' }]),
    asst(11, 'm4', 'claude-sonnet-4-6', [tool('t6', 'PowerShell', { command: 'npm test' }), bash('t7', 'pnpm run dev'), bash('t8', SECRETS.shellOther), tool('t9', 'Skill', { skill: 'toolkit:lint' }), tool('t10', 'Skill', { skill: 'deploy' }), tool('t11', 'Skill', { skill: 'ghost:thing' }), tool('t12', 'Skill', { skill: SECRETS.agentName })], { effort: 'medium' }),
    user(12, { permissionMode: 'auto', permissionDecision: { decision: 'reject', source: 'weird-source', reasonType: 'hook' } }),
    user(13, { permissionMode: 'auto' }),
    asst(14, 'm5', 'claude-opus-4-8', [{ type: 'text', text: 'fatto' }]),
    { type: 'system', subtype: 'stop_hook_summary', uuid: 'sy1', timestamp: ts(15), hookCount: 2, hookInfos: [], hookErrors: [{}], preventedContinuation: true },
    { type: 'system', subtype: 'stop_hook_summary', uuid: 'sy2', timestamp: ts(16), hookCount: 1, hookErrors: [], preventedContinuation: false },
    { type: 'attachment', uuid: 'at1', timestamp: ts(17), attachment: { type: 'hook_success' } },
    { type: 'attachment', uuid: 'at2', timestamp: ts(18), attachment: { type: 'hook_non_blocking_error' } },
    { type: 'attachment', uuid: 'at3', timestamp: ts(19), attachment: { type: 'hook_stopped_continuation' } },
    { type: 'attachment', uuid: 'at4', timestamp: ts(20), attachment: { type: 'hook_blocking_error' } },
    '{ questa non è una riga json ' + SECRETS.prompt,
    { type: 'system', subtype: 'compact_boundary', uuid: 'cb1', timestamp: ts(21), compactMetadata: { trigger: 'auto' } },
  ];
  jl(A, main);
  jl(path.join(subsDir, 'agent-ag1.jsonl'), [
    asst(30, 'm10', 'claude-haiku-4-5', [bash('s1', 'pnpm test')], { effort: 'low' }),
    user(31, { permissionDecision: { decision: 'accept', source: 'config', reasonType: 'mode' } }),
  ]);
  w(path.join(subsDir, 'agent-ag1.meta.json'), { agentType: 'verifier', toolUseId: 'tu_ag1', description: SECRETS.reply });
  jl(path.join(subsDir, 'agent-ag2.jsonl'), [asst(32, 'm11', 'claude-haiku-4-5', [{ type: 'text', text: 'ok' }])]);
  w(path.join(subsDir, 'agent-ag2.meta.json'), { toolUseId: 'tu_ag2', description: SECRETS.prompt });
  jl(path.join(subsDir, 'agent-fk1.jsonl'), [a1, asst(33, 'm12', 'claude-sonnet-4-6', [{ type: 'text', text: 'fork' }])]); // il fork ricopia una risposta del capo
  w(path.join(subsDir, 'agent-fk1.meta.json'), { agentType: 'fork' });
  S.a = A;

  // ---- R: una sessione ripresa: la storia compare due volte (stessi uuid e id di messaggio)
  const hist = [main[0], main[2], main[3], main[4]];
  const R = path.join(root, 'r', 'sessione-r.jsonl');
  jl(R, [...hist, ...hist]);
  S.r = R;

  // ---- O: una sessione vecchia (2.1.217, niente forme, niente permissionMode né permissionDecision, MCP solo dagli usi)
  const O = path.join(root, 'o', 'sessione-o.jsonl');
  jl(O, [
    { type: 'user', uuid: 'o1', timestamp: ts(1), version: '2.1.217', entrypoint: 'cli', message: { role: 'user', content: SECRETS.prompt } },
    asst(2, 'o-m1', 'claude-opus-4-1', [tool('o1', 'mcp__github__search', { q: SECRETS.prompt }), tool('o2', 'mcp__github__search', {}), tool('o3', 'mcp__github__read', {})]),
  ]);
  S.o = O;

  // ---- C: Cowork (versione 2.1.217, entrypoint local-agent, niente campi 2.1.3xx); i metadati del sottoagente hanno effortOverride
  const C = path.join(root, 'c', 'sessione-c.jsonl');
  jl(C, [
    { type: 'user', uuid: 'c1', timestamp: ts(1), version: '2.1.217', entrypoint: 'local-agent', message: { role: 'user', content: SECRETS.prompt } },
    asst(2, 'c-m1', 'claude-sonnet-4-5', [{ type: 'text', text: 'ok' }]),
  ]);
  jl(path.join(root, 'c', 'sessione-c', 'subagents', 'agent-cw1.jsonl'), [asst(3, 'c-m2', 'claude-haiku-4-5', [{ type: 'text', text: 'ok' }])]);
  w(path.join(root, 'c', 'sessione-c', 'subagents', 'agent-cw1.meta.json'), { agentType: 'Explore', model: 'claude-haiku-4-5', effortOverride: 'xhigh' });
  S.c = C;

  // ---- N: una sessione senza hook (e senza forme): un progetto nudo
  const N = path.join(root, 'n', 'sessione-n.jsonl');
  jl(N, [
    { type: 'user', uuid: 'n1', timestamp: ts(1), version: '2.1.335', entrypoint: 'cli', permissionMode: 'default', message: { role: 'user', content: SECRETS.prompt } },
    asst(2, 'n-m1', 'claude-opus-4-8', [{ type: 'text', text: 'ok' }]),
  ]);
  S.n = N;

  return { root, sessions: S, proj, proj2, home, home2, home3, SECRETS, T0 };
}

module.exports = { build, SECRETS, T0 };
if (require.main === module) {
  const out = path.resolve(process.argv[2] || path.join(__dirname, 'generated'));
  build(out);
  console.log('fixture scritte in', out);
}
