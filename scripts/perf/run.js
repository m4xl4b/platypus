#!/usr/bin/env node
'use strict';
// Harness di prestazioni di Platypus (piano 2.16, P1). Windows, Linux e macOS.
//
//   node scripts/perf/run.js [scenari…|all] [opzioni]
//     scenari         idle busy map mind book hidden widget soak energy energy-busy (predefinito: busy); "all" = tutti
//                     (energy ed energy-busy: idle e busy con il risparmio energetico acceso, P5)
//     --runs N        giri per scenario (predefinito 3): nel rapporto la mediana
//     --engine-only   solo il motore, senza finestra (per la CI): scenario "engine"
//     --secs N        accorcia ogni fase a N secondi (prove veloci; i numeri non valgono come riferimento)
//     --seed N        seme di Math.random (predefinito 1); --seed none per la casualità normale
//     --interval S    secondi tra un campione e l'altro (predefinito 5, soak 15)
//     --cpu-profile   profili CPU (pagina e processo principale) per ogni fase, nella cartella del giro
//     --heap-snapshot heap snapshot (pagina e processo principale) alla fine del giro
//     --out DIR       dove scrivere (predefinito .review/2.16-perf/runs)
//     --note "…"      una nota nel rapporto (es. cosa era aperto sul computer)
//     --electron-arg A  un'opzione in più per Electron/Chromium (ripetibile), es. --electron-arg=--disable-gpu: per le prove, non per la baseline
//     --port N        porta del Platypus di prova (predefinito 47890); la cartella dei dati ne deriva: .platypus-dev/perf-<porta>
//                     (47890 resta .platypus-dev/perf), così più giri possono convivere
//     --data-dir DIR  la cartella dei dati, se non va bene quella derivata dalla porta (viene svuotata a ogni giro)
//     --verbose       una riga per campione
//
// Isolamento: porta 47890 (o --port), dati in .platypus-dev/perf (svuotata a ogni giro), casa temporanea nuova per ogni giro
// (USERPROFILE, HOME, APPDATA, LOCALAPPDATA, CLAUDE_CONFIG_DIR, XDG_*), niente sessioni WSL. La finestra è
// sempre 1280×760, non in primo piano e non prende il fuoco. Si ferma solo il processo avviato qui, per PID.
// Scrive <out>/perf-<data>.json (giri e mediane) e .md (tabelle); le tabelle anche sullo schermo. Con un'altra porta il
// nome finisce in -p<porta>, e un nome già usato prende -n2, -n3…: un giro non scrive mai sopra un altro.

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');
const { SCENARIOS, ENGINE } = require('./scenarios');
const { median, round } = require('./stats');

const ROOT = path.join(__dirname, '..', '..');
const DEFAULT_PORT = 47890;

// la cartella dei dati di un giro: la porta predefinita tiene il nome di sempre, le altre ne derivano il proprio
const dataDirFor = (port, dataDir) => dataDir || path.join(ROOT, '.platypus-dev', port === DEFAULT_PORT ? 'perf' : `perf-${port}`);

// ---------------------------------------------------------------- argomenti
function parseArgs(argv) {
  const o = { names: [], runs: 3, seed: 1, out: path.join(ROOT, '.review', '2.16-perf', 'runs'), electronArgs: [], port: DEFAULT_PORT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--runs') o.runs = Math.max(1, Number(next()) || 1);
    else if (a === '--secs') o.secs = Number(next());
    else if (a === '--seed') { const v = next(); o.seed = v === 'none' ? null : Number(v); }
    else if (a === '--interval') o.interval = Number(next());
    else if (a === '--port' || a.startsWith('--port=')) { const v = Number(a === '--port' ? next() : a.slice(7)); if (!Number.isInteger(v) || v < 1 || v > 65535) throw new Error('--port: numero di porta non valido'); o.port = v; }
    else if (a === '--data-dir') o.dataDir = path.resolve(next());
    else if (a === '--out') o.out = path.resolve(next());
    else if (a === '--note') o.note = next();
    else if (a === '--electron-arg') o.electronArgs.push(next());
    else if (a.startsWith('--electron-arg=')) o.electronArgs.push(a.slice('--electron-arg='.length));
    else if (a === '--engine-only') o.engineOnly = true;
    else if (a === '--cpu-profile') o.cpuProfile = true;
    else if (a === '--heap-snapshot') o.heapSnapshot = true;
    else if (a === '--verbose') o.verbose = true;
    else if (a === 'all') o.names.push(...Object.keys(SCENARIOS));
    else if (SCENARIOS[a]) o.names.push(a);
    else throw new Error('argomento sconosciuto: ' + a);
  }
  if (!o.engineOnly && !o.names.length) o.names.push('busy');
  return o;
}

