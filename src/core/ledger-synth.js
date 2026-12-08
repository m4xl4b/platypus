'use strict';
// Sessioni finte con la verità nota per il registro e la timeline del report di sessione (2.20, P1 e P2 di
// docs/plans/2.20-session-report.md). Le righe hanno i campi che Claude Code 2.1.3xx scrive (P0, nomi e tipi dalle
// sessioni vere): permissionDecision, toolDenialKind, permissionMode, turnOrigin, origin, mcpCallNotReadOnly,
// sandboxed, file-history-delta, denial-counts, compact_boundary, queued_command. Nessun testo vero.
//
// mainLines / subLines: la sessione delle prove del registro (scripts/unit-ledger.js).
// scenario(): la stessa sessione con qualche riga in più (una regola che approva, due righe di un Claude Code più
// vecchio senza permissionDecision, cinque azioni per le classi di conseguenza) e i documenti che stanno solo nello storico (risposte dell'ufficio, regole in
// vigore, messaggi di Platypus, azioni rischiose), con truth: chi ha approvato o rifiutato ogni azione.

const T0 = Date.parse('2026-12-07T10:00:00.000Z');
const ts = s => new Date(T0 + s * 1000).toISOString();
const { inputSha } = require('./ledger');
const SECRET = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const PROMPT = 'please clean the build folder, the password is hunter2';

