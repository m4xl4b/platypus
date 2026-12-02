'use strict';
// Percorsi che arrivano da fuori (transcript, hook, opzioni, richieste): stanno su questo computer?
// Si guarda solo com'è scritto il percorso, senza toccare il disco: provare un percorso di rete basta a contattare
// l'altro computer, e su Windows a mandargli le credenziali (SEC-SHELL-3, SEC-DATA-3, SEC-HTTP-2, SEC-DATA-7).

const path = require('path');

// Niente UNC (\\host\share, //host/share, \\?\…, \\.\…), niente percorsi relativi, niente "-" in testa
// (per un programma sarebbe un'opzione).
function localPath(d) {
  return typeof d === 'string' && d.length > 0 && d.length < 500 && !/^[\\/]{2}/.test(d) && !d.startsWith('-') && path.isAbsolute(d);
}

// Le cartelle di WSL viste da Windows (\\wsl.localhost\<distro>\…, \\wsl$\<distro>\…) hanno la forma di un percorso
// di rete ma sono il disco di una distribuzione su questo computer: per le cartelle da seguire valgono.
const WSL_UNC = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\/]+(?:\\|$)/i;

// una cartella che il motore può seguire (opzioni "Altre cartelle di Claude Code" e "Cartelle Cowork extra",
// PLATYPUS_CLAUDE_DIRS): locale, oppure "~/…", oppure dentro WSL
function watchableDir(d) {
  const s = String(d || '').trim().replace(/^"|"$/g, '');
  if (!s) return false;
  if (/^~(?=$|[\\/])/.test(s)) return true;
  if (process.platform === 'win32' && WSL_UNC.test(s)) return true;
  return localPath(s);
}

// un elenco separato da ";" (o da a capo) senza le voci che non si possono seguire
function cleanDirList(v) {
  return String(v || '').split(/[;\n]/).map(x => x.trim()).filter(Boolean).filter(watchableDir).join(';');
}

module.exports = { localPath, watchableDir, cleanDirList, WSL_UNC };
