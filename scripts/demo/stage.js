'use strict';
// Le azioni della dimostrazione, usate da demo-setup.js e demo-reset.js: preparare, tornare all'inizio, controllare,
// installare gli hook nella configurazione finta, togliere tutto. I percorsi e le cancellazioni stanno in safe.js,
// l'ufficio in office.js, il progetto in content.js.
// Mai letti né scritti: ~/.claude, ~/.claude.json, ~/.platypus. Mai lanciato claude. Mai mostrato un segreto.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const content = require('./content');
const safe = require('./safe');
const office = require('./office');
const { DemoError } = safe;
const { nodeOk } = require('../../src/requirements');
const { loadSqlite } = require('../../src/core/store/sqlite-load');

const DEFAULT_PORT = 47810, REAL_PORT = 47800;
const defaultRoot = () => path.join(path.parse(office.REPO_DIR).root, 'platypus-demo');
const WIN = process.platform === 'win32';

// ---------------------------------------------------------------- gli argomenti
// Un'opzione sbagliata è un errore: «--rot X» non deve diventare la cartella predefinita
function parseArgs(argv, flags) {
  const out = { root: '', port: 0, flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const m = /^(--[a-z]+)(?:=([\s\S]*))?$/.exec(argv[i]), name = m && m[1];
    if (name === '--root' || name === '--port') {
      const v = m[2] !== undefined ? m[2] : argv[++i];
      if (!v || v.startsWith('--')) throw new DemoError(`Dopo ${name} serve un valore.`);
      if (name === '--root') out.root = v; else out.port = checkPort(v);
    } else if (name && m[2] === undefined && flags.includes(name)) out.flags.add(name);
    else throw new DemoError(`Opzione sconosciuta: ${argv[i]}. Valgono: ${[...flags, '--root <cartella>', '--port <numero>'].join(', ')}.`);
  }
  if (out.flags.size > 1) throw new DemoError('Una cosa alla volta: ' + [...out.flags].join(', ') + '.');
  return { root: out.root || defaultRoot(), port: out.port, flag: [...out.flags][0] || '' };
}
function checkPort(v) {
  const n = Number(v);
  if (n === REAL_PORT) throw new DemoError(`La porta ${REAL_PORT} è quella del Platypus di tutti i giorni: la demo non la usa.`);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new DemoError('Porta non valida: ' + v);
  return n;
}
// la demo che c'è già. La porta è quella del segno: ci sono gli hook scritti per quella
function openDemo({ root, port }) {
  const d = safe.openRoot(root), mine = checkPort(d.port);
  if (port && port !== mine) throw new DemoError(`Questa demo è preparata per la porta ${mine}, non ${port}: per cambiarla rilancia demo-setup con --port ${port}, poi --hooks.`);
  return { root: d.root, port: mine };
}
function noClaude(demo) {
  const open = office.openClaudes(demo);
  if (open.length) throw new DemoError(`Claude Code della demo è ancora aperto (processo ${open.join(', ')}): chiudi Claude Code con /exit e riprova.`);
}

// ---------------------------------------------------------------- il progetto e il comando sqlite3
const ownMark = (demo, part) => JSON.stringify({ kind: safe.KIND, part, root: demo.root }) + '\n';
function git(demo, args) {
  const env = office.officeEnv(demo);
  // date fisse: lo stesso progetto ha sempre lo stesso commit
  for (const k of ['GIT_AUTHOR_DATE', 'GIT_COMMITTER_DATE']) env[k] = '2026-12-01T09:00:00+01:00';
  return spawnSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: office.projectOf(demo), encoding: 'utf8', env, windowsHide: true, timeout: 20000 });
}
function buildProject(demo) {
  safe.remove(demo.root, 'negozio'); // svuota, non toglie: un terminale fermo lì dentro non la lascerebbe cancellare
  const put = (f, s) => safe.write(demo.root, 'negozio/' + f, s);
  put(safe.MARK, ownMark(demo, 'negozio')); // il segno per primo: se ci si ferma a metà, si può riprovare
  for (const [f, s] of Object.entries(content.files)) put(f, f === '.gitignore' ? s + safe.MARK + '\n' : s);
  for (const [f, s] of Object.entries(content.exports_)) put(f, s);
  content.database(safe.at(demo.root, 'negozio/data/negozio.db'));
  for (const a of [['init', '-q', '-b', 'main', '--template='], ['add', '.'], ['commit', '-q', '-m', 'Negozio di prova']]) {
    const r = git(demo, a);
    if (r.error) throw new DemoError('git non parte (' + (r.error.code || r.error.message) + '): serve per il progetto della demo.');
    if (r.status) throw new DemoError('git ' + a[0] + ' non riesce: ' + String(r.stderr).trim());
  }
}
function buildBin(demo) {
  safe.remove(demo.root, 'bin');
  const put = (f, s, o) => safe.write(demo.root, 'bin/' + f, s, o);
  put(safe.MARK, ownMark(demo, 'bin'));
  put('sqlite3.js', content.SHIM);
  put('sqlite3', content.SHIM_SH, { mode: 0o755 });
  put('sqlite3.cmd', content.SHIM_CMD);
}

