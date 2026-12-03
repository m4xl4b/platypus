#!/usr/bin/env node
'use strict';
// Rigenera le fixture sintetiche del pacco (2.19, C0): ogni caso di docs/plans/transcript-anatomy.md in un file
// JSONL piccolo, con accanto <nome>.expect.json (quello che le prove di scripts/unit-parcel.js si aspettano).
// La forma è quella delle sessioni vere viste in C0 (righe record, rendered, pensiero misurato, righe tenute dopo una
// compattazione, fork con fork-context-ref, sottoagenti in background); la sessione Cowork è della versione prima.
// Nessun dato vero: testi finti di src/core/parcel/synth.js, numeri veri per costruzione.
//   node scripts/fixtures/parcel/make.js

const fs = require('fs');
const path = require('path');
const { Synth, fake } = require('../../../src/core/parcel/synth');

const OUT = __dirname;
const TRUTH = { en: 4, it: 3.3, code: 2.7, json: 2.3, b64: 1.5 };
const T0 = Date.parse('2026-11-20T09:00:00Z');
const save = (name, s, extra = {}) => {
  fs.writeFileSync(path.join(OUT, name + '.jsonl'), s.lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, name + '.expect.json'), JSON.stringify({ calls: s.truthCalls.length, fixed: s.fixed, ...extra }, null, 1) + '\n');
};

