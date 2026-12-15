'use strict';
// L'impronta di una sessione (2.21, K1): lo strato OUTCOMES (O1–O11 di docs/plans/comparison-features.md).
// Una sessione è "andata bene"? Lavoro chiuso, con prove, quanto è costata, quanto ha disturbato la persona, quanti
// errori e rifacimenti. Si legge a una passata (il principale, poi i sottoagenti), senza scrivere niente.
//
// PRIVACY: escono solo numeri, flag, valori di elenchi chiusi e nomi (strumenti, server MCP con ripiego su hash).
// I comandi, i percorsi dei file e i testi si leggono per contarli, mai per restituirli.
//
// Da dove viene ogni cosa:
//  - O1 todo/rilasci/caselle: le stesse letture di state.js trackBoards (TodoWrite, TaskUpdate), releases.js detect;
//    le caselle [ ] → [x] negli Edit sono la regola di L4, QUI DUPLICATA (poche righe) perché lo strato loop è di un altro.
//  - O2 prove di chiusura: isTestCommand di releases.js, e "un test passa" come in grounding.js judgeClaim (un
//    risultato senza is_error); in più gli script di package.json del progetto.
//  - O3 durata e costo: timestamp, SLOT_MS di parcel/history.js, riga cost-state, prezzi di parcel/prices.js.
//  - O4 interventi: permissionDecision.source e toolDenialKind; per le versioni vecchie i testi fissi di rifiuto,
//    DUPLICATI da ledger.js (non esportati) con la stessa regola (solo se non c'è né decisione né tipo di rifiuto).
//  - O6–O8: dal documento `sessions` se Platypus ha visto la sessione (O6, O7); O8 e il resto per RIGIOCO del
//    transcript nel motore (OfficeState con replay, poi surprise.js, bottega.js digest e grounding.js checkClaims).
//    Il rigioco è puro e senza rete; i conteggi sono quelli di sessionCounts() di index.js (non esportata: ripetuti qui).
//  - O10: dai documenti `risks` (o dal conteggio missed_fears della sessione); senza Platypus, not-watched.

const fs = require('fs');
const path = require('path');
const { feat, none, weakest, M, D, E, isName, nameOr, isRecord } = require('./common');
const { isTestCommand, detect } = require('../releases');
const { MIN_ACTIONS } = require('../experiments');
const { SLOT_MS } = require('../parcel/history');
const prices = require('../parcel/prices');

const LAYER = 'outcomes';
const IDS = ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8', 'O9', 'O10', 'O11'];

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const DENIAL_KINDS = { 'user-rejected': 'userRejected', 'permission-rule': 'permissionRule', 'automode-blocked': 'automodeBlocked', 'automode-unavailable': 'automodeUnavailable' };
const MAX_GROUPS = 100;
const REP_SUB = 3; // un file modificato almeno tre volte è "rifatto" (O9)

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const per100 = (n, of) => Math.round((100 * 1000 * n) / of) / 1000;
const stamp = o => { const t = Date.parse(o && o.timestamp); return Number.isFinite(t) ? t : null; };

