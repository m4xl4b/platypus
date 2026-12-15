#!/usr/bin/env node
'use strict';
// Prove del RUNNER DEGLI ESPERIMENTI (2.21, K9; disegno in .review/2.21/lead-k9-design-2026-12-11.md, revisioni
// CMP-RUN-1..12 e regole 1–6 dello statistico). Mai il `claude` vero: ogni prova passa al modulo del runner un Claude
// Code finto (scripts/fixtures/fake-claude.js), come argomento, mai da una variabile d'ambiente. Tutto in cartelle
// temporanee: una home finta, una cartella di Claude Code finta, un repository git fatto qui.
//   - il file: ogni rifiuto (campo sconosciuto, livello sbagliato, percorsi che escono, collegamenti, ramo invece dello
//     sha, bypass, MIN_N, repo con "-", di rete o un indirizzo, comandi MCP relativi);
//   - claude e git: niente .cmd/.bat/.ps1, niente shell, git per percorso assoluto con le opzioni esatte;
//   - la conferma (che cosa mostra, il tetto scritto, niente terminale → niente);
//   - una corsa: gli argomenti (mai un bypass, setting-sources, strict MCP), il marcatore in testa al prompt, l'ambiente
//     (una lista), il clone pulito, la variante applicata, le impostazioni con hooks {} e le regole deny, la memoria
//     automatica svuotata, origin tolto; il repository sorgente intatto (riferimenti, config, hook, albero); un hook
//     post-checkout e core.fsmonitor ostili mai eseguiti; una giunzione nel clone non porta la cancellazione fuori;
//   - i tetti (per corsa, totale, turni, tempo) con il finto che spende troppo o resta appeso; l'albero chiuso (nipote);
//   - una corsa fermata conta; un posto senza sessione si riprova al massimo due volte; Ctrl+C e --resume;
//   - uno slug ostile non sposta la cartella di lavoro; l'ordine a blocchi specchiati (U = 0,5).
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, spawn: realSpawn } = require('child_process');

const R = require('./experiment-runner');
const { F, P, W } = R;
const XP = require(path.join(__dirname, '..', 'src', 'core', 'compare', 'experiments'));
const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const WIN = process.platform === 'win32';
const j = v => JSON.stringify(v);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const fwd = p => p.replace(/\\/g, '/');

// ---------------------------------------------------------------- l'ambiente di prova
function git(cwd, args, env = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(cwd, '..', 'nessuna.gitconfig'), ...env } });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
}
function mkWorld(root) {
  const home = path.join(root, 'home'), cfg = path.join(home, '.claude'), base = path.join(root, 'base'), exp = path.join(root, 'esperimento');
  const src = path.join(root, 'sorgente'), canary = path.join(root, 'canarini'), keep = path.join(root, 'da-tenere');
  for (const d of [home, cfg, exp, src, canary, keep, path.join(home, 'AppData', 'Roaming'), path.join(home, 'AppData', 'Local'), path.join(root, 'tmp')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(keep, 'keep.txt'), 'resta\n');
  // il repository sorgente, con tutto quello che il clone deve togliere o non deve eseguire
  git(root, ['init', '-q', '-b', 'main', src]);
  git(src, ['config', 'user.name', 'prova']); git(src, ['config', 'user.email', 'prova@example.invalid']);
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true }); fs.writeFileSync(path.join(src, rel), text); };
  put('README.md', '# progetto finto\n'); put('CLAUDE.md', 'memoria del commit\n'); put('CLAUDE.local.md', 'locale\n'); put('.mcp.json', '{"mcpServers":{}}\n');
  put('.claude/settings.json', j({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'echo hook' }] }] } })); put('.claude/settings.local.json', '{}\n');
  put('.claude/skills/base/SKILL.md', '# base\n');
  git(src, ['add', '-A']); git(src, ['commit', '-q', '-m', 'primo']);
  const sha = git(src, ['rev-parse', 'HEAD']);
  // un hook post-checkout e core.fsmonitor nel repository sorgente, e una config globale ostile (hooksPath, fsmonitor,
  // templateDir con un post-checkout): se uno di questi girasse, lascerebbe un canarino
  const sh = (file, mark) => { fs.writeFileSync(file, `#!/bin/sh\necho x > "${fwd(path.join(canary, mark))}"\n`); try { fs.chmodSync(file, 0o755); } catch {} };
  sh(path.join(src, '.git', 'hooks', 'post-checkout'), 'src-post-checkout');
  const fsm = path.join(root, 'fsmonitor.sh'); sh(fsm, 'fsmonitor');
  git(src, ['config', 'core.fsmonitor', fwd(fsm)]);
  const hostileHooks = path.join(root, 'hook-ostili'), tpl = path.join(root, 'template-ostile', 'hooks');
  fs.mkdirSync(hostileHooks, { recursive: true }); fs.mkdirSync(tpl, { recursive: true });
  sh(path.join(hostileHooks, 'post-checkout'), 'global-hooks-path'); sh(path.join(tpl, 'post-checkout'), 'global-template');
  const hostile = path.join(root, 'ostile.gitconfig');
  fs.writeFileSync(hostile, `[core]\n\thooksPath = ${fwd(hostileHooks)}\n\tfsmonitor = ${fwd(fsm)}\n[init]\n\ttemplateDir = ${fwd(path.dirname(tpl))}\n[credential]\n\thelper = store\n`);
  const PATHV = P.envGet(process.env, 'PATH');
  const env = {
    [WIN ? 'Path' : 'PATH']: PATHV, SystemRoot: process.env.SystemRoot, windir: process.env.windir, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT,
    TEMP: path.join(root, 'tmp'), TMP: path.join(root, 'tmp'), USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    CLAUDE_CONFIG_DIR: cfg, LANG: 'it_IT.UTF-8', ANTHROPIC_API_KEY: 'sk-finta-per-le-prove',
    // come l'ambiente di chi la usa: dove il sistema imposta la cache dei moduli di PowerShell, c'è (CMP-RUNNER-8)
    ...(P.envGet(process.env, 'PSModuleAnalysisCachePath', 'win32') ? { PSModuleAnalysisCachePath: P.envGet(process.env, 'PSModuleAnalysisCachePath', 'win32') } : {}),
    // quello che deve restare fuori (CMP-RUN-5)
    NODE_OPTIONS: '--max-old-space-size=4096', PLATYPUS_DATA_DIR: path.join(root, 'pd'), PLATYPUS_PORT: '47999', GITHUB_TOKEN: 'ghp_finto', AWS_SECRET_ACCESS_KEY: 'aws-finto',
    CLAUDE_CODE_USE_BEDROCK: '1', GIT_CONFIG_GLOBAL: hostile, GIT_DIR: path.join(root, 'non-esiste'), GIT_AUTHOR_NAME: 'Max',
  };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return { root, home, cfg, base, exp, src, sha, canary, keep, hostile, env };
}
function snapshot(w) {
  const g = a => git(w.src, a);
  const hooks = fs.readdirSync(path.join(w.src, '.git', 'hooks')).sort().map(n => n + ':' + crypto.createHash('sha1').update(fs.readFileSync(path.join(w.src, '.git', 'hooks', n))).digest('hex'));
  return j({ refs: g(['for-each-ref']), head: g(['rev-parse', 'HEAD']), status: g(['-c', 'core.fsmonitor=false', 'status', '--porcelain', '--ignored']), config: fs.readFileSync(path.join(w.src, '.git', 'config'), 'utf8'), hooks });
}
const canaries = w => fs.readdirSync(w.canary);
const recsOf = w => { const d = path.join(w.cfg, 'fake'); return (fs.existsSync(d) ? fs.readdirSync(d).filter(n => n.startsWith('rec-')).sort() : []).map(n => JSON.parse(fs.readFileSync(path.join(d, n), 'utf8'))); };
const clearFake = w => fs.rmSync(path.join(w.cfg, 'fake'), { recursive: true, force: true });
const logOf = (w, slug) => { const p = R.logPath(fs.realpathSync.native(w.base), slug); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []; };
const works = w => (fs.existsSync(w.base) ? fs.readdirSync(w.base).filter(n => n.startsWith('w-')) : []);
// la cartella di lavoro che il registro nomina, e se c'è ancora senza il clone (un esperimento fermato) (CMP-RUNNER-2)
const workOfLog = (w, slug) => { const h = logOf(w, slug)[0]; return h && typeof h.work === 'string' ? path.join(fs.realpathSync.native(w.base), h.work) : null; };
const keptNoClone = (w, slug) => { const d = workOfLog(w, slug); return !!d && fs.existsSync(path.join(d, W.MARKER)) && !fs.existsSync(path.join(d, 'repo')); };
const infos = w => { const d = path.join(w.cfg, 'fake'); return (fs.existsSync(d) ? fs.readdirSync(d).filter(n => n.startsWith('info-')) : []).map(n => JSON.parse(fs.readFileSync(path.join(d, n), 'utf8'))); };
let fileN = 0;
function writeExp(w, spec, files = {}) {
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(w.exp, rel)), { recursive: true }); fs.writeFileSync(path.join(w.exp, rel), text); }
  const f = path.join(w.exp, 'esperimento-' + (++fileN) + '.json');
  fs.writeFileSync(f, j(spec));
  return f;
}
const spec = (w, o = {}) => ({ experiment: 'prova-k9', repo: w.src, commit: w.sha, task: 'task.md', allowedTools: ['Read', 'Edit(./**)'], runsPerVariant: 10,
  caps: { perRunUSD: 1, totalUSD: 2, maxTurns: 5, timeoutMin: 0.5 }, variants: [{ name: 'A' }, { name: 'B', layer: 'harness', model: 'claude-sonnet-4-6' }], ...o });