// 1. un giro di strumenti, con chiamate parallele, un'immagine, un errore di uno strumento e il contesto di Platypus
{
  const s = new Synth({ truth: TRUTH, fixed: 14000, t0: T0, sid: 'fixture-tool-loop' });
  s.prompt('Find why the build fails and fix it.');
  s.attach('hook_additional_context', ['Platypus: the build failed three times today on the same file.']);
  // righe che restano nel transcript e non partono (C0): pesano, ma non devono entrare nel pacco
  s.record('prompt_snapshot', { systemPrompt: [fake('en', 30000)], reminderFold: true });
  s.record('deferred_tools_record', { entries: [fake('json', 4000)] });
  let ids = s.call([{ thinking: 300 }, { text: 'Reading the build log and the config in parallel.' }, { tool: 'Bash', input: { command: 'npm run build' } }, { tool: 'Read', input: { file_path: '/work/demo/build.config.js' } }]);
  s.results([{ id: ids[0], text: fake('en', 2400), error: true }, { id: ids[1], text: fake('code', 3000) }]);
  s.record('async_hook_response', { hookName: 'PostToolUse', stdout: fake('json', 6000) });
  ids = s.call([{ thinking: 120 }, { tool: 'Read', input: { file_path: '/work/demo/screenshot.png' } }]);
  s.results([{ id: ids[0], text: '', images: 1 }]);
  ids = s.call([{ thinking: 150 }, { tool: 'Edit', input: { file_path: '/work/demo/build.config.js', old_string: 'a', new_string: 'b' } }]);
  s.results([{ id: ids[0], text: fake('en', 200) }]);
  ids = s.call([{ tool: 'Bash', input: { command: 'npm run build' } }]);
  s.results([{ id: ids[0], text: fake('en', 1800) }]);
  s.call([{ text: 'The build passes now.' }]);
  save('tool-loop', s, { thinking: null });
}
// 2. una compattazione e un comando messo in coda mentre l'agente lavora
{
  const s = new Synth({ truth: TRUTH, fixed: 16000, t0: T0, sid: 'fixture-compaction' });
  s.prompt('Refactor the storage module.');
  let ids;
  for (let i = 0; i < 6; i++) {
    ids = s.call([{ thinking: 200 }, { tool: 'Read', input: { file_path: '/work/demo/src/store' + i + '.js' } }]);
    s.results([{ id: ids[0], text: fake('code', 6000) }]);
  }
  s.attach('queued_command', 'also keep the old API working');
  s.call([{ text: 'Refactor done; the old API still works.' }]);
  s.compact(fake('en', 2400), 0, { keep: 3 });
  s.prompt('Now write the changelog entry.');
  ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/CHANGELOG.md' } }]);
  s.results([{ id: ids[0], text: fake('en', 3000) }]);
  s.call([{ text: 'Changelog updated.' }]);
  save('compaction', s, { compactAt: 8 });
}
// 3. il pensiero dei turni precedenti tolto dall'API a un nuovo prompt
{
  const s = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'fixture-thinking-stripped', thinking: 'stripped' });
  for (let turn = 0; turn < 3; turn++) {
    s.prompt(turn === 1 ? 'Ora spiegami il risultato in italiano, per favore, con calma.' : 'Next step of the analysis, please continue.');
    const ids = s.call([{ thinking: 900 }, { tool: 'Grep', input: { pattern: 'TODO' } }]);
    s.results([{ id: ids[0], text: fake('en', 1600) }]);
    s.call([{ thinking: 400 }, { text: fake(turn === 1 ? 'it' : 'en', 600) }]);
  }
  save('thinking-stripped', s, { thinking: 'stripped' });
}
// 4. una conversazione riavvolta: il ramo abbandonato resta nel file ma non parte più
{
  const s = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'fixture-rewind' });
  const p = s.prompt('Write a migration for the users table.');
  const ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/db/schema.sql' } }]);
  s.results([{ id: ids[0], text: fake('code', 8000) }]);
  s.call([{ text: 'Here is the migration.' }]);
  s.rewind(p.uuid);
  s.prompt('Actually, just list the tables.');
  s.call([{ text: 'users, orders, items.' }]);
  save('rewind', s);
}
// 5. un capo che manda tre lettere (due sottoagenti nuovi e un fork) e riceve tre risposte sottili; il secondo lavora
//    in background: la chiamata Agent torna con una ricevuta, la lettera vera arriva dopo (<task-notification>)
{
  const lead = new Synth({ truth: TRUTH, fixed: 16000, t0: T0, sid: 'fixture-team' });
  lead.prompt('Review the three modules in parallel.');
  const ids = lead.call([{ thinking: 200 }, { tool: 'Agent', input: { description: 'Review parser', prompt: fake('en', 900), subagent_type: 'reviewer' } }, { tool: 'Agent', input: { description: 'Review export', prompt: fake('en', 700), subagent_type: 'reviewer' } }, { tool: 'Agent', input: { description: 'Check tests', prompt: fake('en', 300) } }]);
  const subs = [
    lead.spawn(ids[0], { agentId: 'f1a', type: 'reviewer', prompt: fake('en', 900) }),
    lead.spawn(ids[1], { agentId: 'f2b', type: 'reviewer', prompt: fake('en', 700) }),
    lead.spawn(ids[2], { agentId: 'f3c', prompt: fake('en', 300), fork: true }),
  ];
  for (const sub of subs) {
    const t = sub.call([{ tool: 'Read', input: { file_path: '/work/demo/src/module.js' } }]);
    sub.results([{ id: t[0], text: fake('code', 9000) }]);
    sub.call([{ text: fake('en', 500) }]);
  }
  lead.results(subs.map((sub, i) => i === 1
    ? { id: ids[i], text: 'Async agent launched.', toolUseResult: { isAsync: true, status: 'async_launched', agentId: sub.agentId } }
    : { id: ids[i], text: fake('en', 500), toolUseResult: { status: 'completed', agentId: sub.agentId } }));
  lead.call([{ text: 'Two reviews are in; waiting for the third.' }]);
  lead.notify(ids[1], subs[1].agentId, fake('en', 600));
  lead.call([{ text: 'All three reviews are in.' }]);
  save('team', lead, { letters: 3 });
  const dir = path.join(OUT, 'team', 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  for (const sub of subs) {
    fs.writeFileSync(path.join(dir, 'agent-' + sub.agentId + '.jsonl'), sub.lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'agent-' + sub.agentId + '.meta.json'), JSON.stringify(sub.meta) + '\n');
  }
}
// 6. una sessione Cowork locale (C8): le stesse righe, entrypoint local-agent, cwd nella macchina virtuale, e la memoria
//    nella cartella .claude della sessione (qui _claude, come nelle altre fixture di Cowork)
{
  const s = new Synth({ truth: TRUTH, fixed: 15000, t0: T0, sid: 'fixture-cowork', cwd: '/sessions/calm-test-curie', entrypoint: 'local-agent', modern: false, version: '2.1.217' });
  s.prompt('Riassumi i tre documenti della cartella e prepara una tabella.');
  let ids = s.call([{ thinking: 250 }, { tool: 'Read', input: { file_path: '/sessions/calm-test-curie/mnt/docs/a.md' } }]);
  s.results([{ id: ids[0], text: fake('it', 7000) }]);
  ids = s.call([{ thinking: 150 }, { tool: 'Read', input: { file_path: '/sessions/calm-test-curie/mnt/docs/b.md' } }]);
  s.results([{ id: ids[0], text: fake('it', 5000) }]);
  s.call([{ text: fake('it', 900) }]);
  const home = path.join(OUT, 'cowork', 'local-agent-mode-sessions', 'a', 'b', 'local_1', '_claude');
  fs.mkdirSync(path.join(home, 'projects', '-sessions-calm-test-curie'), { recursive: true });
  fs.writeFileSync(path.join(home, 'projects', '-sessions-calm-test-curie', 'fixture-cowork.jsonl'), s.lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  fs.writeFileSync(path.join(home, 'CLAUDE.md'), '# Preferenze\n\n' + fake('it', 1800) + '\n');
  fs.writeFileSync(path.join(OUT, 'cowork', 'expect.json'), JSON.stringify({ calls: s.truthCalls.length, fixed: s.fixed }, null, 1) + '\n');
}
// 7. la richiesta sul filo (2.19.1, K5): un progetto con fork, fratelli, ripresa e blob persi (wire-make.js)
require('./wire-make').make(OUT);
console.log('fixture del pacco scritte in ' + OUT);