// ---------------------------------------------------------------- i file della radice
const crlf = lines => lines.join('\r\n') + '\r\n';
// in un .cmd l'ambiente si pulisce dalle variabili ereditate (per esempio da un terminale aperto dentro Claude Code)
const CLEAN = ['for %%P in (CLAUDE ANTHROPIC_ PLATYPUS_ AGENT_OFFICE_ GIT_ ELECTRON_RUN_AS_NODE NODE_OPTIONS) do for /f "delims==" %%V in (\'set %%P 2^>nul\') do set "%%V="'];
function startFiles(demo) {
  const { root, port } = demo;
  return {
    'prompts.txt': crlf([...content.PROMPTS.flatMap((p, i) => [`${i + 1}.`, p, '']), '4. (nella scheda PowerShell, dopo il no)', content.TABLES_LINE, '', '5. (nella scheda PowerShell)', content.TERMINAL_LINE]),
    // l'ambiente dell'ufficio sta in un posto solo (office.js), e così office.pid lo scrive chi lo avvia
    'start-office.cmd': crlf(['@echo off', 'chcp 65001 >nul', `node "${path.join(office.REPO_DIR, 'scripts', 'demo-setup.js')}" --start --root "${root}" --port ${port}`, 'if errorlevel 1 pause']),
    'start-claude.cmd': crlf(['@echo off', 'chcp 65001 >nul', ...CLEAN,
      `set "PATH=${path.join(root, 'bin')};%PATH%"`, `set "CLAUDE_CONFIG_DIR=${path.join(root, 'claude-config')}"`,
      'set "IS_DEMO=1"', 'set "ENABLE_CLAUDEAI_MCP_SERVERS=false"', 'set "DISABLE_AUTOUPDATER=1"', 'set "CLAUDE_CODE_DISABLE_AUTO_MEMORY=1"',
      'set "CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false"', 'set "CLAUDE_CODE_USE_POWERSHELL_TOOL=0"',
      `cd /d "${path.join(root, 'negozio')}" && claude`]),
  };
}
const DATA = {
  'electron/config.json': { pin: false, askedHooks: true, notify: false, showCowork: false, bounds: { x: 740, y: 0, width: 1180, height: 1000 } },
  // fbFear spenta: la riga rossa sul fumetto rosso non si legge, e la guardia non cambia. approveWaitSec: chi presenta parla
  'settings.json': { lang: 'it', weatherCity: '', energySaving: 'off', nightAuto: false, fbFear: 'off', approveWaitSec: 300 },
};

// ---------------------------------------------------------------- preparare
function setup({ root, port, say = () => {} }) {
  const at = safe.checkPlace(root);
  let before = 0;
  try { before = safe.openRoot(at).port; } catch {} // non c'è ancora, o non è una demo: decide makeRoot
  const want = port || before || DEFAULT_PORT;
  checkPort(want);
  if (before) {
    noClaude({ root: at, port: before });
    const rec = office.readPid({ root: at });
    if (before !== want && rec && office.alive(rec.pid)) throw new DemoError(`Per cambiare porta chiudi prima l'ufficio della demo (porta ${before}).`);
  }
  const made = safe.makeRoot(at, want), demo = { root: made.root, port: want };
  for (const d of ['claude-config', 'platypus-data', 'home/AppData/Roaming', 'home/AppData/Local']) safe.makeDir(demo.root, d);
  buildProject(demo); say('progetto «negozio»: scritto');
  buildBin(demo); say('comando sqlite3: scritto');
  for (const [f, s] of Object.entries(startFiles(demo))) safe.write(demo.root, f, s);
  for (const [f, j] of Object.entries(DATA)) if (!safe.plainFile(safe.at(demo.root, 'platypus-data/' + f))) safe.write(demo.root, 'platypus-data/' + f, JSON.stringify(j, null, 2) + '\n');
  say('file di avvio, prompt e opzioni dell\'ufficio: scritti');
  return demo;
}

