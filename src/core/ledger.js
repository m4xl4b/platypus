'use strict';
// Il registro delle sessioni (2.20, P1 di docs/plans/2.20-session-report.md): per ogni sessione vera, gli eventi che
// servono a ricostruire che cosa è successo, in ordine, con chi ha approvato che cosa. Va nella collezione `ledger`.
//
// Da dove vengono:
//   - i transcript di Claude Code. Dalla 2.1.3xx ogni risultato di uno strumento porta `permissionDecision` (chi ha
//     deciso: le impostazioni, una persona una volta o per sempre, un hook; perché: una regola, la modalità, il
//     classificatore dell'auto mode…) e, se rifiutato, `toolDenialKind`. Più `permissionMode`, `turnOrigin`,
//     `mcpCallNotReadOnly`, i checkpoint dei file (`file-history-snapshot`, `file-history-delta`), `denial-counts`,
//     le compattazioni e le interruzioni. Si leggono a pezzi, da dove ci si era fermati (il segno è nei meta dello store);
//   - le risposte date dall'ufficio ai permessi (index.js, finishApproval), con il tempo di risposta;
//   - le regole dei permessi in vigore, dalle impostazioni di Claude Code, all'inizio e quando cambiano.
// Alla prima partenza si leggono anche i transcript che Claude Code tiene ancora (di solito 30 giorni), dal più recente,
// un po' a ogni giro.
//
// Mai il testo: di un'azione restano lo strumento, il percorso relativo, la forma del comando (search.js, cmdShape) e lo
// sha256 dell'input; di una richiesta lo sha256. Tutto passa dalla guardia dello store (store/collections.js, `ledger`).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { forEachLine, isRecord } = require('./parcel/reader');
const { relKey, mainCommand } = require('./worldmap');
const { cmdCore } = require('./bottega');
const { cmdShape } = require('./search');
const { classify: riskOf, effectOf } = require('./risk');
const { humanPrompt, INTERACTIVE_ENTRIES } = require('./compare/common');

const LIVE_BYTES = 16 * 1024 * 1024;     // in un giro, al massimo così dai transcript delle sessioni in ufficio
const PAST_BYTES = 16 * 1024 * 1024;     // e così dal passato (≈ 1 s di motore al minuto, finché non è finito)
const LIST_MS = 60 * 60000;              // l'elenco dei transcript del passato si rifà al massimo ogni ora
const SAVE_MS = 60000;                   // i segni si salvano al massimo ogni minuto (e alla chiusura)
const RULES_MS = 30000;                  // le impostazioni si ricontrollano al massimo ogni 30 secondi
const KEEP_MARKS_MS = 400 * 86400000;    // i segni dei file non visti da più di così si dimenticano
const MAX_FILES = 20000;                 // i transcript del passato considerati, al massimo
const MAX_RULES = 200;                   // le regole per elenco (come la guardia: MAX_LIST)
const META = 'ledger.marks', META_PAST = 'ledger.past', META_UNSEALED = 'ledger.unsealed';
// il sigillo (P4): una sessione finita si sigilla quando è quieta da così, una che l'ufficio non vede più da così
const SEAL_ENDED_MS = 60000;
const SEAL_GONE_MS = 10 * 60000;
const SEALS_PER_SWEEP = 20;              // sigilli al massimo in un giro (il passato ne porta tanti)
const SEAL_V = 'platypus-ledger-seal-v1';

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const sha1 = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
// JSON con le chiavi in ordine: lo stesso input dà la stessa impronta, da qualunque parte arrivi (transcript o hook)
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
const inputSha = input => sha256(canon(input === undefined ? null : input));