// ---- piccoli riconoscitori sui comandi (mai restituiti) ----
const REVERT_RES = [
  /\bgit\s+(?:-C\s+\S+\s+)?checkout\s+(?:[^|;&\n]*\s)?--(?:\s|$)/,
  /\bgit\s+(?:-C\s+\S+\s+)?reset\s+(?:[^|;&\n]*\s)?--hard\b/,
];
function isRevert(cmd) {
  if (REVERT_RES.some(r => r.test(cmd))) return true;
  const m = /\bgit\s+(?:-C\s+\S+\s+)?restore\b([^|;&\n]*)/.exec(cmd);
  if (!m) return false;
  // "git restore --staged x" toglie solo dall'indice: non butta via lavoro, a meno che non ci sia anche --worktree
  return !/--staged\b|\s-S\b/.test(m[1]) || /--worktree\b|\s-W\b/.test(m[1]);
}
// le caselle di un piano spuntate da un Edit: [ ] → [x] (regola di L4)
function boxesTicked(oldS, newS) {
  const un = s => (String(s).match(/\[ \]/g) || []).length, ck = s => (String(s).match(/\[[xX]\]/g) || []).length;
  return Math.max(0, Math.min(un(oldS) - un(newS), ck(newS) - ck(oldS)));
}
function ticksOf(name, input) {
  if (!isRecord(input)) return 0;
  if (name === 'Edit') return boxesTicked(input.old_string, input.new_string);
  if (name === 'MultiEdit' && Array.isArray(input.edits)) return input.edits.reduce((n, e) => n + (isRecord(e) ? boxesTicked(e.old_string, e.new_string) : 0), 0);
  return 0;
}
function targetOf(input) {
  if (!isRecord(input)) return '';
  const p = input.file_path || input.notebook_path;
  return typeof p === 'string' ? p.replace(/\\/g, '/') : '';
}
// il tipo di un rifiuto dal testo fisso di Claude Code (versioni senza permissionDecision)
function refusalText(content) {
  let t = '';
  if (typeof content === 'string') t = content;
  else if (Array.isArray(content)) t = content.map(x => (x && typeof x.text === 'string' ? x.text : '')).join('\n');
  const head = t.trimStart().slice(0, 80);
  return /^(The user doesn't want to proceed|User rejected)/.test(head) || /^Permission for this (?:action|command) was denied/.test(head);
}
function groupOf(secret, name) {
  const m = /^mcp__(.+?)__.+$/.exec(String(name));
  if (m) return 'mcp:' + nameOr(secret, m[1], 'server');
  return nameOr(secret, name, 'tool');
}

// gli script di package.json del progetto che sono test (il nome o il corpo lo dicono): { has, names } — solo lettura
const TEST_SCRIPT_RE = /(^|[:_-])(test|tests|spec|e2e|unit|jest|vitest)([:_-]|$)/i;
function testScripts(cwd) {
  const out = { has: false, names: new Set() };
  if (!cwd) return out;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    for (const [k, v] of Object.entries(isRecord(pkg && pkg.scripts) ? pkg.scripts : {})) {
      if (TEST_SCRIPT_RE.test(k) || (typeof v === 'string' && isTestCommand(v))) out.names.add(k);
    }
  } catch { /* niente package.json (o illeggibile): nessuno script di test noto */ }
  out.has = out.names.size > 0;
  return out;
}
// un comando è un test se isTestCommand lo dice, o se è "npm run <script>" con uno script di test del progetto
function isTest(cmd, scripts) {
  if (typeof cmd !== 'string') return false;
  if (isTestCommand(cmd)) return true;
  const re = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/g;
  let m;
  while ((m = re.exec(cmd))) if (scripts.names.has(m[1])) return true;
  return false;
}

// ---- il rigioco nel motore (O6–O8) ----
function replayOf(ctx) {
  const { OfficeState, displayName } = (() => { const s = require('../state'); return { OfficeState: s.OfficeState, displayName: s.displayName }; })();
  let now = 0;
  const st = new OfficeState({ manual: true, noTimeout: true, clock: () => now || Date.now() });
  const SID = 'compare-replay';
  return {
    feed(o, at) {
      const t = stamp(o);
      if (t && t > now) now = t;
      st.applyTranscriptLine(SID, at.aid === 'main' ? null : at.aid, o, { replay: true, meta: at.aid === 'main' ? undefined : (at.meta || {}) });
    },
    counts() {
      const s = st.sessions.get(SID);
      if (!s) return null;
      const surprise = require('../surprise'), grounding = require('../grounding'), { digest } = require('../bottega');
      const agents = [s.main, ...s.subs.values()].filter(a => a && a.world).map(a => ({ id: a.id, name: displayName(a), world: a.world, mind: a.mind }));
      const at = now || Date.now();
      const sp = surprise.surprises(agents, { now: at }).surprises;
      const loops = new Set(sp.filter(x => x.reaction === 'insists').map(x => x.sig || x.target || x.t));
      let stuck = 0;
      for (const a of agents) { let prev = ''; for (const step of a.world.steps) { if (step.phase === 'stuck' && prev !== 'stuck') stuck++; prev = step.phase; } }
      const flaky = new Set(digest(s, agents, at).filter(c => c.kind === 'flaky-command').map(c => c.key)).size;
      const claims = grounding.checkClaims(s, agents, ctx.cwd || '').claims;
      const bad = claims.filter(c => c.status !== 'grounded').length;
      return { surprises: sp.length, loops: loops.size, stuck, flaky, claimsBad: bad, claimsTotal: claims.length };
    },
    stop() { try { st.stop(); } catch { /* niente timer da fermare */ } },
  };
}

