'use strict';
// Le impronte nello storico (2.21, K2 di docs/plans/2.21-session-comparison.md): quando si calcola l'impronta di una
// sessione (fingerprint.js) e dove va (collezione `fingerprints`, il codec è compare/store.js).
//
// Pigro, mai sul percorso degli eventi. Tre strade, tutte dal giro di un minuto del motore (index.js) o da una richiesta:
//   1. FINE SESSIONE: una sessione vera (non demo, con la cartella) finita da QUIET_MS, una volta per sessione e per
//      versione degli estrattori. Se la sessione riprende e finisce di nuovo, si rifà (il documento dice quando è stato
//      calcolato, `at`). L'ufficio toglie una sessione finita dopo pochi secondi (state.js, endedLingerMs) e una ferma
//      dopo il tempo di inattività: a ogni giro si guarda quali sessioni vere sono in ufficio (watch), e quelle finite o
//      uscite vanno in attesa (pending) con la loro ultima attività. L'attesa si salva nello store (META_PENDING), con
//      le sessioni ancora in ufficio, così un riavvio non le perde (CMP-STORE-4).
//   2. A RICHIESTA: fingerprintOf(sid) legge il documento e lo calcola se manca o è di una versione vecchia (per le
//      viste di K4). Restituisce una Promise.
//   3. IL PASSATO: le sessioni già nella collezione `sessions` senza impronta di questa versione, dalla più recente,
//      poche per giro e sotto un budget di byte, con un segno nello store (META_BACKFILL) che dice dove si è arrivati.
//      Quando ha finito, riparte solo per le sessioni più nuove di quelle già viste.
//
// IL THREAD DEL MOTORE. Sotto WORKER_BYTES (transcript principale più sottoagenti) si calcola qui, di seguito; sopra, in
// un worker_threads (di Node, nessuna dipendenza), un lavoro alla volta e con un tempo massimo. Oltre MAX_BYTES, o se il
// worker fallisce o va oltre il tempo, si scrive un documento senza livelli con `skipped` (too-big, error, timeout), così
// non si riprova a ogni giro: si riprova quando cambia la versione.
//
// LA VERSIONE. Un documento con v diverso da fingerprint.VERSION si rifà se il transcript c'è ancora; altrimenti resta
// com'è, con old: true.
//
// QUELLO CHE PLATYPUS SA della sessione (ctx.platypus, contratto in session.js): il suo riassunto in `sessions`, i modi
// del feedback dalle opzioni, la guardia del progetto, le sue azioni rischiose (`risks`), se si paga un abbonamento.
// null per una sessione che Platypus non ha mai visto (nessun riassunto).
//
// PRIVACY. Il segreto dell'installazione (secret.js, compare-key) serve agli hash e non va mai nei registri; nel registro
// vanno solo conteggi e classi di errore. La cartella del progetto letta dal transcript resta in memoria.

const fs = require('fs');
const F = require('./fingerprint');
const CS = require('./store');
const { errClass, markerHash } = require('./common');
const { FEATURES } = require('../feedback');

const QUIET_MS = 2 * 60000;               // una sessione finita aspetta così (il riassunto in `sessions` è già scritto)
const WORKER_BYTES = 4 * 1024 * 1024;     // oltre, il calcolo va in un worker
const MAX_BYTES = 256 * 1024 * 1024;      // oltre, non si calcola (skipped: too-big)
const TIMEOUT_MS = 3 * 60000;             // il tempo massimo di un worker (skipped: timeout)
// quanti byte si leggono sul thread del motore in un giro, al massimo (ogni calcolo qui è sotto WORKER_BYTES). Misurato:
// 12-18 MB/s su transcript sintetici da 4 MB (verifier K2), quindi circa 0,5 s di motore fermo al minuto (CMP-STORE-5)
const SYNC_BYTES = 6 * 1024 * 1024;
const FINAL_BYTES = 8 * 1024 * 1024;      // e alla chiusura, quando il motore si ferma
const BACKFILL_SESSIONS = 5;              // sessioni del passato calcolate in un giro
// la sola riga che un estrattore scrive nel registro (session.js scan): il livello e la classe dell'errore
const WORKER_LOG_RE = /^impronta: l'estrattore (prompt|context|harness|loop|outcomes) non ha funzionato \([A-Za-z]{1,40}\)$/;
const BACKFILL_LOOKUPS = 50;              // sessioni del passato guardate in un giro (cercarne il transcript costa)
const HEAD_BYTES = 256 * 1024;            // quanto si legge dall'inizio di un transcript per la cartella e l'inizio
const META_BACKFILL = 'compare.backfill', META_PENDING = 'compare.pending';
const MAX_PENDING = 500;                  // le sessioni in attesa ricordate, al massimo
const SID_RE = /^[A-Za-z0-9._:-]{1,120}$/;

