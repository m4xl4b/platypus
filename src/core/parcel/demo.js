'use strict';
// Il pacco nella demo (2.19, C10): transcript finti (synth.js) scritti nella cartella dei dati di Platypus, mai in
// quella di Claude Code, per due sessioni della demo:
//   la prima: una compattazione, un Read pesante che paga l'affitto per 30 chiamate, il contesto di Platypus;
//   la seconda: un capo che manda una lettera a ciascuno dei suoi sottoagenti (gli stessi della demo) e riceve risposte sottili.
// Dalla 2.19.1 (K4) ogni sottoagente che l'ufficio della demo mostra (index.js demoParcelSubs) ha la sua lettera: una
// chiamata Agent di chi l'ha mandato (il capo o un altro sottoagente, come l'architetto della prima sessione con i suoi
// aiutanti) e il suo transcript in subagents/, così la posta del motore e quella dell'ufficio contano le stesse lettere.
// Si scrivono alla prima domanda sul pacco della demo e si cancellano quando si ferma.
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
// la chiamata (indice) in cui la demo carica uno strumento differito: la forma cambia, in coda (2.19.6)
const DEMO_LOAD = 12;

function write(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
}

// dir: la cartella della demo; a, d: { sid, cwd, subs: [{ id, type, desc, parent }] } (parent: 'main' o l'id di chi l'ha
// mandato; senza subs la prima sessione resta com'era). Restituisce { sid → { main, cwd } }
// La prima sessione con tempi veri (2.19.1, K1): 20-60 s fra le chiamate, una pausa di 42 minuti prima del secondo
// prompt (la cache scade), 8 minuti prima della compattazione, l'ultima chiamata un minuto e mezzo fa.
const gap = i => 20000 + ((i * 7919) % 41) * 1000;

// le lettere: boss (un Synth) manda kids con una chiamata Agent sola; ognuno lavora, manda a sua volta i suoi (da subs,
// per parent) e risponde; boss riprende dopo che l'ultimo ha finito. slow: 20-60 s fra le chiamate dei sottoagenti.
// Restituisce tutti i Synth dei sottoagenti, anche quelli mandati più in basso
function delegate(boss, kids, subs, { cwd, lang = 'it', slow = false, text = '', depth = 0 } = {}) {
  if (!kids.length) return [];
  const prompts = kids.map((x, i) => fake(lang, 1400 + i * 250));
  const ids = boss.call([{ thinking: 400 }, ...(text ? [{ text }] : []), ...kids.map((x, i) => ({ tool: 'Agent', input: { description: x.desc, prompt: prompts[i], subagent_type: x.type } }))]);
  const synths = kids.map((x, i) => boss.spawn(ids[i], { agentId: x.id, type: x.type, description: x.desc, prompt: prompts[i], fixed: 11000 }));
  const all = [];
  synths.forEach((sub, i) => {
    all.push(sub);
    const type = kids[i].type;
    for (let k = 0; k < 4 + (i % 3) * 2; k++) {
      if (slow) sub.tick(gap(i * 7 + k));
      const tool = type === 'test-runner' ? { tool: 'Bash', input: { command: 'npm test -- auth' } }
        : type === 'Explore' ? (k % 2 ? { tool: 'Grep', input: { pattern: 'token' } } : { tool: 'Read', input: { file_path: cwd + '/src/auth/m' + (k + 1) + '.ts' } })
        : k % 2 ? { tool: 'WebFetch', input: { url: 'https://example.com/report-' + k } } : { tool: 'Read', input: { file_path: cwd + '/dati/q' + (k + 1) + '.csv' } };
      const t = sub.call([{ thinking: 150 }, tool]);
      sub.results([{ id: t[0], text: fake(tool.tool === 'Read' && type !== 'Explore' ? 'json' : tool.tool === 'Read' ? 'code' : 'en', 9000 + k * 3000) }]);
    }
    // i suoi aiutanti (l'architetto e i suoi Explore): al massimo due livelli
    const mine = depth < 2 ? subs.filter(y => y.parent === kids[i].id) : [];
    if (mine.length) {
      if (slow) sub.tick(gap(i + 3));
      all.push(...delegate(sub, mine, subs, { cwd, lang, slow, depth: depth + 1 }));
    }
    if (slow) sub.tick(gap(i + 5));
    sub.call([{ text: fake(lang, 1600 + i * 300) }]); // la risposta: sottile
  });
  // le risposte arrivano dopo che l'ultimo sottoagente ha finito: l'orologio di chi le aspetta passa i loro (K4)
  boss.t = Math.max(boss.t, ...synths.map(sub => sub.t));
  boss.results(synths.map((sub, i) => ({ id: ids[i], text: fake(lang, 1600 + i * 300), toolUseResult: { status: 'completed', agentId: sub.agentId } })));
  return all;
}
// i sottoagenti mandati dal capo: parent 'main', o un parent che non è fra quelli passati
function fromLead(subs) { const ids = new Set(subs.map(x => x.id)); return subs.filter(x => !x.parent || x.parent === 'main' || !ids.has(x.parent)); }
function writeSubs(dir, sid, synths) {
  for (const sub of synths) {
    const f = path.join(dir, sid, 'subagents', 'agent-' + sub.agentId + '.jsonl');
    write(f, sub.lines);
    fs.writeFileSync(f.slice(0, -6) + '.meta.json', JSON.stringify(sub.meta));
  }
}

