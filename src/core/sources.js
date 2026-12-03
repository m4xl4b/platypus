'use strict';
// Fonti dati locali di Claude Code:
//  - transcript JSONL in <config>/projects/<progetto>/<sessione>.jsonl
//  - sottoagenti in   <config>/projects/<progetto>/<sessione>/subagents/agent-<id>.jsonl (+ .meta.json)
//  - Workflow:        <sessione>/subagents/workflows/<runId>/agent-<id>.jsonl (+ .meta.json) e journal.jsonl
//                     (avvii, etichette, fasi, esiti), riepilogo finale in <sessione>/workflows/<runId>.json
//  - registro sessioni vive in <config>/sessions/<pid>.json
// Tutto in sola lettura.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { StringDecoder } = require('string_decoder');
const { watchableDir } = require('./localpath');

function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

const RECENT_MS = 25 * 60 * 1000;    // file modificati di recente da seguire
const TAIL_BYTES = 1024 * 1024;       // all'avvio leggiamo al massimo l'ultimo MB di ogni file
const READ_BYTES = 4 * 1024 * 1024;   // quanto si legge in un colpo solo di un file cresciuto (come accountPrefix)
// Su Windows aprire un file costa ~0,4 ms (antivirus), uno statSync ~12 µs, un readdirSync ~100 µs: con centinaia
// di transcript e sottoagenti rileggere tutto a ogni giro teneva occupato il motore per decine o centinaia di ms
// (P4 riga 9 di docs/plans/2.16-performance.md). Per questo i giri leggono solo quello che può essere cambiato.
const FULL_SCAN_MS = 30 * 1000;       // ogni quanto la scansione ricontrolla anche i file vecchi non seguiti
const RACY_MS = 2000;                 // una data di modifica più giovane di così può non vedere un cambio appena fatto
const WATCH_GRACE_MS = 1500;          // una crescita più vecchia di così, senza nessun evento di fs.watch dopo, è un evento perso
const WATCH_DOUBT_MS = 10 * 60 * 1000; // dopo un evento perso, per quanto ogni giro torna completo

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

