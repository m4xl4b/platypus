'use strict';
// I segreti dell'installazione (SEC-HTTP-1, SEC-HOOK-1, docs/security/findings.md). Stanno nella cartella dei dati,
// accanto alle opzioni, in file che solo il proprietario legge (0600; su Windows vale la protezione della cartella del
// profilo). Non si scrivono nei registri, non vanno alla pagina e non finiscono nelle impostazioni di Claude Code.
//
//   token        32 byte casuali, in esadecimale. Serve solo da chiave HMAC-SHA256: non viaggia mai.
//   hook-key     32 byte casuali, in esadecimale: quello che un hook deve presentare. Viaggia solo dentro una
//                connessione TLS di cui curl ha già controllato la chiave pubblica.
//   hook-header  una riga "X-Platypus-Hook: <hook-key>", che curl legge da sé (-H @file): così la chiave non sta nel
//                comando scritto in settings.json di Claude Code.
//   compare-key  32 byte casuali, in esadecimale: la chiave HMAC degli hash delle impronte delle sessioni (2.21,
//                compare/common.js). Serve solo a questa installazione: due hash si confrontano solo se vengono da qui.
//   tls-key.pem  la chiave privata (P-256) del certificato che il motore presenta agli hook. Il certificato si rifà a
//                ogni avvio, in memoria: per curl conta solo la chiave pubblica (--pinnedpubkey), che resta la stessa.
//
// Chi parla con il motore da un altro processo dello stesso utente (il guscio Tauri, gli script) ottiene una sessione
// così, senza mai mandare il gettone:
//   1. GET  /api/hello?n=<32 cifre esadecimali a caso>  →  { app: 'platypus', proof, nonce }
//      proof = HMAC(token, 'engine:<porta>:' + n): chi chiede controlla che dall'altra parte ci sia il suo Platypus,
//      su quella porta (la porta è quella che ha chiamato: un inoltro da un'altra porta non passa).
//   2. POST /api/session { nonce, proof: HMAC(token, 'client:<porta>:' + nonce) }  →  { session }
// Le sessioni valgono per un solo avvio del motore (src/core/index.js).

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const TOKEN_FILE = 'token', COMPARE_KEY_FILE = 'compare-key', HOOK_KEY_FILE = 'hook-key', HOOK_HEADER_FILE = 'hook-header', TLS_KEY_FILE = 'tls-key.pem';
const HOOK_HEADER = 'X-Platypus-Hook';
const HEX64 = /^[0-9a-f]{64}$/;

function readHex(dir, name) {
  try { const t = fs.readFileSync(path.join(dir, name), 'utf8').trim(); return HEX64.test(t) ? t : ''; } catch { return ''; }
}

// Un segreto della cartella: quello che c'è, oppure uno nuovo. read(dir) lo legge ('' se manca o è rovinato), make() ne
// fa uno. Se la cartella non si può scrivere si va avanti con quello appena fatto, che vive solo in memoria.
function firstWins(dir, name, read, make) {
  let v = read(dir);
  if (v) return v;
  v = make();
  const file = path.join(dir, name), tmp = file + '.' + process.pid + '.tmp';
  try {
    fs.mkdirSync(dir, { recursive: true });
    // un file che c'è ma non è valido (vuoto, rovinato) si rifà
    try { if (fs.existsSync(file) && !read(dir)) fs.rmSync(file, { force: true }); } catch {}
    // Due motori possono partire insieme sulla stessa cartella: il file compare già intero (scritto a parte e poi
    // collegato con il suo nome, che fallisce se c'è già), e vale per tutti quello che è arrivato per primo
    try { fs.rmSync(tmp, { force: true }); } catch {}
    fs.writeFileSync(tmp, v.endsWith('\n') ? v : v + '\n', { mode: 0o600, flag: 'wx' });
    if (process.platform !== 'win32') fs.chmodSync(tmp, 0o600);
    try { fs.linkSync(tmp, file); }
    catch (e) { if (!e || e.code !== 'EEXIST') { try { fs.renameSync(tmp, file); } catch {} } } // dischi senza collegamenti fisici
  } catch {}
  try { fs.rmSync(tmp, { force: true }); } catch {}
  return read(dir) || v;
}
const randomHex = () => crypto.randomBytes(32).toString('hex');

