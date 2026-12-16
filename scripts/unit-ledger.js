#!/usr/bin/env node
'use strict';
// Prove del registro delle sessioni (2.20, P1 di docs/plans/2.20-session-report.md), su transcript finti con i campi
// che Claude Code 2.1.3xx scrive (P0: permissionDecision, toolDenialKind, permissionMode, turnOrigin,
// mcpCallNotReadOnly, file-history-*, denial-counts):
//   - extract: gli eventi di ogni riga, chi ha approvato che cosa, mai il testo;
//   - il registro su uno store vero con la guardia in modo 'reject': i giri dal vivo e dal passato, a pezzi, dopo un
//     riavvio niente si rilegge, le regole in vigore, le risposte dell'ufficio, Cowork fuori.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', ...p.split('/')));
const L = req('core/ledger');
const { openStore } = req('core/store');
const { declareCollections } = req('core/store/collections');

const { T0, ts, SECRET, PROMPT, mainLines, subLines } = req('core/ledger-synth');
const write = (file, lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); return file; };
const append = (file, lines) => fs.appendFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');

// uno storico finto attorno a uno store vero in memoria con la guardia in modo 'reject' (un campo non dichiarato fa
// fallire la prova); queue con merge come History.queue + flush
function rejectHistory() {
  const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
  const h = { store, keys: { keyNow: () => 'proj-1' }, rejected: 0, lastError: '' };
  h.queue = (coll, doc, { merge = false } = {}) => {
    try { const c = store.collection(coll); const old = merge ? c.get(doc._id) : null; c.put(old ? { ...old, ...doc } : doc); }
    catch (e) { h.rejected++; h.lastError = e.message; }
  };
  h.flush = () => 0;
  return h;
}

