'use strict';
// I processi del runner degli esperimenti (2.21, K9): quale `claude` e quale `git` (percorsi assoluti, mai una shell),
// l'ambiente del figlio (una lista di quello che passa, CMP-RUN-5), la chiusura dell'albero dei processi (CMP-RUN-7) e la
// lettura dello stream di `claude -p --output-format stream-json` (CMP-RUN-6, CMP-RUN-12).
//
// I CAMPI DELLO STREAM che si usano, scritti come li documenta Claude Code e NON VERIFICATI sul `claude` vero (nessuno
// lo fa girare finché Max non lo permette):
//   {"type":"system","subtype":"init","session_id","claude_code_version","model"}
//   {"type":"assistant","message":{"id","model","usage":{input_tokens,output_tokens,cache_creation_input_tokens,
//     cache_read_input_tokens}},"parent_tool_use_id"}
//   {"type":"result","subtype","total_cost_usd","num_turns","session_id"}
// Di un evento si tengono solo i valori che passano un controllo (id, numeri); il testo non si legge e non si stampa.

const fs = require('fs');
const path = require('path');
const { execFileSync, execFile } = require('child_process');
const { localPath } = require(path.join(__dirname, '..', '..', 'src', 'core', 'localpath'));
const prices = require(path.join(__dirname, '..', '..', 'src', 'core', 'parcel', 'prices'));
const { refuse } = require('./file');

const SID_RE = /^[A-Za-z0-9-]{8,80}$/;
const VERSION_RE = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}[0-9A-Za-z.+-]{0,30}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,79}$/;
const MAX_LINE = 4 * 1024 * 1024;
const GIT_MIN = [2, 45, 1];

// ---------------------------------------------------------------- claude e git
// `--claude <percorso>`: un .exe, o un .js (cli.js del pacchetto npm) lanciato con questo Node; mai .cmd, .bat, .ps1
// (passerebbero da cmd.exe o da PowerShell), mai un nome da cercare nel PATH (CMP-RUN-10)
function resolveClaude(p, platform = process.platform) {
  if (typeof p !== 'string' || !p) refuse('claude', 'Serve --claude con il percorso assoluto di claude (claude.exe, o il cli.js del pacchetto npm).');
  if (!localPath(p, platform)) refuse('claude', '--claude: serve un percorso assoluto su questo computer.');
  const bad = ['.cmd', '.bat', '.ps1', '.vbs', '.com', '.sh', '.lnk'];
  if (bad.includes(path.extname(p).toLowerCase())) refuse('claude', '--claude: niente .cmd, .bat o .ps1 (passerebbero da una shell); dai claude.exe o il cli.js.');
  let real;
  try { real = fs.realpathSync(p); } catch { refuse('claude', '--claude: il file non c\'è.'); }
  if (!localPath(real, platform) || !fs.statSync(real).isFile()) refuse('claude', '--claude: non è un file su questo computer.');
  const ext = path.extname(real).toLowerCase();
  if (bad.includes(ext)) refuse('claude', '--claude: dopo i collegamenti è uno script di shell.');
  if (['.js', '.mjs', '.cjs'].includes(ext)) return { cmd: process.execPath, pre: [real], shown: process.execPath + ' ' + real };
  if (platform === 'win32') {
    if (ext !== '.exe') refuse('claude', '--claude: su Windows serve claude.exe o il cli.js.');
    return { cmd: real, pre: [], shown: real };
  }
  try { fs.accessSync(real, fs.constants.X_OK); } catch { refuse('claude', '--claude: il file non è eseguibile.'); }
  return { cmd: real, pre: [], shown: real };
}