async function runExp(w, file, o = {}) {
  let out = '';
  const asked = [], spawns = [];
  const argv = [file, '--claude', o.claude || FAKE, ...(o.resume ? ['--resume'] : [])];
  const code = await R.main(argv, {
    env: o.env || w.env, isTTY: o.tty === undefined ? true : o.tty, out: s => { out += s; },
    ask: async q => { asked.push(q); if (o.onAsk) o.onAsk(); return o.answer !== undefined ? o.answer : String(JSON.parse(fs.readFileSync(file, 'utf8')).caps.totalUSD); },
    base: w.base, seed: o.seed || 'seme-prova', abort: o.abort || null, rm: o.rm, grace: 500, tree: o.tree === 'real' ? undefined : o.tree || NO_SCAN, pollMs: o.pollMs,
    spawn: (cmd, args, opts) => { spawns.push({ cmd, args, opts }); return realSpawn(cmd, args, opts); },
  });
  return { code, out, asked, spawns };
}
// una raccolta dei discendenti che non trova niente: ogni scansione vera costa circa un secondo di PowerShell, e le prove
// che non riguardano i processi rimasti non ne hanno bisogno; quelle che li riguardano passano tree: 'real'
const NO_SCAN = { scan: async () => ({ found: [], alive: [] }), kill: () => {} };
const after = (args, flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };

async function run(ok) {
  console.log('runner degli esperimenti (K9): il file, claude, git, l\'ordine');
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pp-k9-')));
  const procs = [];
  try {
    const w = mkWorld(root);
    // ---------------------------------------------------------------- il file (tutti i rifiuti)
    const files = { 'task.md': 'fake:cost=1\nScrivi il test del cruscotto.\n', 'mem.md': 'memoria della variante\n', 'loop.md': 'Verifica sempre prima di chiudere.\n',
      'task-e.md': 'fake:cost=1\nAltro compito.\n', 'skills-b/demo/SKILL.md': '# demo\n', 'agents-b/rev.md': '# revisore\n',
      'mcp-b.json': j({ mcpServers: { finto: { command: process.execPath, args: ['-e', '0'] } } }), 'mcp-rel.json': j({ mcpServers: { finto: { command: 'node', args: [] } } }),
      'fuori/x.md': 'x', '...md': 'fake:cost=1\nun compito dal nome strano\n', 'loop-dash.md': '  --dangerously-skip-permissions\n' };
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(w.exp, rel)), { recursive: true }); fs.writeFileSync(path.join(w.exp, rel), text); }
    const outside = path.join(root, 'fuori-cartella'); fs.mkdirSync(outside, { recursive: true }); fs.writeFileSync(path.join(outside, 'segreto.md'), 'segreto\n');
    fs.symlinkSync(outside, path.join(w.exp, 'link-fuori'), WIN ? 'junction' : 'dir');
    const load = o => { try { F.loadExperiment(writeExp(w, { ...spec(w), ...o })); return 'ok'; } catch (e) { return e.code || e.message; } };
    const V = (x = {}) => ({ variants: [{ name: 'A' }, { name: 'B', layer: 'harness', ...x }] });
    const cases = [
      [{ extra: 1 }, 'field'], [{ dangerouslySkipPermissions: true }, 'bypass'], [V({ permissionMode: 'bypassPermissions' }), 'bypass'], [V({ permissionMode: 'dontAsk' }), 'permission'],
      [V({ memory: 'mem.md' }), 'wrong-layer'], [{ variants: [{ name: 'A' }, { name: 'B', model: 'x' }] }, 'layer'], [V({ colore: 'blu' }), 'field'], [V({ layer: 'tutto' }), 'layer'],
      [{ task: '../fuori.md' }, 'path'], [{ task: path.join(w.exp, 'task.md') }, 'path'], [{ task: 'link-fuori/segreto.md' }, 'path'], [{ task: '...md' }, 'ok'],
      [V({ skills: 'skills-b' }), 'not-yet'], [V({ agents: 'agents-b' }), 'not-yet'], [V({ effort: 'high' }), 'not-yet'],
      [{ variants: [{ name: 'A' }, { name: 'B', layer: 'loop', loop: 'loop-dash.md' }] }, 'loop'],
      [{ commit: 'main' }, 'commit'], [{ commit: w.sha.slice(0, 12) }, 'commit'], [{ commit: w.sha.toUpperCase() }, 'commit'],
      [{ runsPerVariant: 9 }, 'runs'], [{ runsPerVariant: 10.5 }, 'runs'],
      [{ repo: '--upload-pack=calc.exe' }, 'repo'], [{ repo: '-' + w.src }, 'repo'], [{ repo: '\\\\host\\share\\repo' }, 'repo'], [{ repo: '//host/share/repo' }, 'repo'], [{ repo: 'https://example.com/r.git' }, 'repo'],
      [{ repo: 'host:path/repo' }, 'repo'], [{ repo: 'sorgente' }, 'repo'], [{ repo: path.join(root, 'non-esiste') }, 'repo'],
      [{ caps: { perRunUSD: 3, totalUSD: 2, maxTurns: 5, timeoutMin: 1 } }, 'caps'], [{ caps: { perRunUSD: 1, totalUSD: 2, maxTurns: 5 } }, 'caps'], [{ caps: { perRunUSD: 1, totalUSD: 2, maxTurns: 5, timeoutMin: 1, yes: true } }, 'caps'],
      [{ allowedTools: ['Read', '--dangerously-skip-permissions'] }, 'tools'], [{ allowedTools: [] }, 'tools'], [V({ mcp: 'mcp-rel.json' }), 'mcp'],
      [{ experiment: 'con spazi' }, 'experiment'], [{ variants: [{ name: 'A' }, { name: 'a', layer: 'harness', model: 'x' }] }, 'variants'], [{ variants: [{ name: 'A' }] }, 'variants'],
      [V({ model: '--settings' }), 'model'],
    ];
    const got = cases.map(([o]) => load(o));
    let dashMsg = '';
    try { F.checkRepo('-' + w.src); } catch (e) { dashMsg = e.message; }
    // skill, agenti ed effort: non ancora, e il perché (CMP-RUNNER-1, CMP-RUN-16)
    const msgOf = o => { try { F.loadExperiment(writeExp(w, { ...spec(w), ...o })); return ''; } catch (e) { return e.message; } };
    const nyS = msgOf(V({ skills: 'skills-b' })), nyA = msgOf(V({ agents: 'agents-b' })), nyE = msgOf(V({ effort: 'high' }));
    ok(got.every((g, i) => g === cases[i][1]) && load({}) === 'ok' && /cominciare con "-"/.test(dashMsg) && /non ancora; Platypus non può controllarle dopo/.test(nyS) && /non ancora; Platypus non può controllarli dopo/.test(nyA) && /non ancora; .*non è verificata/.test(nyE),
      'file: ogni rifiuto ha il suo codice, skill, agenti ed effort non ancora (con il perché), un loop che comincia con "-" no, un compito che si chiama «...md» sì (' + got.map((g, i) => g === cases[i][1] ? g : `${g}≠${cases[i][1]}`).join(', ') + '); il file buono passa');
    const pl = F.loadExperiment(writeExp(w, spec(w)));
    ok(pl.repoReal === fs.realpathSync(w.src) && pl.variants[0].task.includes('cruscotto') && /^[0-9a-f]{64}$/.test(pl.fp) && pl.fp === F.loadExperiment(writeExp(w, { ...spec(w), caps: { perRunUSD: 2, totalUSD: 9, maxTurns: 9, timeoutMin: 9 } })).fp &&
      pl.fp !== F.loadExperiment(writeExp(w, { ...spec(w), commit: 'f'.repeat(40) })).fp,
      'file: il repository risolto con realpath; l\'impronta del piano ignora i tetti (si alzano per riprendere) e cambia con il resto');

    // ---------------------------------------------------------------- claude, git, ambiente, argomenti
    const exe = path.join(root, 'claude.exe'), cmd = path.join(root, 'claude.cmd'), bat = path.join(root, 'claude.bat'), ps1 = path.join(root, 'claude.ps1');
    for (const f of [exe, cmd, bat, ps1]) fs.writeFileSync(f, '');
    const rc = p => { try { return P.resolveClaude(p); } catch (e) { return e.code; } };
    const rcMsg = p => { try { P.resolveClaude(p); return ''; } catch (e) { return e.message; } };
    const js = rc(FAKE);
    ok(rc(cmd) === 'claude' && rc(bat) === 'claude' && rc(ps1) === 'claude' && [cmd, bat, ps1].every(f => /niente \.cmd/.test(rcMsg(f))) && rc('claude') === 'claude' && rc('./scripts/fixtures/fake-claude.js') === 'claude' && rc('\\\\host\\c\\claude.exe') === 'claude' && rc(path.join(root, 'manca.exe')) === 'claude' &&
      js.cmd === process.execPath && js.pre[0] === fs.realpathSync(FAKE) && (!WIN || (rc(exe).cmd === fs.realpathSync(exe) && rc(exe).pre.length === 0)),
      'claude (CMP-RUN-10): niente .cmd/.bat/.ps1, nomi da cercare, percorsi relativi o di rete; un .js gira con questo Node, un .exe da sé');
    let pa;
    try { R.parseArgs(['x.json']); } catch (e) { pa = e.code; }
    let yes;
    try { R.parseArgs(['x.json', '--claude', FAKE, '--yes']); } catch (e) { yes = e.code; }
    ok(pa === 'claude' && yes === 'args' && R.parseArgs(['x.json', '--claude=' + FAKE, '--resume']).resume, 'argomenti: --claude obbligatorio (il runner non cerca claude), nessun --yes');
    const gp = P.findGit(w.env);
    ok(path.isAbsolute(gp) && /git(\.exe)?$/i.test(gp) && /^\d+\.\d+\.\d+$/.test(P.gitVersion(gp, P.childEnv(w.env))), 'git (CMP-RUN-2): trovato in una cartella assoluta del PATH, versione letta (almeno 2.45.1)');
    const fakeWork = { empty: 'E', repo: 'D' };
    ok(j(W.cloneArgs(fakeWork, 'S')) === j(['-c', 'core.hooksPath=E', '-c', 'core.fsmonitor=false', '-c', 'core.symlinks=false', '-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false',
      'clone', '--no-local', '--no-checkout', '--no-recurse-submodules', '--template=E', '--', 'S', 'D']) &&
      j(W.checkoutArgs(fakeWork, w.sha)) === j(['-C', 'D', '-c', 'core.hooksPath=E', '-c', 'core.fsmonitor=false', '-c', 'core.symlinks=false', 'checkout', '--detach', w.sha]) &&
      j(W.remoteArgs(fakeWork)) === j(['-C', 'D', '-c', 'core.hooksPath=E', '-c', 'core.fsmonitor=false', '-c', 'core.symlinks=false', 'remote', 'remove', 'origin']),
      'git (CMP-RUN-1, CMP-RUN-2): la riga di comando esatta di clone, checkout --detach e remote remove origin');
    const ce = P.childEnv({ ...w.env, Path: 'X', PATH: undefined, NODE_OPTIONS: 'x' }, {}, 'win32');
    ok(!('NODE_OPTIONS' in ce) && !('GITHUB_TOKEN' in ce) && !('PLATYPUS_DATA_DIR' in ce) && !('CLAUDE_CODE_USE_BEDROCK' in ce) && !('GIT_CONFIG_GLOBAL' in ce) && !('GIT_DIR' in ce) && ce.Path === 'X' && ce.ANTHROPIC_API_KEY && ce.CLAUDE_CONFIG_DIR === w.cfg,
      'ambiente (CMP-RUN-5): una lista; NODE_OPTIONS, PLATYPUS_*, token, CLAUDE_CODE_* e la config git di Max restano fuori; il login e la cartella di Claude Code passano');
    const px = P.childEnv({ ...w.env, HTTPS_PROXY: 'http://u:segreto@proxy.invalid:8080', NO_PROXY: 'localhost', NODE_EXTRA_CA_CERTS: path.join(root, 'ca.pem') }, {}, 'win32');
    const pxPosix = P.childEnv({ HTTPS_PROXY: 'a', HTTP_PROXY: 'b', https_proxy: 'c', http_proxy: 'd', NO_PROXY: 'e', no_proxy: 'f', OTHER_PROXY: 'g' }, {}, 'linux');
    const shown = P.shownEnv({ HTTPS_PROXY: 'http://u:segreto@proxy.invalid:8080', http_proxy: 'u:pw@p.invalid:3128', NO_PROXY: 'localhost' }, 'linux');
    ok(px.HTTPS_PROXY === 'http://u:segreto@proxy.invalid:8080' && px.NO_PROXY === 'localhost' && px.NODE_EXTRA_CA_CERTS && !('HTTP_PROXY' in px) && !('HTTPS_PROXY' in ce) && j(Object.keys(pxPosix).sort()) === j(['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']) &&
      j(shown) === j([['HTTPS_PROXY', 'http://***@proxy.invalid:8080'], ['http_proxy', '***@p.invalid:3128'], ['NO_PROXY', 'localhost']]),
      'ambiente: il proxy (HTTPS_PROXY, HTTP_PROXY, NO_PROXY, anche minuscoli su POSIX) e NODE_EXTRA_CA_CERTS passano solo se ci sono, mostrati senza la password');
    // lo stream: i turni sono le risposte dell'agente principale (non dei subagenti); la sessione anche solo dal result
    const sw = new P.StreamWatch();
    sw.feed([{ type: 'assistant', message: { id: 'm1', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null }, { type: 'assistant', message: { id: 'm1' }, parent_tool_use_id: null },
      { type: 'assistant', message: { id: 's1', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: 'toolu_1' }, { type: 'assistant', message: { id: 'm2' }, parent_tool_use_id: null },
      { type: 'result', subtype: 'success', total_cost_usd: 0.5, num_turns: 2, session_id: 'sessione-dal-result-1' }].map(x => j(x)).join('\n') + '\n');
    ok(sw.turns === 2 && sw.session === 'sessione-dal-result-1' && sw.result.cost === 0.5 && sw.usage.size === 2,
      'stream: i turni contano le risposte dell\'agente principale per id (non quelle dei subagenti); la sessione si prende anche dal result');
    const v0 = pl.variants[1];
    const argsB = R.claudeArgs({ plan: pl, v: v0, cfg: { settings: 'S', mcp: 'M', deny: ['Read(~/.ssh/**)', 'Bash(git push:*)'] }, budgetFlag: true });
    const argsNo = R.claudeArgs({ plan: pl, v: pl.variants[0], cfg: { settings: 'S', mcp: null }, budgetFlag: false });
    ok(after(argsB, '--setting-sources') === 'project' && argsB.includes('--strict-mcp-config') && argsNo.includes('--strict-mcp-config') && after(argsB, '--max-budget-usd') === '1' && !argsNo.includes('--max-budget-usd') &&
      after(argsB, '--max-turns') === '5' && after(argsB, '--mcp-config') === 'M' && !argsNo.includes('--mcp-config') &&
      j(argsB.slice(argsB.indexOf('--disallowedTools'), argsB.indexOf('--allowedTools') + 1)) === j(['--disallowedTools', 'Read(~/.ssh/**)', 'Bash(git push:*)', '--allowedTools']) && !/dangerously|bypass|no-session-persistence/i.test(j([argsB, argsNo])) && argsB[0] === '-p',
      'argomenti di claude (CMP-RUN-6): -p, stream-json, --setting-sources project, --settings, sempre --strict-mcp-config e --max-turns, --max-budget-usd solo se l\'aiuto lo elenca, le regole deny anche in --disallowedTools; mai un bypass');
    // l'ordine (regola 1 dello statistico): blocchi specchiati di K6
    let orderOk = true;
    for (const k of [2, 3, 4]) for (const n of [10, 11, 12]) {
      const o = R.buildOrder('seme-' + k + n, k, n);
      const counts = [...Array(k).keys()].map(v => o.filter(x => x === v).length);
      const blocks = [...Array(o.length / k).keys()].every(b => new Set(o.slice(b * k, b * k + k)).size === k);
      const pos = v => o.map((x, i) => (x === v ? i : -1)).filter(i => i >= 0);
      const U = [...Array(k - 1).keys()].map(v => XP.orderIndex(pos(0), pos(v + 1)));
      if (!(o.length === k * n && counts.every(c => c === n) && blocks && (n % 2 || U.every(u => Math.abs(u - 0.5) < 1e-12)))) orderOk = false;
    }
    const o1 = R.buildOrder('seme-prova', 2, 10);
    ok(orderOk && j(o1) === j(XP.schedule('seme-prova', 2, 5)) && j(o1) === j(R.buildOrder('seme-prova', 2, 10)) && j(o1) !== j(R.buildOrder('altro-seme', 2, 10)),
      'ordine: i blocchi specchiati di K6 (ogni blocco ha ogni variante una volta, n corse per variante anche con n dispari, U = 0,5 a coppie complete), fissati dal seme');
    // la cartella della memoria automatica (CMP-RUN-8): il percorso di Claude Code, solo quella cartella
    const md = W.memoryDir(w.cfg, 'C:\\Users\\u\\w-ab12\\repo');
    ok(md.dir === path.join(w.cfg, 'projects', 'C--Users-u-w-ab12-repo', 'memory') && W.projectDirName('/tmp/platypus-exp/w-x/repo') === '-tmp-platypus-exp-w-x-repo',
      'memoria automatica: la cartella del progetto con la codifica di Claude Code (ogni carattere che non è lettera o cifra → "-")');
    const linked = path.join(w.cfg, 'projects', 'collegata');
    fs.mkdirSync(linked, { recursive: true }); fs.symlinkSync(w.keep, path.join(linked, 'memory'), WIN ? 'junction' : 'dir');
    let lm;
    try { W.emptyMemory({ projects: path.join(w.cfg, 'projects'), project: linked, dir: path.join(linked, 'memory') }); } catch (e) { lm = e.code; }
    ok(lm === 'memory' && fs.existsSync(path.join(w.keep, 'keep.txt')), 'memoria automatica: una cartella "memory" che è un collegamento non si svuota');
    const other = path.join(w.cfg, 'projects', 'altro-progetto', 'memory');
    fs.mkdirSync(other, { recursive: true }); fs.writeFileSync(path.join(other, 'keep.md'), 'di Max\n');

    // ---------------------------------------------------------------- la cartella di lavoro (CMP-RUN-3)
    const base = W.prepareBase(w.base);
    const wk = W.makeWork(base);
    const bad = [{ ...wk, w: path.join(wk.w, 'sotto') }, { ...wk, w: base }, { ...wk, w: path.join(base, '..', 'w-xx') }];
    const errs = bad.map(x => { try { W.checkWork(x); return 'ok'; } catch (e) { return e.code; } });
    fs.rmSync(path.join(wk.w, W.MARKER));
    let nm; try { W.checkWork(wk); } catch (e) { nm = e.code; }
    fs.writeFileSync(path.join(wk.w, W.MARKER), W.MARKER_TEXT);
    const jw = path.join(base, 'w-giunzione'); fs.symlinkSync(w.keep, jw, WIN ? 'junction' : 'dir');
    let jl; try { W.checkWork({ ...wk, w: jw }); } catch (e) { jl = e.code; }
    fs.unlinkSync(jw);
    fs.mkdirSync(wk.repo); fs.writeFileSync(path.join(wk.repo, 'f'), 'x');
    let rmf; try { W.removeRepo(wk, { rm: () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } }); } catch (e) { rmf = e.code; }
    W.removeWork(wk);
    ok(errs.every(e => e === 'work-unsafe') && nm === 'work-unsafe' && jl === 'work-unsafe' && rmf === 'cleanup-failed' && !fs.existsSync(wk.w) && fs.existsSync(path.join(w.keep, 'keep.txt')) && /^w-/.test(path.basename(wk.w)),
      'cartella di lavoro: fatta con mkdtemp (w-…); si cancella solo un pezzo sotto la base, non collegato, con il marcatore; un clone che non si cancella ferma tutto');

    // ---------------------------------------------------------------- niente terminale, conferma sbagliata
    console.log('runner degli esperimenti (K9): la conferma');
    clearFake(w);
    const f1 = writeExp(w, spec(w));
    const noTty = await runExp(w, f1, { tty: false });
    const wrong = await runExp(w, f1, { answer: '39', env: { ...w.env, HTTPS_PROXY: 'http://u:segreto@proxy.invalid:8080' } });
    const empty = await runExp(w, f1, { answer: '' });
    const near = await runExp(w, f1, { answer: '2.5' });
    const acAsk = new AbortController();
    const abortedAsk = await runExp(w, f1, { onAsk: () => acAsk.abort(), abort: acAsk.signal });
    const baseReal = fs.realpathSync.native(w.base);
    const info = infos(w);
    ok(noTty.code === 2 && /terminale/.test(noTty.out) && !noTty.asked.length && wrong.code === 1 && empty.code === 1 && near.code === 1 && abortedAsk.code === 1 && abortedAsk.asked.length === 1 && /Annullato/.test(wrong.out) && !recsOf(w).length && !logOf(w, 'prova-k9').length && !works(w).length &&
      noTty.spawns.length === 0 && wrong.spawns.length === 0 && near.spawns.length === 0 && abortedAsk.spawns.length === 0 && !fs.readdirSync(baseReal).some(n => n.endsWith('.lock')),
      'conferma: senza un terminale non parte (e non chiede); un tetto scritto sbagliato, vicino (2,5 per 2) o vuoto annulla, e anche un Ctrl+C mentre chiede; nessuna corsa, nessun registro, nessuna cartella, nessun lucchetto');
    ok(info.length >= 2 && info.some(x => x.arg === '--version') && info.some(x => x.arg === '--help') && info.every(x => x.cwd === baseReal) && /già stati eseguiti, dalla cartella/.test(wrong.out) &&
      wrong.out.includes('HTTPS_PROXY = http://***@proxy.invalid:8080') && !wrong.out.includes('segreto'),
      'conferma (CMP-RUN-18): claude --version e --help girano dalla cartella base, e la conferma lo dice; il proxy si mostra senza la password');
    // un registro comparso mentre si conferma (un altro runner senza lucchetto): la prima riga si scrive in esclusiva (CMP-RUN-14)
    const lpRace = R.logPath(baseReal, 'prova-k9');
    const worksBefore = works(w).length;
    const race = await runExp(w, f1, { onAsk: () => fs.writeFileSync(lpRace, 'di un altro\n') });
    const raceText = fs.readFileSync(lpRace, 'utf8');
    fs.rmSync(lpRace);
    ok(race.code === 2 && /appena stato creato/.test(race.out) && raceText === 'di un altro\n' && race.spawns.length === 0 && works(w).length === worksBefore,
      'registro (CMP-RUN-14): se il registro compare mentre si conferma, la testa non si scrive sopra (in esclusiva): non parte, e la cartella appena fatta se ne va');
    ok(/9\.9\.9/.test(wrong.out) && wrong.out.includes(fs.realpathSync(FAKE)) && wrong.out.includes(gp) && wrong.out.includes(fs.realpathSync(w.src)) && wrong.out.includes(w.sha) && /seme seme-prova/.test(wrong.out) &&
      /Ordine .*: (A B · B A|B A · A B) /.test(wrong.out) && /Caso peggiore: 20 × \$1\.00 = \$20\.00/.test(wrong.out) && /supera il tetto totale/.test(wrong.out) && wrong.out.includes(R.LIMITS[1]) && /Dichiara 10 corse previste/.test(wrong.out) &&
      /strumenti permessi: Read · Edit\(\.\/\*\*\)/.test(wrong.out) && /\(30\)|\(2\)/.test(wrong.asked[0]),
      'conferma (CMP-RUN-9): claude e git con percorso e versione, il repository vero e il commit, l\'ordine con il seme, il caso peggiore, gli strumenti per variante, i limiti, le corse da dichiarare nel pannello');

    // ---------------------------------------------------------------- una vera serie di corse con il finto
    console.log('runner degli esperimenti (K9): le corse');
    clearFake(w);
    const before = snapshot(w);
    // positivo: un clone normale con la config globale ostile lascia il canarino (la prova sa vedere un hook che gira)
    spawnSync('git', ['clone', '-q', w.src, path.join(root, 'clone-normale')], { env: { ...process.env, GIT_CONFIG_GLOBAL: w.hostile, GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
    const positive = canaries(w).length > 0;
    for (const c of canaries(w)) fs.rmSync(path.join(w.canary, c));
    const canaryDir = path.join(root, 'canarino-giunzione'); fs.mkdirSync(canaryDir); fs.writeFileSync(path.join(canaryDir, 'keep.txt'), 'resta\n');
    fs.writeFileSync(path.join(w.exp, 'task-main.md'), `fake:cost=1\nfake:push\nfake:noisy\nfake:junction=${canaryDir}\nScrivi il test del cruscotto.\n`);
    const five = { ...spec(w, { experiment: 'cinque', task: 'task-main.md', caps: { perRunUSD: 1, totalUSD: 5, maxTurns: 5, timeoutMin: 0.5 } }),
      variants: [{ name: 'A' }, { name: 'B', layer: 'harness', model: 'claude-sonnet-4-6', mcp: 'mcp-b.json', permissionMode: 'acceptEdits', allowedTools: ['Read', 'Bash(npm test)'] },
        { name: 'C', layer: 'context', memory: 'mem.md' }, { name: 'D', layer: 'loop', loop: 'loop.md' }, { name: 'E', layer: 'prompt', prompt: 'task-e.md' }] };
    const f5 = writeExp(w, five);
    const r5 = await runExp(w, f5);
    const recs = recsOf(w);
    const byV = Object.fromEntries(recs.map(r => [/\/ ([A-E])\]/.exec(r.stdin.split('\n')[0])[1], r]));
    const log5 = logOf(w, 'cinque');
    const runs5 = log5.filter(l => l.kind === 'run');
    const realBase = fs.realpathSync.native(w.base);
    const allowedEnv = new Set([...P.ENV_ALLOW, ...Object.keys(P.ADDED('x'))].map(k => (WIN ? k.toUpperCase() : k)));
    ok(r5.code === 3 && recs.length === 5 && Object.keys(byV).sort().join('') === 'ABCDE' && runs5.length === 5 && runs5.every(r => r.counted && P.SID_RE.test(r.session) && r.stop === 'done' && r.cost === 1 && r.version === '9.9.9') &&
      log5[log5.length - 1].kind === 'stop' && log5[log5.length - 1].reason === 'total-cap' && log5[0].seed === 'seme-prova' && j(runs5.map(r => r.variant)) === j(log5[0].order.slice(0, 5).map(i => log5[0].names[i])),
      `corse: una per variante nel primo blocco (${runs5.map(r => r.variant).join('')}), poi il tetto totale; il registro dice sessione, costo, turni, versione e motivo`);
    ok(recs.every(r => r.args[0] === '-p' && after(r.args, '--output-format') === 'stream-json' && after(r.args, '--setting-sources') === 'project' && r.args.includes('--strict-mcp-config') && after(r.args, '--max-turns') === '5' && after(r.args, '--max-budget-usd') === '1' &&
      !/dangerously|bypass|no-session-persistence/i.test(j(r.args)) && path.dirname(after(r.args, '--settings')).startsWith(realBase)) &&
      r5.spawns.every(s => s.opts.shell === false && s.cmd === process.execPath && s.args[0] === fs.realpathSync(FAKE) && !/cmd\.exe|powershell/i.test(s.cmd)),
      'corse (CMP-RUN-10): argomenti senza bypass, con setting-sources project, strict MCP, max-turns, max-budget-usd e le impostazioni del runner; lanciato senza shell, con Node e il cli.js, mai cmd.exe');
    ok(recs.every(r => r.stdin.split('\n')[0] === R.markerLine('cinque', /\/ ([A-E])\]/.exec(r.stdin)[1])) && byV.E.stdin.includes('Altro compito') && byV.A.stdin.includes('cruscotto') && !byV.E.stdin.includes('cruscotto'),
      'corse: il marcatore [platypus-exp: slug / variante] è la prima riga del prompt, che arriva da stdin; la variante del prompt ha il suo compito');
    // le variabili che il sistema operativo mette da sé in ogni processo, che il runner non può togliere (CMP-RUNNER-5):
    // macOS aggiunge __CF_USER_TEXT_ENCODING (l'utente e la codifica del testo, numeri)
    const osAdded = new Set(process.platform === 'darwin' ? ['__CF_USER_TEXT_ENCODING'] : []);
    const envBad = recs.flatMap(r => Object.keys(r.env).filter(k => !allowedEnv.has(WIN ? k.toUpperCase() : k) && !/^LC_/.test(k) && !osAdded.has(k)));
    ok(!envBad.length && recs.every(r => r.env.DISABLE_AUTOUPDATER === '1' && r.env.GIT_TERMINAL_PROMPT === '0' && r.env.NoDefaultCurrentDirectoryInExePath === '1' && r.env.GIT_CONFIG_NOSYSTEM === '1' &&
      r.env.GIT_CONFIG_GLOBAL.startsWith(realBase) && r.gitconfig && r.gitconfig.includes('[credential]\n\thelper =\n') && !/helper = \S/.test(r.gitconfig) && r.env.ANTHROPIC_API_KEY && !r.env.NODE_OPTIONS && !r.env.GITHUB_TOKEN && !r.env.PLATYPUS_PORT),
      'corse (CMP-RUN-5): l\'ambiente del figlio è la lista, più DISABLE_AUTOUPDATER, GIT_TERMINAL_PROMPT=0, NoDefaultCurrentDirectoryInExePath e una config git senza credenziali' + (envBad.length ? ' — in più: ' + [...new Set(envBad)].join(', ') : ''));
    const deny = r => { try { return JSON.parse(r.settingsFile).permissions.deny; } catch { return []; } };
    const rule = p => '/' + fwd(p).replace(/^([A-Za-z]):/, (m, d) => '/' + d.toLowerCase());
    const repoRule = `Edit(${rule(fs.realpathSync(w.src))}/**)`;
    const denyWanted = ['Read(~/.claude/**)', 'Edit(~/.claude/**)', 'Read(~/.ssh/**)', 'Edit(~/.ssh/**)', 'Edit(.git/**)', 'Edit(.claude/settings*.json)', 'Bash(git push:*)', repoRule, `Read(${rule(w.cfg)}/**)`, `Edit(${rule(w.cfg)}/**)`];
    const disallowed = r => r.args.slice(r.args.indexOf('--disallowedTools') + 1, r.args.indexOf('--allowedTools'));
    ok(recs.every(r => /[\\/]w-[^\\/]+[\\/]repo$/.test(r.cwd) && r.cwd.startsWith(realBase) && !r.files.claudeLocal && !r.files.mcpJson && !r.files.settings && !r.files.settingsLocal && r.remotes === '' && r.push !== 0 &&
      j(JSON.parse(r.settingsFile).hooks) === '{}' && j(Object.keys(JSON.parse(r.settingsFile)).sort()) === j(['hooks', 'permissions']) && denyWanted.every(x => deny(r).includes(x)) && r.args.indexOf('--disallowedTools') > 0 && j(disallowed(r)) === j(deny(r))),
      'corse (CMP-RUN-1, -4, -8, -15, -16): nel clone niente CLAUDE.local.md, .mcp.json, .claude/settings*.json, niente origin (git push fallisce); impostazioni con solo hooks {} e le regole deny (anche Edit di ~/.claude, ~/.ssh, Read e Edit della cartella di Claude Code, Edit del repository vero), le stesse in --disallowedTools');
    ok(byV.A.files.claudeMd === 'memoria del commit\n' && byV.C.files.claudeMd === 'memoria della variante\n' && recs.every(r => j(r.files.skills) === j(['base']) && r.files.agents === null) &&
      after(byV.B.args, '--model') === 'claude-sonnet-4-6' && after(byV.B.args, '--permission-mode') === 'acceptEdits' &&
      JSON.parse(byV.B.mcpFile).mcpServers.finto.command === process.execPath && byV.A.mcpFile === null && j(byV.B.args.slice(byV.B.args.indexOf('--allowedTools') + 1)) === j(['Read', 'Bash(npm test)']) && j(byV.A.args.slice(byV.A.args.indexOf('--allowedTools') + 1)) === j(['Read', 'Edit(./**)']) &&
      after(byV.D.args, '--append-system-prompt') === 'Verifica sempre prima di chiudere.\n' && !byV.A.args.includes('--model') && !byV.A.args.includes('--mcp-config') && !byV.A.args.includes('--permission-mode') && !byV.A.args.includes('--append-system-prompt'),
      'corse: ogni variante cambia solo quello che dichiara (memoria → CLAUDE.md, modello, modo, MCP, strumenti, loop); skill e agenti restano quelli del commit; il controllo resta quello del commit');
    const memRuns = recs.slice(1).map(r => r.memoryAtStart);
    const proj = path.join(w.cfg, 'projects', W.projectDirName(recs[0].cwd));
    const transcripts = fs.readdirSync(proj).filter(n => n.endsWith('.jsonl'));
    ok(memRuns.every(m => Array.isArray(m) && m.length === 0) && transcripts.length === 5 && runs5.every(r => transcripts.includes(r.session + '.jsonl')) && fs.readdirSync(path.join(proj, 'memory')).length === 0 &&
      fs.existsSync(path.join(other, 'keep.md')) && recs.every(r => r.cwd === recs[0].cwd),
      'corse (CMP-RUN-8, CMP-STAT-37): la memoria automatica di quel percorso è vuota a ogni corsa (la nota della corsa prima non c\'è), quella di un altro progetto resta; i transcript restano, tutti nella stessa cartella di progetto');
    ok(positive && snapshot(w) === before && !canaries(w).length && fs.existsSync(path.join(canaryDir, 'keep.txt')) && recs.filter(r => r !== byV.E).every(r => r.junction === true) && keptNoClone(w, 'cinque') && path.dirname(recs[0].cwd) === workOfLog(w, 'cinque'),
      'corse (CMP-RUN-1, -2, -3): il repository sorgente è intatto (riferimenti, HEAD, albero, config, hook); il post-checkout e core.fsmonitor (del sorgente e di una config globale ostile, che con un clone normale girano) non girano mai; una giunzione nel clone non porta la cancellazione fuori; fermato dal tetto, il clone se ne va e la cartella del registro resta per riprendere');
    // dal transcript della corsa al marcatore che K6 legge (CMP-CLI-4): la prima riga è quella di uno script (-p), e il marcatore
    // esce lo stesso, con la variante della corsa; P1 conta quel prompt
    const SS = require(path.join(__dirname, '..', 'src', 'core', 'compare', 'session'));
    const PP = require(path.join(__dirname, '..', 'src', 'core', 'compare', 'prompt'));
    const marks = runs5.map(r => {
      const f = path.join(proj, r.session + '.jsonl');
      const first = JSON.parse(fs.readFileSync(f, 'utf8').split('\n')[0]);
      const fp = SS.runOne(PP, SS.filesOf(f, { source: 'code' }), { secret: 'prova', ids: { prompt: PP.IDS } });
      return { sdk: first.turnOrigin === 'sdk' && first.entrypoint === 'sdk-cli' && first.promptSource === 'sdk' && first.origin === undefined, mk: fp._marker, typed: fp.P1 && fp.P1.value.typed, variant: r.variant };
    });
    ok(marks.length === 5 && marks.every(m => m.sdk && m.mk && m.mk.experiment === 'cinque' && m.mk.variant === m.variant && m.typed === 1),
      'corse → K6 (CMP-CLI-4): il transcript di ogni corsa ha la prima riga di claude -p (uno script) e il marcatore si legge lo stesso, con la variante giusta');
    const logText = fs.readFileSync(R.logPath(realBase, 'cinque'), 'utf8');
    ok(!/\u001b/.test(r5.out) && !/TESTO-DELLO-STREAM|rumoroso|titolo rubato/.test(r5.out) && !/cruscotto|TESTO-DELLO-STREAM|Altro compito|rumoroso/.test(logText) &&
      log5.filter(l => l.kind === 'run').every(l => j(Object.keys(l).sort()) === j(['attempt', 'charged', 'cost', 'counted', 'end', 'exit', 'kind', 'session', 'slot', 'start', 'stop', 'turns', 'variant', 'version'])),
      'corse (CMP-RUN-12): il testo dello stream e di stderr (anche con sequenze ANSI/OSC) non arriva mai al terminale; il registro ha solo valori controllati, niente prompt');

    // ---------------------------------------------------------------- i tetti e la chiusura dell'albero
    console.log('runner degli esperimenti (K9): i tetti');
    const capRun = async (slug, task, caps, o = {}) => {
      clearFake(w);
      fs.writeFileSync(path.join(w.exp, 'task-' + slug + '.md'), task);
      const t0 = Date.now();
      const file = writeExp(w, spec(w, { experiment: slug, task: 'task-' + slug + '.md', caps: { perRunUSD: 1, totalUSD: 1, maxTurns: 5, timeoutMin: 0.5, ...caps } }));
      const r = await runExp(w, file, o);
      const runs = logOf(w, slug).filter(l => l.kind === 'run');
      const rec = recsOf(w)[0];
      if (rec && rec.pid) procs.push(rec.pid);
      if (rec && rec.grandchild) procs.push(rec.grandchild);
      return { ...r, file, runs, rec, ms: Date.now() - t0, stop: logOf(w, slug).filter(l => l.kind === 'stop').pop() };
    };
    // CMP-CLI-1: Claude Code legge i CLAUDE.md delle cartelle sopra il progetto (provato sul claude vero): il runner li cerca
    {
      const top = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-sopra-')), deep = path.join(top, 'a', 'b');
      fs.mkdirSync(deep, { recursive: true });
      fs.writeFileSync(path.join(top, 'CLAUDE.local.md'), 'x'); fs.writeFileSync(path.join(deep, 'CLAUDE.md'), 'x');
      const mine = W.parentMemory(deep).filter(p => p.startsWith(top));
      fs.rmSync(top, { recursive: true, force: true });
      ok(j(mine) === j([path.join(deep, 'CLAUDE.md'), path.join(top, 'CLAUDE.local.md')]), 'memoria sopra (CMP-CLI-1): i CLAUDE.md e CLAUDE.local.md da una cartella fino alla radice, il più vicino prima');
      const above = path.join(path.dirname(w.base), 'CLAUDE.md');
      fs.writeFileSync(above, 'istruzioni che nessuno ha scelto\n');
      clearFake(w);
      const r0 = await runExp(w, writeExp(w, spec(w, { experiment: 'memoria-sopra-prima' })));
      fs.rmSync(above, { force: true });
      ok(r0.code === 2 && r0.asked.length === 0 && r0.out.includes(above) && /--setting-sources project/.test(r0.out) && !recsOf(w).length,
        'memoria sopra (CMP-CLI-1): un CLAUDE.md sopra la cartella di lavoro → non parte, prima della conferma, e lo nomina');
      const mid = await capRun('memoria-sopra-durante', 'fake:write-parent\nfake:cost=0.1\n', { perRunUSD: 0.2, totalUSD: 1 });
      ok(mid.runs.length === 1 && mid.stop && mid.stop.reason === 'error' && /CLAUDE\.md/.test(mid.out) && /--resume/.test(mid.out),
        `memoria sopra (CMP-CLI-1): una corsa scrive un CLAUDE.md nella cartella di lavoro → la corsa dopo non parte, l'esperimento si ferma e si riprende (${mid.runs.length} corsa, fermo: ${mid.stop && mid.stop.reason})`);
    }
    const over = await capRun('tetto-corsa', 'fake:overspend\n', {});
    ok(over.runs.length === 1 && over.runs[0].stop === 'run-cap' && over.runs[0].counted && over.runs[0].cost === null && over.runs[0].charged >= 1 && over.rec && over.rec.hung && over.ms < 20000 && !alive(over.rec.pid) && over.stop.reason === 'total-cap',
      `tetti: la stima dallo stream passa il tetto per corsa → la corsa si chiude (${over.ms} ms), conta, e senza result vale almeno il tetto (${over.runs[0] && over.runs[0].charged})`);
    const exact = await capRun('turni-giusti', 'fake:turns=5\nfake:cost=0.5\n', { maxTurns: 5 });
    ok(exact.runs.length === 1 && exact.runs[0].stop === 'done' && exact.runs[0].turns === 5, 'tetti: esattamente maxTurns risposte non chiudono la corsa (si chiude solo oltre)');
    const turns = await capRun('tetto-turni', 'fake:many-turns=8\n', { maxTurns: 5 });
    ok(turns.runs.length === 1 && turns.runs[0].stop === 'turns' && turns.runs[0].counted && turns.runs[0].charged >= 1 && turns.rec && !alive(turns.rec.pid), 'tetti: più turni di maxTurns → la corsa si chiude, conta, vale almeno il tetto');
    const slow = await capRun('tetto-tempo', 'fake:hang\n', { timeoutMin: 0.03 });
    ok(slow.runs.length === 1 && slow.runs[0].stop === 'timeout' && slow.runs[0].counted && slow.runs[0].charged === 1 && slow.ms < 20000 && slow.rec && !alive(slow.rec.pid), `tetti: appeso oltre timeoutMin → chiuso (${slow.ms} ms), conta, vale il tetto per corsa`);
    const big = await capRun('tetto-result', 'fake:cost=1.5\n', {});
    ok(big.runs.length === 1 && big.runs[0].stop === 'run-cap' && big.runs[0].cost === 1.5 && big.runs[0].charged === 1.5 && big.code === 3, 'tetti: un result oltre il tetto per corsa si registra come run-cap e conta il costo vero');
    const tot = await capRun('tetto-totale', 'fake:cost=1\n', { totalUSD: 2.5 });
    ok(tot.runs.length === 2 && tot.stop.reason === 'total-cap' && tot.stop.spent === 2 && /tetto totale/.test(tot.out), 'tetti: prima di ogni corsa, speso + tetto per corsa oltre il totale → si ferma (2 corse con 2,50 $)');
    const gc = await capRun('nipote', 'fake:grandchild\n', { timeoutMin: 0.03 });
    await sleep(300);
    ok(gc.rec && gc.rec.grandchild && !alive(gc.rec.grandchild) && !alive(gc.rec.pid) && gc.runs[0].stop === 'timeout' && keptNoClone(w, 'nipote'),
      'albero (CMP-RUN-7): un figlio che ha lanciato un nipote → tutti e due chiusi (taskkill /T su Windows, il gruppo su POSIX); il clone se ne va');
    // CMP-RUN-13: dopo un'uscita normale quello che resta dell'albero si chiude; se non si chiude, ci si ferma
    const orphan = await capRun('orfano', 'fake:orphan\nfake:cost=0.5\n', {}, { tree: 'real' });
    await sleep(300);
    ok(orphan.rec && orphan.rec.grandchild && !alive(orphan.rec.grandchild) && orphan.runs.length === 1 && orphan.runs[0].stop === 'done' && orphan.stop.reason === 'total-cap',
      'albero (CMP-RUN-13): claude finisce bene ma lascia un nipote staccato → dopo la corsa il nipote si chiude (Windows: i discendenti nati dopo l\'inizio; POSIX: il gruppo)');
    if (WIN) {
      // un intermedio che lancia un nipote ed esce mentre claude gira: dopo, dal PID di claude il nipote non si trova più;
      // lo trova solo la raccolta periodica (qui ogni 300 ms invece di 5 s)
      // l'intermedio vive tre raccolte più un secondo, misurate qui: su un desktop una raccolta è sotto il secondo, sul runner
      // Windows della CI qualche secondo, e con 1,5 s fissi nessuna raccolta lo trovava vivo (CMP-RUNNER-6)
      const pe = P.psEnv({ PSModulePath: 'C:\\Users\\x\\Documents\\WindowsPowerShell\\Modules;C:\\Program Files\\WindowsPowerShell\\Modules', TEMP: 'C:\\t' }, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
      ok(pe.PSModulePath === 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules' && pe.TEMP === 'C:\\t', 'albero (CMP-RUNNER-6): il PowerShell della raccolta cerca i comandi solo nei moduli di Windows (nessun modulo messo altrove prende il posto di CimCmdlets)');
      const par = { psmoduleanalysiscachepath: 'C:\\cache\\m.txt', FOO: 'x', Path: 'C:\\bin' }, se = P.scanEnv(par, P.childEnv(par, {}, 'win32')), ce = P.childEnv(par, {}, 'win32');
      ok(se.PSModuleAnalysisCachePath === 'C:\\cache\\m.txt' && se.Path === 'C:\\bin' && !('FOO' in se) && !Object.keys(ce).some(k => /analysiscache/i.test(k)) && !('PSModuleAnalysisCachePath' in P.scanEnv({ FOO: 'x' }, {})),
        'albero (CMP-RUNNER-8): la raccolta riceve la cache dei moduli di PowerShell, se c\'è (senza, sulla CI una raccolta costava 22 s); claude no');
      // la raccolta si misura con l'ambiente che il runner le dà (sulla CI quello completo era veloce e quello del runner no);
      // le raccolte della corsa passano da un involucro che ne prende i tempi, scritti nel messaggio
      const runEnv = P.scanEnv(w.env, P.childEnv(w.env, {}, 'win32')), realTree = P.treeOps({ platform: 'win32', env: runEnv }), scans = [];
      const timedTree = { kill: realTree.kill, scan: async (...a) => { const t = Date.now(); const r = await realTree.scan(...a); scans.push(Date.now() - t); return r; } };
      const s0 = Date.now(); await P.winScan(runEnv, [process.pid], Date.now(), []); const scanMs = Date.now() - s0;
      const life = Math.max(1500, 3 * scanMs + 1000);
      const relay = await capRun('staffetta', 'fake:relay=' + life + '\nfake:cost=0.5\n', { timeoutMin: Math.max(0.5, (life + 30000) / 60000) }, { pollMs: 300, tree: timedTree });
      await sleep(300);
      ok(relay.rec && relay.rec.grandchild && relay.rec.midExited && !alive(relay.rec.grandchild) && relay.runs[0].stop === 'done',
        `albero (CMP-RUN-13): un nipote il cui padre è già uscito si chiude lo stesso, perché la raccolta dei discendenti gira anche mentre claude è vivo (una raccolta ${scanMs} ms, l'intermedio vive ${life} ms; ${scans.length} raccolte nella corsa, la più lenta ${Math.max(0, ...scans)} ms)`);
      const real = P.treeOps({ platform: 'win32', env: P.childEnv(w.env, {}, 'win32') });
      const stuck = await capRun('resta', 'fake:orphan\nfake:cost=0.1\n', { totalUSD: 5 }, { tree: { scan: real.scan, kill: () => {} } });
      const gpid = stuck.rec && stuck.rec.grandchild;
      if (gpid) procs.push(gpid);
      ok(gpid && alive(gpid) && stuck.code === 3 && stuck.runs.length === 1 && stuck.stop.reason === 'leftover' && stuck.out.includes(String(gpid)) && /chiudili tu/.test(stuck.out),
        'albero (CMP-RUN-13): se un processo della corsa non si chiude, l\'esperimento si ferma dopo quella corsa e stampa il PID' + (process.env.K9_DEBUG ? j({ gpid, a: gpid && alive(gpid), code: stuck.code, n: stuck.runs.length, stop: stuck.stop, out: stuck.out.slice(-400) }) : ''));
      if (gpid) { try { process.kill(gpid); } catch {} }
    } else ok(true, 'albero (CMP-RUN-13): la raccolta periodica e il fermo per un processo rimasto si provano su Windows (su POSIX vale il gruppo)');

    // ---------------------------------------------------------------- nessuna sessione: si riprova al massimo due volte
    console.log('runner degli esperimenti (K9): senza sessione, Ctrl+C, --resume');
    const two = await capRun('riprova', 'fake:no-init-times=2\nfake:cost=1\n', {});
    ok(two.runs.length === 3 && two.runs.slice(0, 2).every(r => !r.counted && r.stop === 'no-session' && r.charged === 0) && two.runs[2].counted && two.runs.every(r => r.slot === two.runs[0].slot) && j(two.runs.map(r => r.attempt)) === j([1, 2, 3]),
      'senza sessione (regola 4): non è una corsa; lo stesso posto si riprova, qui alla terza volta parte');
    const five2 = await capRun('mai', 'fake:no-init-times=9\n', {});
    ok(five2.runs.length === 3 && five2.runs.every(r => !r.counted) && five2.stop.reason === 'no-session' && five2.code === 3 && recsOf(w).length === 3,
      'senza sessione: al massimo due nuovi tentativi, poi l\'esperimento si ferma (riprendibile), nessun quarto tentativo');
    // --resume dopo il fermo: la cartella del registro deve passare i controlli; poi lo stesso posto si riprova
    const maiDir = workOfLog(w, 'mai');
    fs.rmSync(path.join(maiDir, W.MARKER));
    const unsafe = await runExp(w, five2.file, { resume: true });
    fs.writeFileSync(path.join(maiDir, W.MARKER), W.MARKER_TEXT);
    fs.writeFileSync(path.join(w.cfg, 'fake', 'no-init-count'), '9');
    const maiBack = await runExp(w, five2.file, { resume: true });
    const maiRuns = logOf(w, 'mai').filter(l => l.kind === 'run');
    const maiRec = recsOf(w).filter(r => !r.noInit);
    ok(unsafe.code === 2 && /marcatore/.test(unsafe.out) && !unsafe.asked.length && maiBack.code === 3 && maiRuns.length === 4 && maiRuns[3].counted && maiRuns[3].slot === maiRuns[0].slot &&
      maiRec.length === 1 && path.dirname(maiRec[0].cwd) === maiDir,
      'resume (regola 4, CMP-RUNNER-2): la cartella del registro senza marcatore → non riprende; con il marcatore, il posto rimasto senza sessione si riprova nella stessa cartella');

    // ---------------------------------------------------------------- Ctrl+C, una corsa fermata conta, --resume
    clearFake(w);
    fs.writeFileSync(path.join(w.exp, 'task-int.md'), 'fake:hang-once\nfake:cost=1\n');
    const fi = writeExp(w, spec(w, { experiment: 'interrotto', task: 'task-int.md', caps: { perRunUSD: 1, totalUSD: 3, maxTurns: 5, timeoutMin: 0.5 } }));
    const ac = new AbortController();
    const pr = runExp(w, fi, { abort: ac.signal });
    let hung = null;
    for (let i = 0; i < 200 && !hung; i++) { await sleep(50); hung = recsOf(w).find(r => r.hung); }
    // un secondo runner sullo stesso esperimento, mentre il primo gira: rifiutato prima della conferma (CMP-RUN-14)
    const second = await runExp(w, fi);
    const lockFile = R.lockPath(fs.realpathSync.native(w.base), 'interrotto');
    const lockedNow = fs.existsSync(lockFile) && /^\d+\n$/.test(fs.readFileSync(lockFile, 'utf8'));
    ac.abort();
    const ri = await pr;
    const li = logOf(w, 'interrotto');
    const ir = li.filter(l => l.kind === 'run');
    ok(hung && ri.code === 130 && ir.length === 1 && ir[0].stop === 'interrupted' && ir[0].counted && ir[0].charged === 1 && li[li.length - 1].reason === 'interrupted' && !alive(hung.pid) && keptNoClone(w, 'interrotto') && /--resume/.test(ri.out),
      'Ctrl+C: la corsa in corso si chiude e conta (vale il tetto per corsa); il clone se ne va, la cartella del registro resta, e il runner dice come riprendere');
    ok(second.code === 2 && /Un altro runner/.test(second.out) && second.out.includes(lockFile) && !second.asked.length && lockedNow && !fs.existsSync(lockFile) &&
      logOf(w, 'interrotto').filter(l => l.kind === 'plan').length === 1,
      'lucchetto (CMP-RUN-14): un secondo runner sullo stesso esperimento si rifiuta prima della conferma (con il PID e il file del lucchetto); alla fine il lucchetto se ne va');
    fs.writeFileSync(lockFile, '12345\n');
    const stale = await runExp(w, fi, { resume: true });
    fs.rmSync(lockFile);
    ok(stale.code === 2 && /PID 12345/.test(stale.out) && !stale.asked.length, 'lucchetto: uno rimasto da un runner morto si dice (PID) e si cancella a mano');
    const again = await runExp(w, fi);
    const resumed = await runExp(w, fi, { resume: true });
    const lr = logOf(w, 'interrotto').filter(l => l.kind === 'run');
    const headI = logOf(w, 'interrotto')[0];
    ok(again.code === 2 && /--resume/.test(again.out) && resumed.code === 3 && lr.length === 3 && lr[0].slot === 0 && j(lr.slice(1).map(r => r.slot)) === j([1, 2]) && lr.every(r => r.counted) &&
      lr.every(r => r.variant === headI.names[headI.order[r.slot]]) && /ne restano 19/.test(resumed.out) && /già spesi \$1\.00/.test(resumed.out) && logOf(w, 'interrotto').filter(l => l.kind === 'plan').length === 1 &&
      resumed.out.includes(workOfLog(w, 'interrotto')),
      'resume (regole 3, 5): senza --resume un registro esistente si rifiuta; --resume continua lo stesso calendario (ogni posto con la variante del registro) dal posto dopo, la corsa interrotta non si rifà, la spesa si somma');
    // fino alla fine, con il tetto totale alzato (i tetti possono cambiare): una sola cartella, una sola chiave di progetto
    const fiAll = writeExp(w, spec(w, { experiment: 'interrotto', task: 'task-int.md', caps: { perRunUSD: 1, totalUSD: 30, maxTurns: 5, timeoutMin: 0.5 } }));
    const full = await runExp(w, fiAll, { resume: true });
    const lf = logOf(w, 'interrotto');
    const lfRuns = lf.filter(l => l.kind === 'run');
    const cwds = new Set(recsOf(w).map(r => r.cwd));
    ok(full.code === 0 && lfRuns.length === 20 && j(lfRuns.map(r => r.slot).sort((a, b) => a - b)) === j([...Array(20).keys()]) && lfRuns.every(r => r.counted && r.variant === headI.names[headI.order[r.slot]]) &&
      cwds.size === 1 && path.dirname([...cwds][0]) === workOfLog(w, 'interrotto') && !fs.existsSync(workOfLog(w, 'interrotto')) && lf[lf.length - 1].reason === 'complete',
      'resume (CMP-RUNNER-2): tre invocazioni, venti corse, tutte nella stessa cartella (una chiave di progetto); a esperimento finito la cartella se ne va');
    fs.writeFileSync(path.join(w.exp, 'task-int.md'), 'fake:cost=1\nun altro compito\n');
    const changed = await runExp(w, fi, { resume: true });
    // la memoria di una variante cambiata tra un fermo e un --resume: il file dell'esperimento è cambiato
    clearFake(w);
    fs.writeFileSync(path.join(w.exp, 'mem-r.md'), 'memoria uno\n');
    const fm = writeExp(w, { ...spec(w, { experiment: 'memoria', task: 'task-1m.md', caps: { perRunUSD: 1, totalUSD: 1, maxTurns: 5, timeoutMin: 0.5 } }), variants: [{ name: 'A' }, { name: 'C', layer: 'context', memory: 'mem-r.md' }] },
      { 'task-1m.md': 'fake:cost=1\n' });
    const m1 = await runExp(w, fm);
    fs.writeFileSync(path.join(w.exp, 'mem-r.md'), 'memoria due\n');
    const m2 = await runExp(w, fm, { resume: true });
    const none = await runExp(w, writeExp(w, spec(w, { experiment: 'mai-partito' })), { resume: true });
    ok(changed.code === 2 && /cambiato/.test(changed.out) && none.code === 2 && /Niente da riprendere/.test(none.out) && m1.code === 3 && m2.code === 2 && /cambiato/.test(m2.out),
      'resume: con il compito o il contenuto della memoria di una variante cambiati si rifiuta; senza registro non c\'è niente da riprendere');

    // ---------------------------------------------------------------- uno slug ostile, un clone che non si cancella
    clearFake(w);
    const parentBefore = fs.readdirSync(path.dirname(realBase)).sort();
    fs.writeFileSync(path.join(w.exp, 'task-1.md'), 'fake:cost=1\n');
    const dots = await runExp(w, writeExp(w, spec(w, { experiment: '..', task: 'task-1.md', caps: { perRunUSD: 1, totalUSD: 1, maxTurns: 5, timeoutMin: 0.5 } })));
    const dotRec = recsOf(w)[0];
    ok(dots.code === 3 && dotRec && path.dirname(path.dirname(dotRec.cwd)) === realBase && j(fs.readdirSync(path.dirname(realBase)).sort()) === j(parentBefore) && fs.existsSync(R.logPath(realBase, '..')) &&
      path.dirname(R.logPath(realBase, '..')) === realBase && dotRec.stdin.startsWith('[platypus-exp: .. / '),
      'slug ostile (CMP-RUN-3): con «..» la cartella di lavoro resta <base>/w-…, niente fuori dalla base, il registro si chiama con l\'hash dello slug');
    clearFake(w);
    const busy = await runExp(w, writeExp(w, spec(w, { experiment: 'occupato', task: 'task-1.md', caps: { perRunUSD: 1, totalUSD: 3, maxTurns: 5, timeoutMin: 0.5 } })),
      { rm: (p, o) => { if (/[\\/]repo$/.test(p)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fs.rmSync(p, o); } });
    const lb = logOf(w, 'occupato');
    ok(busy.code === 3 && lb.filter(l => l.kind === 'run').length === 1 && lb[lb.length - 1].reason === 'cleanup-failed' && /non si cancella/.test(busy.out) && recsOf(w).length === 1,
      'cancellazione (CMP-RUN-3): un clone che non si cancella ferma l\'esperimento dopo la corsa (registrata); nessun clone in una cartella sporca');
  } finally {
    for (const pid of procs) { try { process.kill(pid); } catch {} }
    await sleep(100);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

module.exports = { run };
if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-experiment-runner');
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } })
    .then(() => { done(); console.log(`${pass} ok, ${fail} falliti`); process.exit(fail ? 1 : 0); })
    .catch(e => { console.error(e); process.exit(1); });
}
