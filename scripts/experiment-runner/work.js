'use strict';
// La cartella di lavoro del runner degli esperimenti (2.21, K9) e il clone del repository.
//   - la base <tmp>/platypus-exp, controllata con lstat (una cartella, non un collegamento; su POSIX nostra);
//   - per ogni esperimento una cartella fatta con mkdtemp (w-XXXXXX) con un file marcatore: mai un percorso costruito
//     dallo slug (CMP-RUN-3); il clone sta in <w>/repo, lo stesso percorso per tutte le corse (una chiave di progetto);
//     il nome w-… sta nel registro delle corse, e un --resume riapre quella cartella dopo gli stessi controlli (CMP-RUNNER-2);
//     la cartella si cancella solo quando l'esperimento è finito: dopo un fermo resta, senza il clone;
//   - il clone: git per percorso assoluto, lanciato dalla cartella di lavoro, con le opzioni -c esatte della revisione
//     (CMP-RUN-2), poi `checkout --detach <sha>` e `remote remove origin` (CMP-RUN-1); nessun comando git nel clone dopo
//     che l'agente ha girato;
//   - prima di ogni corsa: via CLAUDE.local.md, .mcp.json, .claude/settings*.json; la memoria della variante copiata; la
//     cartella della memoria automatica di quel percorso svuotata, solo quella (CMP-RUN-8, CMP-STAT-37);
//   - cancellare: solo dopo il controllo del percorso (un pezzo sotto la base, che comincia con w-, non un collegamento,
//     con il marcatore); fs.rmSync non segue le giunzioni; se non riesce, l'esperimento si ferma.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { refuse } = require('./file');
const { localPath } = require(path.join(__dirname, '..', '..', 'src', 'core', 'localpath'));

const MARKER = '.platypus-exp';
const MARKER_TEXT = 'platypus-exp work folder\n';
const DENY_STATIC = ['Read(~/.claude/**)', 'Edit(~/.claude/**)', 'Read(~/.ssh/**)', 'Edit(~/.ssh/**)', 'Edit(.git/**)', 'Edit(.claude/settings*.json)', 'Bash(git push:*)'];
const WORK_RE = /^w-[A-Za-z0-9]{1,20}$/;

