'use strict';
// La DEMO del confronto (2.21, K10 di docs/plans/2.21-session-comparison.md): tre mesi di sessioni finte in due progetti
// della demo (portale-clienti e officina-web, gli stessi di demo-history.js), con le loro impronte, due tipi di lavoro e due
// esperimenti, perché CONFRONTA, SCHEMI, ESPERIMENTI, la carta d'identità, il segno HARNESS CAMBIATO nell'archivio, la
// scheda ESPERIMENTI del Libro e le righe del report giornaliero abbiano qualcosa da mostrare senza Claude Code.
//
// DOVE STA. In uno store in memoria tutto suo (backend memory, guardia 'reject': un campo non dichiarato fa fallire la
// costruzione, e le prove lo vedono), mai nello storico vero e mai nella cartella dei dati. Nasce alla prima domanda con
// la demo accesa e si butta quando la demo finisce (index.js). Le definizioni degli esperimenti e i nomi dei tipi, che
// nell'uso vero stanno nelle opzioni, qui stanno in memoria: le modifiche fatte durante la demo spariscono con lei.
// Gli hash usano una chiave della demo (DEMO_SECRET), mai quella dell'installazione.
//
// I DATI. Numeri a caso ma sempre gli stessi (seme fisso), con le etichette che danno gli estrattori veri per una
// sessione guardata dall'ufficio e calcolata a fine sessione (le parti lette dalle impostazioni misurate, H7 misurata).
// Quello che si deve vedere, e nient'altro di costruito apposta:
//   - due effetti messi nei dati, e solo due (CMP-DEMO-5):
//     1. SCHEMI: il verificatore (un agente definito, lanciato in circa metà delle sessioni, a caso) va con meno
//        affermazioni senza prove (O8): circa 0,10 contro 0,38 per affermazione;
//     2. il costo segue il modello del capo: con sonnet circa 0,55 volte quello con opus. Si vede come riga "prima e dopo"
//        (portale-clienti passa a sonnet) e nell'esperimento 2 (le corse con sonnet costano meno);
//     le altre righe sono rumore, e la correzione per i molti confronti le lascia come "potrebbe essere il caso" o
//     "nessuna differenza chiara";
//   - nel tempo: portale-clienti aggiunge il server MCP jira (8 settimane fa) e passa da opus a sonnet per il capo
//     (4 settimane fa), officina-web aggiunge un hook Stop (6 settimane fa): righe "prima e dopo", e il segno HARNESS
//     CAMBIATO sulla prima sessione dopo ogni cambio; più due sessioni isolate (un modo dei permessi, un effort) che
//     accendono il segno due volte ciascuna. Il CLAUDE.md di portale-clienti cambia una volta (+38 righe);
//   - due tipi di lavoro: «Login e sessioni» (un'etichetta messa dalla persona, portale-clienti) e "stessa prima richiesta" in
//     officina-web (virtuale, senza nome);
//   - l'esperimento 1, PULITO: «CLAUDE.md con i comandi di test», controllo A e variante B che cambia il contesto (il
//     CLAUDE.md), 10 corse previste per variante dichiarate e raggiunte, messe con il marcatore, alternate; l'esito
//     principale (chiusa con prove) 3 su 10 contro 9 su 10: l'esperimento sostiene una differenza;
//   - l'esperimento 2, NON PULITO: «Criteri di accettazione nella richiesta», la variante cambia il prompt ma le sue corse
//     hanno anche un altro modello per il capo (l'harness): il controllo lo dice, e non c'è verdetto;
//   - le righe del report giornaliero: non scritte a mano, ma date dalla regola vera (compare/daily.js) rigiocando le
//     sessioni in ordine di tempo, con l'orologio di ognuna: una riga per il tipo «Login e sessioni» il giorno in cui il
//     verificatore spicca a due punti di controllo di fila, e una per esperimento il giorno della sua ultima corsa.

const { openStore } = require('../store');
const { declareCollections } = require('../store/collections');
const { pathKey } = require('../store/project-key');
const { tr } = require('../../i18n');
const { M, D, E, feat, none, hmac, markerHash } = require('./common');
const F = require('./fingerprint');
const CS = require('./store');
const { Kinds } = require('./kinds');
const PT = require('./patterns');
const { Experiments } = require('./experiments');
const { Cards } = require('./card');
const { Daily } = require('./daily');

