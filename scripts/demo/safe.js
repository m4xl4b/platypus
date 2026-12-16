'use strict';
// La cartella della dimostrazione: dove può stare, come si riconosce, come ci si scrive e soprattutto come si cancella.
// Cancellare la cartella sbagliata è il guaio peggiore che questi script possano fare, quindi:
//   - ogni cancellazione passa da remove(), che a ogni chiamata ricontrolla tutto da capo;
//   - si cancella solo dentro una radice con il suo segno (.platypus-demo), scritto da demo-setup per quel percorso;
//   - dentro la radice si cancella solo quello che sta in un elenco (mayRemove), mai un percorso qualunque;
//   - un collegamento (o una giunzione) si toglie, ma non si segue mai: quello che c'è dall'altra parte resta.
// Nel dubbio ci si ferma con un errore, senza toccare niente.

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const WIN = process.platform === 'win32';
const KIND = 'platypus-demo', MARK = '.platypus-demo';
const PARTS = ['negozio', 'bin', 'claude-config', 'platypus-data', 'home']; // le cartelle della radice
const FILES = ['prompts.txt', 'start-office.cmd', 'start-claude.cmd', 'office.pid', 'keep.json']; // e i suoi file
const OWN_MARK = ['negozio', 'bin']; // hanno anche un segno loro: si svuotano a ogni reset
const FORBIDDEN = new Set(['.claude', '.platypus']);
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RETRIES = 5, RETRY_MS = 200;

// un errore da mostrare così com'è, senza la traccia
class DemoError extends Error {}
const stop = msg => { throw new DemoError(msg); };

const fold = p => (WIN || process.platform === 'darwin' ? p.toLowerCase() : p); // dischi che non distinguono le maiuscole
const same = (a, b) => fold(path.resolve(a)) === fold(path.resolve(b));
// p sta dentro dir (non è dir)
const inside = (p, dir) => { const rel = path.relative(fold(path.resolve(dir)), fold(path.resolve(p))); return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };
const lstat = p => { try { return fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; } };
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// il nome della cartella delle sessioni che Claude Code usa per un progetto
const slugOf = cwd => String(cwd).replace(/[^A-Za-z0-9]/g, '-');

// il percorso vero: la parte che esiste già, risolta, più il resto
function realOf(p) {
  let head = path.resolve(p), tail = '';
  while (!lstat(head)) { const up = path.dirname(head); if (up === head) break; tail = path.join(path.basename(head), tail); head = up; }
  try { return path.join(fs.realpathSync.native(head), tail); } catch { return stop('Non riesco a leggere il percorso ' + p + '.'); }
}