function readToken(dir) { return readHex(dir, TOKEN_FILE); }
// Il gettone della cartella. Senza cartella scrivibile l'ufficio funziona, chi sta in un altro processo no.
function loadToken(dir) { return firstWins(dir, TOKEN_FILE, readToken, randomHex); }

// La chiave degli hash delle impronte (2.21, K2): come il gettone, la prima che arriva vale per sempre. Mai nei
// registri, mai alla pagina
function loadCompareKey(dir) { return firstWins(dir, COMPARE_KEY_FILE, d => readHex(d, COMPARE_KEY_FILE), randomHex); }

function hmac(token, text) { return crypto.createHmac('sha256', Buffer.from(token, 'hex')).update(String(text)).digest('hex'); }

// confronto a tempo costante di due stringhe esadecimali
function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')); } catch { return false; }
}

// ---------------------------------------------------------------- hook (SEC-HOOK-1)
function readTlsKey(dir) {
  try {
    const pem = fs.readFileSync(path.join(dir, TLS_KEY_FILE), 'utf8');
    const k = crypto.createPrivateKey(pem);
    return k.asymmetricKeyType === 'ec' ? pem : '';
  } catch { return ''; }
}
function makeTlsKey() {
  return crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
}
// la chiave pubblica come la vuole curl: --pinnedpubkey "sha256//<questo>"
function pinOf(keyPem) {
  const spki = crypto.createPublicKey(crypto.createPrivateKey(keyPem)).export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(spki).digest('base64');
}

// Quello che serve a scrivere e a riconoscere un hook: { key, header, pin }.
//   key     la chiave che l'hook presenta (mai nel comando: curl la legge dal file)
//   header  il percorso del file hook-header, con le barre in avanti (va bene in Git Bash, cmd e PowerShell)
//   pin     l'impronta della chiave pubblica TLS del motore: un valore pubblico, sta nel comando
// Una volta per cartella e per processo: i segreti non cambiano mentre il motore gira.
const hookCache = new Map();
function hookInfo(dir) {
  const at = path.resolve(dir);
  if (hookCache.has(at)) return hookCache.get(at);
  const key = firstWins(at, HOOK_KEY_FILE, d => readHex(d, HOOK_KEY_FILE), randomHex);
  const tlsKey = firstWins(at, TLS_KEY_FILE, readTlsKey, makeTlsKey);
  // il file per curl segue la chiave che sta sul disco: se non è quello giusto si riscrive
  const file = path.join(at, HOOK_HEADER_FILE), line = `${HOOK_HEADER}: ${key}\n`;
  try {
    let cur = '';
    try { cur = fs.readFileSync(file, 'utf8'); } catch {}
    if (cur !== line) { fs.writeFileSync(file, line, { mode: 0o600 }); if (process.platform !== 'win32') fs.chmodSync(file, 0o600); }
  } catch {}
  const info = { key, header: file.split(path.sep).join('/'), pin: pinOf(tlsKey), tlsKey };
  hookCache.set(at, info);
  return info;
}