// ---------------------------------------------------------------- preparazione di un giro
function portFree(port) {
  return new Promise(res => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); res(false); });
    s.on('error', () => res(true));
    s.setTimeout(1000, () => { s.destroy(); res(true); });
  });
}

// una sessione di Claude Code (dalla riga di comando) finita un minuto fa: un piano, un agente seduto, niente in movimento
function idleFixture(claudeDir) {
  const sid = 'perf-idle-0001', cwd = path.join(path.dirname(claudeDir), 'progetto-fermo');
  const dir = path.join(claudeDir, 'projects', 'perf-idle');
  fs.mkdirSync(dir, { recursive: true });
  const T = Date.now() - 60000, at = k => new Date(T + k * 1000).toISOString();
  fs.writeFileSync(path.join(dir, sid + '.jsonl'), [
    { type: 'user', timestamp: at(0), sessionId: sid, cwd, entrypoint: 'cli', message: { role: 'user', content: 'Controlla il README' } },
    { type: 'assistant', timestamp: at(2), sessionId: sid, cwd, entrypoint: 'cli', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: path.join(cwd, 'README.md') } }], usage: { input_tokens: 10, output_tokens: 10 } } },
    { type: 'user', timestamp: at(3), sessionId: sid, cwd, entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '# Progetto' }] } },
    { type: 'assistant', timestamp: at(5), sessionId: sid, cwd, entrypoint: 'cli', message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'Il README è a posto.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } } },
  ].map(x => JSON.stringify(x)).join('\n') + '\n');
}

function isolatedEnv(home, dataDir, port, extra) {
  const env = {};
  // niente variabili PLATYPUS_* ereditate (es. PLATYPUS_CLAUDE_DIRS verso cartelle vere, PLATYPUS_SNAPSHOT)
  for (const [k, v] of Object.entries(process.env)) if (!/^PLATYPUS_/.test(k) && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
  Object.assign(env, {
    PLATYPUS_PORT: String(port), PLATYPUS_DATA_DIR: dataDir, PLATYPUS_NO_WSL: '1',
    USERPROFILE: home, HOME: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'),
  }, extra);
  for (const d of [env.APPDATA, env.LOCALAPPDATA, path.join(env.CLAUDE_CONFIG_DIR, 'projects'), env.XDG_CONFIG_HOME]) fs.mkdirSync(d, { recursive: true });
  return env;
}

function scenarioFor(name, o) {
  const base = name === 'engine' ? ENGINE : SCENARIOS[name];
  const sc = JSON.parse(JSON.stringify(base));
  if (o.secs) { if (sc.phases) for (const p of sc.phases) p.secs = o.secs; else sc.secs = o.secs; }
  return sc;
}

function killTree(pid) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch {} } }
}

// Meteo fisso (PERF-HARNESS-1): la città vuota spegne il meteo, quindi nessuna chiamata a Open-Meteo e il cielo
// sereno alle finestre (niente pioggia, che ridisegna ogni 9 ms). Senza, i giri di giorni diversi non si confrontano.
const WEATHER = { settings: { weatherCity: '' }, label: 'off (weatherCity empty: no Open-Meteo fetch, clear sky at the windows)' };

