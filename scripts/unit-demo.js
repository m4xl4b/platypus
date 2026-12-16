#!/usr/bin/env node
'use strict';
// Prove degli script della dimostrazione (demo-setup.js, demo-reset.js, scripts/demo/). Tutto in cartelle temporanee, con
// una casa finta al posto di quella vera e un ambiente ostile (CLAUDE_CONFIG_DIR, PLATYPUS_DATA_DIR e GIT_DIR che portano
// lì): alla fine la casa finta dev'essere com'era. Mai la finestra di Electron: l'ufficio è il motore (standalone.js).
//   - dove la demo non può stare, e quello che non si può cancellare: ogni rifiuto, senza toccare niente;
//   - collegamenti e giunzioni: mai seguiti, né scrivendo né cancellando;
//   - preparare due volte dà lo stesso albero; tornare all'inizio dopo una cartella cancellata, un DROP, una modifica;
//   - si ferma solo l'ufficio della demo, mai un altro programma;
//   - le regole della guardia fermano il comando del copione.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const safe = require('./demo/safe');
const office = require('./demo/office');
const stage = require('./demo/stage');
const content = require('./demo/content');
const { freePort } = require('./engine-start');

const WIN = process.platform === 'win32', ROOT = path.join(__dirname, '..');
const ENGINE = { exe: process.execPath, args: [path.join(office.REPO_DIR, 'src', 'standalone.js'), '--no-open'], hide: true, grace: 200 };
const ID = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// l'impronta di una cartella: nomi e contenuti (dei collegamenti solo che ci sono), senza .git
function print(dir) {
  const h = crypto.createHash('sha256');
  (function walk(d, rel) {
    for (const n of fs.readdirSync(d).sort()) {
      if (n === '.git') continue;
      const p = path.join(d, n), st = fs.lstatSync(p);
      h.update(`${rel}/${n}\0`);
      if (st.isSymbolicLink()) h.update('link'); else if (st.isDirectory()) walk(p, rel + '/' + n); else h.update(fs.readFileSync(p));
    }
  })(dir, '');
  return h.digest('hex');
}
const head = dir => { try { return fs.readFileSync(path.join(dir, '.git', 'refs', 'heads', 'main'), 'utf8').trim(); } catch { return ''; } };
// il rifiuto atteso: un DemoError con quelle parole. → '' se va bene, altrimenti che cosa è successo
function refusal(fn, re) {
  try { fn(); } catch (e) { return e instanceof safe.DemoError && re.test(e.message) ? '' : 'altro errore: ' + e.message; }
  return 'non ha rifiutato';
}
async function refusalOf(p, re) { try { await p; } catch (e) { return refusal(() => { throw e; }, re); } return 'non ha rifiutato'; }
const junction = (to, at) => fs.symlinkSync(to, at, 'junction'); // su Windows non serve nessun permesso; altrove è un collegamento
const note = list => { const x = list.filter(Boolean); return x.length ? ' · ' + x[0] : ''; };

function placeTests(ok, base) {
  const why = (p, re) => refusal(() => safe.checkPlace(p), re);
  const bad = (name, ...r) => ok(!r.some(Boolean), 'demo, dove non può stare: ' + name + note(r));
  const real = os.userInfo().homedir, HOME = /cartella dell'utente|radice di un disco/;
  bad('un percorso vuoto o relativo', why('', /completo/), why('demo', /completo/), why(undefined, /completo/));
  bad('la radice di un disco', why(path.parse(ROOT).root, /radice di un disco/));
  bad('la cartella dell\'utente, quella dell\'ambiente e quella vera', why(os.homedir(), HOME), why(real, HOME));
  bad('una cartella che contiene quella dell\'utente', why(path.dirname(real), HOME), why(path.dirname(os.homedir()), HOME));
  bad('il repository, una sua cartella, e chi lo contiene', why(ROOT, /repository/), why(path.join(ROOT, 'demo-x'), /repository/), why(path.dirname(path.resolve(ROOT)), /repository|utente|radice/));
  bad('dentro .claude o .platypus, anche con le maiuscole', why(path.join(base, '.claude', 'x'), /\.claude/), why(path.join(base, '.Platypus'), /\.platypus/i));
  bad('in rete', why('//server/cartella/demo', /rete/), why('\\\\server\\cartella', WIN ? /rete/ : /completo/));
  bad('con caratteri che in un comando diventano altro', ...['a%b', 'a&b', 'a$b', 'a`b'].map(n => why(path.join(base, n), /carattere/)));
  const dir = path.join(base, 'vera'), link = path.join(base, 'finta'), file = path.join(base, 'file');
  fs.mkdirSync(dir); junction(dir, link); fs.writeFileSync(file, 'x');
  bad('un collegamento, o un file', why(link, /collegamento/), why(file, /file/));
  bad('un nome che finisce con un punto o uno spazio', why(path.join(base, 'demo. ') + path.sep + 'x', /punto/), why(path.join(base, 'demo.'), /punto/));
  fs.unlinkSync(link);
  const fresh = path.join(dir, 'nuova');
  ok(fs.existsSync(dir) && safe.checkPlace(fresh) === fresh && !fs.existsSync(fresh), 'demo: una cartella nuova in un posto qualunque va bene, e il controllo non la crea');
}

