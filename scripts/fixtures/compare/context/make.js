#!/usr/bin/env node
'use strict';
// Rigenera le fixture sintetiche dello strato CONTEXT dell'impronta (2.21, K1): file di memoria dentro e fuori del
// progetto, chiamate Skill, cambi di forma della richiesta, compattazioni, una sessione ripresa, il riempimento della
// finestra, una sessione Cowork 2.1.217. Testi inventati; nessun dato vero. Il costruttore è quello del pacco
// (src/core/parcel/synth.js), le fixture del pacco in scripts/fixtures/parcel/ si leggono dalle prove e non si toccano.
//   node scripts/fixtures/compare/context/make.js

const fs = require('fs');
const path = require('path');
const { Synth, fake } = require('../../../../src/core/parcel/synth');
const ws = require('../../../../src/core/parcel/wire-synth');

const OUT = __dirname;
const TRUTH = { en: 4, it: 3.3, code: 2.7, json: 2.3, b64: 1.5 };
const T0 = Date.parse('2026-12-01T09:00:00Z');
const write = (name, lines) => fs.writeFileSync(path.join(OUT, name + '.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
const save = (name, s, extra = {}) => {
  write(name, s.lines);
  fs.writeFileSync(path.join(OUT, name + '.expect.json'), JSON.stringify({ calls: s.truthCalls.length, totals: s.truthCalls.map(c => c.total), ...extra }, null, 1) + '\n');
};
// una chiamata semplice con uno strumento e il suo risultato
const step = (s, name = 'Read', input = { file_path: '/work/demo/src/a.js' }, text = fake('code', 1200)) => { const ids = s.call([{ tool: name, input }]); s.results([{ id: ids[0], text }]); return ids[0]; };

// ---- 1. memoria, POSIX: dentro il progetto, utente, memoria automatica, locale, altro, senza intestazione
{
  const s = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'ctx-memory', cwd: '/work/demo' });
  s.prompt('Fix the slow report query and add a test for it.');
  s.attach('instructions', 'Contents of /work/demo/CLAUDE.md (project instructions, checked into the codebase):\n\nKeep queries parameterised.\nAdd an index for every new filter.');
  s.attach('instructions', 'Contents of /home/u/.claude/CLAUDE.md (user\'s private global instructions for all projects):\n\nAnswer in short sentences.');
  s.attach('memory', 'Contents of /home/u/.claude/projects/-work-demo/memory/MEMORY.md:\n\n- index of remembered facts about the demo project');
  s.attach('memory', 'Contents of /home/u/.claude/projects/-work-demo/memory/alice-preferences.md:\n\nAlice likes tables with sorted columns.\nShe dislikes pastel colours.\nPrefers weekly summaries.');
  s.attach('nested_memory', 'Contents of /work/demo/src/CLAUDE.md:\n\nModules in src export one function each.');
  s.attach('memory', 'Contents of /work/demo/CLAUDE.local.md (user\'s private project instructions, not checked in):\n\nMy local database is on port 5433.');
  s.attach('memory', 'Contents of /elsewhere/team/CLAUDE.local.md:\n\nTeam sandbox notes for the nightly job.');
  s.attach('memory', 'Contents of /opt/shared/CLAUDE.md:\n\nShared conventions for every repository.');
  s.attach('instructions', 'Plain rules that arrive without any header line.');
  // più file in un testo solo (come il contesto claudeMd), con la chiusura del promemoria in fondo
  s.attach('instructions', '<system-reminder>\nContents of /work/demo/docs/CLAUDE.md:\n\nDocs are written in plain English.\n\nContents of /work/demo/sub/CLAUDE.md:\n\nSub folder rules.\n</system-reminder>');
  s.attach('skill_listing', fake('en', 4000));
  s.attach('deferred_tools_delta', 'The following deferred tools are now available via ToolSearch:\nmcp__wiki__search\nmcp__wiki__read');
  step(s);
  const d = s.attach('deferred_tools_delta', 'ignored');
  d.attachment = { type: 'deferred_tools_delta', addedNames: ['mcp__wiki__read', 'mcp__docs__find'] };
  step(s);
  // lo stesso file di nuovo: due invii
  s.attach('nested_memory', 'Contents of /work/demo/CLAUDE.md:\n\nKeep queries parameterised.\nAdd an index for every new filter.');
  step(s);
  s.call([{ text: 'The report query is fast now and the test passes.' }]);
  save('memory-posix', s);
}