// la cartella dei dati di un giro, svuotata e preparata: finestra sempre uguale, niente domanda sugli hook,
// niente notifiche, niente primo piano, meteo fisso
function prepareDataDir(dataDir, extraSettings) {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dataDir, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'electron', 'config.json'), JSON.stringify({ pin: false, bounds: { x: 60, y: 60, width: 1280, height: 760 }, askedHooks: true, notify: false, showCowork: false }));
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ...WEATHER.settings, ...(extraSettings || {}) }, null, 2));
}

// Ctrl+C: si ferma anche il giro in corso (su Linux e macOS Electron è staccato e terrebbe la porta)
let current = null;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { if (current) killTree(current.pid); process.exit(130); });

async function runOnce(name, i, o, stamp) {
  if (!(await portFree(o.port))) throw new Error(`la porta ${o.port} è occupata: c'è ancora un Platypus di prova aperto?`);
  const sc = scenarioFor(name, o);
  const runDir = path.join(o.out, stamp, `${name}-${i}`);
  fs.mkdirSync(runDir, { recursive: true });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-perf-'));
  const dataDir = dataDirFor(o.port, o.dataDir);
  prepareDataDir(dataDir, sc.settings);
  const out = path.join(runDir, 'result.json');
  const cfgFile = path.join(runDir, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ name, scenario: sc, seed: o.seed, interval: o.interval, out, artifacts: runDir, cpuProfile: !!o.cpuProfile, heapSnapshot: !!o.heapSnapshot, verbose: !!o.verbose }, null, 1));
  const env = isolatedEnv(home, dataDir, o.port, name === 'engine' ? {} : { PLATYPUS_PERF: cfgFile });
  if (sc.fixture === 'idle') idleFixture(env.CLAUDE_CONFIG_DIR);

  let cmd, args;
  if (name === 'engine') { cmd = process.execPath; args = [path.join(__dirname, 'probe-engine.js'), cfgFile]; }
  else { cmd = require(path.join(ROOT, 'node_modules', 'electron')); args = [...o.electronArgs, ROOT, ...(sc.demo ? ['--demo'] : [])]; }
  const log = fs.openSync(path.join(runDir, 'output.log'), 'w');
  const t0 = Date.now();
  const child = spawn(cmd, args, { cwd: ROOT, env, stdio: ['ignore', log, log], detached: process.platform !== 'win32', windowsHide: false });
  current = child;
  const secs = sc.phases ? sc.phases.reduce((x, p) => x + (p.settle ?? 5) + p.secs, 0) : sc.secs;
  const limit = (90 + (sc.warmup || 0) + secs * 1.2) * 1000;
  const code = await new Promise(res => {
    const timer = setTimeout(() => { console.error(`[perf] ${name}-${i}: oltre il tempo massimo, fermo il processo ${child.pid}`); killTree(child.pid); }, limit);
    child.on('exit', c => { clearTimeout(timer); res(c); });
    child.on('error', e => { clearTimeout(timer); console.error('[perf] ' + e.message); res(-1); });
  });
  current = null;
  fs.closeSync(log);
  // i processi figli (GPU, pagina) escono con l'app; se qualcuno restasse attaccato alla porta, si aspetta un attimo
  for (let k = 0; k < 20 && !(await portFree(o.port)); k++) await new Promise(r => setTimeout(r, 500));
  try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
  let r = null;
  try { r = JSON.parse(fs.readFileSync(out, 'utf8')); } catch {}
  if (!r) r = { ok: false, error: `nessun risultato (uscita ${code}); vedi ${path.join(runDir, 'output.log')}` };
  r.wallMs = Date.now() - t0;
  r.exitCode = code;
  return r;
}