function create(ctx) {
  const secret = ctx.secret;
  const pf = ctx.platypus || null;
  const scripts = testScripts(ctx.cwd);
  let seq = 0;

  // O1
  const todoLast = new Map();           // aid -> completati nell'ultimo TodoWrite
  const taskState = new Map();          // taskId -> ultimo stato di TaskUpdate
  let releases = 0, boxes = 0;
  // O2
  const timeline = [];                  // { t, seq, kind: 'edit'|'test', err }
  // O3
  let tFirst = null, tLast = null, costState = null;
  const slots = new Set();
  const usage = new Map();              // id chiamata -> { model, in, cw, cw1h, cr, out }
  // O4
  const dec = { answered: 0, userRejected: 0, permissionRule: 0, automodeBlocked: 0, automodeUnavailable: 0, otherDenial: 0, refusedText: 0 };
  let sawDecision = false, sawResult = false;
  // O5
  const groups = new Map();             // gruppo -> { n, err }
  let actions = 0, failed = 0;
  // O9
  const fileEdits = new Map();          // percorso (solo qui dentro) -> modifiche
  let reverts = 0, maxVersion = 0, sawVersion = false;
  // O11
  const calls = new Set(), apiErrors = new Set();
  let apiErrorsAnon = 0;

  const seenUse = new Set(), seenResult = new Set(); // un fork o una ripresa copiano righe: non si contano due volte
  const pending = new Map();            // tool_use id -> { name, t, seq, cmd?, ticks?, target?, group }
  let replay = null, replayErr = false;
  const mainMsgs = new Set(), mainUses = new Set();

  function openReplay() { if (!replay && !replayErr) { try { replay = replayOf(ctx); } catch { replayErr = true; } } }

  function line(o, at) {
    if (!isRecord(o)) return;
    const aid = at && at.aid ? at.aid : 'main';
    const t = stamp(o), msg = isRecord(o.message) ? o.message : null;
    const content = msg && Array.isArray(msg.content) ? msg.content : [];

    // il rigioco: un sottoagente "fork" ha copiato le righe del capo, che non si rigiocano due volte
    let skipReplay = false;
    if (aid !== 'main' && msg) {
      if (o.type === 'assistant' && msg.id && mainMsgs.has(msg.id)) skipReplay = true;
      if (o.type === 'user' && content.some(b => isRecord(b) && b.type === 'tool_result' && mainUses.has(b.tool_use_id))) skipReplay = true;
    }
    if (aid === 'main' && msg) {
      if (o.type === 'assistant' && msg.id) mainMsgs.add(msg.id);
      for (const b of content) if (isRecord(b) && b.type === 'tool_use' && b.id) mainUses.add(b.id);
    }
    if (!skipReplay && (o.type === 'user' || o.type === 'assistant' || o.type === 'system' || o.type === 'attachment')) {
      openReplay();
      if (replay) { try { replay.feed(o, at || { aid }); } catch { replayErr = true; replay = null; } }
    }

    // O3: la riga cost-state è del solo principale
    if (o.type === 'cost-state' && aid === 'main') {
      if (Number.isFinite(Number(o.totalCostUSD)) && o.totalCostUSD !== null && o.totalCostUSD !== '') costState = Number(o.totalCostUSD);
      return;
    }
    if (o.type === 'file-history-delta' || o.type === 'file-history-snapshot') {
      const v = o.type === 'file-history-delta' && isRecord(o.backup) ? o.backup.version : null;
      if (Number.isFinite(v)) { sawVersion = true; maxVersion = Math.max(maxVersion, v); }
      if (o.type === 'file-history-snapshot' && isRecord(o.snapshot) && isRecord(o.snapshot.trackedFileBackups)) {
        for (const b of Object.values(o.snapshot.trackedFileBackups).slice(0, 500)) if (isRecord(b) && Number.isFinite(b.version)) { sawVersion = true; maxVersion = Math.max(maxVersion, b.version); }
      }
      return;
    }
    if (o.type !== 'assistant' && o.type !== 'user') return;
    if (aid === 'main' && t !== null && (o.type === 'user' || o.type === 'assistant')) { if (tFirst === null || t < tFirst) tFirst = t; if (tLast === null || t > tLast) tLast = t; }

    if (o.type === 'assistant' && msg) {
      const synthetic = msg.model === '<synthetic>';
      if (o.isApiErrorMessage === true) { if (o.uuid) apiErrors.add(o.uuid); else apiErrorsAnon++; }
      if (!synthetic && msg.id) {
        calls.add(msg.id);
        if (t !== null) slots.add(Math.floor(t / SLOT_MS));
        const u = isRecord(msg.usage) ? msg.usage : null;
        if (u) {
          const p = usage.get(msg.id) || { model: '', in: 0, cw: 0, cw1h: 0, cr: 0, out: 0 };
          if (typeof msg.model === 'string') p.model = msg.model;
          p.in = Math.max(p.in, num(u.input_tokens)); p.cw = Math.max(p.cw, num(u.cache_creation_input_tokens));
          p.cr = Math.max(p.cr, num(u.cache_read_input_tokens)); p.out = Math.max(p.out, num(u.output_tokens));
          if (isRecord(u.cache_creation)) p.cw1h = Math.max(p.cw1h, num(u.cache_creation.ephemeral_1h_input_tokens));
          usage.set(msg.id, p);
        }
      }
      for (const b of content) {
        if (!isRecord(b) || b.type !== 'tool_use' || typeof b.id !== 'string' || seenUse.has(b.id)) continue;
        seenUse.add(b.id);
        const name = typeof b.name === 'string' ? b.name : '';
        const input = isRecord(b.input) ? b.input : {};
        actions++;
        const g = groupOf(secret, name);
        const gs = groups.get(g) || { n: 0, err: 0 };
        gs.n++; groups.set(g, gs);
        const p = { name, t: t !== null ? t : 0, seq: ++seq, group: g };
        if (SHELL_TOOLS.has(name) && typeof input.command === 'string') p.cmd = input.command;
        if (EDIT_TOOLS.has(name)) { p.target = targetOf(input); p.ticks = ticksOf(name, input); }
        if (name === 'TodoWrite' && Array.isArray(input.todos)) todoLast.set(aid, input.todos.slice(0, 12).filter(x => isRecord(x) && x.status === 'completed').length);
        if (name === 'TaskUpdate' && input.taskId != null && typeof input.status === 'string') {
          if (input.status === 'deleted') taskState.delete(String(input.taskId)); else taskState.set(String(input.taskId), input.status);
        }
        pending.set(b.id, p);
      }
      return;
    }

    // una riga utente: i risultati degli strumenti
    const results = content.filter(b => isRecord(b) && b.type === 'tool_result' && typeof b.tool_use_id === 'string');
    if (!results.length) return;
    sawResult = true;
    const pd = isRecord(o.permissionDecision) ? o.permissionDecision : null;
    const kind = typeof o.toolDenialKind === 'string' ? o.toolDenialKind : null;
    if (pd) sawDecision = true;
    for (const b of results) {
      // un fork copia le righe dei risultati del capo: ogni risultato conta una volta (CMP-OUTCOMES-2)
      if (seenResult.has(b.tool_use_id)) continue;
      seenResult.add(b.tool_use_id);
      // O4: le risposte della persona e i rifiuti, uno per risultato (come il registro)
      // la risposta a una domanda (AskUserQuestion) porta anch'essa user_temporary: la conta già P7, qui no (CMP-OUTCOMES-1)
      const asked = pending.get(b.tool_use_id);
      if (pd && (pd.source === 'user_temporary' || pd.source === 'user_permanent') && pd.decision !== 'reject' && !(asked && asked.name === 'AskUserQuestion')) dec.answered++; // un rifiuto è in userRejected
      if (kind) dec[DENIAL_KINDS[kind] || 'otherDenial']++;
      else if (pd && pd.decision === 'reject') dec.otherDenial++;
      else if (!pd && refusalText(b.content)) dec.refusedText++;

      const p = pending.get(b.tool_use_id);
      if (!p) continue;
      pending.delete(b.tool_use_id);
      const err = b.is_error === true;
      const gs = groups.get(p.group);
      if (err) { failed++; if (gs) gs.err++; }
      if (p.cmd !== undefined) {
        if (isTest(p.cmd, scripts)) timeline.push({ t: p.t, seq: p.seq, kind: 'test', err });
        if (!err) {
          const ev = detect(p.cmd, b, o);
          if (ev && (ev.kind === 'commit' || ev.kind === 'pr' || ev.kind === 'tag')) releases++;
          if (isRevert(p.cmd)) reverts++;
        }
      }
      if (p.target !== undefined && !err) {
        timeline.push({ t: p.t, seq: p.seq, kind: 'edit', err: false });
        boxes += p.ticks || 0;
        if (p.target) fileEdits.set(p.target, (fileEdits.get(p.target) || 0) + 1);
      } else if (p.target !== undefined) { /* una modifica fallita non cambia niente */ }
    }
  }

  function o2() {
    const tl = timeline.slice().sort((a, b) => a.t - b.t || a.seq - b.seq);
    let lastEdit = -1;
    tl.forEach((x, i) => { if (x.kind === 'edit') lastEdit = i; });
    if (lastEdit < 0) return feat('no-edits', D);
    const after = tl.slice(lastEdit + 1).filter(x => x.kind === 'test');
    if (after.length) return feat(after[after.length - 1].err ? 'no' : 'yes', E);
    // nessun test dopo l'ultima modifica: se il progetto non ne ha e nessuno è partito, "non ci sono test", altrimenti "no"
    const anyTest = tl.some(x => x.kind === 'test');
    return feat(!anyTest && !scripts.has ? 'no-tests' : 'no', E);
  }

  function o3() {
    if (tFirst === null) return none('no-source');
    const value = { wallMs: tLast - tFirst, activeMs: slots.size * SLOT_MS };
    const labels = { wallMs: D, activeMs: D };
    const missing = {};
    if (costState !== null) { value.costUSD = Math.round(costState * 10000) / 10000; value.source = 'cost-state'; labels.costUSD = M; }
    else {
      let total = 0, tok = 0;
      for (const u of usage.values()) { total += prices.costOf(u.model, u); tok += u.in + u.cw + u.cr + u.out; }
      if (tok > 0) { value.costUSD = Math.round(total * 10000) / 10000; value.source = 'prices'; labels.costUSD = E; }
      else missing.costUSD = 'no-source';
    }
    if (pf && typeof pf.subscription === 'boolean') value.subscription = pf.subscription; else missing.subscription = 'no-source';
    const extra = { labels };
    if (Object.keys(missing).length) extra.missing = missing;
    return feat(value, weakest(...Object.values(labels)), extra);
  }

  function o4() {
    const hasKinds = Object.entries(dec).some(([k, v]) => k !== 'answered' && v > 0);
    if (!sawDecision && !hasKinds) return sawResult ? none('no-source') : none('not-applicable');
    const value = { ...dec };
    const labels = { refusedText: D };
    if (!sawDecision) delete value.answered; // una versione vecchia non dice chi ha risposto
    for (const k of Object.keys(value)) if (k !== 'refusedText') labels[k] = M;
    return feat(value, !sawDecision || dec.refusedText > 0 ? D : M, { labels });
  }

  function o5() {
    if (actions < MIN_ACTIONS) return none('not-applicable');
    const by = {};
    const list = [...groups.entries()].filter(([, g]) => g.n >= MIN_ACTIONS).sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_GROUPS);
    for (const [k, g] of list) if (isName(k)) by[k] = per100(g.err, g.n);
    return feat({ per100: per100(failed, actions), byGroup: by }, M);
  }

  function o9() {
    let files3 = 0, max = 0;
    for (const n of fileEdits.values()) { if (n >= REP_SUB) files3++; if (n > max) max = n; }
    const value = { files3, maxEdits: max, reverts };
    const labels = { files3: D, maxEdits: D, reverts: E };
    if (sawVersion) { value.maxVersion = maxVersion; labels.maxVersion = M; }
    return feat(value, E, { labels });
  }

  function end() {
    const r = {};
    // O1
    let todos = 0;
    for (const n of todoLast.values()) todos += n;
    for (const s of taskState.values()) if (s === 'completed') todos++;
    r.O1 = feat({ todosDone: todos, releases, boxesTicked: boxes }, D, { labels: { todosDone: M, releases: D, boxesTicked: D } });
    r.O2 = o2();
    r.O3 = o3();
    r.O4 = o4();
    r.O5 = o5();
    // O6–O8: il documento delle sessioni se c'è, altrimenti il rigioco
    const doc = pf && isRecord(pf.session) ? pf.session : null;
    const docOk = k => doc && Number.isFinite(doc[k]);
    let rc = null, rcDone = false;
    const getRc = () => { if (!rcDone) { rcDone = true; try { rc = replay ? replay.counts() : null; } catch { rc = null; replayErr = true; } } return rc; };
    if (docOk('loops') && docOk('stuck') && docOk('flaky')) r.O6 = feat({ loops: doc.loops, stuck: doc.stuck, flaky: doc.flaky }, E);
    else { const c = getRc(); r.O6 = c ? feat({ loops: c.loops, stuck: c.stuck, flaky: c.flaky }, E) : (actions ? none('error') : none('not-applicable')); }
    if (docOk('surprises')) r.O7 = feat(doc.surprises, E);
    else { const c = getRc(); r.O7 = c ? feat(c.surprises, E) : (actions ? none('error') : none('not-applicable')); }
    { const c = getRc(); r.O8 = c ? feat({ bad: c.claimsBad, total: c.claimsTotal }, E) : (actions ? none('error') : none('not-applicable')); }
    r.O9 = o9();
    // O10
    if (!pf) r.O10 = none('not-watched');
    else if (Array.isArray(pf.risks)) r.O10 = feat(pf.risks.filter(x => isRecord(x) && x.missed === true).length, E);
    else if (docOk('missed_fears')) r.O10 = feat(doc.missed_fears, E);
    else r.O10 = none('not-watched');
    // O11, con il suo denominatore (K7, regola 6.1 dello statistico, CMP-STAT-31): ogni 100, gli errori e le chiamate,
    // tutti misurati. `calls` è il conteggio di O11 (message.id diversi di tutti gli agenti, senza i sintetici), non C11.calls
    // (il pacco ha un tetto di chiamate e lascia fuori le copie in un altro modo)
    { const errors = apiErrors.size + apiErrorsAnon;
      r.O11 = calls.size < MIN_ACTIONS ? none('not-applicable') : feat({ per100: per100(errors, calls.size), errors, calls: calls.size }, M, { labels: { per100: M, errors: M, calls: M } }); }
    if (replay) replay.stop();
    return r;
  }

  return { line, end };
}

module.exports = { LAYER, IDS, create };
