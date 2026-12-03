'use strict';
// Il pacco nella demo (2.19, C10): transcript finti (synth.js) scritti nella cartella dei dati di Platypus, mai in
// quella di Claude Code, per due sessioni della demo:
//   la prima: una compattazione, un Read pesante che paga l'affitto per 30 chiamate, il contesto di Platypus;
//   la seconda: un capo che manda tre lettere ai suoi sottoagenti (gli stessi della demo) e riceve tre risposte sottili.
// Si scrivono all'avvio della demo e si cancellano quando si ferma.

const fs = require('fs');
const path = require('path');
const { Synth, fake } = require('./synth');

const TRUTH = { en: 3.7, it: 3.1, code: 2.8, json: 2.4, b64: 1.6 };

function write(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
}

// dir: la cartella della demo; a: { sid, cwd }; d: { sid, cwd, subs: [{ id, type, desc }] }. Restituisce { sid → { main, cwd } }
function buildDemo(dir, { a, d }) {
  const out = {};
  const t0 = Date.now() - 50 * 60000;
  if (a) {
    const s = new Synth({ truth: TRUTH, fixed: 17500, model: 'claude-opus-5-5', t0, sid: a.sid, cwd: a.cwd });
    s.prompt('Refactor the login so sessions survive a server restart, and keep the old tokens valid.');
    s.attach('hook_additional_context', ['Platypus: in this project npm run test:e2e failed 3 times this week on the same timeout; run it alone before the whole suite.']);
    let ids = s.call([{ thinking: 600 }, { text: 'Reading the session store and the lockfile first.' }, { tool: 'Read', input: { file_path: a.cwd + '/src/auth/session.ts' } }]);
    s.results([{ id: ids[0], text: fake('code', 14000) }]);
    ids = s.call([{ thinking: 250 }, { tool: 'Read', input: { file_path: a.cwd + '/package-lock.json' } }]);
    s.results([{ id: ids[0], text: fake('json', 96000) }]); // il Read pesante: un lockfile intero
    for (let i = 0; i < 30; i++) {
      const tool = i % 3 === 0 ? { tool: 'Bash', input: { command: 'npm test -- auth' } } : i % 3 === 1 ? { tool: 'Grep', input: { pattern: 'refreshToken' } } : { tool: 'Edit', input: { file_path: a.cwd + '/src/auth/refresh.ts', old_string: 'x', new_string: 'y' } };
      ids = s.call([{ thinking: 120 + (i % 5) * 40 }, tool]);
      s.results([{ id: ids[0], text: fake(i % 3 === 0 ? 'en' : 'code', 900 + (i % 7) * 500) }]);
      if (i === 14) s.hidden(1200); // promemoria che il transcript non registra
    }
    s.call([{ thinking: 200 }, { text: 'Sessions now survive a restart; old tokens stay valid until they expire.' }]);
    s.prompt('Bene. Ora aggiorna anche la documentazione delle API di login, per favore.');
    s.attach('hook_additional_context', ['Platypus: docs/api/login.md was changed by ARCHITECT after you last read it.']);
    ids = s.call([{ thinking: 300 }, { tool: 'Read', input: { file_path: a.cwd + '/docs/api/login.md' } }]);
    s.results([{ id: ids[0], text: fake('en', 12000) }]);
    s.call([{ text: 'Documentazione aggiornata.' }]);
    s.compact(fake('en', 5200));
    s.prompt('Next: add a test for the logout everywhere flow.');
    ids = s.call([{ thinking: 200 }, { tool: 'Read', input: { file_path: a.cwd + '/test/logout.test.ts' } }]);
    s.results([{ id: ids[0], text: fake('code', 6000) }]);
    for (let i = 0; i < 6; i++) {
      ids = s.call([{ thinking: 150 }, { tool: 'Bash', input: { command: 'npm test -- logout' } }]);
      s.results([{ id: ids[0], text: fake('en', 1400) }]);
    }
    s.call([{ text: 'The logout-everywhere test passes.' }]);
    const main = path.join(dir, 'a', a.sid + '.jsonl');
    write(main, s.lines);
    out[a.sid] = { main, cwd: a.cwd };
  }
  if (d && d.subs && d.subs.length) {
    const lead = new Synth({ truth: TRUTH, fixed: 21000, model: 'claude-opus-5-5', t0, sid: d.sid, cwd: d.cwd });
    lead.prompt('Prepara il report trimestrale per il cliente: dati di vendita, benchmark e grafici.');
    const subs = d.subs.slice(0, 3);
    const ids = lead.call([{ thinking: 500 }, { text: 'Divido il lavoro in tre.' }, ...subs.map(x => ({ tool: 'Agent', input: { description: x.desc, prompt: fake('it', 1400 + Math.round(Math.random() * 800)), subagent_type: x.type } }))]);
    const synths = subs.map((x, i) => lead.spawn(ids[i], { agentId: x.id, type: x.type, description: x.desc, prompt: fake('it', 1400), fixed: 11000 }));
    synths.forEach((sub, i) => {
      for (let k = 0; k < 4 + i * 2; k++) {
        const t = sub.call([{ thinking: 150 }, { tool: k % 2 ? 'WebFetch' : 'Read', input: k % 2 ? { url: 'https://example.com/report-' + k } : { file_path: d.cwd + '/dati/q' + (k + 1) + '.csv' } }]);
        sub.results([{ id: t[0], text: fake(k % 2 ? 'en' : 'json', 9000 + k * 3000) }]);
      }
      sub.call([{ text: fake('it', 1600 + i * 300) }]); // la risposta: sottile
    });
    lead.results(synths.map((sub, i) => ({ id: ids[i], text: fake('it', 1600 + i * 300), toolUseResult: { status: 'completed', agentId: sub.agentId } })));
    lead.call([{ thinking: 300 }, { text: 'Il report è pronto.' }]);
    const main = path.join(dir, 'd', d.sid + '.jsonl');
    write(main, lead.lines);
    for (const sub of synths) {
      const f = path.join(dir, 'd', d.sid, 'subagents', 'agent-' + sub.agentId + '.jsonl');
      write(f, sub.lines);
      fs.writeFileSync(f.slice(0, -6) + '.meta.json', JSON.stringify(sub.meta));
    }
    out[d.sid] = { main, cwd: d.cwd };
  }
  return out;
}

module.exports = { buildDemo };
