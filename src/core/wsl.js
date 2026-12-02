'use strict';
// Su Windows: le cartelle .claude dentro le distribuzioni WSL accese, viste come \\wsl.localhost\<distro>\….
// SEC-DATA-6 (deciso da Max il 2026-11-30): di base si legge solo la cartella dell'utente predefinito di ogni
// distribuzione (la sua HOME, chiesta a wsl.exe); /root solo se quell'utente è root. Con allUsers (l'opzione
// "wslAllUsers", spenta di base) si leggono tutti gli utenti sotto /home e /root, come prima della 2.18.
// Se wsl.exe non risponde o risponde qualcosa di strano, per quella distribuzione non si legge niente.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

// wsl.exe → il suo output (Buffer), o null se fallisce o non risponde entro 5 s
const wslExec = args => new Promise(res => execFile('wsl.exe', args, { timeout: 5000, windowsHide: true, encoding: 'buffer' }, (err, buf) => res(err ? null : Buffer.from(buf))));

// la HOME di Linux come l'ha scritta printenv: un percorso assoluto semplice, senza ".." né caratteri che su Windows
// cambierebbero strada (\ : e simili). Se non lo è, niente.
function linuxHome(buf) {
  const s = String(buf ? buf.toString('utf8') : '').replace(/\0/g, '').trim();
  if (!/^\/[A-Za-z0-9._\-/]{0,200}$/.test(s) || s.split('/').includes('..')) return null;
  return s.replace(/\/+$/, '') || '/';
}

async function wslClaudeDirs({ allUsers = false, exec = wslExec, exists = fs.existsSync, readdir = fs.readdirSync, platform = process.platform, env = process.env } = {}) {
  // PLATYPUS_NO_WSL=1: le prove isolate (casa temporanea, harness di prestazioni) non leggono le sessioni vere in WSL
  if (platform !== 'win32' || env.PLATYPUS_NO_WSL === '1') return [];
  const list = await exec(['-l', '--running', '-q']);
  const names = list ? list.toString('utf16le').replace(/\0/g, '').split(/\r?\n/).map(x => x.trim()).filter(Boolean) : [];
  const dirs = [];
  const add = c => { if (exists(path.win32.join(c, 'projects'))) dirs.push(c); };
  for (const d of names) {
    if (/[\\/]/.test(d)) continue; // il nome diventa un pezzo di percorso
    const home = allUsers ? null : linuxHome(await exec(['-d', d, '-e', 'printenv', 'HOME']));
    if (!allUsers && !home) continue;
    for (const root of [`\\\\wsl.localhost\\${d}`, `\\\\wsl$\\${d}`]) {
      try {
        if (allUsers) {
          for (const u of readdir(path.win32.join(root, 'home'))) add(path.win32.join(root, 'home', u, '.claude'));
          add(path.win32.join(root, 'root', '.claude'));
        } else {
          if (!exists(root)) throw new Error('radice non raggiungibile');
          add(path.win32.join(root, ...home.split('/').filter(Boolean), '.claude'));
        }
        break;
      } catch {}
    }
  }
  return dirs;
}

module.exports = { wslClaudeDirs, linuxHome };