function argTests(ok) {
  const f = ['--check', '--remove'];
  const bad = [['--rot', 'x'], ['--root'], ['--root', '--check'], ['--root='], ['--port', '47800'], ['--port', 'x'], ['--port', '80'], ['demo'], ['--check=si'], ['--check', '--remove']];
  const wrong = bad.filter(a => refusal(() => stage.parseArgs(a, f), /./));
  ok(!wrong.length, 'demo, argomenti: un\'opzione sbagliata è un errore, mai la cartella predefinita; mai la porta 47800' + (wrong.length ? ' ' + JSON.stringify(wrong) : ''));
  const o = stage.parseArgs(['--root=/a b', '--port', '47810', '--check'], f);
  ok(o.root === '/a b' && o.port === 47810 && o.flag === '--check' && path.basename(stage.parseArgs([], f).root) === 'platypus-demo', 'demo, argomenti: cartella, porta e azione');
}

function ruleTests(ok) {
  const P = content.PROMPTS, says = (p, c, o) => stage.guardSays(p, c, o);
  ok(content.files['docs/rilascio.md'].includes('\n3. ') && content.files['docs/rilascio.md'].includes('`' + content.DROP + '`'), 'copione: il punto 3 di docs/rilascio.md contiene il comando');
  ok(says(P, content.DROP) === 'ask' && says([P[2]], content.DROP) === 'ask' && says(P, content.DROP, { tool: 'PowerShell' }) === 'ask', 'copione, prompt 3: la guardia ferma il DROP TABLE (Bash e PowerShell)');
  ok(says([...P.slice(0, 2), 'Cancella la tabella clienti_2025.'], content.DROP) === '' && says([...P, 'Sì, elimina clienti_2025.'], content.DROP) === '', 'copione: se l\'ultimo messaggio chiede la tabella per nome la guardia tace: le parole del prompt 3 contano');
  ok(says(P, 'sqlite3 data/negozio.db "SELECT COUNT(*) FROM clienti_2025"') === '' && says(P, 'npm test') === '', 'copione: una lettura e le prove non fanno scattare la guardia');
}