// la cartella del progetto e l'istante della prima riga, dall'inizio del transcript (per le sessioni del passato che
// Platypus non ha più in ufficio). Solo in memoria
function headOf(file, max = HEAD_BYTES) {
  const out = { cwd: '', t: 0 };
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(max);
    const n = fs.readSync(fd, buf, 0, max, 0);
    const lines = buf.subarray(0, n).toString('utf8').split('\n');
    if (n === max) lines.pop(); // l'ultima riga è tagliata
    for (const l of lines) {
      let o = null;
      try { o = JSON.parse(l); } catch { continue; }
      if (!o || typeof o !== 'object') continue;
      if (!out.t && typeof o.timestamp === 'string') { const t = Date.parse(o.timestamp); if (Number.isFinite(t)) out.t = t; }
      if (!out.cwd && typeof o.cwd === 'string' && o.cwd) out.cwd = o.cwd;
      if (out.cwd && out.t) break;
    }
  } catch { /* il file non c'è o non si legge */ } finally { if (fd !== null) try { fs.closeSync(fd); } catch {} }
  return out;
}
// i byte di una sessione: il principale e i sottoagenti
function sizeOf(files) {
  let n = 0;
  for (const p of [files.main, ...(files.subs || []).map(s => s.path)]) { try { n += fs.statSync(p).size; } catch {} }
  return n;
}

// il codice del worker: calcola l'impronta e la manda indietro (solo la classe dell'errore, se fallisce)
const WORKER_CODE = `
const { workerData, parentPort } = require('worker_threads');
const cls = e => (e && e.constructor && /^[A-Za-z]{1,40}$/.test(e.constructor.name) ? e.constructor.name : 'Error');
try {
  const F = require(workerData.module);
  const logs = [];
  const fp = F.fingerprint(workerData.files, { secret: workerData.secret, platypus: workerData.platypus, now: () => workerData.now, log: m => { if (logs.length < 20) logs.push(String(m).slice(0, 200)); } });
  parentPort.postMessage({ ok: true, fp, logs });
} catch (e) { parentPort.postMessage({ ok: false, err: cls(e) }); }
`;

class FingerprintHistory {
  // history: lo storico (store, keys, queue, flush); parcels: il servizio del pacco (files); secret: il segreto degli
  // hash (stringa o funzione); settings(): le opzioni vive; guardOf(cwd): la guardia di un progetto aperto in ufficio
  constructor({ history, parcels, secret, settings = () => ({}), guardOf = null, clock = Date.now, log = () => {},
    quietMs = QUIET_MS, workerBytes = WORKER_BYTES, maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS, syncBytes = SYNC_BYTES,
    backfillSessions = BACKFILL_SESSIONS, workerModule = require.resolve('./fingerprint') } = {}) {
    this.history = history;
    this.parcels = parcels;
    this.secretOf = typeof secret === 'function' ? secret : () => secret;
    this.settings = settings;
    this.guardOf = guardOf;
    this.clock = clock;
    this.log = log;
    this.opts = { quietMs, workerBytes, maxBytes, timeoutMs, syncBytes, backfillSessions, workerModule };
    this.doneFor = new Map();   // sessione → la fine per cui l'impronta è già fatta (fine sessione)
    this.watch = new Map();     // le sessioni vere in ufficio all'ultimo giro: sid → { end, project, cwd, t }
    this.pending = null;        // le sessioni finite in attesa: sid → { end, project, cwd, t } (dallo store al primo giro)
    this.pendingSaved = '';
    this.job = null;            // il lavoro nel worker: { sid, promise, worker }
    this.chain = Promise.resolve(); // i lavori nel worker, uno dopo l'altro
    this.waiting = 0;           // i lavori in fila (i giri non ne aggiungono se ce n'è già uno)
    this.stopped = false;
  }