function extractTests(ok) {
  console.log('registro: gli eventi di una riga');
  const cwd = 'D:/work/app', sid = 'sess-1';
  const ctx = { sid, aid: 'main', cwd: '' };
  const evs = [];
  mainLines(cwd, sid).forEach((j, i) => { for (const e of L.extract(j, ctx, i * 100)) evs.push(e); });
  const by = id => evs.filter(e => e.doc._id === `${sid}:main:${id}`).reduce((d, e) => ({ ...d, ...e.doc }), null);
  const kinds = evs.map(e => e.doc.kind);
  ok(kinds[0] === 'session' && by('s').cc === '2.1.330' && by('s').entry === 'claude-desktop', 'la sessione: versione di Claude Code e da dove è partita');
  const p1 = by('p:u1');
  ok(p1 && p1.kind === 'prompt' && p1.origin === 'human' && p1.sha === L.sha256(PROMPT) && p1.mode === 'default', 'una richiesta: chi l\'ha scritta, lo sha256 del testo, la modalità');
  ok(evs.filter(e => e.doc.kind === 'mode').map(e => e.doc.mode).join() === 'default,acceptEdits', 'la modalità dei permessi: un evento solo quando cambia');
  const a1 = by('toolu_1');
  ok(a1 && a1.tool === 'Edit' && a1.act === 'edit' && a1.target === 'src/app.js' && a1.result === 'ok' && a1.decision === 'accept' && a1.by === 'user_temporary' && a1.scope === 'once' && a1.sandboxed === false && a1.t === T0 + 5000 && a1.at === T0 + 9000,
    'un\'azione approvata da una persona una volta: file relativo, chi, quando chiesta e quando finita');
  ok(a1.sha === L.inputSha({ file_path: cwd + '/src/app.js', old_string: 'a', new_string: 'b' }), 'l\'impronta dell\'input: sha256 del JSON con le chiavi in ordine');
  const a2 = by('toolu_2');
  ok(a2 && a2.result === 'denied' && a2.decision === 'reject' && a2.reason === 'classifier' && a2.category === 'destructive_or_unwanted_actions' && a2.breaker === 'dangerousRemoval' && a2.denial === 'automode-blocked' && a2.cmd === 'mysql',
    'un\'azione rifiutata dal classificatore: la categoria, il circuito, il tipo di rifiuto; del comando solo la forma');
  const a3 = by('toolu_3');
  ok(a3 && a3.act === 'tool' && a3.target === 'tool:mcp__gmail__send' && a3.mcpWrite === 'declared' && a3.reason === 'rule' && a3.ruleSource === 'cliArg', 'uno strumento MCP che scrive: lo dice il server; approvato da una regola');
  const a4 = by('toolu_4');
  ok(a4 && a4.act === 'delegate' && a4.agentType === 'Explore' && a4.child === 'sub1' && a4.reason === 'mode', 'un sottoagente: il tipo e il suo id');
  ok(by('i:u7') && by('i:u7').kind === 'interruption' && by('i:u7').shutdown === false, 'un\'interruzione');
  const c1 = by('c:s1');
  ok(c1 && c1.trigger === 'manual' && c1.pre === 150000 && c1.post === 12000, 'una compattazione: a mano, quanti token prima e dopo');
  const cp = evs.find(e => e.doc.kind === 'checkpoint');
  ok(cp && cp.doc.file === 'src/app.js' && cp.doc.version === 1 && cp.doc.backup === true && cp.doc.t === T0 + 8000, 'un checkpoint di Claude Code: il file ha una copia, si può tornare indietro');
  const dn = evs.find(e => e.doc.kind === 'denials');
  ok(dn && dn.doc.total === 1 && dn.doc.consecutive === 1 && dn.doc.t === T0 + 26000, 'il contatore dei rifiuti, con l\'ora dell\'ultima riga');
  ok(by('p:q1') && by('p:q1').origin === 'human' && by('p:q1').sha === L.sha256('and also run the tests'), 'una richiesta scritta mentre l\'agente lavorava (comando in coda)');
  const all = JSON.stringify(evs);
  ok(!all.includes('hunter2') && !all.includes(SECRET) && !all.includes('drop table') && !all.includes('someone@example.com') && !all.includes('now delete'), 'mai il testo: né le richieste, né gli input, né i segreti');
  // un sottoagente: la sua prima richiesta viene dal capo; il suo file letto fuori dal progetto è un'impronta
  const sctx = { sid, aid: 'sub1', cwd: '' }, sevs = [];
  subLines(cwd, sid).forEach((j, i) => { for (const e of L.extract(j, sctx, i)) sevs.push(e); });
  const sp = sevs.find(e => e.doc.kind === 'prompt'), sa = sevs.filter(e => e.doc._id === `${sid}:sub1:toolu_s1`).reduce((d, e) => ({ ...d, ...e.doc }), {});
  ok(sp && sp.doc.origin === 'lead' && sa.target === 'abs:/etc/passwd' && sa.result === 'denied' && sa.denial === 'permission-rule', 'in un sottoagente: il compito viene dal capo; un rifiuto da regola');
  // righe strane: niente eccezioni, niente eventi inventati
  let fine = true;
  for (const j of [null, 1, 'x', {}, { type: 'user' }, { type: 'user', message: { content: [{ type: 'tool_result' }] } }, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'bad id!', name: 'Bash' }] } }, { type: 'file-history-snapshot', snapshot: { trackedFileBackups: { x: null } } }, { type: 'denial-counts', total: 'a' }]) {
    try { if (L.extract(j, { sid, aid: 'main', cwd }, 0).some(e => e.doc.kind !== 'session')) fine = false; } catch { fine = false; }
  }
  ok(fine, 'righe guaste o fuori formato: nessun evento e nessuna eccezione');
}