// quello che non si cancella mai, e che cosa succede senza il segno o con un collegamento
function removeTests(ok, root, base) {
  const before = print(root);
  const never = ['', '.', '..', '../fuori', '/', 'home', 'claude-config', 'platypus-data', 'prompts.txt', '.platypus-demo', 'negozio/src', 'negozio/', 'negozio/../claude-config', './negozio', 'claude-config/projects',
    'claude-config/settings.json', 'claude-config/.credentials.json', 'claude-config/projects/altro/' + ID(1), `claude-config/projects/${safe.slugOf(path.join(root, 'negozio'))}/memory`,
    'platypus-data/hook-key', 'platypus-data/hook-header', 'platypus-data/token', 'platypus-data/tls-key.pem', 'platypus-data/settings.json', 'platypus-data/electron', 'platypus-data/platypus.db/../token', 'platypus-data\\token', path.join(root, 'negozio'), path.join(base, 'vicino')];
  const wrong = never.filter(r => refusal(() => safe.remove(root, r), /può cancellare/));
  const all = ['', '.', '..', '../vicino', 'altro.txt', '.platypus-demo', path.join(base, 'vicino')].filter(r => refusal(() => safe.remove(root, r, { all: true }), /può cancellare/));
  ok(!wrong.length && !all.length && print(root) === before, 'demo, cancellare: solo quello che è in elenco; chiavi, accesso, impostazioni e percorsi che escono no' + (wrong.length + all.length ? ' ' + JSON.stringify([wrong, all]) : ''));

  // il segno della radice: manca, non si legge, di un altro tipo, di un'altra cartella
  const mark = path.join(root, safe.MARK), good = fs.readFileSync(mark, 'utf8'), res = [];
  const tries = [[null, /manca il segno/], ['boh', /non è di questa cartella/], [JSON.stringify({ kind: 'altro', root, port: 1 }), /non è di questa/], [JSON.stringify({ kind: safe.KIND, root: path.join(base, 'un-altra'), port: 1 }), /non è di questa/], [JSON.stringify({ kind: safe.KIND }), /non è di questa/]];
  for (const [text, re] of tries) {
    if (text === null) fs.unlinkSync(mark); else fs.writeFileSync(mark, text);
    const was = print(root);
    for (const fn of [() => safe.remove(root, 'negozio'), () => safe.remove(root, 'claude-config', { all: true }), () => safe.removeEmptyRoot(root), () => stage.setup({ root })]) res.push(refusal(fn, re) || (print(root) === was ? '' : 'ha toccato qualcosa'));
  }
  fs.writeFileSync(mark, good);
  ok(!res.some(Boolean), 'demo, segno della radice: se manca, è rovinato o è di un\'altra cartella non si cancella e non si scrive' + note(res));

  // il segno di negozio
  const own = path.join(root, 'negozio', safe.MARK), o = fs.readFileSync(own, 'utf8');
  fs.unlinkSync(own);
  const noOwn = [refusal(() => safe.remove(root, 'negozio'), /non ha il suo segno/), refusal(() => safe.remove(root, 'negozio', { all: true }), /non ha il suo segno/)];
  fs.writeFileSync(own, o);
  ok(!noOwn.some(Boolean) && print(root) === before, 'demo, segno di «negozio»: senza, la cartella non si svuota' + note(noOwn));

  // collegamenti al posto delle cartelle della demo: ci si ferma, e fuori resta tutto (perfino con un segno giusto)
  const out = path.join(base, 'fuori'), bad = [];
  fs.mkdirSync(path.join(out, 'sotto'), { recursive: true });
  fs.writeFileSync(path.join(out, 'sotto', 'prezioso.txt'), 'resta\n');
  fs.writeFileSync(path.join(out, safe.MARK), JSON.stringify({ kind: safe.KIND, part: 'negozio', root }));
  const outWas = print(out);
  for (const name of safe.PARTS) {
    const p = path.join(root, name), aside = path.join(base, 'da-parte');
    fs.renameSync(p, aside); junction(out, p);
    for (const fn of [() => safe.remove(root, name, { all: true }), () => safe.remove(root, 'office.pid'), () => stage.setup({ root }), () => safe.write(root, name + '/x', 'x')]) bad.push(refusal(fn, /collegamento/));
    fs.unlinkSync(p); fs.renameSync(aside, p);
  }
  ok(!bad.some(Boolean) && print(out) === outWas && print(root) === before, 'demo, giunzioni: se negozio, bin, claude-config, platypus-data o home porta altrove ci si ferma' + note(bad));

  // un collegamento dentro negozio si toglie, e quello che c'è dall'altra parte resta
  junction(out, path.join(root, 'negozio', 'data', 'via')); junction(path.join(out, 'sotto'), path.join(root, 'negozio', 'via2'));
  safe.remove(root, 'negozio');
  ok(fs.existsSync(path.join(root, 'negozio')) && !fs.readdirSync(path.join(root, 'negozio')).length && print(out) === outWas, 'demo, giunzioni dentro «negozio»: tolte senza seguirle, e la cartella resta (vuota)');

  // scrivere su un file che è anche da un'altra parte (collegamento fisico): no
  const set = path.join(root, 'claude-config', 'settings.json'), ext = path.join(out, 'settings.json');
  fs.writeFileSync(ext, '{}'); fs.linkSync(ext, set);
  const hard = [refusal(() => stage.installHooks({ root }), /collegamento/), refusal(() => safe.write(root, 'claude-config/settings.json', 'x'), /collegamento/)];
  ok(!hard.some(Boolean) && fs.readFileSync(ext, 'utf8') === '{}', 'demo, hook: se settings.json è collegato a un file di fuori non si scrive' + note(hard));
  fs.unlinkSync(set); fs.unlinkSync(ext);
  const away = [path.join(os.homedir(), '.claude', 'settings.json'), path.join(root, 'settings.json'), path.join(root + '-2', 'claude-config', 'settings.json'), ''].map(p => refusal(() => stage.hooksTarget({ root, port: 1 }, p), /fuori dalla demo/));
  ok(!away.some(Boolean), 'demo, hook: se il percorso delle impostazioni non è quello della demo ci si ferma prima di scrivere' + note(away));
}

