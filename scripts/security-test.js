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