// ---- 2. memoria, Windows: maiuscole diverse, utente, memoria automatica, altro disco
{
  const s = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'ctx-memory-win', cwd: 'C:\\work\\demo' });
  s.prompt('Rename the helper and update its callers.');
  s.attach('instructions', 'Contents of C:\\work\\demo\\CLAUDE.md (project instructions, checked into the codebase):\n\nUse tabs, never spaces.');
  s.attach('nested_memory', 'Contents of c:\\Work\\Demo\\docs\\CLAUDE.md:\n\nDocs folder notes.');
  s.attach('instructions', 'Contents of C:\\Users\\u\\.claude\\CLAUDE.md:\n\nUser level preferences, kept short.');
  s.attach('memory', 'Contents of C:\\Users\\u\\.claude\\projects\\C--work-demo\\memory\\carol-notes.md:\n\nCarol reviews on Fridays.');
  s.attach('memory', 'Contents of D:\\other\\CLAUDE.md:\n\nSomething on another drive.');
  step(s, 'Read', { file_path: 'C:\\work\\demo\\src\\a.js' });
  s.call([{ text: 'Renamed.' }]);
  save('memory-win', s);
}

// ---- 3. Skill: note, sconosciute, di un plugin, con errore, col vecchio campo command; un fork che copia una chiamata Skill
{
  const lead = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'ctx-skills', cwd: '/work/demo' });
  lead.prompt('Ship the release and run the linter first.');
  lead.attach('skill_listing', fake('en', 4000));
  const skill = (input, err = false) => { const ids = lead.call([{ tool: 'Skill', input }]); lead.results([{ id: ids[0], text: err ? 'The skill failed to load.' : 'Launching skill.', error: err }]); };
  skill({ skill: 'deploy' });
  skill({ skill: 'deploy', args: 'prod --token=hunter2-hunter2' });
  skill({ skill: 'toolkit:lint' });
  skill({ skill: 'acme-billing-q3' });
  skill({ skill: 'acme:ship' });
  skill({ skill: 'acme:broken' }, true);
  skill({ skill: 'do my taxes please' });
  skill({ command: '/deploy' });
  // l'ultima chiamata del capo: Agent, poi una Skill (la riga copiata in un fork è l'ultima dell'assistente: la Skill)
  const ids = lead.call([{ tool: 'Agent', input: { description: 'Lint the repo', prompt: fake('en', 400), subagent_type: 'general-purpose' } }, { tool: 'Skill', input: { skill: 'deploy' } }]);
  const sub = lead.spawn(ids[0], { agentId: 'k1a', type: 'general-purpose', prompt: fake('en', 400), fork: true });
  const t = sub.call([{ tool: 'Skill', input: { skill: 'toolkit:lint' } }]);
  sub.results([{ id: t[0], text: 'Launching skill.' }]);
  sub.call([{ text: 'Lint is clean.' }]);
  lead.results([{ id: ids[0], text: 'Lint is clean.', toolUseResult: { status: 'completed', agentId: 'k1a' } }, { id: ids[1], text: 'Launching skill.' }]);
  lead.call([{ text: 'Released.' }]);
  save('skills', lead);
  const dir = path.join(OUT, 'skills', 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  write('skills/subagents/agent-k1a', sub.lines);
  fs.writeFileSync(path.join(dir, 'agent-k1a.meta.json'), JSON.stringify(sub.meta) + '\n');
}

// ---- 4. forme della richiesta: A (2 chiamate), B (2: uno strumento differito in più), C (3: il prompt di sistema cambia)
{
  const s = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'ctx-shapes', cwd: '/work/demo' });
  const A = ws.makeShape(12000, {});
  const B = ws.makeShape(12000, { deferred: ['mcp__wiki__search'] });
  const C = ws.makeShape(12000, { deferred: ['mcp__wiki__search'], titled: true });
  s.prompt('Walk through the modules and summarise them.');
  // la cache scritta subito dopo un cambio di forma: 1200 token dopo B, 8000 dopo C (gli altri crescono di poco)
  const patch = (k, cw) => {
    const id = s.truthCalls[k].id, o = s.lines.find(l => l.type === 'assistant' && l.message.id === id), u = o.message.usage;
    const total = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens;
    u.cache_creation_input_tokens = cw; u.cache_read_input_tokens = total - cw - u.input_tokens;
  };
  for (let k = 0; k < 6; k++) {
    if (k === 2) s.attach('deferred_tools_delta', 'The following deferred tools are now available via ToolSearch:\nmcp__wiki__search');
    step(s, 'Read', { file_path: '/work/demo/src/m' + k + '.js' }, fake('code', 1500));
    if (k === 2) patch(2, 1200);
    if (k === 4) patch(4, 8000);
  }
  s.call([{ text: 'Summary written.' }]);
  s.lines = s.wire({ shape: A, shapeAt: k => (k < 2 ? A : k < 4 ? B : C) }).lines;
  save('shapes', s);
}