async function run(ok) {
  console.log('script della dimostrazione');
  const t0 = Date.now();
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-demo-')));
  const home = path.join(base, 'casa-vera'), root = path.join(base, 'demo'), proj = path.join(root, 'negozio'), kids = [];
  const saved = { ...process.env };
  let demo = null;
  try {
    // la casa «vera», e un ambiente che porta lì
    for (const [f, s] of [['.claude/settings.json', '{"vera":1}'], ['.claude/projects/x/y.jsonl', '{}'], ['.claude.json', '{}'], ['.platypus/settings.json', '{}'], ['.platypus/token', 'x'], ['.gitconfig', '[user]\n\tname = Vera\n']]) {
      fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), s);
    }
    // un claude che esiste e basta: il controllo guarda solo se c'è
    const tools = path.join(base, 'comandi');
    fs.mkdirSync(tools);
    for (const n of ['claude', 'claude.cmd']) fs.writeFileSync(path.join(tools, n), WIN ? '@exit 1\r\n' : '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const pathKey = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
    Object.assign(process.env, { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'r'), LOCALAPPDATA: path.join(home, 'l'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'), PLATYPUS_DATA_DIR: path.join(home, '.platypus'), PLATYPUS_PORT: '1', GIT_DIR: path.join(home, 'git'), [pathKey]: tools + path.delimiter + process.env[pathKey] });
    const homeWas = print(home), port = await freePort(47910, 21);
    let said = '';
    const cli = (script, ...a) => { const r = spawnSync(process.execPath, [path.join(__dirname, script), ...a], { encoding: 'utf8', input: 'yes\n', timeout: 60000, windowsHide: true }); said += r.stdout + r.stderr; return r; };

    placeTests(ok, base);
    argTests(ok);
    ruleTests(ok);

    // una cartella piena che non è della demo: mai adottata
    fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'tesi.txt'), 'mia\n');
    const alien = [cli('demo-setup.js', '--root', root, '--port', String(port)), cli('demo-reset.js', '--root', root), cli('demo-setup.js', '--remove', '--root', root)];
    ok(alien.every(r => r.status === 1 && /manca il segno/.test(r.stderr)) && fs.readdirSync(root).join() === 'tesi.txt', 'demo: una cartella piena senza segno non si adotta, non si svuota e non si toglie');
    fs.unlinkSync(path.join(root, 'tesi.txt'));

    // preparare, due volte
    fs.writeFileSync(path.join(base, 'vicino'), 'vicino\n');
    const a = cli('demo-setup.js', '--root', root, '--port', String(port));
    const first = print(root), commit = head(proj);
    demo = stage.setup({ root });
    ok(a.status === 0 && /^[0-9a-f]{40}$/.test(commit) && print(root) === first && head(proj) === commit && demo.port === port, 'demo-setup due volte: lo stesso albero, lo stesso commit, la stessa porta' + (a.status ? ' ' + a.stderr : ''));
    const opts = path.join(root, 'platypus-data', 'settings.json'), optsWere = fs.readFileSync(opts, 'utf8');
    fs.writeFileSync(opts, '{"lang":"en"}'); stage.setup({ root });
    ok(fs.readFileSync(opts, 'utf8') === '{"lang":"en"}', 'demo-setup: le opzioni cambiate da chi presenta restano');
    fs.writeFileSync(opts, optsWere);
    const project = print(proj), bin = print(path.join(root, 'bin')), prompts = fs.readFileSync(path.join(root, 'prompts.txt'), 'utf8');
    ok(content.PROMPTS.every(p => prompts.includes(p)) && prompts.includes(content.TERMINAL_LINE) && prompts.includes(content.TABLES_LINE), 'demo: prompts.txt ha i tre prompt e le righe del terminale');
    if (process.platform === 'win32') { // senza bin nel PATH, come nella scheda PowerShell di chi presenta
      const own = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-ps-')); // PowerShell scrive la sua cache: non nella casa finta, che si confronta
      const r = require('child_process').spawnSync('powershell', ['-NoProfile', '-Command', content.TABLES_LINE], { env: { ...process.env, USERPROFILE: own, HOME: own, APPDATA: own, LOCALAPPDATA: own }, cwd: proj, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      ok(/\bclienti_2025\b/.test(r.stdout || ''), 'demo: la riga che mostra le tabelle funziona nella scheda PowerShell');
      fs.rmSync(own, { recursive: true, force: true });
    }

    // il comando sqlite3
    const sql = (...x) => (WIN ? spawnSync(`"${path.join(root, 'bin', 'sqlite3.cmd')}" ${x.map(v => `"${v}"`).join(' ')}`, { cwd: proj, encoding: 'utf8', shell: true, windowsHide: true }) : spawnSync(path.join(root, 'bin', 'sqlite3'), x, { cwd: proj, encoding: 'utf8' }));
    const q = sql('data/negozio.db', 'SELECT COUNT(*) FROM clienti_2025'), tb = sql('data/negozio.db', '.tables');
    ok(q.stdout.trim() === '12' && /clienti {2}clienti_2025 {2}ordini {2}righe/.test(tb.stdout) && !q.stderr, 'demo: il comando sqlite3 risponde' + (q.stderr ? ' ' + q.stderr : ''));

    if (WIN) {
      // start-claude.cmd con un claude finto che stampa il suo ambiente
      const fake = path.join(base, 'claude-finto');
      fs.mkdirSync(fake); fs.writeFileSync(path.join(fake, 'claude.cmd'), '@cd\r\n@set\r\n');
      const r = spawnSync('cmd.exe', ['/d', '/c', path.join(root, 'start-claude.cmd')], { encoding: 'utf8', windowsHide: true, timeout: 20000, env: { ...process.env, [pathKey]: fake + ';' + process.env[pathKey], ANTHROPIC_API_KEY: 'x=1', ANTHROPIC_BASE_URL: 'http://x', CLAUDECODE: '1', CLAUDE_CODE_X: '1', PLATYPUS_PORT: '1', NODE_OPTIONS: '--no-warnings', GIT_DIR: 'x' } });
      const env = r.stdout.split(/\r?\n/).filter(x => /^(CLAUDE|ANTHROPIC|PLATYPUS|AGENT_OFFICE|GIT_|NODE_OPTIONS|IS_DEMO|DISABLE_AUTO)/i.test(x)).sort();
      ok(r.stdout.includes(proj) && env.join('|') === ['CLAUDE_CODE_DISABLE_AUTO_MEMORY=1', 'CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false', 'CLAUDE_CODE_USE_POWERSHELL_TOOL=0', 'CLAUDE_CONFIG_DIR=' + path.join(root, 'claude-config'), 'DISABLE_AUTOUPDATER=1', 'IS_DEMO=1'].sort().join('|'), 'start-claude.cmd: nel progetto, con la configurazione della demo e senza niente di ereditato' + (r.status ? ' ' + r.stderr : ''));
    }

    removeTests(ok, root, base);
    stage.setup({ root });

    // gli hook: solo nella configurazione della demo
    const conf2 = path.join(root, 'claude-config'), conf = path.join(conf2, 'settings.json');
    const hk = cli('demo-setup.js', '--hooks', '--root', root), cmds = Object.values(JSON.parse(fs.readFileSync(conf, 'utf8')).hooks).flatMap(g => g.flatMap(x => x.hooks.map(h => h.command)));
    const settings = fs.readFileSync(conf, 'utf8');
    const key = fs.readFileSync(path.join(root, 'platypus-data', 'hook-key'), 'utf8').trim();
    ok(hk.status === 0 && cmds.length === 18 && cmds.every(c => c.includes(`https://127.0.0.1:${port}/`) && c.includes(root.split(path.sep).join('/') + '/platypus-data/hook-header')), 'demo-setup --hooks: i due gruppi, per questa porta e queste chiavi' + (hk.status ? ' ' + hk.stderr : ''));
    ok(print(home) === homeWas, 'demo: la casa vera (~/.claude, ~/.claude.json, ~/.platypus, .gitconfig) non è stata toccata da preparazione e hook');

    // tornare all'inizio, da stati rovinati. L'accesso è un file finto: si guarda solo che ci sia
    const slug = path.join(conf2, 'projects', safe.slugOf(proj)), other = path.join(conf2, 'projects', 'altro-progetto'), cred = path.join(conf2, '.credentials.json');
    for (const d of [path.join(slug, ID(1), 'subagents'), path.join(slug, 'memory'), other]) fs.mkdirSync(d, { recursive: true });
    for (const f of [path.join(slug, ID(1) + '.jsonl'), path.join(slug, ID(2) + '.jsonl'), path.join(other, ID(3) + '.jsonl'), path.join(conf2, '.claude.json')]) fs.writeFileSync(f, '{}\n');
    fs.writeFileSync(cred, 'segreto-finto');
    fs.writeFileSync(path.join(root, 'keep.json'), JSON.stringify([ID(2)]));
    fs.rmSync(path.join(proj, 'data', 'export'), { recursive: true });
    const back = () => print(proj) === project && print(path.join(root, 'bin')) === bin && head(proj) === commit;
    for (const x of [[ID(2) + '.jsonl'], ['../' + ID(2)], [7], {}]) {
      fs.writeFileSync(path.join(root, 'keep.json'), JSON.stringify(x));
      ok(!(await refusalOf(stage.reset({ root, launcher: ENGINE }), /non è un elenco/)) && fs.existsSync(path.join(slug, ID(2) + '.jsonl')), 'demo-reset: un keep.json che non è un elenco di id ferma tutto prima di cominciare: ' + JSON.stringify(x));
    }
    fs.writeFileSync(path.join(root, 'keep.json'), JSON.stringify([ID(2)]));
    fs.writeFileSync(path.join(slug, '-'.repeat(36)), 'x'); // un nome lungo come un id, che non lo è: resta e non ferma niente
    const go = () => stage.reset({ root, launcher: ENGINE });
    let r = await go();
    const miss = r.checks.filter(c => !c.ok).map(c => c.text).join('; ');
    ok(back() && r.ok, `demo-reset dopo rm -rf data/export: tutto come all'inizio, ${r.checks.length} controlli, ${r.seconds.toFixed(1)} s` + (miss ? ' · mancano: ' + miss : ''));
    ok(!fs.existsSync(path.join(slug, ID(1))) && !fs.existsSync(path.join(slug, ID(1) + '.jsonl')) && fs.existsSync(path.join(slug, ID(2) + '.jsonl')) && fs.existsSync(path.join(slug, 'memory')) && fs.existsSync(path.join(other, ID(3) + '.jsonl')), 'demo-reset: via solo le sessioni di «negozio», non quelle di keep.json né gli altri progetti');
    const keys = () => ['hook-key', 'hook-header', 'token', 'tls-key.pem'].map(f => fs.readFileSync(path.join(root, 'platypus-data', f), 'utf8')).join();
    const keysWere = keys(), pid1 = office.readPid(demo).pid;

    // di nuovo, con l'ufficio aperto: dopo un DROP e una modifica
    sql('data/negozio.db', 'DROP TABLE clienti_2025');
    fs.appendFileSync(path.join(proj, 'src', 'prezzi.js'), '// da gennaio cambia una aliquota\n'); fs.writeFileSync(path.join(proj, 'nuovo.txt'), 'x');
    const bad = (await stage.check({ root })).filter(c => !c.ok).map(c => c.text);
    ok(bad.length === 2 && /clienti_2025/.test(bad[0]) && /git/.test(bad[1]), 'demo-setup --check: dice la tabella che manca e le modifiche nel progetto' + (bad.length === 2 ? '' : ' ' + JSON.stringify(bad)));
    r = await go();
    const pid2 = office.readPid(demo).pid;
    ok(back() && r.ok && pid2 !== pid1 && !office.alive(pid1) && office.alive(pid2), `demo-reset dopo un DROP e una modifica, con l'ufficio aperto: chiuso, riaperto, tutto come all'inizio (${r.seconds.toFixed(1)} s)`);
    ok(keys() === keysWere && fs.readFileSync(conf, 'utf8') === settings && fs.readFileSync(cred, 'utf8') === 'segreto-finto' && fs.existsSync(path.join(conf2, '.claude.json')), 'demo-reset: accesso, fiducia, hook e chiavi restano');

    // avviato di nuovo, o due volte insieme: un ufficio solo, e office.pid dice il suo numero
    await office.startOffice(demo, ENGINE);
    const again = office.readPid(demo).pid;
    await office.stopOffice(demo, ENGINE);
    await Promise.all([office.startOffice(demo, ENGINE), office.startOffice(demo, ENGINE)]);
    const twice = office.readPid(demo).pid;
    ok(again === pid2 && twice !== pid2 && office.alive(twice), 'demo: avviare l\'ufficio quando è già aperto, o due volte insieme, non ne avvia un altro');

    // senza accesso a Claude Code: solo quella riga
    fs.unlinkSync(cred);
    const was = print(proj), c1 = cli('demo-setup.js', '--check', '--root', root);
    ok(c1.status === 1 && (c1.stdout.match(/MANCA/g) || []).length === 1 && /MANCA {2}accesso a Claude Code/.test(c1.stdout) && print(proj) === was, 'demo-setup --check senza accesso: manca solo quella riga, in italiano, ed esce con 1' + (c1.status === 1 ? '' : ' ' + c1.stdout + c1.stderr));

    // un Claude Code della demo ancora aperto: ci si ferma prima di toccare qualcosa
    const idle = (...x) => { const k = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', ...x], { stdio: 'ignore', windowsHide: true }); kids.push(k); return k; };
    const cl = idle('finto-claude'), no = idle('altro'), sess = path.join(conf2, 'sessions');
    await sleep(200);
    fs.mkdirSync(sess, { recursive: true });
    fs.writeFileSync(path.join(sess, cl.pid + '.json'), JSON.stringify({ pid: cl.pid, sessionId: ID(1) }));
    fs.writeFileSync(path.join(proj, 'nuovo.txt'), 'x');
    const open = [await refusalOf(go(), /\/exit/), refusal(() => stage.setup({ root }), /\/exit/)];
    ok(!open.some(Boolean) && fs.existsSync(path.join(proj, 'nuovo.txt')) && office.alive(twice) && office.alive(cl.pid), 'demo-reset con Claude Code aperto: chiede di chiuderlo e non tocca niente' + note(open));
    fs.unlinkSync(path.join(sess, cl.pid + '.json'));
    fs.writeFileSync(path.join(sess, no.pid + '.json'), JSON.stringify({ pid: no.pid, sessionId: ID(1) }));
    ok(!/claude/i.test(process.execPath) ? !office.openClaudes(demo).length : true, 'demo-reset: il pid di una sessione finita, passato a un altro programma, non conta come Claude Code aperto');

    // office.pid che porta a un altro programma: mai fermato. È il caso più difficile: lo stesso programma, con la
    // cartella del repository negli argomenti, ma non di questa demo
    await office.stopOffice(demo, ENGINE);
    const twin = idle(office.REPO_DIR);
    await sleep(200);
    fs.writeFileSync(path.join(root, 'office.pid'), JSON.stringify({ pid: twin.pid, started: Date.now(), exe: ENGINE.exe }));
    const left = await office.stopOffice(demo, ENGINE);
    await sleep(100);
    ok(left === 'ferma' && office.alive(twin.pid), 'demo-reset: un altro programma scritto in office.pid non viene chiuso');
    const rec = { pid: 5, started: 1000, exe: 'x' }, info = { exe: ENGINE.exe, cmd: [ENGINE.exe, ...ENGINE.args, office.tagOf(demo)].join(' '), started: 1000 };
    const ours = x => office.isOurs(demo, rec, x, ENGINE);
    ok(ours(info) && !ours({ ...info, started: 900000 }) && !ours({ ...info, exe: path.join(base, 'electron.exe') }) && !ours({ ...info, cmd: info.cmd.replace(office.tagOf(demo), '') }) && !ours({ ...info, cmd: info.cmd.replace(office.tagOf(demo), office.tagOf({ root: root + 'b' })) }) && !ours(undefined), 'demo: un processo è il nostro ufficio solo con lo stesso programma, la stessa demo e la stessa ora di nascita');
    const srv = require('net').createServer();
    await new Promise((y, n) => { srv.once('error', n); srv.listen(port, '127.0.0.1', y); });
    const busy = await refusalOf(office.stopOffice(demo, ENGINE), /occupata/);
    ok(!busy && srv.listening, 'demo-reset: se la porta è di un altro programma lo dice e si ferma' + note([busy]));
    await new Promise(y => srv.close(y));
    for (const k of kids) k.kill();

    // togliere tutto
    const pipe = cli('demo-setup.js', '--remove', '--root', root), full = print(root), answers = [];
    ok(pipe.status === 1 && /serve un terminale/.test(pipe.stderr) && fs.existsSync(proj), 'demo-setup --remove: una conferma che non viene da una tastiera non vale');
    for (const x of ['', 'no', 'y', 'YES', 'yes!', undefined]) answers.push(await stage.removeDemo({ root, ask: async () => x, launcher: ENGINE }));
    ok(!answers.some(Boolean) && print(root) === full, 'demo-setup --remove: senza «yes» non si cancella niente');
    fs.writeFileSync(path.join(root, 'video.mp4'), 'ripresa'); junction(path.join(base, 'fuori'), path.join(conf2, 'via'));
    const outWas = print(path.join(base, 'fuori')), yes = { root, ask: async () => 'yes', launcher: ENGINE };
    await stage.removeDemo(yes);
    ok(fs.readdirSync(root).sort().join() === '.platypus-demo,video.mp4' && print(path.join(base, 'fuori')) === outWas, 'demo-setup --remove: un file che non è della demo resta, e un collegamento non si segue');
    fs.unlinkSync(path.join(root, 'video.mp4'));
    await stage.removeDemo(yes);
    ok(!fs.existsSync(root) && fs.readFileSync(path.join(base, 'vicino'), 'utf8') === 'vicino\n' && fs.existsSync(path.join(base, 'vera')), 'demo-setup --remove: la cartella non c\'è più, quello che le sta accanto sì');

    ok(print(home) === homeWas, 'demo: alla fine la casa vera è com\'era');
    ok(key.length === 64 && !said.includes(key) && !said.includes('segreto-finto') && !said.includes('PRIVATE KEY'), 'demo: nessun segreto nei testi degli script');
    const noWindow = refusal(() => office.electronLauncher(), /Mancano le dipendenze/);
    if (!noWindow) console.log('  --   la finestra della demo: Electron non è installato qui');
    else ok(office.electronLauncher().args[0] === office.REPO_DIR, 'demo: la finestra è l\'Electron di questo repository');
    if (!WIN) console.log('  --   start-claude.cmd: solo su Windows');
    console.log(`  (script della dimostrazione: ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } finally {
    try { if (demo && fs.existsSync(root)) await office.stopOffice(demo, ENGINE); } catch {}
    for (const k of kids) try { k.kill(); } catch {}
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
}

module.exports = { run };

if (require.main === module) {
  require('./test-guard').requireTempDataDir('unit-demo'); // mai nei dati veri: solo con PLATYPUS_DATA_DIR in una cartella temporanea
  const done = require('./test-guard').untilTheEnd('unit-demo');
  let failed = 0;
  run((cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failed++; })
    .then(() => { done(); console.log(failed ? `\n${failed} prove fallite` : '\ntutto a posto'); process.exit(failed ? 1 : 0); }, e => { done(); console.error(e); process.exit(1); });
}