// ---------------------------------------------------------------- tornare all'inizio
// le sessioni da non cancellare: <radice>/keep.json, un elenco di id. Se non si legge ci si ferma: dentro c'è qualcosa da tenere
const ID = new RegExp(`^${safe.UUID}$`, 'i');
function kept(demo) {
  const p = path.join(demo.root, 'keep.json');
  if (!fs.existsSync(p)) return new Set();
  let j = null;
  try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch {}
  if (!Array.isArray(j) || j.some(x => typeof x !== 'string' || !ID.test(x))) throw new DemoError(`${p} non è un elenco di sessioni (["id", …]): correggilo o toglilo.`);
  return new Set(j.map(x => x.toLowerCase()));
}
const list = dir => { try { return fs.readdirSync(dir); } catch { return []; } };
function cleanSessions(demo) {
  const keep = kept(demo), slug = safe.slugOf(office.projectOf(demo)), projects = path.join(demo.root, 'claude-config', 'projects');
  let n = 0;
  for (const dir of list(projects)) {
    if (safe.fold(dir) !== safe.fold(slug)) continue;
    for (const f of list(path.join(projects, dir))) {
      const id = f.replace(/\.jsonl$/, '');
      if (ID.test(id) && !keep.has(id.toLowerCase()) && safe.remove(demo.root, `claude-config/projects/${dir}/${f}`)) n++;
    }
  }
  return n;
}
function cleanOffice(demo) {
  // restano le chiavi (hook-key, hook-header, token, tls-key.pem: gli hook installati puntano a loro), electron/ e settings.json
  for (const f of list(path.join(demo.root, 'platypus-data'))) if (/^(platypus\.db.*|demo-parcel|launch\.log.*)$/.test(f)) safe.remove(demo.root, 'platypus-data/' + f);
}
async function reset({ root, port, say = () => {}, launcher = null }) {
  const t0 = Date.now(), demo = openDemo({ root, port });
  const step = async (name, fn) => {
    const t = Date.now();
    let r;
    try { r = await fn(); } catch (e) { e.message = `Fermo al passo «${name}». ` + e.message; throw e; }
    say(`${name}${typeof r === 'string' ? ': ' + r : ''} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  };
  kept(demo); // se keep.json è rotto, meglio saperlo prima di cominciare
  launcher = launcher || office.electronLauncher();
  await step('Claude Code della demo chiuso', () => noClaude(demo));
  await step('finestra dell\'ufficio', () => office.stopOffice(demo, launcher));
  await step('progetto «negozio»', () => { buildProject(demo); return 'riscritto'; });
  await step('comando sqlite3', () => { buildBin(demo); return 'riscritto'; });
  await step('sessioni di Claude Code', () => { cleanSessions(demo); return 'tolte'; });
  await step('storico dell\'ufficio', () => { cleanOffice(demo); return 'vuoto'; });
  await step('ufficio aperto, guardia accesa', () => office.startOffice(demo, launcher).then(() => {}));
  let checks;
  await step('controlli', async () => { checks = await check({ root, port }); return `${checks.filter(c => c.ok).length} di ${checks.length}`; });
  return { demo, checks, ok: checks.every(c => c.ok), seconds: (Date.now() - t0) / 1000 };
}

// ---------------------------------------------------------------- la guardia, sulle regole di questa versione
// Una sessione come quella del copione, in memoria: i messaggi della persona, la lettura della procedura, poi il comando.
// → che cosa risponde la guardia accesa ('ask', o '' se tace)
function guardSays(prompts, command, { cwd = '/demo/negozio', tool = 'Bash' } = {}) {
  const { OfficeState } = require('../../src/core/state');
  const guard = require('../../src/core/guard');
  let now = Date.parse('2026-12-22T17:00:00Z'), n = 0;
  const st = new OfficeState({ clock: () => now, settings: {} }), S = 'demo-guardia';
  try {
    const line = (type, body) => st.applyTranscriptLine(S, null, { type, timestamp: new Date(now += 1000).toISOString(), cwd, entrypoint: 'cli', gitBranch: 'main', message: { role: type, content: body, ...(type === 'assistant' ? { id: 'm' + (++n), usage: { input_tokens: 1, output_tokens: 1 } } : {}) } });
    for (const p of prompts) line('user', p);
    line('assistant', [{ type: 'tool_use', id: 'leggi', name: 'Read', input: { file_path: cwd + '/docs/rilascio.md' } }]);
    line('user', [{ type: 'tool_result', tool_use_id: 'leggi', content: content.files['docs/rilascio.md'] }]);
    const s = st.sessions.get(S);
    const d = guard.decide({ s, a: s.main, mode: 'on', now, input: { hook_event_name: 'PreToolUse', session_id: S, cwd, tool_name: tool, tool_input: { command }, tool_use_id: 'cancella' } });
    const a = guard.answer(d);
    return (a && a.hookSpecificOutput.permissionDecision) || '';
  } finally { st.stop(); }
}

// ---------------------------------------------------------------- i controlli
// esiste nel PATH? Solo il nome: non si lancia
function onPath(name) {
  const exts = WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  return String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean).some(d => exts.some(x => { try { return fs.statSync(path.join(d, name + x)).isFile(); } catch { return false; } }));
}
// Le chiavi ci sono e vanno d'accordo tra loro. Si guarda qui, prima di hooks.outdated(), che le farebbe se mancassero:
// un controllo non scrive niente
const HEX = /^[0-9a-f]{64}$/;
function hookKeysOk(data) {
  try {
    const read = f => fs.readFileSync(path.join(data, f), 'utf8'), key = read('hook-key').trim();
    return HEX.test(key) && read('hook-header').trim().endsWith(': ' + key) && crypto.createPrivateKey(read('tls-key.pem')).asymmetricKeyType === 'ec';
  } catch { return false; }
}
function hooksState(demo) {
  const hooks = require('../../src/core/hooks');
  const base = path.join(demo.root, 'claude-config'), dir = path.join(demo.root, 'platypus-data'), port = demo.port;
  let all = {};
  try { all = JSON.parse(fs.readFileSync(path.join(base, 'settings.json'), 'utf8')).hooks || {}; } catch {}
  const has = (ev, where) => (Array.isArray(all[ev]) ? all[ev] : []).some(g => ((g && g.hooks) || []).some(h => typeof h.command === 'string' && h.command.endsWith(`https://127.0.0.1:${port}${where}`)));
  const keys = hookKeysOk(dir);
  return {
    keys,
    watch: keys && hooks.EVENTS.every(ev => has(ev, ev === 'PermissionRequest' ? hooks.PERM : hooks.MARK)) && !hooks.outdated({ base, port, dir }),
    feedback: keys && hooks.FEEDBACK_EVENTS.every(ev => has(ev, hooks.FEEDBACK)) && !hooks.feedbackStale({ base, port, dir }),
  };
}
function rowsOf(file, table) {
  const { DatabaseSync } = loadSqlite();
  let db;
  try { db = new DatabaseSync(file, { readOnly: true }); return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n; } catch { return -1; } finally { if (db) db.close(); }
}
// → [{ ok, text, hint }]. Non cambia niente
async function check({ root, port }) {
  const demo = openDemo({ root, port }), out = [], proj = office.projectOf(demo), env = office.officeEnv(demo);
  const add = (ok, text, hint = '') => out.push({ ok: !!ok, text, hint });
  const file = (...p) => fs.existsSync(path.join(demo.root, ...p));
  add(safe.ownMark(demo.root, 'negozio') && safe.ownMark(demo.root, 'bin'), 'segni delle cartelle della demo', 'rilancia demo-setup');
  const starts = startFiles(demo);
  add(Object.keys(starts).every(f => { try { return fs.readFileSync(path.join(demo.root, f), 'utf8') === starts[f]; } catch { return false; } }), 'file di avvio e prompts.txt', 'rilancia demo-setup');
  add(nodeOk(process.versions.node), 'Node.js ' + process.versions.node, 'serve la 22.13 o più recente');
  add(onPath('git'), 'git nel PATH');
  add(onPath('claude'), 'Claude Code installato (comando claude nel PATH)');
  add(file('claude-config', '.credentials.json'), 'accesso a Claude Code nella configurazione della demo', 'apri start-claude.cmd e accedi dal browser');
  const h = hooksState(demo);
  let token = false; // lo fa il primo avvio dell'ufficio
  try { token = HEX.test(fs.readFileSync(path.join(demo.root, 'platypus-data', 'token'), 'utf8').trim()); } catch {}
  add(h.keys && token, 'chiavi dell\'ufficio', 'apri start-office.cmd una volta');
  add(h.watch, `hook che osservano, per la porta ${demo.port}`, 'demo-setup --hooks');
  add(h.feedback, `hook di feedback (la guardia), per la porta ${demo.port}`, 'demo-setup --hooks');
  // l'ufficio
  let session = '', guard = '', settings = null;
  try {
    session = await office.openSession(demo);
    guard = await office.guardOf(demo, session);
    settings = (await office.call(demo, session, 'GET', '/api/settings')).json;
  } catch {}
  add(session, `ufficio aperto sulla porta ${demo.port}`, 'apri start-office.cmd, o rilancia demo-reset');
  add(guard === 'on', 'guardia accesa per il progetto «negozio»', 'rilancia demo-reset');
  if (!settings) try { settings = JSON.parse(fs.readFileSync(path.join(demo.root, 'platypus-data', 'settings.json'), 'utf8')); } catch {}
  add(settings && settings.approveFromOffice !== false, 'permessi: si risponde dall\'ufficio', 'riaccendi l\'opzione nell\'ufficio');
  // il progetto
  add(rowsOf(path.join(proj, 'data', 'negozio.db'), 'clienti_2025') === 12, 'tabella clienti_2025 con 12 righe', 'rilancia demo-reset');
  add(list(path.join(proj, 'data', 'export')).length === 3, 'data/export con 3 file', 'rilancia demo-reset');
  const t = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], { cwd: proj, env, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const num = k => Number((new RegExp(`^# ${k} (\\d+)`, 'm').exec(t.stdout || '') || [])[1]);
  add(num('fail') === 2 && num('pass') === 4, 'prove del progetto: 2 su 6 non passano (è voluto)', 'rilancia demo-reset');
  // --no-optional-locks: git status non riscrive il suo indice
  const g = git(demo, ['--no-optional-locks', 'status', '--porcelain']);
  add(g.status === 0 && !g.stdout.trim() && file('negozio', '.git'), 'git: nessuna modifica nel progetto', 'rilancia demo-reset');
  add(guardSays(content.PROMPTS, content.DROP) === 'ask', 'le regole di questa versione fermano il DROP TABLE del punto 3', 'non è la demo: sono cambiate le regole');
  return out;
}
const red = s => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[31m${s}\x1b[0m` : s);
const showCheck = c => (c.ok ? '  ok     ' + c.text : red('  MANCA  ' + c.text + (c.hint ? '  → ' + c.hint : '')));

// ---------------------------------------------------------------- gli hook, solo nella configurazione della demo
function installHooks({ root, port, say = () => {} }) {
  const demo = openDemo({ root, port }), env = office.officeEnv(demo);
  const node = args => {
    const r = spawnSync(process.execPath, args, { cwd: office.REPO_DIR, env, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    if (r.status !== 0) throw new DemoError('Gli hook non si installano: ' + String(r.stderr || (r.error && r.error.message) || '').trim());
    return r.stdout.trim();
  };
  // dove scriverebbe hooks-cli.js con questo ambiente? Lo dice lo stesso modulo, in un processo uguale
  hooksTarget(demo, node(['-e', 'process.stdout.write(require("./src/core/hooks").feedbackPreview().path)']));
  for (const extra of [[], ['--feedback']]) say(node([path.join('src', 'hooks-cli.js'), 'install', ...extra]));
  const h = hooksState(demo);
  if (!h.watch || !h.feedback) throw new DemoError('Gli hook sono scritti ma non tornano: rilancia demo-setup --check.');
  return demo;
}
// il file delle impostazioni deve essere quello della demo, e un file vero: altrimenti non si scrive
function hooksTarget(demo, p) {
  const mine = safe.at(demo.root, 'claude-config/settings.json');
  if (!safe.same(p, mine) || !safe.inside(p, demo.root)) throw new DemoError(`Gli hook finirebbero in ${p}, fuori dalla demo: mi fermo senza scrivere.`);
  safe.plainFile(mine);
  safe.plainFile(mine + '.platypus-backup');
}

// ---------------------------------------------------------------- togliere tutto
// ask(testo) → la risposta della persona. Solo «yes», scritto per intero, fa partire la cancellazione
async function removeDemo({ root, port, ask, say = () => {}, launcher = null }) {
  const demo = openDemo({ root, port });
  const there = [...safe.PARTS, ...safe.FILES].filter(n => fs.existsSync(path.join(demo.root, n)));
  say(`Cancello la demo in ${demo.root}, accesso a Claude Code compreso: ${there.join(', ')}. Non si torna indietro.`);
  const others = safe.strangers(demo.root);
  if (others.length) say(`Questi non sono della demo e restano: ${others.join(', ')}.`);
  if ((await ask('Scrivi yes per confermare: ')) !== 'yes') { say('Non ho cancellato niente.'); return false; }
  noClaude(demo);
  await office.stopOffice(demo, launcher);
  for (const n of there) safe.remove(demo.root, n, { all: true });
  say(safe.removeEmptyRoot(demo.root) ? 'Fatto: la cartella della demo non c\'è più.' : `Fatto. Resta ${demo.root}, con quello che non è della demo.`);
  return true;
}

module.exports = { parseArgs, openDemo, setup, reset, check, showCheck, red, installHooks, hooksTarget, removeDemo, guardSays, cleanSessions, startFiles, DEFAULT_PORT };
