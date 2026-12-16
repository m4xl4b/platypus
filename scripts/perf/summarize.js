'use strict';
// Dai campioni di una fase ai numeri del rapporto (harness di prestazioni, piano 2.16).
// Un campione: { t, procs: [{pid,type,ws,priv,cpuCum,cpuPct}], rHeapUsed, rHeapTotal, main: {rss,heapUsed}, page: {...} }.
// Memorie in KB nei campioni (come app.getAppMetrics), in MB nel rapporto; CPU in % di un core.

const { pct, mean, slope, round } = require('./stats');

const KIND = { Browser: 'main', Tab: 'renderer', GPU: 'gpu' };
const kindOf = type => KIND[type] || 'other';
const KINDS = ['main', 'renderer', 'gpu', 'other'];

function wsByKind(s) {
  const o = { total: 0, main: 0, renderer: 0, gpu: 0, other: 0 };
  for (const p of s.procs) { o[kindOf(p.type)] += p.ws; o.total += p.ws; }
  for (const k in o) o[k] /= 1024;
  return o;
}
function privTotal(s) { let t = 0, any = false; for (const p of s.procs) if (p.priv != null) { t += p.priv; any = true; } return any ? t / 1024 : null; }
// la media degli ultimi campioni: la memoria "alla fine" della fase, meno sensibile a un GC capitato lì
function tail(samples, f, n = 3) { return mean(samples.slice(-n).map(f)); }

function cpuByKind(base, samples, secs) {
  const o = { total: 0, main: 0, renderer: 0, gpu: 0, other: 0 };
  const last = samples[samples.length - 1];
  const cum = last && last.procs.every(p => typeof p.cpuCum === 'number');
  if (cum && base) {
    const start = new Map(base.map(p => [p.pid, p.cpuCum]));
    for (const p of last.procs) {
      const v = ((p.cpuCum - (start.get(p.pid) ?? 0)) / secs) * 100;
      o[kindOf(p.type)] += v; o.total += v;
    }
  } else { // senza il tempo cumulato: la media delle percentuali tra un campione e l'altro
    for (const k of KINDS) {
      const v = mean(samples.map(s => s.procs.filter(p => kindOf(p.type) === k).reduce((x, p) => x + (p.cpuPct || 0), 0)));
      o[k] = v || 0; o.total += o[k];
    }
  }
  return o;
}

function summarizePhase({ name, secs, base, samples, frames, eld, firstPaint }) {
  const out = {
    name, secs: round(secs, 0), samples: samples.length,
    wsMB: Object.fromEntries(['total', ...KINDS].map(k => [k, round(tail(samples, s => wsByKind(s)[k]))])),
    privMB: round(tail(samples, privTotal)),
    rHeapMB: round(tail(samples, s => s.rHeapUsed / 1048576)),
    rHeapTotalMB: round(tail(samples, s => s.rHeapTotal / 1048576)),
    mainRssMB: round(tail(samples, s => s.main.rss / 1048576)),
    mainHeapMB: round(tail(samples, s => s.main.heapUsed / 1048576)),
    cpuPct: Object.fromEntries(Object.entries(cpuByKind(base, samples, secs)).map(([k, v]) => [k, round(v, 2)])),
    fps: round(frames.length / secs), // fotogrammi ridisegnati
    rafPerSec: round(samples.reduce((x, s) => x + (s.page.ticks || 0), 0) / secs), // giri del ciclo (dopo P4 #11 solo quando la pagina deve disegnare)
    lateRafPerMin: round(samples.reduce((x, s) => x + (s.page.lateRaf || 0), 0) / secs * 60, 1), // fotogrammi chiesti e arrivati dopo più di 250 ms
    frameMsP50: round(pct(frames, 0.5), 2), frameMsP95: round(pct(frames, 0.95), 2), frameMsMax: round(frames.length ? frames.reduce((a, b) => Math.max(a, b)) : null, 1) /* niente Math.max(...frames): in due ore sono troppi argomenti */,
    scriptMsPerSec: round(frames.reduce((x, y) => x + y, 0) / secs, 1),
    longTasksPerMin: round(samples.reduce((x, s) => x + s.page.longN, 0) / secs * 60, 1),
    longMsPerMin: round(samples.reduce((x, s) => x + s.page.longMs, 0) / secs * 60, 0),
    sseKBps: round(samples.reduce((x, s) => x + s.page.sseBytes, 0) / 1024 / secs, 2),
    sseMsgPerSec: round(samples.reduce((x, s) => x + s.page.sseMsgs, 0) / secs, 2),
    sseAvgKB: null,
    eldMeanMs: round(eld.mean, 2), eldP99Ms: round(eld.p99, 2), eldMaxMs: round(eld.max, 1), eluPct: eld.elu == null ? null : round(eld.elu * 100, 1),
    visibility: samples.length ? samples[samples.length - 1].page.visibility : null,
    domNodes: samples.length ? samples[samples.length - 1].page.dom : null,
  };
  const msgs = samples.reduce((x, s) => x + s.page.sseMsgs, 0);
  if (msgs) out.sseAvgKB = round(samples.reduce((x, s) => x + s.page.sseBytes, 0) / 1024 / msgs, 2);
  if (firstPaint) out.firstPaint = firstPaint;
  // le fasi lunghe (soak): il valore a 10 minuti e la crescita per ora dopo i primi 5 minuti
  if (secs >= 600) {
    const near = t => samples.reduce((b, s) => (!b || Math.abs(s.t - t) < Math.abs(b.t - t) ? s : b), null);
    const at10 = near(600);
    out.at10min = at10 && { wsMB: round(wsByKind(at10).total), rHeapMB: round(at10.rHeapUsed / 1048576), mainRssMB: round(at10.main.rss / 1048576) };
    const late = samples.filter(s => s.t >= 300);
    const xs = late.map(s => s.t / 3600);
    out.growthMBh = {
      ws: round(slope(xs, late.map(s => wsByKind(s).total))),
      rHeap: round(slope(xs, late.map(s => s.rHeapUsed / 1048576))),
      mainRss: round(slope(xs, late.map(s => s.main.rss / 1048576))),
    };
  }
  return out;
}

// la serie compatta di una fase (per i grafici e per rifare i conti)
function compact(samples) {
  return samples.map(s => {
    const w = wsByKind(s);
    return { t: round(s.t, 1), ws: round(w.total), wsR: round(w.renderer), wsG: round(w.gpu), wsM: round(w.main), rHeap: round(s.rHeapUsed / 1048576), mainRss: round(s.main.rss / 1048576), fps: s.page.fps, sse: s.page.sseBytes, vis: s.page.visibility };
  });
}

module.exports = { summarizePhase, compact, kindOf };
