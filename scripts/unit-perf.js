#!/usr/bin/env node
'use strict';
// Prove del harness di prestazioni (scripts/perf, P1 di docs/plans/2.16-performance.md), senza avviare niente:
// i conti delle fasi, le mediane tra i giri, il seme della sonda della pagina, e che le sonde restino spente
// nell'uso normale. Le richiama smoke-test.js; si possono lanciare anche da sole.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function run(ok) {
  console.log('harness di prestazioni');
  const { summarizePhase } = require('./perf/summarize');
  const { aggregate, markdown, parseArgs } = require('./perf/run');
  const { source } = require('./perf/probe-page');
  const { SCENARIOS } = require('./perf/scenarios');

  // due processi, memoria in KB come app.getAppMetrics(); CPU dal tempo cumulato (secondi)
  const proc = (pid, type, ws, cpuCum) => ({ pid, type, ws, priv: ws, cpuCum, cpuPct: 0 });
  const page = { fps: 60, sseBytes: 1024 * 10, sseMsgs: 2, longN: 0, longMs: 0, lateRaf: 1, visibility: 'visible', dom: 100 };
  const samples = [5, 10].map(t => ({ t, procs: [proc(1, 'Browser', 102400, 0.5 * t), proc(2, 'Tab', 204800, 0.25 * t)], rHeapUsed: 8 * 1048576, rHeapTotal: 16 * 1048576, main: { rss: 100 * 1048576, heapUsed: 20 * 1048576 }, page }));
  const s = summarizePhase({ name: 'x', secs: 10, base: [{ pid: 1, cpuCum: 0 }, { pid: 2, cpuCum: 0 }], samples, frames: [1, 2, 3, 4], eld: { mean: 1, p99: 2, max: 3 } });
  ok(s.wsMB.total === 300 && s.wsMB.main === 100 && s.wsMB.renderer === 200, `working set per tipo di processo, in MB (${JSON.stringify(s.wsMB)})`);
  ok(s.cpuPct.main === 50 && s.cpuPct.renderer === 25 && s.cpuPct.total === 75, `CPU in % di un core dal tempo cumulato (${JSON.stringify(s.cpuPct)})`);
  ok(s.sseKBps === 2 && s.sseAvgKB === 5 && s.fps === 0.4 && s.frameMsP50 === 2.5, `SSE e fotogrammi (${s.sseKBps} KB/s, ${s.sseAvgKB} KB, ${s.fps} fps, ${s.frameMsP50} ms)`);
  ok(s.lateRafPerMin === 12, `fotogrammi arrivati in ritardo al minuto, il segno di una finestra coperta (${s.lateRafPerMin})`);

  // una fase lunga: il valore a 10 minuti e la crescita per ora dopo i primi 5
  const long = [];
  for (let t = 0; t <= 1800; t += 60) long.push({ t, procs: [proc(1, 'Browser', 102400 + t / 3600 * 10 * 1024, 0)], rHeapUsed: (10 + t / 3600 * 4) * 1048576, rHeapTotal: 0, main: { rss: 0, heapUsed: 0 }, page });
  // due ore a 60 fotogrammi al secondo: con Math.max(...frames) lo stack finiva
  const many = summarizePhase({ name: 'soak', secs: 7200, base: [], samples: long, frames: Array.from({ length: 500000 }, (_, i) => (i === 7 ? 9.5 : 1)), eld: { mean: 0, p99: 0, max: 0 } });
  ok(many.frameMsMax === 9.5, 'perf: i conti reggono i fotogrammi di due ore');
  const L = summarizePhase({ name: 'soak', secs: 1800, base: [{ pid: 1, cpuCum: 0 }], samples: long, frames: [], eld: { mean: 0, p99: 0, max: 0 } });
  ok(L.growthMBh && L.growthMBh.ws === 10 && L.growthMBh.rHeap === 4 && L.at10min.rHeapMB === 10.7, `soak: crescita ${JSON.stringify(L.growthMBh)} MB/h, a 10 min ${JSON.stringify(L.at10min)}`);

  // mediana tra i giri, e un giro non riuscito non entra nei conti ma finisce nel rapporto
  const runOf = v => ({ ok: true, phases: [{ name: 'busy', wsMB: { total: v }, cpuPct: { total: v / 10 }, fps: 60 }], firstPaint: { fromLaunchMs: v } });
  const agg = aggregate([runOf(300), runOf(100), runOf(200), { ok: false, error: 'boom' }]);
  ok(agg.ok === 3 && agg.failed === 1 && agg.phases[0].median.wsMB.total === 200 && agg.firstPaintMs === 200, 'tre giri: la mediana, il giro fallito contato a parte');
  const bad = runOf(900); bad.phases[0].invalid = true; bad.phases[0].warning = 'not minimised';
  const agg2 = aggregate([runOf(300), runOf(100), bad]);
  ok(agg2.ok === 2 && agg2.invalid === 1 && agg2.phases[0].median.wsMB.total === 200 && /left out/.test(agg2.warnings[0]), 'un giro non valido (finestra non ridotta) resta fuori dalle mediane');
  const md = markdown({ stamp: 'x', opts: { runs: 3, seed: 1 }, machine: { cpu: 'cpu', cores: 1, memGB: 1, os: 'os', node: '24' }, runs: { busy: [runOf(300), { ok: false, error: 'boom' }] }, scenarios: { busy: agg } });
  ok(/\| busy \/ busy \| 200\.0 \|/.test(md) && /busy-2: boom/.test(md), 'il rapporto in markdown ha le mediane e i giri falliti');
  ok(parseArgs(['all']).names.length === Object.keys(SCENARIOS).length && parseArgs(['--engine-only']).engineOnly && parseArgs([]).names[0] === 'busy', 'argomenti: all, --engine-only, busy predefinito');

  // meteo fisso (PERF-HARNESS-1): la cartella dei dati di ogni giro spegne il meteo; il motore non chiama la rete
  // e le finestre restano serene. Il meteo forzato è scritto nell'intestazione del rapporto.
  {
    const os = require('os');
    const { prepareDataDir, WEATHER } = require('./perf/run');
    const { DEFAULT_SETTINGS } = require('../src/core/state');
    const { Weather } = require('../src/core/weather');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-unit-perf-'));
    try {
      const dir = path.join(tmp, 'perf');
      fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ weatherCity: 'Roma' })); // un giro precedente
      prepareDataDir(dir);
      const settings = { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')) }; // come loadSettings del motore
      const calls = [];
      const state = { settings, weather: null, touch() {} };
      new Weather(state, { fetch: url => { calls.push(url); return new Promise(() => {}); } }).refresh(true);
      const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'electron', 'config.json'), 'utf8'));
      ok(DEFAULT_SETTINGS.weatherCity && settings.weatherCity === '' && !calls.length && state.weather === null && cfg.askedHooks === true,
        `harness: meteo spento in ogni giro, nessuna chiamata a Open-Meteo (città "${settings.weatherCity}", ${calls.length} chiamate)`);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    const mdw = markdown({ stamp: 'x', weather: WEATHER.label, opts: { runs: 1, seed: 1 }, machine: { cpu: 'cpu', cores: 1, memGB: 1, os: 'os', node: '24' }, runs: {}, scenarios: {} });
    ok(/^- Weather: off \(weatherCity empty/m.test(mdw), 'harness: il meteo forzato è nell\'intestazione del rapporto');
  }

  // porta e cartella dei dati configurabili (più giri possono convivere); i predefiniti restano quelli di sempre
  {
    const { dataDirFor, DEFAULT_PORT, prepareDataDir } = require('./perf/run');
    const os = require('os');
    const d = parseArgs([]), e = parseArgs(['--port', '47896', 'energy']), g = parseArgs(['--port=47897', '--data-dir', 'x']);
    const tail = p => p.split(path.sep).slice(-2).join('/');
    ok(d.port === 47890 && DEFAULT_PORT === 47890 && tail(dataDirFor(d.port, d.dataDir)) === '.platypus-dev/perf', 'argomenti: porta 47890 e cartella .platypus-dev/perf come prima');
    ok(e.port === 47896 && tail(dataDirFor(e.port, e.dataDir)) === '.platypus-dev/perf-47896' && e.names[0] === 'energy', 'argomenti: --port N deriva .platypus-dev/perf-N');
    ok(g.port === 47897 && dataDirFor(g.port, g.dataDir) === path.resolve('x'), 'argomenti: --port=N e --data-dir');
    let bad = 0; for (const v of ['0', 'abc', '70000', '1.5']) { try { parseArgs(['--port', v]); } catch { bad++; } }
    ok(bad === 4, 'argomenti: una porta non valida è rifiutata');

    // scenari del risparmio energetico: l'impostazione va nel settings.json del giro, accanto al meteo spento
    ok(SCENARIOS.energy.settings.energySaving === 'on' && SCENARIOS['energy-busy'].settings.energySaving === 'on'
      && SCENARIOS.energy.fixture === 'idle' && !SCENARIOS.energy.demo && SCENARIOS['energy-busy'].demo && !SCENARIOS.busy.settings && !SCENARIOS.idle.settings, 'scenari energy e energy-busy: come idle e busy, con energySaving on');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-unit-perf-'));
    try {
      prepareDataDir(path.join(tmp, 'a'), SCENARIOS.energy.settings);
      prepareDataDir(path.join(tmp, 'b'));
      const A = JSON.parse(fs.readFileSync(path.join(tmp, 'a', 'settings.json'), 'utf8')), B = JSON.parse(fs.readFileSync(path.join(tmp, 'b', 'settings.json'), 'utf8'));
      ok(A.energySaving === 'on' && A.weatherCity === '' && B.energySaving === undefined && B.weatherCity === '', 'harness: energySaving scritto nel settings.json solo per gli scenari energy, meteo sempre spento');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    const mde = markdown({ stamp: 'x', settings: { energy: { energySaving: 'on' } }, opts: { runs: 1, seed: 1 }, machine: { cpu: 'cpu', cores: 1, memGB: 1, os: 'os', node: '24' }, runs: {}, scenarios: {} });
    ok(/^- Settings forced: energy: energySaving=on/m.test(mde), 'harness: le impostazioni forzate sono nella testata del rapporto');
  }

  // la sonda della pagina: stesso seme, stessa sequenza; e conta byte e fotogrammi
  const seq = seed => {
    const rafs = [];
    const win = { requestAnimationFrame: cb => { rafs.push(cb); return rafs.length; }, EventSource: class { addEventListener() {} } };
    const ctx = { window: win, performance: { now: () => 0, timeOrigin: 0 }, document: { visibilityState: 'visible', getElementsByTagName: () => [] }, TextEncoder, Math: Object.create(Math), JSON };
    win.Math = ctx.Math;
    vm.runInNewContext(source(seed), ctx);
    return [0, 1, 2].map(() => ctx.window.Math.random());
  };
  const a = seq(7), b = seq(7), c = seq(8);
  ok(a.join() === b.join() && a.join() !== c.join() && a.every(x => x >= 0 && x < 1), 'sonda della pagina: Math.random con il seme dà sempre la stessa sequenza');

  // giri del ciclo e fotogrammi: un giro conta come fotogramma solo se la pagina ha pulito una tela
  {
    const rafs = [];
    class Ctx2D { clearRect() {} }
    const win = { requestAnimationFrame: cb => { rafs.push(cb); return rafs.length; }, EventSource: class { addEventListener() {} } };
    const ctx = { window: win, performance: { now: () => 0, timeOrigin: 0 }, document: { visibilityState: 'visible', getElementsByTagName: () => [] }, TextEncoder, Math: Object.create(Math), JSON, CanvasRenderingContext2D: Ctx2D };
    vm.runInNewContext(source(null), ctx);
    const c2d = new Ctx2D();
    const tick = (t, draw) => { win.requestAnimationFrame(() => { if (draw) c2d.clearRect(0, 0, 1, 1); }); rafs.shift()(t); };
    tick(16, true); tick(20, false); tick(24, false); tick(33, true); tick(37, false);
    const r = win.__perf.take();
    ok(r.ticks === 5 && r.frames.length === 2, `sonda: 5 giri del ciclo, 2 fotogrammi ridisegnati (${r.ticks} giri, ${r.frames.length} fotogrammi)`);
  }

  // il cancello dei fotogrammi di renderer/game.js (P4 #2): ~60 fps sugli schermi veloci, mai meno, invariato fino a 100 Hz
  {
    const src = fs.readFileSync(path.join(ROOT, 'renderer', 'game.js'), 'utf8');
    const m = /function frameGate\(\) \{[\s\S]*?\n\}/.exec(src);
    const frameGate = m && new Function(m[0] + '; return frameGate;')();
    let seed = 3;
    const jitter = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff - 0.5) * 0.1; };
    const fps = hz => { const g = frameGate(); let n = 0, t = 0; for (let i = 0; i < hz * 20; i++) { t += 1000 / hz * (1 + jitter()); if (g(t) && i >= hz * 10) n++; } return n / 10; };
    const r = frameGate ? Object.fromEntries([60, 100, 120, 144, 165, 180, 240].map(hz => [hz, Math.round(fps(hz))])) : {};
    ok(r[60] === 60 && r[100] === 100 && r[120] === 60 && r[144] === 72 && r[165] === 83 && r[180] === 60 && r[240] === 60, `cancello dei fotogrammi: fps per frequenza dello schermo ${JSON.stringify(r)}`);
  }

  // nell'uso normale le sonde non si caricano: una riga sola in main.js, dietro PLATYPUS_PERF
  const main = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const lines = main.split('\n').filter(l => l.includes("require('../scripts/perf"));
  ok(lines.length === 1 && /^if \(process\.env\.PLATYPUS_PERF\) \{ try \{ require\(/.test(lines[0].trim()), 'src/main.js carica le sonde solo con PLATYPUS_PERF');
  const engine = fs.readdirSync(path.join(ROOT, 'src', 'core')).filter(f => f.endsWith('.js')).some(f => /scripts[\\/]perf/.test(fs.readFileSync(path.join(ROOT, 'src', 'core', f), 'utf8')));
  ok(!engine, 'il motore non conosce il harness');
}

module.exports = { run };
if (require.main === module) { let bad = 0; run((c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }); process.exit(bad ? 1 : 0); }
