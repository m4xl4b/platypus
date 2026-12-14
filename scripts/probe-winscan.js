'use strict';
// Sonda temporanea (CMP-RUNNER-8): perché sulla CI Windows la raccolta dei discendenti con l'ambiente del runner
// costa 12-22 s e con quello completo meno di mezzo secondo. Misura la stessa raccolta con ambienti diversi e stampa
// solo nomi di variabili e tempi, mai valori. Da togliere appena trovata la causa.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const P = require('./experiment-runner/proc.js');

if (process.platform !== 'win32') { console.log('sonda: solo Windows'); process.exit(0); }
const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const sysMods = path.join(path.dirname(ps), 'Modules');
const enc = s => Buffer.from(s, 'utf16le').toString('base64');
const SCAN = P.psScript([process.pid], Date.now() - 1000, []);
const scripts = { scan: SCAN, importFirst: 'Import-Module CimCmdlets\n' + SCAN, startup: '[Console]::Out.WriteLine(1)' };

function time(env, script = 'scan', limit = 40000) {
  return new Promise(res => {
    const t = Date.now();
    execFile(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc(scripts[script])], { env, windowsHide: true, timeout: limit, maxBuffer: 1 << 20 },
      err => res((err && err.killed ? '>' : '') + (Date.now() - t)));
  });
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sonda-'));
  const home = path.join(root, 'home');
  for (const d of [path.join(home, 'AppData', 'Roaming'), path.join(home, 'AppData', 'Local'), path.join(root, 'tmp')]) fs.mkdirSync(d, { recursive: true });
  const homeVars = { TEMP: path.join(root, 'tmp'), TMP: path.join(root, 'tmp'), USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') };
  const full = { ...process.env };
  const tempFull = { ...full, ...homeVars };
  const withMods = e => ({ ...e, PSModulePath: sysMods });
  const runner = withMods(P.childEnv(tempFull, {}, 'win32')); // quello che la prova dà al runner
  const real = withMods(P.childEnv(full, {}, 'win32')); // quello di un utente vero
  const rows = [
    ['A ambiente completo', full],
    ['B runner, casa vera', real],
    ['C runner, casa nuova (la prova)', runner],
    ['D C + Import-Module CimCmdlets', runner, 'importFirst'],
    ['E C, solo avvio di PowerShell', runner, 'startup'],
    ['F completo con casa nuova', tempFull],
    ['G C + LOCALAPPDATA vero', { ...runner, LOCALAPPDATA: full.LOCALAPPDATA }],
    ['H C + USERPROFILE vero', { ...runner, USERPROFILE: full.USERPROFILE }],
    ['I C + TEMP/TMP veri', { ...runner, TEMP: full.TEMP, TMP: full.TMP }],
    ['J C + APPDATA vero', { ...runner, APPDATA: full.APPDATA }],
  ];
  for (const [name, env, script] of rows) console.log(`sonda ${name}: ${await time(env, script)} ms, poi ${await time(env, script)} ms`);
  // una variabile alla volta, fra quelle che il runner toglie (solo i nomi)
  const missing = Object.keys(full).filter(k => !Object.keys(runner).some(r => r.toUpperCase() === k.toUpperCase())).sort();
  console.log(`sonda: ${missing.length} variabili tolte dal runner: ${missing.join(' ')}`);
  for (const k of missing) console.log(`sonda C + ${k}: ${await time({ ...runner, [k]: full[k] }, 'scan', 4000)} ms`);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
})();
