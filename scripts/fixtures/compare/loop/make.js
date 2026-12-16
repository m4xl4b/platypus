#!/usr/bin/env node
'use strict';
// Genera le sessioni inventate per le prove dell'estrattore "loop" (2.21, K1). Testo tutto inventato.
// Uso: node scripts/fixtures/compare/loop/make.js  (riscrive i file accanto a questo)
// Ogni sessione è <nome>.jsonl, con eventuali sottoagenti in <nome>/subagents/agent-<id>.jsonl + .meta.json.

const fs = require('fs');
const path = require('path');

const OUT = __dirname;
const CWD = '/work/demo';
const T0 = Date.parse('2026-12-01T09:00:00.000Z');
const iso = s => new Date(T0 + s * 1000).toISOString();

// un costruttore di righe: tiene il tempo (secondi dall'inizio), un contatore di uuid e id
function builder(opts = {}) {
  const o = { version: '2.1.350', entrypoint: 'cli', sidechain: false, ...opts };
  let n = 0, t = opts.start || 0;
  const lines = [];
  const common = () => ({ parentUuid: null, isSidechain: o.sidechain, cwd: CWD, sessionId: 'fx-' + (o.id || 'x'), version: o.version, ...(o.entrypoint ? { entrypoint: o.entrypoint } : {}), timestamp: iso(t += 2) });
  const uid = () => 'u' + String(++n).padStart(4, '0') + '-' + (o.id || 'x');
  const api = {
    lines, at: s => { t = s; return api; },
    raw: l => { lines.push(l); return api; },
    user(content, extra = {}) { lines.push({ ...common(), type: 'user', uuid: uid(), message: { role: 'user', content }, ...extra }); return api; },
    human(text, extra = {}) { return api.user(text, o.version.startsWith('2.1.3') ? { turnOrigin: 'human', ...extra } : extra); },
    assistant(blocks, stop = null, extra = {}) {
      const mid = 'msg_' + (extra.mid || String(++n).padStart(4, '0'));
      const { mid: _m, ...rest } = extra;
      for (const b of blocks) lines.push({ ...common(), type: 'assistant', uuid: uid(), requestId: 'req_' + mid, message: { id: mid, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [b], ...(o.stop === false ? {} : { stop_reason: b === blocks[blocks.length - 1] ? stop : null }) }, ...rest });
      return api;
    },
    tool(name, input, id, stop = 'tool_use') { return api.assistant([{ type: 'tool_use', id, name, input }], stop); },
    result(id, text, isError = false) { return api.user([{ type: 'tool_result', tool_use_id: id, content: text, ...(isError ? { is_error: true } : {}) }]); },
    say(text, stop = 'end_turn') { return api.assistant([{ type: 'text', text }], stop); },
    system(subtype, extra = {}) { lines.push({ ...common(), type: 'system', subtype, uuid: uid(), ...extra }); return api; },
    attach(type, extra = {}) { lines.push({ ...common(), type: 'attachment', uuid: uid(), attachment: { type, ...extra } }); return api; },
  };
  return api;
}

const write = (name, b, subs = []) => {
  fs.writeFileSync(path.join(OUT, name + '.jsonl'), b.lines.map(l => typeof l === 'string' ? l : JSON.stringify(l)).join('\n') + '\n');
  if (subs.length) {
    const d = path.join(OUT, name, 'subagents');
    fs.mkdirSync(d, { recursive: true });
    for (const s of subs) {
      fs.writeFileSync(path.join(d, 'agent-' + s.id + '.jsonl'), s.b.lines.map(l => JSON.stringify(l)).join('\n') + '\n');
      fs.writeFileSync(path.join(d, 'agent-' + s.id + '.meta.json'), JSON.stringify(s.meta));
    }
  }
};

// 1. interattiva: 2 messaggi della persona, 3 azioni (Read, Edit, Bash), finisce con end_turn
write('interactive', builder({ id: 'int' })
  .human('Please tidy the invoice module and keep the public names.')
  .tool('Read', { file_path: CWD + '/src/invoice.js' }, 'tu1').result('tu1', 'function totalOfInvoice() { return 1; }')
  .tool('Edit', { file_path: CWD + '/src/invoice.js', old_string: 'return 1;', new_string: 'return 2;' }, 'tu2').result('tu2', 'The file has been updated.')
  .say('Done with the invoice module tidy-up.')
  .human('Now run the formatting script once please.')
  .tool('Bash', { command: 'node scripts/format.js' }, 'tu3').result('tu3', 'formatted 3 files without trouble')
  .say('Formatting finished and nothing else changed.'));

// 2. a script: entrypoint sdk-ts, promptSource sdk
write('scripted', builder({ id: 'sdk', entrypoint: 'sdk-ts' })
  .human('Summarise the changelog for release notes.', { promptSource: 'sdk' })
  .say('Release notes drafted for the changelog entries.'));