// ---------------------------------------------------------------- il sigillo (P4)
// La catena sui documenti del registro di una sessione: hash(i) = sha256(hash(i-1) + canon(documento i)), con
// hash(-1) = sha256("platypus-ledger-seal-v1\n" + sessione). I documenti in ordine di tempo, poi di _id; i sigilli fuori.
// Cambiare, togliere o aggiungere un documento cambia la testa. Protegge da errori e ritocchi, non da chi può riscrivere
// sia il registro sia il sigillo (lo stesso storico): vedi il piano, "What the chain does and does not prove".
const sealable = d => d && d.kind !== 'seal' && d.kind !== 'export'; // le esportazioni del report (P5) non sono eventi della sessione
const byTime = (a, b) => (a.t || 0) - (b.t || 0) || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0);
function chainOf(sid, docs) {
  const list = (docs || []).filter(sealable).sort(byTime);
  let head = sha256(SEAL_V + '\n' + sid);
  // passando da JSON, quello che lo storico non conserva (undefined) sparisce allo stesso modo in memoria e su disco
  for (const d of list) head = sha256(head + canon(JSON.parse(JSON.stringify(d))));
  return { head, count: list.length, first: list.length ? list[0].t || 0 : 0, last: list.length ? list[list.length - 1].t || 0 : 0 };
}
// come sta il registro di una sessione rispetto al suo ultimo sigillo:
//   unsealed  mai sigillata
//   intact    i documenti sono quelli del sigillo
//   grown     i documenti del sigillo ci sono tutti, e dopo ne sono arrivati altri (la sessione è stata ripresa)
//   changed   un documento del sigillo è cambiato, sparito o si è aggiunto in mezzo
function checkSeal(docs, sid) {
  const seals = (docs || []).filter(d => d && d.kind === 'seal' && d.head).sort((a, b) => (a.count || 0) - (b.count || 0) || (a.t || 0) - (b.t || 0));
  const now = chainOf(sid, docs);
  const seal = seals[seals.length - 1];
  if (!seal) return { state: 'unsealed', count: now.count, head: now.head };
  const out = { sealedAt: seal.t, sealed: seal.count, count: now.count, head: now.head, sealHead: seal.head, seals: seals.length };
  if (now.head === seal.head) return { state: 'intact', ...out };
  const before = chainOf(sid, docs.filter(d => sealable(d) && (d.t || 0) <= seal.last));
  if (before.head === seal.head && before.count === seal.count) return { state: 'grown', added: now.count - seal.count, ...out };
  return { state: 'changed', ...out };
}
const ID_OK = /^[A-Za-z0-9._:@#+-]{1,100}$/;
const idOf = v => (typeof v === 'string' && ID_OK.test(v) ? v : null);
const label = (v, max = 60) => (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,60}$/.test(v) ? v.slice(0, max) : null);
const timeOf = j => { const t = Date.parse(j && j.timestamp); return Number.isFinite(t) ? t : null; };

// che cosa tocca un'azione, come i passi (worldmap.js): il file relativo, la forma del comando, l'indirizzo, l'agente
function targetOf(name, input, cwd) {
  const inp = isRecord(input) ? input : {};
  const out = { act: 'other', target: null, cmd: null };
  const fp = inp.file_path || inp.notebook_path || inp.path;
  if (/^(Read|NotebookRead)$/.test(name)) { out.act = 'read'; out.target = fp ? relKey(String(fp), cwd) : null; }
  else if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name)) { out.act = 'edit'; out.target = fp ? relKey(String(fp), cwd) : null; }
  else if (/^(Grep|Glob|LS)$/.test(name)) { out.act = 'search'; out.target = fp ? relKey(String(fp), cwd) : '.'; }
  else if (/^(Bash|PowerShell)$/.test(name) && typeof inp.command === 'string') {
    out.act = 'run';
    const c = cmdShape(cmdCore(inp.command));
    if (c) out.cmd = c;
    try { const m = mainCommand(inp.command); if (m && m.label) out.target = 'cmd:' + cmdShape(m.label); } catch {}
  } else if (/^(WebFetch|WebSearch)$/.test(name)) {
    out.act = 'web';
    try { out.target = inp.url ? 'web:' + new URL(String(inp.url)).host : 'web:?'; } catch { out.target = 'web:?'; }
  } else if (/^(Agent|Task)$/.test(name)) { out.act = 'delegate'; out.target = 'agent:' + (label(inp.subagent_type) || 'general-purpose'); }
  else if (/^mcp__/.test(name)) { out.act = 'tool'; out.target = 'tool:' + name.slice(0, 120); }
  if (out.target === 'cmd:') out.target = null;
  return out;
}

// il testo di un messaggio dell'utente (stringa o blocchi di testo)
function userText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n');
  return '';
}
function resultText(b) {
  if (typeof b.content === 'string') return b.content;
  if (Array.isArray(b.content)) return b.content.filter(x => x && x.type === 'text' && typeof x.text === 'string').map(x => x.text).join('\n');
  return '';
}

// chi ha cominciato un turno nel transcript principale, con la regola del confronto (compare/common.js humanPrompt,
// CMP-REAL-1 e CMP-REAL-4): origin.kind 'human' vince sempre; l'app desktop e gli IDE mandano le parole della persona
// con turnOrigin 'sdk' (il canale, non chi scrive) e spesso senza origin, e una riga così è della persona, salvo
// promptSource 'system', un tag di un agente o dell'ambiente in apertura, o nessuna parola della persona rimasta: allora
// è del sistema; con un origin.kind che non è 'human' (un altro agente, una notifica) chi scrive lo dice origin.kind.
// Restituisce 'human', 'system', origin.kind o null (vale la lettura di prima: turnOrigin, origin.kind, il testo).
// Nei sottoagenti niente di questo: il compito viene dal capo. Le righe già nel registro non si rileggono (i sigilli
// restano quelli): vedi docs/plans/2.20-session-report.md, "Desktop turns"
function deskOrigin(line, ctx) {
  if (ctx.aid !== 'main' || !isRecord(line)) return null;
  const kind = isRecord(line.origin) && typeof line.origin.kind === 'string' ? line.origin.kind : null;
  if (kind === 'human') return 'human';
  if (line.turnOrigin !== 'sdk' || !INTERACTIVE_ENTRIES.has(line.entrypoint)) return null;
  if (kind) return label(kind, 40);
  return humanPrompt(line) ? 'human' : 'system';
}