// un transcript ripreso (2.19.1, K2): Claude Code comincia il file nuovo con le righe copiate da una sessione più
// vecchia (il suo sessionId, i suoi orari), poi scrive le sue (sessionId = il nome del file). Le righe copiate non sono
// di questa sessione e non devono creare né aggiornare quella vecchia: se esiste ancora, la segue il suo file.
// La regola vale solo se il file ha righe sue (la coda porta il suo id): un file con un nome diverso resta com'è.
const OWN_TAIL = 256 * 1024;
function hasOwnLines(p, size, id) {
  if (!id || !size) return false;
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    const len = Math.min(size, OWN_TAIL), buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, size - len);
    const tail = buf.toString('utf8', 0, n);
    return tail.includes('"sessionId":"' + id + '"') || tail.includes('"sessionId": "' + id + '"');
  } catch { return false; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
// una riga copiata da un'altra sessione nel transcript principale di una sessione ripresa
function copiedLine(rec, obj) {
  if (rec.agentId || rec.journal) return false;
  if (!rec.own && obj.sessionId === rec.sessionId) rec.own = true; // le sue righe cominciano adesso (un file appena ripreso)
  return !!rec.own && typeof obj.sessionId === 'string' && obj.sessionId !== '' && obj.sessionId !== rec.sessionId;
}

// una riga di transcript è un oggetto: JSON valido di un altro tipo (null, numeri, stringhe, elenchi) si salta
function isRecord(o) {
  return !!o && typeof o === 'object' && !Array.isArray(o);
}

function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

class TranscriptWatcher {
  constructor(state, opts = {}) {
    this.state = state;
    this.base = opts.base || claudeDir();
    this.forceCowork = !!opts.forceCowork; // cartella di una sessione Cowork dell'app desktop
    this.projectsDir = path.join(this.base, 'projects');
    this.files = new Map(); // path -> {offset, partial, sessionId, agentId, metaPath, meta}
    this.wantSessions = new Set(); // sessioni vive (dal registro) da seguire anche se il file è vecchio
    this.trackedSessions = new Set(); // sessioni di cui stiamo leggendo il transcript principale
    this.runSummaries = new Map(); // riepiloghi dei Workflow già letti: path -> mtime
    this.dirs = new Map();    // elenchi delle cartelle già letti: path -> {mtime, at, list} (si rileggono quando la cartella cambia)
    this.oldFiles = new Map(); // .jsonl vecchi trovati e non seguiti: path -> sessionId (si ricontrollano al giro completo)
    this.lastFullScan = 0;   // ultimo giro completo (file vecchi e sottoagenti di tutte le sessioni)
    this.lastFreshScan = 0;  // ultima volta che gli elenchi delle cartelle si sono riletti tutti dal disco
    this.lastWatchAt = 0;    // ultimo evento di fs.watch
    this.missedSince = undefined; // la più vecchia crescita trovata dai giri di controllo e non (ancora) segnalata da fs.watch
    this.watchDoubtUntil = 0; // fino a quando non ci si fida di fs.watch
    this.timers = [];
    this.watcher = null;
  }

  start() {
    this.scan(true);
    this.timers.push(setInterval(() => this.scan(false), 4000));
    this.timers.push(setInterval(() => this.pollLive(), 700));
    this.timers.push(setInterval(() => this.refreshMeta(), 2500));
    try {
      const fw = fs.watch(this.projectsDir, { recursive: true }, (_e, rel) => {
        this.lastWatchAt = Date.now();
        if (!rel) return;
        const p = path.join(this.projectsDir, rel.toString());
        if (p.endsWith('.jsonl')) {
          if (this.files.has(p)) this.readNew(p);
          else this.maybeTrack(p, false);
        } else if (p.endsWith('.meta.json')) {
          this.refreshMeta();
        } else if (p.endsWith('.json')) {
          const r = path.relative(this.projectsDir, p).split(path.sep);
          if (r.length === 4 && r[2] === 'workflows' && this.trackedSessions.has(r[1])) this.readRunSummary(p, r[1]);
        }
      });
      this.watcher = fw;
      // fs.watch che si ferma (errore o chiusura): non ci si fida più, ogni giro torna completo come senza fs.watch
      const lost = () => { if (this.watcher === fw) this.watcher = null; };
      fw.on('error', () => { lost(); try { fw.close(); } catch {} });
      fw.on('close', lost);
    } catch { /* fs.watch ricorsivo non disponibile: bastano i timer */ }
  }

  stop() {
    this.timers.forEach(clearInterval);
    if (this.watcher) try { this.watcher.close(); } catch {}
  }

  classify(p) {
    // .../projects/<proj>/<sid>.jsonl  oppure .../projects/<proj>/<sid>/subagents/agent-<id>.jsonl
    const rel = path.relative(this.projectsDir, p).split(path.sep);
    if (rel.length === 2 && rel[1].endsWith('.jsonl')) {
      return { sessionId: rel[1].slice(0, -6), agentId: null };
    }
    if (rel.length === 4 && rel[2] === 'subagents' && /^agent-.+\.jsonl$/.test(rel[3])) {
      const agentId = rel[3].slice(6, -6);
      return { sessionId: rel[1], agentId, metaPath: p.slice(0, -6) + '.meta.json' };
    }
    // gli agenti di un Workflow e il suo giornale: .../<sid>/subagents/workflows/<runId>/...
    if (rel.length === 6 && rel[2] === 'subagents' && rel[3] === 'workflows') {
      if (/^agent-.+\.jsonl$/.test(rel[5])) return { sessionId: rel[1], agentId: rel[5].slice(6, -6), metaPath: p.slice(0, -6) + '.meta.json', runId: rel[4] };
      if (rel[5] === 'journal.jsonl') return { sessionId: rel[1], agentId: null, runId: rel[4], journal: true };
    }
    return null;
  }

  // il riepilogo di un Workflow finito: .../<sid>/workflows/<runId>.json (si rilegge quando cambia)
  readRunSummary(p, sessionId) {
    let st;
    try { st = fs.statSync(p); } catch { return; }
    if (this.runSummaries.get(p) === st.mtimeMs) return;
    const o = readJson(p);
    if (!o || typeof o !== 'object') return;
    this.runSummaries.set(p, st.mtimeMs);
    this.state.applyWorkflowSummary(sessionId, String(o.runId || path.basename(p, '.json')), o);
  }

  // l'elenco di una cartella: si rilegge solo se la sua data di modifica è cambiata (cambia quando un file
  // viene creato, tolto o rinominato), altrimenti basta uno statSync. Se la data è troppo vicina alla lettura
  // non ci si fida: un file creato nello stesso istante potrebbe non cambiarla.
  // Con fresh (almeno ogni FULL_SCAN_MS) si rilegge comunque: se un disco non aggiorna la data, al più 30 s di ritardo.
  listDir(dir, seen, fresh) {
    if (seen) seen.add(dir);
    let st;
    try { st = fs.statSync(dir); } catch { this.dirs.delete(dir); return null; }
    const c = this.dirs.get(dir);
    if (!fresh && c && c.mtime === st.mtimeMs && c.at - st.mtimeMs > RACY_MS) return c.list;
    const at = Date.now();
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { this.dirs.delete(dir); return null; }
    this.dirs.set(dir, { mtime: st.mtimeMs, at, list });
    return list;
  }

  scan(initial) {
    const t = Date.now();
    // i file seguiti fermi da tempo non si guardano ogni 700 ms (pollLive): qui, ogni 4 s
    // (un sottoagente ripreso con SendMessage arriva comunque subito da fs.watch). Si fa per primo: se si scopre
    // che fs.watch ha perso un evento, questo stesso giro è già completo.
    if (!initial) for (const [p, rec] of this.files) if (!this.isLive(rec, t)) this.readNew(p, { poll: true });
    this.checkWatch(t);
    // giro completo: all'avvio, ogni FULL_SCAN_MS, e sempre se fs.watch non c'è o ha perso eventi da poco (allora i
    // timer sono l'unico modo di accorgersi che un file vecchio è ripartito); negli altri giri i .jsonl vecchi già visti
    // non si ricontrollano: se cambiano ce lo dice fs.watch (maybeTrack), salvo quelli di una sessione viva o già seguita
    const fullPass = initial || !this.watcher || t < this.watchDoubtUntil || t - this.lastFullScan >= FULL_SCAN_MS;
    const fresh = initial || t - this.lastFreshScan >= FULL_SCAN_MS;
    const seen = fullPass ? new Set() : null;
    if (fullPass) { this.lastFullScan = t; this.oldFiles.clear(); }
    if (fresh) this.lastFreshScan = t;
    const track = p => {
      const sid = this.oldFiles.get(p);
      if (sid !== undefined && !this.wantSessions.has(sid) && !this.trackedSessions.has(sid)) return;
      this.maybeTrack(p, initial, t);
    };
    const projects = this.listDir(this.projectsDir, seen, fresh);
    if (!projects) return;
    for (const d of projects) {
      if (!d.isDirectory()) continue;
      const pdir = path.join(this.projectsDir, d.name);
      const entries = this.listDir(pdir, seen, fresh);
      if (!entries) continue;
      for (const e of entries) {
        const full = path.join(pdir, e.name);
        if (e.isFile() && e.name.endsWith('.jsonl')) {
          track(full);
        } else if (e.isDirectory()) {
          // sessione non seguita e non viva: fra un giro completo e l'altro i suoi sottoagenti nuovi li segnala fs.watch
          if (!fullPass && !this.trackedSessions.has(e.name) && !this.wantSessions.has(e.name)) continue;
          const sdir = path.join(full, 'subagents');
          const subs = this.listDir(sdir, seen, fresh) || [];
          for (const f of subs) if (f.name.endsWith('.jsonl')) track(path.join(sdir, f.name));
          // Workflow: agenti e giornale di ogni esecuzione, poi i riepiloghi di quelle finite
          if (subs.some(f => f.name === 'workflows')) {
            const runs = (this.listDir(path.join(sdir, 'workflows'), seen, fresh) || []).filter(x => x.isDirectory());
            for (const r of runs) {
              const fl = this.listDir(path.join(sdir, 'workflows', r.name), seen, fresh) || [];
              for (const f of fl) if (f.name.endsWith('.jsonl')) track(path.join(sdir, 'workflows', r.name, f.name));
            }
          }
          if (this.trackedSessions.has(e.name)) {
            const sums = (this.listDir(path.join(full, 'workflows'), seen, fresh) || []).filter(f => f.name.endsWith('.json'));
            for (const f of sums) this.readRunSummary(path.join(full, 'workflows', f.name), e.name);
          }
        }
      }
    }
    // al giro completo si dimenticano gli elenchi delle cartelle sparite
    if (seen) for (const k of this.dirs.keys()) if (!seen.has(k)) this.dirs.delete(k);
  }

  // fs.watch ci fa leggere ogni crescita subito: se a trovarla è un giro di controllo (pollLive o scan) e dopo la
  // scrittura non è arrivato nessun evento, fs.watch forse non funziona (eventi persi in silenzio)
  noteMissed(mtime) {
    if (!this.watcher || this.lastWatchAt >= mtime) return;
    if (this.missedSince === undefined || mtime < this.missedSince) this.missedSince = mtime;
  }

  // passati WATCH_GRACE_MS senza eventi dopo quella scrittura (una scrittura che corre col giro non conta):
  // per WATCH_DOUBT_MS ogni giro è completo. Torna true se il dubbio è appena cominciato.
  checkWatch(t) {
    if (this.missedSince === undefined) return false;
    if (this.lastWatchAt >= this.missedSince) { this.missedSince = undefined; return false; }
    if (t - this.missedSince <= WATCH_GRACE_MS) return false;
    this.missedSince = undefined;
    const started = t >= this.watchDoubtUntil;
    this.watchDoubtUntil = t + WATCH_DOUBT_MS;
    return started;
  }

  maybeTrack(p, initial, t = Date.now()) {
    if (this.files.has(p)) return;
    const info = this.classify(p);
    if (!info) return;
    let st;
    try { st = fs.statSync(p); } catch { return; }
    const recent = t - st.mtimeMs < RECENT_MS;
    // vecchio e (per ora) non seguito: la scansione lo ricontrolla solo al giro completo o se la sessione si sveglia
    this.oldFiles.set(p, info.sessionId);
    if (info.journal) {
      // il giornale di un Workflow è piccolo: si legge tutto, se è recente o la sessione è già seguita
      // (altrimenti ci si riprova al prossimo giro, quando il transcript principale è stato trovato)
      if (!recent && !this.trackedSessions.has(info.sessionId) && !this.wantSessions.has(info.sessionId)) return;
      this.oldFiles.delete(p);
      this.files.set(p, { ...info, offset: 0, partial: '', ignored: false, mtime: st.mtimeMs });
      this.readNew(p, { replay: initial || !recent });
      return;
    }
    if (!recent && !this.wantSessions.has(info.sessionId)) {
      // sottoagente vecchio di una sessione che seguiamo: contiamo solo i suoi token
      if (info.agentId && this.trackedSessions.has(info.sessionId)) {
        const rec = { ...info, ignored: true, offset: st.size, mtime: st.mtimeMs, meta: info.metaPath ? normMeta(readJson(info.metaPath) || {}, info.runId) : null };
        this.oldFiles.delete(p);
        this.files.set(p, rec);
        this.accountPrefix(p, rec, st.size, true);
      }
      return;
    }
    this.oldFiles.delete(p);
    if (!info.agentId) this.trackedSessions.add(info.sessionId);

    let meta = null;
    if (info.metaPath) {
      meta = readJson(info.metaPath);
      // sottoagente già concluso prima che aprissimo l'ufficio: ignoralo
      if (initial && meta && meta.finished) {
        const rec = { ...info, ignored: true, offset: st.size, mtime: st.mtimeMs, meta: normMeta(meta, info.runId) };
        this.files.set(p, rec);
        this.accountPrefix(p, rec, st.size, true); // i suoi token contano comunque nel costo
        return;
      }
    }
    const rec = { ...info, offset: 0, partial: '', meta: meta || info.runId ? normMeta(meta || {}, info.runId) : null, ignored: false, mtime: st.mtimeMs };
    if (!info.agentId && !info.journal && !info.runId) rec.own = hasOwnLines(p, st.size, info.sessionId); // ripreso? (K2)
    this.files.set(p, rec);
    // primo caricamento: ricostruisce lo stato senza animazioni né log rumorosi
    const start = Math.max(0, st.size - TAIL_BYTES);
    // della parte iniziale (non riletta) contiamo solo token e costi, così i totali sono giusti
    if (start > 0) this.accountPrefix(p, rec, start);
    rec.offset = start;
    this.readNew(p, { replay: initial || !recent, skipFirstLine: start > 0 });
    // la sessione è iniziata prima della coda letta: data di nascita vera (serve alle statistiche per giorno)
    const sess = !info.agentId && rec.firstTs && this.state.sessions.get(info.sessionId);
    if (sess && rec.firstTs < sess.createdAt) sess.createdAt = rec.firstTs;
    if (this.forceCowork && !info.agentId) {
      const cs = this.state.sessions.get(info.sessionId);
      if (cs && !cs.entrypoint) this.state.setEntrypoint(cs, 'local-agent');
    }
  }

  accountPrefix(p, rec, end, detached) {
    const LIMIT = 200 * 1024 * 1024;
    if (end > LIMIT) return;
    let fd;
    try {
      fd = fs.openSync(p, 'r');
      const CH = 4 * 1024 * 1024;
      let pos = 0, rest = '';
      const dec = new StringDecoder('utf8'); // un carattere spezzato tra due blocchi non diventa "�"
      while (pos < end) {
        const len = Math.min(CH, end - pos);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, pos);
        pos += len;
        const lines = (rest + dec.write(buf)).split('\n');
        rest = lines.pop();
        for (const l of lines) {
          // token e costi, ma anche quello che serve alla mappa e alla "mente" (esiti, richieste, compattazioni)
          if (l.indexOf('"usage"') < 0 && l.indexOf('"cost-state"') < 0 && (detached || (l.indexOf('"tool_result"') < 0 && l.indexOf('"type":"user"') < 0 && l.indexOf('"compact_boundary"') < 0 && l.indexOf('"queued_command"') < 0))) continue;
          let obj; try { obj = JSON.parse(l); } catch { continue; }
          if (!isRecord(obj)) continue;
          // una riga con i campi del tipo sbagliato si salta da sola: le altre si contano lo stesso (SEC-FUZZ-2)
          try {
            if (copiedLine(rec, obj)) continue; // copiata da una sessione più vecchia (ripresa): né sua né di quella
            // la nascita della sessione: la prima riga sua, non una copiata
            if (!rec.agentId && obj.timestamp && !rec.firstTs) rec.firstTs = Date.parse(obj.timestamp) || 0;
            this.state.accountLine(obj.sessionId || rec.sessionId, rec.agentId, obj, rec.meta, detached);
          } catch { /* riga rotta */ }
        }
      }
    } catch { /* ignora */ } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  }

  readNew(p, opts = {}) {
    const rec = this.files.get(p);
    if (!rec) return;
    let fd;
    try {
      const st = fs.statSync(p);
      if (rec.ignored) {
        // un sottoagente vecchio o già concluso che riprende (es. SendMessage): da qui lo seguiamo dal vivo.
        // Il suo passato è già nei token (accountPrefix fino a rec.offset); se il meta dice ancora "finito" è vecchio.
        if (st.size <= rec.offset) return;
        rec.ignored = false;
        rec.partial = ''; rec.dec = null;
        // il meta.json di quel momento: finché non cambia, il suo "finished" è di prima della ripresa
        rec.wokeMeta = -1;
        if (rec.metaPath) try { rec.wokeMeta = fs.statSync(rec.metaPath).mtimeMs; } catch {}
        if (rec.meta) rec.meta = { ...rec.meta, finished: false };
      }
      if (st.size < rec.offset) { rec.offset = 0; rec.partial = ''; rec.dec = null; } // file riscritto
      if (st.size === rec.offset) return;
      rec.mtime = st.mtimeMs; // è cresciuto: torna fra i file guardati ogni 700 ms (pollLive)
      if (opts.poll) this.noteMissed(st.mtimeMs);
      fd = fs.openSync(p, 'r');
      if (!rec.dec) rec.dec = new StringDecoder('utf8'); // tiene i byte di un carattere UTF-8 spezzato fino alla lettura dopo
      // la crescita si legge a pezzi di READ_BYTES: mai un solo blocco di memoria grande quanto la crescita (SEC-FUZZ-2)
      let skipFirst = !!opts.skipFirstLine;
      while (rec.offset < st.size) {
        const len = Math.min(READ_BYTES, st.size - rec.offset);
        const buf = Buffer.alloc(len);
        const n = fs.readSync(fd, buf, 0, len, rec.offset);
        if (n <= 0) break; // file accorciato nel frattempo: ci pensa la lettura dopo
        rec.offset += n;
        const lines = (rec.partial + rec.dec.write(n < len ? buf.subarray(0, n) : buf)).split('\n');
        rec.partial = lines.pop();
        if (skipFirst) { lines.shift(); skipFirst = false; }
        for (const l of lines) {
          if (!l.trim()) continue;
          let obj;
          try { obj = JSON.parse(l); } catch { continue; }
          // JSON valido ma non un oggetto (null, 5, "x", []): non è una riga di transcript
          if (!isRecord(obj)) continue;
          // una riga con i campi del tipo sbagliato si salta da sola: l'offset è già avanti, le altre non devono perdersi
          try {
            if (copiedLine(rec, obj)) continue; // copiata da una sessione più vecchia (ripresa): né sua né di quella
            const sid = obj.sessionId || rec.sessionId;
            if (rec.journal) this.state.applyWorkflowEvent(rec.sessionId, rec.runId, obj, { replay: !!opts.replay });
            else this.state.applyTranscriptLine(sid, rec.agentId, obj, { replay: !!opts.replay, meta: rec.meta });
          } catch { /* riga rotta */ }
        }
      }
    } catch { /* file in scrittura o rimosso */ } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
    }
  }

  // tutti i file seguiti, subito
  pollTracked() {
    for (const p of this.files.keys()) this.readNew(p);
  }

  // subito, solo i file di una sessione: transcript principale, sottoagenti e giornali dei Workflow. Lo usa l'hook
  // Stop prima di giudicare il turno, che deve rispondere entro FEEDBACK_MS: leggere tutti i file seguiti costava uno
  // statSync per file (e la lettura di quelli cresciuti), decine di ms con centinaia di file
  // (P4 riga 10 di docs/plans/2.16-performance.md). Gli altri file restano ai timer e a fs.watch.
  pollSession(sessionId) {
    if (!sessionId) return;
    for (const [p, rec] of this.files) if (rec.sessionId === sessionId) this.readNew(p);
  }

  // un file è "vivo" se lo seguiamo dal vivo ed è cresciuto negli ultimi RECENT_MS; gli altri li guarda la scansione ogni 4 s
  isLive(rec, t) {
    return !rec.ignored && t - (rec.mtime || 0) < RECENT_MS;
  }

  // ogni 700 ms: solo i file vivi (uno statSync per file seguito, per sempre, costava troppo con centinaia di sottoagenti)
  pollLive() {
    const t = Date.now();
    for (const [p, rec] of this.files) if (this.isLive(rec, t)) this.readNew(p, { poll: true });
    // fs.watch ha appena perso un evento: subito un giro completo, senza aspettare la scansione dei 4 s
    if (this.checkWatch(Date.now())) this.scan(false);
  }

  refreshMeta() {
    const t = Date.now();
    for (const [, rec] of this.files) {
      if (!rec.metaPath || rec.ignored) continue;
      // il meta.json si rilegge solo se data o dimensione sono cambiate dall'ultima lettura (aprire un file costa)
      let st;
      try { st = fs.statSync(rec.metaPath); } catch { continue; }
      const sig = st.mtimeMs + ':' + st.size;
      if (sig !== rec.metaSig) {
        const m = readJson(rec.metaPath);
        if (!m) continue;
        rec.meta = normMeta(m, rec.runId);
        // appena scritto: la data potrebbe non cambiare a una nuova scrittura nello stesso istante, lo rileggiamo al giro dopo
        rec.metaSig = t - st.mtimeMs > RACY_MS ? sig : undefined;
        // ripreso dopo la fine: un "finished" scritto prima della ripresa non vale più
        if (rec.wokeMeta !== undefined && rec.meta.finished && st.mtimeMs === rec.wokeMeta) rec.meta.finished = false;
      }
      const s = this.state.sessions.get(rec.sessionId);
      if (s && s.subs.has(rec.agentId)) this.state.applySubMeta(s, s.subs.get(rec.agentId), { ...rec.meta });
    }
  }
}

