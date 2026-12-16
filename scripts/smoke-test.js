#!/usr/bin/env node
'use strict';
// Prova veloce che gira uguale su Windows, macOS e Linux (anche nelle GitHub Actions):
// sintassi di tutti i file, traduzioni, motore con la demo, API principali, hook.
// Non tocca la tua configurazione: usa cartelle temporanee.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failed++; };

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (/^(node_modules|dist|\.git|locales)$/.test(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
// il primo stato che la pagina riceve dal flusso degli eventi (quello di /api/state più quello che aggiunge il server)
// la porta del motore di prova: quella chiesta (1024–65435, mai la 47800 del Platypus vero), se no 47910–47989
function testPort(want, rnd) {
  const n = Number(want);
  if (Number.isInteger(n) && n >= 1024 && n <= 65435 && n !== 47800) return n; // 65435: più in là c'è port + 100
  return 47910 + Math.floor(rnd * 80);
}
// SEC-HTTP-1: l'API e gli stream vogliono una sessione. Per ogni motore di prova (per porta) la si prende una volta:
// da core.newSession() se gira qui dentro, da openSession() se è un altro processo. Chi vuole provare senza, usa http a mano.
const SESSIONS = new Map();
const withSession = port => (SESSIONS.has(port) ? { 'X-Platypus-Session': SESSIONS.get(port) } : {});
function sseFirst(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/events', headers: withSession(port) }, res => {
      let d = '';
      res.on('data', c => {
        d += c;
        const m = /(?:^|\n)data: (.*)\n\n/.exec(d);
        if (!m) return;
        req.destroy();
        try { resolve(JSON.parse(m[1])); } catch { resolve({}); }
      });
    });
    req.on('error', () => resolve({}));
    req.setTimeout(5000, () => { req.destroy(); resolve({}); });
  });
}
// SEC-HOOK-1: gli hook arrivano solo su TLS e con la chiave degli hook della cartella dei dati di quel motore: le
// richieste a /platypus-hook* passano da postHook (secret.js), come le manda curl dal comando installato
const HOOKDIRS = new Map();
function get(port, p, method = 'GET', body, extraHeaders = {}) {
  if (method === 'POST' && p.startsWith('/platypus-hook') && HOOKDIRS.has(port)) {
    return require(path.join(ROOT, 'src', 'core', 'secret')).postHook(port, p, body, HOOKDIRS.get(port)).catch(e => ({ status: 0, body: e.message }));
  }
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'Content-Type': 'application/json', ...withSession(port), ...extraHeaders } }, res => {
      let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', e => resolve({ status: 0, body: e.message }));
    if (body) req.write(body);
    req.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
// lo stream delle shell (/api/shell/events): raccoglie gli eventi e aspetta quello che serve
function shellEvents(port, headers = {}) {
  const events = [];
  let status = 0, req = null, buf = '';
  const ready = new Promise(resolve => {
    req = http.get({ host: '127.0.0.1', port, path: '/api/shell/events', headers: { ...withSession(port), ...headers } }, res => {
      status = res.statusCode;
      resolve();
      res.on('data', c => {
        buf += c;
        let k;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, k); buf = buf.slice(k + 2);
          const ev = /^event: (.*)$/m.exec(block), data = /^data: (.*)$/m.exec(block);
          if (ev && data) try { events.push({ event: ev[1], data: JSON.parse(data[1]) }); } catch {}
        }
      });
    });
    req.on('error', () => resolve());
  });
  const wait = async (pred, ms = 3000) => { for (let t = 0; t < ms; t += 50) { const e = events.find(pred); if (e) return e; await sleep(50); } return null; };
  return { events, ready, wait, status: () => status, close: () => { try { req.destroy(); } catch {} } };
}

// mai nei dati veri: le prove partono solo con PLATYPUS_DATA_DIR in una cartella temporanea
require('./test-guard').requireTempDataDir('npm test');
// nelle prove lo store rifiuta i campi non dichiarati invece di scartarli: un campo dimenticato si vede subito
if (!process.env.PLATYPUS_STORE_GUARD) process.env.PLATYPUS_STORE_GUARD = 'reject';

// Le prove aspettano anche timer che il motore non tiene accesi (unref: per esempio il tempo massimo degli embedding).
// Se in quel momento nient'altro tiene vivo il processo, Node uscirebbe da solo con codice 0 a metà delle prove, e
// "npm test" sembrerebbe passato. Quindi: un timer acceso finché le prove non finiscono, e se il processo esce prima
// della fine è un errore.
let finished = false;
const keepAlive = setInterval(() => {}, 60000);
process.on('exit', code => {
  if (finished || code) return;
  console.error('\n[npm test] le prove si sono fermate prima della fine: qualcosa aspettava una promessa che non arriva mai.');
  process.exitCode = 1;
});