const DEMO_SECRET = 'platypus-demo-compare-k10'; // la chiave degli hash della demo: mai quella dell'installazione
const SEED = 20261214;
const HOUR = 3600000, DAY = 24 * HOUR, WEEK = 7 * DAY, WEEKS = 13;
const PROJECTS = {
  a: { cwd: 'C:/Progetti/portale-clienti', name: 'portale-clienti' },
  b: { cwd: 'C:/Progetti/officina-web', name: 'officina-web' },
};
const PLANNED = 10;
const SID_PREFIX = 'demo-cmp-';

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// i titoli dell'archivio (solo in memoria, come i titoli veri che l'archivio legge dai transcript)
const TITLES = {
  login: () => [tr('Refresh automatico del token'), tr('Logout da tutti i dispositivi'), tr('Scadenza della sessione dopo 30 minuti'), tr('Test end-to-end del login'), tr('Login con SSO aziendale'), tr('Blocco dopo cinque tentativi sbagliati'), tr('Ricordami su questo dispositivo')],
  a: () => [tr('Pagina degli ordini: filtri per data'), tr('Export CSV delle fatture'), tr('Aggiorna le dipendenze'), tr('Correggi il layout su mobile')],
  spec: () => [tr('Revisione delle specifiche del modulo ordini')],
  b: () => [tr('Allarmi della linea 3'), tr('Scheduler PLC: turni di notte'), tr('Tracciabilità dei lotti'), tr('Report OEE settimanale')],
  exp1: () => tr('Refresh automatico del token, con i test (esperimento)'),
  exp2: () => tr('Dashboard dei fermi macchina (esperimento)'),
};