function normMeta(m, runId) {
  return {
    agentType: m.agentType,
    description: m.description,
    toolUseId: m.toolUseId,
    finished: !!m.finished,
    parentAgentId: m.parentAgentId,
    teamName: m.teamName,
    workflowPhase: m.workflowPhase,
    workflowRunId: runId || undefined,
    name: m.name,
    background: m.requestShape ? m.requestShape !== 'foreground' : undefined,
  };
}

// Registro delle sessioni vive (Claude Code recente scrive <config>/sessions/<pid>.json)
class SessionRegistry {
  constructor(state, watcher, opts = {}) {
    this.state = state;
    this.watcher = watcher;
    this.dir = path.join(opts.base || claudeDir(), 'sessions');
    this.timer = null;
  }
  start() {
    this.poll();
    this.timer = setInterval(() => this.poll(), 1500);
  }
  stop() { clearInterval(this.timer); }
  poll() {
    let files;
    try { files = fs.readdirSync(this.dir); } catch { return; }
    const entries = [];
    for (const f of files) {
      if (!/^\d+\.json$/.test(f)) continue;
      const j = readJson(path.join(this.dir, f));
      if (!j || !j.sessionId) continue;
      // ignora le sessioni "di riserva" non ancora assegnate
      if (j.spare) continue;
      entries.push({
        sessionId: j.sessionId,
        pid: j.pid,
        cwd: j.cwd,
        name: j.name,
        status: j.status,
        waitingFor: j.waitingFor,
        entrypoint: j.entrypoint,
        alive: pidAlive(j.pid),
      });
    }
    for (const e of entries) if (e.alive) this.watcher.wantSessions.add(e.sessionId);
    this.state.applyRegistry(entries);
  }
}