// ---------------------------------------------------------------- la base e la cartella dell'esperimento
function prepareBase(base, platform = process.platform) {
  if (typeof base !== 'string' || !path.isAbsolute(base)) refuse('work', 'La cartella di lavoro non è un percorso assoluto.');
  try { fs.mkdirSync(base, { recursive: true, mode: 0o700 }); } catch { refuse('work', 'La cartella di lavoro non si crea.'); }
  const st = fs.lstatSync(base);
  if (st.isSymbolicLink() || !st.isDirectory()) refuse('work', 'La cartella di lavoro è un collegamento o non è una cartella: non la uso.');
  if (platform !== 'win32' && typeof process.getuid === 'function' && st.uid !== process.getuid()) refuse('work', 'La cartella di lavoro è di un altro utente: non la uso.');
  // il percorso lungo (niente nomi corti 8.3 di Windows): è il cwd del figlio e il nome della sua cartella di progetto
  const real = fs.realpathSync.native(base);
  if (!localPath(real, platform)) refuse('work', 'La cartella di lavoro non è su questo computer.');
  return real;
}
const within = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!!r && r.split(/[\\/]/)[0] !== '..' && !path.isAbsolute(r)); };
const same = (a, b, platform = process.platform) => (platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
function insideEither(a, b, platform = process.platform) {
  const n = p => (platform === 'win32' ? p.toLowerCase() : p);
  return within(n(a), n(b)) || within(n(b), n(a));
}
const workOf = (base, w) => {
  const cfg = path.join(w, 'cfg');
  return { base, w, repo: path.join(w, 'repo'), cfg, empty: path.join(cfg, 'empty'), gitconfig: path.join(cfg, 'gitconfig'), settings: path.join(cfg, 'settings.json') };
};
function makeWork(base) {
  const w = fs.mkdtempSync(path.join(base, 'w-'));
  fs.writeFileSync(path.join(w, MARKER), MARKER_TEXT);
  return fillWork(workOf(base, w));
}
// la cartella del registro, per --resume (CMP-RUNNER-2): solo un nome w-… sotto la base, controllato come prima di una
// cancellazione (non un collegamento, con il marcatore); se non passa, non si riprende
function openWork(base, name) {
  if (typeof name !== 'string' || !WORK_RE.test(name)) refuse('work-unsafe', 'Il registro non nomina una cartella di lavoro valida: non riprendo.');
  const work = workOf(base, path.join(base, name));
  checkWork(work);
  return fillWork(work);
}
function fillWork(work) {
  const { cfg, gitconfig } = work;
  // in una cartella riaperta, quello che il runner riscrive non deve essere un collegamento (l'agente ha girato lì vicino)
  for (const [p, dir] of [[cfg, true], [work.empty, true], [gitconfig, false], [work.settings, false], [path.join(cfg, 'mcp.json'), false]]) {
    let st = null;
    try { st = fs.lstatSync(p); } catch {}
    if (st && (st.isSymbolicLink() || (dir ? !st.isDirectory() : !st.isFile()))) refuse('work-unsafe', 'Nella cartella di lavoro c\'è un collegamento al posto delle impostazioni del runner: non la uso.');
  }
  fs.mkdirSync(work.empty, { recursive: true });
  // l'identità git del figlio: fissa, senza credential helper, senza firma (CMP-RUN-5)
  fs.writeFileSync(gitconfig, '[user]\n\tname = platypus-exp\n\temail = platypus-exp@example.invalid\n[credential]\n\thelper =\n[commit]\n\tgpgsign = false\n[tag]\n\tgpgsign = false\n');
  return work;
}
// il controllo prima di ogni cancellazione (CMP-RUN-3)
function checkWork(work) {
  const rel = path.relative(work.base, work.w);
  if (!rel || rel.includes('/') || rel.includes('\\') || rel === '..' || !WORK_RE.test(rel)) refuse('work-unsafe', 'La cartella di lavoro non è dove deve essere: non cancello niente.');
  let st;
  try { st = fs.lstatSync(work.w); } catch { refuse('work-unsafe', 'La cartella di lavoro non c\'è più.'); }
  if (st.isSymbolicLink() || !st.isDirectory()) refuse('work-unsafe', 'La cartella di lavoro è un collegamento: non cancello niente.');
  let m = '';
  try { m = fs.readFileSync(path.join(work.w, MARKER), 'utf8'); } catch {}
  if (m !== MARKER_TEXT) refuse('work-unsafe', 'La cartella di lavoro non ha il suo marcatore: non cancello niente.');
}
// via il clone; se resta qualcosa (un processo che tiene un file), l'esperimento si ferma
function removeRepo(work, { rm = fs.rmSync } = {}) {
  checkWork(work);
  if (!fs.existsSync(work.repo)) return;
  const st = fs.lstatSync(work.repo);
  try {
    if (st.isSymbolicLink()) fs.unlinkSync(work.repo);
    else rm(work.repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
  if (fs.existsSync(work.repo)) refuse('cleanup-failed', 'Il clone non si cancella (un processo lo tiene ancora?): mi fermo, non clono in una cartella sporca.');
}
function removeWork(work, { rm = fs.rmSync } = {}) {
  checkWork(work);
  try { rm(work.w, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  if (fs.existsSync(work.w)) refuse('cleanup-failed', 'La cartella di lavoro non si cancella del tutto.');
}

// ---------------------------------------------------------------- git (CMP-RUN-2)
const gitBase = empty => ['-c', `core.hooksPath=${empty}`, '-c', 'core.fsmonitor=false', '-c', 'core.symlinks=false'];
function cloneArgs(work, repoReal) {
  return [...gitBase(work.empty), '-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false',
    'clone', '--no-local', '--no-checkout', '--no-recurse-submodules', `--template=${work.empty}`, '--', repoReal, work.repo];
}
const checkoutArgs = (work, sha) => ['-C', work.repo, ...gitBase(work.empty), 'checkout', '--detach', sha];
const remoteArgs = work => ['-C', work.repo, ...gitBase(work.empty), 'remote', 'remove', 'origin'];
function gitEnv(env, work) { return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', NoDefaultCurrentDirectoryInExePath: '1', GIT_CONFIG_GLOBAL: work.gitconfig, GIT_CONFIG_NOSYSTEM: '1' }; }
function git(gitPath, args, work, env, what) {
  try { execFileSync(gitPath, args, { cwd: work.w, env: gitEnv(env, work), windowsHide: true, timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], shell: false }); }
  catch (e) { refuse('git', `git: ${what} non riuscito (codice ${Number.isInteger(e.status) ? e.status : '?'}).`); }
}
function cloneAt(gitPath, work, plan, env) {
  git(gitPath, cloneArgs(work, plan.repoReal), work, env, 'clone');
  git(gitPath, checkoutArgs(work, plan.commit), work, env, 'checkout del commit');
  git(gitPath, remoteArgs(work), work, env, 'remote remove origin');
}

// ---------------------------------------------------------------- la corsa: il clone pulito e la variante
const REMOVED = ['CLAUDE.local.md', '.mcp.json', path.join('.claude', 'settings.json'), path.join('.claude', 'settings.local.json')];
function cleanClone(work) {
  for (const f of REMOVED) { const p = path.join(work.repo, f); try { fs.rmSync(p, { recursive: true, force: true }); } catch {} if (fs.existsSync(p)) refuse('prepare', `Non riesco a togliere ${f} dal clone.`); }
}
function applyVariant(work, v) {
  if (v.memory) {
    const d = path.join(work.repo, 'CLAUDE.md');
    fs.rmSync(d, { recursive: true, force: true });
    fs.copyFileSync(v.memory, d);
  }
}
// un percorso assoluto nella forma delle regole di Claude Code: //c/Users/… su Windows, //home/… su POSIX
function rulePath(p) {
  let s = p.replace(/\\/g, '/');
  const m = /^([A-Za-z]):\//.exec(s);
  if (m) s = '/' + m[1].toLowerCase() + s.slice(2);
  return '/' + s.replace(/\/+$/, '');
}
// le regole deny, una cintura contro gli incidenti (CMP-RUN-4, CMP-RUN-15): la cartella di Claude Code (anche quando
// CLAUDE_CONFIG_DIR la mette altrove), ~/.ssh, .git e le impostazioni del clone, git push, il repository vero, la
// cartella delle impostazioni del runner. Vanno nel file delle impostazioni e anche in --disallowedTools (CMP-RUN-16)
function denyRules(work, plan, cfgDir) {
  return [...DENY_STATIC, `Read(${rulePath(cfgDir)}/**)`, `Edit(${rulePath(cfgDir)}/**)`, `Edit(${rulePath(plan.repoReal)}/**)`, `Edit(${rulePath(work.cfg)}/**)`];
}
// le impostazioni dell'esperimento (passate con --settings): solo chiavi note, nessun hook e le regole deny
function settingsOf(work, plan, cfgDir) {
  return { permissions: { deny: denyRules(work, plan, cfgDir) }, hooks: {} };
}
function writeConfig(work, plan, v, cfgDir) {
  fs.writeFileSync(work.settings, JSON.stringify(settingsOf(work, plan, cfgDir), null, 2));
  let mcp = null;
  if (v.mcp) { mcp = path.join(work.cfg, 'mcp.json'); fs.writeFileSync(mcp, v.mcp.json); } // il contenuto controllato all'avvio
  else fs.rmSync(path.join(work.cfg, 'mcp.json'), { force: true });
  return { settings: work.settings, mcp, deny: denyRules(work, plan, cfgDir) };
}

// ---------------------------------------------------------------- i CLAUDE.md nelle cartelle sopra (CMP-CLI-1)
// Claude Code legge anche i CLAUDE.md e i CLAUDE.local.md delle cartelle sopra il progetto, con --setting-sources project
// compreso (provato sul claude vero 2.1.336): uno sopra il clone (nella cartella temporanea o più su, fino alla radice)
// entrerebbe in ogni corsa di ogni variante, istruzioni che nessuno ha scelto. Questi sono quelli che ci sono, da dir in su
const PARENT_MEMORY = ['CLAUDE.md', 'CLAUDE.local.md'];
function parentMemory(dir) {
  const found = [];
  let d = path.resolve(dir);
  for (;;) {
    for (const f of PARENT_MEMORY) { const p = path.join(d, f); try { fs.lstatSync(p); found.push(p); } catch {} }
    const up = path.dirname(d);
    if (up === d) return found;
    d = up;
  }
}
function refuseParentMemory(dir, during) {
  const found = parentMemory(dir);
  if (found.length) refuse('parent-memory', `C'è ${found[0]}: Claude Code legge i CLAUDE.md delle cartelle sopra il progetto anche con --setting-sources project, quindi entrerebbe in ogni corsa. Spostalo (o fai puntare la cartella temporanea altrove)` + (during ? ' e riprendi con --resume.' : ' e riprova.'));
}

// ---------------------------------------------------------------- la memoria automatica di quel percorso (CMP-RUN-8)
// Claude Code tiene i transcript e la memoria automatica in <config>/projects/<percorso con ogni carattere che non è una
// lettera o una cifra cambiato in "-">/; Platypus non ha bisogno di questa codifica altrove (legge i transcript dal cwd
// scritto dentro), quindi sta qui. Solo quella cartella "memory", controllata, si svuota.
const projectDirName = cwd => String(cwd).replace(/[^A-Za-z0-9]/g, '-');
function configDir(env) {
  const c = env.CLAUDE_CONFIG_DIR;
  if (typeof c === 'string' && path.isAbsolute(c)) return c;
  const home = env.USERPROFILE || env.HOME;
  if (typeof home !== 'string' || !path.isAbsolute(home)) refuse('config', 'Non trovo la cartella di Claude Code (CLAUDE_CONFIG_DIR o la home).');
  return path.join(home, '.claude');
}
function memoryDir(cfgDir, cwd) {
  const name = projectDirName(cwd);
  if (!name || name.length > 200) refuse('memory', 'Il percorso del clone è troppo lungo per la cartella del progetto di Claude Code.');
  const projects = path.join(cfgDir, 'projects');
  const dir = path.join(projects, name, 'memory');
  if (path.relative(projects, dir) !== path.join(name, 'memory')) refuse('memory', 'La cartella della memoria non è dove deve essere.');
  return { dir, projects, project: path.join(projects, name) };
}
function emptyMemory(m) {
  for (const p of [m.projects, m.project, m.dir]) {
    let st = null;
    try { st = fs.lstatSync(p); } catch { return 0; }
    if (st.isSymbolicLink() || !st.isDirectory()) refuse('memory', 'La cartella della memoria automatica è un collegamento: non la tocco.');
  }
  let n = 0;
  for (const e of fs.readdirSync(m.dir)) { fs.rmSync(path.join(m.dir, e), { recursive: true, force: true }); n++; }
  return n;
}

module.exports = { prepareBase, makeWork, openWork, checkWork, removeRepo, removeWork, insideEither, same, cloneArgs, checkoutArgs, remoteArgs, gitBase, gitEnv, cloneAt, cleanClone, applyVariant,
  settingsOf, denyRules, writeConfig, parentMemory, refuseParentMemory, PARENT_MEMORY, rulePath, projectDirName, configDir, memoryDir, emptyMemory, MARKER, MARKER_TEXT, DENY_STATIC, REMOVED, WORK_RE };
