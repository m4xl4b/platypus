#!/usr/bin/env node
'use strict';
// Budget di prestazioni del motore (P6 di docs/plans/2.16-performance.md): il motore da solo, con la demo piena e il
// seme fisso come la modalità "solo motore" del harness (scripts/perf/probe-engine.js), in un processo suo, con una
// casa temporanea, PLATYPUS_NO_WSL=1 e una porta sua. Controlla, con soglie larghe perché il rumore non la faccia
// fallire:
//   - quanto pesa lo stato intero (/api/state) con la demo;
//   - i byte dello stream /events in 30 s per un client collegato (dopo i primi 10 s, senza lo stato iniziale);
//   - la memoria del processo del motore dopo 60 s (RSS e heap usato, media degli ultimi tre campioni);
//   - il ritardo dell'event loop, p99 (su Windows il minimo è il tick del timer, ~15,6 ms).
// Le soglie sono circa +50% sui valori misurati a fine P5 (Windows, Node 24); per l'event loop un margine fisso.
// Le richiama smoke-test.js (start() all'inizio, run() alla fine: il minuto della misura passa mentre girano le altre
// prove); si può lanciare anche da sola: node scripts/unit-budget.js

const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const { fork } = require('child_process');

const ROOT = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// i tempi della misura, in secondi dall'avvio della demo
const WARMUP = 10, SSE_SECS = 30, TOTAL = 60, SAMPLE = 5;
// le soglie, circa +50% sulla mediana di 3 giri a fine P5 (Windows 11, Node 24.13, Ryzen 9 9955HX)
const LIMITS = {
  stateKB: 58,   // misurato 38,6 KB (uguale nei 3 giri)
  sseKB: 400,    // misurato 268 KB in 30 s (267,8–275,8), circa 9 KB/s
  rssMB: 110,    // misurato 73,4 MB (70,3–75,3)
  heapMB: 24,    // misurato 16,2 MB (15,4–16,4)
  eldP99Ms: 100, // misurato 18,2 ms (18,0–20,7): margine fisso, sulle macchine lente della CI il ritardo sale
};

// ---------------------------------------------------------------- il processo del motore
// node scripts/unit-budget.js --motore <config JSON>: lo avvia start(), con l'ambiente isolato e un canale IPC
async function engine(cfg) {
  let a = 1; // mulberry32 con seme 1, come il harness: la demo fa sempre le stesse cose e lo stato pesa uguale
  Math.random = function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const { monitorEventLoopDelay } = require('perf_hooks');
  const { startCore } = require(path.join(ROOT, 'src', 'core'));
  let core = null, sreq = null, done = false;
  const quit = (code, clean) => {
    if (done) return; done = true;
    try { if (sreq) sreq.destroy(); } catch {}
    try { if (core) core.stop(); } catch {}
    setTimeout(() => {
      if (clean) try { fs.rmSync(cfg.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
      process.exit(code);
    }, 300);
  };
  // chi l'ha avviato non c'è più (per esempio le prove si sono fermate prima della fine): si ferma e pulisce da solo
  process.on('disconnect', () => quit(1, true));
  setTimeout(() => quit(3, true), (TOTAL + 60) * 1000).unref();

  // nessuna chiamata in rete: niente meteo (città vuota, come il harness) e fetch che rifiuta; significato lessicale
  core = startCore({ port: cfg.port, base: cfg.claudeDir, includeCowork: false, settingsPath: cfg.settingsPath, fetch: async () => { throw new Error('offline'); } });
  await core.ready;
  const session = { 'X-Platypus-Session': core.newSession() }; // l'API vuole una sessione (SEC-HTTP-1)
  core.demo.start();
  const t0 = Date.now();
  const sse = { bytes: 0, msgs: 0 };
  sreq = http.get({ host: '127.0.0.1', port: cfg.port, path: '/events', headers: session }, r => {
    r.on('data', c => { sse.bytes += c.length; const s = c.toString('latin1'); let i = -1; while ((i = s.indexOf('\n\n', i + 1)) >= 0) sse.msgs++; });
  });
  sreq.on('error', () => {});
  const at = s => sleep(Math.max(0, t0 + s * 1000 - Date.now()));

  await at(WARMUP);
  const eld = monitorEventLoopDelay({ resolution: 10 });
  eld.enable();
  sse.bytes = 0; sse.msgs = 0;
  const samples = [];
  let sseWin = null;
  for (let s = WARMUP + SAMPLE; s <= TOTAL; s += SAMPLE) {
    await at(s);
    if (!sseWin && s >= WARMUP + SSE_SECS) sseWin = { bytes: sse.bytes, msgs: sse.msgs };
    const mu = process.memoryUsage();
    samples.push({ rss: mu.rss, heap: mu.heapUsed });
  }
  if (!sseWin) sseWin = { bytes: sse.bytes, msgs: sse.msgs };
  eld.disable();
  const tail = f => samples.slice(-3).reduce((x, y) => x + f(y), 0) / Math.min(3, samples.length);
  const stateBytes = await new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port: cfg.port, path: '/api/state', headers: session }, r => { let n = 0; r.on('data', c => { n += c.length; }); r.on('end', () => res(n)); r.on('error', rej); }).on('error', rej);
  });
  process.send({
    ok: true, node: process.versions.node,
    stateKB: stateBytes / 1024, sseKB: sseWin.bytes / 1024, sseMsgs: sseWin.msgs,
    rssMB: tail(x => x.rss) / 1048576, heapMB: tail(x => x.heap) / 1048576,
    eldP99Ms: eld.percentile(99) / 1e6, eldMeanMs: eld.mean / 1e6,
  }, () => quit(0));
}

