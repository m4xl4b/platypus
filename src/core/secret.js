'use strict';
// I segreti dell'installazione (SEC-HTTP-1, docs/security/findings.md). Stanno nella cartella dei dati, accanto alle
// opzioni, in file che solo il proprietario legge (0600; su Windows vale la protezione della cartella del profilo).
//
//   token   32 byte casuali, in esadecimale. Serve solo da chiave HMAC-SHA256: non viaggia mai, non si scrive nei
//           registri, non va alla pagina e non finisce nelle impostazioni di Claude Code.
//
// Chi parla con il motore da un altro processo dello stesso utente (il guscio Tauri, gli script) ottiene una sessione
// così, senza mai mandare il gettone:
//   1. GET  /api/hello?n=<32 cifre esadecimali a caso>  →  { app: 'platypus', proof, nonce }
//      proof = HMAC(token, 'engine:' + n): chi chiede controlla che dall'altra parte ci sia il suo Platypus.
//   2. POST /api/session { nonce, proof: HMAC(token, 'client:' + nonce) }  →  { session }
// Le sessioni valgono per un solo avvio del motore (src/core/index.js).

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const TOKEN_FILE = 'token';
const HEX64 = /^[0-9a-f]{64}$/;

function readToken(dir) {
  try { const t = fs.readFileSync(path.join(dir, TOKEN_FILE), 'utf8').trim(); return HEX64.test(t) ? t : ''; } catch { return ''; }
}

// Il gettone della cartella: quello che c'è, oppure uno nuovo. Se la cartella non si può scrivere il motore parte lo
// stesso con un gettone che vive solo in memoria: l'ufficio funziona, chi sta in un altro processo no.
function loadToken(dir) {
  let t = readToken(dir);
  if (t) return t;
  t = crypto.randomBytes(32).toString('hex');
  const file = path.join(dir, TOKEN_FILE), tmp = file + '.' + process.pid + '.tmp';
  try {
    fs.mkdirSync(dir, { recursive: true });
    // un file che c'è ma non è un gettone (vuoto, rovinato) si rifà
    try { if (fs.existsSync(file) && !readToken(dir)) fs.rmSync(file, { force: true }); } catch {}
    // Due motori possono partire insieme sulla stessa cartella: il file compare già intero (scritto a parte e poi
    // collegato con il suo nome, che fallisce se c'è già), e vale per tutti quello che è arrivato per primo
    try { fs.rmSync(tmp, { force: true }); } catch {}
    fs.writeFileSync(tmp, t + '\n', { mode: 0o600, flag: 'wx' });
    if (process.platform !== 'win32') fs.chmodSync(tmp, 0o600);
    try { fs.linkSync(tmp, file); }
    catch (e) { if (!e || e.code !== 'EEXIST') { try { fs.renameSync(tmp, file); } catch {} } } // dischi senza collegamenti fisici
  } catch {}
  try { fs.rmSync(tmp, { force: true }); } catch {}
  return readToken(dir) || t;
}

function hmac(token, text) { return crypto.createHmac('sha256', Buffer.from(token, 'hex')).update(String(text)).digest('hex'); }

// confronto a tempo costante di due stringhe esadecimali
function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')); } catch { return false; }
}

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
  if (hello.status !== 200 || h.app !== 'platypus' || !sameHex(h.proof, hmac(token, 'engine:' + n)) || typeof h.nonce !== 'string') throw new Error('not this Platypus');
  const r = await request(port, 'POST', '/api/session', JSON.stringify({ nonce: h.nonce, proof: hmac(token, 'client:' + h.nonce) }));
  if (r.status !== 200 || !r.json || typeof r.json.session !== 'string') throw new Error('session refused');
  return r.json.session;
}

module.exports = { loadToken, readToken, hmac, sameHex, openSession, TOKEN_FILE };
