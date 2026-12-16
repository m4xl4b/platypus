'use strict';
// L'impronta di una sessione (2.21, K1), strato HARNESS: l'impalcatura attorno al modello (catalogo H1…H10 in
// docs/plans/comparison-features.md): modelli ed effort per agente, modalità dei permessi, server MCP, hook, agenti e
// skill definiti, test e lint del progetto, funzioni di Platypus, versione, plugin, decisioni sui permessi.
//
// PRIVACY. Esce solo: numeri, flag, valori di elenchi chiusi, nomi e hash HMAC. I comandi degli hook, gli script di
// package.json, i comandi di shell, gli URL e gli argomenti dei server MCP si leggono per contarli o per farne un
// hash e non si restituiscono mai. Un tipo di agente o un plugin che arriva dall'input di uno strumento si tiene solo
// se sta nell'insieme chiuso dei definiti (CMP-PRIV-3).
//
// STABILITÀ. Ogni valore è canonico (chiavi e liste ordinate): lo stesso harness dà lo stesso JSON, così il
// fingerprint.js del lead può farne un hash per elemento e uno d'insieme.
//
// ETICHETTE. Ciò che si legge dal transcript è measured; ciò che si legge dai file di impostazioni e di progetto
// descrive l'harness com'è quando si calcola l'impronta, non com'era durante la sessione: è measured se la sessione
// è finita da meno di un giorno, estimated se più vecchia (o senza date).

const fs = require('fs');
const path = require('path');
const { feat, none, weakest, M, D, E, isName, nameOr, closedName, nameList, hmac, isRecord } = require('./common');
const { defined } = require('./defined');
const { settingsFiles } = require('../ledger');
const hooksMod = require('../hooks');
const { isTestCommand } = require('../releases');
const { FEATURES, MODES: FB_MODES } = require('../feedback');
const { MODES: GUARD_MODES } = require('../guard');
const models = require('../models');

const LAYER = 'harness';
const IDS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10'];

const FRESH_MS = 24 * 60 * 60 * 1000;
const MAX_MAP = 100;
const MAX_JSON = 2 * 1024 * 1024;

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const PERM_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'dontAsk'];
const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'Notification', 'Stop', 'SubagentStart',
  'SubagentStop', 'PreCompact', 'SessionStart', 'SessionEnd', 'PermissionRequest', 'PermissionDenied', 'Setup', 'TeammateIdle', 'TaskCompleted'];
const SOURCES = ['config', 'user_temporary', 'user_permanent', 'hook'];
const REASONS = ['rule', 'classifier', 'mode', 'hook', 'safetyCheck', 'subcommandResults'];
const CLASSES = ['test', 'lint', 'typecheck', 'build', 'format'];
const SHELLS = new Set(['Bash', 'PowerShell']);
// i punti d'ingresso conosciuti di Claude Code (H8); gli altri sono other (CMP-PRIV-11)
const ENTRYPOINTS = ['cli', 'claude-desktop', 'claude-vscode', 'claude-jetbrains', 'sdk-ts', 'sdk-py', 'sdk-cli', 'local-agent', 'remote', 'github-action', 'mcp'];
const VERSION_RE = /^\d{1,4}(\.\d{1,6}){1,3}$/;
// un modello si tiene se è di una famiglia conosciuta (models.info), altrimenti other (CMP-PRIV-11)
// Le varianti di un modello conosciuto si riducono al suo id: "[1m]" diventa "-1m", la data di Vertex ("@20250929") si
// toglie; se non resta un nome, other (CMP-STORE-1)
function modelName(m) {
  const i = models.info(m);
  if (!i.known) return 'other';
  const base = String(m).replace(/\[1m\]$/i, '').replace(/@[^@]*$/, '') + (i.ctx1m ? '-1m' : '');
  return isName(base) ? base : 'other';
}
const AGENT_TOOLS = new Set(['Agent', 'Task']);