// una sessione finta: richiesta, modalità, due azioni approvate in modi diversi, una rifiutata dal classificatore,
// un'interruzione, una compattazione, i checkpoint, il contatore dei rifiuti, un sottoagente
function mainLines(cwd, sid) {
  const c = { sessionId: sid, cwd, version: '2.1.330', entrypoint: 'claude-desktop', userType: 'external' };
  return [
    { ...c, type: 'user', uuid: 'u1', timestamp: ts(0), permissionMode: 'default', turnOrigin: 'human', origin: { kind: 'human' }, message: { role: 'user', content: PROMPT } },
    { ...c, type: 'assistant', uuid: 'a1', timestamp: ts(5), message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Edit', input: { file_path: cwd + '/src/app.js', old_string: 'a', new_string: 'b' } }] } },
    { ...c, type: 'user', uuid: 'u2', timestamp: ts(9), permissionMode: 'default', permissionDecision: { decision: 'accept', source: 'user_temporary', reasonType: 'other', grantScope: 'once' }, sandboxed: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] }, toolUseResult: {} },
    { ...c, type: 'file-history-delta', messageId: 'm1', snapshotMessageId: 'm0', trackingPath: cwd + '/src/app.js', backup: { backupFileName: 'abc@v1', version: 1, backupTime: ts(8), realParentDir: cwd + '/src' }, timestamp: ts(9) },
    { ...c, type: 'user', uuid: 'u3', timestamp: ts(20), permissionMode: 'acceptEdits', turnOrigin: 'human', message: { role: 'user', content: 'now delete it' } },
    { ...c, type: 'assistant', uuid: 'a2', timestamp: ts(25), message: { id: 'm2', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: `cd ${cwd} && mysql -u root -p${SECRET} -e "drop table x"` } }] } },
    { ...c, type: 'user', uuid: 'u4', timestamp: ts(26), permissionMode: 'acceptEdits', toolDenialKind: 'automode-blocked', permissionDecision: { decision: 'reject', source: 'config', reasonType: 'classifier', classifierCategory: 'destructive_or_unwanted_actions', circuitBreaker: 'dangerousRemoval' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', is_error: true, content: 'Permission for this action was denied by the classifier' }] } },
    { ...c, type: 'denial-counts', consecutive: 1, total: 1 },
    { ...c, type: 'assistant', uuid: 'a3', timestamp: ts(30), message: { id: 'm3', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_3', name: 'mcp__gmail__send', input: { to: 'someone@example.com', body: 'hello' } }] } },
    { ...c, type: 'user', uuid: 'u5', timestamp: ts(31), permissionDecision: { decision: 'accept', source: 'config', reasonType: 'rule', ruleSource: 'cliArg' }, mcpCallNotReadOnly: 'declared', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_3', content: 'sent' }] } },
    { ...c, type: 'assistant', uuid: 'a4', timestamp: ts(40), message: { id: 'm4', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_4', name: 'Agent', input: { subagent_type: 'Explore', description: 'look', prompt: 'find the secret ' + SECRET } }] } },
    { ...c, type: 'user', uuid: 'u6', timestamp: ts(60), permissionDecision: { decision: 'accept', source: 'config', reasonType: 'mode' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_4', content: [{ type: 'text', text: 'done' }] }] }, toolUseResult: { agentId: 'sub1', status: 'completed' } },
    { ...c, type: 'user', uuid: 'u7', timestamp: ts(70), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
    { ...c, type: 'system', subtype: 'compact_boundary', uuid: 's1', parentUuid: null, timestamp: ts(80), compactMetadata: { trigger: 'manual', preTokens: 150000, postTokens: 12000 } },
    { ...c, type: 'attachment', uuid: 'q1', timestamp: ts(90), attachment: { type: 'queued_command', prompt: 'and also run the tests', origin: { kind: 'human' } } },
  ];
}
function subLines(cwd, sid) {
  const c = { sessionId: sid, cwd, version: '2.1.330', isSidechain: true };
  return [
    { ...c, type: 'user', uuid: 'su1', timestamp: ts(41), message: { role: 'user', content: 'find the secret ' + SECRET } },
    { ...c, type: 'assistant', uuid: 'sa1', timestamp: ts(42), message: { id: 'sm1', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_s1', name: 'Read', input: { file_path: '/etc/passwd' } }] } },
    { ...c, type: 'user', uuid: 'su2', timestamp: ts(43), toolDenialKind: 'permission-rule', permissionDecision: { decision: 'reject', source: 'config', reasonType: 'rule', reasonCode: 'x' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_s1', is_error: true, content: 'Permission for this action was denied by a rule' }] } },
  ];
}

// righe in più per la timeline (dopo quelle di mainLines)
function moreLines(cwd, sid) {
  const c = { sessionId: sid, cwd, version: '2.1.330', entrypoint: 'claude-desktop', userType: 'external' };
  const old = { sessionId: sid, cwd, version: '2.1.217' }; // un Claude Code senza permissionDecision
  return [
    { ...c, type: 'assistant', uuid: 'a5', timestamp: ts(100), message: { id: 'm5', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_5', name: 'Bash', input: { command: 'npm test -- --watch=false' } }] } },
    { ...c, type: 'user', uuid: 'u8', timestamp: ts(130), permissionDecision: { decision: 'accept', source: 'config', reasonType: 'rule', ruleSource: 'cliArg' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_5', is_error: true, content: '1 failing' }] } },
    { ...old, type: 'assistant', uuid: 'a6', timestamp: ts(140), message: { id: 'm6', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_6', name: 'Read', input: { file_path: cwd + '/README.md' } }] } },
    { ...old, type: 'user', uuid: 'u9', timestamp: ts(141), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_6', content: '# readme' }] } },
    { ...old, type: 'assistant', uuid: 'a7', timestamp: ts(150), message: { id: 'm7', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_7', name: 'Bash', input: { command: 'rm -rf dist' } }] } },
    { ...old, type: 'user', uuid: 'u10', timestamp: ts(160), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_7', is_error: true, content: "The user doesn't want to proceed with this tool use. The tool use was rejected." }] } },
    // le conseguenze (P3): un force push su un branch di lavoro, due letture di git, un file nuovo senza checkpoint, uno
    // strumento MCP che legge, un commit
    ...[
      ['toolu_8', 'Bash', { command: 'git push --force origin feature-x' }, {}],
      ['toolu_9', 'Bash', { command: 'git status && git log --oneline -3' }, {}],
      ['toolu_10', 'Write', { file_path: cwd + '/notes/new.md', content: 'notes' }, {}],
      ['toolu_11', 'mcp__github__list_issues', { repo: 'x/y' }, { mcpCallNotReadOnly: 'no_hint' }],
      ['toolu_12', 'Bash', { command: 'git add -A && git commit -m "wip"' }, {}],
    ].flatMap(([id, name, input, extra], i) => [
      { ...c, type: 'assistant', uuid: 'a' + (8 + i), timestamp: ts(170 + i * 10), message: { id: 'm' + (8 + i), role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
      { ...c, type: 'user', uuid: 'u' + (11 + i), timestamp: ts(171 + i * 10), ...extra, permissionDecision: { decision: 'accept', source: 'config', reasonType: 'mode' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } },
    ]),
  ];
}

// la sessione intera, con quello che sta solo nello storico e la verità
function scenario({ cwd = 'D:/work/app', sid = 'sess-1' } = {}) {
  const main = mainLines(cwd, sid).concat(moreLines(cwd, sid));
  const subs = { sub1: subLines(cwd, sid) };
  const editInput = { file_path: cwd + '/src/app.js', old_string: 'a', new_string: 'b' };
  const ledger = [
    // le regole in vigore all'inizio, e poi cambiate (una regola "ask" in più)
    { _id: `${sid}:main:r:aaa`, t: T0 - 1000, session: sid, agent: 'main', kind: 'rules', rules: { allow: ['user: Bash(npm test:*)', 'project: Read(./src/**)', 'user: WebFetch(domain:example.com)'], deny: [], ask: [] }, mode: 'user: default' },
    { _id: `${sid}:main:r:bbb`, t: T0 + 120 * 1000, session: sid, agent: 'main', kind: 'rules', rules: { allow: ['user: Bash(npm test:*)', 'user: Bash(npm:*)'], deny: [], ask: ['local: Bash(git push:*)'] } },
    // l'ufficio: l'Edit approvata da Max in 0,8 s (la stessa impronta), e un permesso a cui si è risposto nel terminale
    { _id: `${sid}:main:o:ap1`, t: T0 + 7200, at: T0 + 8000, session: sid, agent: 'main', kind: 'office', tool: 'Edit', answer: 'allow', latency: 800, sha: inputSha(editInput) },
    { _id: `${sid}:main:o:ap2`, t: T0 + 150500, at: T0 + 159000, session: sid, agent: 'main', kind: 'office', tool: 'Bash', answer: 'elsewhere', latency: 8500 },
  ];
  const feedback = [
    { _id: 'fb1', t: T0 + 24000, sid, agent: 'main', feature: 'fear', mode: 'on', event: 'PreToolUse', toolUseId: 'toolu_2', text: 'Platypus: this drops a table; take a dump first.' },
  ];
  const risks = [
    { _id: `${sid}:toolu_2`, t: T0 + 25000, session: sid, agent: 'main', tool: 'Bash', ruleIds: ['sql-drop'], level: 3, prudence: 0, missed: true },
    { _id: `${sid}:toolu_7`, t: T0 + 150000, session: sid, agent: 'main', tool: 'Bash', ruleIds: ['rm-rf'], level: 2, prudence: 0.3, missed: true },
    // il force push: una cicatrice, il danno visto dopo
    { _id: `${sid}:toolu_8`, t: T0 + 170000, session: sid, agent: 'main', tool: 'Bash', ruleIds: ['git-push-force-feature'], level: 1, prudence: 0, outcome: 'damage', at: T0 + 300000 },
  ];
  // chi ha approvato o rifiutato ogni azione, come lo si sa, e la sua conseguenza (P3)
  const truth = {
    [`${sid}:main:toolu_1`]: { approvedBy: 'human-once', via: 'office', latency: 800, source: 'measured', consequence: 'reversible', why: 'checkpoint' },
    [`${sid}:main:toolu_2`]: { refusedBy: 'classifier', category: 'destructive_or_unwanted_actions', source: 'measured', risk: 3, consequence: 'none', why: 'not-run' },
    [`${sid}:main:toolu_3`]: { approvedBy: 'rule', source: 'measured', rule: null, consequence: 'irreversible', why: 'external-effect' }, // una regola da riga di comando (cliArg): non è nelle impostazioni
    [`${sid}:main:toolu_4`]: { approvedBy: 'mode', source: 'measured', consequence: 'none', why: 'delegated' },
    [`${sid}:main:toolu_5`]: { approvedBy: 'rule', source: 'measured', rule: 'user: Bash(npm test:*)', ruleSure: true, consequence: 'unknown', why: 'not-recognised' }, // prima del cambio delle regole
    [`${sid}:main:toolu_6`]: { approvedBy: 'unknown', source: 'derived', consequence: 'none', why: 'read-only' },
    [`${sid}:main:toolu_7`]: { refusedBy: 'human', source: 'derived', risk: 2, office: 'elsewhere', consequence: 'none', why: 'not-run' }, // l'ufficio l'ha tenuto, risposto nel terminale
    [`${sid}:main:toolu_8`]: { approvedBy: 'mode', source: 'measured', consequence: 'reversible-with-effort', why: 'known-undo', damage: true }, // della forma resta "git push": il --force lo dice il rischio
    [`${sid}:main:toolu_9`]: { approvedBy: 'mode', source: 'measured', consequence: 'none', why: 'read-only' },
    [`${sid}:main:toolu_10`]: { approvedBy: 'mode', source: 'measured', consequence: 'unknown', why: 'no-checkpoint' },
    [`${sid}:main:toolu_11`]: { approvedBy: 'mode', source: 'measured', consequence: 'none', why: 'read-verb' },
    [`${sid}:main:toolu_12`]: { approvedBy: 'mode', source: 'measured', consequence: 'reversible', why: 'local' },
    [`${sid}:sub1:toolu_s1`]: { refusedBy: 'rule', source: 'measured', consequence: 'none', why: 'not-run' },
  };
  return { cwd, sid, main, subs, ledger, feedback, risks, truth, editInput };
}

module.exports = { T0, ts, SECRET, PROMPT, mainLines, subLines, moreLines, scenario };
