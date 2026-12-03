'use strict';
// Il pacco nella demo (2.19, C10): transcript finti (synth.js) scritti nella cartella dei dati di Platypus, mai in
// quella di Claude Code, per due sessioni della demo:
//   la prima: una compattazione, un Read pesante che paga l'affitto per 30 chiamate, il contesto di Platypus;
//   la seconda: un capo che manda tre lettere ai suoi sottoagenti (gli stessi della demo) e riceve tre risposte sottili.
// Si scrivono all'avvio della demo e si cancellano quando si ferma.
// Dalla 2.19.1 (K5–K6) la prima sessione ha anche la richiesta sul filo, come Claude Code 2.1.3xx: gli strumenti di tre
// server MCP finti (nomi generici) oltre a quelli nativi, e alcune chiamate senza un messaggio (un blob perso), così la
// vista mostra sia la divisione esatta sia quella stimata.

const fs = require('fs');
const path = require('path');
const { Synth, fake } = require('./synth');

const TRUTH = { en: 3.7, it: 3.1, code: 2.8, json: 2.4, b64: 1.6 };
// i server MCP finti della demo: nomi generici, nessun servizio vero
const DEMO_MCP = { docs: ['search', 'fetch_page'], tracker: ['list_issues', 'get_issue', 'create_issue', 'update_issue'], calendar: ['list_events'] };
// la chiamata della prima sessione i cui messaggi nuovi si perdono: non esatte da lì fino alla compattazione
const DEMO_LOST = 31;

function write(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
}

// dir: la cartella della demo; a: { sid, cwd }; d: { sid, cwd, subs: [{ id, type, desc }] }. Restituisce { sid → { main, cwd } }
// La prima sessione con tempi veri (2.19.1, K1): 20-60 s fra le chiamate, una pausa di 42 minuti prima del secondo
// prompt (la cache scade), 8 minuti prima della compattazione, l'ultima chiamata un minuto e mezzo fa.
const gap = i => 20000 + ((i * 7919) % 41) * 1000;

function sessionA(a, t0) {
  const s = new Synth({ truth: TRUTH, fixed: 17500, model: 'claude-opus-5-5', t0, sid: a.sid, cwd: a.cwd });
  let n = 0;
  const call = blocks => { s.tick(gap(n++)); return s.call(blocks); };
  s.prompt('Refactor the login so sessions survive a server restart, and keep the old tokens valid.');
  s.attach('hook_additional_context', ['Platypus: in this project npm run test:e2e failed 3 times this week on the same timeout; run it alone before the whole suite.']);
  let ids = call([{ thinking: 600 }, { text: 'Reading the session store and the lockfile first.' }, { tool: 'Read', input: { file_path: a.cwd + '/src/auth/session.ts' } }]);
  s.results([{ id: ids[0], text: fake('code', 14000) }]);
  ids = call([{ thinking: 250 }, { tool: 'Read', input: { file_path: a.cwd + '/package-lock.json' } }]);
  s.results([{ id: ids[0], text: fake('json', 96000) }]); // il Read pesante: un lockfile intero
  for (let i = 0; i < 30; i++) {
    const tool = i % 3 === 0 ? { tool: 'Bash', input: { command: 'npm test -- auth' } } : i % 3 === 1 ? { tool: 'Grep', input: { pattern: 'refreshToken' } } : { tool: 'Edit', input: { file_path: a.cwd + '/src/auth/refresh.ts', old_string: 'x', new_string: 'y' } };
    ids = call([{ thinking: 120 + (i % 5) * 40 }, tool]);
    s.results([{ id: ids[0], text: fake(i % 3 === 0 ? 'en' : 'code', 900 + (i % 7) * 500) }]);
    if (i === 14) s.hidden(1200); // promemoria che il transcript non registra
  }
  call([{ thinking: 200 }, { text: 'Sessions now survive a restart; old tokens stay valid until they expire.' }]);
  s.tick(42 * 60000);
  s.prompt('Bene. Ora aggiorna anche la documentazione delle API di login, per favore.');
  s.attach('hook_additional_context', ['Platypus: docs/api/login.md was changed by ARCHITECT after you last read it.']);
  ids = call([{ thinking: 300 }, { tool: 'Read', input: { file_path: a.cwd + '/docs/api/login.md' } }]);
  s.results([{ id: ids[0], text: fake('en', 12000) }]);
  call([{ text: 'Documentazione aggiornata.' }]);
  s.tick(8 * 60000);
  s.compact(fake('en', 5200));
  s.prompt('Next: add a test for the logout everywhere flow.');
  ids = call([{ thinking: 200 }, { tool: 'Read', input: { file_path: a.cwd + '/test/logout.test.ts' } }]);
  s.results([{ id: ids[0], text: fake('code', 6000) }]);
  for (let i = 0; i < 6; i++) {
    ids = call([{ thinking: 150 }, { tool: 'Bash', input: { command: 'npm test -- logout' } }]);
    s.results([{ id: ids[0], text: fake('en', 1400) }]);
  }
  call([{ text: 'The logout-everywhere test passes.' }]);
  return s;
}

function buildDemo(dir, { a, d }) {
  const out = {};
  const now = Date.now();
  const t0 = now - 50 * 60000;
  if (a) {
    const span = sessionA(a, 1).t - 1; // quanto dura, per farla finire un minuto e mezzo fa (t0 = 0 vale "nessun t0")
    const s = sessionA(a, now - span - 90000);
    const main = path.join(dir, 'a', a.sid + '.jsonl');
    fs.mkdirSync(path.dirname(main), { recursive: true });
    write(main, s.wire({ servers: DEMO_MCP, drop: new Set([DEMO_LOST]), scratch: path.dirname(main) }).lines);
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
    // le risposte arrivano dopo che l'ultimo sottoagente ha finito: l'orologio del capo passa i loro (K4)
    lead.t = Math.max(lead.t, ...synths.map(sub => sub.t));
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

module.exports = { buildDemo, DEMO_MCP, DEMO_LOST };