// Un certificato firmato da sé per quella chiave, costruito a mano in DER (nessuna dipendenza). Nome e scadenza non
// li guarda nessuno: curl controlla solo che la chiave pubblica sia quella scritta nel comando dell'hook.
const derLen = n => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (t, ...parts) => { const b = Buffer.concat(parts); return Buffer.concat([Buffer.from([t]), derLen(b.length), b]); };
function selfSigned(keyPem) {
  const privateKey = crypto.createPrivateKey(keyPem);
  const spki = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const seq = (...p) => tlv(0x30, ...p), oid = hex => tlv(0x06, Buffer.from(hex, 'hex'));
  const utc = d => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
  const alg = seq(oid('2a8648ce3d040302')); // ecdsa-with-SHA256
  const name = seq(tlv(0x31, seq(oid('550403'), tlv(0x0c, Buffer.from('Platypus local')))));
  const serial = tlv(0x02, Buffer.concat([Buffer.from([1]), crypto.randomBytes(8)]));
  const now = Date.now();
  const tbs = seq(tlv(0xa0, tlv(0x02, Buffer.from([2]))), serial, alg, name, seq(utc(new Date(now - 86400000)), utc(new Date(now + 10 * 365 * 86400000))), name, spki);
  const der = seq(tbs, alg, tlv(0x03, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  return '-----BEGIN CERTIFICATE-----\n' + der.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n';
}
// le opzioni per https.createServer: la chiave della cartella e un certificato fatto adesso
function tlsOptions(dir) {
  const { tlsKey } = hookInfo(dir);
  return { key: tlsKey, cert: selfSigned(tlsKey), minVersion: 'TLSv1.2' };
}

// ---------------------------------------------------------------- per gli script (un altro processo dello stesso utente)
function request(port, method, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'Content-Type': 'application/json' } }, res => {
      let d = '';
      res.on('data', c => { d += c; if (d.length > 65536) req.destroy(); });
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, json: j }); });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
    if (body) req.write(body);
    req.end();
  });
}

// Apre una sessione sul motore in ascolto su quella porta, con il gettone della cartella dei dati (senza dir: quella di
// questo utente). Rifiuta se dall'altra parte non c'è un Platypus che conosce lo stesso gettone. → la sessione
async function openSession(port, dir) {
  const token = readToken(dir || require('../paths').dataDir());
  if (!token) throw new Error('no token');
  const n = crypto.randomBytes(16).toString('hex');
  const hello = await request(port, 'GET', '/api/hello?n=' + n);
  const h = hello.json || {};
  if (hello.status !== 200 || h.app !== 'platypus' || !sameHex(h.proof, hmac(token, 'engine:' + port + ':' + n)) || typeof h.nonce !== 'string') throw new Error('not this Platypus');
  const r = await request(port, 'POST', '/api/session', JSON.stringify({ nonce: h.nonce, proof: hmac(token, 'client:' + port + ':' + h.nonce) }));
  if (r.status !== 200 || !r.json || typeof r.json.session !== 'string') throw new Error('session refused');
  return r.json.session;
}

// Manda un hook al motore come fa curl dal comando installato: TLS, la chiave pubblica controllata prima di mandare
// qualcosa, e la chiave degli hook nell'intestazione. body: testo o Buffer. → { status, body }
function postHook(port, p, body, dir, { timeout = 15000 } = {}) {
  const info = hookInfo(dir || require('../paths').dataDir());
  const data = Buffer.isBuffer(body) ? body : Buffer.from(String(body == null ? '' : body));
  return new Promise((resolve, reject) => {
    // prima la connessione, da sola: la richiesta parte solo se dall'altra parte c'è la chiave del nostro motore
    const sock = require('tls').connect({ host: '127.0.0.1', port, rejectUnauthorized: false });
    sock.setTimeout(timeout, () => sock.destroy(new Error('timeout')));
    sock.once('error', reject);
    sock.once('secureConnect', () => {
      const cert = sock.getPeerX509Certificate();
      const pin = cert ? crypto.createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64') : '';
      if (pin !== info.pin) { sock.destroy(); return reject(new Error('pinned key mismatch')); }
      const agent = new http.Agent();
      agent.createConnection = () => sock; // la richiesta viaggia sulla connessione appena controllata
      const req = http.request({
        agent, host: '127.0.0.1', port, path: p, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, [HOOK_HEADER]: info.key },
      }, res => {
        let d = '';
        res.on('data', c => { d += c; });
        res.on('end', () => { sock.destroy(); resolve({ status: res.statusCode, body: d }); });
      });
      req.on('error', reject);
      req.end(data);
    });
  });
}

module.exports = { loadToken, readToken, loadCompareKey, COMPARE_KEY_FILE, hmac, sameHex, openSession, hookInfo, tlsOptions, pinOf, postHook, TOKEN_FILE, HOOK_HEADER };
