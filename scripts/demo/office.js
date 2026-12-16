'use strict';
// L'ufficio della dimostrazione: il suo ambiente, i processi (chi è vivo, chi è il nostro), l'avvio, l'arresto e la
// guardia del progetto. Si ferma solo l'ufficio scritto in office.pid, e solo se quel processo è davvero lui: stesso
// programma (l'Electron di questo repository), stessa cartella, stessa demo. Ogni altro processo non si tocca.

const fs = require('fs');
const net = require('net');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const safe = require('./safe');
const { DemoError, REPO } = safe;
const secret = require('../../src/core/secret');
const { openLaunchLog, readSince } = require('../launch-log');

const WIN = process.platform === 'win32';
const REPO_DIR = path.resolve(REPO);
const STOP_MS = 5000, START_MS = 15000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- l'ambiente
// Si tolgono le variabili di chi lancia lo script che porterebbero ai dati veri (Claude Code, Platypus, git) o che
// cambierebbero Electron e le prove di Node
const DROP_ENV = /^(CLAUDE|ANTHROPIC_|PLATYPUS_|AGENT_OFFICE_|GIT_)|^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_TEST_CONTEXT|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_CACHE_HOME)$/i;
function officeEnv({ root, port }, from = process.env) {
  const home = path.join(root, 'home');
  const set = {
    PLATYPUS_PORT: String(port), PLATYPUS_DATA_DIR: path.join(root, 'platypus-data'), PLATYPUS_NO_WSL: '1',
    CLAUDE_CONFIG_DIR: path.join(root, 'claude-config'), USERPROFILE: home, HOME: home,
    // le sessioni di Cowork si leggono da %APPDATA%, non da CLAUDE_CONFIG_DIR
    APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    GIT_CEILING_DIRECTORIES: root, // git non cerca un repository sopra la demo
  };
  const env = {};
  // su Windows i nomi non distinguono le maiuscole: «Home» e «HOME» sono la stessa variabile
  for (const [k, v] of Object.entries(from)) if (!DROP_ENV.test(k) && !(k.toUpperCase() in set)) env[k] = v;
  return Object.assign(env, set);
}