// ---------------------------------------------------------------- piccoli aiuti
const closed = (v, list) => (typeof v === 'string' && list.includes(v) ? v : 'other');
const bump = (map, k, n = 1) => { map.set(k, (map.get(k) || 0) + n); };
// un oggetto con le chiavi in ordine, da una Map o da coppie (e al massimo MAX_MAP voci)
function sorted(entries, max = MAX_MAP) {
  const list = [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, max);
  return Object.fromEntries(list);
}
function readText(p) {
  try { const st = fs.statSync(p); if (!st.isFile() || st.size > MAX_JSON) return null; return fs.readFileSync(p, 'utf8'); } catch { return null; }
}
function readJson(p) {
  const t = readText(p);
  if (t == null) return null;
  try { const j = JSON.parse(t); return isRecord(j) ? j : null; } catch { return null; }
}

// i file di impostazioni (utente, progetto, locale; mai il gestito) già letti: [{ where, json }]
function loadSettings(ctx) {
  const out = [];
  let list;
  try { list = settingsFiles(ctx.home || '', ctx.cwd || ''); } catch { return out; }
  for (const [where, file] of list) {
    if (where === 'managed') continue;
    if (where === 'user' && !ctx.home) continue;
    const j = readJson(file);
    if (j) out.push({ where, json: j });
  }
  return out;
}

// un hook è di Platypus se il comando passa da /platypus-hook (anche quello dei consigli) o dal vecchio nome
const ours = h => isRecord(h) && typeof h.command === 'string' && (h.command.includes(hooksMod.MARK) || h.command.includes(hooksMod.LEGACY));

// i server MCP: mcp__<server>__<strumento>; Claude Code normalizza il nome del server (spazi e punti diventano _)
const MCP_RE = /^mcp__(.+?)__(.+)$/;
const normServer = s => String(s).replace(/[^A-Za-z0-9_-]/g, '_');