// 3. pianificata: una riga con turnOrigin scheduled
write('scheduled', builder({ id: 'sch' })
  .user('Check the nightly build status.', { turnOrigin: 'scheduled' })
  .tool('Bash', { command: 'node scripts/status.js' }, 'ts1').result('ts1', 'nightly build is green today')
  .say('The nightly build is green.'));

// 4. tipo /loop: ScheduleWakeup e un turno auto_continuation
write('loop', builder({ id: 'lp' })
  .human('Keep watching the queue and report each hour.')
  .tool('ScheduleWakeup', { delaySeconds: 3600, reason: 'check the queue again later' }, 'tl1').result('tl1', 'wakeup scheduled for later today')
  .say('I will look again in an hour.')
  .user('Continue the watch on the queue.', { turnOrigin: 'auto_continuation' })
  .say('The queue is still empty at this hour.'));

// 5. Cowork 2.1.217: entrypoint local-agent, senza i campi 2.1.3xx
write('cowork', builder({ id: 'cw', version: '2.1.217', entrypoint: 'local-agent' })
  .human('Draft the agenda for the planning meeting.')
  .tool('Write', { file_path: CWD + '/agenda.txt', content: 'plain agenda without boxes' }, 'tc1').result('tc1', 'File created successfully.')
  .say('The agenda for the planning meeting is ready.'));

// 6. un team: 5 sottoagenti (verifier, reviewer, Explore, un fork general-purpose, un tipo con spazi), 2 team
{
  const main = builder({ id: 'team' }).human('Review the three modules in parallel and verify them.')
    .tool('Agent', { subagent_type: 'verifier', description: 'check', prompt: 'verify module one in full' }, 'ta1')
    .tool('Agent', { subagent_type: 'reviewer', description: 'check', prompt: 'review module two in full' }, 'ta2')
    .say('All the helpers have been launched.');
  const sub = (id, type, from, to, extra = {}, first = null, tools = 1) => {
    const b = builder({ id: 'sub' + id, sidechain: true, entrypoint: null }).at(from);
    if (first) b.raw(first);
    b.user('Do your part of the work on the assigned module.');
    for (let i = 0; i < tools; i++) b.tool('Read', { file_path: CWD + '/src/m' + id + '.js' }, 'ts' + id + i).result('ts' + id + i, 'module body placeholder');
    b.at(to - 2).say('My part is done.');
    return { id, b, meta: { agentType: type, description: '', toolUseId: 'ta' + id, ...extra } };
  };
  write('team', main, [
    sub('a1', 'verifier', 10, 40, {}, null, 2),
    sub('b2', 'reviewer', 20, 50, { teamName: 'alpha-team' }),
    sub('c3', 'Explore', 70, 80, { teamName: 'beta-team' }),
    sub('d4', 'general-purpose', 30, 36, { isFork: true }, { type: 'fork-context-ref', agentId: 'd4', parentSessionId: 'fx-team', parentLastUuid: 'u0001-team', contextLength: 9 }),
    sub('e5', 'secret agent x', 110, 120, { teamName: 'alpha-team' }),
  ]);
}

// 7. un piano con caselle: Write (4 caselle, 1 spuntata), Read, Edit e MultiEdit che ne spuntano due, TodoWrite
write('plan', builder({ id: 'pl' })
  .human('Work through the plan and tick the boxes.')
  .tool('Write', { file_path: CWD + '/docs/plan.md', content: '# Plan\n- [ ] alpha step\n- [ ] beta step\n- [ ] gamma step\n- [x] delta step\n' }, 'tp1').result('tp1', 'File created successfully.')
  .tool('Read', { file_path: CWD + '/docs/plan.md' }, 'tp2').result('tp2', '     1\t# Plan\n     2\t- [ ] alpha step\n     3\t- [ ] beta step\n     4\t- [ ] gamma step\n     5\t- [x] delta step\n')
  .tool('Read', { file_path: CWD + '/README.md' }, 'tp3').result('tp3', '     1\t# Readme\n     2\t- [ ] lonely box\n')
  .tool('TodoWrite', { todos: [{ content: 'first thing', status: 'pending' }] }, 'tp4').result('tp4', 'Todos updated.')
  .tool('Edit', { file_path: CWD + '/docs/plan.md', old_string: '- [ ] alpha step', new_string: '- [x] alpha step' }, 'tp5').result('tp5', 'The file has been updated.')
  .tool('MultiEdit', { file_path: CWD + '/docs/plan.md', edits: [{ old_string: '- [ ] beta step', new_string: '- [x] beta step' }] }, 'tp6').result('tp6', 'Edits applied.')
  .say('Two boxes of the plan are ticked now.'));