// ---------------------------------------------------------------- i processi
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// la data di WMI, 20261216145559.123456+060 (i minuti di scarto dall'ora di Greenwich), in ms
function wmiDate(t) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\.(\d{3})\d*([+-]\d{3})$/.exec(t || '');
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]) - Number(m[8]) * 60000 : 0;
}
// programma e riga di comando di ogni pid → Map pid → { exe, cmd, started }. Chi manca non c'è, o non si può leggere
function describe(pids, env) {
  const out = new Map(), list = [...new Set(pids)].filter(p => Number.isInteger(p) && p > 0);
  if (!list.length) return out;
  if (WIN) {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // [wmisearcher] invece di Get-CimInstance: non carica moduli, e ci mette la metà
    const q = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; foreach ($p in ([wmisearcher]'SELECT ProcessId, ExecutablePath, CommandLine, CreationDate FROM Win32_Process WHERE ${list.map(p => 'ProcessId=' + p).join(' OR ')}').Get()) { [Console]::Out.WriteLine([string]::Join([string][char]9, @($p.ProcessId, $p.CreationDate, $p.ExecutablePath, ($p.CommandLine -replace '\\s', ' ')))) }`;
    const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', q], { encoding: 'utf8', windowsHide: true, timeout: 15000, env });
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      const [pid, date, exe, ...cmd] = line.split('\t');
      if (exe !== undefined) out.set(Number(pid), { exe, cmd: cmd.join(' '), started: wmiDate(date) });
    }
    return out;
  }
  for (const pid of list) {
    const r = spawnSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000, env });
    const cmd = String(r.stdout || '').trim();
    if (!cmd) continue;
    let exe = '';
    try { exe = fs.readlinkSync(`/proc/${pid}/exe`); } catch { exe = String(spawnSync('ps', ['-ww', '-o', 'comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000, env }).stdout || '').trim(); }
    out.set(pid, { exe, cmd, started: 0 });
  }
  return out;
}

// Che cosa si avvia: l'Electron di questo repository. Le prove, che non hanno Electron, passano un altro programma.
function electronLauncher() {
  // il percorso si legge da path.txt: require('electron') scaricherebbe il programma, se manca
  const dir = path.join(REPO, 'node_modules', 'electron');
  let exe = null;
  try { exe = path.join(dir, 'dist', fs.readFileSync(path.join(dir, 'path.txt'), 'utf8').trim()); } catch {}
  if (!exe || !fs.existsSync(exe)) throw new DemoError('Mancano le dipendenze: lancia «npm start» una volta in ' + REPO_DIR + ', chiudi la finestra e riprova.');
  return { exe, args: [REPO_DIR] };
}
// l'argomento che dice di quale demo è un ufficio (l'app e Chromium lo ignorano). Finisce con un carattere che una
// radice non può avere: così «demo1» non si confonde con «demo1b»
const tagOf = demo => '--platypus-demo-root=' + demo.root + ';';

// il processo è l'ufficio di questa demo?
function isOurs(demo, rec, info, launcher) {
  if (!rec || !info) return false;
  const cmd = safe.fold(info.cmd);
  if (!safe.same(info.exe || '.', launcher.exe) && !safe.same(info.exe || '.', realExe(launcher.exe))) return false;
  if (!cmd.includes(safe.fold(REPO_DIR)) || !cmd.includes(safe.fold(tagOf(demo)))) return false;
  // lo stesso numero dato a un altro processo, nato in un altro momento
  return !(info.started && rec.started && Math.abs(info.started - rec.started) > 60000);
}
const realExe = exe => { try { return fs.realpathSync.native(exe); } catch { return exe; } };

const pidFile = demo => path.join(demo.root, 'office.pid');
function readPid(demo) {
  try { const j = JSON.parse(fs.readFileSync(pidFile(demo), 'utf8')); return Number.isInteger(j.pid) && j.pid > 0 ? j : null; } catch { return null; }
}

// i Claude Code della demo ancora aperti: i pid vivi del registro delle sessioni. Nel dubbio sono aperti
function openClaudes(demo) {
  const dir = path.join(demo.root, 'claude-config', 'sessions'), pids = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  for (const f of names) {
    if (!/^\d+\.json$/.test(f)) continue;
    let pid = parseInt(f, 10);
    try { pid = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).pid || pid; } catch {}
    if (Number.isInteger(pid) && pid > 0 && alive(pid)) pids.push(pid);
  }
  if (!pids.length) return [];
  const info = describe(pids, officeEnv(demo));
  return pids.filter(p => !info.has(p) || /claude/i.test(info.get(p).exe + ' ' + info.get(p).cmd));
}

// ---------------------------------------------------------------- la porta
const portFree = port => new Promise(resolve => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});
async function waitFor(test, ms, every = 100) {
  for (const end = Date.now() + ms; ;) { if (await test()) return true; if (Date.now() >= end) return false; await sleep(every); }
}

// ---------------------------------------------------------------- fermare
// → 'ferma' (non c'era), 'chiusa'. Se la porta resta occupata da un altro: errore, e quell'altro resta com'è
async function stopOffice(demo, launcher = null) {
  const rec = readPid(demo);
  let was = 'ferma';
  if (rec && alive(rec.pid)) {
    launcher = launcher || electronLauncher();
    const env = officeEnv(demo), ours = () => isOurs(demo, rec, describe([rec.pid], env).get(rec.pid), launcher);
    if (ours()) {
      const gone = () => !alive(rec.pid);
      // prima con le buone (la finestra si chiude e salva), poi con le cattive, ricontrollando chi è
      const tk = WIN && path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      if (WIN) spawnSync(tk, ['/PID', String(rec.pid)], { stdio: 'ignore', windowsHide: true, timeout: 10000, env });
      else try { process.kill(rec.pid, 'SIGTERM'); } catch {}
      if (!(await waitFor(gone, launcher.grace || 3000)) && ours()) {
        if (WIN) spawnSync(tk, ['/PID', String(rec.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000, env });
        else try { process.kill(rec.pid, 'SIGKILL'); } catch {}
      }
      if (!(await waitFor(gone, STOP_MS))) throw new DemoError(`L'ufficio della demo (processo ${rec.pid}) non si chiude. Chiudi la finestra a mano e riprova.`);
      was = 'chiusa';
    }
  }
  // dopo una chiusura la porta può tardare un momento; se non si è chiuso niente, è di un altro
  if (!(await waitFor(() => portFree(demo.port), was === 'chiusa' ? STOP_MS : 500))) {
    throw new DemoError(`La porta ${demo.port} è occupata da un programma che non è l'ufficio di questa demo: non lo chiudo. Chiudilo tu e riprova.`);
  }
  return was;
}