// ---------------------------------------------------------------- il progetto: test e lint (H6)
function classOfScript(name) {
  const n = String(name).toLowerCase();
  const out = [];
  if (/^(test|tests|unit|e2e|spec)([:._-].*)?$|[:._-](test|tests|spec)$/.test(n)) out.push('test');
  if (/^(lint|eslint|stylelint)([:._-].*)?$|[:._-]lint$/.test(n)) out.push('lint');
  if (/^(typecheck|type-check|check-types|tsc|types)([:._-].*)?$|[:._-](typecheck|types)$/.test(n)) out.push('typecheck');
  if (/^build([:._-].*)?$/.test(n)) out.push('build');
  if (/^(format|fmt|prettier)([:._-].*)?$|[:._-](format|fmt)$/.test(n)) out.push('format');
  return out;
}
// { available: { classe: bool }, runner, names: { classe: Set(nomi degli script) } } oppure null se non c'è la cartella
function projectScan(cwd) {
  if (!cwd) return null;
  const available = Object.fromEntries(CLASSES.map(c => [c, false]));
  const names = Object.fromEntries(CLASSES.map(c => [c, new Set()]));
  let runner = null;
  const has = f => { try { return fs.statSync(path.join(cwd, f)).isFile(); } catch { return false; } };
  const pj = readJson(path.join(cwd, 'package.json'));
  if (pj) {
    runner = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm';
    if (isRecord(pj.scripts)) for (const k of Object.keys(pj.scripts)) for (const c of classOfScript(k)) { available[c] = true; names[c].add(k); }
  }
  if (has('Cargo.toml')) { runner = runner || 'cargo'; for (const c of ['test', 'lint', 'typecheck', 'build', 'format']) available[c] = true; }
  if (has('go.mod')) { runner = runner || 'go'; for (const c of ['test', 'lint', 'build', 'format']) available[c] = true; }
  const py = readText(path.join(cwd, 'pyproject.toml'));
  if (py != null) {
    runner = runner || 'pytest';
    if (/\[tool\.pytest|\bpytest\b/.test(py)) available.test = true;
    if (/\[tool\.(ruff|flake8|pylint)/.test(py)) available.lint = true;
    if (/\[tool\.(mypy|pyright)/.test(py)) available.typecheck = true;
    if (/\[tool\.(black|isort)|\[tool\.ruff\.format/.test(py)) available.format = true;
    if (/\[build-system\]/.test(py)) available.build = true;
  }
  const mk = readText(path.join(cwd, 'Makefile'));
  if (mk != null) {
    runner = runner || 'make';
    for (const m of mk.matchAll(/^([A-Za-z0-9_.-]+)\s*:/gm)) for (const c of classOfScript(m[1])) { available[c] = true; names[c].add('make:' + m[1]); }
  }
  return { available, runner: runner ? closed(runner, ['npm', 'pnpm', 'yarn', 'pytest', 'cargo', 'go', 'make']) : 'other', names, any: !!runner };
}

// ---------------------------------------------------------------- l'estrattore
function create(ctx) {
  const secret = ctx.secret;
  const def = defined(ctx);
  const known = def.knownAgents;
  const settings = loadSettings(ctx);
  const project = projectScan(ctx.cwd);

  // H1
  const calls = new Map();           // "<agente>:<modello>" → chiamate
  const efforts = new Map();         // agente → ultimo effort
  const seenMsg = new Set();
  const agentTools = new Map();      // tool_use id (Agent) → subagent_type
  // H2
  let lastMode = null, changes = 0;
  // H3
  const latest = new Map();          // server → { tools:Set, deferred:Set } dall'ultima forma in cui compare
  let shapes = 0;
  const used = new Map();            // server → Set di strumenti usati (prima di 2.1.3xx)
  // H4 e H10
  const ran = { hook: 0, failed: 0, stopped: 0 };
  let hookRuntime = false;
  const bySource = new Map(), byReason = new Map();
  let decisions = 0, subDecisions = 0;
  // H6
  const shell = Object.fromEntries(CLASSES.map(c => [c, 0]));
  // H8
  let version = null, entrypoint = null;
  // H9
  const usedNames = new Set();
  // ultima data vista (per l'etichetta delle cose lette dai file)
  let lastTs = 0;
  const seenUuid = new Set();        // gli uuid già contati (una sessione ripresa o un fork ricopia la storia)

  const agentOf = at => {
    if (at.aid === 'main') return 'lead';
    const m = at.meta || {};
    const t = typeof m.agentType === 'string' ? m.agentType : agentTools.get(m.toolUseId);
    return closedName(t, known);
  };
  const noteUsed = name => {
    if (typeof name !== 'string') return;
    usedNames.add(name);
  };

  function noteTool(b, at) {
    const name = b.name;
    if (typeof name !== 'string') return;
    const mm = MCP_RE.exec(name);
    if (mm) { const s = nameOr(secret, mm[1], 'server'); if (!used.has(s)) used.set(s, new Set()); used.get(s).add(mm[2]); }
    if (AGENT_TOOLS.has(name) && isRecord(b.input) && typeof b.input.subagent_type === 'string' && typeof b.id === 'string') {
      agentTools.set(b.id, b.input.subagent_type);
      noteUsed(b.input.subagent_type);
    }
    if (name === 'Skill' && isRecord(b.input)) noteUsed(b.input.skill);
    if (SHELLS.has(name) && isRecord(b.input) && typeof b.input.command === 'string' && project) {
      const cmd = b.input.command;
      const hit = new Set();
      if (isTestCommand(cmd)) hit.add('test');
      for (const m of cmd.matchAll(/\b(npm|pnpm|yarn|bun|make)\s+(?:run(?:-script)?\s+)?([A-Za-z0-9:_.-]+)/g)) {
        const key = m[1] === 'make' ? 'make:' + m[2] : m[2];
        for (const c of CLASSES) if (project.names[c].has(key)) hit.add(c);
      }
      for (const c of hit) shell[c]++;
    }
  }

  function line(o, at) {
    if (!isRecord(o)) return;
    const main = at.aid === 'main';
    const ts = Date.parse(o.timestamp);
    if (ts > lastTs) lastTs = ts;
    // una riga già contata (sessione ripresa): per uuid, per agente
    // (anche un fork ricopia le righe del capo: stesso uuid, stesso id di messaggio)
    if (typeof o.uuid === 'string') {
      if (seenUuid.has(o.uuid)) return;
      seenUuid.add(o.uuid);
    }
    if (main) {
      if (!version && typeof o.version === 'string' && VERSION_RE.test(o.version)) version = o.version;
      if (!entrypoint && typeof o.entrypoint === 'string' && o.entrypoint) entrypoint = closed(o.entrypoint, ENTRYPOINTS);
    }
    if (o.type === 'api-request-shape' && main && isRecord(o.shape) && Array.isArray(o.shape.tools)) {
      shapes++;
      const cur = new Map();
      for (const t of o.shape.tools) {
        const mm = isRecord(t) && typeof t.name === 'string' ? MCP_RE.exec(t.name) : null;
        if (!mm) continue;
        const s = nameOr(secret, mm[1], 'server');
        const g = cur.get(s) || { tools: new Set(), deferred: new Set() };
        g.tools.add(mm[2]);
        if (t.defer_loading === true) g.deferred.add(mm[2]);
        cur.set(s, g);
      }
      for (const [s, g] of cur) latest.set(s, g);
      return;
    }
    if (o.type === 'assistant' && isRecord(o.message)) {
      const msg = o.message;
      const who = agentOf(at);
      const id = typeof msg.id === 'string' ? msg.id : null;
      const model = typeof msg.model === 'string' && msg.model && msg.model.length <= 120 && !/synthetic/.test(msg.model) ? modelName(msg.model) : null;
      if (model && (!id || !seenMsg.has(id))) { if (id) seenMsg.add(id); bump(calls, who + ':' + model); }
      const e = typeof o.effort === 'string' ? o.effort : isRecord(o.effort) && typeof o.effort.level === 'string' ? o.effort.level : null;
      if (e && EFFORTS.has(e)) efforts.set(who, e);
      else if (!efforts.has(who) && ctx.source === 'cowork' && at.meta && EFFORTS.has(at.meta.effortOverride)) efforts.set(who, at.meta.effortOverride);
      if (Array.isArray(msg.content)) for (const b of msg.content) if (isRecord(b) && b.type === 'tool_use') noteTool(b, at);
      return;
    }
    if (o.type === 'user') {
      if (main && typeof o.permissionMode === 'string') {
        const m = closed(o.permissionMode, PERM_MODES);
        if (lastMode !== null && m !== lastMode) changes++;
        lastMode = m;
      }
      if (isRecord(o.permissionDecision)) {
        decisions++;
        if (!main) subDecisions++;
        bump(bySource, closed(o.permissionDecision.source, SOURCES));
        bump(byReason, closed(o.permissionDecision.reasonType, REASONS));
      }
      return;
    }
    if (o.type === 'system' && o.subtype === 'stop_hook_summary') {
      hookRuntime = true;
      if (Number.isFinite(o.hookCount)) ran.hook += Math.max(0, o.hookCount);
      if (Array.isArray(o.hookErrors)) ran.failed += o.hookErrors.length;
      if (o.preventedContinuation === true) ran.stopped++;
      return;
    }
    if (o.type === 'attachment' && isRecord(o.attachment)) {
      const t = o.attachment.type;
      if (t === 'hook_success') { hookRuntime = true; ran.hook++; }
      else if (t === 'hook_non_blocking_error' || t === 'hook_blocking_error') { hookRuntime = true; ran.hook++; ran.failed++; }
      else if (t === 'hook_stopped_continuation') { hookRuntime = true; ran.stopped++; }
    }
  }

  // ---------------------------------------------------------------- la fine
  function end() {
    // le cose lette dai file: measured se la sessione è recente, altrimenti estimated
    const fresh = lastTs > 0 && Math.abs(ctx.now() - lastTs) < FRESH_MS;
    const SL = fresh ? M : E;
    const out = {};

    // H1
    {
      const modelCalls = sorted(calls);
      if (!Object.keys(modelCalls).length) out.H1 = none('no-source');
      else out.H1 = feat({ models: modelCalls, effort: sorted(efforts) }, M);
    }

    // H2
    {
      const dm = settings.map(s => (isRecord(s.json.permissions) ? s.json.permissions.defaultMode : undefined)).filter(v => typeof v === 'string' && v).pop();
      const v = {}, labels = {};
      if (lastMode !== null) { v.last = lastMode; v.changes = changes; labels.last = M; labels.changes = D; }
      if (dm) { v.default = closed(dm, PERM_MODES); labels.default = SL; }
      out.H2 = Object.keys(v).length ? feat(v, weakest(...Object.values(labels)), { labels }) : none('no-source');
    }

    // H3: i server dall'ultima forma (e da quelle prima, se un server non compare più); prima di 2.1.3xx, dagli strumenti usati
    {
      const loaded = new Map(); // server → { tools:Set, deferred:Set }
      let tl;
      if (shapes) { for (const [s, g] of latest) loaded.set(s, g); tl = M; }
      else { for (const [s, t] of used) loaded.set(s, { tools: t, deferred: new Set() }); tl = E; }
      const configured = new Set();
      const addCfg = j => { if (j && isRecord(j.mcpServers)) for (const k of Object.keys(j.mcpServers)) configured.add(k); };
      if (ctx.cwd) addCfg(readJson(path.join(ctx.cwd, '.mcp.json')));
      for (const s of settings) addCfg(s.json);
      const loadedNorm = new Set([...loaded.keys()].map(normServer));
      let unloaded = 0;
      for (const k of configured) if (!loadedNorm.has(normServer(nameOr(secret, k, 'server'))) && !loadedNorm.has(normServer(k))) unloaded++;
      if (!shapes && !used.size && !configured.size) out.H3 = none('no-source');
      else {
        const tools = new Map(), deferred = new Map(), hash = new Map();
        for (const [s, g] of loaded) { tools.set(s, g.tools.size); deferred.set(s, g.deferred.size); hash.set(s, hmac(secret, [...g.tools].sort().join('\n'))); }
        const v = { tools: sorted(tools), deferred: sorted(deferred), hmac: sorted(hash), unloaded };
        if (loaded.size > MAX_MAP) v.more = loaded.size - MAX_MAP;
        const labels = { tools: tl, deferred: tl, hmac: tl, unloaded: SL };
        out.H3 = feat(v, weakest(...Object.values(labels)), { labels });
      }
    }

    // H4
    {
      const per = new Map(); // evento → comandi (senza quelli di Platypus)
      let anyOurs = false, anyFile = settings.length > 0;
      for (const s of settings) {
        if (!isRecord(s.json.hooks)) continue;
        for (const [ev, groups] of Object.entries(s.json.hooks)) {
          if (!Array.isArray(groups)) continue;
          const key = closed(ev, HOOK_EVENTS);
          for (const g of groups) {
            if (!isRecord(g) || !Array.isArray(g.hooks)) continue;
            for (const h of g.hooks) {
              if (!isRecord(h)) continue;
              if (ours(h)) { anyOurs = true; continue; }
              const text = [h.command, h.url, h.prompt].find(x => typeof x === 'string') || String(h.type || '');
              if (!per.has(key)) per.set(key, []);
              per.get(key).push(text);
            }
          }
        }
      }
      if (!anyFile && !hookRuntime) out.H4 = none('no-source');
      else {
        const handlers = new Map(), hash = new Map();
        for (const [ev, list] of per) { handlers.set(ev, list.length); hash.set(ev, hmac(secret, list.slice().sort().join('\n'))); }
        const v = { handlers: sorted(handlers), hmac: sorted(hash), ours: anyOurs, ran: ran.hook, failed: ran.failed, stopped: ran.stopped };
        const labels = { handlers: SL, hmac: SL, ours: SL, ran: M, failed: M, stopped: M };
        out.H4 = feat(v, weakest(...Object.values(labels)), { labels });
      }
    }

    // H5
    {
      if (!ctx.cwd && !ctx.home) out.H5 = none('no-source');
      else {
        const a = nameList(def.agents.keys()), s = nameList(def.skills.keys());
        const hash = new Map();
        for (const n of a.names) hash.set('agent:' + n, hmac(secret, def.agents.get(n).sha || ('size:' + def.agents.get(n).size)));
        for (const n of s.names) hash.set('skill:' + n, hmac(secret, def.skills.get(n).sha || ('size:' + def.skills.get(n).size)));
        out.H5 = feat({ agents: a.names, agentsMore: a.more, skills: s.names, skillsMore: s.more, hmac: sorted(hash, 2 * MAX_MAP) }, SL);
      }
    }

    // H6
    {
      if (!project) out.H6 = none('no-source');
      else {
        const v = { available: project.available, runner: project.runner, ran: { ...shell } };
        out.H6 = feat(v, weakest(SL, D), { labels: { available: SL, runner: SL, ran: D } });
      }
    }

    // H7
    {
      const p = ctx.platypus;
      if (!p) out.H7 = none('not-watched');
      else {
        const byValue = Object.fromEntries(Object.entries(FEATURES).map(([k, v]) => [v, k]));
        const fb = new Map();
        if (isRecord(p.feedback)) for (const [k, m] of Object.entries(p.feedback)) {
          const name = k in FEATURES ? k : byValue[k];
          if (name) fb.set(name, closed(m, FB_MODES));
        }
        const v = { feedback: sorted(fb) };
        if (typeof p.guard === 'string') v.guard = closed(p.guard, GUARD_MODES);
        // le modalità lette a sessione finita sono quelle di adesso, non per forza quelle di allora (live false: stimate)
        out.H7 = feat(v, p.live === false ? E : M);
      }
    }

    // H8
    {
      const v = {};
      if (version) v.version = version;
      if (entrypoint) v.entrypoint = entrypoint;
      out.H8 = Object.keys(v).length ? feat(v, M) : none('no-source');
    }

    // H9
    {
      const enabled = new Set();
      for (const s of settings) if (isRecord(s.json.enabledPlugins)) for (const [k, on] of Object.entries(s.json.enabledPlugins)) {
        const n = String(k).split('@')[0];
        if (on === true && isName(n)) enabled.add(n);
      }
      const knownPl = new Set([...def.plugins, ...enabled]);
      const usedPl = new Set();
      let other = 0;
      for (const n of usedNames) {
        const i = n.indexOf(':');
        if (i <= 0) continue;
        const p = n.slice(0, i);
        if (knownPl.has(p)) usedPl.add(p); else other++;
      }
      if (!settings.length && !def.plugins.size && !usedPl.size && !other) out.H9 = none('no-source');
      else {
        const u = nameList(usedPl), d = nameList(def.plugins), en = nameList(enabled);
        out.H9 = feat({ used: u.names, defined: d.names, enabled: en.names, other }, weakest(D, SL), { labels: { used: D, defined: SL, enabled: SL, other: D } });
      }
    }

    // H10
    out.H10 = decisions
      ? feat({ source: sorted(bySource), reason: sorted(byReason), subagents: subDecisions }, M)
      : none('no-source');

    return out;
  }

  return { line, end };
}

// gli elenchi chiusi servono anche allo store (compare/store.js), che dichiara i valori ammessi
module.exports = { LAYER, IDS, create, EFFORTS: [...EFFORTS], PERM_MODES, HOOK_EVENTS, SOURCES, REASONS, CLASSES, ENTRYPOINTS };