// ------------------------------------------------------------------ sessioni Cowork dell'app desktop
// Cowork esegue Claude Code in una macchina virtuale; i dati di ogni sessione finiscono nella cartella
// dell'app Claude (es. %APPDATA%\Claude\local-agent-mode-sessions\...\.claude\projects).
// Non conoscendo in anticipo la struttura esatta, cerchiamo le cartelle "projects" con transcript.
const SKIP_DIRS = /^(cache|code cache|gpucache|dawncache|dawngraphitecache|dawnwebgpucache|shadercache|grshadercache|indexeddb|local storage|session storage|service worker|blob_storage|crashpad|crashpad_handler|logs?|node_modules|shared dictionary|webstorage|extensions|partitions|vm_bundles|claude-code-vm|sentry|component_crx_cache|.git|debug|shell-snapshots|plugins|skills|statsig|todos|file-history|backups|paste-cache|ide)$/i;

function coworkRoots(extra = '') {
  const home = os.homedir();
  const roots = [];
  if (process.platform === 'win32') {
    const ad = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const la = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    roots.push(path.join(ad, 'Claude'), path.join(la, 'Claude'), path.join(la, 'AnthropicClaude'), path.join(ad, 'Claude-3p'));
    try { // installazione da Microsoft Store / MSIX
      for (const d of fs.readdirSync(path.join(la, 'Packages'))) {
        if (/claude|anthropic/i.test(d)) roots.push(path.join(la, 'Packages', d, 'LocalCache', 'Roaming', 'Claude'), path.join(la, 'Packages', d, 'LocalCache', 'Local', 'Claude'));
      }
    } catch {}
  } else if (process.platform === 'darwin') {
    roots.push(path.join(home, 'Library', 'Application Support', 'Claude'));
  } else {
    roots.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude'));
  }
  // SEC-DATA-3: le cartelle in più stanno su questo computer (o dentro WSL), mai in rete
  for (const x of String(extra || '').split(/[;\n]/)) { const t = x.trim().replace(/^"|"$/g, ''); if (t && watchableDir(t)) roots.push(t.replace(/^~(?=$|[\\/])/, home)); }
  return [...new Set(roots)];
}