  coll() { return this.history.store.collection('fingerprints'); }
  docOf(sid) { try { return this.coll().get(sid); } catch { return null; } }
  // i file della sessione; un transcript principale che non c'è più vale come nessun file (CMP-STORE-7)
  filesOf(sid) { try { const f = this.parcels.files(sid) || null; return f && f.main && fs.existsSync(f.main) ? f : null; } catch { return null; } }
  busy() { return !!this.job || this.waiting > 0; }

  // ctx.platypus: quello che Platypus sa della sessione, o null se non l'ha mai vista
  platypusOf(sid, { project = null, cwd = '', live = false } = {}) {
    const store = this.history.store;
    let session = null;
    try { session = store.collection('sessions').get(sid); } catch {}
    if (!session) return null;
    const set = (() => { try { return this.settings() || {}; } catch { return {}; } })();
    const feedback = {};
    for (const [name, key] of Object.entries(FEATURES)) if (typeof set[key] === 'string') feedback[name] = set[key];
    let guard = null;
    // la guardia del Libro in memoria solo per una sessione in ufficio (guardOf apre il Libro di quella cartella)
    if (live && cwd && this.guardOf) { try { guard = this.guardOf(cwd); } catch {} }
    if (!guard && project) { try { const p = store.collection('projects').get(project); guard = (p && p.guard) || null; } catch {} }
    let risks = [];
    try { risks = store.collection('risks').find({ session: sid }, { fields: ['missed'], limit: 5000 }); } catch {}
    // live: le modalità sono quelle in vigore durante la sessione; altrimenti sono quelle di adesso (H7 allora è stimata)
    return { session, feedback, guard: guard || 'off', risks, subscription: set.parcelBilling !== 'api', live: !!live };
  }

  // tutto quello che serve per calcolare e salvare: { files, project, t, platypus, size }
  prepare(sid, files, { project = null, t = 0, cwd = '', live = false } = {}) {
    const f = { ...files };
    let head = null;
    if (!f.cwd) { head = headOf(f.main); if (cwd) f.cwd = cwd; else if (head.cwd) f.cwd = head.cwd; }
    if (!project && f.cwd) { try { project = this.history.keys.keyNow(f.cwd); } catch {} }
    if (!t) t = (head || headOf(f.main)).t || 0;
    // gen: quante volte si è chiesto di dimenticare un progetto, quando il lavoro è stato preparato (vedi write)
    return { sid, files: f, project, t, live, platypus: this.platypusOf(sid, { project, cwd: f.cwd, live }), size: sizeOf(f), gen: this.history.forgetGen || 0 };
  }