// ---------------------------------------------------------------- mediane e tabelle
function flatten(o, pre = '', acc = {}) {
  for (const [k, v] of Object.entries(o || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, pre + k + '.', acc);
    else if (typeof v === 'number') acc[pre + k] = v;
  }
  return acc;
}
function unflatten(flat) {
  const o = {};
  for (const [k, v] of Object.entries(flat)) { const parts = k.split('.'); let c = o; while (parts.length > 1) { const p = parts.shift(); c = c[p] = c[p] || {}; } c[parts[0]] = v; }
  return o;
}
// un giro che non misura lo stato dello scenario (es. finestra non ridotta a icona) resta nel rapporto ma non nelle mediane
const invalid = r => r.phases && r.phases.some(p => p.invalid);
function aggregate(runs) {
  const ok = runs.filter(r => r.ok && !invalid(r));
  const phases = [];
  const names = ok.length ? ok[0].phases.map(p => p.name) : [];
  for (const n of names) {
    const flats = ok.map(r => flatten(r.phases.find(p => p.name === n)));
    const keys = new Set(flats.flatMap(f => Object.keys(f)));
    const med = {}, spread = {};
    for (const k of keys) {
      const vals = flats.map(f => f[k]).filter(v => typeof v === 'number');
      med[k] = round(median(vals), 2);
      if (vals.length > 1) spread[k] = [Math.min(...vals), Math.max(...vals)];
    }
    phases.push({ name: n, runs: flats.length, median: unflatten(med), spread: unflatten(spread) });
  }
  const m = k => { const v = ok.map(r => k(r)).filter(x => typeof x === 'number'); return v.length ? round(median(v), 1) : null; };
  return {
    ok: ok.length, failed: runs.filter(r => !r.ok).length, invalid: runs.filter(r => r.ok && invalid(r)).length, phases,
    firstPaintMs: m(r => r.firstPaint && r.firstPaint.fromLaunchMs), readyMs: m(r => r.readyMs), stateKB: m(r => r.stateKB),
    probeLate: ok.some(r => r.probeLate), scaleFactor: ok[0] && ok[0].window ? ok[0].window.scaleFactor : null, refreshHz: ok[0] && ok[0].window ? ok[0].window.refreshHz : null,
    warnings: runs.flatMap((r, i) => (r.ok ? r.phases : []).filter(p => p.warning).map(p => `run ${i + 1} / ${p.name}: ${p.warning}${p.invalid ? ' (left out of the medians)' : ''}`)),
  };
}