function ledgerTests(ok) {
  console.log('registro: nello storico');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-ledger-'));
  try {
    const base = path.join(tmp, 'claude'), cwd = path.join(tmp, 'work', 'app').replace(/\\/g, '/');
    const sid = 'sess-1', old = 'sess-0';
    const main = write(path.join(base, 'projects', 'p1', sid + '.jsonl'), mainLines(cwd, sid));
    const sub = write(path.join(base, 'projects', 'p1', sid, 'subagents', 'agent-sub1.jsonl'), subLines(cwd, sid));
    const past = write(path.join(base, 'projects', 'p1', old + '.jsonl'), mainLines(cwd, old).slice(0, 3));
    fs.utimesSync(past, new Date(T0 - 86400000), new Date(T0 - 86400000));
    const h = rejectHistory();
    const coll = h.store.collection('ledger');
    const parcels = { files: id => (id === sid ? { main, cwd, source: 'code', subs: [{ aid: 'sub1', path: sub }] } : null) };
    const settings = { [path.join(base, 'settings.json')]: JSON.stringify({ permissions: { allow: ['Bash(npm test:*)', `Read(${cwd}/**)`], deny: [`Bash(curl -H "Authorization: Bearer ${SECRET}")`], defaultMode: 'acceptEdits' } }) };
    const readSettings = f => settings[f] || null;
    let now = T0 + 100000;
    // budget piccolo: il passato si legge a pezzi, giro dopo giro
    const mk = () => new L.Ledger({ history: h, parcels, base, clock: () => now, pastBytes: 700, liveBytes: 1 << 20, readSettings });
    const led = mk();
    let rounds = 0;
    while (rounds < 50 && h.store.getMeta(L.META_PAST) !== 'done') { led.sweep({ sessions: new Map() }); rounds++; now += 60000; }
    const n0 = coll.count({});
    ok(h.rejected === 0 && rounds > 3 && h.store.getMeta(L.META_PAST) === 'done', `il passato a pezzi (${rounds} giri), ogni documento accettato dalla guardia in modo 'reject'${h.lastError ? ': ' + h.lastError : ''}`);
    const docs = coll.find({});
    const sessions = new Set(docs.map(d => d.session));
    ok(sessions.has(sid) && sessions.has(old) && docs.every(d => d.project === 'proj-1') && docs.some(d => d.agent === 'sub1' && d.kind === 'action' && d.result === 'denied'),
      'dal passato: tutte le sessioni, i loro sottoagenti, con il progetto');
    const one = (id, aid = 'main') => coll.get(`${sid}:${aid}:${id}`);
    ok(one('toolu_1') && one('toolu_1').by === 'user_temporary' && one('toolu_2').category === 'destructive_or_unwanted_actions' && one('toolu_2').cmd === 'mysql', 'chi ha approvato che cosa, letto a pezzi come in un colpo solo');
    // gli stessi documenti che con un solo giro senza limiti
    const hOne = rejectHistory();
    new L.Ledger({ history: hOne, parcels, base, clock: () => now, readSettings: () => null }).sweep({ sessions: new Map() });
    const norm = list => JSON.stringify(list.map(d => { const x = { ...d }; delete x._ulid; return x; }).sort((a, b) => a._id.localeCompare(b._id)));
    ok(norm(hOne.store.collection('ledger').find({})) === norm(docs), 'a pezzi o in un colpo solo: gli stessi documenti');
    const text = JSON.stringify(docs);
    ok(!text.includes('hunter2') && !text.includes(SECRET) && !text.includes('drop table') && !text.includes(cwd), 'nello storico mai il testo, mai un segreto, mai la cartella');
    // la guardia, non solo extract: un testo libero nel registro non entra (campo non dichiarato, o una frase in un campo id)
    const hg = rejectHistory(), base0 = { _id: `${sid}:main:p:free`, project: 'proj-1', t: now, session: sid, agent: 'main', kind: 'prompt' };
    hg.queue('ledger', { ...base0, text: 'please clean the build folder, the password is hunter2' });
    hg.queue('ledger', { ...base0, _id: `${sid}:main:p:free2`, sha: 'the password is hunter2' });
    ok(hg.rejected === 2 && !hg.store.collection('ledger').find({}).length, 'la guardia dello storico rifiuta un testo libero nel registro (campo non dichiarato, o una frase dove va un id)');
    // dopo un riavvio: i segni sono nello storico, niente si rilegge
    const led2 = mk();
    const r2 = led2.sweep({ sessions: new Map() });
    ok(r2.past === 0 && coll.count({}) === n0, 'dopo un riavvio niente si rilegge');
    // dal vivo: la sessione è in ufficio e cresce
    const office = { sessions: new Map([[sid, { id: sid, cwd, demo: false, ended: false }]]) };
    append(main, [{ sessionId: sid, cwd, type: 'assistant', uuid: 'a9', timestamp: ts(200), message: { id: 'm9', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_9', name: 'Write', input: { file_path: cwd + '/new.txt', content: 'x' } }] } },
      { sessionId: sid, cwd, type: 'user', uuid: 'u9', timestamp: ts(201), permissionDecision: { decision: 'accept', source: 'user_permanent', reasonType: 'other', grantScope: 'session' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: 'ok' }] } }]);
    const r3 = led2.sweep(office);
    const a9 = one('toolu_9');
    ok(r3.live > 0 && a9 && a9.by === 'user_permanent' && a9.target === 'new.txt' && coll.count({}) === n0 + 2, 'dal vivo: solo le righe nuove; "sempre" (una regola che resta) è scritto');
    // le regole in vigore: un documento, poi niente finché non cambiano
    const rd = coll.find({ kind: 'rules' });
    ok(r3.rules === 1 && rd.length === 1 && rd[0].mode === 'user: acceptEdits' && rd[0].rules.allow.includes('user: Bash(npm test:*)') && rd[0].rules.allow.includes('user: Read(./**)') && rd[0].rules.deny.length === 1 && !rd[0].rules.deny[0].includes(SECRET),
      'le regole in vigore: da dove vengono, la cartella del progetto tolta, i segreti filtrati');
    now += 60000;
    led2.sweep(office);
    settings[path.join(cwd, '.claude', 'settings.local.json')] = JSON.stringify({ permissions: { ask: ['Bash(git push:*)'] } });
    now += 60000;
    const r5 = led2.sweep(office);
    const rd2 = coll.find({ kind: 'rules' });
    ok(rd2.length === 2 && r5.rules === 1 && rd2.some(d => d.rules.ask.includes('local: Bash(git push:*)')), 'le regole cambiano: un documento nuovo, il vecchio resta');
    // le risposte dell'ufficio: quale, dopo quanto, con la stessa impronta dell'azione
    const input = { file_path: cwd + '/new.txt', content: 'x' };
    led2.office({ id: 'ap1', sid, agentId: 'main', tool: 'Write', t: now - 800, sha: L.inputSha(input) }, 'allow', { cwd, now });
    { // SEMPRE: si ricorda se la regola proposta vale solo per la sessione (R22-PERM-6)
      const got = [], led3 = new L.Ledger({ history: { store: { collection: () => ({ get: () => null, find: () => [] }) }, keys: { keyNow: () => 'p' }, queue: (c, d) => got.push(d) }, parcels: { files: () => null }, base: path.join(tmp, 'x'), readSettings: () => null });
      const say = (answer, suggestions) => { led3.office({ id: 'ap9', sid, agentId: 'main', tool: 'Bash', t: now, suggestions }, answer, { cwd, now }); return got.pop().scope; };
      ok(say('always', [{ type: 'addRules', destination: 'session' }]) === 'session' && say('always', [{ destination: 'session' }, { destination: 'localSettings' }]) === undefined && say('allow', [{ destination: 'session' }]) === undefined && say('always', null) === undefined,
        'ufficio: SEMPRE per la sola sessione è segnato "session"; per il progetto, o un sì semplice, no');
    }
    led2.office({ id: 'ap2', sid, agentId: 'main', tool: 'Bash', t: now - 5000 }, 'elsewhere', { cwd, now });
    const o1 = coll.get(`${sid}:main:o:ap1`), o2 = coll.get(`${sid}:main:o:ap2`);
    ok(o1 && o1.answer === 'allow' && o1.latency === 800 && o1.sha === a9.sha && o2 && o2.answer === 'elsewhere' && h.rejected === 0, 'una risposta dall\'ufficio: quale, il tempo di risposta, l\'impronta uguale a quella dell\'azione');
    // Cowork resta fuori
    const h2 = rejectHistory();
    const led3 = new L.Ledger({ history: h2, parcels: { files: () => ({ main, cwd, source: 'cowork', subs: [] }) }, base: path.join(tmp, 'none'), clock: () => now, readSettings: () => null });
    led3.sweep(office);
    ok(h2.store.collection('ledger').count({}) === 0, 'una sessione Cowork non entra nel registro');
    // la demo e uno storico in memoria (database non aperto): niente
    const h3 = rejectHistory(); h3.store.fallback = { code: 'x' };
    new L.Ledger({ history: h3, parcels, base, clock: () => now }).sweep(office);
    ok(h3.store.collection('ledger').count({}) === 0, 'con lo storico in memoria (database non aperto) il registro aspetta il prossimo avvio');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// il sigillo a fine sessione (P4): la catena sui documenti, quando si sigilla, che cosa scopre
function sealTests(ok) {
  console.log('registro: il sigillo');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-seal-'));
  try {
    const base = path.join(tmp, 'claude'), cwd = path.join(tmp, 'work', 'app').replace(/\\/g, '/');
    const sid = 'sess-1', old = 'sess-0';
    const main = write(path.join(base, 'projects', 'p1', sid + '.jsonl'), mainLines(cwd, sid));
    const sub = write(path.join(base, 'projects', 'p1', sid, 'subagents', 'agent-sub1.jsonl'), subLines(cwd, sid));
    const past = write(path.join(base, 'projects', 'p1', old + '.jsonl'), mainLines(cwd, old));
    fs.utimesSync(past, new Date(T0 - 86400000), new Date(T0 - 86400000));
    const h = rejectHistory();
    const coll = h.store.collection('ledger');
    const parcels = { files: id => (id === sid ? { main, cwd, source: 'code', subs: [{ aid: 'sub1', path: sub }] } : null) };
    const settings = { [path.join(base, 'settings.json')]: JSON.stringify({ permissions: { allow: ['Bash(npm test:*)'] } }) };
    let now = T0 + 100000;
    const mk = (opts = {}) => new L.Ledger({ history: h, parcels, base, clock: () => now, pastBytes: 900, liveBytes: 1 << 20, readSettings: f => settings[f] || null, ...opts });
    const seals = s => coll.find({ session: s, kind: 'seal' });
    const office = ended => ({ sessions: new Map([[sid, { id: sid, cwd, demo: false, ended }]]) });
    // il passato si legge a pezzi: nessun sigillo finché non è letto tutto e quieto da 10 minuti
    const led = mk();
    let early = false, rounds = 0;
    while (rounds < 40 && !seals(old).length) {
      led.sweep(office(false));
      if (seals(old).length && h.store.getMeta(L.META_PAST) !== 'done') early = true;
      rounds++; now += 60000;
    }
    const s0 = seals(old)[0], docs0 = coll.find({ session: old });
    const c0 = L.chainOf(old, docs0);
    ok(!early && s0 && s0.head === c0.head && s0.count === c0.count && s0.count === docs0.length - 1 && h.rejected === 0,
      `una sessione del passato: sigillata solo dopo essere stata letta tutta e quieta (${rounds} giri), la testa è quella della catena${h.lastError ? ': ' + h.lastError : ''}`);
    ok(!seals(sid).length, 'una sessione aperta in ufficio non si sigilla, anche se quieta');
    // finita, e quieta da tempo: si sigilla al giro dopo
    led.sweep(office(true));
    ok(seals(sid).length === 1 && L.checkSeal(coll.find({ session: sid }), sid).state === 'intact', 'finita e quieta: si sigilla; il registro torna con il sigillo');
    now += 60000; led.sweep(office(true));
    ok(seals(sid).length === 1, 'niente di nuovo: nessun sigillo in più');
    // che cosa scopre: un documento cambiato, uno tolto, uno aggiunto in mezzo
    const all = () => coll.find({ session: sid });
    const id1 = `${sid}:main:toolu_1`, d1 = coll.get(id1);
    coll.put({ ...d1, result: 'error' });
    const changed = L.checkSeal(all(), sid).state;
    coll.put(d1);
    coll.delete(id1);
    const removed = L.checkSeal(all(), sid).state;
    coll.put(d1);
    const back = L.checkSeal(all(), sid).state;
    coll.put({ _id: `${sid}:main:i:fake`, project: 'proj-1', t: T0 + 50000, session: sid, agent: 'main', kind: 'interruption' });
    const inserted = L.checkSeal(all(), sid).state;
    coll.delete(`${sid}:main:i:fake`);
    ok(changed === 'changed' && removed === 'changed' && back === 'intact' && inserted === 'changed', `un documento cambiato, tolto o aggiunto in mezzo rompe la catena (${changed}, ${removed}, ${back}, ${inserted})`);
    // ripresa: righe nuove dopo il sigillo; il vecchio resta valido per la sua parte, poi un sigillo nuovo
    append(main, [{ sessionId: sid, cwd, type: 'user', uuid: 'u99', timestamp: new Date(now).toISOString(), turnOrigin: 'human', message: { role: 'user', content: 'go on' } }]);
    led.sweep(office(false));
    const grown = L.checkSeal(all(), sid);
    ok(grown.state === 'grown' && grown.added >= 1, `ripresa: il sigillo copre ancora la parte di prima, ${grown.added} documenti dopo`);
    // dopo un riavvio: quello da sigillare è nello storico, e le regole uguali non si riscrivono
    led.save(true);
    const rulesBefore = coll.count({ session: sid, kind: 'rules' });
    now += 30000;
    const led2 = mk();
    led2.sweep(office(true));
    const waited = seals(sid).length;
    now += L.SEAL_ENDED_MS;
    led2.sweep(office(true));
    const st = L.checkSeal(all(), sid);
    ok(waited === 1 && seals(sid).length === 2 && st.state === 'intact' && st.seals === 2 && coll.count({ session: sid, kind: 'rules' }) === rulesBefore,
      'dopo un riavvio: la sessione ripresa e finita aspetta un minuto di quiete, poi ha il suo sigillo nuovo e il vecchio resta; le regole uguali non si riscrivono');
    ok(L.checkSeal([], 'x').state === 'unsealed' && L.chainOf('a', []).head !== L.chainOf('b', []).head, 'una sessione mai sigillata lo dice; la catena parte dalla sessione');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// le righe di una sessione dell'app desktop come le scrive Claude Code (verifica finale 2.21 sui dati veri): entrypoint
// claude-desktop su ogni riga, le parole della persona con turnOrigin/promptSource 'sdk' e spesso senza origin
function deskLines(cwd, sid, ep = 'claude-desktop') {
  const c = { sessionId: sid, cwd, version: '2.1.340', entrypoint: ep, userType: 'external' };
  const u = (uuid, n, content, extra = {}) => ({ ...c, type: 'user', uuid, timestamp: ts(n), turnOrigin: 'sdk', promptSource: 'sdk', ...extra, message: { role: 'user', content } });
  return [
    u('d1', 0, 'fix the login bug please'),                                                   // la persona, senza origin
    u('d2', 10, [{ type: 'text', text: 'and now the tests' }], { origin: { kind: 'human' } }), // la persona, con origin.kind
    u('d3', 20, '<task-notification>done</task-notification>'),                                // l'ambiente: un tag in apertura
    u('d4', 30, 'Continue from where you left off.', { promptSource: 'system' }),             // scritto dal sistema
    u('d5', 40, '<system-reminder>be brief</system-reminder>'),                               // nessuna parola della persona
    { ...c, type: 'attachment', uuid: 'd6', timestamp: ts(50), turnOrigin: 'sdk', attachment: { type: 'queued_command', prompt: 'also update the docs' } }, // in coda, della persona
    u('d9', 70, '<teammate-message>hi</teammate-message>', { origin: { kind: 'peer' } }),      // un altro agente: lo dice origin.kind
    { ...c, type: 'attachment', uuid: 'd7', timestamp: ts(60), turnOrigin: 'sdk', attachment: { type: 'queued_command', prompt: '<tools-used-before-summary>x</tools-used-before-summary>' } },
  ];
}
const deskOrigins = (lines, aid = 'main') => {
  const ctx = { sid: 'desk', aid, cwd: '' }, out = {};
  lines.forEach((j, i) => { for (const e of L.extract(j, ctx, i)) if (e.doc.kind === 'prompt') out[e.doc._id.split(':p:')[1]] = e.doc.origin; });
  return out;
};

// chi ha cominciato i turni nell'app desktop e negli IDE: la regola del confronto 2.21 (compare/common.js humanPrompt).
// Il registro già scritto non si rilegge: i sigilli fatti con la lettura di prima restano intatti
function deskTests(ok) {
  console.log('registro: i turni dell\'app desktop');
  const d = deskOrigins(deskLines('D:/w/app', 'desk'));
  ok(d.d1 === 'human' && d.d2 === 'human' && d.d6 === 'human', `app desktop: le parole della persona (turnOrigin "sdk" senza origin, con origin.kind "human", in coda) sono "human" (${d.d1}, ${d.d2}, ${d.d6})`);
  ok(d.d3 === 'system' && d.d4 === 'system' && d.d5 === 'system' && d.d7 === 'system' && d.d9 === 'peer', `app desktop: un tag dell'ambiente, promptSource "system", un promemoria da solo, un riassunto in coda sono del sistema; un altro agente è quello che dice origin.kind (${d.d3}, ${d.d4}, ${d.d5}, ${d.d7}, ${d.d9})`);
  const cli = deskOrigins(deskLines('D:/w/app', 'desk', 'cli')), ide = deskOrigins(deskLines('D:/w/app', 'desk', 'claude-vscode')), sdk = deskOrigins(deskLines('D:/w/app', 'desk', 'sdk-ts'));
  ok(cli.d1 === 'human' && ide.d1 === 'human' && ide.d3 === 'system', 'la riga di comando e gli IDE come l\'app desktop');
  ok(sdk.d1 === 'sdk' && sdk.d2 === 'human' && sdk.d3 === 'sdk', 'un ingresso SDK vero resta "sdk" (uno script); origin.kind "human" vince comunque');
  const sub = deskOrigins(deskLines('D:/w/app', 'desk'), 'sub1');
  ok(sub.d1 !== 'human' && sub.d3 !== 'human', 'in un sottoagente niente di questo: il compito non è della persona');

  // un registro scritto e sigillato con la lettura di prima (i turni della persona come "sdk")
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-desk-'));
  try {
    const base = path.join(tmp, 'claude'), cwd = path.join(tmp, 'work', 'app').replace(/\\/g, '/');
    const sid = 'desk-1';
    const main = write(path.join(base, 'projects', 'p1', sid + '.jsonl'), deskLines(cwd, sid));
    const h = rejectHistory(), coll = h.store.collection('ledger');
    const ctx = { sid, aid: 'main', cwd: '' };
    deskLines(cwd, sid).forEach((j, i) => { for (const e of L.extract(j, ctx, i)) { const doc = { ...e.doc, project: 'proj-1' }; if (doc.kind === 'prompt') doc.origin = 'sdk'; h.queue('ledger', doc, { merge: e.merge }); } });
    const c0 = L.chainOf(sid, coll.find({ session: sid }));
    let now = T0 + 3600000;
    h.queue('ledger', { _id: `${sid}:main:seal:${c0.count}`, project: 'proj-1', t: now, session: sid, agent: 'main', kind: 'seal', head: c0.head, count: c0.count, first: c0.first, last: c0.last });
    h.store.setMeta(L.META, JSON.stringify({ [path.relative(base, main).replace(/\\/g, '/')]: { off: fs.statSync(main).size, seen: now, cwd } }));
    h.store.setMeta(L.META_PAST, 'done');
    const sdkBefore = coll.count({ session: sid, kind: 'prompt', origin: 'sdk' });
    const parcels = { files: id => (id === sid ? { main, cwd, source: 'code', subs: [] } : null) };
    const office = ended => ({ sessions: new Map([[sid, { id: sid, cwd, demo: false, ended }]]) });
    const led = new L.Ledger({ history: h, parcels, base, clock: () => now, readSettings: () => null });
    led.sweep(office(true));
    const st0 = L.checkSeal(coll.find({ session: sid }), sid);
    ok(h.rejected === 0 && sdkBefore === 8 && coll.count({ session: sid, kind: 'prompt', origin: 'sdk' }) === 8 && st0.state === 'intact',
      `la lettura nuova non riscrive il registro già letto: i turni restano come sono stati sigillati, il sigillo è intatto (${st0.state})`);
    // la sessione ripresa: le righe nuove con la lettura nuova, il vecchio sigillo copre la sua parte, poi uno nuovo
    append(main, [{ sessionId: sid, cwd, version: '2.1.340', entrypoint: 'claude-desktop', type: 'user', uuid: 'd8', timestamp: new Date(now + 1000).toISOString(), turnOrigin: 'sdk', promptSource: 'sdk', message: { role: 'user', content: 'one more thing' } }]);
    now += 2000;
    led.sweep(office(false));
    const st1 = L.checkSeal(coll.find({ session: sid }), sid);
    now += L.SEAL_ENDED_MS + 1000;
    led.sweep(office(true));
    const st2 = L.checkSeal(coll.find({ session: sid }), sid);
    ok(coll.get(`${sid}:main:p:d8`).origin === 'human' && st1.state === 'grown' && st1.added === 1 && st2.state === 'intact' && st2.seals === 2 && h.rejected === 0,
      `ripresa: la riga nuova è "human", il sigillo vecchio copre ancora la sua parte (${st1.state}), poi un sigillo nuovo (${st2.state}, ${st2.seals})`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function run(ok) {
  extractTests(ok);
  ledgerTests(ok);
  sealTests(ok);
  deskTests(ok);
}

module.exports = { run };

if (require.main === module) {
  let fails = 0;
  run((cond, msg) => { if (cond) console.log('  ✓ ' + msg); else { fails++; console.log('  ✗ ' + msg); } });
  if (fails) { console.log(`\n${fails} prove fallite`); process.exit(1); }
  console.log('\ntutte le prove passate');
}