// ---------------------------------------------------------------- un'impronta finta, con le etichette degli estrattori
// s: la descrizione della sessione (vedi build). Le etichette sono quelle che danno prompt.js, context.js, harness.js,
// loop.js e outcomes.js per una sessione recente di Claude Code 2.1.3xx guardata dall'ufficio (unit-compare-demo.js le
// confronta con gli estrattori veri sulle fixture)
function fingerprintOf(s) {
  const fp = { version: F.VERSION, source: 'code' };
  const p = s.prompt;
  fp.prompt = {
    P1: feat({ typed: p.typed, queued: 0 }, M),
    P2: feat({ chars: p.chars, tokens: Math.round(p.chars / 4) }, E, { labels: { chars: M, tokens: E } }),
    P3: feat({ headings: p.headings, lists: p.lists, fences: p.fences, refs: p.refs }, E, { labels: { headings: D, lists: D, fences: D, refs: E } }),
    P4: feat({ count: p.criteria, flag: p.criteria > 0 }, E),
    P5: feat(p.lang, E),
    P6: feat(p.corrections, E),
    P7: feat({ asked: p.asked, answered: p.asked, exitPlan: 0 }, M),
    P8: feat(p.interruptions, M),
    P9: p.task ? feat(hmac(DEMO_SECRET, 'task\n' + p.task), D) : none('too-short'),
    P10: feat({ human: p.typed, peer: 0, task_notification: 0, scheduled: 0, auto_continuation: 0, host_synthetic: 0, sdk: 0, other: 0 }, M),
  };
  const c = s.context, h = s.harness, l = s.loop, o = s.outcomes;
  const servers0 = Object.fromEntries(h.servers.map(([name, tools]) => [name, tools * 380]));
  const fixed0 = 8200 + Object.values(servers0).reduce((a, b) => a + b, 0);
  const memory0 = Math.round(c.claudeLines * 9.5) + 120;
  const calls = Math.max(12, Math.round(l.actions * 0.7));
  // l'ingresso portato, costruito dalle sue parti come lo conta il pacco (CMP-DEMO-3): parte fissa e memoria a ogni
  // chiamata, la richiesta della persona, e la storia (risultati degli strumenti e il resto); il totale è la loro somma,
  // e C1, C4 e C8 sono quote degli stessi numeri
  const hist = Math.round(calls * 9000 * (0.3 + c.weight));
  const toolResults = Math.round(hist * 0.6);
  const carried = { fixed: calls * fixed0, memory: calls * memory0, toolResults, prompt: calls * Math.round(p.chars / 4), other: hist - toolResults };
  const inputTotal = carried.fixed + carried.memory + carried.toolResults + carried.prompt + carried.other;
  const q = x => Math.round((x / inputTotal) * 10000) / 10000;
  // il resto della storia diviso tra le categorie del pacco con quote fisse (somma 1)
  const OTHER = { 'history-text': 0.4, 'history-thinking': 0.15, 'tool-calls': 0.3, reminders: 0.08, 'hook-context': 0.04, platypus: 0.03 };
  const cost = o.costUSD;
  fp.context = {
    C1: feat({ mean: fixed0 + 600, max: fixed0 + 2400, share: q(carried.fixed) }, E),
    C2: feat([
      { path: 'CLAUDE.md', role: 'project', pathHash: hmac(DEMO_SECRET, 'path\nCLAUDE.md'), chars: c.claudeLines * 34, lines: c.claudeLines, hash: hmac(DEMO_SECRET, 'claude-md\n' + c.claudeVersion), sends: calls },
      { path: null, role: 'user', pathHash: hmac(DEMO_SECRET, 'path\nuser'), chars: 640, lines: 18, hash: hmac(DEMO_SECRET, 'user-md\n1'), sends: calls },
    ], M),
    C3: feat({ calls: c.skillCalls, by: c.skillCalls ? { [h.skill]: c.skillCalls } : {}, listingChars: 2900 }, M),
    C4: feat({ share: q(carried.toolResults), tokens: { Bash: Math.round(carried.toolResults * 0.4), Read: Math.round(carried.toolResults * 0.45), ['mcp:' + h.servers[0][0]]: carried.toolResults - Math.round(carried.toolResults * 0.4) - Math.round(carried.toolResults * 0.45) } }, E),
    C5: feat({ per100Calls: Math.round(inputTotal / calls * 3), perBlock: 41 }, E),
    C6: c.compactions
      ? feat({ count: 1, auto: 1, manual: 0, meanPreTokens: 152000, perHour: Math.round((60 / Math.max(15, o.activeMin)) * 100) / 100 }, D, { labels: { count: M, auto: M, manual: M, meanPreTokens: M, perHour: D } })
      : feat({ count: 0, auto: 0, manual: 0, perHour: 0 }, D, { labels: { count: M, auto: M, manual: M, perHour: D } }),
    C7: feat({ max: c.compactions ? 0.83 : 0.41 + c.weight * 0.2, p90: c.compactions ? 0.74 : 0.33 + c.weight * 0.15, limit: 'inferred' }, E),
    C8: feat({ fixed: q(carried.fixed), memory: q(carried.memory), 'your-prompt': q(carried.prompt), ...Object.fromEntries(Object.entries(OTHER).map(([k, v]) => [k, q(carried.other * v)])), 'tool-results': q(carried.toolResults), 'agent-mail': 0, summary: 0 }, E,
      { labels: Object.fromEntries(['fixed', 'memory', 'your-prompt', 'history-text', 'history-thinking', 'tool-calls', 'tool-results', 'reminders', 'hook-context', 'platypus', 'agent-mail', 'summary'].map(k => [k, E])) }),
    C9: feat(0.18, M),
    C10: feat({ cacheReadRate: 0.91, shapes: 2, cwAfterChange: 21000, deferredLoaded: 2 }, M),
    C11: feat({
      calls, fixed0, memory0, fixedChars0: fixed0 * 3, servers0, fixedGrowth: 600,
      carried, inputTotal, produced: { toolResults: Math.round(carried.toolResults / calls), prompt: Math.round(p.chars / 4) },
      costBy: { fixed: r2(cost * 0.3), memory: r2(cost * 0.03), toolResults: r2(cost * 0.25), prompt: r2(cost * 0.01), other: r2(cost * 0.11), output: r2(cost * 0.3) },
    }, E, { labels: { calls: M, fixed0: E, memory0: E, fixedChars0: M, servers0: E, fixedGrowth: E, carried: E, inputTotal: M, produced: E, costBy: E } }),
  };
  const models = { ['lead:' + h.model]: calls };
  if (l.verifier) models['verifier:claude-sonnet-5-5'] = 6;
  if (l.explore) models['Explore:claude-haiku-5'] = 4 * l.explore;
  const hooks = Object.fromEntries(h.hooks.map(ev => [ev, 1]));
  fp.harness = {
    H1: feat({ models, effort: { lead: h.effort } }, M),
    H2: feat({ last: h.mode, changes: 0, default: h.mode }, D, { labels: { last: M, changes: D, default: M } }),
    H3: feat({ tools: Object.fromEntries(h.servers), deferred: Object.fromEntries(h.servers.map(([n, t]) => [n, t - 2])), hmac: Object.fromEntries(h.servers.map(([n, t]) => [n, hmac(DEMO_SECRET, 'tools\n' + n + '\n' + t)])), unloaded: 0 }, M,
      { labels: { tools: M, deferred: M, hmac: M, unloaded: M } }),
    H4: feat({ handlers: hooks, hmac: Object.fromEntries(h.hooks.map(ev => [ev, hmac(DEMO_SECRET, 'hook\n' + ev)])), ours: true, ran: 4 + l.actions % 7, failed: 0, stopped: 0 }, M,
      { labels: { handlers: M, hmac: M, ours: M, ran: M, failed: M, stopped: M } }),
    H5: feat({ agents: h.agents.slice().sort(), agentsMore: 0, skills: [h.skill], skillsMore: 0,
      hmac: Object.fromEntries([...h.agents.map(n => ['agent:' + n, hmac(DEMO_SECRET, 'agent\n' + n)]), ['skill:' + h.skill, hmac(DEMO_SECRET, 'skill\n' + h.skill)]].sort((x, y) => (x[0] < y[0] ? -1 : 1))) }, M),
    H6: feat({ available: { test: true, lint: true, typecheck: h.runner === 'npm', build: true, format: false }, runner: h.runner, ran: { test: o.testRuns, lint: o.testRuns ? 1 : 0, typecheck: 0, build: 0, format: 0 } }, D,
      { labels: { available: M, runner: M, ran: D } }),
    H7: feat({ feedback: { sessionLessons: 'on', elder: 'on', loop: 'on', stale: 'shadow', claims: 'shadow', drift: 'off', fear: 'on', contextDiet: 'off' }, guard: 'auto' }, M),
    H8: feat({ version: h.version, entrypoint: 'cli' }, M),
    H9: feat({ used: [], defined: [], enabled: [], other: 0 }, D, { labels: { used: D, defined: M, enabled: M, other: D } }),
    H10: feat({ source: { config: 3 + (l.actions % 5), user_temporary: o.answered }, reason: { rule: 3 + (l.actions % 5) }, subagents: 0 }, M),
  };
  const count = (l.verifier ? 1 : 0) + l.explore;
  const types = [...(l.explore ? ['Explore'] : []), ...(l.verifier ? ['verifier'] : [])];
  fp.loop = {
    L1: feat({ kind: 'interactive', certainty: 'high' }, D),
    L2: feat({ messages: p.typed, actions: l.actions, perMessage: Math.round((l.actions / p.typed) * 10) / 10 }, D),
    L3: feat({ count, parallel: count >= 2 && l.together ? 2 : Math.min(1, count), forks: 0, teams: 0, roles: { verifier: l.verifier ? 1 : 0, review: 0, implement: 0, explore: l.explore, other: 0 }, types, typesMore: 0 }, E,
      { labels: { count: M, parallel: D, forks: M, teams: M, roles: E, types: M } }),
    L4: feat(l.plan
      ? { plan: true, read: true, edited: false, ticked: 0, open: 4, pathHash: hmac(DEMO_SECRET, 'plan\n' + s.project), board: l.board }
      : { plan: false, read: false, edited: false, ticked: 0, open: null, pathHash: null, board: l.board }, E,
    { labels: { plan: E, read: D, edited: D, ticked: D, open: D, pathHash: D, board: M } }),
    L5: feat({ turnsEnded: p.typed + 1, fixCycles: l.fixCycles }, D, { labels: { turnsEnded: M, fixCycles: D } }),
    L6: feat(l.ending, D),
    L7: feat(0, M),
  };
  const corrections = p.corrections, answers = p.asked, interruptions = p.interruptions;
  const total = o.answered + o.rejected + corrections + answers + interruptions;
  fp.outcomes = {
    O1: feat({ todosDone: l.board ? 3 + (l.actions % 4) : 0, releases: o.verified === 'yes' ? 1 : 0, boxesTicked: 0 }, D, { labels: { todosDone: M, releases: D, boxesTicked: D } }),
    O2: feat(o.verified, o.verified === 'no-edits' ? D : E),
    O3: feat({ wallMs: Math.round(o.activeMin * 1.6 * 60000), activeMs: Math.round(o.activeMin * 60000), costUSD: cost, source: 'cost-state', subscription: false }, D, { labels: { wallMs: D, activeMs: D, costUSD: M } }),
    O4: feat({ answered: o.answered, userRejected: o.rejected, permissionRule: 0, automodeBlocked: 0, automodeUnavailable: 0, otherDenial: 0, refusedText: 0, corrections, answers, interruptions, total }, E,
      { labels: { answered: M, userRejected: M, permissionRule: M, automodeBlocked: M, automodeUnavailable: M, otherDenial: M, refusedText: D, corrections: E, answers: M, interruptions: M, total: E } }),
    O5: feat({ per100: Math.round((o.errors / l.actions) * 1000) / 10, byGroup: o.errors ? { Bash: o.errors } : {} }, M),
    O6: feat({ loops: o.loops, stuck: o.stuck, flaky: o.flaky }, E),
    O7: feat(o.surprises, E),
    O8: feat({ bad: o.claimsBad, total: o.claims }, E),
    O9: feat({ files3: o.files3, maxEdits: 2 + o.files3 * 2, reverts: o.reverts }, E, { labels: { files3: D, maxEdits: D, reverts: E } }),
    O10: feat(o.missed, E),
    O11: feat({ per100: Math.round((o.apiErrors / calls) * 1000) / 10, errors: o.apiErrors, calls }, M, { labels: { per100: M, errors: M, calls: M } }),
  };
  fp.harnessHash = F.harnessHash(DEMO_SECRET, fp.harness);
  fp.errors = {};
  return fp;
}
const r2 = v => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- le sessioni (descrizioni, senza store)
// → { sessions: [{ sid, project, t, end, title, kind ('label' | 'p9' | null), exp (1 | 2 | null), variant, s }] }
function plan(now) {
  const r = rng(SEED);
  const pick = a => a[Math.floor(r() * a.length)];
  const chance = p => r() < p;
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const binom = (n, p) => { let k = 0; for (let i = 0; i < n; i++) if (r() < p) k++; return k; };
  const out = [];
  const t0 = now - WEEKS * WEEK;
  const weeksAgo = t => (now - t) / WEEK;
  const versionAt = t => (weeksAgo(t) > 9 ? '2.1.320' : weeksAgo(t) > 4 ? '2.1.327' : '2.1.335');
  // la preparazione di ogni progetto nel tempo (i cambi accendono il segno nell'archivio)
  const harnessA = t => ({
    model: weeksAgo(t) > 4 ? 'claude-opus-5-5' : 'claude-sonnet-5-5', effort: 'high', mode: 'acceptEdits',
    servers: weeksAgo(t) > 8 ? [['github', 12]] : [['github', 12], ['jira', 6]],
    hooks: ['PostToolUse', 'PreToolUse'], agents: ['test-runner', 'verifier'], skill: 'tdd', runner: 'npm', version: versionAt(t),
  });
  const harnessB = t => ({
    model: 'claude-opus-5-5', effort: 'high', mode: 'acceptEdits', servers: [['github', 12], ['postgres', 5]],
    hooks: weeksAgo(t) > 6 ? ['PreToolUse'] : ['PreToolUse', 'Stop'], agents: ['plc-reviewer', 'verifier'], skill: 'spec-check', runner: 'pytest', version: versionAt(t),
  });
  // una sessione normale: il verificatore a caso (metà), e i due effetti dei dati: meno affermazioni senza prove con lui, e il costo che segue il modello del capo
  const session = (proj, t, prompt, harness, extra = {}) => {
    const verifier = extra.verifier !== undefined ? extra.verifier : chance(0.5);
    const explore = chance(0.85) ? int(1, 3) : 0;
    const actions = int(40, 170);
    const activeMin = Math.round(Math.exp(Math.log(34) + (r() - 0.5) * 1.3));
    const claims = int(3, 8);
    const claimsBad = binom(claims, verifier ? 0.1 : 0.38);
    const modelCost = harness.model.includes('opus') ? 1 : 0.55;
    const verified = chance(0.05) ? 'no-edits' : chance(0.55) ? 'yes' : 'no';
    return {
      project: proj,
      prompt,
      context: { claudeLines: extra.claudeLines || 120, claudeVersion: extra.claudeVersion || 1, weight: r(), compactions: chance(0.3), skillCalls: chance(0.5) ? int(1, 2) : 0 },
      harness,
      loop: { verifier, explore, together: chance(0.45), actions, plan: chance(0.35), board: chance(0.6), fixCycles: int(0, 3), ending: chance(0.9) ? 'finished' : 'interrupted' },
      outcomes: {
        verified, testRuns: verified === 'no-edits' ? 0 : int(1, 5), activeMin, costUSD: r2(activeMin * 0.075 * modelCost * (0.7 + r() * 0.6)),
        answered: int(0, 4), rejected: chance(0.2) ? 1 : 0, errors: binom(actions, 0.04), loops: chance(0.25) ? int(1, 2) : 0, stuck: chance(0.1) ? 1 : 0, flaky: chance(0.15) ? 1 : 0,
        surprises: int(0, 3), claims, claimsBad, files3: chance(0.3) ? int(1, 2) : 0, reverts: chance(0.1) ? 1 : 0, missed: chance(0.2) ? 1 : 0, apiErrors: chance(0.12) ? 1 : 0,
      },
    };
  };
  const freePrompt = (tag, lang) => ({ typed: int(2, 9), chars: int(300, 2400), headings: int(0, 3), lists: int(0, 8), fences: int(0, 2), refs: int(0, 4), criteria: chance(0.55) ? int(1, 4) : 0,
    lang: lang || (chance(0.8) ? 'it' : 'en'), corrections: int(0, 2), asked: chance(0.3) ? 1 : 0, interruptions: chance(0.15) ? 1 : 0, task: tag });
  // la prima richiesta ripetuta di officina-web (lo stesso testo: le stesse parti P2–P5, lo stesso P9)
  const specPrompt = () => ({ typed: int(2, 7), chars: 1180, headings: 2, lists: 6, fences: 0, refs: 3, criteria: 2, lang: 'it', corrections: int(0, 2), asked: chance(0.3) ? 1 : 0, interruptions: chance(0.15) ? 1 : 0, task: 'mes-spec-review' });
  let n = 0;
  const sid = code => SID_PREFIX + code + '-' + String(++n).padStart(4, '0');
  let oddA = false, oddB = false;
  for (let w = WEEKS - 1; w >= 0; w--) {
    // portale-clienti: 5–7 sessioni a settimana, tre su quattro sul login (il tipo «Login e sessioni», etichettato da Max)
    for (let k = int(5, 7); k > 0; k--) {
      const t = now - w * WEEK - int(2, 6 * 24) * HOUR;
      if (t > now - HOUR || t < t0) continue;
      const login = chance(0.75);
      const h = harnessA(t);
      // una sessione isolata, dieci settimane fa, con il modo dei permessi "plan": il segno si accende due volte
      if (!oddA && weeksAgo(t) < 10.2 && weeksAgo(t) > 9.2) { h.mode = 'plan'; oddA = true; }
      const lines = weeksAgo(t) > 7 ? 120 : 158;
      const s = session('a', t, freePrompt(chance(0.85) ? 'a-' + n : null), h, { claudeLines: lines, claudeVersion: lines === 120 ? 1 : 2 });
      out.push({ sid: sid('pc'), project: 'a', t, end: t + Math.round(s.outcomes.activeMin * 1.6 * 60000), title: pick(login ? TITLES.login() : TITLES.a()), kind: login ? 'label' : null, s });
    }
    // officina-web: 3–5 a settimana, sei su dieci con la stessa prima richiesta (un tipo automatico, senza nome)
    for (let k = int(3, 5); k > 0; k--) {
      const t = now - w * WEEK - int(2, 6 * 24) * HOUR;
      if (t > now - HOUR || t < t0) continue;
      const spec = chance(0.6);
      const h = harnessB(t);
      if (!oddB && weeksAgo(t) < 3.4 && weeksAgo(t) > 2.4) { h.effort = 'medium'; oddB = true; }
      const s = session('b', t, spec ? specPrompt() : freePrompt(chance(0.85) ? 'b-' + n : null), h);
      out.push({ sid: sid('mes'), project: 'b', t, end: t + Math.round(s.outcomes.activeMin * 1.6 * 60000), title: pick(spec ? TITLES.spec() : TITLES.b()), kind: spec ? 'p9' : null, s });
    }
  }
  // l'esperimento 1 (portale-clienti, ultimi 16 giorni): A e B alternati a coppie (A B B A …), lo stesso compito e la
  // stessa preparazione, salvo il CLAUDE.md di B (con i comandi di test). L'ultima corsa, oggi
  const yes1 = { A: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0], B: [1, 1, 1, 0, 1, 1, 1, 1, 1, 1] };
  const order1 = [];
  for (let i = 0; i < PLANNED; i++) order1.push(...(i % 2 ? ['B', 'A'] : ['A', 'B']));
  order1.forEach((v, i) => {
    const t = now - 16 * DAY + Math.round(i * (16 * DAY - 4 * HOUR) / (order1.length - 1));
    const k = order1.slice(0, i + 1).filter(x => x === v).length - 1;
    const prompt = { typed: int(3, 6), chars: 940, headings: 1, lists: 5, fences: 1, refs: 2, criteria: 3, lang: 'it', corrections: int(0, 1), asked: 0, interruptions: 0, task: 'exp1-token-refresh' };
    const s = session('a', t, prompt, harnessA(t), { verifier: true, claudeLines: v === 'A' ? 158 : 181, claudeVersion: v === 'A' ? 2 : 3 });
    s.loop.plan = false;
    s.outcomes.verified = yes1[v][k] ? 'yes' : 'no';
    out.push({ sid: sid('pc'), project: 'a', t, end: t + Math.round(s.outcomes.activeMin * 1.6 * 60000), title: TITLES.exp1(), kind: null, exp: 1, variant: v, s });
  });
  // l'esperimento 2 (officina-web, ultimi 20 giorni): la variante "criteri" cambia la prima richiesta (criteri di
  // accettazione), ma le sue corse hanno anche sonnet per il capo invece di opus: non pulito
  const order2 = [];
  for (let i = 0; i < PLANNED; i++) order2.push(...(i % 2 ? ['criteri', 'base'] : ['base', 'criteri']));
  order2.forEach((v, i) => {
    const t = now - 20 * DAY + Math.round(i * (18 * DAY) / (order2.length - 1));
    const crit = v === 'criteri';
    const prompt = { typed: int(3, 6), chars: crit ? 1420 : 860, headings: 1, lists: crit ? 7 : 3, fences: 0, refs: 2, criteria: crit ? 4 : 0, lang: 'it', corrections: int(0, 2), asked: 0, interruptions: 0, task: crit ? 'exp2-downtime-criteria' : 'exp2-downtime' };
    const h = harnessB(t);
    if (crit) h.model = 'claude-sonnet-5-5';
    const s = session('b', t, prompt, h, { verifier: true });
    s.loop.plan = false;
    if (s.outcomes.verified === 'no-edits') s.outcomes.verified = 'no'; // ogni corsa ha l'esito principale
    out.push({ sid: sid('mes'), project: 'b', t, end: t + Math.round(s.outcomes.activeMin * 1.6 * 60000), title: TITLES.exp2(), kind: null, exp: 2, variant: v, s });
  });
  return out.sort((x, y) => x.t - y.t || (x.sid < y.sid ? -1 : 1));
}