// ---- 5. compattazioni: una automatica (150000 token prima) e una manuale (90000), chiamate a distanza di 10 minuti
{
  const s = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'ctx-compactions', cwd: '/work/demo' });
  s.prompt('Migrate every module to the new logger.');
  for (let k = 0; k < 3; k++) { s.tick(600000); step(s, 'Read', { file_path: '/work/demo/src/m' + k + '.js' }, fake('code', 3000)); }
  s.compact(fake('en', 800), 150000);
  s.prompt('Continue with the remaining modules.');
  for (let k = 3; k < 5; k++) { s.tick(600000); step(s, 'Read', { file_path: '/work/demo/src/m' + k + '.js' }, fake('code', 3000)); }
  s.compact(fake('en', 800), 90000);
  s.lines[s.lines.length - 2].compactMetadata.trigger = 'manual';
  s.prompt('And finish the tests.');
  s.tick(600000); step(s, 'Read', { file_path: '/work/demo/test/t.js' }, fake('code', 3000));
  s.tick(600000); s.call([{ text: 'All modules are migrated.' }]);
  save('compactions', s);
}

// ---- 6. finestra: con [1m] nel nome il limite è noto; senza, un contesto oltre i 200k lo fa dedurre da 1M
{
  const a = new Synth({ truth: TRUTH, fixed: 20000, t0: T0, sid: 'ctx-fill-1m', cwd: '/work/demo', model: 'claude-opus-5-5[1m]' });
  a.prompt('Read the big file and tell me what it does.');
  step(a, 'Read', { file_path: '/work/demo/big.js' }, fake('code', 60000));
  a.call([{ thinking: 300 }, { text: 'It parses the config.' }]);
  // l'output di ogni chiamata a numeri tondi: 100 token (nessun pensiero) e 400 (300 di pensiero)
  const setOut = (k, out, think) => { const o = a.lines.find(l => l.type === 'assistant' && l.message.id === a.truthCalls[k].id).message.usage; o.output_tokens = out; o.output_tokens_details = { thinking_tokens: think }; };
  setOut(0, 100, 0); setOut(1, 400, 300);
  save('fill-1m', a);
  const b = new Synth({ truth: TRUTH, fixed: 230000, t0: T0, sid: 'ctx-fill-big', cwd: '/work/demo', model: 'claude-sonnet-5-5' });
  b.prompt('Read the big file and tell me what it does.');
  step(b, 'Read', { file_path: '/work/demo/big.js' }, fake('code', 6000));
  b.call([{ text: 'It parses the config.' }]);
  save('fill-big', b);
}

// ---- 7. una sessione ripresa: in testa le righe di una sessione più vecchia (altro sessionId), poi quelle nuove
{
  const old = new Synth({ truth: TRUTH, fixed: 12000, t0: T0 - 86400000, sid: 'ctx-old', cwd: '/work/demo' });
  old.prompt('Start the refactor of the parser.');
  let ids = old.call([{ tool: 'Skill', input: { skill: 'deploy' } }]);
  old.results([{ id: ids[0], text: 'Launching skill.' }]);
  step(old);
  old.compact(fake('en', 600), 60000);
  const s = new Synth({ truth: TRUTH, fixed: 12000, t0: T0, sid: 'resumed', cwd: '/work/demo' });
  s.prompt('Continue the parser refactor.');
  ids = s.call([{ tool: 'Skill', input: { skill: 'deploy' } }]);
  s.results([{ id: ids[0], text: 'Launching skill.' }]);
  step(s);
  s.compact(fake('en', 600), 70000);
  s.lines[s.lines.length - 2].compactMetadata.trigger = 'manual';
  s.prompt('Now the lexer.');
  s.call([{ text: 'Done.' }]);
  write('resumed', old.lines.concat(s.lines));
  fs.writeFileSync(path.join(OUT, 'resumed.expect.json'), JSON.stringify({ calls: s.truthCalls.length }, null, 1) + '\n');
}

// ---- 8. Cowork 2.1.217: niente rendered, niente pensiero misurato, niente forme; la memoria come attachment.content
{
  const s = new Synth({ truth: TRUTH, fixed: 15000, t0: T0, sid: 'ctx-cowork', cwd: '/sessions/calm-test-curie', entrypoint: 'local-agent', modern: false, version: '2.1.217' });
  s.prompt('Riassumi i documenti della cartella.');
  s.attach('memory', 'Contents of /sessions/calm-test-curie/CLAUDE.md:\n\nPreferenze di prova: risposte brevi, tabelle ordinate.');
  s.attach('skill_listing', fake('it', 1500));
  step(s, 'Read', { file_path: '/sessions/calm-test-curie/mnt/docs/a.md' }, fake('it', 4000));
  s.compact(fake('it', 500), 0);
  delete s.lines[s.lines.length - 2].compactMetadata.trigger; delete s.lines[s.lines.length - 2].compactMetadata.preTokens;
  s.prompt('Ora una tabella.');
  s.call([{ text: fake('it', 600) }]);
  save('cowork-217', s);
}
console.log('fixture del contesto scritte in ' + OUT);