// ---------------------------------------------------------------- parlare con l'ufficio
function call(demo, session, method, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: demo.port, path: p, method, headers: { 'Content-Type': 'application/json', 'X-Platypus-Session': session } }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, json: j }); });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
// una sessione: funziona solo con l'ufficio che ha i dati di questa demo
const openSession = demo => secret.openSession(demo.port, path.join(demo.root, 'platypus-data'));
const projectOf = demo => path.join(demo.root, 'negozio');
async function guardOf(demo, session) {
  const r = await call(demo, session, 'GET', '/api/bottega?cwd=' + encodeURIComponent(projectOf(demo)));
  return (r.json && r.json.guard) || '';
}
async function guardOn(demo, session) {
  await call(demo, session, 'POST', '/api/bottega', { cwd: projectOf(demo), action: 'guard', mode: 'on' });
  if ((await guardOf(demo, session)) !== 'on') throw new DemoError('La guardia del progetto non si accende: senza, l\'interruzione non parte.');
}

// ---------------------------------------------------------------- avviare
// Chi avvia prende office.pid per sé; se c'è già un ufficio di questa demo, aperto o che si sta aprendo (due clic su
// start-office.cmd), non se ne avvia un altro: il secondo si chiuderebbe subito, lasciando in office.pid un numero morto
function claim(demo, launcher) {
  const p = pidFile(demo);
  for (let i = 0; i < 3; i++) {
    try { fs.writeFileSync(p, '{}\n', { flag: 'wx' }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const rec = readPid(demo);
    let age = Infinity;
    try { age = Date.now() - fs.lstatSync(p).mtimeMs; } catch {}
    if (rec ? alive(rec.pid) && isOurs(demo, rec, describe([rec.pid], officeEnv(demo)).get(rec.pid), launcher) : age < START_MS) return false;
    safe.remove(demo.root, 'office.pid');
  }
  return false;
}
// staccato da questo terminale; aspetta che risponda e accende la guardia. → la sessione
async function startOffice(demo, launcher = null, extraEnv = {}) {
  launcher = launcher || electronLauncher();
  for (const d of ['platypus-data', 'claude-config', 'home/AppData/Roaming', 'home/AppData/Local']) safe.makeDir(demo.root, d);
  const mine = claim(demo, launcher);
  const log = openLaunchLog(path.join(demo.root, 'platypus-data'));
  const started = Date.now();
  const child = !mine ? null : spawn(launcher.exe, [...launcher.args, tagOf(demo)], {
    cwd: REPO_DIR, detached: true, stdio: ['ignore', log.fd, log.fd], windowsHide: !!launcher.hide, env: { ...officeEnv(demo), ...extraEnv },
  });
  let ended = '';
  if (child) {
    child.on('error', e => { ended = e.message; });
    child.on('exit', code => { ended = 'uscita ' + code; });
  }
  if (child && child.pid) safe.write(demo.root, 'office.pid', JSON.stringify({ pid: child.pid, started, exe: launcher.exe }) + '\n');
  fs.closeSync(log.fd);
  let session = '';
  await waitFor(async () => { if (ended) return true; try { session = await openSession(demo); return true; } catch { return false; } }, START_MS, 120);
  if (child) child.unref();
  if (!session) {
    if (child && (ended || !child.pid)) safe.remove(demo.root, 'office.pid'); // non si è aperto: il prossimo riparte da zero
    const tail = readSince(log.file, log.start).trim().split('\n').slice(-6).join('\n');
    throw new DemoError(`L'ufficio non risponde sulla porta ${demo.port}` + (ended ? ` (${ended})` : ` dopo ${START_MS / 1000} secondi`) + '.' + (tail ? '\n' + tail : ''));
  }
  await guardOn(demo, session);
  return session;
}

module.exports = { officeEnv, describe, alive, electronLauncher, isOurs, tagOf, readPid, openClaudes, portFree, stopOffice, startOffice, openSession, guardOf, guardOn, call, projectOf, REPO_DIR };