// ---------------------------------------------------------------- il mondo della demo
// Uno storico finto con l'interfaccia che usano i moduli del confronto (store, keys, flush, queue, writesOf)
function fakeHistory(store) {
  return {
    store,
    keys: { allKeys: k => [k], canonical: k => k, keyNow: cwd => pathKey(cwd), keyIfKnown: cwd => pathKey(cwd) },
    flush() {}, queue() {}, writesOf: () => 0,
  };
}
const idOf = text => hmac(DEMO_SECRET, 'id\n' + text);

// costruisce il mondo: { store, history, kinds, patterns, experiments, cards, daily, rows, sids, fingerprintOf, names(),
// seeded }. now: l'istante "adesso" della demo (le prove lo fissano). Una Promise: le righe del report si rigiocano
async function buildCompareDemo({ now = Date.now() } = {}) {
  const store = declareCollections(openStore({ backend: 'memory', requireFields: true, guard: 'reject' }));
  const history = fakeHistory(store);
  let fake = null; // l'orologio della costruzione (rigioco del report); poi quello vero
  const clock = () => (fake !== null ? fake : Date.now());
  const keyOf = p => pathKey(PROJECTS[p].cwd);
  const list = plan(now);
  const sids = new Set(list.map(x => x.sid));
  // i tipi di lavoro: «Login e sessioni» è un'etichetta messa dalla persona (un documento con le sue sessioni, come dopo "crea")
  const loginId = idOf('kind-login');
  const names = { [loginId]: tr('Login e sessioni') };
  const login = list.filter(x => x.kind === 'label');
  // gli esperimenti: definizioni come le scrive compare/experiments.js nelle opzioni, con id fissi
  const v = id => ({ id: idOf(id) });
  const defs = {
    [idOf('exp1')]: { name: tr('CLAUDE.md con i comandi di test'), task: tr('Aggiungi il refresh automatico del token, con i test'), slug: 'claude-md-test',
      variants: [{ ...v('exp1-A'), name: 'A', layer: null }, { ...v('exp1-B'), name: 'B', layer: 'context' }], control: idOf('exp1-A'), primary: 'O2', delta: { O2: 40 },
      locked: null, t: now - 17 * DAY, rev: 0, planned: PLANNED, plannedFrom: 'declared' },
    [idOf('exp2')]: { name: tr('Criteri di accettazione nella richiesta'), task: tr('Aggiungi la dashboard dei fermi macchina'), slug: 'criteri-accettazione',
      variants: [{ ...v('exp2-base'), name: 'base', layer: null }, { ...v('exp2-criteri'), name: 'criteri', layer: 'prompt' }], control: idOf('exp2-base'), primary: 'O2', delta: {},
      locked: null, t: now - 21 * DAY, rev: 0, planned: PLANNED, plannedFrom: 'declared' },
  };
  let experiments = null;
  const kinds = new Kinds({ history, secret: DEMO_SECRET, names, saveNames: () => {}, clock, experimentOf: sid => (experiments ? experiments.experimentOf(sid) : null) });
  const patterns = new PT.Patterns({ history, kinds });
  // l'impronta di una sessione della demo: solo quella già nello store (niente transcript da leggere)
  const fpOf = sid => {
    let d = null;
    try { d = typeof sid === 'string' ? store.collection('fingerprints').get(sid) : null; } catch {}
    return Promise.resolve(d ? { status: d.skipped ? 'skipped' : 'stored', fingerprint: CS.fromDoc(d) } : { status: 'missing', fingerprint: null });
  };
  experiments = new Experiments({ history, secret: DEMO_SECRET, defs, saveDefs: () => {}, fingerprintOf: fpOf, clock, onChange: () => { kinds.invalidate(); patterns.invalidate(); } });
  const daily = new Daily({ history, kinds, patterns, experiments, secret: DEMO_SECRET, clock });
  patterns.notedOf = (kindId, rev) => daily.notedFor(kindId, rev);
  const cards = new Cards({ history, fingerprintOf: (sid, o) => fpOf(sid, o), experimentOf: sid => experiments.experimentOf(sid), clock });

  store.transaction(() => {
    for (const p of Object.keys(PROJECTS)) store.collection('projects').put({ _id: keyOf(p), name: PROJECTS[p].name, aliases: {}, firstSeen: now - WEEKS * WEEK, lastSeen: now });
    store.collection('kinds').put({ _id: loginId, t: login.length ? login[0].t : now, rev: 1, changedAt: login.length ? login[0].t : now, members: login.slice(0, 200).map(x => ({ s: x.sid, t: x.t, p: keyOf('a') })), rules: [], formerRules: [], projects: [keyOf('a')] });
  });
  // il rigioco: le sessioni in ordine di tempo, ognuna con l'orologio della sua fine; i giri del report quando servono
  const exp1 = idOf('exp1'), exp2 = idOf('exp2');
  const lastOf = n => list.filter(x => x.exp === n).slice(-1)[0];
  const last1 = lastOf(1), last2 = lastOf(2);
  const out = { kinds: 0, lines: 0, experiments: 0 };
  for (const x of list) {
    fake = x.end + HOUR; // l'impronta si calcola a fine sessione
    const fp = fingerprintOf(x.s);
    const mk = x.exp === 1 ? markerHash(DEMO_SECRET, 'claude-md-test', x.variant) : null;
    const doc = { _id: x.sid, project: keyOf(x.project), t: x.t, ...CS.toDoc(fp, { at: fake, mk }) };
    store.collection('fingerprints').put(doc);
    if (x.exp === 2) {
      const r = experiments.apply({ op: 'tag', id: exp2, sid: x.sid, variant: idOf(x.variant === 'base' ? 'exp2-base' : 'exp2-criteri') });
      if (!r.ok) throw new Error('demo: corsa non messa (' + r.reason + ')');
    }
    kinds.invalidate(); patterns.invalidate(); experiments.invalidate();
    if (x.kind) await daily.sweepKinds(fake, out);
    if (x === last1 || x === last2) await daily.sweepExperiments(fake, out, true);
  }
  fake = null;
  kinds.invalidate(); patterns.invalidate(); experiments.invalidate(); cards.invalidate();
  // l'archivio della demo: le stesse sessioni, con i titoli (solo in memoria, come quelli che l'archivio vero legge dai
  // transcript). demo: true, perché la pagina non offra quello che una sessione finta non ha (replay, cartella, report)
  const rows = list.slice().reverse().map(x => {
    const fp = x.s;
    return { key: 'demo:' + x.sid, id: x.sid, start: x.t, end: x.end, project: PROJECTS[x.project].name, cwd: PROJECTS[x.project].cwd, title: x.title,
      kind: 'cli', subagents: (fp.loop.verifier ? 1 : 0) + fp.loop.explore, workflows: 0, live: false, demo: true };
  });
  return {
    store, history, kinds, patterns, experiments, cards, daily, rows, sids,
    fingerprintOf: fpOf,
    has: sid => sids.has(sid),
    // i nomi per le righe del report (come dailyNames di index.js, dal mondo della demo)
    names: () => {
      let src = new Map();
      try { src = new Map(kinds.kinds().map(k => [k.id, k.source])); } catch {}
      return {
        kind: id => kinds.nameOf(id),
        kindSource: id => src.get(id) || null,
        project: key => { try { const p = store.collection('projects').get(key); return p && typeof p.name === 'string' ? p.name : null; } catch { return null; } },
        experiment: id => { const d = experiments.defs[id]; return d ? { name: d.name, variants: Object.fromEntries(d.variants.map(vv => [vv.id, vv.name])) } : null; },
        changed: (id, rev) => kinds.changedSince(id, rev),
      };
    },
    seeded: { sessions: list.length, runs: list.filter(x => x.exp).length, lines: out.lines, experiments: [exp1, exp2], kinds: { label: loginId } },
  };
}

module.exports = { buildCompareDemo, fingerprintOf, plan, DEMO_SECRET, SID_PREFIX, PROJECTS, PLANNED };
