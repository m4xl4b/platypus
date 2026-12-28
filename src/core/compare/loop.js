'use strict';
// L'impronta di una sessione, strato "loop" (2.21, K1): come gira il lavoro, cioè di che tipo è la sessione, quanta
// autonomia ha, quanti sottoagenti, se c'è un piano a caselle, quante iterazioni, come finisce, chi la ferma.
// Catalogo: docs/plans/comparison-features.md (L1…L7). Una sola passata sulle righe (contratto di session.js).
//
// PRIVACY. Si restituiscono solo numeri, flag, valori di elenchi chiusi, nomi di agenti dall'insieme chiuso
// (defined.js) e l'HMAC del percorso relativo del piano. Il testo (prompt, risposte, risultati degli strumenti,
// comandi, contenuto dei file) si legge per contarlo e si butta: non esce mai e non si scrive né si registra.

const { feat, none, M, D, E, isRecord, isName, closedName, nameList, hmac, humanPrompt, isInterruption, textOf, INTERACTIVE_ENTRIES, sdkEntry } = require('./common');
const { defined } = require('./defined');
const { isTestCommand } = require('../releases');
const { classifyFailure } = require('../surprise');

const LAYER = 'loop';
const IDS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'];

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const PLAN_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write']);
const BOARD_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate']);
const LOOP_TOOLS = new Set(['ScheduleWakeup', 'CronCreate', 'CronDelete', 'CronList']);
const ROLES = ['verifier', 'review', 'implement', 'explore', 'other'];
const MAX_TEXT = 2 * 1024 * 1024, MAX_FILES = 50;

// un'etichetta di caselle di Markdown: "- [ ] x", "* [x] y", "1. [ ] z", anche con il prefisso di numero di riga di Read
// (gli spazi dopo il numero stanno nel suo gruppo: due file di spazi una dopo l'altra sarebbero quadratiche)
const BOX = /^[ \t]*(?:\d+[→\t][ \t]*)?(?:[-*+]|\d+[.)])[ \t]+\[( |x|X)\]/;
function boxes(text) {
  let open = 0, done = 0;
  for (const l of String(text || '').split(/\r?\n/)) {
    const m = BOX.exec(l);
    if (m) { if (m[1] === ' ') open++; else done++; }
  }
  return { open, done };
}
// il risultato di Read ha un numero di riga davanti a ogni riga: lo si toglie per poter applicare le modifiche dopo
const stripNumbers = t => String(t).split('\n').map(l => l.replace(/^[ \t]*\d+[→\t]/, '')).join('\n');

// che tipo di controllo è un comando (per i cicli di correzione): test, lint, build (anche tsc) o check; null se non lo è
function checkKind(cmd) {
  if (typeof cmd !== 'string') return null;
  if (isTestCommand(cmd)) return 'test';
  if (/\blint\b/.test(cmd)) return 'lint';
  if (/\b(?:tsc|build)\b/.test(cmd)) return 'build';
  if (/\bcheck\b/.test(cmd)) return 'check';
  return null;
}

// il ruolo dal solo nome del tipo di agente, con uno schema fisso
function roleOf(type) {
  const t = String(type || '');
  if (/verif(?:y|ier)/i.test(t)) return 'verifier';
  if (/review/i.test(t)) return 'review';
  if (/implement/i.test(t)) return 'implement';
  if (/explor|scout|search/i.test(t)) return 'explore';
  return 'other';
}

const ts = o => { const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN; return Number.isFinite(t) ? t : null; };
const rel = (p, cwd) => {
  const norm = s => String(s).replace(/\\/g, '/');
  const f = norm(p), c = cwd ? norm(cwd).replace(/\/+$/, '') : '';
  return c && (f.toLowerCase().startsWith(c.toLowerCase() + '/')) ? f.slice(c.length + 1) : f;
};