// ---------------------------------------------------------------- chi misura
// una porta libera: PLATYPUS_PORT se c'è (mai quella del Platypus vero), altrimenti una scelta dal sistema
function portFree(port) {
  return new Promise(res => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.listen(port, '127.0.0.1', () => s.close(() => res(true)));
  });
}
async function choosePort() {
  const want = Number(process.env.PLATYPUS_PORT);
  if (want && want !== 47800 && await portFree(want)) return want;
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

// avvia la misura e risolve con i numeri (o con { ok: false, error }); intanto si possono fare altre prove
async function start() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-budget-'));
  let proc = null;
  // se le prove escono prima della fine: su Windows il processo del motore muore con loro senza pulire, quindi si
  // ferma e si toglie la cartella qui
  const onExit = () => {
    try { if (proc && proc.exitCode === null) proc.kill(); } catch {}
    // il motore appena fermato tiene ancora per un attimo i file dello storico: qualche tentativo, in modo sincrono
    for (let k = 0; k < 20; k++) {
      try { fs.rmSync(home, { recursive: true, force: true }); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
    }
  };
  process.on('exit', onExit);
  try {
    const port = await choosePort();
    const data = path.join(home, '.platypus'), claudeDir = path.join(home, '.claude');
    for (const d of [path.join(claudeDir, 'projects'), data, path.join(home, 'AppData', 'Roaming'), path.join(home, 'AppData', 'Local')]) fs.mkdirSync(d, { recursive: true });
    const settingsPath = path.join(data, 'settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify({ weatherCity: '', embedEngine: 'tfidf' }));
    // l'ambiente isolato, come il harness: niente variabili PLATYPUS_* ereditate, casa e dati temporanei
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^PLATYPUS_/.test(k) && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
    Object.assign(env, {
      PLATYPUS_PORT: String(port), PLATYPUS_DATA_DIR: data, PLATYPUS_NO_WSL: '1',
      USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
      CLAUDE_CONFIG_DIR: claudeDir, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'),
    });
    const cfg = { port, home, claudeDir, settingsPath };
    proc = fork(__filename, ['--motore', JSON.stringify(cfg)], { env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    let err = '', result = null;
    proc.stderr.on('data', d => { err = (err + d).slice(-2000); });
    proc.on('message', m => { result = m; });
    const code = await Promise.race([
      new Promise(r => proc.on('exit', c => r(c))),
      sleep((TOTAL + 90) * 1000).then(() => 'tempo scaduto'),
    ]);
    if (result && result.ok) return { ...result, port };
    return { ok: false, error: `il motore è uscito con ${code}${err ? ': ' + err.trim().split('\n').slice(-3).join(' | ') : ''}` };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  } finally {
    process.removeListener('exit', onExit);
    if (proc && proc.exitCode === null && proc.signalCode === null) { try { proc.kill(); } catch {} await sleep(300); }
    try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
}

const f1 = x => Math.round(x * 10) / 10;

async function run(ok, pending) {
  const r = await (pending || start());
  console.log(`budget del motore (solo motore, demo con seme fisso, ${TOTAL} s)`);
  if (!r.ok) { ok(false, 'misura non riuscita: ' + r.error); return; }
  ok(r.stateKB <= LIMITS.stateKB, `stato intero con la demo (/api/state): ${f1(r.stateKB)} KB (soglia ${LIMITS.stateKB} KB)`);
  ok(r.sseKB <= LIMITS.sseKB, `stream /events, un client, ${SSE_SECS} s: ${f1(r.sseKB)} KB in ${r.sseMsgs} messaggi, ${f1(r.sseKB / SSE_SECS)} KB/s (soglia ${LIMITS.sseKB} KB)`);
  // memoria ed event loop cambiano con il sistema e con la versione di Node: le soglie vengono da Windows con Node 24.
  // Altrove (Linux, macOS, Node 22 nella CI) per ora sono solo un avviso, finché non le si è viste passare lì
  const strict = process.platform === 'win32' && Number(process.versions.node.split('.')[0]) >= 24;
  const soft = (cond, msg) => { if (strict || cond) ok(cond, msg); else console.log('  nota ' + msg + ' — sopra la soglia, solo un avviso su ' + process.platform + ' con Node ' + process.versions.node); };
  soft(r.rssMB <= LIMITS.rssMB, `memoria del processo del motore dopo ${TOTAL} s: RSS ${f1(r.rssMB)} MB (soglia ${LIMITS.rssMB} MB)`);
  soft(r.heapMB <= LIMITS.heapMB, `memoria del motore dopo ${TOTAL} s: heap usato ${f1(r.heapMB)} MB (soglia ${LIMITS.heapMB} MB)`);
  soft(r.eldP99Ms <= LIMITS.eldP99Ms, `ritardo dell'event loop del motore, p99: ${f1(r.eldP99Ms)} ms, media ${f1(r.eldMeanMs)} ms (soglia ${LIMITS.eldP99Ms} ms)`);
}

module.exports = { run, start, LIMITS };
if (require.main === module) {
  const i = process.argv.indexOf('--motore');
  if (i >= 0) engine(JSON.parse(process.argv[i + 1])).catch(e => { console.error(e && e.stack || e); process.exit(2); });
  else {
    const done = require('./test-guard').untilTheEnd('unit-budget');
    let bad = 0;
    run((c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) bad++; }).then(() => { done(); process.exit(bad ? 1 : 0); }, e => { console.error(e); process.exit(1); });
  }
}