function sessionA(a, t0) {
  const s = new Synth({ truth: TRUTH, fixed: 17500, model: 'claude-opus-5-5', t0, sid: a.sid, cwd: a.cwd });
  let n = 0;
  const call = blocks => { s.tick(gap(n++)); return s.call(blocks); };
  s.prompt('Refactor the login so sessions survive a server restart, and keep the old tokens valid.');
  // gli allegati di sistema che Claude Code manda in un messaggio solo (2.19.6): l'ambiente e gli elenchi
  s.attach('environment', ['Working directory: ' + a.cwd + '\nPlatform: linux\nShell: bash']);
  s.attach('skill_listing', ['The following skills are available for use with the Skill tool:\n\n- review: ' + fake('en', 2400) + '\n\n- release: ' + fake('en', 1800)]);
  s.attach('agent_listing_delta', ['Available agent types for the Agent tool:\n- architect: ' + fake('en', 900)]);
  s.attach('mcp_instructions_delta', ['# MCP Server Instructions\n\nThe following MCP servers have provided instructions:\n\n## tracker\n' + fake('en', 1200)]);
  s.attach('deferred_tools_delta', ['The following deferred tools are now available via ToolSearch:\nmcp__wiki__search\nmcp__wiki__read']);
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
  // la squadra della demo (K4): l'architetto e gli altri sottoagenti che l'ufficio mostra, ognuno con la sua lettera
  const subs = Array.isArray(a.subs) ? a.subs.filter(x => x && x.id) : [];
  if (subs.length) {
    s.prompt('Ask the team: design the new session module, map where the tokens expire, plan the DB migration.');
    s.tick(gap(n++));
    s.team = delegate(s, fromLead(subs), subs, { cwd: a.cwd, lang: 'en', slow: true, text: 'Sending the work to the team.' });
    call([{ thinking: 200 }, { text: 'The team is done: the new session module is designed and the migration is planned.' }]);
    // un messaggio di un compagno del team (2.19.2): arriva come testo dell'utente, ma non è il tuo prompt
    s.prompt('Another Claude session sent a message:\n<teammate-message teammate_id="' + String(subs[0].id).slice(0, 40) + '">\n' + fake('en', 2600) + '\n</teammate-message>');
    s.tick(gap(n++));
    call([{ thinking: 120 }, { text: 'Noted the migration risks from the team.' }]);
  }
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
    // la forma come le vere (2.19.6): tre blocchi di sistema con titoli, uno strumento del server, due differiti; alla
    // chiamata DEMO_LOAD se ne carica uno (in coda: la cache resta)
    const ws = require('./wire-synth');
    const shapeOf = deferred => ws.makeShape(s.fixed, { servers: DEMO_MCP, titled: true, serverTool: { name: 'advisor', type: 'advisor_20260301' }, deferred });
    const A = shapeOf(['mcp__wiki__search']), B = shapeOf(['mcp__wiki__search', 'mcp__wiki__read']);
    write(main, s.wire({ shape: A, shapeAt: k => (k >= DEMO_LOAD ? B : A), systemBundle: true, drop: new Set([DEMO_LOST]), scratch: path.dirname(main) }).lines);
    if (s.team) writeSubs(path.join(dir, 'a'), a.sid, s.team);
    out[a.sid] = { main, cwd: a.cwd };
  }
  if (d && d.subs && d.subs.length) {
    const lead = new Synth({ truth: TRUTH, fixed: 21000, model: 'claude-opus-5-5', t0, sid: d.sid, cwd: d.cwd });
    lead.prompt('Prepara il report trimestrale per il cliente: dati di vendita, benchmark e grafici.');
    const subs = d.subs.filter(x => x && x.id);
    const kids = fromLead(subs);
    const team = delegate(lead, kids, subs, { cwd: d.cwd, lang: 'it', text: 'Divido il lavoro in ' + kids.length + '.' });
    lead.call([{ thinking: 300 }, { text: 'Il report è pronto.' }]);
    const main = path.join(dir, 'd', d.sid + '.jsonl');
    write(main, lead.lines);
    writeSubs(path.join(dir, 'd'), d.sid, team);
    out[d.sid] = { main, cwd: d.cwd };
  }
  return out;
}

module.exports = { buildDemo, DEMO_MCP, DEMO_LOST };
