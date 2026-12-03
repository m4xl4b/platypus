'use strict';
// Harness di prestazioni, modalità "solo motore" (piano 2.16, P1): niente finestra, va bene per la CI.
//   node scripts/perf/probe-engine.js <config.json>      (lo avvia scripts/perf/run.js)
// Avvia il motore nello stesso processo con la demo e il seme fisso, segue lo stream SSE come farebbe la pagina
// e misura memoria, CPU, ritardo dell'event loop, byte SSE e la dimensione di /api/state.

const fs = require('fs');
const path = require('path');
const http = require('http');
const { monitorEventLoopDelay, performance } = require('perf_hooks');
const { mean, round } = require('./stats');

const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const sc = cfg.scenario;
if (cfg.seed != null) {
  let a = Number(cfg.seed) >>> 0;
  Math.random = function () { // mulberry32, come la sonda della pagina
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const interval = (cfg.interval || sc.interval || 5) * 1000;
const result = { ok: false, scenario: cfg.name, seed: cfg.seed ?? null, versions: { node: process.versions.node }, phases: [], series: {} };

const session = {}; // l'API vuole una sessione (SEC-HTTP-1): la dà il motore appena parte
function get(p, onData) {
  return new Promise((res, rej) => {
    const req = http.get({ host: '127.0.0.1', port: Number(process.env.PLATYPUS_PORT), path: p, headers: session }, r => {
      let n = 0;
      r.on('data', c => { n += c.length; if (onData) onData(c); });
      r.on('end', () => res(n));
      r.on('error', rej);
    });
    req.on('error', rej);
  });
}

(async () => {
  const { startCore } = require(path.join(__dirname, '..', '..', 'src', 'core'));
  const startEpoch = Date.now() - process.uptime() * 1000;
  const core = startCore({ includeCowork: false });
  await core.ready;
  session['X-Platypus-Session'] = core.newSession();
  result.readyMs = Math.round(Date.now() - startEpoch);
  if (sc.demo) core.demo.start();
  // lo stream SSE, letto come lo legge la pagina: si contano byte e messaggi
  const sse = { bytes: 0, msgs: 0 };
  const sreq = http.get({ host: '127.0.0.1', port: Number(process.env.PLATYPUS_PORT), path: '/events', headers: session }, r => {
    r.on('data', c => { sse.bytes += c.length; const s = c.toString('latin1'); let i = -1; while ((i = s.indexOf('\n\n', i + 1)) >= 0) sse.msgs++; });
  });
  sreq.on('error', () => {});
  await sleep((sc.warmup || 0) * 1000);

  const eld = monitorEventLoopDelay({ resolution: 10 });
  eld.enable();
  let prof = null;
  if (cfg.cpuProfile) {
    const inspector = require('inspector');
    const s = new inspector.Session();
    s.connect();
    const post = (m, p) => new Promise((res, rej) => s.post(m, p || {}, (e, r) => e ? rej(e) : res(r)));
    await post('Profiler.enable'); await post('Profiler.start');
    prof = { s, post };
  }
  const secs = sc.secs;
  const cpu0 = process.cpuUsage(), elu0 = performance.eventLoopUtilization(), t0 = Date.now(), samples = [];
  sse.bytes = 0; sse.msgs = 0;
  while (Date.now() - t0 < secs * 1000) {
    await sleep(Math.min(interval, secs * 1000 - (Date.now() - t0)) || 1);
    const mu = process.memoryUsage();
    samples.push({ t: round((Date.now() - t0) / 1000, 1), rss: mu.rss, heapUsed: mu.heapUsed, heapTotal: mu.heapTotal, external: mu.external, sse: sse.bytes });
  }
  const dt = (Date.now() - t0) / 1000, cpu = process.cpuUsage(cpu0);
  if (prof) {
    const m = await prof.post('Profiler.stop');
    fs.writeFileSync(path.join(cfg.artifacts, 'engine.cpuprofile'), JSON.stringify(m.profile));
    prof.s.disconnect();
  }
  if (cfg.heapSnapshot) require('v8').writeHeapSnapshot(path.join(cfg.artifacts, 'engine.heapsnapshot'));
  const tail = f => mean(samples.slice(-3).map(f));
  result.phases.push({
    name: 'engine', secs: round(dt, 0), samples: samples.length,
    rssMB: round(tail(s => s.rss / 1048576)), heapMB: round(tail(s => s.heapUsed / 1048576)), heapTotalMB: round(tail(s => s.heapTotal / 1048576)), externalMB: round(tail(s => s.external / 1048576)),
    cpuPct: round((cpu.user + cpu.system) / 1e6 / dt * 100, 2),
    sseKBps: round(sse.bytes / 1024 / dt, 2), sseMsgPerSec: round(sse.msgs / dt, 2), sseAvgKB: sse.msgs ? round(sse.bytes / 1024 / sse.msgs, 2) : null,
    eldMeanMs: round(eld.mean / 1e6, 2), eldP99Ms: round(eld.percentile(99) / 1e6, 2), eldMaxMs: round(eld.max / 1e6, 1), eluPct: round(performance.eventLoopUtilization(elu0).utilization * 100, 1),
  });
  result.series.engine = samples.map(s => ({ t: s.t, rss: round(s.rss / 1048576), heap: round(s.heapUsed / 1048576) }));
  result.stateKB = round(await get('/api/state') / 1024);
  result.ok = true;
  sreq.destroy();
  fs.writeFileSync(cfg.out, JSON.stringify(result, null, 1));
  core.stop();
  setTimeout(() => process.exit(0), 500);
})().catch(e => {
  result.error = String(e && e.stack || e);
  try { fs.writeFileSync(cfg.out, JSON.stringify(result, null, 1)); } catch {}
  console.error('[perf] ' + result.error);
  process.exit(2);
});