const f = (v, d = 1) => v == null ? '—' : Number(v).toFixed(d);
function markdown(report) {
  const L = [];
  const m = report.machine;
  L.push(`# Platypus perf run ${report.stamp}`, '');
  L.push(`- Machine: ${m.cpu} (${m.cores} threads), ${m.memGB} GB, ${m.os}; Node ${m.node}${m.electron ? ', Electron ' + m.electron : ''}`);
  const disp = Object.values(report.scenarios).find(s => s.refreshHz);
  if (disp) L.push(`- Display: ${disp.refreshHz} Hz, scale ${disp.scaleFactor} (fps and CPU follow the refresh rate: compare runs on the same monitor)`);
  if (report.weather) L.push(`- Weather: ${report.weather}`);
  const forced = Object.entries(report.settings || {}).filter(([, v]) => v && Object.keys(v).length);
  if (forced.length) L.push(`- Settings forced: ${forced.map(([n, v]) => `${n}: ${Object.entries(v).map(([k, x]) => `${k}=${x}`).join(', ')}`).join('; ')}`);
  L.push(`- Runs per scenario: ${report.opts.runs}, median shown; seed ${report.opts.seed ?? 'none'}${report.opts.secs ? `; phases shortened to ${report.opts.secs} s (not a reference)` : ''}`);
  if (report.opts.note) L.push(`- Note: ${report.opts.note}`);
  if (report.opts.electronArgs && report.opts.electronArgs.length) L.push(`- Electron options: ${report.opts.electronArgs.join(' ')} (not comparable with the baseline)`);
  L.push('');
  const win = Object.entries(report.scenarios).filter(([n]) => n !== 'engine');
  if (win.length) {
    L.push('## Memory (MB, end of phase)', '', '| Scenario / phase | Total WS | Main | Renderer | GPU | Other | Renderer JS heap | Main RSS | Main heap |', '|---|---|---|---|---|---|---|---|---|');
    for (const [n, s] of win) for (const p of s.phases) { const x = p.median; L.push(`| ${n} / ${p.name} | ${f(x.wsMB.total)} | ${f(x.wsMB.main)} | ${f(x.wsMB.renderer)} | ${f(x.wsMB.gpu)} | ${f(x.wsMB.other)} | ${f(x.rHeapMB)} | ${f(x.mainRssMB)} | ${f(x.mainHeapMB)} |`); }
    L.push('', '## CPU and frames', '', 'fps = frames actually redrawn; loop/s = animation frames the page received (they follow the display).', '', '| Scenario / phase | CPU total % | Main % | Renderer % | GPU % | fps | Loop/s | Frame JS ms p50 / p95 | Script ms/s | Long tasks/min | Visibility |', '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const [n, s] of win) for (const p of s.phases) { const x = p.median; L.push(`| ${n} / ${p.name} | ${f(x.cpuPct.total)} | ${f(x.cpuPct.main)} | ${f(x.cpuPct.renderer)} | ${f(x.cpuPct.gpu)} | ${f(x.fps)} | ${f(x.rafPerSec)} | ${f(x.frameMsP50, 2)} / ${f(x.frameMsP95, 2)} | ${f(x.scriptMsPerSec)} | ${f(x.longTasksPerMin)} | ${report.runs[n].find(r => r.ok)?.phases.find(q => q.name === p.name)?.visibility || '—'} |`); }
    L.push('', '## SSE, event loop, start-up', '', 'Event loop = the main process, where the engine runs. On Windows the delay is bounded below by the ~15.6 ms timer tick, so compare it only on the same machine; the busy % is measured only engine-only (in Electron it reads 0), use the main process CPU above.', '', '| Scenario / phase | SSE KB/s | SSE msg/s | SSE avg KB | Event loop busy % | Event loop delay p99 ms | First useful paint ms | /api/state KB |', '|---|---|---|---|---|---|---|---|');
    for (const [n, s] of win) for (const p of s.phases) { const x = p.median; L.push(`| ${n} / ${p.name} | ${f(x.sseKBps, 2)} | ${f(x.sseMsgPerSec, 2)} | ${f(x.sseAvgKB, 1)} | ${f(x.eluPct)} | ${f(x.eldP99Ms)} | ${f(s.firstPaintMs, 0)} | ${f(s.stateKB)} |`); }
    const soak = win.filter(([, s]) => s.phases.some(p => p.median.growthMBh));
    if (soak.length) {
      L.push('', '## Long runs', '', '| Scenario / phase | Total WS at 10 min | Renderer heap at 10 min | Main RSS at 10 min | Growth after 5 min, MB/h: WS / heap / main RSS |', '|---|---|---|---|---|');
      for (const [n, s] of soak) for (const p of s.phases) { const x = p.median; if (!x.growthMBh) continue; L.push(`| ${n} / ${p.name} | ${f(x.at10min && x.at10min.wsMB)} | ${f(x.at10min && x.at10min.rHeapMB)} | ${f(x.at10min && x.at10min.mainRssMB)} | ${f(x.growthMBh.ws)} / ${f(x.growthMBh.rHeap)} / ${f(x.growthMBh.mainRss)} |`); }
    }
    L.push('', '## Spread between runs (min–max)', '', '| Scenario / phase | Total WS MB | Renderer heap MB | CPU total % | fps |', '|---|---|---|---|---|');
    const sp = v => v ? `${f(v[0])}–${f(v[1])}` : '—';
    for (const [n, s] of win) for (const p of s.phases) { const x = p.spread; L.push(`| ${n} / ${p.name} | ${sp(x.wsMB && x.wsMB.total)} | ${sp(x.rHeapMB)} | ${sp(x.cpuPct && x.cpuPct.total)} | ${sp(x.fps)} |`); }
  }
  const eng = report.scenarios.engine;
  if (eng) {
    const x = eng.phases[0] ? eng.phases[0].median : {};
    L.push('', '## Engine only (no window)', '', '| RSS MB | Heap MB | CPU % | SSE KB/s | SSE avg KB | Event loop busy % | Event loop delay p99 ms | /api/state KB | Ready ms |', '|---|---|---|---|---|---|---|---|---|');
    L.push(`| ${f(x.rssMB)} | ${f(x.heapMB)} | ${f(x.cpuPct, 2)} | ${f(x.sseKBps, 2)} | ${f(x.sseAvgKB)} | ${f(x.eluPct)} | ${f(x.eldP99Ms)} | ${f(eng.stateKB)} | ${f(eng.readyMs, 0)} |`);
  }
  const warnings = Object.entries(report.scenarios).flatMap(([n, s]) => (s.warnings || []).map(w => `${n}, ${w}`));
  if (warnings.length) { L.push('', '## Warnings', ''); for (const w of warnings) L.push(`- ${w}`); }
  const failed = Object.entries(report.runs).flatMap(([n, rs]) => rs.map((r, i) => [n, i + 1, r]).filter(([, , r]) => !r.ok));
  if (failed.length) { L.push('', '## Failed runs', ''); for (const [n, i, r] of failed) L.push(`- ${n}-${i}: ${String(r.error).split('\n')[0]}`); }
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- avvio
async function main() {
  const o = parseArgs(process.argv.slice(2));
  const names = o.engineOnly ? ['engine'] : o.names;
  const d = new Date(), p = n => String(n).padStart(2, '0');
  // con un'altra porta il nome dice quale: due giri partiti nello stesso secondo non si sovrascrivono; e se la cartella
  // c'è già (stesso secondo, stessa porta) si aggiunge un numero, mai si scrive sopra un giro
  const base0 = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` + (o.port !== DEFAULT_PORT ? `-p${o.port}` : '');
  let stamp = base0;
  for (let k = 2; fs.existsSync(path.join(o.out, stamp)) || fs.existsSync(path.join(o.out, `perf-${stamp}.json`)); k++) stamp = `${base0}-n${k}`;
  fs.mkdirSync(o.out, { recursive: true });
  let electronVersion = null;
  if (!o.engineOnly) { try { electronVersion = require(path.join(ROOT, 'node_modules', 'electron', 'package.json')).version; } catch { throw new Error('Electron non è installato: npm install'); } }
  const report = {
    stamp, weather: WEATHER.label, settings: Object.fromEntries(names.filter(n => n !== 'engine' && SCENARIOS[n].settings).map(n => [n, SCENARIOS[n].settings])), opts: { port: o.port, dataDir: dataDirFor(o.port, o.dataDir), runs: o.runs, seed: o.seed, secs: o.secs || null, interval: o.interval || null, note: o.note || null, electronArgs: o.electronArgs },
    machine: { cpu: os.cpus()[0] && os.cpus()[0].model.trim(), cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()} ${os.arch()}`, node: process.versions.node, electron: electronVersion },
    runs: {}, scenarios: {},
  };
  for (const n of names) {
    report.runs[n] = [];
    for (let i = 1; i <= o.runs; i++) {
      process.stdout.write(`[perf] ${n} ${i}/${o.runs}… `);
      const r = await runOnce(n, i, o, stamp);
      report.runs[n].push(r);
      console.log(r.ok ? `ok (${Math.round(r.wallMs / 1000)} s)` : 'NON RIUSCITO: ' + String(r.error).split('\n')[0]);
    }
    report.scenarios[n] = aggregate(report.runs[n]);
  }
  const base = path.join(o.out, `perf-${stamp}`);
  fs.writeFileSync(base + '.json', JSON.stringify(report, null, 1));
  const md = markdown(report);
  fs.writeFileSync(base + '.md', md);
  console.log('\n' + md);
  console.log(`[perf] scritto ${base}.json e .md`);
  const bad = Object.values(report.scenarios).some(s => !s.ok);
  process.exitCode = bad ? 1 : 0;
}

if (require.main === module) main().catch(e => { console.error('[perf] ' + (e && e.message || e)); process.exit(1); });
module.exports = { aggregate, markdown, parseArgs, main, prepareDataDir, dataDirFor, DEFAULT_PORT, WEATHER };