const envGet = (env, name, platform = process.platform) => {
  if (platform !== 'win32') return env[name];
  const k = Object.keys(env).find(x => x.toUpperCase() === name.toUpperCase());
  return k ? env[k] : undefined;
};
// git da una voce assoluta del PATH, una volta, mostrato nella conferma (CMP-RUN-2)
function findGit(env, platform = process.platform) {
  const pathVar = String(envGet(env, 'PATH', platform) || '');
  const name = platform === 'win32' ? 'git.exe' : 'git';
  for (let dir of pathVar.split(platform === 'win32' ? ';' : ':')) {
    dir = dir.trim().replace(/^"|"$/g, '');
    if (!dir || !localPath(dir, platform)) continue;
    const f = path.join(dir, name);
    try { if (fs.statSync(f).isFile()) return f; } catch {}
  }
  refuse('git', 'git non trovato in una cartella assoluta del PATH.');
}
function gitVersion(git, env) {
  let out = '';
  try { out = execFileSync(git, ['--version'], { env, encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { refuse('git', 'git --version non risponde.'); }
  const m = /git version (\d+)\.(\d+)\.(\d+)/.exec(out);
  if (!m) refuse('git', 'git: versione non riconosciuta.');
  const v = m.slice(1, 4).map(Number);
  for (let i = 0; i < 3; i++) { if (v[i] > GIT_MIN[i]) break; if (v[i] < GIT_MIN[i]) refuse('git', `git ${v.join('.')} è troppo vecchio: serve almeno ${GIT_MIN.join('.')}.`); }
  return v.join('.');
}
// `claude --version` e `claude --help`, letti dal runner quando Max lo lancia (mai da chi lo prova: le prove danno un
// claude finto). Dall'aiuto: se esiste --max-budget-usd (CMP-RUN-6). Girano dalla cartella base, vuota (CMP-RUN-18)
function readClaude(claude, env, cwd) {
  const run = a => { try { return execFileSync(claude.cmd, [...claude.pre, a], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], shell: false }); } catch { return null; } };
  const vOut = run('--version');
  if (vOut === null) refuse('claude', 'claude --version non risponde.');
  const m = /^\s*([0-9][^\s]*)/.exec(vOut);
  const version = m && VERSION_RE.test(m[1]) ? m[1] : null;
  if (!version) refuse('claude', 'claude --version: versione non riconosciuta.');
  const help = run('--help') || '';
  return { version, budgetFlag: /--max-budget-usd\b/.test(help) };
}

// ---------------------------------------------------------------- l'ambiente del figlio (CMP-RUN-5)
// una lista di quello che passa; tutto il resto (PLATYPUS_*, CLAUDE_CODE_* che cambiano le impostazioni, NODE_OPTIONS,
// token di GitHub o del cloud, l'identità git) resta fuori
const ENV_ALLOW = ['SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'HOME',
  'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'USERNAME', 'USER', 'LANG', 'TERM', 'SHELL',
  'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH',
  'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', // il login che c'è
  'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', // mostrati nella conferma
  'SYSTEMDRIVE', 'LOGONSERVER', 'USERDOMAIN', // su Windows libuv li aggiunge comunque a ogni figlio, presi dal padre
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS']; // solo se ci sono; mostrati
const ENV_SHOWN = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'CLAUDE_CODE_GIT_BASH_PATH', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS'];
// un indirizzo nella conferma senza la password: http://utente:segreto@host → http://***@host
const maskUrl = v => String(v).replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/@\s]*@/, '$1***@').replace(/^([^/:@\s]+(?::[^/@\s]*)?)@(?=[^@]*$)/, '***@');
// le variabili mostrate, con le minuscole del proxy che su POSIX sono altre variabili
function shownEnv(env, platform = process.platform) {
  const out = [];
  for (const key of ENV_SHOWN) {
    const names = platform === 'win32' || !/PROXY$/.test(key) ? [key] : [key, key.toLowerCase()];
    for (const name of names) {
      const v = envGet(env, name, platform);
      if (typeof v === 'string' && v) out.push([name, maskUrl(v).replace(/[\u0000-\u001f]/g, '?').slice(0, 200)]);
    }
  }
  return out;
}
function childEnv(parent, extra = {}, platform = process.platform) {
  const out = {};
  const allow = new Map(ENV_ALLOW.map(k => [platform === 'win32' ? k.toUpperCase() : k, k]));
  for (const [k, v] of Object.entries(parent || {})) {
    if (typeof v !== 'string') continue;
    const key = platform === 'win32' ? k.toUpperCase() : k;
    if (allow.has(key) || /^LC_[A-Z_]{1,20}$/.test(k)) out[k] = v;
  }
  return { ...out, ...extra };
}
const ADDED = gitconfig => ({ DISABLE_AUTOUPDATER: '1', GIT_TERMINAL_PROMPT: '0', NoDefaultCurrentDirectoryInExePath: '1', GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' });

// ---------------------------------------------------------------- chiudere l'albero dei processi (CMP-RUN-7)
// Windows: taskkill.exe /T /F per percorso assoluto (System32); POSIX: il gruppo del figlio (spawn con detached),
// SIGTERM e dopo `grace` SIGKILL. Restituisce una Promise che si risolve quando il figlio è uscito (o dopo il tempo)
function taskkillPath(env) {
  const root = envGet(env, 'SystemRoot', 'win32') || envGet(env, 'windir', 'win32');
  const p = root && localPath(root, 'win32') ? path.join(root, 'System32', 'taskkill.exe') : null;
  return p && fs.existsSync(p) ? p : null;
}
function killTree(child, { platform = process.platform, env = process.env, grace = 5000 } = {}) {
  if (!child || !child.pid) return Promise.resolve();
  const exited = new Promise(r => { if (child.exitCode !== null || child.signalCode !== null) r(); else child.once('exit', () => r()); });
  if (platform === 'win32') {
    const tk = taskkillPath(env);
    if (tk) { try { execFileSync(tk, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 15000 }); } catch {} }
    else { try { child.kill(); } catch {} }
    return Promise.race([exited, new Promise(r => setTimeout(r, grace).unref())]);
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch {} }
  return Promise.race([exited, new Promise(r => setTimeout(r, grace).unref())]).then(() => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    return Promise.race([exited, new Promise(r => setTimeout(r, 1000).unref())]);
  });
}