function create(ctx) {
  const known = defined(ctx).knownAgents;
  // L1
  let entrypoint = null, scheduled = false, autoCont = false, loopTool = false, loopCmd = false, sdkSource = false, hasOrigin = false;
  // L2
  const prompts = new Set(); let nPrompts = 0, noIdPrompts = 0;
  const actionIds = new Set(); let noIdActions = 0;
  // L3
  const subs = new Map(); // aid → { first, last, type, forkRef, tool }
  const agentCalls = new Map(); // id del tool_use Agent → subagent_type (nome grezzo, solo per scegliere)
  // L4
  const pending = new Map(); // id dello strumento → { name, file, input }
  const files = new Map();   // percorso → { text, read, edited, ticked, boxes }
  let board = false;
  // L5
  const ended = new Set(); let sawStop = false;
  const checks = new Map(); // id dello strumento → { kind, cmd, aid }
  const armed = new Map();  // aid → { kind, edited }
  let cycles = 0;
  // L6 / L7
  let last = null; // l'ultimo fatto della sessione: 'api-error' | 'interrupted' | 'stopped-by-hook' | 'finished' | 'open'
  const stops = new Set(); let nStops = 0, sawSummary = false;

  const fileOf = p => {
    if (!files.has(p)) { if (files.size >= MAX_FILES) return null; files.set(p, { text: null, read: false, edited: false, ticked: 0, maxBoxes: 0 }); }
    return files.get(p);
  };
  const seeBoxes = (f, text) => { const b = boxes(text); f.maxBoxes = Math.max(f.maxBoxes, b.open + b.done); };

  // applica una modifica al testo che si conosce di un file (se si conosce) e conta le caselle spuntate
  function applyEdit(f, oldS, newS, all) {
    if (typeof oldS !== 'string' || typeof newS !== 'string') return;
    const a = boxes(oldS), b = boxes(newS);
    f.ticked += Math.max(0, Math.min(a.open - b.open, b.done - a.done));
    seeBoxes(f, newS);
    if (f.text !== null && oldS && f.text.includes(oldS)) f.text = all ? f.text.split(oldS).join(newS) : f.text.replace(oldS, () => newS);
  }
  function applyWrite(f, content) {
    if (typeof content !== 'string' || content.length > MAX_TEXT) return;
    const b = boxes(content);
    if (f.text !== null) { const a = boxes(f.text); f.ticked += Math.max(0, Math.min(a.open - b.open, b.done - a.done)); }
    f.text = content; seeBoxes(f, content);
  }

  function onToolUse(b, o, at) {
    if (typeof b.id === 'string') { if (actionIds.has(b.id)) return; actionIds.add(b.id); } else noIdActions++;
    const name = typeof b.name === 'string' ? b.name : '';
    const input = isRecord(b.input) ? b.input : {};
    if (LOOP_TOOLS.has(name)) loopTool = true;
    if (BOARD_TOOLS.has(name)) board = true;
    if (name === 'Agent' || name === 'Task') { if (typeof b.id === 'string' && typeof input.subagent_type === 'string') agentCalls.set(b.id, input.subagent_type); }
    if (PLAN_TOOLS.has(name) && typeof b.id === 'string') {
      const p = input.file_path || input.path;
      if (typeof p === 'string' && /\.md$/i.test(p)) pending.set(b.id, { name, file: p, input });
    }
    if (EDIT_TOOLS.has(name)) { const s = armed.get(at.aid); if (s) s.edited = true; }
    if ((name === 'Bash' || name === 'PowerShell') && typeof b.id === 'string') {
      const kind = checkKind(input.command);
      if (kind) checks.set(b.id, { kind, cmd: input.command, aid: at.aid });
    }
  }

  function onToolResult(b, at) {
    const id = b.tool_use_id;
    const isErr = b.is_error === true;
    const p = pending.get(id);
    if (p) {
      pending.delete(id);
      const f = fileOf(p.file);
      if (f) {
        if (p.name === 'Read') {
          f.read = true;
          const t = textOf(b.content);
          if (!isErr && t && t.length <= MAX_TEXT) { f.text = stripNumbers(t); seeBoxes(f, f.text); }
        } else if (!isErr) {
          f.edited = true;
          if (p.name === 'Write') applyWrite(f, p.input.content);
          else if (p.name === 'Edit') applyEdit(f, p.input.old_string, p.input.new_string, p.input.replace_all === true);
          else if (p.name === 'MultiEdit' && Array.isArray(p.input.edits)) for (const e of p.input.edits) if (isRecord(e)) applyEdit(f, e.old_string, e.new_string, e.replace_all === true);
        }
      }
    }
    const c = checks.get(id);
    if (c) {
      checks.delete(id);
      const failed = isErr || !!classifyFailure(textOf(b.content), c.cmd);
      const s = armed.get(c.aid);
      if (s && s.kind === c.kind) {
        if (s.edited) { cycles++; armed.delete(c.aid); if (failed) armed.set(c.aid, { kind: c.kind, edited: false }); } // guasto, modifica, stesso controllo
        else if (!failed) armed.delete(c.aid); // passa senza modifiche: niente ciclo; se ancora guasto resta armato
      } else if (failed && !s) armed.set(c.aid, { kind: c.kind, edited: false });
    }
  }

  function line(o, at) {
    if (!isRecord(o)) return;
    const main = at.aid === 'main';
    const t = ts(o);
    if (!main) {
      let s = subs.get(at.aid);
      if (!s) { s = { first: null, last: null, forkRef: false }; subs.set(at.aid, s); }
      if (o.type === 'fork-context-ref' && s.first === null) s.forkRef = true;
      if (t !== null) { s.first = s.first === null ? t : Math.min(s.first, t); s.last = s.last === null ? t : Math.max(s.last, t); }
    }
    const msg = isRecord(o.message) ? o.message : null;
    const content = msg && Array.isArray(msg.content) ? msg.content : null;

    // azioni (principale e sottoagenti) e risultati
    if (content && (o.type === 'assistant' || o.type === 'user')) {
      for (const b of content) {
        if (!isRecord(b)) continue;
        if (o.type === 'assistant' && b.type === 'tool_use') onToolUse(b, o, at);
        else if (o.type === 'user' && b.type === 'tool_result') onToolResult(b, at);
      }
    }
    if (!main) return;

    if (typeof o.entrypoint === 'string' && entrypoint === null) entrypoint = o.entrypoint;
    if (o.type === 'user') {
      if (typeof o.turnOrigin === 'string') hasOrigin = true;
      if (o.turnOrigin === 'scheduled') scheduled = true;
      if (o.turnOrigin === 'auto_continuation') autoCont = true;
      if (o.promptSource === 'sdk') sdkSource = true;
      const text = msg ? textOf(msg.content) : '';
      if (text && /<command-name>\s*\/?loop\s*<\/command-name>/.test(text)) loopCmd = true;
      const h = humanPrompt(o);
      if (h) {
        if (typeof o.uuid === 'string') { if (!prompts.has(o.uuid)) { prompts.add(o.uuid); nPrompts++; } } else noIdPrompts++;
      }
      if (!o.isMeta) {
        if (!(content && content.some(b => isRecord(b) && b.type === 'tool_result')) && isInterruption(text)) last = 'interrupted';
        else if (!o.isCompactSummary && !o.isVisibleInTranscriptOnly) last = 'open';
      }
    } else if (o.type === 'assistant') {
      if (msg && msg.stop_reason != null) sawStop = true;
      if (msg && msg.stop_reason === 'end_turn' && typeof msg.id === 'string') ended.add(msg.id);
      if (o.isApiErrorMessage === true) last = 'api-error';
      else if (msg && msg.stop_reason === 'end_turn') last = 'finished';
      else last = 'open';
    } else if (o.type === 'system' && o.subtype === 'stop_hook_summary') {
      sawSummary = true;
      if (o.preventedContinuation === true) {
        if (typeof o.uuid !== 'string' || !stops.has(o.uuid)) { if (typeof o.uuid === 'string') stops.add(o.uuid); nStops++; }
        last = 'stopped-by-hook';
      }
    } else if (o.type === 'attachment' && isRecord(o.attachment) && o.attachment.type === 'hook_stopped_continuation') {
      sawSummary = true;
      if (typeof o.uuid !== 'string' || !stops.has(o.uuid)) { if (typeof o.uuid === 'string') stops.add(o.uuid); nStops++; }
    }
  }

  function end() {
    const out = {};
    // L1: il tipo e la sua certezza (cowork > scripted > scheduled > loop > interactive). Lo script lo dice l'entrypoint
    // sdk-*; promptSource 'sdk' solo quando l'entrypoint manca: l'app desktop e gli IDE mandano i prompt della persona
    // attraverso l'SDK (promptSource 'sdk'), e un entrypoint che non è sdk-* vince (CMP-REAL-1). Un entrypoint
    // interattivo (riga di comando, app desktop, IDE) è letto: certezza alta, derivata
    {
      let kind, certainty, label;
      if (ctx.source === 'cowork' || entrypoint === 'local-agent') { kind = 'cowork'; certainty = 'certain'; label = M; }
      else if (sdkEntry(entrypoint) || (sdkSource && !entrypoint)) { kind = 'scripted'; certainty = 'high'; label = M; }
      else if (scheduled) { kind = 'scheduled'; certainty = 'medium'; label = M; }
      else if (loopTool || autoCont || loopCmd) { kind = 'loop'; certainty = 'low'; label = E; }
      else { kind = 'interactive'; certainty = INTERACTIVE_ENTRIES.has(entrypoint) ? 'high' : 'low'; label = certainty === 'high' ? D : E; } // CMP-LOOP-2
      out.L1 = feat({ kind, certainty }, label);
    }
    // L2: messaggi della persona e azioni, per messaggio
    {
      const messages = nPrompts + noIdPrompts, actions = actionIds.size + noIdActions;
      out.L2 = feat({ messages, actions, perMessage: messages ? Math.round((actions / messages) * 100) / 100 : null }, D);
    }
    // L3: sottoagenti
    {
      const list = ctx.files && Array.isArray(ctx.files.subs) ? ctx.files.subs : [];
      let forks = 0; const teams = new Set(), types = [], roles = Object.fromEntries(ROLES.map(r => [r, 0]));
      const iv = [];
      for (const s of list) {
        const meta = isRecord(s.meta) ? s.meta : {};
        const seen = subs.get(s.aid);
        if (meta.isFork === true || (seen && seen.forkRef)) forks++;
        if (typeof meta.teamName === 'string' && meta.teamName) teams.add(meta.teamName);
        const raw = typeof meta.agentType === 'string' ? meta.agentType : agentCalls.get(meta.toolUseId);
        if (typeof raw === 'string') { roles[roleOf(raw)]++; types.push(closedName(raw, known)); } else roles.other++;
        if (seen && seen.first !== null) iv.push([seen.first, seen.last]);
      }
      // al massimo quanti insieme: si ordinano gli estremi (un inizio prima di una fine alla pari)
      const ev = [];
      for (const [a, b] of iv) { ev.push([a, 0]); ev.push([b, 1]); }
      ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      let cur = 0, par = 0;
      for (const [, k] of ev) { cur += k === 0 ? 1 : -1; if (cur > par) par = cur; }
      const nl = nameList(types);
      out.L3 = feat({ count: list.length, parallel: par, forks, teams: teams.size, roles, types: nl.names, typesMore: nl.more }, E,
        { labels: { count: M, parallel: D, forks: M, teams: M, roles: E, types: M } });
    }
    // L4: il piano a caselle
    {
      let best = null, bestPath = null;
      for (const [p, f] of files) if (f.maxBoxes > 0 && (!best || f.maxBoxes > best.maxBoxes)) { best = f; bestPath = p; }
      const value = best
        ? { plan: true, read: best.read, edited: best.edited, ticked: best.ticked, open: best.text !== null ? boxes(best.text).open : null, pathHash: hmac(ctx.secret, rel(bestPath, ctx.cwd)), board }
        : { plan: false, read: false, edited: false, ticked: 0, open: null, pathHash: null, board };
      out.L4 = feat(value, E, { labels: { plan: E, read: D, edited: D, ticked: D, open: D, pathHash: D, board: M } });
    }
    // L5: iterazioni
    {
      out.L5 = feat({ turnsEnded: sawStop ? ended.size : null, fixCycles: cycles }, D, { labels: { turnsEnded: M, fixCycles: D } });
    }
    // L6: come è finita
    out.L6 = last === null ? none('not-applicable') : feat(last, last === 'open' ? E : D);
    // L7: chi ha fermato l'agente (solo versioni che scrivono questi fatti: o c'è un fatto, o c'è turnOrigin)
    out.L7 = sawSummary || hasOrigin ? feat(nStops, M) : none('no-source');
    return out;
  }

  return { line, end };
}

module.exports = { LAYER, IDS, create, roleOf, checkKind, boxes, ROLES };