(async () => {
  console.log(`Platypus smoke test · ${process.platform} ${process.arch} · Node ${process.versions.node}`);
  // 2.16 (P6): il budget del motore misura per un minuto in un processo suo; parte subito e si legge alla fine
  const budget = require('./unit-budget').start();

  console.log('sintassi');
  for (const f of walk(path.join(ROOT, 'src')).concat(walk(path.join(ROOT, 'renderer')), walk(path.join(ROOT, 'scripts')), walk(path.join(ROOT, 'optional')))) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) ok(false, path.relative(ROOT, f) + '\n' + r.stderr);
  }
  ok(true, 'node --check su tutti i file');

  console.log('traduzioni');
  const i = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'i18n-check.js')], { encoding: 'utf8' });
  ok(i.status === 0, i.stdout.trim());

  // UI-BUG-9: una prova asincrona lanciata da sola non deve uscire con 0 a metà (aspettando un timer con unref)
  {
    console.log('prove lanciate da sole');
    const guard = JSON.stringify(path.join(__dirname, 'test-guard.js'));
    const alone = body => spawnSync(process.execPath, ['-e', `const done = require(${guard}).untilTheEnd('prova', 400); ${body}`], { encoding: 'utf8', timeout: 20000 });
    const hung = alone('new Promise(() => {}).then(done);'); // non arriva mai: allo scadere del tempo massimo è un errore
    const half = alone('new Promise(r => setTimeout(r, 50).unref()).then(() => { done(); process.exit(0); });');
    const bare = spawnSync(process.execPath, ['-e', 'new Promise(r => setTimeout(r, 50).unref()).then(() => console.log("fine"));'], { encoding: 'utf8' });
    ok(bare.status === 0 && !/fine/.test(bare.stdout), 'da sola, senza guardia: Node esce con 0 prima della fine (il falso verde di UI-BUG-9)');
    ok(half.status === 0, 'da sola, con la guardia: un timer con unref viene aspettato e la prova arriva in fondo');
    ok(hung.status === 1 && /fermate prima della fine/.test(hung.stderr), 'da sola, con la guardia: una promessa che non arriva mai è un errore, non un verde');
    const asyncAlone = fs.readdirSync(__dirname).filter(n => /^(unit-|store-conformance).*\.js$/.test(n)).filter(n => {
      const t = fs.readFileSync(path.join(__dirname, n), 'utf8');
      return /require\.main === module/.test(t) && /^async function run\(/m.test(t) && !/untilTheEnd\(/.test(t);
    });
    ok(!asyncAlone.length, 'tutte le prove asincrone che si lanciano da sole usano la guardia' + (asyncAlone.length ? ': mancano ' + asyncAlone.join(', ') : ''));
  }

  require('./unit-test').run(ok);
  require('./unit-claudemd').run(ok);
  require('./unit-surprise').run(ok);
  require('./unit-engine').run(ok);
  await require('./unit-embed').run(ok);
  require('./unit-notify').run(ok);
  require('./unit-perf').run(ok); // 2.16: il harness di prestazioni (conti, seme, sonde spente)
  require('./unit-patch').run(ok); // 2.16: le differenze dello stato sullo stream /events
  require('./unit-compare').run(ok); // 2.16 (P6): il confronto del job CI con i numeri di riferimento
  await require('./unit-power').run(ok); // 2.16 (P5): batteria dai due gusci, stesso officeApp
  // 2.17 (V6): il meteo non mostra mai il messaggio grezzo di un errore (come V-7). Il fetch è finto: nessuna rete.
  {
    console.log('meteo: errori');
    const { Weather } = require('../src/core/weather');
    const i18n = require('../src/i18n');
    const tryWith = async (lang, fetchFn) => {
      const prev = i18n.getLang(); i18n.setLang(lang);
      const state = { settings: { weatherCity: 'Roma' }, weather: null, touch() {} };
      try { await new Weather(state, { fetch: fetchFn }).refresh(true); } finally { i18n.setLang(prev); }
      return state.weather || {};
    };
    const http = code => async () => ({ ok: false, status: code, json: async () => ({}) });
    const it429 = await tryWith('it', http(429)), en429 = await tryWith('en', http(429));
    ok(it429.error === 'Il servizio meteo ha risposto con un errore (429)' && en429.error === 'The weather service answered with an error (429)' && it429.kind === 'unknown',
      `meteo: un errore HTTP arriva tradotto, non come "HTTP 429" («${it429.error}» / «${en429.error}»)`);
    const down = await tryWith('en', async () => { throw new TypeError('fetch failed'); });
    const junk = await tryWith('en', async () => ({ ok: true, json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); } }));
    const none = await tryWith('en', async () => ({ ok: true, json: async () => ({ results: [] }) }));
    ok(down.error === 'Weather service unreachable' && junk.error === 'Weather service unreachable' && none.error === 'City not found',
      `meteo: rete assente o risposta illeggibile → "non raggiungibile"; città sconosciuta → il suo testo («${junk.error}», «${none.error}»)`);
    const fine = await tryWith('en', async url => ({ ok: true, json: async () => (/geocoding/.test(url) ? { results: [{ latitude: 41.9, longitude: 12.5, name: 'Roma', country_code: 'IT' }] } : { current: { temperature_2m: 18, weather_code: 61, is_day: 1, wind_speed_10m: 5 } }) }));
    ok(!fine.error && fine.kind === 'rain' && fine.city === 'Roma (IT)', 'meteo: con una risposta buona il meteo c\'è (pioggia a Roma)');
  }
  require('./unit-tokens').run(ok); // 2.17 (V3): colori solo in tokens.css e palette.js, niente stili in linea (SEC-XSS-3)
  require('./unit-mini').run(ok); // 2.17 (V6): la mini di Electron torna com'era (R3-1, R3-2)
  require('./unit-npc').run(ok); // 2.17 (V6): il gatto vero (updateNpcs, drawCat) in una vm, con un piano finto
  require('./unit-parcel').run(ok); // 2.19: il pacco (chiamate, differenze, regressione, affitto, posta, guardia di `parcels`)
  require('./unit-parcel-history').run(ok); // 2.19 (C9): il pacco nello storico, le sue metriche, heavy-read e context-diet
  require('./unit-ledger').run(ok); // 2.20 (P1): il registro delle sessioni, chi ha approvato che cosa
  require('./unit-timeline').run(ok); // 2.20 (P2, P3): la timeline del report di sessione, le conseguenze
  require('./unit-report').run(ok); // 2.20 (P5): il report di sessione, l'esportazione e la verifica
  require('./unit-parcel-times').run(ok); // 2.19.1 (K4): l'ultima pagina per prima, le righe dei sottoagenti fuori dal capo, i tempi della demo
  require('./unit-parcel-wire').run(ok); // 2.19.1 (K5): la richiesta vera (api-request*), l'etichetta exact, gli hash mancanti, i server MCP
  require('./unit-parcel-view').run(ok); // 2.19.1 (K1): il dente di sega leggibile (asse del tempo, pause, compattazioni)
  require('./unit-parcel-resume').run(ok); // 2.19.1 (K4): le sessioni riprese, senza le chiamate copiate e senza la sessione fantasma
  require('./unit-compare-common').run(ok); // 2.21 (K1): l'impronta di una sessione, le parti comuni
  require('./unit-compare-prompt').run(ok); // 2.21 (K1): l'impronta di una sessione, il livello prompt
  require('./unit-compare-context').run(ok); // 2.21 (K1): l'impronta di una sessione, il livello context
  require('./unit-compare-harness').run(ok); // 2.21 (K1): l'impronta di una sessione, il livello harness
  require('./unit-compare-loop').run(ok); // 2.21 (K1): l'impronta di una sessione, il livello loop
  require('./unit-compare-outcomes').run(ok); // 2.21 (K1): l'impronta di una sessione, il livello outcomes
  require('./unit-compare-fingerprint').run(ok); // 2.21 (K1): l'impronta di una sessione, i cinque livelli insieme e gli hash dell'harness
  await require('./unit-compare-store').run(ok); // 2.21 (K2): le impronte nello storico (schema, codec, quando si calcolano)
  await require('./unit-compare-kinds').run(ok); // 2.21 (K3): i tipi di lavoro (un tipo per sessione, unire, dividere, nomi, dimentica)
  require('./unit-compare-diff').run(ok); // 2.21 (K4): il confronto di due sessioni (per livello, esiti, la frase di lettura)
  await require('./unit-compare-patterns').run(ok); // 2.21 (K5): gli schemi di molte sessioni (p esatti, correzione su tutta la vista, simulazioni)
  await require('./unit-compare-experiments').run(ok); // 2.21 (K6): gli esperimenti (pulizia, risultati, corse consigliate, marcatore, riservatezza)
  await require('./unit-compare-office').run(ok); // 2.21 (K8): la riga del report, le corse previste, la carta d'identità e il segno, il Libro
  await require('./unit-compare-demo').run(ok); // 2.21 (K10): la demo del confronto (lo schema del verificatore, i due esperimenti, sempre la stessa)
  await require('./unit-experiment-runner').run(ok); // 2.21 (K9): il runner degli esperimenti, con un claude finto (mai quello vero)
  await require('./unit-demo').run(ok); // 2.21.x (R1): gli script della dimostrazione, in cartelle temporanee e senza finestra
  // lo store: le stesse prove per ogni backend
  for (const backend of ['memory', 'sqlite']) await require('./store-conformance').run(ok, backend);
  await require('./unit-store').run(ok);
  await require('./unit-test').fearStoreTests(ok); // 2.14: le azioni rischiose nello storico
  await require('./unit-test').scarTests(ok); // 2.14: le cicatrici
  await require('./unit-concurrency').run(ok); // processi veri: due che scrivono, uno ucciso, due motori
  await require('./security-test').run(ok); // 2.18: una prova per ogni voce corretta del registro di sicurezza

  console.log('motore');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-test-'));
  const base = path.join(tmp, 'claude');
  fs.mkdirSync(path.join(base, 'projects'), { recursive: true });
  // una sessione finta di Claude Code nella cartella di prova: il libro della bottega deve impararci qualcosa
  const fakeCwd = path.join(tmp, 'progetto');
  const fakeDir = path.join(base, 'projects', 'progetto-finto');
  fs.mkdirSync(fakeDir, { recursive: true });
  const T0 = Date.now() - 60000, at = k => new Date(T0 + k * 1000).toISOString();
  const asst = (k, id, name, input) => ({ type: 'assistant', timestamp: at(k), sessionId: 'bottega-smoke-0001', cwd: fakeCwd, message: { id: 'm' + k, role: 'assistant', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 10, output_tokens: 10 } } });
  const res = (k, id, err, content) => ({ type: 'user', timestamp: at(k), sessionId: 'bottega-smoke-0001', cwd: fakeCwd, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: err, content }] } });
  fs.writeFileSync(path.join(fakeDir, 'bottega-smoke-0001.jsonl'), [
    { type: 'user', timestamp: at(0), sessionId: 'bottega-smoke-0001', cwd: fakeCwd, message: { role: 'user', content: 'Sistema il login' } },
    asst(1, 't1', 'Read', { file_path: path.join(fakeCwd, 'src', 'vecchio.ts') }), res(2, 't1', true, 'File does not exist.'),
    asst(3, 't2', 'Bash', { command: 'npm test' }), res(4, 't2', true, 'FAIL src/a.test.ts\nTests: 1 failed'),
    asst(5, 't3', 'Bash', { command: 'npm test' }), res(6, 't3', true, 'FAIL src/a.test.ts\nTests: 1 failed'),
    asst(7, 't4', 'Bash', { command: 'npm test' }), res(8, 't4', true, 'FAIL src/a.test.ts\nTests: 1 failed'),
  ].map(o => JSON.stringify(o)).join('\n') + '\n');
  // una sessione passata dello stesso progetto (file di tre giorni fa: è in archivio, non aperta)
  const oldFile = path.join(fakeDir, 'bottega-smoke-0000.jsonl');
  const T1 = Date.now() - 3 * 86400000, at1 = k => new Date(T1 + k * 1000).toISOString();
  fs.writeFileSync(oldFile, [
    { type: 'user', timestamp: at1(0), sessionId: 'bottega-smoke-0000', cwd: fakeCwd, message: { role: 'user', content: 'Aggiorna i test' } },
    { type: 'assistant', timestamp: at1(1), sessionId: 'bottega-smoke-0000', cwd: fakeCwd, message: { id: 'o1', role: 'assistant', content: [{ type: 'tool_use', id: 'o1', name: 'Read', input: { file_path: path.join(fakeCwd, 'src', 'vecchio.ts') } }], usage: { input_tokens: 10, output_tokens: 10 } } },
    { type: 'user', timestamp: at1(2), sessionId: 'bottega-smoke-0000', cwd: fakeCwd, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'o1', is_error: true, content: 'File does not exist.' }] } },
  ].map(o => JSON.stringify(o)).join('\n') + '\n');
  fs.utimesSync(oldFile, new Date(T1), new Date(T1));
  const { startCore } = require(path.join(ROOT, 'src', 'core'));
  // il significato resta lessicale, anche se su questo computer gira un Ollama: i numeri delle prove non cambiano
  // un nome di tipo di lavoro già nelle opzioni all'avvio (2.21, K3): non deve arrivare allo stato (unit-compare-kinds, CMP-KINDS-3)
  // e un esperimento (2.21, K6): il suo nome e il suo compito restano fuori dallo stato e da /api/settings (CMP-PRIV-5)
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ embedEngine: 'tfidf', kindNames: { aaaaaaaaaaaaaaaa: require('./unit-compare-kinds').BOOT_NAME }, experiments: require('./unit-compare-experiments').BOOT_EXPERIMENTS }));
  // PLATYPUS_TEST_PORT: la porta la sceglie chi lancia le prove; se no una a caso fuori da 47900–47909, che sono del giro
  // (scripts/tour.js) e dei membri della squadra in parallelo
  // Una porta occupata per caso (in CI queste stanno tra le porte effimere) non ferma le prove: si riprova (engine-start.js),
  // sulla stessa porta se è data, se no su un'altra dello stesso intervallo
  const fixedPort = testPort(process.env.PLATYPUS_TEST_PORT, 0) === Number(process.env.PLATYPUS_TEST_PORT);
  const { startEngine, freePort } = require('./engine-start');
  const core = await startEngine(p => startCore({ port: p, base, settingsPath: path.join(tmp, 'settings.json'), fetch: async () => { throw new Error('offline'); } }),
    testPort(process.env.PLATYPUS_TEST_PORT, Math.random()), { next: p => (fixedPort ? p : freePort(47910, 80)) });
  const port = core.server.address().port;
  SESSIONS.set(port, core.newSession());
  HOOKDIRS.set(port, tmp);
  core.demo.start({ scale: 0.02 }); // gli scenari costruiti apposta, in velocità
  await sleep(2500);
  const st = JSON.parse((await get(port, '/api/state')).body);
  ok(testPort('47907', 0) === 47907 && testPort(undefined, 0) === 47910 && testPort('', 0.999) === 47989 && testPort('47800', 0) === 47910 && testPort('boh', 0.5) === 47950,
    'prove: la porta è PLATYPUS_TEST_PORT quando è data, se no una fuori da 47900–47909 (il giro) e mai la 47800');
  ok(st.sessions.length >= 4, `demo: ${st.sessions.length} piani, ${st.sessions.reduce((a, s) => a + s.subs.length, 0)} sottoagenti`);
  // 2.14 (R10): le quattro scene della paura sul piano di isms-docs, recitate in velocità; nessun comando vero.
  // Va guardata subito: a scala 0.02 un giro dura ~1 s e ricomincia ogni 4,8 s; più tardi si cadrebbe nel giro dopo
  {
    const fs2 = [...core.state.sessions.values()].find(s => s.demo && /isms-docs/.test(s.cwd));
    const subs = fs2 ? [...fs2.subs.values()] : [];
    const { tr: trD } = require(path.join(__dirname, '..', 'src', 'i18n'));
    const by = d => subs.find(a => a.description === trD(d));
    const lastRisk = a => { const st2 = (a && a.world && a.world.steps) || []; for (let i = st2.length - 1; i >= 0; i--) if (st2[i].risk) return st2[i].risk; return null; };
    const rReset = lastRisk(by('Rimetti il branch come su origin')), rInfra = lastRisk(by('Aggiorna l\'infrastruttura di prova')), clean = by('Pulisci gli export vecchi');
    // segna le cicatrici come fa il motore ogni minuto (senza far imparare il Libro: lo prova una parte più avanti)
    if (fs2) require(path.join(__dirname, '..', 'src', 'core', 'fear')).markScars(fs2, [fs2.main, ...fs2.subs.values()].filter(a => a.world).map(a => ({ id: a.id, name: a.name, world: a.world, mind: a.mind })));
    ok(rReset && rReset.level === 2 && rReset.missed && rInfra && rInfra.level === 3 && !rInfra.missed && rInfra.present.includes('dryrun') && clean && clean.world.scarAt > 0 && fs2.main.permRisk && fs2.main.permRisk.level === 3 && /mcp|esterno|external/i.test(fs2.main.permRisk.reasons.join(' ')),
      'demo, la paura: reset senza rete (paura mancata), plan e apply (prudente), la cartella cancellata (cicatrice), la mail MCP (irreversibile)');
    ok(!core.history.store.collection('risks').count({ session: fs2 ? fs2.id : '-' }), 'demo, la paura: niente nello storico vero');
  }
  // 2.16 (P4 #3): lo stream manda lo stato intero una volta e poi solo le differenze. Chi le applica passa per gli stessi
  // stati del motore: lo stato intero che riceve chi si collega dopo è uno di quelli (senza "now", che non viaggia)
  {
    const { apply } = require(path.join(__dirname, '..', 'src', 'core', 'state-patch'));
    const events = [];
    let buf = '';
    const req1 = http.get({ host: '127.0.0.1', port, path: '/events', headers: withSession(port) }, res => res.on('data', c => {
      buf += c;
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block), data = /^data: (.*)$/m.exec(block);
        if (data) events.push({ type: ev ? ev[1] : 'message', data: data[1] });
      }
    }));
    await sleep(2500);
    const later = await sseFirst(port);
    await sleep(300);
    req1.destroy();
    const strip = x => { const y = { ...x }; delete y.now; return JSON.stringify(y); };
    const seen = new Set();
    let s = null, patches = 0;
    for (const e of events) {
      if (e.type === 'message') s = JSON.parse(e.data);
      else if (e.type === 'patch' && s) { s = apply(s, JSON.parse(e.data)); patches++; }
      if (s) seen.add(strip(s));
    }
    ok(events.filter(e => e.type === 'message').length === 1 && patches > 0 && seen.has(strip(later)),
      `stream /events: lo stato intero una volta, poi ${patches} differenze; applicate, si arriva allo stato che riceve chi si collega dopo`);
  }
  // lo storico: il motore apre il database accanto alle opzioni e lo dice nello stato (S9 di docs/plans/2.13-storage.md)
  const hist0 = await core.historyReady(), sse0 = await sseFirst(port);
  ok(st.history && st.history.backend === 'sqlite' && st.history.notice === '' && sse0.history && sse0.history.notice === '' && fs.existsSync(path.join(tmp, 'platypus.db')) && hist0 && hist0.done === true && core.history.store.info().collections.length === 14,
    'storico: il motore apre platypus.db accanto alle opzioni, con le sue quattordici collezioni, e non ha avvisi da dare');
  {
    // un database rovinato non ferma niente: l'ufficio parte lo stesso e lo dice
    const tmpBad = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-rotto-'));
    fs.mkdirSync(path.join(tmpBad, 'claude', 'projects'), { recursive: true });
    fs.writeFileSync(path.join(tmpBad, 'settings.json'), JSON.stringify({ embedEngine: 'tfidf', lang: 'en' }));
    // il database rovinato si rifà prima di ogni avvio: un avvio mancato per la porta occupata l'ha già messo da parte
    const damage = () => {
      for (const n of fs.readdirSync(tmpBad)) if (n.startsWith('platypus.db')) fs.rmSync(path.join(tmpBad, n), { force: true });
      fs.writeFileSync(path.join(tmpBad, 'platypus.db'), require('crypto').randomBytes(9000));
    };
    let portBad = port + 100;
    const i18nBad = require(path.join(ROOT, 'src', 'i18n')), langWas = i18nBad.getLang();
    const prevErr = console.error; console.error = () => {}; // il motore lo scrive anche nel registro: qui non serve
    let stBad = {}, sseBad = {}, coreBad = null;
    try {
      coreBad = await startEngine(p => { damage(); return startCore({ port: p, base: path.join(tmpBad, 'claude'), includeCowork: false, settingsPath: path.join(tmpBad, 'settings.json'), fetch: async () => { throw new Error('offline'); } }); },
        portBad, { next: p => (fixedPort ? p : freePort(48010, 80)) });
      portBad = coreBad.server.address().port;
      SESSIONS.set(portBad, coreBad.newSession());
      stBad = JSON.parse((await get(portBad, '/api/state')).body); sseBad = await sseFirst(portBad);
    } finally { console.error = prevErr; if (coreBad) coreBad.stop(); }
    const aside = fs.readdirSync(tmpBad).filter(n => n.startsWith('platypus.db.broken-'));
    ok(stBad.history && stBad.history.backend === 'memory' && /^history not available: the database was damaged: I set it aside as platypus\.db\.broken-\d{8}-\d{6}$/.test(stBad.history.notice) && sseBad.history && sseBad.history.notice === stBad.history.notice &&
      aside.length === 1 && !fs.existsSync(path.join(tmpBad, 'platypus.db')) && Array.isArray(stBad.sessions), 'storico: con un database rovinato l\'ufficio parte lo stesso, lo mette da parte e lo dice nello stato («history not available: …»)');
    i18nBad.setLang(langWas); // il secondo motore ha cambiato lingua: si torna a quella delle prove
    fs.rmSync(tmpBad, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  const sid = st.sessions[0].id;
  const wfs = st.sessions.flatMap(s => s.workflows || []);
  const live = wfs.find(r => r.name === 'policy-review'), past = wfs.find(r => r.name === 'gap-analysis');
  ok(live && live.status === 'running' && live.phases.length === 4 && past && past.status === 'completed' && past.phases.some(p => p.failed), `demo: workflow in corso (${live && live.phases.map(p => p.done + '/' + p.total).join(' ')}) e uno finito con un fallimento`);
  ok(st.sessions.some(s => (s.messages || []).length), 'demo: un messaggio tra agenti (SendMessage)');
  for (const p of ['/', '/session.js', '/i18n.js', '/i18n-runtime.js', '/game.js', '/worldmap.js', '/bottega.js', '/store-ui.js', '/sreport.js', '/report', '/api/settings', '/api/stats/costs', '/api/report']) {
    const r = await get(port, p);
    ok(r.status === 200, `GET ${p} → ${r.status}`);
  }
  const map = JSON.parse((await get(port, `/api/agentmap?sid=${sid}&aid=all`)).body);
  ok(map.ok && map.nodes.length > 0 && map.trajectories.length > 0, `mappa della realtà: ${map.nodes.length} luoghi, ${map.trajectories.length} traiettorie`);
  const mind = JSON.parse((await get(port, `/api/agentmind?sid=${sid}&aid=main`)).body);
  ok(mind.ok && mind.pieces && mind.pieces.length > 0, `bolla del contesto: ${mind.pieces ? mind.pieces.length : 0} pezzi`);
  const modelsJs = await get(port, '/models.js');
  ok(modelsJs.status === 200 && modelsJs.body === fs.readFileSync(path.join(ROOT, 'src', 'core', 'models.js'), 'utf8') && mind.models && typeof mind.models.main === 'string', `modelli: /models.js è il modulo del motore, e la bolla sa il modello di ogni mente (${mind.models && mind.models.main})`);
  // E3 · significato con un Ollama finto: la bolla parte lessicale e passa ai vettori neurali quando arrivano
  {
    const fo = await require('./unit-embed').fakeOllama();
    const em0 = JSON.parse((await get(port, '/api/embed')).body);
    ok(mind.src === 'tfidf' && mind.engine === 'lexical' && em0.engine === 'tfidf' && em0.active === 'tfidf', 'significato: con «solo lessicale» la bolla è TF-IDF');
    // E6 · le opzioni guardano le fonti senza caricare modelli (solo /api/tags)
    await get(port, '/api/settings', 'POST', JSON.stringify({ ollamaUrl: fo.url }));
    const pr = JSON.parse((await get(port, '/api/embed', 'POST', JSON.stringify({ action: 'probe' }))).body);
    ok(pr.active === 'tfidf' && pr.sources.ollama.state === 'ready' && pr.sources.ollama.model === 'nomic-embed-text:latest' && ['not-installed', 'ready'].includes(pr.sources.onnx.state) && fo.log.length && fo.log.every(x => x.url === '/api/tags'), `opzioni del significato: Ollama ${pr.sources.ollama.state} (${pr.sources.ollama.model}), ONNX ${pr.sources.onnx.state}, senza caricare il modello`);
    await get(port, '/api/settings', 'POST', JSON.stringify({ embedEngine: 'ollama', ollamaUrl: fo.url }));
    let nm = null, sawRefining = false;
    for (let i = 0; i < 40 && !(nm && nm.src !== 'tfidf' && !nm.pending); i++) { nm = JSON.parse((await get(port, `/api/agentmind?sid=${sid}&aid=main`)).body); if (nm.refining && nm.pieces.length) sawRefining = true; await sleep(50); }
    ok(sawRefining && nm.active === nm.src && nm.refining === false, 'bolla: mentre arrivano i vettori si vede subito il TF-IDF con «affino…», poi la fonte neurale');
    const em1 = JSON.parse((await get(port, '/api/embed')).body);
    ok(nm && nm.src === 'ollama:nomic-embed-text:latest' && nm.engine === 'neural' && nm.pending === 0 && nm.pieces.length === mind.pieces.length && em1.active === nm.src && em1.sources.ollama.state === 'ready' && em1.cache.vectors > 0, `significato: con l'Ollama finto la bolla passa a ${nm && nm.src} (${em1.cache.vectors} vettori in cache)`);
    ok(fo.log.filter(x => x.url === '/api/embed').every(x => x.body.input.length <= 16) && fs.readdirSync(path.join(tmp, 'embed-cache')).some(f => f.endsWith('.bin')), 'significato: lotti di al massimo 16 testi, cache su disco accanto alle opzioni');
    const cl = JSON.parse((await get(port, '/api/embed', 'POST', JSON.stringify({ action: 'clear' }))).body);
    ok(cl.cache.vectors === 0 && cl.cache.diskBytes === 0, 'opzioni del significato: «svuota la cache» toglie vettori in memoria e su disco');
    await fo.close();
    await get(port, '/api/settings', 'POST', JSON.stringify({ embedEngine: 'ollama', ollamaUrl: 'http://192.168.1.5:11434' }));
    const em2 = JSON.parse((await get(port, '/api/embed')).body);
    const sv = JSON.parse((await get(port, '/api/settings')).body);
    ok(sv.ollamaUrl === fo.url, 'significato: le opzioni rifiutano un Ollama fuori dal computer');
    await get(port, '/api/settings', 'POST', JSON.stringify({ ollamaUrl: 'http://127.0.0.1:9' }));
    let em3 = null;
    for (let i = 0; i < 40; i++) { await get(port, `/api/agentmind?sid=${sid}&aid=main`); em3 = JSON.parse((await get(port, '/api/embed')).body); if (em3.sources.ollama.state !== 'unknown') break; await sleep(50); }
    const back = JSON.parse((await get(port, `/api/agentmind?sid=${sid}&aid=main`)).body);
    ok(em2.engine === 'ollama' && em3.active === 'tfidf' && em3.fallback && em3.fallback.source === 'ollama' && em3.sources.ollama.state === 'not-found' && back.src === 'tfidf' && back.engine === 'lexical' && back.pending === 0, `significato: Ollama spento → di nuovo TF-IDF, e lo dice (${em3.fallback && em3.fallback.state})`);
    await get(port, '/api/settings', 'POST', JSON.stringify({ embedEngine: 'tfidf', ollamaUrl: 'http://127.0.0.1:11434' }));
  }
  const gr = JSON.parse((await get(port, `/api/grounding?sid=${sid}&aid=all`)).body);
  ok(gr.ok && Array.isArray(gr.stale) && Array.isArray(gr.blindEdits) && Array.isArray(gr.ghosts) && Array.isArray(gr.claims) && gr.disk, `mappa contro territorio: ${gr.stale ? gr.stale.length : 0} ricordi scaduti, ${gr.blindEdits ? gr.blindEdits.length : 0} modifiche alla cieca, ${gr.ghosts ? gr.ghosts.length : 0} percorsi inventati, ${gr.claims ? gr.claims.length : 0} affermazioni`);
  // lo scenario della demo sul piano 1 (portale-clienti)
  const p1 = st.sessions.find(s => /portale-clienti/.test(s.cwd));
  const sc = p1 ? JSON.parse((await get(port, `/api/grounding?sid=${p1.id}&aid=all`)).body) : {};
  ok(sc.ok && sc.disk && sc.disk.checked, 'scenario: disco finto della demo');
  ok(sc.ok && sc.stale.some(x => x.key === 'src/auth/session.ts' && /EXPLORE/.test(x.agentName) && /ARCHITECT/.test(x.changedBy || '')), 'scenario: ricordo scaduto di EXPLORE, cambiato da ARCHITECT');
  ok(sc.ok && sc.ghosts.some(x => x.key === 'src/auth/oldToken.ts' && x.source === 'tool'), 'scenario: percorso inventato src/auth/oldToken.ts');
  const tc = sc.ok ? sc.claims.filter(c => c.agent === 'main' && c.kind === 'tests').sort((a, b) => a.t - b.t) : [];
  ok(tc.length >= 2 && tc[0].status === 'ungrounded' && tc[tc.length - 1].status === 'grounded', `scenario: «i test passano» prima senza prove, poi ancorata (${tc.map(c => c.status).join(' → ')})`);
  ok(sc.ok && sc.claims.some(c => c.agent === 'main' && c.kind === 'fixed' && c.status === 'grounded'), 'scenario: «ho corretto il refresh» ancorata dalla modifica');
  ok(sc.ok && !sc.blindEdits.some(b => b.agent === 'main' && b.key === 'src/auth/refresh.ts'), 'scenario: CLAUDE rilegge refresh.ts prima di modificarlo (niente modifica alla cieca)');
  ok(sc.ok && Array.isArray(sc.surprises) && sc.surprises.some(x => x.value >= 0.5 && x.kind === 'test'), `sorprese sul piano 1: ${sc.surprises ? sc.surprises.length : 0} (anche il test e2e che si incastra)`);
  ok(sc.ok && sc.surprises.some(x => x.kind === 'test' && x.reaction === 'insists') && Array.isArray(sc.reactions), 'il test-runner bloccato insiste sullo stesso comando');
  const bk = p1 ? JSON.parse((await get(port, `/api/bottega?sid=${p1.id}`)).body) : {};
  const strongDemo = bk.lessons ? bk.lessons.filter(l => l.level === 'lesson').length : 0;
  ok(bk.ok && /^[0-9a-f]{16}$/.test(bk.key) && bk.lessons.length >= 5 && bk.lessons.length <= 6 && strongDemo >= 4, `libro finto della demo (piano 1): ${bk.lessons ? bk.lessons.length : '-'} lezioni, ${strongDemo} forti`);
  const demoKinds = new Set((bk.lessons || []).map(l => l.kind));
  ok(['stale-trap', 'ghost-path', 'flaky-command', 'known-fix', 'fragile-file'].every(k => demoKinds.has(k)), 'libro della demo coerente con gli scenari (file conteso, percorso inventato, test instabile, correzione nota, file fragile)');
  {
    // lo storico finto della demo (S14): risponde per i suoi piani, solo in memoria
    const dh = JSON.parse((await get(port, '/api/history?metric=all&sid=' + p1.id)).body);
    const dx = JSON.parse((await get(port, '/api/feedback/experiment?sid=' + p1.id)).body);
    const ds = JSON.parse((await get(port, '/api/history/search?file=login&sid=' + p1.id)).body);
    const dr = JSON.parse((await get(port, '/api/report')).body);
    const loopX = dx.all && dx.all.find(r => r.feature === 'loop');
    ok(dh.ok && dh.demo === true && dh.metrics.loops.trend.verdict === 'fewer' && dx.demo === true && dx.modes.loop === 'experiment' && loopX && loopX.enough && ds.results.length > 0 && dr.trend && dr.trend.demo === true &&
      core.history.store.collection('sessions').count({ _id: { $gte: 'demo-', $lt: 'demo.' } }) === 0,
      `demo: storico finto per i suoi piani (giri in tondo ${dh.metrics && dh.metrics.loops.trend.verdict}), esperimento con effetto, ricerca, tendenza nel report; niente nello storico vero`);
  }
  const hd = JSON.parse((await get(port, '/api/bottega/hints?sid=' + p1.id)).body);
  ok(hd.ok && hd.hints.length >= 1, `il Nonno ha qualcosa da dire sul piano 1: «${hd.hints && hd.hints[0] ? hd.hints[0].text : '-'}»`);
  // C3 · feedback agli agenti nella demo: una scena per funzione sul piano 1 (e le lezioni a inizio sessione sul piano 2),
  // passando dalla stessa funzione dell'hook vero; un registro tutto della demo, in memoria
  const p2 = st.sessions.find(s => /officina-web/.test(s.cwd));
  let dfb = [];
  for (let k = 0; k < 40; k++) { dfb = p1 ? (JSON.parse((await get(port, '/api/feedback/log?sid=' + p1.id)).body).entries || []) : []; if (dfb.length >= 6) break; await sleep(100); }
  const dByF = f => dfb.filter(e => e.feature === f);
  const dNames = dfb.map(e => e.feature + ':' + e.name + ':' + e.mode).join(', ');
  ok(dByF('elder').some(e => e.name === 'CLAUDE' && e.mode === 'on') && dByF('elder').some(e => /TEST-RUNNER/.test(e.name) && e.event === 'PostToolUseFailure') && dByF('claims').some(e => e.name === 'CLAUDE' && e.mode === 'shadow' && e.event === 'Stop'), 'demo, feedback: il Nonno a CLAUDE e al test-runner, l\'affermazione senza prove in ombra → ' + dNames);
  ok(dByF('loop').some(e => e.mode === 'on' && /failed 2 times|fallito 2 volte/.test(e.text + e.sent)) && dByF('stale').some(e => /ARCHITECT/.test(e.name) && e.mode === 'shadow') && dByF('drift').some(e => e.mode === 'shadow'), 'demo, feedback: giro in tondo, file cambiato da un altro e ritorno al compito');
  const dfb2 = p2 ? (JSON.parse((await get(port, '/api/feedback/log?sid=' + p2.id)).body).entries || []) : [];
  ok(dfb2.some(e => e.feature === 'sessionLessons' && e.mode === 'on') && !core.feedbackLog.recent(p1.cwd).length && !core.feedbackLog.recent(p2.cwd).length, 'demo, feedback: le lezioni a inizio sessione sul piano 2, e niente nel registro vero');
  ok(core.feedbackSaid().some(x => x.sid === p1.id && x.feature === 'loop'), 'demo, feedback: i fumetti dell\'ufficio li mostrano');
  core.judgeFeedback(Date.now() + 20 * 60000);
  const dOc = JSON.parse((await get(port, '/api/feedback/log?sid=' + p1.id)).body).entries;
  const oc = f => (dOc.find(e => e.feature === f) || {}).outcome;
  const ocE = dOc.filter(e => e.feature === 'elder').map(e => e.name + '=' + e.outcome).sort().join(' ');
  ok(oc('loop') === 'helped' && oc('stale') === 'helped' && oc('claims') === 'ignored' && oc('drift') === 'unclear' && /CLAUDE=ignored/.test(ocE) && /TEST-RUNNER\S*=helped/.test(ocE), `demo, esiti: giro in tondo ${oc('loop')}, file cambiato ${oc('stale')}, affermazione ${oc('claims')}, deriva ${oc('drift')}, Nonno ${ocE}`);
  const bk404 = p1 ? await get(port, '/api/bottega', 'POST', JSON.stringify({ sid: p1.id, action: 'pin', id: 'nessuna' })) : { status: 0 };
  ok(bk404.status === 404, 'azione su una lezione che non c\'è → ' + bk404.status);
  const learned = core.learnLive();
  const fk = JSON.parse((await get(port, '/api/bottega?cwd=' + encodeURIComponent(fakeCwd))).body);
  const kindsFk = new Set((fk.lessons || []).map(l => l.kind));
  ok(learned > 0 && kindsFk.has('ghost-path') && kindsFk.has('loop-trap') && kindsFk.has('flaky-command'), `il libro impara da una sessione aperta: ${learned} casi, ${[...kindsFk].join(', ')}`);
  ok(core.learnLive() === 0, 'imparare di nuovo dalla stessa sessione non aggiunge nulla');
  {
    // lo storico: i passi della sessione aperta e il suo riassunto (la demo, che gira insieme, non lascia niente)
    core.history.summarize(core.state, { counts: core.sessionCounts }); core.history.flush();
    const hs = core.history.store;
    const mySteps = hs.collection('steps').find({ session: 'bottega-smoke-0001' });
    const demoIds = st.sessions.filter(x => x.demo).map(x => x.id);
    ok(mySteps.length === 4 && mySteps.every(x => x.project && x.outcome === 'error') && mySteps.filter(x => x.cmd === 'npm test' && x.action === 'verify').length === 3 && mySteps.some(x => x.action === 'read' && x.target === 'src/vecchio.ts') && hs.collection('sessions').get('bottega-smoke-0001') !== null &&
      hs.collection('steps').count({ session: { $in: demoIds } }) === 0 && hs.collection('sessions').count({ _id: { $in: demoIds } }) === 0,
      `storico: ${mySteps.length} passi e il riassunto della sessione aperta; niente della demo`);
    // il pacco nello storico (2.19, C9): le quattro chiamate della sessione aperta, solo numeri; niente della demo
    core.parcelHistory.sweep(core.state, { now: Date.now() + 3600000 });
    core.history.summarize(core.state, { counts: core.sessionCounts }); core.history.flush();
    const myParcels = hs.collection('parcels').find({ session: 'bottega-smoke-0001' });
    const mySum = hs.collection('sessions').get('bottega-smoke-0001');
    ok(myParcels.length === 4 && myParcels.every(x => x.agent === 'main' && x.project && x.total === 10) && hs.collection('parcels').count({ session: { $in: demoIds } }) === 0 && mySum && Number.isFinite(mySum.tool_results_share) && Number.isFinite(mySum.context_rent),
      `storico: il pacco delle ${myParcels.length} chiamate della sessione aperta, i suoi numeri nel riassunto (risultati degli strumenti ${mySum && mySum.tool_results_share}%); niente della demo`);
    const sumS = hs.collection('sessions').get('bottega-smoke-0001');
    ok(sumS && sumS.surprises >= 1 && sumS.loops >= 1 && Number.isFinite(sumS.claims) && Number.isFinite(sumS.stale) && Number.isFinite(sumS.stuck) && Number.isFinite(sumS.flaky) && sumS.lessons === 0,
      `storico: il riassunto della sessione ha i conteggi (sorprese ${sumS && sumS.surprises}, giri in tondo ${sumS && sumS.loops}, bloccato ${sumS && sumS.stuck}, instabili ${sumS && sumS.flaky}, affermazioni senza prove ${sumS && sumS.claims}, memorie vecchie ${sumS && sumS.stale})`);
    // la ricerca nei passi salvati (S12b)
    const sr = JSON.parse((await get(port, '/api/history/search?command=' + encodeURIComponent('npm test') + '&cwd=' + encodeURIComponent(fakeCwd))).body);
    const srF = JSON.parse((await get(port, '/api/history/search?file=vecchio&cwd=' + encodeURIComponent(fakeCwd))).body);
    const srBad = await get(port, '/api/history/search?cwd=' + encodeURIComponent(fakeCwd));
    ok(sr.ok && sr.results.length === 3 && sr.results.every(x => x.cmd === 'npm test' && x.outcome === 'error' && x.session === 'bottega-smoke-0001') && srF.ok && srF.results.length === 1 && srF.results[0].target === 'src/vecchio.ts' && srBad.status === 400,
      `ricerca nell'archivio: i ${sr.results && sr.results.length} «npm test» falliti della sessione aperta, il file citato, una richiesta vuota rifiutata`);
    // lo storico nel tempo (S12)
    const rep = JSON.parse((await get(port, '/api/report')).body);
    // con la demo accesa il report mostra la tendenza dei suoi dati finti; quella vera si controlla quando la demo finisce
    ok(rep.trend && Object.keys(rep.trend.metrics).join() === 'loops,stuck,surprises,claims' && rep.trend.demo === true && rep.trend.min === 5 && rep.totals,
      `report giornaliero con la demo accesa: la tendenza della settimana dai dati finti (${rep.trend && rep.trend.recent} sessioni)`);
    const hy = JSON.parse((await get(port, '/api/history?metric=all&cwd=' + encodeURIComponent(fakeCwd))).body);
    const hy1 = JSON.parse((await get(port, '/api/history?metric=loops&bucket=day')).body);
    const hyBad = await get(port, '/api/history?metric=boh');
    const lastWeek = hy.metrics && hy.metrics.loops.buckets[hy.metrics.loops.buckets.length - 1];
    ok(hy.ok && Object.keys(hy.metrics).length === 19 && hy.metrics.missed_fears && hy.metrics.tool_results_share && hy.metrics.context_rent.trend && hy.metrics.loops.buckets.length === 26 && lastWeek.sessions >= 1 && lastWeek.sum >= 1 && hy.metrics.loops.trend.verdict === 'not-enough' && Array.isArray(hy.metrics.feedback.buckets) &&
      hy1.ok && hy1.bucket === 'day' && hy1.buckets.length >= 176 && hy1.buckets.length <= 182 && hyBad.status === 400,
      `storico, /api/history: 19 metriche (con le tre della paura e le cinque del pacco), 26 settimane, la sessione aperta nell'ultima (giri in tondo ${lastWeek && lastWeek.sum}); per giorno; una metrica sconosciuta rifiutata (${hy.ok && Object.keys(hy.metrics).length} metriche, ${hy.metrics && hy.metrics.loops.buckets.length} settimane, ${hy1.buckets && hy1.buckets.length} giorni, ${hy.metrics && hy.metrics.loops.trend.verdict}, ${hyBad.status})`);
    const rr = await core.retention();
    ok(rr && rr.limitBytes === 200 * 1048576 && rr.trimmedForSize === 0 && Object.values(rr.removed).every(n => n === 0) && hs.collection('steps').count({ session: 'bottega-smoke-0001' }) === 4 && JSON.parse(hs.getMeta('retentionLast')).at === rr.at,
      'storico: la conservazione gira nel motore e lascia stare i passi recenti');
  }
  // dall'archivio, da sé e in background (senza il bottone): la sessione aperta si salta, quella passata si legge una volta sola
  let fk2 = {};
  for (let k = 0; k < 40; k++) { await sleep(100); fk2 = JSON.parse((await get(port, '/api/bottega?cwd=' + encodeURIComponent(fakeCwd))).body); if (fk2.learning && !fk2.learning.running) break; }
  const gl = (fk2.lessons || []).find(l => l.kind === 'ghost-path');
  ok(fk2.learning && fk2.learning.total === 1 && fk2.learnedSessions === 1 && gl && gl.sessions.length === 2 && gl.level === 'lesson', `imparare dall'archivio da sé: ${fk2.learnedSessions} sessione letta, il percorso inventato ora è una lezione (${gl ? gl.sessions.length : 0} sessioni)`);
  const lr2 = JSON.parse((await get(port, '/api/bottega/learn', 'POST', JSON.stringify({ cwd: fakeCwd }))).body);
  ok(lr2.ok && lr2.learning.total === 0, 'una sessione già letta e non cambiata non si rilegge');
  core.bottega.save();
  const books = JSON.parse((await get(port, '/api/bottega/list')).body);
  const fb = (books.books || []).find(b => b.cwd === fakeCwd);
  ok(fb && fb.strong >= 1 && fb.name === 'progetto', `scheda BOTTEGA: ${books.books ? books.books.length : 0} libri, «${fb && fb.name}» con ${fb && fb.strong} lezioni`);
  const byKey = fb ? JSON.parse((await get(port, '/api/bottega?key=' + fb.key)).body) : {};
  ok(byKey.ok && byKey.lessons.length === fk2.lessons.length, 'il libro si apre anche dalla sua chiave');
  const ev = gl && gl.evidence.find(e => e.sid === 'bottega-smoke-0000');
  const rp = ev ? JSON.parse((await get(port, '/api/replay', 'POST', JSON.stringify({ action: 'start', key: ev.sid, at: ev.t }))).body) : {};
  ok(rp.ok, 'dalla prova al replay della sessione, da quel momento');
  await get(port, '/api/replay', 'POST', JSON.stringify({ action: 'stop' }));
  // CLAUDE.md, solo nella cartella di prova: anteprima, niente senza conferma, poi aggiunta e sostituzione
  fs.mkdirSync(fakeCwd, { recursive: true });
  const cmdFile = path.join(fakeCwd, 'CLAUDE.md'), orig = Buffer.from('# Progetto\r\n\r\nRegole mie, da non toccare.\r\n');
  fs.writeFileSync(cmdFile, orig);
  const pv = JSON.parse((await get(port, '/api/bottega/claudemd?cwd=' + encodeURIComponent(fakeCwd))).body);
  ok(pv.ok && pv.writable && /^## /.test(pv.markdown) && pv.path === cmdFile, 'CLAUDE.md: anteprima della sezione e percorso');
  const nc = await get(port, '/api/bottega/claudemd', 'POST', JSON.stringify({ cwd: fakeCwd }));
  ok(nc.status === 400 && fs.readFileSync(cmdFile).equals(orig), 'CLAUDE.md: senza conferma non si scrive nulla');
  // 2.18, SEC-PI-2: si scrive solo il testo dell'anteprima, riconosciuto dalla sua impronta
  const ns = JSON.parse((await get(port, '/api/bottega/claudemd', 'POST', JSON.stringify({ cwd: fakeCwd, confirm: true }))).body);
  ok(!ns.ok && ns.error === 'changed' && fs.readFileSync(cmdFile).equals(orig), 'CLAUDE.md: senza l\'impronta dell\'anteprima non si scrive nulla');
  const w1 = JSON.parse((await get(port, '/api/bottega/claudemd', 'POST', JSON.stringify({ cwd: fakeCwd, confirm: true, sha256: pv.sha256 }))).body);
  const after = fs.readFileSync(cmdFile);
  ok(w1.ok && w1.mode === 'append' && after.slice(0, orig.length).equals(orig) && after.includes('<!-- platypus:bottega:start -->') && after.includes('\r\n- '), 'CLAUDE.md: sezione aggiunta in fondo, il resto identico byte per byte (anche i CRLF)');
  const w2 = JSON.parse((await get(port, '/api/bottega/claudemd', 'POST', JSON.stringify({ cwd: fakeCwd, confirm: true, sha256: pv.sha256 }))).body);
  ok(w2.ok && w2.mode === 'replace' && fs.existsSync(cmdFile + '.platypus-backup') && fs.readFileSync(cmdFile).equals(after), 'CLAUDE.md: la seconda volta sostituisce la sezione, con la copia di sicurezza');
  const pd = JSON.parse((await get(port, `/api/bottega/claudemd?sid=${p1.id}`)).body);
  const wd = await get(port, '/api/bottega/claudemd', 'POST', JSON.stringify({ sid: p1.id, confirm: true }));
  ok(pd.ok && !pd.writable && pd.reason === 'demo' && wd.status === 409, 'CLAUDE.md: sulla demo solo «Copia»');
  const hn = JSON.parse((await get(port, '/api/bottega/hints?sid=bottega-smoke-0001')).body);
  ok(hn.ok && Array.isArray(hn.hints), `il Nonno risponde: ${hn.hints ? hn.hints.length : '-'} cose da dire`);
  core.state.setSettings({ bottegaLearn: false });
  const off = await get(port, '/api/bottega/learn', 'POST', JSON.stringify({ cwd: fakeCwd }));
  ok(off.status === 409 && core.learnLive() === 0, 'apprendimento spento: niente dal vivo né dall\'archivio → ' + off.status);
  core.state.setSettings({ bottegaLearn: true });
  const bkDemo = JSON.parse((await get(port, `/api/bottega?sid=${p1.id}`)).body);
  ok(bkDemo.ok && bkDemo.lessons.length === bk.lessons.length && bkDemo.lessons.every(l => l.count === bk.lessons.find(x => x.id === l.id).count), 'la demo non impara dal vivo: il suo libro resta quello finto');
  core.bottega.save();
  ok(!fs.existsSync(path.join(tmp, 'bottega', bk.key + '.json')), 'il libro della demo non finisce sul disco');
  // scenario della sorpresa: catena completa e un agente che cerca altrove
  const chain = sc.ok ? sc.surprises.find(x => x.refs && x.refs.some(r => r.file === 'src/auth/refresh.ts' && r.line === 42)) : null;
  ok(chain && chain.value === 1 && chain.reasons.includes('usedToWork') && !chain.reasons.includes('tdd'), `scenario: il test che prima passava fallisce, sorpresa forte (${chain ? Math.round(chain.value * 100) + '%' : '-'})`);
  ok(chain && chain.cause === 'follows' && chain.reaction === 'corrects' && chain.chain.complete, 'scenario: segue la traccia fino a refresh.ts e la catena si chiude con i test di nuovo verdi');
  const away = sc.ok ? sc.surprises.find(x => x.refs && x.refs.some(r => r.file === 'src/db/migrate.ts')) : null;
  ok(away && away.cause === 'elsewhere' && away.chain.fix && /Menu\.tsx$/.test(away.chain.fix.target), 'scenario: l\'errore cita migrate.ts, il PLAN modifica Menu.tsx (cerca altrove)');
  const hook = await get(port, '/platypus-hook', 'POST', JSON.stringify({ session_id: 'smoke-1', hook_event_name: 'PreToolUse', cwd: tmp, tool_name: 'Read', tool_input: { file_path: 'a.txt' } }));
  ok(hook.status === 204, 'hook ricevuto → ' + hook.status);
  // T2 (Tauri): le notifiche le decide il motore. Electron le ascolta nel suo processo (core.notify), Tauri dallo stream
  // /api/shell/events: un permesso chiesto mentre la demo gira deve arrivare a tutti e due, una volta sola
  const inProc = [];
  const onNotify = e => inProc.push(e);
  core.notify.on('notify', onNotify);
  const shellSt = shellEvents(port);
  await shellSt.ready;
  const c0 = await shellSt.wait(e => e.event === 'counts');
  ok(shellSt.status() === 200 && c0 && typeof c0.data.waiting === 'number' && c0.data.sessions >= 4, `stream delle shell: contatori subito (${c0 ? JSON.stringify(c0.data) : '-'})`);
  // T4: il menu dell'icona di Tauri, con i testi già tradotti e lo stato delle voci
  const m0 = await shellSt.wait(e => e.event === 'menu');
  const mt = (m0 && m0.data.texts) || {};
  ok(m0 && m0.data.demo === true && m0.data.hooks === false && m0.data.base === base && ['show', 'pin', 'demo', 'notify', 'cowork', 'hooksOn', 'hooksOff', 'report', 'browser', 'folder', 'quit', 'askTitle', 'askYes'].every(k => typeof mt[k] === 'string' && mt[k]) && mt.failed.includes('{error}'), `stream delle shell: il menu (demo accesa, hook no, cartella di Claude Code) → «${mt.show}», «${mt.hooksOn}»`);
  ok(c0 && typeof c0.data.label === 'string' && c0.data.label.includes(String(c0.data.sessions)) && /^Platypus — /.test(c0.data.tooltip), `stream delle shell: la prima voce e il suggerimento dell'icona → «${c0 && c0.data.label}»`);
  const perm = await get(port, '/platypus-hook/permission', 'POST', JSON.stringify({ session_id: 'smoke-1', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }));
  ok(perm.status === 204, 'permesso senza finestre aperte: decide il terminale (lo stream delle shell non conta come finestra) → ' + perm.status);
  const nWait = await shellSt.wait(e => e.event === 'notify' && e.data.kind === 'wait' && e.data.sid === 'smoke-1');
  ok(nWait && nWait.data.key === 'wait:smoke-1:main' && /CLAUDE/.test(nWait.data.title) && /ls/.test(nWait.data.body), 'stream delle shell: la notifica del permesso → ' + (nWait ? nWait.data.title + ' | ' + nWait.data.body.replace(/\n/g, ' / ') : '-'));
  ok(inProc.filter(e => e.sid === 'smoke-1').length === 1 && inProc[0].title === (nWait && nWait.data.title), 'Electron: la stessa notifica nel suo processo, una volta sola');
  ok(!!(await shellSt.wait(e => e.event === 'counts' && e.data.waiting >= 1)), 'stream delle shell: i contatori vedono l\'attesa');
  await sleep(700);
  ok(shellSt.events.filter(e => e.event === 'notify' && e.data.sid === 'smoke-1').length === 1, 'nessun doppione della notifica');
  // 2.14 (R6): una richiesta di permesso rischiosa dice livello, perché, prudenza mancante e se si torna indietro
  await get(port, '/platypus-hook/permission', 'POST', JSON.stringify({ session_id: 'smoke-risk', cwd: tmp, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git push --force origin main' } }));
  const nRisk = await shellSt.wait(e => e.event === 'notify' && e.data.kind === 'wait' && e.data.sid === 'smoke-risk');
  const stRisk = JSON.parse((await get(port, '/api/state')).body).sessions.find(s => s.id === 'smoke-risk');
  ok(nRisk && /IRREVERSIB/.test(nRisk.data.body) && /(Non si torna indietro|no going back)/.test(nRisk.data.body) && stRisk && stRisk.main.perm && stRisk.main.perm.level === 3 && stRisk.main.perm.missed === true,
    'paura, permesso: la notifica e lo stato dicono che è irreversibile → ' + (nRisk ? nRisk.data.body.replace(/\n/g, ' / ') : '-'));
  core.notify.off('notify', onNotify);
  shellSt.close();
  const shellBad = shellEvents(port, { Origin: 'http://127.0.0.1:1' });
  await shellBad.ready;
  const shellHost = shellEvents(port, { Host: 'evil.example:' + port });
  await shellHost.ready;
  ok(shellBad.status() === 403 && shellHost.status() === 403, `stream delle shell: un'altra origine → ${shellBad.status()}, un altro Host → ${shellHost.status()}`);
  shellBad.close(); shellHost.close();
  // feedback agli agenti (2.11): l'hook sincrono risponde sempre, e quando non ha niente da dire Claude Code non riceve nulla
  const fbMod = require(path.join(__dirname, '..', 'src', 'core', 'feedback'));
  const fbIn = (ev, extra = {}) => JSON.stringify({ session_id: 'fb-none', hook_event_name: ev, cwd: tmp, tool_name: 'Bash', tool_input: { command: 'npm test' }, ...extra });
  const fb0 = await get(port, '/platypus-hook/feedback', 'POST', fbIn('PostToolUse'));
  ok(fb0.status === 204 && fb0.body === '', 'feedback senza regole: 204 e corpo vuoto → ' + fb0.status);
  ok(!JSON.parse((await get(port, '/api/state')).body).sessions.some(s => s.id === 'fb-none'),'feedback: l\'hook non crea sessioni né tocca lo stato');
  const fbSay = () => ({ text: 'npm test is flaky here: rerun it once before investigating.', lessonId: 'L-smoke' });
  const fbRule = { feature: 'elder', run: fbSay };
  // le prove usano regole loro: quelle vere si mettono da parte e tornano alla fine
  const fbKeep = Object.fromEntries(Object.entries(fbMod.RULES).map(([ev, l]) => [ev, l.slice()]));
  const fbOnly = (ev, ...rs) => fbMod.RULES[ev].splice(0, Infinity, ...rs);
  for (const ev of Object.keys(fbMod.RULES)) fbOnly(ev);
  fbOnly('PostToolUseFailure', fbRule);
  const fbFail = extra => get(port, '/platypus-hook/feedback', 'POST', fbIn('PostToolUseFailure', { error: 'Exit code 1', ...extra }));
  const fbOffR = await fbFail();
  ok(fbOffR.status === 204 && core.feedbackLog.recent(tmp).length === 0, 'feedback, funzione spenta (come di base): niente all\'agente e niente nel registro → ' + fbOffR.status);
  core.state.setSettings({ fbElder: 'shadow' });
  const fbSh = await fbFail();
  let fbLog = core.feedbackLog.recent(tmp);
  ok(fbSh.status === 204 && fbLog.length === 1 && fbLog[0].mode === 'shadow' && fbLog[0].feature === 'elder' && fbLog[0].agent === 'main' && /^Platypus: npm test/.test(fbLog[0].text), 'feedback in ombra: niente all\'agente, ma nel registro c\'è che cosa avrebbe detto → ' + fbSh.status);
  core.state.setSettings({ fbElder: 'on' });
  const fb1 = await fbFail({ session_id: 'fb-on' });
  let fb1j = {}; try { fb1j = JSON.parse(fb1.body); } catch {}
  ok(fb1.status === 200 && fb1j.hookSpecificOutput && fb1j.hookSpecificOutput.hookEventName === 'PostToolUseFailure' && /^Platypus: npm test is flaky/.test(fb1j.hookSpecificOutput.additionalContext), 'feedback acceso: il contesto arriva nella forma di Claude Code → ' + fb1.status);
  const fbRep = await fbFail({ session_id: 'fb-on' });
  const fbSub = await fbFail({ session_id: 'fb-on', agent_id: 'sub-1' });
  ok(fbRep.status === 204 && fbSub.status === 200, `feedback: allo stesso agente non due volte di fila (${fbRep.status}), a un sottoagente sì (${fbSub.status})`);
  const fbMute = JSON.parse((await get(port, '/api/bottega', 'POST', JSON.stringify({ cwd: tmp, action: 'mute' }))).body);
  const fbMuted = await fbFail({ session_id: 'fb-muted' });
  const fbView = JSON.parse((await get(port, '/api/bottega?cwd=' + encodeURIComponent(tmp))).body);
  await get(port, '/api/bottega', 'POST', JSON.stringify({ cwd: tmp, action: 'unmute' }));
  ok(fbMute.ok && fbMute.mute === true && fbView.mute === true && fbMuted.status === 204 && !core.feedbackLog.recent(tmp).some(e => e.sid === 'fb-muted'), 'feedback: un progetto zittito dal Libro non riceve né registra messaggi → ' + fbMuted.status);
  // 2.14 (R8): la guardia, per progetto, dalla rotta vera dell'hook e dalle azioni del Libro
  {
    const GS = 'guard-smoke-1';
    core.state.applyTranscriptLine(GS, null, { type: 'user', timestamp: new Date().toISOString(), cwd: tmp, entrypoint: 'cli', message: { role: 'user', content: 'sistema il login' } });
    let gn = 0;
    const pre = cmd => JSON.stringify({ hook_event_name: 'PreToolUse', session_id: GS, cwd: tmp, tool_name: 'Bash', tool_input: { command: cmd }, tool_use_id: 'g-' + (++gn) });
    const post = body => get(port, '/api/bottega', 'POST', JSON.stringify({ cwd: tmp, ...body }));
    const g0 = await get(port, '/platypus-hook/feedback', 'POST', pre('git push --force origin main'));
    const gOn = JSON.parse((await post({ action: 'guard', mode: 'on' })).body);
    const g1 = await get(port, '/platypus-hook/feedback', 'POST', pre('git push --force origin main'));
    let g1j = {}; try { g1j = JSON.parse(g1.body); } catch {}
    const g2 = await get(port, '/platypus-hook/feedback', 'POST', pre('git status'));
    ok(g0.status === 204 && gOn.ok && gOn.guard === 'on' && g1.status === 200 && g1j.hookSpecificOutput && g1j.hookSpecificOutput.permissionDecision === 'ask' && /IRREVERSIB/.test(g1j.hookSpecificOutput.permissionDecisionReason || '') && g2.status === 204,
      `guardia: spenta → ${g0.status}; accesa dal Libro → "ask" con il motivo per un push forzato su main; un comando innocuo → ${g2.status}`);
    const acc = JSON.parse((await post({ action: 'accept', rule: 'git-push-main' })).body);
    await post({ action: 'accept', rule: 'git-push-force-shared' });
    const g3 = await get(port, '/platypus-hook/feedback', 'POST', pre('git push --force origin main'));
    const fz = JSON.parse((await get(port, '/api/fear?cwd=' + encodeURIComponent(tmp))).body);
    ok(acc.ok && acc.accepted['git-push-main'] > 0 && g3.status === 204 && fz.guard === 'on' && fz.accepted.length === 2 && fz.accepted[0].text && typeof fz.hooks.feedback === 'boolean' && typeof fz.hooks.outdated === 'boolean',
      `guardia: con le regole accettate come normali qui tace (${g3.status}); /api/fear dà la modalità, le regole accettate e lo stato degli hook`);
    const badMode = await post({ action: 'guard', mode: 'deny' }), badRule = await post({ action: 'accept', rule: 'nessuna' });
    const foreignG = await new Promise(resolve => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/bottega', method: 'POST', headers: { Origin: 'http://localhost:3000', 'Content-Type': 'text/plain' } }, res => { res.resume(); resolve(res.statusCode); });
      req.on('error', () => resolve(0)); req.end(JSON.stringify({ cwd: tmp, action: 'guard', mode: 'off' }));
    });
    const stillOn = core.bottega.guardOf(tmp);
    ok(badMode.status === 400 && badRule.status === 400 && foreignG === 403 && stillOn === 'on', `guardia: un modo o una regola che non esistono → ${badMode.status}, ${badRule.status}; da un'altra origine → ${foreignG}, e resta ${stillOn}`);
    await post({ action: 'unaccept', rule: 'git-push-main' });
    await post({ action: 'unaccept', rule: 'git-push-force-shared' });
    // una risposta calcolata tardi non parte: nel registro la domanda è «late», e il report non la conta (R22-BOOK-4)
    const G = require('../src/core/guard'), decide = G.decide;
    G.decide = o => { const r = decide(o), t0 = Date.now(); while (Date.now() - t0 < 350); return r; };
    let gLate; try { gLate = await get(port, '/platypus-hook/feedback', 'POST', pre('git push --force origin main')); } finally { G.decide = decide; }
    const lateRow = core.feedbackLog.recent(tmp).filter(e => e.feature === 'guard')[0] || {};
    ok(gLate.status === 204 && lateRow.outcome === 'late' && lateRow.toolUseId === 'g-' + gn, `guardia: in ritardo non chiede (${gLate.status}) e nel registro resta «${lateRow.outcome}»`);
    const gOff = JSON.parse((await post({ action: 'guard', mode: 'off' })).body);
    const g4 = await get(port, '/platypus-hook/feedback', 'POST', pre('git push --force origin main'));
    const logG = core.feedbackLog.recent(tmp).filter(e => e.feature === 'guard' && e.outcome !== 'late');
    ok(gOff.guard === 'off' && g4.status === 204 && logG.length === 1 && logG[0].mode === 'on' && logG[0].event === 'PreToolUse', `guardia: rispenta → ${g4.status}; nel registro una domanda sola (${logG.length})`);
  }
  fbOnly('PostToolUseFailure');
  fbOnly('PostToolUse', { feature: 'elder', run: () => { throw new Error('regola rotta'); } });
  const fb2 = await get(port, '/platypus-hook/feedback', 'POST', fbIn('PostToolUse', { session_id: 'fb-broken' }));
  fbOnly('PostToolUse');
  ok(fb2.status === 204, 'feedback, una regola che lancia: 204, mai un errore → ' + fb2.status);
  fbOnly('PostToolUse', { feature: 'elder', run: () => { const t = Date.now(); while (Date.now() - t < 350); return fbSay(); } }); // più lenta del tempo massimo
  const lateBefore = core.feedbackStats.late;
  const fb3 = await get(port, '/platypus-hook/feedback', 'POST', fbIn('PostToolUse', { session_id: 'fb-slow' }));
  fbOnly('PostToolUse');
  fbLog = core.feedbackLog.recent(tmp);
  ok(fb3.status === 204 && core.feedbackStats.late === lateBefore + 1 && fbLog.some(e => e.sid === 'fb-slow' && e.outcome === 'late'), `feedback oltre i 300 ms: la risposta in ritardo non si manda, e il registro lo dice → ${fb3.status} (in ritardo: ${core.feedbackStats.late})`);
  core.state.setSettings({ fbElder: 'off' });
  for (const [ev, l] of Object.entries(fbKeep)) fbOnly(ev, ...l);
  // B1 · le lezioni del progetto a inizio sessione, con la regola vera e il libro imparato poco sopra
  const fbStart = sid => get(port, '/platypus-hook/feedback', 'POST', JSON.stringify({ session_id: sid, hook_event_name: 'SessionStart', source: 'startup', cwd: fakeCwd }));
  ok((await fbStart('fb-start-off')).status === 204, 'lezioni a inizio sessione: spente di base, niente');
  core.state.setSettings({ fbSessionLessons: 'on' });
  const fbI18n = require(path.join(__dirname, '..', 'src', 'i18n')), fbLangWas = fbI18n.getLang();
  fbI18n.setLang('it'); // l'ufficio in italiano: il messaggio all'agente resta in inglese
  // più sopra la prova del CLAUDE.md ha scritto davvero la sezione in questo progetto: la mettiamo da parte e poi torna
  const fbMd = path.join(fakeCwd, 'CLAUDE.md'), fbMdWas = fs.existsSync(fbMd) ? fs.readFileSync(fbMd) : null;
  fs.rmSync(fbMd, { force: true });
  const fbS = await fbStart('fb-start-1');
  let fbSj = {}; try { fbSj = JSON.parse(fbS.body); } catch {}
  const fbCtx = (fbSj.hookSpecificOutput && fbSj.hookSpecificOutput.additionalContext) || '';
  ok(fbS.status === 200 && fbSj.hookSpecificOutput.hookEventName === 'SessionStart' && /^Platypus \(project memory\)/.test(fbCtx) && /\n- .*vecchio\.ts.*doesn't exist/.test(fbCtx), 'lezioni a inizio sessione: arrivano in inglese anche con l\'ufficio in italiano → ' + fbS.status + ' «' + fbCtx.split('\n').slice(1, 2).join('') + '»');
  ok(core.feedbackLog.recent(fakeCwd).some(e => e.sid === 'fb-start-1' && e.feature === 'sessionLessons' && e.mode === 'on' && e.event === 'SessionStart'), 'lezioni a inizio sessione: il messaggio resta nel registro del progetto');
  fs.mkdirSync(fakeCwd, { recursive: true });
  // 2.18, SEC-MD-3: non si ripetono le lezioni che la sezione contiene davvero; una sezione senza quelle lezioni non le spegne
  fs.writeFileSync(fbMd, '# Progetto\n\n<!-- platypus:bottega:start -->\n## Lezioni\n<!-- platypus:bottega:end -->\n');
  const fbS1b = await fbStart('fb-start-1b');
  ok(fbS1b.status === 200 && /vecchio\.ts/.test(fbS1b.body), 'lezioni a inizio sessione: una sezione che non le contiene non le spegne → ' + fbS1b.status);
  const fbPv = JSON.parse((await get(port, '/api/bottega/claudemd?cwd=' + encodeURIComponent(fakeCwd))).body);
  fs.writeFileSync(fbMd, '# Progetto\n\n<!-- platypus:bottega:start -->\n' + fbPv.markdown + '\n<!-- platypus:bottega:end -->\n');
  const fbS2 = await fbStart('fb-start-2');
  ok(fbS2.status === 204, 'lezioni a inizio sessione: se il CLAUDE.md ha già la sezione non si ripetono → ' + fbS2.status);
  if (fbMdWas) fs.writeFileSync(fbMd, fbMdWas); else fs.rmSync(fbMd, { force: true });
  ok(fbI18n.getLang() === 'it', 'e la lingua dell\'ufficio resta quella di prima');
  fbI18n.setLang(fbLangWas);
  core.state.setSettings({ fbSessionLessons: 'off' });
  // B2 · il Nonno parla all'agente: un comando che il libro conosce come instabile fallisce di nuovo, scritto in un altro modo
  const fbFlaky = core.bottega.view(fakeCwd).lessons.find(l => l.kind === 'flaky-command' && l.level === 'lesson');
  const fbElderIn = (sid, extra = {}) => get(port, '/platypus-hook/feedback', 'POST', JSON.stringify({ session_id: sid, hook_event_name: 'PostToolUseFailure', cwd: fakeCwd, tool_name: 'Bash', tool_input: { command: 'cd ' + fakeCwd.replace(/\\/g, '/') + ' && CI=1 ' + (fbFlaky ? fbFlaky.key : 'x') + ' 2>&1 | tail -5' }, error: 'Exit code 1\nFAIL', ...extra }));
  ok(fbFlaky && (await fbElderIn('fb-elder-off')).status === 204, 'il Nonno all\'agente: spento di base, niente');
  core.state.setSettings({ fbElder: 'on' });
  const fbE = await fbElderIn('fb-elder-1');
  let fbEj = {}; try { fbEj = JSON.parse(fbE.body); } catch {}
  const fbEt = (fbEj.hookSpecificOutput && fbEj.hookSpecificOutput.additionalContext) || '';
  ok(fbE.status === 200 && fbEj.hookSpecificOutput.hookEventName === 'PostToolUseFailure' && /^Platypus: /.test(fbEt) && fbEt.includes(fbFlaky.key), 'il Nonno all\'agente, acceso: la lezione arriva dopo il comando fallito → ' + fbE.status + ' «' + fbEt.slice(0, 90) + '…»');
  ok(core.feedbackGate.told('fb-elder-1', 'main', fbFlaky.id) && core.feedbackLog.recent(fakeCwd).some(e => e.sid === 'fb-elder-1' && e.feature === 'elder' && e.lessonId === fbFlaky.id), 'il Nonno all\'agente: l\'ufficio sa che gliel\'ha detto, e resta nel registro');
  const fbE2 = await fbElderIn('fb-elder-2', { tool_input: { command: 'git status' } });
  ok(fbE2.status === 204, 'il Nonno all\'agente: un comando senza lezione fallisce e basta → ' + fbE2.status);
  core.state.setSettings({ fbElder: 'off' });
  // B3 · fuori dal giro in tondo: nella sessione aperta «npm test» è già fallito tre volte allo stesso modo; l'hook porta il quarto
  const fbLoopIn = (extra = {}) => get(port, '/platypus-hook/feedback', 'POST', JSON.stringify({ session_id: 'bottega-smoke-0001', hook_event_name: 'PostToolUseFailure', cwd: fakeCwd, tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: 't5', error: 'Exit code 1\nFAIL src/a.test.ts\nTests: 1 failed', ...extra }));
  ok((await fbLoopIn()).status === 204, 'giro in tondo: spento di base, niente');
  core.state.setSettings({ fbLoop: 'on' });
  const fbL0 = await fbLoopIn({ tool_input: { command: 'npm run lint' } });
  const fbL1 = await fbLoopIn({ agent_id: 'sub-che-non-esiste' });
  ok(fbL0.status === 204 && fbL1.status === 204, `giro in tondo: un altro comando (${fbL0.status}) o un agente che l'ufficio non conosce (${fbL1.status}) → niente`);
  const fbL = await fbLoopIn();
  let fbLj = {}; try { fbLj = JSON.parse(fbL.body); } catch {}
  const fbLt = (fbLj.hookSpecificOutput && fbLj.hookSpecificOutput.additionalContext) || '';
  ok(fbL.status === 200 && /^Platypus: this command failed 4 times in a row with the same error and no edit in between\./.test(fbLt) && !/a\.test\.ts/.test(fbLt), 'giro in tondo, acceso: i tentativi di prima vengono dallo stato dell\'ufficio → ' + fbL.status + ' «' + fbLt.slice(0, 80) + '…»');
  ok(core.feedbackLog.recent(fakeCwd).some(e => e.sid === 'bottega-smoke-0001' && e.feature === 'loop' && e.mode === 'on' && e.event === 'PostToolUseFailure'), 'giro in tondo: il messaggio resta nel registro del progetto');
  ok((await fbLoopIn({ tool_use_id: 't6' })).status === 204, 'giro in tondo: lo stesso avviso non torna allo stesso agente');
  core.state.setSettings({ fbLoop: 'off' });
  // B4 · memoria non aggiornata: il principale legge un file, un sottoagente lo modifica, il principale lo riscrive.
  // Nella 2.11 resta in ombra: niente all'agente, la riga nel registro.
  const fbStSid = 'fb-stale-0001', fbStFile = path.join(fakeCwd, 'src', 'carrello.ts'), fbStT0 = Date.now() - 20000;
  const fbStLine = (k, role, content) => ({ type: role, timestamp: new Date(fbStT0 + k * 1000).toISOString(), sessionId: fbStSid, cwd: fakeCwd, message: role === 'assistant' ? { id: 'fbst' + k, role, content, usage: { input_tokens: 10, output_tokens: 10 } } : { role, content } });
  core.state.applyTranscriptLine(fbStSid, null, fbStLine(1, 'assistant', [{ type: 'tool_use', id: 'st1', name: 'Read', input: { file_path: fbStFile } }]));
  core.state.applyTranscriptLine(fbStSid, null, fbStLine(2, 'user', [{ type: 'tool_result', tool_use_id: 'st1', content: 'export const carrello = {}' }]));
  core.state.applyTranscriptLine(fbStSid, 'sub-stale', fbStLine(3, 'assistant', [{ type: 'tool_use', id: 'st2', name: 'Edit', input: { file_path: fbStFile, old_string: 'a', new_string: 'b' } }]), { meta: { agentType: 'Explore' } });
  core.state.applyTranscriptLine(fbStSid, 'sub-stale', fbStLine(4, 'user', [{ type: 'tool_result', tool_use_id: 'st2', content: 'The file has been updated.' }]), { meta: { agentType: 'Explore' } });
  const fbStIn = (extra = {}) => get(port, '/platypus-hook/feedback', 'POST', JSON.stringify({ session_id: fbStSid, hook_event_name: 'PostToolUse', cwd: fakeCwd, tool_name: 'Write', tool_input: { file_path: fbStFile, content: 'x' }, tool_response: {}, tool_use_id: 'st3', ...extra }));
  const fbStOff = await fbStIn();
  ok(fbStOff.status === 204 && !core.feedbackLog.recent(fakeCwd).some(e => e.feature === 'stale'), 'memoria non aggiornata: spenta di base, niente nemmeno nel registro');
  core.state.setSettings({ fbStale: 'on' });
  const fbStOwn = await fbStIn({ agent_id: 'sub-stale' });
  const fbSt = await fbStIn();
  const fbStE = core.feedbackLog.recent(fakeCwd).find(e => e.sid === fbStSid && e.feature === 'stale');
  ok(core.state.settings.fbStale === 'shadow' && fbStOwn.status === 204 && fbSt.status === 204 && fbStE && fbStE.mode === 'shadow' && fbStE.agent === 'main' && /^Platypus: you just rewrote `src\/carrello\.ts`, but EXPLORE changed it at \d\d:\d\d/.test(fbStE.text), 'memoria non aggiornata: chi l\'ha cambiato viene dallo stato dell\'ufficio, e resta in ombra → ' + fbSt.status + ' «' + (fbStE ? fbStE.text.slice(0, 70) : '-') + '…»');
  core.state.setSettings({ fbStale: 'off' });
  // B5 · affermazioni senza prove a fine turno: una modifica, nessun test, e l'agente si ferma dicendo «All tests pass».
  // Nella 2.11 resta in ombra: a Claude Code non arriva niente (nessun blocco), nel registro c'è che cosa avrebbe chiesto.
  const fbClT0 = Date.now() - 20000;
  const fbClTurn = (sid, withTest) => {
    const line = (k, role, content) => ({ type: role, timestamp: new Date(fbClT0 + k * 1000).toISOString(), sessionId: sid, cwd: fakeCwd, message: role === 'assistant' ? { id: sid + k, role, content, usage: { input_tokens: 10, output_tokens: 10 } } : { role, content } });
    core.state.applyTranscriptLine(sid, null, line(0, 'user', 'Sistema gli arrotondamenti del carrello'));
    core.state.applyTranscriptLine(sid, null, line(1, 'assistant', [{ type: 'tool_use', id: sid + '-e', name: 'Edit', input: { file_path: path.join(fakeCwd, 'src', 'carrello.ts'), old_string: 'a', new_string: 'b' } }]));
    core.state.applyTranscriptLine(sid, null, line(2, 'user', [{ type: 'tool_result', tool_use_id: sid + '-e', content: 'The file has been updated.' }]));
    if (!withTest) return;
    core.state.applyTranscriptLine(sid, null, line(3, 'assistant', [{ type: 'tool_use', id: sid + '-t', name: 'Bash', input: { command: 'npm test' } }]));
    core.state.applyTranscriptLine(sid, null, line(4, 'user', [{ type: 'tool_result', tool_use_id: sid + '-t', content: 'PASS src/carrello.test.ts\nTests: 12 passed, 12 total' }]));
  };
  fbClTurn('fb-claims-0001', false);
  fbClTurn('fb-claims-0002', true);
  const fbClIn = (sid, extra = {}) => get(port, '/platypus-hook/feedback', 'POST', JSON.stringify({ session_id: sid, hook_event_name: 'Stop', cwd: fakeCwd, stop_hook_active: false, last_assistant_message: 'Fixed the rounding in the cart. All tests pass.', ...extra }));
  const fbClOff = await fbClIn('fb-claims-0001');
  ok(fbClOff.status === 204 && !core.feedbackLog.recent(fakeCwd).some(e => e.feature === 'claims'), 'affermazioni a fine turno: spente di base, niente nemmeno nel registro');
  core.state.setSettings({ fbClaims: 'on' });
  const fbClAct = await fbClIn('fb-claims-0001', { stop_hook_active: true });
  const fbCl = await fbClIn('fb-claims-0001');
  const fbClOk = await fbClIn('fb-claims-0002');
  const fbClLog = core.feedbackLog.recent(fakeCwd).filter(e => e.feature === 'claims');
  ok(core.state.settings.fbClaims === 'shadow' && fbClAct.status === 204 && fbCl.status === 204 && fbCl.body === '' && fbClOk.status === 204, `affermazioni a fine turno: nella 2.11 nessun blocco arriva a Claude Code → ${fbCl.status}`);
  ok(fbClLog.length === 1 && fbClLog[0].sid === 'fb-claims-0001' && fbClLog[0].mode === 'shadow' && fbClLog[0].event === 'Stop' && fbClLog[0].tag === 'tests/ungrounded' && /^Platypus: you said «All tests pass\.», but no test ran after your last edit/.test(fbClLog[0].text), 'affermazioni a fine turno: nel registro solo il turno senza prove, con che cosa avrebbe chiesto «' + (fbClLog[0] ? fbClLog[0].text.slice(0, 80) : '-') + '…»');
  core.state.setSettings({ fbClaims: 'off' });
  // B6 · ritorno al compito (sperimentale): otto azioni sul compito, poi quattordici su tutt'altro. La stella polare
  // dell'ufficio dice «alla deriva»; nella 2.11 resta in ombra: niente all'agente, la riga nel registro.
  const fbDrSid = 'fb-drift-0001', fbDrT0 = Date.now() - 120000;
  const fbDrLine = (k, role, content) => ({ type: role, timestamp: new Date(fbDrT0 + k * 1000).toISOString(), sessionId: fbDrSid, cwd: fakeCwd, message: role === 'assistant' ? { id: 'fbdr' + k, role, content, usage: { input_tokens: 10, output_tokens: 10 } } : { role, content } });
  core.state.applyTranscriptLine(fbDrSid, null, fbDrLine(0, 'user', 'Fix the login token refresh in the auth module: expired tokens must be renewed'));
  const fbDrOn = ['src/auth/login.ts', 'src/auth/token.ts', 'src/auth/refresh.ts', 'src/auth/login-token.ts'], fbDrOff = ['src/ui/Menu.tsx', 'src/ui/theme/palette.css', 'src/ui/Sidebar.tsx', 'src/ui/Button.tsx', 'src/ui/icons/gradient.css'];
  for (let i = 0; i < 22; i++) {
    const on = i < 8, f = on ? fbDrOn[i % fbDrOn.length] : fbDrOff[i % fbDrOff.length];
    core.state.applyTranscriptLine(fbDrSid, null, fbDrLine(1 + 2 * i, 'assistant', [{ type: 'tool_use', id: 'dr' + i, name: 'Read', input: { file_path: path.join(fakeCwd, f) } }]));
    core.state.applyTranscriptLine(fbDrSid, null, fbDrLine(2 + 2 * i, 'user', [{ type: 'tool_result', tool_use_id: 'dr' + i, content: on ? 'export function refreshToken(login) { /* renew the expired auth token */ }' : 'export const sidebar = { color: palette.dark, hover: gradient }' }]));
  }
  const fbDrIn = () => get(port, '/platypus-hook/feedback', 'POST', JSON.stringify({ session_id: fbDrSid, hook_event_name: 'PostToolUse', cwd: fakeCwd, tool_name: 'Read', tool_input: { file_path: path.join(fakeCwd, 'src/ui/Menu.tsx') }, tool_response: {}, tool_use_id: 'dr21' }));
  const fbDrOffR = await fbDrIn();
  ok(fbDrOffR.status === 204 && !core.feedbackLog.recent(fakeCwd).some(e => e.feature === 'drift'), 'ritorno al compito: spento di base, niente nemmeno nel registro');
  core.state.setSettings({ fbDrift: 'on' });
  const fbDr = await fbDrIn();
  const fbDrE = core.feedbackLog.recent(fakeCwd).find(e => e.sid === fbDrSid && e.feature === 'drift');
  const fbDrMind = JSON.parse((await get(port, `/api/agentmind?sid=${fbDrSid}&aid=main`)).body);
  const fbDrLast = fbDrMind.align && fbDrMind.align[fbDrMind.align.length - 1];
  ok(core.state.settings.fbDrift === 'shadow' && fbDr.status === 204 && fbDrE && fbDrE.mode === 'shadow' && /^Platypus: your last \d+ actions look far from the task you were given: «Fix the login token refresh/.test(fbDrE.text), 'ritorno al compito: la deriva viene dalla stella polare dell\'ufficio, e resta in ombra → ' + fbDr.status + ' «' + (fbDrE ? fbDrE.text.slice(0, 60) : '-') + '…»');
  ok(fbDrLast && fbDrLast[2] / fbDrLast[3] < 0.35, `ritorno al compito: è la stessa serie che la mappa disegna (allineamento ${fbDrLast ? Math.round(100 * fbDrLast[2] / fbDrLast[3]) : '-'}%)`);
  // E5 · la mappa riceve la regola della deriva dal server: è la stessa del motore e dà la stessa risposta
  const ruleJs = await get(port, '/drift-rule.js');
  const ruleBox = { self: {} };
  try { require('vm').runInNewContext(ruleJs.body, ruleBox); } catch {}
  const pageRule = ruleBox.self.PlatypusDrift, fbDrS = core.state.sessions.get(fbDrSid);
  const engineDr = require(path.join(ROOT, 'src', 'core', 'semantic')).drift(fbDrS.main.mind, fbDrS.corpus);
  const pageDr = pageRule && pageRule.judge(fbDrMind.align, fbDrMind.th);
  ok(ruleJs.status === 200 && ruleJs.body === fs.readFileSync(path.join(ROOT, 'src', 'core', 'drift-rule.js'), 'utf8') && pageDr && engineDr && pageDr.drifting === engineDr.drifting && pageDr.run === engineDr.run && pageDr.rel === engineDr.rel, `significato: /drift-rule.js è la regola del motore, e sulla stessa serie la mappa dice lo stesso (deriva da ${pageDr && pageDr.run} azioni)`);
  // E7 · la scena «sinonimi» della demo: il compito dice login, l'agente lavora sull'autenticazione con altre parole.
  // Con il TF-IDF sembra alla deriva; con il provider finto della demo (embedEngine = fake, nascosto) resta sulla rotta.
  {
    const synA = [...core.state.sessions.get(p1.id).subs.values()].find(a => a._demoHold === Infinity);
    const synQ = `/api/agentmind?sid=${p1.id}&aid=${synA && synA.id}`;
    const lex = JSON.parse((await get(port, synQ)).body), lexJ = pageRule.judge(lex.align, lex.th);
    await get(port, '/api/settings', 'POST', JSON.stringify({ embedEngine: 'fake' }));
    let neu = null;
    for (let i = 0; i < 60 && !(neu && neu.src === 'fake:synonyms' && !neu.refining); i++) { neu = JSON.parse((await get(port, synQ)).body); await sleep(30); }
    const neuJ = neu && pageRule.judge(neu.align, neu.th);
    ok(synA && lex.src === 'tfidf' && lexJ.drifting && neu.src === 'fake:synonyms' && neu.th.calibrated && !neuJ.drifting && neuJ.state === 'on', `demo, sinonimi: col TF-IDF «alla deriva» da ${lexJ.run} azioni, col significato finto «sulla rotta» (allineamento ${Math.round(neuJ.rel * 100)}%)`);
    const real = JSON.parse((await get(port, `/api/agentmind?sid=${fbDrSid}&aid=main`)).body);
    ok(real.src === 'tfidf' && real.refining === false && JSON.parse((await get(port, '/api/settings')).body).embedEngine === 'fake', 'demo, sinonimi: il provider finto vale solo per le sessioni della demo, le altre restano lessicali');
    await get(port, '/api/settings', 'POST', JSON.stringify({ embedEngine: 'tfidf' }));
  }
  core.state.setSettings({ fbDrift: 'off' });
  // C1 · quello che l'ufficio e il Libro mostrano: gli ultimi messaggi nello stato, il registro del progetto, i conteggi
  const fbSaid = core.feedbackSaid();
  ok(fbSaid.some(x => x.sid === 'bottega-smoke-0001' && x.agent === 'main' && x.feature === 'loop' && x.mode === 'on' && /^Platypus: /.test(x.text)) && fbSaid.some(x => x.sid === 'fb-claims-0001' && x.mode === 'shadow') && !fbSaid.some(x => x.sid === 'fb-slow'), `ufficio: gli ultimi messaggi (mandati e in ombra, non quelli in ritardo) sono pronti per i fumetti (${fbSaid.length})`);
  const fbSse = await sseFirst(port);
  ok(Array.isArray(fbSse.feedback) && fbSse.feedback.some(x => x.feature === 'loop' && x.sid === 'bottega-smoke-0001'), 'ufficio: arrivano alla pagina con lo stato');
  const fbBook = JSON.parse((await get(port, '/api/feedback/log?cwd=' + encodeURIComponent(fakeCwd))).body);
  const fbRowL = fbBook.entries && fbBook.entries.find(e => e.feature === 'loop');
  ok(fbBook.ok && fbRowL && fbRowL.mode === 'on' && fbRowL.name === 'CLAUDE' && fbRowL.event === 'PostToolUseFailure' && /this command failed 4 times/.test(fbRowL.sent || fbRowL.text) && fbBook.entries.every((e, i, l) => !i || l[i - 1].t >= e.t), `Libro, scheda FEEDBACK: ${fbBook.entries ? fbBook.entries.length : '-'} righe del progetto, dalla più recente, con a chi e che cosa`);
  ok(['stale', 'claims', 'drift', 'elder', 'sessionLessons'].every(f => fbBook.entries.some(e => e.feature === f)) && fbBook.entries.find(e => e.feature === 'claims').tag === 'tests/ungrounded' && (await get(port, '/api/feedback/log')).status === 404, 'Libro, scheda FEEDBACK: tutte le funzioni provate qui sopra, e niente senza un progetto');
  const fbCnt = JSON.parse((await get(port, '/api/feedback/counts')).body);
  ok(fbCnt.ok && fbCnt.days === 7 && fbCnt.counts.loop.on === 1 && fbCnt.counts.claims.shadow === 1 && fbCnt.counts.claims.on === 0 && fbCnt.counts.elder.on >= 2, 'opzioni: i conteggi degli ultimi 7 giorni per funzione → ' + JSON.stringify(fbCnt.counts));
  // C2 · esiti: dopo il giro in tondo l'agente modifica un file e i test passano; dopo l'affermazione senza prove
  // (in ombra) arriva una nuova richiesta senza che niente sia stato lanciato
  const fbOcT = Date.now() + 1000;
  const fbOcLine = (sid, k, role, content) => ({ type: role, timestamp: new Date(fbOcT + k * 1000).toISOString(), sessionId: sid, cwd: fakeCwd, message: role === 'assistant' ? { id: sid + 'oc' + k, role, content, usage: { input_tokens: 10, output_tokens: 10 } } : { role, content } });
  core.state.applyTranscriptLine('bottega-smoke-0001', null, fbOcLine('bottega-smoke-0001', 0, 'assistant', [{ type: 'tool_use', id: 'oc1', name: 'Edit', input: { file_path: path.join(fakeCwd, 'src', 'a.ts'), old_string: 'a', new_string: 'b' } }]));
  core.state.applyTranscriptLine('bottega-smoke-0001', null, fbOcLine('bottega-smoke-0001', 1, 'user', [{ type: 'tool_result', tool_use_id: 'oc1', content: 'The file has been updated.' }]));
  core.state.applyTranscriptLine('fb-claims-0001', null, fbOcLine('fb-claims-0001', 2, 'user', 'Ora aggiungi lo sconto'));
  const fbPend0 = core.feedbackPending.size;
  const fbJudged = core.judgeFeedback(fbOcT + 5000);
  const fbOc = JSON.parse((await get(port, '/api/feedback/log?cwd=' + encodeURIComponent(fakeCwd))).body).entries;
  const fbOcL = fbOc.find(e => e.feature === 'loop'), fbOcC = fbOc.find(e => e.feature === 'claims'), fbOcS = fbOc.find(e => e.feature === 'sessionLessons' && e.mode === 'on');
  ok(fbJudged >= 3 && core.feedbackPending.size === fbPend0 - fbJudged && fbOcL.outcome === 'helped' && fbOcL.why && fbOcC.outcome === 'ignored' && fbOcC.mode === 'shadow' && fbOcS.outcome === 'unclear', `esiti dai passi veri: giro in tondo → ${fbOcL.outcome} («${fbOcL.why}»), affermazione in ombra → ${fbOcC.outcome}, lezioni a inizio sessione → ${fbOcS.outcome} (${fbJudged} giudicati, ${core.feedbackPending.size} in attesa)`);
  ok(!fbOc.some(e => e.sid === 'fb-slow' && e.outcome !== 'late') && [...core.feedbackPending.values()].every(p => p.entry.sid !== 'bottega-smoke-0001' || p.entry.feature !== 'loop'), 'esiti: la risposta arrivata tardi resta «in ritardo», e un messaggio giudicato non torna in attesa');
  const fb4 = await get(port, '/platypus-hook/feedback', 'POST', 'non è json {');
  ok(fb4.status === 204, 'feedback con un corpo che non è JSON: 204 → ' + fb4.status);
  // gli hook di feedback dal pannello delle opzioni: prima le righe da vedere, poi si scrive solo con la conferma
  const fbSet = path.join(base, 'settings.json');
  const fbPrev = JSON.parse((await get(port, '/api/feedback/hooks')).body);
  ok(fbPrev.ok && fbPrev.installed === false && fbPrev.path === fbSet && /"type": "command"/.test(fbPrev.text) && fbPrev.text.includes(`https://127.0.0.1:${port}/platypus-hook/feedback`) && /--pinnedpubkey/.test(fbPrev.text), 'hook di feedback: anteprima delle righe, con la porta del server e l\'impronta della chiave (SEC-HOOK-1)');
  const fbNo = await get(port, '/api/feedback/hooks', 'POST', JSON.stringify({ action: 'install' }));
  ok(fbNo.status === 400 && !fs.existsSync(fbSet), 'hook di feedback: senza conferma non si scrive niente → ' + fbNo.status);
  const fbYes = JSON.parse((await get(port, '/api/feedback/hooks', 'POST', JSON.stringify({ action: 'install', confirm: true }))).body);
  ok(fbYes.ok && fbYes.installed && fs.readFileSync(fbSet, 'utf8').includes('/platypus-hook/feedback'), 'hook di feedback: con la conferma finiscono in settings.json');
  const fbOff = JSON.parse((await get(port, '/api/feedback/hooks', 'POST', JSON.stringify({ action: 'uninstall', confirm: true }))).body);
  ok(fbOff.ok && !fbOff.installed && fbOff.removed && !fs.readFileSync(fbSet, 'utf8').includes('platypus-hook'), 'hook di feedback: rimossi dal pannello');
  fs.rmSync(fbSet, { force: true });
  const bad = await new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: 'evil.example' } }, res => resolve(res.statusCode));
    req.on('error', () => resolve(0)); req.end();
  });
  ok(bad === 403, 'richieste da altri host rifiutate → ' + bad);
  // una pagina su un'altra porta di localhost (dev server, notebook) non deve poter usare le API dell'ufficio
  const fromOrigin = (origin, p, body) => new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { Origin: origin, 'Content-Type': 'text/plain', ...withSession(port) } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0)); req.end(body);
  });
  const dirsBefore = core.state.settings.claudeDirs;
  const foreign = await fromOrigin('http://localhost:3000', '/api/settings', JSON.stringify({ claudeDirs: '\\\\attacker.example\\share' }));
  const foreign2 = await fromOrigin('http://127.0.0.1:5173', '/api/demo', '{"on":false}');
  ok(foreign === 403 && foreign2 === 403 && core.state.settings.claudeDirs === dirsBefore, `POST da un'altra porta di localhost rifiutato → ${foreign}, ${foreign2}`);
  const own = await fromOrigin(`http://127.0.0.1:${port}`, '/api/settings', '{}');
  const ownLocal = await fromOrigin(`http://localhost:${port}`, '/api/settings', '{}');
  ok(own === 200 && ownLocal === 200, `POST dalla pagina dell'ufficio (127.0.0.1 e localhost, stessa porta) → ${own}, ${ownLocal}`);
  // indirizzo in forma assoluta non valido, scritto a mano sul socket (un browser non lo manda, un programma sì)
  const absForm = await new Promise(resolve => {
    const s = require('net').connect(port, '127.0.0.1', () => s.write(`GET http://[ HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
    let d = ''; s.on('data', c => { d += c; }); s.on('end', () => resolve(d.split('\r\n')[0])); s.on('error', e => resolve(e.code));
  });
  ok(/ 400 /.test(absForm) && (await get(port, '/api/settings')).status === 200, `GET http://[ → ${absForm}, il server risponde ancora`);
  // pagine con la CSP (niente script esterni o in linea) e mai dentro un iframe di un'altra pagina
  const head = await new Promise(resolve => { http.get({ host: '127.0.0.1', port, path: '/' }, res => { res.resume(); resolve(res.headers); }).on('error', () => resolve({})); });
  const csp = head['content-security-policy'] || '';
  ok(/script-src 'self'(;|$)/.test(csp) && /frame-ancestors 'none'/.test(csp) && head['x-frame-options'] === 'DENY' && head['x-content-type-options'] === 'nosniff', 'pagina dell\'ufficio: CSP con script solo dal server, niente iframe, nosniff');
  // SEC-XSS-3: niente 'unsafe-inline' (né 'unsafe-eval') da nessuna parte, stili solo dai fogli del server; vale per / e per /report
  const headR = await new Promise(resolve => { http.get({ host: '127.0.0.1', port, path: '/report' }, res => { res.resume(); resolve(res.headers); }).on('error', () => resolve({})); });
  const cspR = headR['content-security-policy'] || '';
  const strict = c => /(^|;\s*)style-src 'self'(;|$)/.test(c) && !/unsafe-inline|unsafe-eval/.test(c) && /(^|;\s*)default-src 'self'(;|$)/.test(c);
  ok(strict(csp) && strict(cspR) && cspR === csp, `CSP di / e di /report: style-src 'self', nessun 'unsafe-inline' (SEC-XSS-3) → ${(/style-src[^;]*/.exec(csp) || ['manca'])[0]}`);
  const inline = fs.readdirSync(path.join(ROOT, 'renderer')).filter(f => f.endsWith('.html')).filter(f => /<script(?![^>]*\ssrc=)[^>]*>/i.test(fs.readFileSync(path.join(ROOT, 'renderer', f), 'utf8')) || / on[a-z]+=["']/i.test(fs.readFileSync(path.join(ROOT, 'renderer', f), 'utf8')));
  ok(!inline.length, 'nessuno script in linea nelle pagine (la CSP li bloccherebbe)' + (inline.length ? ': ' + inline.join(', ') : ''));
  // una cartella accanto a renderer/ con lo stesso inizio del nome non si serve
  const sibling = path.join(ROOT, 'renderer-smoke-' + process.pid);
  fs.mkdirSync(sibling, { recursive: true });
  fs.writeFileSync(path.join(sibling, 'secret.txt'), 'segreto');
  const sib = await get(port, `/..%2F${path.basename(sibling)}%2Fsecret.txt`);
  fs.rmSync(sibling, { recursive: true, force: true });
  ok(sib.status === 403 && !sib.body.includes('segreto'), `cartella sorella di renderer/ (${path.basename(sibling)}) → ${sib.status}`);
  const nul = await get(port, '/%00');
  const nul2 = await get(port, '/index.html%00.js');
  ok(nul.status === 400 && nul2.status === 400 && (await get(port, '/api/settings')).status === 200, `byte nullo nel percorso (GET /%00) → ${nul.status}, ${nul2.status}, il server risponde ancora`);
  const malformed = await get(port, '/%');
  const stillUp = await get(port, '/api/settings');
  ok(malformed.status === 400 && stillUp.status === 200, `URL malformato (GET /%) → ${malformed.status}, il server risponde ancora → ${stillUp.status}`);
  // la demo del confronto (2.21, K10): con la demo accesa archivio, tipi, schemi, esperimenti, carta e report dalla sua demo
  const cmpDemo = await require('./unit-compare-demo').apiTests(ok, { port, get, core, settingsPath: path.join(tmp, 'settings.json') });
  // C3 · la demo finisce: il suo registro di feedback si svuota e i suoi messaggi non aspettano più un esito
  const p1Cwd = p1 && p1.cwd;
  // UI-BUG-5 (2.17): spenta la demo, la striscia in basso non tiene le sue righe; quelle delle sessioni vere restano
  const realLog = core.state.log.filter(l => !/^demo-/.test(l.session || '')).length;
  const demoLog = core.state.log.length - realLog, logBefore = JSON.parse((await get(port, '/api/state')).body).log;
  core.demo.stop();
  const logAfter = JSON.parse((await get(port, '/api/state')).body).log;
  ok(demoLog > 0 && logBefore.some(l => /^demo-/.test(l.session || '')) && !logAfter.some(l => /^demo-/.test(l.session || '')) && !core.state.log.some(l => /^demo-/.test(l.session || '')) && core.state.log.length === realLog,
    `demo spenta: le sue ${demoLog} righe escono dal registro della striscia, le ${realLog} delle sessioni vere restano`);
  const dAfter = p1Cwd ? JSON.parse((await get(port, '/api/feedback/log?cwd=' + encodeURIComponent(p1Cwd))).body) : {};
  ok(dAfter.ok && dAfter.demo === false && dAfter.entries.length === 0 && ![...core.feedbackPending.values()].some(p => /^demo-/.test(p.entry.sid)) && !core.feedbackSaid().some(x => /^demo-/.test(x.sid)), 'demo spenta: niente più righe di feedback della demo, né in attesa né nei fumetti');
  const drAfter = JSON.parse((await get(port, '/api/report')).body);
  ok(!core.demo.on && drAfter.trend && !drAfter.trend.demo && drAfter.trend.recent >= 1 && drAfter.trend.min === 5 && drAfter.trend.metrics.loops.verdict === 'not-enough',
    `demo spenta: il report torna allo storico vero (${drAfter.trend && drAfter.trend.recent} sessioni nelle ultime 4 settimane: dati insufficienti)`);
  await require('./unit-compare-demo').afterStop(ok, { port, get, core }, cmpDemo); // e a demo spenta non resta niente

  // Cowork su un albero finto di Windows (docs/plans/cowork-structure.md): percorso noto, titolo e stato dai metadati
  console.log('Cowork (albero finto di Windows)');
  {
    const copyTree = (from, to) => { // `_claude` è la cartella `.claude` (git ignora `.claude/`)
      fs.mkdirSync(to, { recursive: true });
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        const dst = path.join(to, e.name === '_claude' ? '.claude' : e.name);
        if (e.isDirectory()) copyTree(path.join(from, e.name), dst); else fs.copyFileSync(path.join(from, e.name), dst);
      }
    };
    const cwRoot = path.join(tmp, 'cowork-win');
    copyTree(path.join(__dirname, 'fixtures', 'cowork-win'), cwRoot);
    const fresh = new Date(); // i file di prova sembrano scritti adesso (il motore segue solo le cartelle usate nelle ultime 36 ore)
    const touchAll = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) touchAll(p); else fs.utimesSync(p, fresh, fresh); } };
    touchAll(cwRoot);
    const { findCoworkBases, readCoworkMeta } = require(path.join(ROOT, 'src', 'core', 'sources'));
    const r = findCoworkBases(cwRoot).bases.filter(b => b.path.startsWith(cwRoot));
    const act = r.find(b => b.meta && b.meta.title === 'Prova Cowork dal metadato'), arc = r.find(b => b.meta && b.meta.isArchived === true);
    ok(r.length === 2 && act && arc && act.files === 1 && act.path.endsWith(path.join('local_1', '.claude')), `Cowork: il percorso noto trova le due sessioni e non il decoy delle abilità (${r.map(b => path.basename(path.dirname(b.path))).join(', ')})`);
    ok(act && act.meta.cliSessionId === 'c1' && act.meta.model === 'claude-opus-4-8' && act.meta.isArchived === false, 'Cowork: dai metadati titolo, id del transcript, modello e stato');
    const meta = readCoworkMeta(path.join(cwRoot, 'local-agent-mode-sessions', 'a', 'b', 'local_1.json'));
    ok(meta && !('emailAddress' in meta) && !('accountName' in meta) && !('systemPrompt' in meta) && !('initialMessage' in meta) && !JSON.stringify(meta).includes('example.invalid'), 'Cowork: dei metadati si tengono solo i campi che servono (niente e-mail, nome, prompt)');
    // una radice senza il percorso noto (cartella indicata a mano, struttura cambiata): resta la ricerca larga
    const odd = path.join(tmp, 'cowork-odd');
    fs.mkdirSync(path.join(odd, 'chissa', 'dove', 'projects', 'p'), { recursive: true });
    fs.writeFileSync(path.join(odd, 'chissa', 'dove', 'projects', 'p', 'x.jsonl'), '{}\n');
    const r2 = findCoworkBases(odd).bases.filter(b => b.path.startsWith(odd));
    ok(r2.length === 1 && r2[0].meta === undefined, 'Cowork: struttura sconosciuta → la ricerca larga trova lo stesso la cartella');
    // nel motore: il titolo dell'app vince su quello del transcript, e la sessione archiviata non si segue
    await get(port, '/api/settings', 'POST', JSON.stringify({ coworkDirs: cwRoot }));
    let cw = null;
    for (let k = 0; k < 40 && !cw; k++) { await sleep(150); const st = JSON.parse((await get(port, '/api/state')).body); cw = st.sessions.find(s => s.wing === 'cowork' && /Prova Cowork|Titolo dal transcript/.test(s.title || '')); }
    ok(cw && cw.title === 'Prova Cowork dal metadato', `Cowork: la scheda mostra il titolo dei metadati (${cw && cw.title})`);
    const st2 = JSON.parse((await get(port, '/api/state')).body);
    ok(!st2.sessions.some(s => s.title === 'Sessione archiviata'), 'Cowork: la sessione archiviata nell\'app non compare');
    await get(port, '/api/settings', 'POST', JSON.stringify({ coworkDirs: '' }));
  }
  {
    // il report di sessione (2.20, P5) dal motore, sulla sessione finta del Libro: senza testo, poi esportato con le
    // richieste, e controllato; mai senza conferma, mai in una cartella relativa
    core.ledger.sweep(core.state);
    const srSid = 'bottega-smoke-0001';
    const sr = JSON.parse((await get(port, '/api/session-report?sid=' + srSid)).body);
    const sr404 = await get(port, '/api/session-report?sid=nessuna-sessione'), srBad = await get(port, '/api/session-report?sid=' + encodeURIComponent('../x'));
    const srNo = await get(port, '/api/session-report/export', 'POST', JSON.stringify({ sid: srSid }));
    const srRel = await get(port, '/api/session-report/export', 'POST', JSON.stringify({ sid: srSid, confirm: true, dir: 'relativa' }));
    const srDir = path.join(tmp, 'report-sessione');
    const srEx = JSON.parse((await get(port, '/api/session-report/export', 'POST', JSON.stringify({ sid: srSid, confirm: true, dir: srDir, text: { prompts: true } }))).body);
    const srV = JSON.parse((await get(port, '/api/session-report/verify', 'POST', JSON.stringify({ dir: srDir }))).body);
    const srVRel = await get(port, '/api/session-report/verify', 'POST', JSON.stringify({ dir: 'relativa' }));
    const srJson = srEx.ok ? fs.readFileSync(path.join(srDir, 'report.json'), 'utf8') : '';
    ok(sr.ok && sr.report.cover.session === srSid && sr.report.timeline.length > 0 && !JSON.stringify(sr.report).includes('Sistema il login') && sr404.status === 404 && srBad.status === 400 && srNo.status === 400 && srRel.status === 400 &&
      srEx.ok && fs.readdirSync(srDir).length === 5 && srJson.includes('Sistema il login') && srV.ok && srV.result.ok && srV.result.exported && srVRel.status === 400,
      `report di sessione: /api/session-report senza testo (${sr.report ? sr.report.timeline.length : 0} eventi), l'esportazione con le richieste e la sua verifica, Platypus ne tiene la testa; mai senza conferma né in una cartella relativa`);
  }
  // i tipi di lavoro (2.21, K3): l'API sul motore vero, con le sue protezioni; i nomi nelle opzioni, "Dimentica"
  await require('./unit-compare-kinds').apiTests(ok, { port, get, core, settingsPath: path.join(tmp, 'settings.json'), withSession });
  // il confronto di due sessioni (2.21, K4): l'API con le sue protezioni, il calcolo a richiesta, skipped, old, missing
  await require('./unit-compare-diff').apiTests(ok, { port, get, core, withSession });
  // gli schemi (2.21, K5): l'API con le sue protezioni, tipo, progetto, rev, Dimentica
  await require('./unit-compare-patterns').apiTests(ok, { port, get, core, withSession });
  // gli esperimenti (2.21, K6): l'API con le sue protezioni, le opzioni, i tipi, "Dimentica"
  await require('./unit-compare-experiments').apiTests(ok, { port, get, core, settingsPath: path.join(tmp, 'settings.json'), withSession });
  // l'ufficio del confronto (2.21, K8): la carta e il segno, le righe nel report, "Dimentica"
  await require('./unit-compare-office').apiTests(ok, { port, get, core });
  {
    // le API dello storico (S10): stato, compatta, esporta, dimentica (con conferma), conservazione
    const si = JSON.parse((await get(port, '/api/store')).body);
    // 2.14: le azioni rischiose salvate; un progetto sconosciuto risponde 404, come le altre API dello storico
    const fz = JSON.parse((await get(port, '/api/fear')).body), fz404 = await get(port, '/api/fear?project=nonesiste');
    const rp = JSON.parse((await get(port, '/api/report')).body);
    ok(fz.ok && fz.days === 90 && typeof fz.levels === 'object' && Array.isArray(fz.rules) && Array.isArray(fz.recent) && fz404.status === 404 && rp.fear && Array.isArray(rp.fear.byAgent) && Array.isArray(rp.fear.scars),
      `paura, /api/fear e il report: la scheda del Libro (${fz.total} eventi in ${fz.days} giorni) e le paure del giorno nel report`);
    const rk = JSON.parse((await get(port, '/api/risks')).body), rkm = JSON.parse((await get(port, '/api/risks?missed=1&limit=5')).body), rk404 = await get(port, '/api/risks?project=nonesiste');
    ok(rk.ok && Array.isArray(rk.risks) && rk.demo === false && rkm.ok && rkm.risks.every(x => x.missed) && rk404.status === 404, `paura, /api/risks: risponde (${rk.risks.length} eventi), filtra le paure mancate, 404 per un progetto sconosciuto`);
    const fkKey = core.history.keys.keyNow(fakeCwd);
    ok(si.ok && si.backend === 'sqlite' && si.persistent && si.sizeBytes > 0 && si.usedBytes > 0 && si.limitMB === 200 && si.retention.steps === 90 && si.collections.length === 14 && si.notice === '' && si.projects.some(p => p.key === fkKey && p.name === 'progetto') && Array.isArray(si.backups),
      `storico, /api/store: ${si.backend}, ${si.sizeBytes} byte, ${si.collections.length} collezioni, ${si.projects.length} progetti`);
    const cp = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'compact' }))).body);
    const exDir = path.join(tmp, 'esportazione');
    const ex = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'export', dir: exDir }))).body);
    const exRel = await get(port, '/api/store', 'POST', JSON.stringify({ action: 'export', dir: 'relativa' }));
    ok(cp.ok && cp.size && cp.size.after > 0 && ex.ok && ex.dir === exDir && fs.readdirSync(exDir).length === 14 && exRel.status === 400, 'storico: compatta, ed esporta in una cartella scelta (un percorso relativo è rifiutato)');
    const noConfirm = await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', cwd: fakeCwd }));
    // con la demo accesa: il suo Libro è finto e non si dimentica
    core.demo.start({ scale: 0.02 }); await sleep(800);
    const demoCwd = ([...core.state.sessions.values()].find(s => s.demo) || {}).cwd;
    const demoForget = await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', cwd: demoCwd, confirm: true }));
    core.demo.stop();
    const strange = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', cwd: path.join(tmp, 'mai-vista'), confirm: true }))).body);
    await sleep(300);
    const bad = await get(port, '/api/store', 'POST', JSON.stringify({ action: 'boh' }));
    const other = await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', key: fkKey, confirm: true }), { Origin: 'http://localhost:3000' });
    ok(noConfirm.status === 400 && JSON.parse(noConfirm.body).reason === 'confirm' && core.history.store.collection('lessons').count({ project: fkKey }) > 0 && demoForget.status === 409 && bad.status === 400 && other.status === 403 && strange.ok && strange.documents === 0 && !core.history.store.collection('projects').find({}).some(p => p.name === 'mai-vista'),
      `storico: «Dimentica» mai senza conferma, mai sul Libro della demo, mai da un'altra pagina; una cartella mai vista non crea un progetto (${noConfirm.status} ${noConfirm.body.slice(0, 40)}, lezioni ${core.history.store.collection('lessons').count({ project: fkKey })}, demo ${demoForget.status}, azione ${bad.status}, origine ${other.status})`);
    const fg = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', cwd: fakeCwd, confirm: true }))).body);
    const after = JSON.parse((await get(port, '/api/bottega?cwd=' + encodeURIComponent(fakeCwd))).body);
    ok(fg.ok && fg.documents > 0 && core.history.store.collection('lessons').count({ project: fkKey }) === 0 && core.history.store.collection('steps').count({ session: 'bottega-smoke-0001' }) === 0 && after.ok && after.lessons.length === 0,
      `storico: «Dimentica questo progetto» dal Libro: ${fg.documents} documenti tolti, il Libro è vuoto`);
    // l'esperimento sul feedback (S11): l'opzione, la rotta, e il gruppo che resta nello storico
    await get(port, '/api/settings', 'POST', JSON.stringify({ fbLoop: 'experiment', fbClaims: 'experiment' }));
    const setx = JSON.parse((await get(port, '/api/settings')).body);
    const exp = JSON.parse((await get(port, '/api/feedback/experiment?cwd=' + encodeURIComponent(fakeCwd))).body);
    const exD = JSON.parse((await get(port, '/api/feedback/experiment')).body);
    ok(setx.fbLoop === 'experiment' && setx.fbClaims === 'shadow' && exp.ok && exp.modes.loop === 'experiment' && exp.minN === 10 && exp.project.length === 4 && exp.all.length === 4 && exp.modes.fear === 'shadow' && exD.ok && exD.project === null,
      'esperimento: l\'opzione si salva (solo per le funzioni che possono essere accese), la rotta dà i risultati per il progetto e per tutti');
    await get(port, '/api/settings', 'POST', JSON.stringify({ fbLoop: 'off', fbClaims: 'off' }));
    const rt = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'retention' }))).body);
    const names = core.history.store.collection('projects').find({}).map(p => p.name);
    ok(!names.some(n => /portale-clienti|officina-web|isms-docs/.test(n)) && !names.includes(''), `storico: nessuna cartella della demo e nessun progetto senza nome tra i progetti (${names.join(', ')})`);
    ok(rt.ok && rt.result && rt.result.limitBytes === 200 * 1048576, 'storico: la conservazione si può applicare subito');
  }
  core.stop();

  console.log('hook di Claude Code');
  const hooks = require(path.join(ROOT, 'src', 'core', 'hooks'));
  hooks.install({ port: 47800, base });
  ok(hooks.status({ base }) && !hooks.outdated({ base }), 'installati in una configurazione di prova');
  hooks.uninstall({ base });
  ok(!hooks.status({ base }), 'rimossi');
  // gli hook di feedback (2.11) si installano e si tolgono a parte: gli altri, e quelli dell'utente, restano come sono
  const sp = path.join(base, 'settings.json');
  const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mio' }] };
  fs.writeFileSync(sp, JSON.stringify({ model: 'opus', hooks: { PostToolUse: [mine] } }, null, 2));
  hooks.install({ port: 47800, base });
  const readS = () => JSON.parse(fs.readFileSync(sp, 'utf8'));
  const isFb = h => [h.url, h.command].some(x => typeof x === 'string' && x.includes('/platypus-hook/feedback'));
  const others = s => JSON.stringify(Object.fromEntries(Object.entries(s.hooks).map(([ev, gs]) => [ev, gs.map(g => ({ ...g, hooks: g.hooks.filter(h => !isFb(h)) })).filter(g => g.hooks.length)]).filter(([, gs]) => gs.length).sort((a, b) => a[0].localeCompare(b[0])))); // l'ordine degli eventi nel file non conta
  const countFb = s => Object.values(s.hooks).flat().flatMap(g => g.hooks).filter(isFb).length;
  const before = others(readS());
  ok(!hooks.feedbackStatus({ base }), 'hook di feedback: non installati insieme a quelli che osservano');
  const fi = hooks.installFeedback({ port: 47800, base });
  let cur = readS();
  ok(hooks.feedbackStatus({ base }) && hooks.status({ base }) && fi.events === 6 && countFb(cur) === 6 && cur.model === 'opus' && !hooks.feedbackOutdated({ base }), `hook di feedback installati a parte: ${countFb(cur)} eventi`);
  ok(others(cur) === before, 'gli hook che osservano e quelli dell\'utente restano identici');
  ok(cur.hooks.Stop.some(g => g.hooks.some(h => h.type === 'command' && /--pinnedpubkey/.test(h.command) && h.timeout === 3 && !h.async)) && cur.hooks.PostToolUseFailure.some(g => g.matcher === hooks.FEEDBACK_TOOLS && g.hooks.some(isFb)) && cur.hooks.PreToolUse.some(g => g.matcher === hooks.FEAR_TOOLS && /mcp__/.test(g.matcher) && g.hooks.some(isFb)), 'hook di feedback: comandi curl con l\'impronta della chiave (SEC-HOOK-1), sincroni, sui soli eventi previsti (dalla 2.14 anche PreToolUse, per la paura, con gli strumenti MCP)');
  hooks.installFeedback({ port: 47800, base });
  ok(countFb(readS()) === 6, 'installarli due volte non li raddoppia');
  // quelli "http" scritti prima della 2.18 si riconoscono ancora e vengono sostituiti, non raddoppiati
  { const s0 = readS(); for (const gs of Object.values(s0.hooks)) for (const g of gs) g.hooks = g.hooks.map(h => (isFb(h) ? { type: 'http', url: 'http://127.0.0.1:47800/platypus-hook/feedback', timeout: 3 } : h)); fs.writeFileSync(path.join(base, 'settings.json'), JSON.stringify(s0, null, 2)); }
  hooks.installFeedback({ port: 47800, base });
  cur = readS();
  ok(countFb(cur) === 6 && cur.hooks.Stop.some(g => g.hooks.some(h => h.type === 'command' && /curl/.test(h.command) && isFb(h))), 'sopra i vecchi hook http: comandi curl al loro posto, sempre sei');
  hooks.install({ port: 47800, base }); // reinstallare (o aggiornare) quelli che osservano non tocca quelli di feedback, nemmeno se sono comandi curl
  ok(countFb(readS()) === 6 && !hooks.outdated({ base }), 'reinstallare gli hook che osservano lascia quelli di feedback');
  hooks.uninstall({ base });
  ok(!hooks.status({ base }) && hooks.feedbackStatus({ base }) && countFb(readS()) === 6, 'togliere gli hook che osservano lascia quelli di feedback');
  hooks.install({ port: 47800, base });
  const ru = hooks.uninstallFeedback({ base });
  cur = readS();
  ok(ru.removed && !hooks.feedbackStatus({ base }) && hooks.status({ base }) && others(cur) === before && cur.hooks.PostToolUse.some(g => g.hooks.some(h => h.command === 'echo mio')), 'tolti gli hook di feedback: il resto è com\'era');
  ok(hooks.uninstallFeedback({ base }).removed === false, 'toglierli due volte: niente da fare');
  hooks.uninstall({ base });

  // il guscio Tauri avvia il motore come processo figlio e ne tiene aperto lo stdin: quando il guscio si chiude
  // (anche in modo brusco) il motore deve salvare e uscire da solo. Home e dati finti: mai le sessioni vere
  console.log('motore avviato da un guscio (--parent-stdin)');
  {
    const home = path.join(tmp, 'home-guscio');
    fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
    const sp = await freePort(47990, 9);
    const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'), PLATYPUS_DATA_DIR: path.join(home, '.platypus'), PLATYPUS_PORT: String(sp) };
    const child = spawn(process.execPath, [path.join(ROOT, 'src', 'standalone.js'), '--no-open', '--parent-stdin'], { env, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    const exited = new Promise(r => child.on('exit', code => r(code)));
    let up = false;
    // un altro processo: la sessione si chiede con il gettone della sua cartella dei dati (SEC-HTTP-1)
    const { openSession } = require(path.join(ROOT, 'src', 'core', 'secret'));
    for (let k = 0; k < 75 && !up; k++) {
      try { SESSIONS.set(sp, await openSession(sp, env.PLATYPUS_DATA_DIR)); } catch {}
      up = SESSIONS.has(sp) && (await get(sp, '/api/state')).status === 200;
      if (!up) await sleep(200);
    }
    child.stdin.end();
    const code = await Promise.race([exited, sleep(5000).then(() => 'ancora acceso')]);
    if (code !== 0) try { child.kill(); } catch {}
    ok(up && code === 0, `il motore risponde, e quando il guscio chiude lo stdin esce da solo → ${up ? 'acceso' : 'non risponde'}, uscita ${code}`);
  }

  console.log('finestra della sessione (Windows)');
  const osint = require(path.join(ROOT, 'src', 'core', 'osint'));
  // il progetto della sessione arriva allo script dall'ambiente, mai nel testo (SEC-CMD-1; le prove sono in security-test.js)
  const script = osint.focusScriptWin(1234, ['idea64']);
  const fenv = osint.focusEnv({ name: 'dsg', path: 'c:\\users\\x\\dsg' });
  ok(script.includes('$PROJ = [string]$env:PLATYPUS_FOCUS_NAME') && fenv.PLATYPUS_FOCUS_NAME === 'dsg' && fenv.PLATYPUS_FOCUS_PATH === 'c:\\users\\x\\dsg' && !script.includes('dsg'), 'il progetto della sessione arriva allo script dall\'ambiente');
  ok(/\[AOW\]::Windows/.test(script), 'sceglie tra tutte le finestre del processo, non solo la principale');
  // senza cartella valida si torna al comportamento di sempre
  ok(osint.focusEnv(null).PLATYPUS_FOCUS_NAME === '' && script.includes('if (-not $PROJ) { return 0 }'), 'senza progetto non si filtra per titolo');
  // la cartella passata a cmd.exe (per riaprire l'IDE): "&" e "," nel nome non devono diventare comandi
  for (const name of ['R&D', 'x&md,pl-proof']) {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir, { recursive: true });
    const args = osint.cmdArgs('echo', dir);
    ok(args && args[3] === `"echo "${dir}""`, `cartella «${name}»: tra virgolette per cmd.exe`);
    if (args && process.platform === 'win32') {
      const r = spawnSync('cmd.exe', args, { cwd: tmp, windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8' });
      ok(r.stdout.trim() === `"${dir}"` && !fs.existsSync(path.join(tmp, 'pl-proof')), `cartella «${name}»: cmd.exe riceve il percorso intero e non esegue altro`);
    }
  }
  // «Riprendi»: Windows Terminal separa i sottocomandi con ";" (anche dentro -d), quindi una cartella con ";" passa da cmd
  const semi = path.join(tmp, 'x;calc');
  ok(osint.resumeWin(path.join(tmp, 'R&D'), 'abcd-1234', true).how === 'wt' && osint.resumeWin(semi, 'abcd-1234', true).how === 'cmd', 'Riprendi: cartella con «;» non va a Windows Terminal');
  if (process.platform === 'win32') {
    // la riga per cmd con "echo" al posto di "start": & e ; nel nome restano lettere
    for (const name of ['R&D', 'x;calc', 'y&md,pl-proof']) {
      const dir = path.join(tmp, name);
      fs.mkdirSync(dir, { recursive: true });
      const line = osint.resumeWin(dir, 'abcd-1234', false).args[1].replace(/^start "Claude Code" \/D/, 'echo');
      const r = spawnSync('cmd.exe', ['/c', line], { cwd: tmp, windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8' });
      ok(r.stdout.trim() === `"${dir}" cmd /k claude --resume abcd-1234` && !fs.existsSync(path.join(tmp, 'pl-proof')), `Riprendi con cmd, cartella «${name}»: arriva intera, nessun altro comando`);
    }
  }
  fs.mkdirSync(path.join(tmp, 'a%PATH%b'), { recursive: true });
  ok(osint.cmdArgs('code', path.join(tmp, 'a%PATH%b')) === null, 'cartella con «%»: cmd.exe la espanderebbe, quindi non si usa');

  // Windows: cambiando «Avvia all'accesso» sparisce anche la voce di avvio che si chiamava come Agent Office
  {
    const autostart = require(path.join(ROOT, 'src', 'autostart'));
    const calls = [];
    const fakeApp = { isPackaged: false, commandLine: { hasSwitch: () => false }, setLoginItemSettings: o => calls.push(o), getLoginItemSettings: () => ({ openAtLogin: false }) };
    const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try { autostart.setEnabled(fakeApp, false); } finally { Object.defineProperty(process, 'platform', realPlatform); }
    ok(calls.some(c => c.openAtLogin === false && c.name === 'com.agentoffice.desktop'), 'Windows: la vecchia voce di avvio «com.agentoffice.desktop» viene tolta');
  }

  // il controllo del log della modalità mini (lo usano le Actions su macOS)
  {
    const { check } = require('./check-mini-log');
    ok(check('x\n[snapshot] bounds {"x":1,"y":2,"width":382,"height":151} onTop true\n').ok, 'modalità mini: striscia piccola e in primo piano → bene');
    ok(!check('[snapshot] bounds {"x":1,"y":2,"width":980,"height":620} onTop true').ok && !check('[snapshot] bounds {"x":1,"y":2,"width":380,"height":150} onTop false').ok && !check('niente').ok, 'modalità mini: finestra grande, non in primo piano o senza riga → errore');
  }

  // Windows rifiuta i percorsi sopra i 260 caratteri: un file del repository troppo "lungo" fa fallire il checkout nelle Actions
  {
    const ls = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
    if (ls.status === 0) {
      const longest = ls.stdout.split('\n').filter(Boolean).sort((a, b) => b.length - a.length)[0] || '';
      ok(longest.length <= 150, `repository: il percorso più lungo di un file ha ${longest.length} caratteri (max 150, per stare sotto i 260 di Windows con una cartella di lavoro lunga): ${longest.slice(0, 60)}`);
    } else ok(true, 'git non disponibile: lunghezza dei percorsi non controllata');
  }

  // Node 24 stampa l'avviso DEP0190 se si passano argomenti a un processo con shell: l'avvio non deve farlo
  const launchSrc = fs.readFileSync(path.join(__dirname, 'launch.js'), 'utf8');
  ok(!/spawnSync\([^;]*\[[^\]]*\][^;]*shell:\s*(IS_WIN|true)/.test(launchSrc), 'avvio: nessun argomento separato con shell (avviso DEP0190 di Node 24)');

  await require('./unit-budget').run(ok, budget); // 2.16 (P6): stato, stream, memoria ed event loop del motore con la demo

  fs.rmSync(tmp, { recursive: true, force: true });
  finished = true;
  clearInterval(keepAlive);
  console.log(failed ? `\n${failed} controlli falliti` : '\nTutto a posto.');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