function hasTranscripts(projectsDir) {
  let ds;
  try { ds = fs.readdirSync(projectsDir, { withFileTypes: true }); } catch { return 0; }
  let n = 0, newest = 0;
  for (const d of ds.slice(0, 60)) {
    if (!d.isDirectory()) continue;
    try {
      for (const f of fs.readdirSync(path.join(projectsDir, d.name))) {
        if (!f.endsWith('.jsonl')) continue;
        n++;
        try { newest = Math.max(newest, fs.statSync(path.join(projectsDir, d.name, f)).mtimeMs); } catch {}
      }
    } catch {}
  }
  return n ? { n, newest } : 0;
}

// Percorso noto (docs/plans/cowork-structure.md, app 6.6395 su Windows):
//   <radice>/local-agent-mode-sessions/<account>/<organizzazione>/local_<uuid>/.claude   (cartella config, con projects/)
//   <radice>/local-agent-mode-sessions/<account>/<organizzazione>/local_<uuid>.json      (metadati della sessione)
// Dai metadati teniamo solo i campi di questa lista, ognuno con il suo tipo (e i testi accorciati): tutto il resto
// non viene nemmeno copiato. Mai initialMessage, systemPrompt, accountName, emailAddress, né qualunque campo nuovo
// che l'app aggiunga in futuro.
const COWORK_META_FIELDS = Object.freeze({
  title: ['string', 200], sessionId: ['string', 80], cliSessionId: ['string', 80], processName: ['string', 80],
  model: ['string', 80], effortOverride: ['string', 20],
  createdAt: ['number'], lastActivityAt: ['number'], isArchived: ['boolean'], isAgentCompleted: ['boolean'],
});
function readCoworkMeta(file) {
  const j = readJson(file);
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const out = {};
  for (const [k, [type, max]] of Object.entries(COWORK_META_FIELDS)) {
    const v = Object.prototype.hasOwnProperty.call(j, k) ? j[k] : undefined;
    if (type === 'string' && typeof v === 'string') out[k] = v.slice(0, max);
    else if (type === 'number' && Number.isFinite(v)) out[k] = v;
    else if (type === 'boolean' && typeof v === 'boolean') out[k] = v;
  }
  return out;
}
function subdirs(d) {
  try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; }
}
function findKnownCoworkBases(root) {
  const out = [];
  const top = path.join(root, 'local-agent-mode-sessions');
  for (const a of subdirs(top)) {
    for (const b of subdirs(path.join(top, a))) {
      const dir = path.join(top, a, b);
      for (const s of subdirs(dir)) {
        if (!/^local_/.test(s)) continue;
        const cfg = path.join(dir, s, '.claude');
        const h = hasTranscripts(path.join(cfg, 'projects'));
        if (h) out.push({ path: cfg, files: h.n, newest: h.newest, meta: readCoworkMeta(path.join(dir, s + '.json')) });
      }
    }
  }
  return out;
}