// 7b. una lista di cose senza piano e solo la bacheca (TaskCreate), nessun file .md
write('board', builder({ id: 'bd' })
  .human('Keep a board of the steps.')
  .tool('TaskCreate', { subject: 'step one', description: 'first' }, 'tb1').result('tb1', 'Task created.')
  .say('The board is ready for the steps.'));

// 8. cicli di correzione: test rotto, modifica, test di nuovo (1); lint rotto, senza modifica, lint di nuovo (no), modifica, lint ok (2)
write('fixcycle', builder({ id: 'fx' })
  .human('Make the tests and the lint pass.')
  .tool('Edit', { file_path: CWD + '/src/a.js', old_string: 'x', new_string: 'y' }, 'tf0').result('tf0', 'The file has been updated.')
  .tool('Bash', { command: 'npm test' }, 'tf1').result('tf1', 'FAIL src/a.test.js\n2 failed, 5 passed', true)
  .tool('Edit', { file_path: CWD + '/src/a.js', old_string: 'y', new_string: 'z' }, 'tf2').result('tf2', 'The file has been updated.')
  .tool('Bash', { command: 'npm test' }, 'tf3').result('tf3', 'all 7 tests passed in this run')
  .say('The tests pass again now.')
  .human('And the lint too, please.')
  .tool('Bash', { command: 'npm run lint' }, 'tf4').result('tf4', 'error: unexpected token in the file', true)
  .tool('Bash', { command: 'npm run lint' }, 'tf5').result('tf5', 'error: unexpected token in the file', true)
  .tool('Edit', { file_path: CWD + '/src/a.js', old_string: 'z', new_string: 'w' }, 'tf6').result('tf6', 'The file has been updated.')
  .tool('Bash', { command: 'npm run lint' }, 'tf7').result('tf7', 'lint is clean everywhere')
  .say('Lint is clean and the tests pass.'));

// 9. i finali
write('end-finished', builder({ id: 'e1' }).human('Say hello to the team.').say('Hello to the whole team from me.'));
write('end-api-error', builder({ id: 'e2' }).human('Say hello to the team.')
  .assistant([{ type: 'text', text: 'API Error: the service is overloaded right now' }], 'stop_sequence', { isApiErrorMessage: true }));
write('end-interrupted', builder({ id: 'e3' }).human('Start a long job on the data.')
  .tool('Bash', { command: 'node scripts/long.js' }, 'te1')
  .result('te1', 'partial output of the long job')
  .user([{ type: 'text', text: '[Request interrupted by user for tool use]' }]));
write('end-hook', builder({ id: 'e4' }).human('Finish the report on the work done.')
  .attach('hook_stopped_continuation', { hookName: 'Stop', command: 'check.sh' })
  .system('stop_hook_summary', { hookCount: 1, hookInfos: [{ command: 'check.sh' }], hookErrors: [], preventedContinuation: false, stopReason: '' })
  .say('The report is finished and sent.')
  .system('stop_hook_summary', { hookCount: 1, hookInfos: [{ command: 'check.sh' }], hookErrors: [], preventedContinuation: true, stopReason: 'tests are missing' }));
write('end-open', builder({ id: 'e5' }).human('Run the slow job for me.')
  .tool('Bash', { command: 'node scripts/slow.js' }, 'te5').result('te5', 'slow job started and running'));

// 10. versione vecchia: niente turnOrigin, niente stop_reason, niente hook
write('old', builder({ id: 'old', version: '1.0.40', entrypoint: null, stop: false })
  .human('Rename the helper in the utils file.')
  .tool('Edit', { file_path: CWD + '/src/utils.js', old_string: 'oldName', new_string: 'newName' }, 'to1').result('to1', 'The file has been updated.')
  .say('The helper has been renamed in the utils file.'));

// 11. ripresa e compattazione: righe ripetute con lo stesso uuid e lo stesso id di strumento, un riassunto di compattazione
{
  const b = builder({ id: 'res' }).human('Continue the refactor of the parser.');
  b.tool('Read', { file_path: CWD + '/src/parser.js' }, 'tr1').result('tr1', 'parser body placeholder text');
  const copy = b.lines.slice(0);        // la ripresa riscrive le stesse righe (stessi uuid)
  b.system('compact_boundary', { compactMetadata: { trigger: 'auto', preTokens: 1000 } })
    .user('This session is being continued from a previous conversation summary.', { isCompactSummary: true });
  for (const l of copy) b.raw(l);
  b.say('The parser refactor goes on after the resume.');
  write('resumed', b);
}

// 12. una riga guasta con una stringa che sembra un segreto
write('malformed', builder({ id: 'mal' }).human('Say hello once more to everybody.')
  .raw('{"type":"user","message":{"content":"SECRET-TOKEN-ABCDEF-123456')
  .say('Hello once more to everybody here.'));

console.log('fixture scritte in', OUT);
