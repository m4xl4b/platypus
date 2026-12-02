#!/usr/bin/env node
'use strict';
// Prove di sicurezza (2.18, docs/plans/2.18-security-review.md): una prova per ogni voce del registro
// docs/security/findings.md che è stata corretta. Ogni prova fallisce senza la correzione.
// Le richiama smoke-test.js (npm test); si possono lanciare anche da sole:
//   H="$TEMP/pl-test" && rm -rf "$H" && mkdir -p "$H" && PLATYPUS_DATA_DIR="$H/data" node scripts/security-test.js
// Le prove sono innocue: cartelle temporanee, nessuna finestra, nessun terminale, nessun hook vero.
//
// Una sezione per area, ognuna nella sua funzione: chi lavora in parallelo aggiunge solo dentro la propria.

const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const core = (...p) => require(path.join(ROOT, 'src', 'core', ...p));
const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), 'pl-sec-' + name + '-'));

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// motore: statistiche, lettura delle trascrizioni, espressioni regolari (SEC-FUZZ-*)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function engine(ok) {
  console.log('sicurezza · motore');
  // SEC-FUZZ-1: progetti, sessioni e tipi di agente con il nome di una proprietà di Object
  {
    const { Stats } = core('stats');
    const NAMES = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'];
    const sessions = new Map();
    const mk = (id, name, type) => sessions.set(id, {
      id, project: name, kind: 'code', createdAt: Date.now(), tok: { in: 10, out: 5, cr: 0, cw: 0 }, completed: 1,
      completedByType: JSON.parse(`{"${type}":1}`), errByType: JSON.parse(`{"${type}":1}`), toolsByType: JSON.parse(`{"${type}":2}`),
      wByType: JSON.parse(`{"${type}":3}`), releases: [], alerts: [],
    });
    NAMES.forEach((n, i) => mk('sess-' + i, n, n));
    NAMES.slice(0, 4).forEach((n, i) => mk(n, 'progetto-' + i, 'Explore')); // l'id di sessione con quei nomi
    const state = { sessions, demo: false, label: s => s.project, costOf: () => 1, rateOf: () => 1 };
    const logs = [];
    const st = new Stats(state, { log: m => logs.push(m) });
    let threw = '';
    try {
      st.collect(); st.collect();
      for (const s of sessions.values()) s.project = s.project === 'constructor' ? 'toString' : s.project; // un progetto cambia nome
      st.collect();
    } catch (e) { threw = String(e && e.message || e); }
    const rep = st.report();
    const names = rep.projects.map(p => p.name);
    ok(!threw && NAMES.filter(n => n !== 'constructor').every(n => names.includes(n)) && ({}).cost === undefined && rep.honors.rows.some(r => r.type === 'constructor' && r.completed === 1),
      'SEC-FUZZ-1: progetti, sessioni e tipi chiamati "constructor", "toString", "__proto__"… si contano come gli altri' + (threw ? ' (' + threw + ')' : ''));
    // un dato che fa comunque inciampare il giro non ferma il motore: il timer lo salta e lo scrive nel registro
    sessions.set('rotta', { id: 'rotta', get tok() { throw new Error('dato rotto'); } });
    let escaped = false;
    try { st.collectSafe(); } catch { escaped = true; }
    ok(!escaped && logs.some(m => /dato rotto/.test(m)), 'SEC-FUZZ-1: un errore nel giro delle statistiche non esce dal timer');
    st.stop();
  }
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// comandi di sistema: finestra in primo piano, ripresa, cartelle, collegamenti (SEC-CMD-*, SEC-SHELL-3)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function commands(ok) {
  console.log('sicurezza · comandi di sistema');
  const osint = core('osint');
  const { spawnSync } = require('child_process');
  // SEC-CMD-2: «Riprendi» non deve far partire un "claude.cmd" messo nella cartella del progetto
  {
    const dir = tmpDir('cmd2');
    const viaWt = osint.resumeWin(dir, 'abcd-1234', true), viaCmd = osint.resumeWin(dir, 'abcd-1234', false);
    const inner = viaWt.args.slice(viaWt.args.indexOf('/k') + 1).join(' '); // la riga che il cmd di Windows Terminal esegue
    ok(viaWt.env.NoDefaultCurrentDirectoryInExePath === '1' && viaCmd.env.NoDefaultCurrentDirectoryInExePath === '1' && /^set NoDefaultCurrentDirectoryInExePath=1&& claude --resume abcd-1234$/.test(inner),
      'SEC-CMD-2: Riprendi toglie la cartella corrente dalla ricerca dei programmi (ambiente del figlio e riga di Windows Terminal)');
    ok(osint.resumeWin(path.join(dir, 'a%PATH%b'), 'abcd-1234', false) === null && osint.resumeWin(path.join(dir, 'a%PATH%b'), 'abcd-1234', true).how === 'wt',
      'SEC-CMD-2: una cartella con «%» non finisce su una riga di cmd.exe');
    if (process.platform === 'win32') {
      // un "claude.cmd" innocuo nella cartella (scrive un file lì accanto); nel PATH solo System32, così il vero claude non parte
      const marker = path.join(dir, 'eseguito.txt');
      fs.writeFileSync(path.join(dir, 'claude.cmd'), ['@echo off', 'echo x> "%~dp0eseguito.txt"', ''].join('\r\n'));
      const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
      const go = (line, env) => spawnSync('cmd.exe', ['/d', '/c', line], { cwd: dir, windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, PATH: sys, PATHEXT: '.COM;.EXE;.BAT;.CMD', ...env } });
      go('claude --resume abcd-1234', {});
      const before = fs.existsSync(marker); // senza la correzione parte: la prova prova davvero qualcosa
      fs.rmSync(marker, { force: true });
      go(inner, {});
      const viaLine = fs.existsSync(marker);
      go('claude --resume abcd-1234', { NoDefaultCurrentDirectoryInExePath: viaCmd.env.NoDefaultCurrentDirectoryInExePath });
      const viaEnv = fs.existsSync(marker);
      ok(before && !viaLine && !viaEnv, `SEC-CMD-2: un claude.cmd nella cartella del progetto non parte (senza protezione: ${before ? 'parte' : 'non parte'}; riga di Windows Terminal: ${viaLine ? 'parte' : 'no'}; ambiente: ${viaEnv ? 'parte' : 'no'})`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // SEC-CMD-1 e SEC-CMD-4: nomi di cartella con apici (anche tipografici) e separatori non diventano PowerShell
  {
    const dir = tmpDir('cmd1');
    const marker = path.join(dir, 'eseguito.txt');
    // un nome che, messo tra apici nello script, chiuderebbe la stringa e aggiungerebbe un comando (innocuo: crea un file)
    const evil = n => `x${n}; Set-Content -LiteralPath $env:PL_SEC_MARKER -Value 1; ${n}y`;
    const QUOTES = ["'", '\u2018', '\u2019', '\u201A', '\u201B'];
    const script = osint.focusScriptWin(1234, ['Code']);
    const names = QUOTES.map(evil);
    const envs = names.map(n => osint.focusEnv({ name: n, path: 'c:\\tmp\\' + n }));
    ok(names.every(n => !script.includes(n)) && !/Set-Content/.test(script) && script === osint.focusScriptWin(1234, ['Code']) && envs.every((e, i) => e.PLATYPUS_FOCUS_NAME === names[i]),
      'SEC-CMD-1: il nome e il percorso del progetto non entrano nel testo dello script: passano nell\'ambiente');
    const shortcut = require('./shortcut');
    const senv = shortcut.windowsEnv({ root: path.join(dir, evil('\u2019')), electron: 'C:\\x\\electron.exe', lnk: path.join(dir, 'P.lnk') });
    ok(!/[\u2018\u2019\u201A\u201B]/.test(shortcut.WIN_SCRIPT) && !shortcut.WIN_SCRIPT.includes(dir) && senv.PLATYPUS_LNK_DIR.includes('\u2019'),
      'SEC-CMD-4: anche lo script del collegamento legge i percorsi dall\'ambiente');
    if (process.platform === 'win32') {
      // solo le due righe che leggono i valori, come nello script vero, più una che li riscrive: nessuna finestra toccata
      const lines = script.split('\n').filter(l => /^\$PROJ(PATH)? = /.test(l));
      const ps = lines.join('\n') + '\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\nWrite-Output ($PROJ + [char]9 + $PROJPATH)\n';
      let leaked = 0, same = 0;
      for (let i = 0; i < names.length; i++) {
        const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')],
          { encoding: 'utf8', windowsHide: true, env: { ...envs[i], PL_SEC_MARKER: marker } });
        if (fs.existsSync(marker)) { leaked++; fs.rmSync(marker, { force: true }); }
        if (String(r.stdout).trim() === names[i] + '\t' + 'c:\\tmp\\' + names[i]) same++;
      }
      // il controllo: lo stesso nome tra apici nel testo, come faceva psq(), esegue il comando
      const old = "$PROJ = '" + names[2].replace(/'/g, "''") + "'\n";
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(old, 'utf16le').toString('base64')],
        { encoding: 'utf8', windowsHide: true, env: { ...process.env, PL_SEC_MARKER: marker } });
      const before = fs.existsSync(marker);
      ok(lines.length === 2 && !leaked && same === names.length && before,
        `SEC-CMD-1: PowerShell riceve i ${names.length} nomi come dati (${same} uguali, ${leaked} eseguiti; con gli apici nel testo, come prima: ${before ? 'eseguito' : 'non eseguito'})`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // SEC-SHELL-3: la cartella di una sessione deve essere una cartella vera di questo computer
  {
    const dir = tmpDir('shell3');
    const file = path.join(dir, 'programma.exe');
    fs.writeFileSync(file, 'x');
    // i percorsi di rete si scartano senza toccare il disco (provarli contatterebbe l'altro computer)
    const touched = [];
    const realStat = fs.statSync, realExists = fs.existsSync;
    fs.statSync = (p, ...a) => { touched.push(String(p)); return realStat(p, ...a); };
    fs.existsSync = p => { touched.push(String(p)); return realExists(p); };
    const UNC = ['\\\\192.0.2.1\\share', '//192.0.2.1/share', '\\\\?\\C:\\Windows', '\\\\.\\pipe\\x', '\\\\wsl.localhost\\x\\home'];
    let unc;
    try { unc = UNC.map(p => osint.safeDir(p) || osint.openFolder(p).ok || !!osint.winMatch(p)); } finally { fs.statSync = realStat; fs.existsSync = realExists; }
    ok(unc.every(x => x === false) && !touched.some(p => /^[\\/]{2}/.test(p)), 'SEC-SHELL-3: un percorso di rete non è una cartella di sessione, e non viene nemmeno provato');
    ok(osint.safeDir(dir) === true && osint.safeDir(file) === false && osint.openFolder(file).ok === false && osint.safeDir('-rf') === false && osint.safeDir('relativa') === false && osint.safeDir(path.join(dir, 'manca')) === false,
      'SEC-SHELL-3: un file, un percorso relativo o con «-» in testa non si aprono; una cartella vera sì');
    const r = await osint.resumeSession({ cwd: file, id: 'abcd-1234' });
    ok(r.ok === false, 'SEC-SHELL-3: «Riprendi» non parte su un file');
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // SEC-CMD-3: macOS, la riga scritta nel terminale
  {
    const line = osint.resumeMacLine("/Users/x/it's !here", 'abcd-1234');
    ok(line === "cd '/Users/x/it'\\''s !here' && claude --resume abcd-1234" && !/"/.test(line), 'SEC-CMD-3: su macOS la cartella va tra apici semplici («!» non richiama la cronologia) → ' + line);
  }
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// lezioni, messaggi all'agente e CLAUDE.md (SEC-PI-*, SEC-MD-*)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function lessons(ok) {
  console.log('sicurezza · lezioni e CLAUDE.md');
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// API locale, gettone per installazione, hook (SEC-HTTP-*, SEC-HOOK-*, SEC-XSS-1)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function api(ok) {
  console.log('sicurezza · API locale e hook');
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// dati: storico, opzioni, cartelle seguite, WSL, Ollama (SEC-DATA-*)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function data(ok) {
  console.log('sicurezza · dati');
  // SEC-HTTP-2: l'esportazione dello storico non riscrive file che ci sono già, e non va in rete
  {
    const { History } = core('history');
    const osint = core('osint');
    const dir = tmpDir('http2');
    const h = new History({ dir: path.join(dir, 'dati'), backend: 'memory', log: () => {} });
    const out = path.join(dir, 'fuori');
    const first = h.exportAll(out);
    const victim = path.join(out, first.files[0].file);
    fs.writeFileSync(victim, 'un file che c\'era già\n');
    let second = '';
    try { h.exportAll(out); } catch (e) { second = String(e.message); }
    let direct = '';
    try { h.store.export(first.files[0].collection, out); } catch (e) { direct = String(e.code || e.message); }
    ok(first.files.length > 0 && second && /EEXIST/.test(direct) && fs.readFileSync(victim, 'utf8') === 'un file che c\'era già\n',
      'SEC-HTTP-2: una seconda esportazione nella stessa cartella è rifiutata e i file che c\'erano restano come sono');
    const src = fs.readFileSync(path.join(ROOT, 'src', 'core', 'index.js'), 'utf8');
    ok(['\\\\192.0.2.1\\share\\x', '//192.0.2.1/share', '\\\\?\\C:\\x'].every(p => !osint.localPath(p)) && osint.localPath(out) && /j\.action === 'export'[\s\S]{0,400}osint\.localPath\(dir\)/.test(src),
      'SEC-HTTP-2: una cartella di rete non è una cartella di esportazione');
    h.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // SEC-DATA-3: le cartelle da seguire scritte nelle opzioni non possono essere cartelle di rete
  {
    const { OfficeState } = core('state');
    const lp = core('localpath');
    const { coworkRoots } = core('sources');
    const dir = tmpDir('data3');
    const st = new OfficeState({ settings: {} });
    const UNC = '\\\\192.0.2.1\\share\\.claude', UNC2 = '//192.0.2.1/share', DEV = '\\\\?\\C:\\x';
    const wsl = '\\\\wsl.localhost\\Ubuntu\\home\\max\\.claude';
    st.setSettings({ claudeDirs: [UNC, dir, 'relativa', '~/altro', wsl, UNC2].join(';'), coworkDirs: [DEV, dir, UNC].join(';') });
    const kept = st.settings.claudeDirs.split(';');
    const wslOk = process.platform === 'win32' ? kept.includes(wsl) : !kept.includes(wsl);
    ok(kept.includes(dir) && kept.includes('~/altro') && wslOk && !kept.includes(UNC) && !kept.includes(UNC2) && !kept.includes('relativa') && st.settings.coworkDirs === dir,
      'SEC-DATA-3: nelle opzioni restano le cartelle di questo computer (e di WSL), non quelle di rete o relative → ' + st.settings.claudeDirs);
    // anche un valore già salvato o messo nell'ambiente non arriva al disco
    const roots = coworkRoots([UNC, dir, UNC2].join(';'));
    const src = fs.readFileSync(path.join(ROOT, 'src', 'core', 'index.js'), 'utf8');
    ok(roots.includes(dir) && !roots.some(r => /^[\\/]{2}/.test(r)) && /\.filter\(Boolean\)\.filter\(watchableDir\)\.concat\(await wslClaudeDirs/.test(src) && !lp.watchableDir(UNC) && lp.watchableDir(dir),
      'SEC-DATA-3: una cartella di rete già salvata non viene cercata');
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // SEC-DATA-6: in WSL si legge solo l'utente predefinito di ogni distribuzione, se l'opzione non dice altro
  {
    const wsl = core('wsl');
    const { DEFAULT_SETTINGS } = core('state');
    // un wsl.exe finto: due distribuzioni accese; la seconda non dice la sua HOME
    const calls = [];
    const exec = async args => {
      calls.push(args.join(' '));
      if (args[0] === '-l') return Buffer.from('Ubuntu\r\nDebian\r\n', 'utf16le');
      if (args[1] === 'Ubuntu') return Buffer.from('/home/max\n', 'utf8');
      return null;
    };
    const R = d => '\\\\wsl.localhost\\' + d;
    const tree = new Set([R('Ubuntu'), R('Debian'),
      R('Ubuntu') + '\\home\\max\\.claude\\projects', R('Ubuntu') + '\\home\\altra\\.claude\\projects', R('Ubuntu') + '\\root\\.claude\\projects',
      R('Debian') + '\\home\\tizio\\.claude\\projects', R('Debian') + '\\root\\.claude\\projects']);
    const exists = p => tree.has(p);
    const readdir = p => { const out = [...tree].filter(x => x.startsWith(p + '\\')).map(x => x.slice(p.length + 1).split('\\')[0]); if (!out.length) throw new Error('ENOENT'); return [...new Set(out)]; };
    const opts = { exec, exists, readdir, platform: 'win32', env: {} };
    const def = await wsl.wslClaudeDirs({ ...opts });
    const all = await wsl.wslClaudeDirs({ ...opts, allUsers: true });
    ok(DEFAULT_SETTINGS.wslAllUsers === false && def.length === 1 && def[0] === R('Ubuntu') + '\\home\\max\\.claude',
      'SEC-DATA-6: di base solo l\'utente predefinito (niente root, niente altri utenti, niente se wsl.exe non risponde) → ' + def.join(', '));
    ok(all.length === 5 && all.includes(R('Ubuntu') + '\\root\\.claude') && all.includes(R('Debian') + '\\home\\tizio\\.claude'), 'SEC-DATA-6: con l\'opzione accesa si leggono tutti gli utenti, come prima');
    // root come utente predefinito: allora sì /root; una HOME strana: niente
    const asRoot = await wsl.wslClaudeDirs({ ...opts, exec: async a => (a[0] === '-l' ? Buffer.from('Ubuntu\r\n', 'utf16le') : Buffer.from('/root\n')) });
    const odd = [];
    for (const h of ['/home/../root', 'C:\\Users\\x', '/home/a b', '', '/home/$(x)', '\\\\host\\share']) odd.push(...await wsl.wslClaudeDirs({ ...opts, exec: async a => (a[0] === '-l' ? Buffer.from('Ubuntu\r\n', 'utf16le') : Buffer.from(h + '\n')) }));
    const n0 = calls.length;
    const off = await wsl.wslClaudeDirs({ ...opts, env: { PLATYPUS_NO_WSL: '1' } });
    ok(asRoot.join() === R('Ubuntu') + '\\root\\.claude' && odd.length === 0 && off.length === 0 && calls.length === n0,
      'SEC-DATA-6: /root solo se è l\'utente predefinito; una HOME strana non si segue; PLATYPUS_NO_WSL=1 non chiama wsl.exe');
  }
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// gusci: Electron e Tauri (SEC-SHELL-*)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function shells(ok) {
  console.log('sicurezza · gusci');
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// pagina (SEC-XSS-*)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function page(ok) {
  console.log('sicurezza · pagina');
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// filiera: modello ONNX, CI (SEC-SUPPLY-*, SEC-MD-4)
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function supply(ok) {
  console.log('sicurezza · filiera');
  // SEC-SUPPLY-3: il modello ONNX è fissato (revisione e SHA-256). Un transformers.js finto «scarica» file qualunque
  {
    const crypto = require('crypto');
    const onnx = require(path.join(ROOT, 'optional', 'embed-onnx'));
    const dir = tmpDir('onnx'), models = path.join(dir, 'models'), model = onnx.MODEL, pin = onnx.pinOf(model);
    const sha = s => crypto.createHash('sha256').update(s).digest('hex');
    ok(pin && /^[0-9a-f]{40}$/.test(pin.revision) && Object.keys(pin.files).length >= 2 && Object.values(pin.files).every(h => /^[0-9a-f]{64}$/.test(h)),
      'SEC-SUPPLY-3: il modello ha una revisione fissata e gli SHA-256 dei suoi file');
    // il finto scrive i file dove li metterebbe transformers.js, con un contenuto che non è quello fissato, e segna come è stato chiamato
    const fake = path.join(dir, 'fake-transformers.cjs'), calls = path.join(dir, 'calls.json');
    fs.writeFileSync(fake, `'use strict';
const fs = require('fs'), path = require('path');
const env = {};
async function pipeline(task, model, opts) {
  fs.writeFileSync(${JSON.stringify(calls)}, JSON.stringify({ model, opts, remote: env.allowRemoteModels }));
  for (const f of ${JSON.stringify(Object.keys(pin.files))}) {
    const p = path.join(env.cacheDir, ...model.split('/'), ...f.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, 'not the pinned file');
  }
  return async texts => ({ dims: [texts.length, 4], data: new Float32Array(texts.length * 4) });
}
module.exports = { env, pipeline };
`);
    let err = null;
    try { await onnx.download(models, { transformers: fake, log: () => {} }); } catch (e) { err = e; }
    const call = JSON.parse(fs.readFileSync(calls, 'utf8'));
    ok(call.opts && call.opts.revision === pin.revision, 'SEC-SUPPLY-3: il modello si scarica dalla revisione fissata');
    ok(err && /pinned/.test(err.message) && !fs.existsSync(onnx.markerOf(models, model)) && !fs.existsSync(path.join(models, ...model.split('/'))) && !onnx.hasModel(models, model),
      'SEC-SUPPLY-3: file con un altro SHA-256 non si installano (errore, nessun segno, file tolti): ' + (err && err.message));
    // un segno di prima della 2.18 (senza revisione) non basta più, e non si aggiorna se i file non sono quelli fissati
    const root = path.join(models, ...model.split('/'));
    fs.mkdirSync(path.join(root, 'onnx'), { recursive: true });
    fs.writeFileSync(onnx.markerOf(models, model), JSON.stringify({ model, dtype: 'q8', dim: 4 }));
    for (const f of Object.keys(pin.files)) fs.writeFileSync(path.join(root, ...f.split('/')), 'something else');
    ok(!onnx.hasModel(models, model) && (await onnx.adopt(models, model)) === false && !onnx.hasModel(models, model),
      'SEC-SUPPLY-3: un modello con un segno vecchio e file diversi da quelli fissati conta come non installato');
    const p = onnx.create({}, { modelsDir: models, transformers: fake });
    const st = await p.check();
    ok(!st && p.state === 'not-installed', 'SEC-SUPPLY-3: il provider non parte con file non controllati (' + p.state + ')');
    p.stop && p.stop();
    // con i file giusti il segno vecchio si aggiorna da solo (qui con un pin di prova: i file veri pesano 585 MB)
    const test = { revision: 'a'.repeat(40), files: { 'onnx/model_quantized.onnx': sha('modello'), 'tokenizer.json': sha('tokenizer') } };
    ok((await onnx.verifyFiles(models, model, test)).ok === false, 'SEC-SUPPLY-3: verifyFiles vede lo SHA-256 sbagliato');
    fs.writeFileSync(path.join(root, 'onnx', 'model_quantized.onnx'), 'modello');
    fs.rmSync(path.join(root, 'tokenizer.json'));
    const miss = await onnx.verifyFiles(models, model, test);
    fs.mkdirSync(path.join(root, test.revision), { recursive: true });
    fs.writeFileSync(path.join(root, test.revision, 'tokenizer.json'), 'tokenizer');
    ok(!miss.ok && /missing/.test(miss.why) && (await onnx.verifyFiles(models, model, test)).ok === true,
      'SEC-SUPPLY-3: verifyFiles vede il file che manca, e accetta i file giusti (anche nella cartella della revisione)');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function run(ok) {
  await engine(ok);
  await commands(ok);
  await lessons(ok);
  await api(ok);
  await data(ok);
  await shells(ok);
  await page(ok);
  await supply(ok);
}

module.exports = { run, tmpDir };

if (require.main === module) {
  const { requireTempDataDir, untilTheEnd } = require('./test-guard');
  requireTempDataDir('security-test');
  const done = untilTheEnd('security-test');
  let failed = 0;
  const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  NO   ') + msg); if (!cond) failed++; };
  run(ok).then(() => { done(); console.log(failed ? `\n${failed} controlli falliti` : '\nTutto a posto.'); process.exit(failed ? 1 : 0); })
    .catch(e => { done(); console.error(e); process.exit(1); });
}