// ---------------------------------------------------------------- i processi rimasti dopo una corsa (CMP-RUN-13)
// Un nipote che si stacca (o un figlio lasciato da una corsa finita bene) sopravvive al padre, e taskkill /T dal PID di
// un processo già uscito non lo raggiunge. Su Windows si raccolgono i discendenti del PID di claude nati dopo l'inizio
// della corsa (Win32_Process, ParentProcessId; Windows non ricollega i figli orfani), ogni 5 secondi mentre gira e una
// volta dopo l'uscita; poi taskkill /T /F su ognuno. Su POSIX il gruppo del figlio, sempre, anche dopo un'uscita normale.
// Nel comando di PowerShell vanno solo numeri.
const fileTime = ms => String(Math.floor(ms) * 10000 + 116444736000000000);
function psScript(roots, sinceMs, check) {
  const ints = a => a.filter(n => Number.isInteger(n) && n > 0).map(String).join(',');
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$roots = @(${ints(roots)}); $since = [long]${fileTime(sinceMs)}; $check = @(${ints(check.map(c => c.pid))})`,
    '$all = @(Get-CimInstance -ClassName Win32_Process | Select-Object ProcessId, ParentProcessId, CreationDate)',
    '$kids = @{}',
    'foreach ($p in $all) { $k = [int]$p.ParentProcessId; if (-not $kids.ContainsKey($k)) { $kids[$k] = New-Object System.Collections.ArrayList }; [void]$kids[$k].Add($p) }',
    '$seen = @{}; $q = New-Object System.Collections.Queue; foreach ($r in $roots) { $q.Enqueue([int]$r) }',
    'while ($q.Count -gt 0) { $x = $q.Dequeue(); if ($kids.ContainsKey($x)) { foreach ($c in $kids[$x]) { $id = [int]$c.ProcessId; if ($c.CreationDate -and -not $seen.ContainsKey($id)) { $ft = $c.CreationDate.ToUniversalTime().ToFileTimeUtc(); if ($ft -ge $since) { $seen[$id] = 1; $q.Enqueue($id); [Console]::Out.WriteLine("d $id $ft") } } } } }',
    'foreach ($p in $all) { $id = [int]$p.ProcessId; if ($check -contains $id -and $p.CreationDate) { [Console]::Out.WriteLine("a $id " + $p.CreationDate.ToUniversalTime().ToFileTimeUtc()) } }',
  ].join('\n');
}
function powershellPath(env) {
  const root = envGet(env, 'SystemRoot', 'win32') || envGet(env, 'windir', 'win32');
  const p = root && localPath(root, 'win32') ? path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : null;
  return p && fs.existsSync(p) ? p : null;
}
// Solo i moduli di Windows: nessun modulo messo altrove prende il posto di CimCmdlets
function psEnv(env, ps) { return { ...env, PSModulePath: path.join(path.dirname(ps), 'Modules') }; }
// l'ambiente delle raccolte: quello di claude più PSModuleAnalysisCachePath, se c'è. Dove è impostata (l'immagine Windows
// della CI la fa puntare alla sua cache dei moduli) senza di lei ogni avvio di PowerShell ricostruisce l'analisi dei moduli:
// una raccolta costava 22 s invece di mezzo secondo, e una raccolta lenta non vede vivo un intermedio che esce presto
// (CMP-RUNNER-8). È un percorso, non un segreto, ma a claude non serve: va solo alla PowerShell della raccolta
function scanEnv(parent, child) {
  const cache = envGet(parent, 'PSModuleAnalysisCachePath', 'win32');
  return cache ? { ...child, PSModuleAnalysisCachePath: cache } : { ...child };
}
// → { found: [{pid, ft}] discendenti nati dopo sinceMs, alive: [{pid, ft}] di quelli in check ancora vivi (stesso ft) }
function winScan(env, roots, sinceMs, check = []) {
  const ps = powershellPath(env);
  if (!ps) return Promise.resolve(null);
  const enc = Buffer.from(psScript(roots, sinceMs, check), 'utf16le').toString('base64');
  return new Promise(resolve => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], { env: psEnv(env, ps), windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, out) => {
      if (err && !out) return resolve(null);
      const found = [], alive = [];
      for (const line of String(out || '').split(/\r?\n/)) {
        const m = /^([da]) (\d{1,10}) (\d{1,20})$/.exec(line.trim());
        if (!m) continue;
        const rec = { pid: Number(m[2]), ft: m[3] };
        if (m[1] === 'd') found.push(rec);
        else if (check.some(c => c.pid === rec.pid && c.ft === rec.ft)) alive.push(rec);
      }
      resolve({ found, alive });
    });
  });
}
// le operazioni sull'albero, sostituibili nelle prove (io.tree)
function treeOps({ platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32') {
    return {
      scan: (roots, sinceMs, check) => winScan(env, roots, sinceMs, check),
      kill: pid => { const tk = taskkillPath(env); if (tk) { try { execFileSync(tk, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 15000 }); } catch {} } },
    };
  }
  return { scan: null, kill: null };
}
// dopo l'uscita di claude: tutto quello che resta dell'albero si chiude; → i PID sopravvissuti (vuoto se non resta niente)
async function sweepTree(child, { platform = process.platform, tree, known = [], sinceMs }) {
  if (!child || !child.pid) return [];
  if (platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { return []; } // nessun gruppo: niente da chiudere
    await new Promise(r => setTimeout(r, 300));
    try { process.kill(-child.pid, 0); return [child.pid]; } catch { return []; }
  }
  if (!tree || !tree.scan) return [];
  const first = await tree.scan([child.pid, ...known.map(k => k.pid)], sinceMs, []);
  if (!first) return ['?']; // non si sa che cosa resta: si dice e ci si ferma
  const all = new Map();
  for (const k of [...known, ...first.found]) all.set(k.pid + ':' + k.ft, k);
  const list = [...all.values()];
  if (!list.length) return [];
  for (const k of list) tree.kill(k.pid);
  await new Promise(r => setTimeout(r, 300));
  const after = await tree.scan([], sinceMs, list);
  if (!after) return list.map(k => k.pid);
  return after.alive.map(k => k.pid);
}

// ---------------------------------------------------------------- lo stream
class StreamWatch {
  constructor() {
    this.buf = '';
    this.skipping = false;
    this.session = null; this.version = null; this.model = null;
    this.result = null;     // { cost, turns, subtype }
    this.turns = 0;          // le risposte dell'agente principale (parent_tool_use_id nullo), per id del messaggio
    this.usage = new Map();  // id del messaggio → costo stimato (l'ultima usage vista per quel messaggio)
    this.ids = new Set();
  }
  get estimate() { let s = 0; for (const v of this.usage.values()) s += v; return s; }
  feed(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      if (this.skipping) { this.skipping = false; continue; }
      this.line(line);
    }
    if (this.buf.length > MAX_LINE) { this.buf = ''; this.skipping = true; } // una riga enorme: si salta tutta
  }
  line(line) {
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'system' && ev.subtype === 'init') {
      if (!this.session && typeof ev.session_id === 'string' && SID_RE.test(ev.session_id)) this.session = ev.session_id;
      if (typeof ev.claude_code_version === 'string' && VERSION_RE.test(ev.claude_code_version)) this.version = ev.claude_code_version;
      if (typeof ev.model === 'string' && MODEL_RE.test(ev.model)) this.model = ev.model;
    } else if (ev.type === 'assistant' && ev.message && typeof ev.message === 'object') {
      const m = ev.message;
      const id = typeof m.id === 'string' && m.id.length <= 200 ? m.id : null;
      if (id && !ev.parent_tool_use_id && !this.ids.has(id)) { this.ids.add(id); this.turns++; }
      const u = m.usage && typeof m.usage === 'object' ? m.usage : null;
      if (u) {
        const n = v => (Number.isFinite(v) && v >= 0 ? v : 0);
        const model = typeof m.model === 'string' && MODEL_RE.test(m.model) ? m.model : this.model;
        const cost = prices.costOf(model, { in: n(u.input_tokens), cw: n(u.cache_creation_input_tokens), cr: n(u.cache_read_input_tokens), out: n(u.output_tokens) });
        this.usage.set(id || 'anon:' + this.usage.size, Number.isFinite(cost) ? cost : 0);
      }
    } else if (ev.type === 'result') {
      const cost = Number.isFinite(ev.total_cost_usd) && ev.total_cost_usd >= 0 ? ev.total_cost_usd : null;
      const turns = Number.isInteger(ev.num_turns) && ev.num_turns >= 0 ? ev.num_turns : null;
      const subtype = typeof ev.subtype === 'string' && /^[a-z_]{1,40}$/.test(ev.subtype) ? ev.subtype : null;
      this.result = { cost, turns, subtype };
      if (!this.session && typeof ev.session_id === 'string' && SID_RE.test(ev.session_id)) this.session = ev.session_id;
    }
  }
}

module.exports = { resolveClaude, findGit, gitVersion, readClaude, childEnv, ADDED, ENV_ALLOW, ENV_SHOWN, shownEnv, maskUrl, envGet, killTree, taskkillPath, StreamWatch,
  treeOps, sweepTree, winScan, psScript, psEnv, scanEnv, fileTime, SID_RE, VERSION_RE, GIT_MIN };