function promptEv(base, uuid, text, origin, ctx) {
  const o = origin || (/^\s*</.test(text) ? 'system' : ctx.aid === 'main' ? 'human' : 'lead');
  const ev = base('p:' + uuid, 'prompt', { origin: o, sha: sha256(text) });
  if (ctx.mode) ev.doc.mode = ctx.mode;
  return ev;
}

// Gli eventi di una riga del transcript. ctx: { sid, aid, cwd, mode } (mode: l'ultima modalità vista, la si aggiorna qui).
// offset: la posizione della riga nel file (l'ordine dentro il file). Restituisce [{ doc, merge }]: un'azione nasce con
// la chiamata (assistant) e si completa con il risultato (user), con lo stesso _id
function extract(j, ctx, offset = 0) {
  const out = [];
  if (!isRecord(j)) return out;
  const { sid, aid } = ctx;
  if (!ctx.cwd && typeof j.cwd === 'string') ctx.cwd = j.cwd;
  const t = timeOf(j);
  const base = (id, kind, extra) => ({ doc: { _id: `${sid}:${aid}:${id}`, t: t || 0, session: sid, agent: aid, kind, seq: offset, ...extra }, merge: false });
  const uuid = idOf(j.uuid) || 'o' + offset;
  // la prima riga con la versione: da dove è partita la sessione
  if (!ctx.started && (typeof j.version === 'string' || typeof j.entrypoint === 'string') && t) {
    ctx.started = true;
    const ev = base('s', 'session', {});
    const cc = label(j.version, 40), entry = label(j.entrypoint, 40);
    if (cc) ev.doc.cc = cc;
    if (entry) ev.doc.entry = entry;
    out.push(ev);
  }
  switch (j.type) {
    case 'assistant': {
      const c = j.message && j.message.content;
      if (!Array.isArray(c) || j.isApiErrorMessage) break;
      for (const b of c) {
        if (!b || b.type !== 'tool_use' || !idOf(b.id) || typeof b.name !== 'string') continue;
        const name = b.name.slice(0, 120);
        const tg = targetOf(name, b.input, ctx.cwd);
        const ev = base(b.id, 'action', { tool: name, act: tg.act, sha: inputSha(b.input) });
        if (tg.target) ev.doc.target = tg.target;
        if (tg.cmd) ev.doc.cmd = tg.cmd;
        if (tg.act === 'delegate') { const at = label(b.input && b.input.subagent_type); if (at) ev.doc.agentType = at; }
        // il rischio, dalla chiamata intera (della forma del comando non resta il --force): il livello, le regole e, per un
        // comando, se legge soltanto o cambia poco in locale (P3)
        if (tg.act === 'run' || tg.act === 'edit' || tg.act === 'tool') {
          try {
            const rk = riskOf({ tool: name, input: b.input, cwd: ctx.cwd || '' });
            ev.doc.level = rk.level || 0;
            if (rk.ruleIds && rk.ruleIds.length) ev.doc.riskIds = rk.ruleIds.slice(0, 10);
          } catch { /* un input che non si legge resta senza rischio */ }
          if (tg.act === 'run') { const ef = effectOf(isRecord(b.input) ? b.input.command : null, name === 'PowerShell' ? 'ps' : 'bash'); if (ef) ev.doc.effect = ef; }
        }
        ev.merge = true;
        out.push(ev);
      }
      break;
    }
    case 'user': {
      const c = j.message && j.message.content;
      // la modalità dei permessi (solo nel transcript principale): un evento quando cambia
      const mode = label(j.permissionMode, 40);
      if (mode && mode !== ctx.mode) { ctx.mode = mode; out.push(base('m:' + uuid, 'mode', { mode })); }
      const results = Array.isArray(c) ? c.filter(b => b && b.type === 'tool_result' && idOf(b.tool_use_id)) : [];
      if (results.length) {
        const pd = isRecord(j.permissionDecision) ? j.permissionDecision : null;
        const denial = label(j.toolDenialKind, 40);
        const tur = isRecord(j.toolUseResult) ? j.toolUseResult : null;
        for (const b of results) {
          const text = resultText(b);
          // il testo fisso con cui Claude Code dice un rifiuto (non è testo della sessione): serve a un Claude Code senza
          // permissionDecision, e dice solo se l'ha rifiutata una persona o un permesso
          const head = text.trimStart().slice(0, 80);
          const refusal = /^(The user doesn't want to proceed|User rejected)/.test(head) ? 'user-text' : /^Permission for this (?:action|command) was denied/.test(head) ? 'permission-text' : null;
          const rejected = !!denial || (pd && pd.decision === 'reject') || !!refusal;
          const result = rejected ? 'denied' : /^\[Request interrupted/.test(text.trimStart()) ? 'interrupted' : b.is_error ? 'error' : 'ok';
          const ev = { doc: { _id: `${sid}:${aid}:${b.tool_use_id}`, session: sid, agent: aid, kind: 'action', at: t || 0, result }, merge: true };
          if (pd) {
            const map = { decision: 'decision', source: 'by', reasonType: 'reason', ruleSource: 'ruleSource', grantScope: 'scope', classifierCategory: 'category', circuitBreaker: 'breaker' };
            for (const [k, f] of Object.entries(map)) { const v = label(pd[k], 60); if (v) ev.doc[f] = v; }
          }
          if (denial) ev.doc.denial = denial;
          if (refusal && !pd && !denial) ev.doc.refusal = refusal;
          const mw = label(j.mcpCallNotReadOnly, 40);
          if (mw) ev.doc.mcpWrite = mw;
          if (typeof j.sandboxed === 'boolean') ev.doc.sandboxed = j.sandboxed;
          // un sottoagente: il suo id, per legarlo al suo transcript
          const child = tur && idOf(tur.agentId);
          if (child) ev.doc.child = child;
          out.push(ev);
        }
        break;
      }
      if (j.isMeta || j.isCompactSummary || j.isVisibleInTranscriptOnly) break;
      const text = userText(c);
      if (!text.trim()) break;
      if (/^\[Request interrupted/.test(text.trimStart())) {
        out.push(base('i:' + uuid, 'interruption', { shutdown: j.interruptedByShutdown === true }));
        break;
      }
      // chi ha cominciato il turno: l'app desktop e gli IDE (deskOrigin), poi turnOrigin (2.1.3xx), altrimenti origin.kind,
      // altrimenti un testo che comincia con un tag è del sistema (notifiche, comandi) e il resto è di una persona; in un
      // sottoagente, del capo che l'ha mandato
      out.push(promptEv(base, uuid, text, deskOrigin(j, ctx) || label(j.turnOrigin, 40) || (isRecord(j.origin) && label(j.origin.kind, 40)), ctx));
      break;
    }
    case 'attachment': {
      // una richiesta scritta mentre l'agente lavorava: arriva come comando in coda
      const a = isRecord(j.attachment) ? j.attachment : null;
      if (!a || a.type !== 'queued_command') break;
      const text = typeof a.prompt === 'string' ? a.prompt : userText(a.content);
      if (!text.trim()) break;
      // la stessa regola, sulla riga come se il comando fosse scritto lì (origin del comando, canale e ingresso della riga)
      const desk = deskOrigin({ type: 'user', message: { role: 'user', content: text }, origin: a.origin, turnOrigin: j.turnOrigin, promptSource: j.promptSource, entrypoint: j.entrypoint }, ctx);
      out.push(promptEv(base, uuid, text, desk || (isRecord(a.origin) && label(a.origin.kind, 40)) || label(j.turnOrigin, 40), ctx));
      break;
    }
    case 'system': {
      if (j.subtype !== 'compact_boundary') break;
      const m = isRecord(j.compactMetadata) ? j.compactMetadata : {};
      const ev = base('c:' + uuid, 'compaction', {});
      const tr = label(m.trigger, 20);
      if (tr) ev.doc.trigger = tr;
      if (Number.isFinite(m.preTokens)) ev.doc.pre = m.preTokens;
      if (Number.isFinite(m.postTokens)) ev.doc.post = m.postTokens;
      out.push(ev);
      break;
    }
    case 'file-history-snapshot':
    case 'file-history-delta': {
      // i checkpoint dei file di Claude Code: per ogni file e versione, se c'è una copia (si può tornare indietro)
      const items = [];
      if (j.type === 'file-history-delta' && typeof j.trackingPath === 'string' && isRecord(j.backup)) items.push([j.trackingPath, j.backup]);
      const tb = j.type === 'file-history-snapshot' && isRecord(j.snapshot) && isRecord(j.snapshot.trackedFileBackups) ? j.snapshot.trackedFileBackups : null;
      if (tb) for (const [k, v] of Object.entries(tb).slice(0, 500)) if (isRecord(v)) items.push([k, v]);
      const tt = t || timeOf(j.snapshot) || (isRecord(j.backup) ? Date.parse(j.backup.backupTime) : 0) || 0;
      for (const [file, bk] of items) {
        const version = Number.isFinite(bk.version) ? bk.version : 0;
        const rel = relKey(file, ctx.cwd);
        if (!rel) continue;
        const at = Date.parse(bk.backupTime);
        out.push({ doc: { _id: `${sid}:${aid}:f:${sha1(rel)}:${version}`, t: Number.isFinite(at) ? at : tt, session: sid, agent: aid, kind: 'checkpoint', seq: offset, file: rel, version, backup: typeof bk.backupFileName === 'string' && bk.backupFileName.length > 0 }, merge: false });
      }
      break;
    }
    case 'denial-counts': {
      if (!Number.isFinite(j.total)) break;
      out.push(base('d:' + j.total, 'denials', { total: j.total, consecutive: Number.isFinite(j.consecutive) ? j.consecutive : 0 }));
      // senza ora propria: quella dell'ultima riga vista
      if (!t) out[out.length - 1].doc.t = ctx.lastT || 0;
      break;
    }
    default: break;
  }
  if (t) ctx.lastT = t;
  return out;
}

// ---------------------------------------------------------------- le regole dei permessi
// I file delle impostazioni di Claude Code che possono avere regole, con l'etichetta di dove stanno
function settingsFiles(base, cwd, platform = process.platform) {
  const list = [['user', path.join(base, 'settings.json')]];
  if (cwd) { list.push(['project', path.join(cwd, '.claude', 'settings.json')]); list.push(['local', path.join(cwd, '.claude', 'settings.local.json')]); }
  const managed = platform === 'win32' ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'ClaudeCode', 'managed-settings.json')
    : platform === 'darwin' ? '/Library/Application Support/ClaudeCode/managed-settings.json' : '/etc/claude-code/managed-settings.json';
  list.push(['managed', managed]);
  return list;
}
// una regola come riga dello storico: "<dove>: <regola>", con la cartella del progetto e la home tolte
function ruleLine(where, rule, cwd) {
  let r = String(rule).replace(/[\r\n]+/g, ' ');
  const swap = (s, dir, to) => {
    if (!dir) return s;
    const forms = new Set([dir, dir.replace(/\\/g, '/'), dir.replace(/\//g, '\\')]);
    for (const f of forms) if (f.length > 2) s = s.split(f).join(to).split(f.toLowerCase()).join(to);
    return s;
  };
  r = swap(swap(r, cwd, '.'), os.homedir(), '~');
  return `${where}: ${r}`;
}
// le regole in vigore per una cartella: { rules: { allow, deny, ask }, mode, hash } o null se non ce n'è nessuna.
// read(file) → testo o null (per le prove)
function readRules(base, cwd, read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } }) {
  const rules = { allow: [], deny: [], ask: [] };
  let mode = null, any = false;
  for (const [where, file] of settingsFiles(base, cwd)) {
    const txt = read(file);
    if (!txt) continue;
    let j;
    try { j = JSON.parse(txt); } catch { continue; }
    const p = isRecord(j) && isRecord(j.permissions) ? j.permissions : null;
    if (!p) continue;
    for (const k of ['allow', 'deny', 'ask']) if (Array.isArray(p[k])) for (const r of p[k]) if (typeof r === 'string' && rules[k].length < MAX_RULES) { rules[k].push(ruleLine(where, r, cwd)); any = true; }
    const m = label(p.defaultMode, 40);
    if (m) { mode = `${where}: ${m}`; any = true; }
  }
  if (!any) return null;
  return { rules, mode, hash: sha1(canon({ rules, mode })) };
}

// ---------------------------------------------------------------- il registro nel motore
class Ledger {
  // history: lo storico (queue, store, keys); parcels: il servizio del pacco (files: i transcript di una sessione)
  // base: la cartella di Claude Code; read: per le prove (le regole)
  constructor({ history, parcels, base, clock = Date.now, log = () => {}, liveBytes = LIVE_BYTES, pastBytes = PAST_BYTES, readSettings } = {}) {
    this.history = history;
    this.parcels = parcels;
    this.base = base;
    this.clock = clock;
    this.log = log;
    this.liveBytes = liveBytes;
    this.pastBytes = pastBytes;
    this.readSettings = readSettings;
    this.marks = null;     // file → { off, seen, mode, cwd }: fin dove è stato letto
    this.dirty = false;
    this.savedAt = 0;
    this.ctxs = new Map(); // file → il contesto di lettura (in memoria)
    this.past = null;      // l'elenco dei transcript del passato ancora da finire, dal più recente
    this.pastAt = 0;
    this.rulesSeen = new Map(); // sessione → { at, hash }
    this.unsealed = new Map();  // sessione → quando ha scritto l'ultima volta (da sigillare, P4)
    this.behind = new Set();    // sessioni con un transcript non ancora letto fino in fondo: non si sigillano
  }

  load() {
    if (this.marks) return this.marks;
    this.marks = new Map();
    try {
      const raw = this.history.store.getMeta(META);
      const o = raw ? JSON.parse(raw) : null;
      if (isRecord(o)) for (const [k, v] of Object.entries(o)) if (isRecord(v) && Number.isFinite(v.off)) this.marks.set(k, v);
    } catch (e) { this.log('registro: segni non letti (' + (e && e.message || e) + ')'); }
    try {
      const raw = this.history.store.getMeta(META_UNSEALED);
      const o = raw ? JSON.parse(raw) : null;
      if (isRecord(o)) for (const [k, v] of Object.entries(o)) if (idOf(k) && Number.isFinite(v)) this.unsealed.set(k, v);
    } catch {}
    return this.marks;
  }
  save(force = false) {
    if (!this.marks || !this.dirty) return;
    const now = this.clock();
    if (!force && now - this.savedAt < SAVE_MS) return;
    // prima i documenti, poi i segni: un segno non va mai avanti rispetto a quello che è scritto
    try { this.history.flush(); } catch {}
    for (const [k, v] of this.marks) if (now - (v.seen || 0) > KEEP_MARKS_MS) this.marks.delete(k);
    try {
      this.history.store.setMeta(META, JSON.stringify(Object.fromEntries(this.marks)));
      this.history.store.setMeta(META_UNSEALED, JSON.stringify(Object.fromEntries(this.unsealed)));
      this.dirty = false; this.savedAt = now;
    } catch (e) { this.log('registro: segni non salvati (' + (e && e.message || e) + ')'); }
  }
  // la chiave di un file nei segni: relativa alla cartella di Claude Code
  key(file) { return path.relative(this.base || '', file).replace(/\\/g, '/'); }

  // legge un file da dove si era fermato, entro budget byte. Restituisce i byte letti
  readFile(file, { sid, aid, cwd = '', budget }) {
    const marks = this.load(), k = this.key(file);
    let size = 0;
    try { size = fs.statSync(file).size; } catch { return 0; }
    const mark = marks.get(k) || { off: 0, seen: 0 };
    if (size < mark.off) { mark.off = 0; this.ctxs.delete(file); } // riscritto da capo
    if (size === mark.off) { if (!marks.has(k)) { marks.set(k, { ...mark, seen: this.clock() }); this.dirty = true; } return 0; }
    let ctx = this.ctxs.get(file);
    if (!ctx) { ctx = { sid, aid, cwd: cwd || mark.cwd || '', mode: mark.mode || null, started: mark.off > 0 }; this.ctxs.set(file, ctx); if (this.ctxs.size > 2000) this.ctxs.delete(this.ctxs.keys().next().value); }
    let next = mark.off, read = 0;
    const res = forEachLine(file, (j, at, bytes) => {
      for (const ev of extract(j, ctx, at)) this.write(ev, ctx);
      next = at + bytes + 1;
      read += bytes + 1;
      return read < budget;
    }, { from: mark.off, maxFile: Infinity });
    if (!res) return 0;
    // letto fino in fondo: il segno è la fine (un'ultima riga senza a capo resta da rileggere se non era completa)
    if (read < budget) next = Math.max(next, Math.min(res.end, size));
    next = Math.min(next, size);
    marks.set(k, { off: next, seen: this.clock(), mode: ctx.mode || undefined, cwd: ctx.cwd || undefined });
    this.dirty = true;
    return Math.max(read, next - mark.off);
  }

  // una sessione ha scritto: andrà sigillata (di nuovo) quando sarà finita e quieta
  touched(sid) { if (idOf(sid)) { this.load(); this.unsealed.set(sid, this.clock()); this.dirty = true; if (this.unsealed.size > 5000) this.unsealed.delete(this.unsealed.keys().next().value); } }

  write(ev, ctx) {
    const doc = ev.doc;
    if (!ctx.cwd) ctx.pending = (ctx.pending || []).concat([ev]).slice(-200); // senza cartella, ancora senza progetto
    else {
      let project = null;
      try { project = this.history.keys.keyNow(ctx.cwd); } catch {}
      if (!project) return;
      for (const p of ctx.pending || []) this.history.queue('ledger', { ...p.doc, project }, { merge: p.merge });
      ctx.pending = null;
      this.history.queue('ledger', { ...doc, project }, { merge: ev.merge });
      this.touched(doc.session);
    }
  }

  // un giro: prima le sessioni in ufficio (i loro transcript, le regole), poi un pezzo di passato
  sweep(state, { now = this.clock() } = {}) {
    const out = { live: 0, past: 0, rules: 0 };
    if (!this.history || this.history.store.fallback) return out; // in memoria non resterebbe: si riprova al prossimo avvio
    let budget = this.liveBytes;
    const live = new Set();
    this.behind = new Set();
    for (const s of (state && state.sessions ? state.sessions.values() : [])) {
      if (!s || s.demo || !s.cwd || typeof s.id !== 'string') continue;
      let f = null;
      try { f = this.parcels && this.parcels.files(s.id); } catch {}
      if (!f || f.source === 'cowork') continue; // Cowork resta fuori dal registro (Max, 2026-12-07)
      const list = [{ aid: 'main', file: f.main }, ...f.subs.map(x => ({ aid: x.aid, file: x.path }))];
      for (const it of list) {
        live.add(it.file);
        if (budget > 0) { const n = this.readFile(it.file, { sid: s.id, aid: it.aid, cwd: f.cwd || s.cwd, budget }); budget -= n; out.live += n; }
        if (!this.readToEnd(it.file)) this.behind.add(s.id);
      }
      if (!s.ended && this.rules(s, now)) out.rules++;
    }
    out.past = this.sweepPast(live, now);
    for (const it of this.past || []) this.behind.add(it.sid);
    out.sealed = this.seal(state, now);
    this.save();
    return out;
  }

  // un file letto fino in fondo (un file che non c'è più non ha niente da leggere)
  readToEnd(file) {
    let size = 0;
    try { size = fs.statSync(file).size; } catch { return true; }
    const m = this.load().get(this.key(file));
    return !!m && m.off >= size;
  }

  // P4: sigilla le sessioni finite e quiete, lette fino in fondo. Un sigillo nuovo solo se è arrivato qualcosa dopo
  // l'ultimo; quelli di prima restano. Restituisce quante ne ha sigillate
  seal(state, now = this.clock()) {
    this.load();
    if (!this.unsealed.size) return 0;
    const open = new Map();
    for (const s of (state && state.sessions ? state.sessions.values() : [])) if (s && typeof s.id === 'string') open.set(s.id, s);
    const ready = [...this.unsealed].filter(([sid, at]) => {
      if (this.behind.has(sid)) return false;
      const s = open.get(sid);
      if (s && !s.ended) return false;
      return now - at >= (s ? SEAL_ENDED_MS : SEAL_GONE_MS);
    }).slice(0, SEALS_PER_SWEEP);
    if (!ready.length) return 0;
    try { this.history.flush(); } catch { return 0; } // prima i documenti in coda
    let n = 0;
    for (const [sid] of ready) {
      let docs = [];
      try { docs = this.history.store.collection('ledger').find({ session: sid }); } catch { continue; }
      const c = chainOf(sid, docs);
      this.unsealed.delete(sid); this.dirty = true;
      if (!c.count) continue;
      const last = docs.filter(d => d.kind === 'seal').sort((a, b) => (a.count || 0) - (b.count || 0)).pop();
      if (last && last.head === c.head) continue;
      const project = docs.find(sealable).project;
      this.history.queue('ledger', { _id: `${sid}:main:seal:${c.count}`, project, t: now, session: sid, agent: 'main', kind: 'seal', head: c.head, count: c.count, first: c.first, last: c.last });
      n++;
    }
    if (n) { try { this.history.flush(); } catch {} this.log(`registro: ${n} sessioni sigillate`); }
    return n;
  }

  // le regole in vigore per una sessione aperta: un documento quando cambiano (lo stesso _id per le stesse regole)
  rules(s, now = this.clock()) {
    let seen = this.rulesSeen.get(s.id);
    if (seen && now - seen.at < RULES_MS) return false;
    if (!seen) {
      // dopo un riavvio: le ultime regole scritte per questa sessione, per non riscriverle uguali
      try { const d = this.history.store.collection('ledger').find({ session: s.id, kind: 'rules' }, { sort: { t: -1 }, limit: 1 })[0]; if (d && d.hash) seen = { at: 0, hash: d.hash }; } catch {}
    }
    let r = null;
    try { r = readRules(this.base, s.cwd, this.readSettings); } catch {}
    const hash = r ? r.hash : 'none';
    this.rulesSeen.set(s.id, { at: now, hash });
    if (this.rulesSeen.size > 1000) this.rulesSeen.delete(this.rulesSeen.keys().next().value);
    if (!r || (seen && seen.hash === hash)) return false;
    let project = null;
    try { project = this.history.keys.keyNow(s.cwd); } catch {}
    if (!project) return false;
    // l'istante nell'_id: un elenco che torna come prima è un documento nuovo, e uno già sigillato non si riscrive
    const doc = { _id: `${s.id}:main:r:${hash}:${now}`, project, t: now, session: s.id, agent: 'main', kind: 'rules', rules: r.rules, hash };
    if (r.mode) doc.mode = r.mode;
    this.history.queue('ledger', doc);
    this.touched(s.id);
    return true;
  }

  // il passato: i transcript che Claude Code tiene ancora, dal più recente, finché non sono finiti
  sweepPast(live, now) {
    let done = '';
    try { done = this.history.store.getMeta(META_PAST) || ''; } catch {}
    if (done === 'done') return 0;
    if (!this.past || now - this.pastAt > LIST_MS) { this.past = this.listPast(); this.pastAt = now; }
    let budget = this.pastBytes, read = 0;
    while (this.past.length && budget > 0) {
      const it = this.past[0];
      if (live.has(it.file)) { this.past.shift(); continue; }
      const n = this.readFile(it.file, { sid: it.sid, aid: it.aid, budget });
      read += n; budget -= n;
      let size = 0;
      try { size = fs.statSync(it.file).size; } catch {}
      const m = this.marks.get(this.key(it.file));
      if (!m || m.off >= size) this.past.shift(); else break;
    }
    if (!this.past.length) {
      this.save(true);
      try { this.history.store.setMeta(META_PAST, 'done'); } catch {}
      this.log('registro: letti i transcript del passato');
    }
    return read;
  }
  listPast() {
    const out = [];
    const root = path.join(this.base || '', 'projects');
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
    const sub = (dir, sid) => {
      const scan = d => {
        let list = [];
        try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const e of list) if (e.isFile() && /^agent-[A-Za-z0-9._-]{1,100}\.jsonl$/.test(e.name)) {
          const p = path.join(d, e.name);
          try { out.push({ file: p, sid, aid: e.name.slice(6, -6), mtime: fs.statSync(p).mtimeMs }); } catch {}
        }
      };
      scan(path.join(dir, 'subagents'));
      let runs = [];
      try { runs = fs.readdirSync(path.join(dir, 'subagents', 'workflows'), { withFileTypes: true }); } catch {}
      for (const r of runs.slice(0, 200)) if (r.isDirectory()) scan(path.join(dir, 'subagents', 'workflows', r.name));
    };
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dir = path.join(root, d.name);
      let list = [];
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of list) {
        if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
        const sid = e.name.slice(0, -6);
        if (!idOf(sid)) continue;
        const p = path.join(dir, e.name);
        try { out.push({ file: p, sid, aid: 'main', mtime: fs.statSync(p).mtimeMs }); } catch { continue; }
        sub(path.join(dir, sid), sid);
        if (out.length > MAX_FILES) break;
      }
    }
    // il principale prima dei suoi sottoagenti (la cartella del progetto arriva dal principale), il più recente prima
    const order = new Map();
    for (const x of out) if (x.aid === 'main') order.set(x.sid, x.mtime);
    out.sort((a, b) => (order.get(b.sid) || b.mtime) - (order.get(a.sid) || a.mtime) || a.sid.localeCompare(b.sid) || (a.aid === 'main' ? -1 : b.aid === 'main' ? 1 : 0));
    const marks = this.load();
    return out.slice(0, MAX_FILES).filter(x => { const m = marks.get(this.key(x.file)); let size = 0; try { size = fs.statSync(x.file).size; } catch { return false; } return !m || m.off < size; });
  }

  // una risposta dall'ufficio a un permesso tenuto in attesa (index.js): allow, always, deny, timeout, elsewhere
  office(ap, answer, { cwd, now = this.clock() } = {}) {
    if (!ap || !idOf(ap.sid) || !cwd) return;
    let project = null;
    try { project = this.history.keys.keyNow(cwd); } catch {}
    if (!project) return;
    const aid = idOf(ap.agentId) || 'main';
    const doc = { _id: `${ap.sid}:${aid}:o:${idOf(ap.id) || sha1(String(ap.t))}`, project, t: ap.t || now, at: now, session: ap.sid, agent: aid, kind: 'office', tool: String(ap.tool || '').slice(0, 120), answer: label(answer, 20) || 'unknown', latency: Math.max(0, now - (ap.t || now)) };
    if (ap.sha) doc.sha = ap.sha;
    // SEMPRE: quanto vale lo dice la regola proposta da Claude Code; se è tutta per la sessione, non resta dopo (R22-PERM-6)
    if (answer === 'always' && Array.isArray(ap.suggestions) && ap.suggestions.length && ap.suggestions.every(x => x && x.destination === 'session')) doc.scope = 'session';
    this.history.queue('ledger', doc);
    this.touched(ap.sid);
  }

  stop(state) {
    try { this.sweep(state); } catch {}
    this.save(true);
  }
}

module.exports = { Ledger, extract, targetOf, userText, resultText, readRules, settingsFiles, ruleLine, inputSha, canon, sha256, chainOf, checkSeal, LIVE_BYTES, PAST_BYTES, META, META_PAST, META_UNSEALED, SEAL_ENDED_MS, SEAL_GONE_MS };