// ritorna le cartelle "config" (quelle che contengono projects/) trovate sotto le radici:
// prima il percorso noto di Cowork; la ricerca larga resta per le radici dove quel percorso non trova niente
// (la struttura può cambiare con la versione dell'app, o la radice può essere una cartella indicata a mano)
function findCoworkBases(extra = '', exclude = []) {
  const ex = new Set(exclude.map(p => path.resolve(p).toLowerCase()));
  const roots = coworkRoots(extra).map(p => ({ path: p, exists: fs.existsSync(p) }));
  const bases = [];
  let visited = 0;
  for (const r of roots) {
    if (!r.exists) continue;
    const known = findKnownCoworkBases(r.path).filter(b => !ex.has(path.resolve(b.path).toLowerCase()) && !bases.some(x => x.path === b.path));
    if (known.length) { bases.push(...known); r.known = known.length; continue; }
    // la radice stessa può essere già una cartella config
    const queue = [[r.path, 0]];
    while (queue.length && visited < 8000) {
      const [dir, depth] = queue.shift();
      visited++;
      let ents;
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of ents) {
        if (!e.isDirectory()) continue;
        const full = path.join(dir, e.name);
        if (e.name === 'projects') {
          const h = hasTranscripts(full);
          if (h && !ex.has(path.resolve(dir).toLowerCase()) && !bases.some(b => b.path === dir)) bases.push({ path: dir, files: h.n, newest: h.newest });
          continue;
        }
        if (depth < 9 && !SKIP_DIRS.test(e.name)) queue.push([full, depth + 1]);
      }
    }
  }
  return { roots, bases, visited };
}

module.exports = { TranscriptWatcher, SessionRegistry, claudeDir, findCoworkBases, coworkRoots, readCoworkMeta, COWORK_META_FIELDS };
