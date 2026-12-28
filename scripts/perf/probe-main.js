'use strict';
// Sonde del processo principale di Electron per il harness di prestazioni (piano 2.16, P1).
// src/main.js lo carica solo se c'è PLATYPUS_PERF (il percorso di un JSON scritto da scripts/perf/run.js):
// nell'uso normale questo file non viene nemmeno letto.
//
// Cosa fa: seme fisso per Math.random (motore e pagina), la sonda della pagina iniettata prima degli script
// dell'ufficio, la finestra mostrata senza rubare il fuoco; poi esegue lo scenario e a ogni intervallo legge
// app.getAppMetrics(), l'heap JS della pagina (DevTools), process.memoryUsage() e il ritardo dell'event loop.
// Alla fine scrive il risultato e chiude l'app.

const fs = require('fs');
const path = require('path');
const http = require('http');
const { monitorEventLoopDelay } = require('perf_hooks');
const { source } = require('./probe-page');
const { summarizePhase, compact } = require('./summarize');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const t00 = Date.now();

exports.attach = function attach() {
  const { app, screen } = require('electron');
  const cfg = JSON.parse(fs.readFileSync(process.env.PLATYPUS_PERF, 'utf8'));
  const sc = cfg.scenario;
  const interval = (cfg.interval || sc.interval || 5) * 1000;
  if (cfg.seed != null) Math.random = mulberry32(Number(cfg.seed));
  // il collegamento del menu Start (ensureStartMenuShortcut) va nella casa temporanea, non nel profilo vero:
  // su Windows app.getPath('appData') non legge %APPDATA%
  if (process.env.APPDATA) { try { app.setPath('appData', process.env.APPDATA); } catch {} }
  const startEpoch = Date.now() - process.uptime() * 1000;
  const eld = monitorEventLoopDelay({ resolution: 10 });
  eld.enable();
  const result = { ok: false, scenario: cfg.name, seed: cfg.seed ?? null, versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node }, phases: [], series: {} };
  let win = null, dbg = null, finished = false;

  const write = () => { try { fs.writeFileSync(cfg.out, JSON.stringify(result, null, 1)); } catch (e) { console.error('[perf] ' + e.message); } };
  const fail = e => {
    if (finished) return;
    finished = true;
    result.ok = false; result.error = String(e && e.stack || e);
    console.error('[perf] ' + result.error);
    write();
    app.exit(2);
  };
  const page = js => win.webContents.executeJavaScript(js, true);
  async function waitFor(f, ms, what) {
    const end = Date.now() + ms;
    for (;;) {
      try { if (await f()) return true; } catch {}
      if (Date.now() > end) throw new Error('timeout: ' + what);
      await sleep(200);
    }
  }
  const say = m => { if (cfg.verbose) console.log(`[perf] +${Date.now() - t00} ms ${m}`); };
  const loaded = () => new Promise(r => win.webContents.once('did-finish-load', r));

  app.on('browser-window-created', (_e, w) => {
    if (win) return;
    win = w;
    w.show = () => w.showInactive(); // niente furto del fuoco a ogni giro
    dbg = w.webContents.debugger;
    try { dbg.attach('1.3'); } catch (e) { return fail(e); }
    // la sonda va registrata prima che la pagina parta. DevTools non risponde finché la finestra non ha una pagina,
    // e lo script vale solo con il dominio Page attivo: prima about:blank (pochi ms, contati nel primo disegno),
    // poi Page.enable e la sonda, poi l'ufficio
    const load = w.loadURL.bind(w);
    say('window created');
    if (cfg.verbose) w.webContents.on('console-message', (e, ...a) => say('console: ' + JSON.stringify(e.message || a)));
    w.loadURL = (url, opts) => load('about:blank')
      .then(() => dbg.sendCommand('Page.enable'))
      .then(() => dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: source(cfg.seed) }))
      .then(() => { say('probe registered'); const l = loaded(); load(url, opts).catch(() => {}); return l; })
      .then(() => run())
      .catch(fail);
  });

  async function sample(t0, base) {
    const procs = app.getAppMetrics().map(p => ({
      pid: p.pid, type: p.type, ws: p.memory.workingSetSize, priv: p.memory.privateBytes ?? null,
      cpuCum: p.cpu.cumulativeCPUUsage ?? null, cpuPct: p.cpu.percentUsage,
    }));
    const heap = await dbg.sendCommand('Runtime.getHeapUsage');
    const pg = await page('window.__perf.take()');
    const mu = process.memoryUsage();
    const frames = pg.frames;
    const secs = base.last ? (pg.now - base.last) / 1000 : interval / 1000;
    base.last = pg.now;
    return {
      t: (Date.now() - t0) / 1000, procs, rHeapUsed: heap.usedSize, rHeapTotal: heap.totalSize,
      main: { rss: mu.rss, heapUsed: mu.heapUsed, heapTotal: mu.heapTotal, external: mu.external },
      page: { fps: Math.round(frames.length / secs * 10) / 10, ticks: pg.ticks, sseBytes: pg.sseBytes, sseMsgs: pg.sseMsgs, longN: pg.longN, longMs: pg.longMs, visibility: pg.visibility, dom: pg.dom },
      frames,
    };
  }

  async function profileStart() {
    if (!cfg.cpuProfile) return null;
    await dbg.sendCommand('Profiler.enable');
    await dbg.sendCommand('Profiler.start');
    const inspector = require('inspector');
    const s = new inspector.Session();
    s.connect();
    const post = (m, p) => new Promise((res, rej) => s.post(m, p || {}, (e, r) => e ? rej(e) : res(r)));
    await post('Profiler.enable'); await post('Profiler.start');
    return { s, post };
  }
  async function profileStop(prof, name) {
    if (!prof) return;
    const r = await dbg.sendCommand('Profiler.stop');
    fs.writeFileSync(path.join(cfg.artifacts, `${name}-renderer.cpuprofile`), JSON.stringify(r.profile));
    const m = await prof.post('Profiler.stop');
    fs.writeFileSync(path.join(cfg.artifacts, `${name}-main.cpuprofile`), JSON.stringify(m.profile));
    prof.s.disconnect();
  }
  async function heapSnapshots() {
    if (!cfg.heapSnapshot) return;
    const file = path.join(cfg.artifacts, 'renderer.heapsnapshot');
    const fd = fs.openSync(file, 'w');
    const onMsg = (_e, method, params) => { if (method === 'HeapProfiler.addHeapSnapshotChunk') fs.writeSync(fd, params.chunk); };
    dbg.on('message', onMsg);
    try { await dbg.sendCommand('HeapProfiler.takeHeapSnapshot', { reportProgress: false }); } finally { dbg.removeListener('message', onMsg); fs.closeSync(fd); }
    require('v8').writeHeapSnapshot(path.join(cfg.artifacts, 'main.heapsnapshot'));
  }

  async function runPhase(ph) {
    if (ph.page) ph.ok = await page(ph.page);
    if (ph.win === 'minimize') {
      // in primo piano la richiesta a volte non passa: si riprova, e alla fine si controlla
      win.setAlwaysOnTop(false);
      for (let k = 0; k < 5 && !win.isMinimized(); k++) { win.minimize(); await sleep(400); }
    }
    await sleep((ph.settle ?? cfg.settle ?? 5) * 1000);
    // da qui si conta: contatori della pagina azzerati, istogramma dell'event loop e tempo CPU di partenza
    const base = { last: (await page('window.__perf.take()')).now, procs: app.getAppMetrics().map(p => ({ pid: p.pid, cpuCum: p.cpu.cumulativeCPUUsage ?? null })) };
    eld.reset();
    const prof = await profileStart();
    const t0 = Date.now(), samples = [], frames = [];
    while (Date.now() - t0 < ph.secs * 1000) {
      await sleep(Math.min(interval, ph.secs * 1000 - (Date.now() - t0)) || 1);
      const s = await sample(t0, base);
      for (const f of s.frames) frames.push(f);
      delete s.frames;
      samples.push(s);
      if (cfg.verbose) console.log(`[perf] ${ph.name} t=${s.t.toFixed(0)}s fps=${s.page.fps} heap=${(s.rHeapUsed / 1048576).toFixed(1)}MB`);
    }
    const secs = (Date.now() - t0) / 1000;
    await profileStop(prof, ph.name);
    result.series[ph.name] = compact(samples); // prima dei conti: se falliscono, i campioni restano
    const sum = summarizePhase({ name: ph.name, secs, base: base.procs, samples, frames, eld: { mean: eld.mean / 1e6, p99: eld.percentile(99) / 1e6, max: eld.max / 1e6, elu: null } }); // l'utilizzo dell'event loop in Electron vale sempre 0 (libuv gira dentro il ciclo di Chromium): conta la CPU del processo principale
    if (ph.page) sum.actionOk = ph.ok;
    if (ph.win === 'minimize' && !win.isMinimized()) { sum.warning = 'the window was not minimised: the run does not measure the hidden state'; sum.invalid = true; }
    // la pagina chiede fotogrammi solo quando deve disegnare (P4 #11), quindi i giri al secondo non dicono più se la finestra
    // era coperta: lo dicono i fotogrammi chiesti e arrivati dopo più di 250 ms (con uno schermo a 30 Hz o più arrivano in 33 ms)
    else if (ph.win !== 'minimize' && sum.lateRafPerMin > 2) sum.warning = `animation frames delayed over 250 ms ${sum.lateRafPerMin} times per minute: covered window or slow frames`;
    result.phases.push(sum);
  }

  // l'API vuole una sessione (SEC-HTTP-1): il motore è in questo processo ma la sonda non lo vede, quindi la chiede
  // come un programma esterno, con il gettone della cartella dei dati
  async function stateSize() {
    let session = '';
    try { session = await require('../../src/core/secret').openSession(Number(process.env.PLATYPUS_PORT)); } catch { return null; }
    return new Promise(res => {
      const req = http.get({ host: '127.0.0.1', port: Number(process.env.PLATYPUS_PORT), path: '/api/state', headers: { 'X-Platypus-Session': session } }, r => {
        let n = 0; r.on('data', c => { n += c.length; }); r.on('end', () => res(n)); r.on('error', () => res(null));
      });
      req.on('error', () => res(null));
      req.setTimeout(5000, () => { req.destroy(); res(null); });
    });
  }

  async function run() {
    say('page loaded');
    // la sonda c'è? se il comando fosse arrivato tardi, si ricarica una volta
    if (!(await page('!!window.__perf'))) { result.probeLate = true; const l = loaded(); win.webContents.reload(); await l; }
    try { await waitFor(() => page('!!(window.__perf && window.__perf.firstPaintAt != null)'), 30000, 'first paint'); }
    catch (e) { throw new Error(e.message + ' ' + JSON.stringify(await page('typeof window.__perf !== "object" ? { perf: typeof window.__perf, es: String(window.EventSource).slice(0, 60), late: ' + !!result.probeLate + ' } : ({ msg: window.__perf.firstMsgAt, sse: window.__perf.sseMsgs, frames: window.__perf.frames.length, cur: window.__perf.curT, vis: document.visibilityState, visible: ' + win.isVisible() + ' })'))); }
    const first = await page('window.__perf.take()');
    result.firstPaint = { fromLaunchMs: Math.round(first.timeOrigin + first.firstPaintAt - startEpoch), fromNavigationMs: Math.round(first.firstPaintAt), firstStateMs: Math.round(first.firstMsgAt) };
    const d = screen.getDisplayMatching(win.getBounds());
    result.window = { bounds: win.getBounds(), scaleFactor: d.scaleFactor, refreshHz: Math.round(d.displayFrequency) || null };
    // in primo piano mentre si misura (senza fuoco): una finestra coperta smette di disegnare e falserebbe i numeri
    win.setAlwaysOnTop(true, 'floating');
    if (sc.setup) { await waitFor(() => page(sc.setup), 20000, 'setup'); result.setupOk = true; }
    await sleep((sc.warmup || 0) * 1000);
    for (const ph of sc.phases) await runPhase(ph);
    await heapSnapshots();
    result.stateKB = Math.round((await stateSize() || 0) / 102.4) / 10;
    result.ok = true;
    finished = true;
    write();
    app.quit();
    setTimeout(() => app.exit(0), 15000).unref();
  }
};