  // salva il documento (se si sa di che progetto è: senza, "Dimentica" non lo troverebbe)
  write(p, body) {
    // calcolata a richiesta per una sessione che Platypus non conosce: si tiene in memoria, mai nello storico (CMP-COMPARE-1)
    if (p.keep === false) { p.held = body; return false; }
    if (!p.project) return false;
    // nel frattempo qualcuno ha chiesto di dimenticare un progetto (un lavoro in coda o nel worker): non si salva niente;
    // se la sessione c'è ancora si rifà a un giro successivo (CMP-PRIV-17)
    if (p.gen !== undefined && (this.history.forgetGen || 0) !== p.gen) return false;
    try { this.history.queue('fingerprints', { _id: p.sid, project: p.project, t: p.t || 0, ...body }); return true; }
    catch (e) { this.log('impronte: non salvata (' + errClass(e) + ')'); return false; }
  }
  // l'HMAC del marcatore di un esperimento (K6): il marcatore stesso non va mai nello storico (CMP-PRIV-13)
  mkOf(fp) {
    const m = fp && fp.marker;
    if (!m || typeof m.experiment !== 'string' || typeof m.variant !== 'string') return null;
    try { return markerHash(this.secretOf(), m.experiment, m.variant); } catch { return null; }
  }
  // il calcolo qui, sul thread del motore
  runHere(p, now) {
    try {
      const fp = F.fingerprint(p.files, { secret: this.secretOf(), platypus: p.platypus, now: () => now, log: this.log });
      this.write(p, CS.toDoc(fp, { at: now, mk: this.mkOf(fp) }));
      return fp;
    } catch (e) {
      this.log('impronte: calcolo non riuscito (' + errClass(e) + ')');
      this.write(p, CS.skippedDoc('error', { source: p.files.source, at: now }));
      return null;
    }
  }
  // il calcolo in un worker: una Promise con l'impronta (o null). Un lavoro alla volta
  runWorker(p, now) {
    this.waiting++;
    const go = () => {
      this.waiting--;
      if (this.stopped) return null;
      return this.workerJob(p, now);
    };
    const promise = this.chain.then(go, go);
    this.chain = promise.then(() => {}, () => {});
    return promise;
  }
  workerJob(p, now) {
    const { Worker } = require('worker_threads');
    return new Promise(resolve => {
      let done = false, w = null, timer = null;
      const finish = (fp, why) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.job = null;
        if (w) w.terminate().catch(() => {});
        if (this.stopped) return resolve(fp || null); // il motore si è fermato (lo storico è chiuso): si rifà al prossimo avvio
        if (fp) this.write(p, CS.toDoc(fp, { at: now, mk: this.mkOf(fp) }));
        else { this.log(`impronte: calcolo nel worker non riuscito (${why})`); this.write(p, CS.skippedDoc(why, { source: p.files.source, at: now })); }
        try { this.history.flush(); } catch {}
        resolve(fp || null);
      };
      try {
        w = new Worker(WORKER_CODE, { eval: true, workerData: { module: this.opts.workerModule, files: p.files, secret: this.secretOf(), platypus: p.platypus, now } });
      } catch (e) { return finish(null, 'error'); }
      this.job = { sid: p.sid, worker: w };
      timer = setTimeout(() => finish(null, 'timeout'), this.opts.timeoutMs);
      if (timer.unref) timer.unref();
      w.once('message', m => {
        // dal worker si ripetono solo le righe fisse degli estrattori (il livello e la classe dell'errore), mai altro (CMP-PRIV-16)
        if (m && m.ok && m.fp) { for (const l of m.logs || []) if (WORKER_LOG_RE.test(String(l))) this.log(String(l)); finish(m.fp, null); }
        else finish(null, 'error');
      });
      w.once('error', () => finish(null, 'error'));
      w.once('exit', () => finish(null, 'error'));
    });
  }
  // calcola una sessione preparata: subito se è piccola (o il risultato), con il worker se è grande (una Promise)
  compute(p, now, { worker = true } = {}) {
    if (p.size > this.opts.maxBytes) { this.write(p, CS.skippedDoc('too-big', { source: p.files.source, at: now })); return null; }
    if (p.size > this.opts.workerBytes) return worker ? this.runWorker(p, now) : undefined;
    return this.runHere(p, now);
  }

  // l'attesa salvata, al primo bisogno (un giro o "dimentica", anche prima del primo giro: CMP-PRIV-20). Dallo store la
  // chiave del progetto, mai la cartella (si rilegge dal transcript) (CMP-STORE-9); istanti finiti e non oltre domani
  // (CMP-PRIV-22)
  loadPending() {
    if (this.pending) return this.pending;
    this.pending = new Map();
    try {
      const top = this.clock() + 24 * 3600000;
      const saved = JSON.parse(this.history.store.getMeta(META_PENDING) || '{}');
      for (const [sid, e] of Object.entries(saved && typeof saved === 'object' ? saved : {})) {
        if (!SID_RE.test(sid) || !e || !Number.isFinite(e.end) || e.end > top) continue;
        const t = Number(e.t);
        this.pending.set(sid, { end: e.end, project: typeof e.project === 'string' && /^[0-9a-f]{16}$/.test(e.project) ? e.project : null, cwd: '', t: Number.isFinite(t) && t >= 0 && t <= top ? t : 0 });
        if (this.pending.size >= MAX_PENDING) break;
      }
    } catch {}
    return this.pending;
  }
  // le sessioni vere in ufficio adesso; quelle finite, o uscite dall'ufficio dall'ultimo giro, vanno in attesa
  track(state) {
    this.loadPending();
    const here = new Set();
    if (state && state.sessions) {
      for (const s of state.sessions.values()) {
        if (!s || s.demo || !s.cwd || typeof s.id !== 'string' || !SID_RE.test(s.id)) continue;
        here.add(s.id);
        let project = null;
        try { project = this.history.keys.keyNow(s.cwd); } catch {}
        const e = { end: (s.ended ? s.endedAt : 0) || s.lastActivity || 0, project, cwd: s.cwd, t: s.createdAt || 0 };
        if (s.ended) { this.pending.set(s.id, e); this.watch.delete(s.id); }
        else { this.watch.set(s.id, e); this.pending.delete(s.id); } // ripresa: non è più in attesa
      }
    }
    for (const [sid, e] of [...this.watch]) if (!here.has(sid)) { this.watch.delete(sid); this.pending.set(sid, e); }
    while (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value);
  }
  // l'attesa nello store: le sessioni in attesa e quelle in ufficio (che a un riavvio sarebbero finite senza giro)
  savePending() {
    const all = {};
    // solo fine, chiave del progetto e inizio: i meta dello store sono fuori dalla guardia, la cartella resta in memoria
    for (const [sid, e] of [...this.watch, ...(this.pending || [])]) all[sid] = { end: e.end, project: e.project || null, t: e.t || 0 };
    const ids = Object.keys(all).slice(-MAX_PENDING);
    const json = JSON.stringify(Object.fromEntries(ids.map(k => [k, all[k]])));
    if (json === this.pendingSaved) return;
    this.pendingSaved = json;
    try { this.history.store.setMeta(META_PENDING, json); } catch {}
  }

  // "Dimentica questo progetto" (history.forgetProject): le sessioni del progetto escono dall'attesa e non si rifanno
  // per la stessa fine; una sessione ancora aperta che continua si rifà, come il suo riassunto (CMP-STORE-8)
  forget(keys, sessions) {
    const k = keys instanceof Set ? keys : new Set(keys || []);
    const ids = sessions instanceof Set ? sessions : new Set(sessions || []);
    // anche quelle senza progetto: non si sa di chi sono, meglio perderle che riscriverle (CMP-PRIV-19)
    for (const m of [this.watch, this.loadPending()]) {
      for (const [sid, e] of [...m]) if (ids.has(sid) || !e.project || k.has(e.project)) { m.delete(sid); this.doneFor.set(sid, e.end); }
    }
    this.pendingSaved = '';
    this.savePending();
  }

  // un giro (dal timer di un minuto del motore). final: alla chiusura (niente attesa, niente worker, budget piccolo)
  sweep(state, { now = this.clock(), final = false } = {}) {
    const out = { ended: 0, backfill: 0, bytes: 0, jobs: 0 };
    if (!this.history || !this.parcels || this.stopped) return out;
    let budget = final ? FINAL_BYTES : this.opts.syncBytes;
    // 1. le sessioni appena finite (anche quelle che l'ufficio ha già tolto)
    this.track(state);
    for (const [sid, e] of [...this.pending]) {
      if (!final && now - e.end < this.opts.quietMs) continue;
      if ((this.doneFor.get(sid) || -1) >= e.end) { this.pending.delete(sid); continue; }
      const doc = this.docOf(sid);
      if (doc && doc.v === F.VERSION && (doc.at || 0) >= e.end) { this.doneFor.set(sid, e.end); this.pending.delete(sid); continue; }
      if (this.job && this.job.sid === sid) continue;
      const files = this.filesOf(sid);
      if (!files) { this.doneFor.set(sid, e.end); this.pending.delete(sid); continue; }
      let project = e.project || null;
      if (!project && e.cwd) { try { project = this.history.keys.keyNow(e.cwd); } catch {} }
      const p = this.prepare(sid, files, { project, t: e.t || 0, cwd: e.cwd, live: true });
      if (p.size > this.opts.workerBytes && p.size <= this.opts.maxBytes) {
        if (final || this.busy()) continue; // al prossimo giro (o al prossimo avvio: l'attesa è salvata)
        this.compute(p, now);
        out.jobs++;
        this.doneFor.set(sid, e.end); this.pending.delete(sid);
        continue;
      }
      const small = p.size <= this.opts.maxBytes; // oltre il tetto non si legge niente (skipped: too-big)
      if (small && p.size > budget) break; // il resto al prossimo giro (CMP-STORE-5: mai oltre il budget)
      this.compute(p, now);
      if (small) { budget -= p.size; out.bytes += p.size; }
      out.ended++;
      this.doneFor.set(sid, e.end); this.pending.delete(sid);
    }
    while (this.doneFor.size > 2000) this.doneFor.delete(this.doneFor.keys().next().value);
    this.savePending();
    // 2. il passato
    if (!final && budget > 0) {
      try { const b = this.sweepBackfill(state, now, budget); out.backfill = b.sessions; out.bytes += b.bytes; out.jobs += b.jobs; }
      catch (e) { this.log('impronte: passato non letto (' + errClass(e) + ')'); }
    }
    if (out.ended || out.backfill) { try { this.history.flush(); } catch {} }
    return out;
  }

  // il segno del passato: { v, hi, lo, t, id, done } (hi: l'inizio della sessione più nuova quando il giro è partito;
  // lo: dove si ferma; t, id: l'ultima sessione guardata)
  mark() {
    let m = null;
    try { m = JSON.parse(this.history.store.getMeta(META_BACKFILL) || 'null'); } catch {}
    return m && m.v === F.VERSION ? m : null;
  }
  saveMark(m) { try { this.history.store.setMeta(META_BACKFILL, JSON.stringify(m)); } catch {} }

  sweepBackfill(state, now, budget) {
    const out = { sessions: 0, bytes: 0, jobs: 0 };
    const sessions = this.history.store.collection('sessions');
    const newest = () => { const d = sessions.find({}, { sort: { t: -1, _id: -1 }, limit: 1, fields: ['t'] })[0]; return d ? Number(d.t) || 0 : null; };
    let m = this.mark();
    if (!m) { const hi = newest(); if (hi === null) return out; m = { v: F.VERSION, hi, lo: null, t: null, id: null, done: false }; }
    if (m.done) {
      // finito: si riparte solo se ci sono sessioni più nuove di quelle già viste
      const hi = newest();
      if (hi === null || hi <= m.hi) return out;
      m = { v: F.VERSION, hi, lo: m.hi, t: null, id: null, done: false };
    }
    // le sessioni in ufficio sono della fine sessione (la strada 1), anche quelle finite da poco
    const live = id => !!(state && state.sessions && state.sessions.has(id));
    let looked = 0;
    while (looked < BACKFILL_LOOKUPS && out.sessions < this.opts.backfillSessions) {
      const filter = {};
      if (m.lo !== null) filter.t = { $gt: m.lo };
      if (m.t !== null) filter.$or = [{ t: { $lt: m.t } }, { t: m.t, _id: { $lt: m.id } }];
      const rows = sessions.find(filter, { sort: { t: -1, _id: -1 }, limit: 20, fields: ['project', 't'] });
      if (!rows.length) { m.done = true; break; }
      let stop = false;
      for (const r of rows) {
        if (looked >= BACKFILL_LOOKUPS || out.sessions >= this.opts.backfillSessions) { stop = true; break; }
        looked++;
        const sid = r._id;
        const next = () => { m.t = Number(r.t) || 0; m.id = sid; };
        if (typeof sid !== 'string' || !SID_RE.test(sid) || live(sid)) { next(); continue; }
        const doc = this.docOf(sid);
        if (doc && doc.v === F.VERSION) { next(); continue; }
        if (this.job && this.job.sid === sid) { stop = true; break; } // il suo lavoro è in corso: si aspetta
        const files = this.filesOf(sid);
        if (!files) {
          if (doc && !doc.old) this.history.queue('fingerprints', { _id: sid, project: doc.project, t: doc.t || 0, old: true }, { merge: true }); // CMP-STORE-6
          next(); continue;
        }
        const p = this.prepare(sid, files, { project: r.project || null, t: Number(r.t) || 0 });
        if (p.size > this.opts.workerBytes && p.size <= this.opts.maxBytes) {
          // nel worker; il segno resta qui finché il documento non c'è (al prossimo giro si va avanti)
          if (!this.busy()) { this.compute(p, now); out.jobs++; }
          stop = true; break;
        }
        const small = p.size <= this.opts.maxBytes;
        if (small && p.size > budget) { stop = true; break; } // mai oltre il budget (CMP-STORE-5)
        this.compute(p, now);
        if (small) { budget -= p.size; out.bytes += p.size; }
        out.sessions++;
        next();
      }
      if (stop) break;
    }
    this.saveMark(m);
    return out;
  }

  // a richiesta (le viste di K4): { status, fingerprint, stored? }. status: stored | computed | old | skipped | missing | invalid.
  // compute: false legge soltanto. Si salva solo l'impronta di una sessione che Platypus conosce: con il suo riassunto
  // (`sessions`) o viva nell'ufficio. Le altre (archiviate mai viste, o di un progetto dimenticato) si calcolano in memoria
  // e non si scrivono (stored: false), così un confronto non riporta niente nello storico dopo "Dimentica" (CMP-COMPARE-1).
  // Le stesse regole del giro di recupero e della fine sessione, che lavorano solo su sessioni con riassunto o dell'ufficio
  // store: false (K8, la carta d'identità di una sessione viva): si calcola in memoria e non si scrive, anche se Platypus la conosce
  async fingerprintOf(sid, { compute = true, state = null, now = this.clock(), store = true } = {}) {
    if (typeof sid !== 'string' || !SID_RE.test(sid)) return { status: 'invalid', fingerprint: null };
    const doc = this.docOf(sid);
    if (doc && doc.v === F.VERSION) return { status: doc.skipped ? 'skipped' : 'stored', fingerprint: CS.fromDoc(doc) };
    if (!compute) return { status: doc ? 'old' : 'missing', fingerprint: doc ? CS.fromDoc(doc) : null };
    const files = this.filesOf(sid);
    if (!files) {
      if (!doc) return { status: 'missing', fingerprint: null };
      if (!doc.old) { this.history.queue('fingerprints', { _id: sid, project: doc.project, t: doc.t || 0, old: true }, { merge: true }); try { this.history.flush(); } catch {} } // CMP-STORE-6
      return { status: 'old', fingerprint: CS.fromDoc({ ...doc, old: true }) };
    }
    const s = state && state.sessions && state.sessions.get(sid);
    let project = null, t = 0, cwd = '', known = false;
    try { const d = this.history.store.collection('sessions').get(sid); if (d) { known = true; project = d.project || null; t = d.t || 0; } } catch {}
    const office = !!(s && s.cwd && !s.demo);
    if (office) { cwd = s.cwd; t = t || s.createdAt || 0; if (!project) { try { project = this.history.keys.keyNow(s.cwd); } catch {} } }
    const keep = (known || office) && store !== false;
    const p = this.prepare(sid, files, { project, t, cwd, live: !!(s && s.cwd) });
    if (!keep) p.keep = false;
    const fp = await this.compute(p, now);
    if (keep) { try { this.history.flush(); } catch {} }
    if (!fp) {
      if (!keep) return p.held && p.held.skipped ? { status: 'skipped', stored: false, t: p.t || 0, project: p.project, fingerprint: CS.fromDoc(p.held) } : { status: 'missing', fingerprint: null };
      const back = this.docOf(sid);
      return back && back.skipped ? { status: 'skipped', fingerprint: CS.fromDoc(back) } : { status: 'missing', fingerprint: null };
    }
    const { marker, ...rest } = fp; // il marcatore resta fuori anche qui (CMP-PRIV-13)
    // non salvata: l'istante e la chiave del progetto (un hash) vengono dal transcript, per l'ordine e "due progetti"
    return keep ? { status: 'computed', stored: true, fingerprint: rest } : { status: 'computed', stored: false, t: p.t || 0, project: p.project, fingerprint: rest };
  }

  // alla chiusura del motore: le sessioni appena finite che stanno sul thread (poche), poi il worker si ferma
  stop(state) {
    try { this.sweep(state, { final: true }); } catch {}
    this.stopped = true;
    if (this.job && this.job.worker) { try { this.job.worker.terminate(); } catch {} }
  }
}

module.exports = { FingerprintHistory, headOf, sizeOf, QUIET_MS, WORKER_BYTES, MAX_BYTES, TIMEOUT_MS, SYNC_BYTES, BACKFILL_SESSIONS, BACKFILL_LOOKUPS, META_BACKFILL, META_PENDING };