// ---------------------------------------------------------------- dove può stare la radice
// → il percorso vero della radice (che può non esistere ancora). Non scrive niente.
function checkPlace(input) {
  if (typeof input !== 'string' || !input.trim() || !path.isAbsolute(input)) stop('La cartella della demo va scritta con il percorso completo, per esempio D:\\platypus-demo.');
  if (/^[\\/]{2}/.test(input)) stop('La cartella della demo deve stare su un disco di questo computer, non in rete: ' + input);
  const asked = path.resolve(input);
  // finisce in un file .cmd e nel comando di un hook: questi caratteri lì diventerebbero altro
  if (/["$`%!^&|<>;\r\n]/.test(asked)) stop('Il percorso della cartella della demo ha un carattere che non si può usare in un comando: ' + asked);
  if (asked === path.parse(asked).root) stop('La radice di un disco non può essere la cartella della demo: ' + asked);
  // Windows toglie il punto e lo spazio in fondo ai nomi, ma non sempre: la cartella sarebbe ora una ora un'altra
  if (asked.split(/[\\/]+/).some(n => /[. ]$/.test(n))) stop('Un nome di cartella non può finire con un punto o uno spazio: ' + asked);
  const st = lstat(asked);
  if (st && st.isSymbolicLink()) stop('La cartella della demo è un collegamento: ' + asked);
  if (st && !st.isDirectory()) stop('Esiste già un file con questo nome: ' + asked);
  const root = realOf(asked);
  // un disco montato in una cartella, o un nome corto (PLATYP~1), non si vedono con lstat: il nome vero è un altro
  if (st && !same(root, path.join(realOf(path.dirname(asked)), path.basename(asked)))) stop('La cartella della demo porta da un\'altra parte: ' + asked + ' → ' + root);
  for (const p of [asked, root]) {
    for (const name of p.split(/[\\/]+/)) if (FORBIDDEN.has(name.toLowerCase().replace(/[. ]+$/, ''))) stop('La cartella della demo non può stare dentro ' + name + ': ' + p);
  }
  if (root === path.parse(root).root) stop('La radice di un disco non può essere la cartella della demo: ' + root);
  // la casa: quella dell'ambiente e quella dell'utente secondo il sistema (USERPROFILE e HOME possono essere finte)
  const homes = [os.homedir(), process.env.USERPROFILE, process.env.HOME];
  try { homes.push(os.userInfo().homedir); } catch {}
  for (const h of homes) {
    if (!h || !path.isAbsolute(h)) continue;
    const home = realOf(h);
    if (same(root, home) || inside(home, root)) stop('La cartella della demo non può essere la cartella dell\'utente, né contenerla: ' + root);
  }
  const repo = realOf(REPO);
  if (same(root, repo) || inside(repo, root) || inside(root, repo)) stop('La cartella della demo non può essere il repository di Platypus, né contenerlo o starci dentro: ' + root);
  return root;
}

// ---------------------------------------------------------------- il segno
function readMark(file) {
  const st = lstat(file);
  if (!st) return null;
  if (!st.isFile() || st.size > 4096) return {};
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
}
// la radice di una demo fatta da demo-setup → { root, port }. Altrimenti un errore
function openRoot(input) {
  const root = checkPlace(input);
  if (!lstat(root)) stop('La cartella della demo non c\'è: ' + root + '. Prima serve: node scripts/demo-setup.js');
  const m = readMark(path.join(root, MARK));
  if (!m) stop(`In ${root} manca il segno ${MARK}: non l'ha fatta demo-setup, quindi non la tocco.`);
  if (m.kind !== KIND || typeof m.root !== 'string' || !same(m.root, root)) stop(`Il segno ${MARK} in ${root} non è di questa cartella: non la tocco.`);
  for (const name of PARTS) plainFolder(root, name);
  return { root, port: m.port };
}
// una cartella della radice, se c'è, è una cartella vera
function plainFolder(root, name) {
  const p = path.join(root, name), st = lstat(p);
  if (!st) return false;
  if (st.isSymbolicLink() || !st.isDirectory() || !same(fs.realpathSync.native(p), p)) stop(`${p} è un collegamento, o non è una cartella: mi fermo senza toccare niente.`);
  return true;
}
// il segno di negozio e di bin: true se c'è ed è giusto
function ownMark(root, name) {
  const m = readMark(path.join(root, name, MARK));
  return !!m && m.kind === KIND && m.part === name && typeof m.root === 'string' && same(m.root, root);
}

// crea la radice, o riconosce quella che c'è. Una cartella piena senza segno non si adotta mai
function makeRoot(input, port) {
  const root = checkPlace(input);
  if (!lstat(root)) {
    if (!lstat(path.dirname(root))) stop('La cartella che dovrebbe contenere la demo non c\'è: ' + path.dirname(root));
    fs.mkdirSync(root, { mode: 0o700 });
  }
  if (fs.readdirSync(root).length) openRoot(root);
  const before = readMark(path.join(root, MARK));
  if (!before || before.port !== port) fs.writeFileSync(path.join(root, MARK), JSON.stringify({ kind: KIND, root, port }, null, 2) + '\n');
  return openRoot(root);
}

// ---------------------------------------------------------------- scrivere
// un percorso relativo alla radice, con tutte le cartelle in mezzo che sono cartelle vere (o non ci sono ancora)
function at(root, rel) {
  const parts = String(rel).split('/');
  if (!rel || parts.some(x => !x || x === '.' || x === '..' || /[\\:]/.test(x))) stop('Percorso non valido dentro la demo: ' + rel);
  for (let i = 1; i < parts.length; i++) if (!plainFolder(root, path.join(...parts.slice(0, i)))) break;
  return path.join(root, ...parts);
}
function makeDir(root, rel) {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const p = at(root, parts.slice(0, i).join('/'));
    if (!plainFolder(root, path.relative(root, p))) fs.mkdirSync(p, { mode: 0o700 });
  }
}
// scrive un file della demo. Se al suo posto c'è un collegamento si ferma: scriverebbe da un'altra parte
function write(root, rel, data, { mode } = {}) {
  const dir = rel.split('/').slice(0, -1).join('/');
  if (dir) makeDir(root, dir);
  const p = at(root, rel);
  plainFile(p);
  fs.writeFileSync(p, data);
  if (mode && !WIN) fs.chmodSync(p, mode);
  return p;
}
function plainFile(p) {
  const st = lstat(p);
  if (st && (!st.isFile() || st.nlink > 1)) stop(`${p} è un collegamento, o non è un file: mi fermo senza toccarlo.`);
  return !!st;
}

// ---------------------------------------------------------------- cancellare
// quello che si può cancellare: 'contents' svuota la cartella e la lascia lì (un terminale fermo dentro la blocca)
function mayRemove(root, rel, all) {
  if (OWN_MARK.includes(rel)) return all ? 'all' : 'contents';
  if (rel === 'office.pid') return 'all';
  const slug = slugOf(path.join(root, 'negozio'));
  const m = /^claude-config\/projects\/([^/]+)\/([^/]+)$/.exec(rel);
  if (m && fold(m[1]) === fold(slug) && new RegExp(`^${UUID}(\\.jsonl)?$`, 'i').test(m[2])) return 'all';
  if (/^platypus-data\/(platypus\.db[^/]*|demo-parcel|launch\.log[^/]*)$/.test(rel)) return 'all';
  if (all && (PARTS.includes(rel) || FILES.includes(rel))) return 'all'; // solo per --remove
  return '';
}
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'EMFILE', 'ENFILE']);
function retry(p, fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (e.code === 'ENOENT') return;
      if (!BUSY.has(e.code)) throw e;
      if (i >= RETRIES) stop(`Non riesco a cancellare ${p} (${e.code}): forse un programma o un terminale lo sta usando. Chiudilo e riprova.`);
      pause(RETRY_MS);
    }
  }
}
// cancella p, che è p davvero (il percorso vero). I collegamenti si tolgono senza guardare dove portano
function wipe(p, { keep = false, last = '', dev = null } = {}) {
  const st = lstat(p);
  if (!st) return;
  if (st.isSymbolicLink() || !st.isDirectory()) return retry(p, () => fs.unlinkSync(p));
  // una cartella che porta altrove senza sembrare un collegamento (un disco montato lì): ci si ferma
  if (!same(fs.realpathSync.native(p), p) || (dev !== null && st.dev !== dev)) stop(`${p} porta da un'altra parte: mi fermo, non la cancello.`);
  const names = fs.readdirSync(p);
  for (const n of names) if (n !== last) wipe(path.join(p, n), { dev: st.dev });
  if (last && names.includes(last)) wipe(path.join(p, last)); // il segno per ultimo: se ci si ferma a metà si può riprovare
  if (!keep) retry(p, () => fs.rmdirSync(p));
}
// L'unica strada per cancellare qualcosa. rel: percorso dentro la radice, con le barre in avanti.
// all: anche le cartelle della radice che il reset conserva (accesso, dati); solo demo-setup --remove. → true se c'era
function remove(input, rel, { all = false } = {}) {
  const { root } = openRoot(input);
  const how = mayRemove(root, rel, all);
  if (!how) stop('Non è una cosa che la demo può cancellare: ' + rel);
  const p = at(root, rel);
  if (!inside(p, root)) stop('Fuori dalla cartella della demo: ' + p);
  if (!lstat(p)) return false;
  if (OWN_MARK.includes(rel) && fs.readdirSync(p).length && !ownMark(root, rel)) {
    stop(`${p} non ha il suo segno ${MARK}: non la cancello. Se è davvero la cartella della demo, svuotala a mano e riprova.`);
  }
  wipe(p, { keep: how === 'contents', last: OWN_MARK.includes(rel) ? MARK : '' });
  return true;
}
// quello che c'è nella radice e non è della demo
function strangers(root) { return fs.readdirSync(root).filter(n => n !== MARK && !PARTS.includes(n) && !FILES.includes(n)); }
// alla fine di --remove: il segno e la radice, solo se dentro non c'è altro. → false se resta qualcosa
function removeEmptyRoot(input) {
  const { root } = openRoot(input);
  if (fs.readdirSync(root).some(n => n !== MARK)) return false;
  retry(root, () => fs.unlinkSync(path.join(root, MARK)));
  retry(root, () => fs.rmdirSync(root));
  return true;
}

module.exports = { DemoError, REPO, KIND, MARK, PARTS, FILES, UUID, checkPlace, openRoot, makeRoot, ownMark, plainFile, makeDir, write, at, remove, removeEmptyRoot, strangers, slugOf, same, inside, fold };
