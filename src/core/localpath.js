'use strict';
// Percorsi che arrivano da fuori (transcript, hook, opzioni, richieste): stanno su questo computer?
// Si guarda solo com'è scritto il percorso, senza toccare il disco: provare un percorso di rete basta a contattare
// l'altro computer, e su Windows a mandargli le credenziali (SEC-SHELL-3, SEC-DATA-3, SEC-HTTP-2, SEC-DATA-7).

const path = require('path');

// Niente UNC (\\host\share, //host/share, \\?\…, \\.\…), niente percorsi relativi, niente "-" in testa
// (per un programma sarebbe un'opzione).
// Su Windows nemmeno un pezzo che finisce con un punto o uno spazio: Windows li toglie, quindi la cartella «tool.txt.»
// e il file «tool.txt» per cmd ed Esplora risorse sono lo stesso nome (SEC-SHELL-3). «.» e «..» restano quello che sono.
function localPath(d, platform = process.platform) {
  // la regola di «assoluto» è quella della piattaforma chiesta, non di quella su cui gira la prova
  const abs = p => (platform === 'win32' ? path.win32 : path.posix).isAbsolute(p);
  if (!(typeof d === 'string' && d.length > 0 && d.length < 500 && !/^[\\/]{2}/.test(d) && !d.startsWith('-') && abs(d))) return false;
  if (platform === 'win32' && d.split(/[\\/]/).some(seg => seg !== '.' && seg !== '..' && /[. ]$/.test(seg))) return false;
  return true;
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

// la cartella (cwd) che arriva nel contenuto di un hook (SEC-DATA-7): il motore poi ci cerca il CLAUDE.md e il Libro,
// quindi deve stare su questo computer, o dentro WSL quando l'ufficio gira su Windows
function hookDir(d) {
  return localPath(d) || (typeof d === 'string' && d.length < 500 && process.platform === 'win32' && WSL_UNC.test(d));
}

// un elenco separato da ";" (o da a capo) senza le voci che non si possono seguire
function cleanDirList(v) {
  return String(v || '').split(/[;\n]/).map(x => x.trim()).filter(Boolean).filter(watchableDir).join(';');
}

module.exports = { localPath, watchableDir, cleanDirList, hookDir, WSL_UNC };
