#!/usr/bin/env node
'use strict';
// Prove del confronto di due sessioni (2.21, K4 di docs/plans/2.21-session-comparison.md): compare/diff.js su impronte
// scritte a mano (ogni caratteristica, il "non misurato" che non è mai un cambiamento, gli hash mai in uscita, le stime
// confrontate come si mostrano, gli esiti con la differenza, la frase di lettura: i tipi diversi per primi, mai "causa"
// né "meglio") e su tutte le coppie di impronte vere delle fixture (nessun errore, nessun hash, in italiano e in inglese).
// L'API (apiTests) gira sul motore della prova di fumo: protezioni, ingressi, calcolo a richiesta, skipped, old, missing.
// Si possono lanciare anche da sole (solo la prima parte). Scrivono solo in cartelle temporanee loro.

const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const D = req('compare/diff');
const F = req('compare/fingerprint');
const S = req('compare/session');
const i18n = require(path.join(ROOT, 'src', 'i18n'));

const j = v => JSON.stringify(v);
const HASH_RE = /[0-9a-f]{16}/;
// le parole che una lettura prudente non dice mai (anche dentro altre parole: "causato", "migliore", "because")
const FORBIDDEN = /caus|megli|miglior|peggi|better|worse|because|proves?\b|dimostr/i;
const M = 'measured', Dv = 'derived', E = 'estimated';
const f = (value, label = M, extra = {}) => ({ value, label, ...extra });
const none = reason => ({ value: null, label: null, reason });

// un'impronta completa, scritta a mano (le forme sono quelle di compare/store.js)
function base() {
  return {
    version: F.VERSION, source: 'code',
    prompt: {
      P1: f({ typed: 3, queued: 0 }), P2: f({ chars: 900, tokens: 220 }, E, { labels: { chars: M, tokens: E } }),
      P3: f({ headings: 2, lists: 5, fences: 1, refs: 2 }, E, { labels: { headings: Dv, lists: Dv, fences: Dv, refs: E } }),
      P4: f({ count: 3, flag: true }, E), P5: f('it', E), P6: f(1, E), P7: f({ asked: 1, answered: 1, exitPlan: 0 }), P8: f(0),
      P9: f('aaaaaaaaaaaaaaa1', Dv), P10: f({ human: 3, peer: 0, task_notification: 0, scheduled: 0, auto_continuation: 0, host_synthetic: 0, sdk: 0, other: 0 }),
    },
    context: {
      C1: f({ mean: 12889, max: 14000, share: 0.62 }, E),
      C2: f([{ path: 'CLAUDE.md', role: 'project', pathHash: 'bbbbbbbbbbbbbbb1', chars: 4000, lines: 120, hash: 'ccccccccccccccc1', sends: 4 },
        { path: null, role: 'user', pathHash: 'bbbbbbbbbbbbbbb2', chars: 300, lines: 10, hash: 'ccccccccccccccc2', sends: 4 }]),
      C3: f({ calls: 2, by: { 'tdd': 2 }, listingChars: 3100 }), C4: f({ share: 0.31, tokens: { Read: 9000 } }, E), C5: f({ per100Calls: 9220, perBlock: 44 }, E),
      C6: f({ count: 1, auto: 1, manual: 0, meanPreTokens: 150000 }), C7: f({ max: 0.71, p90: 0.6, limit: 'inferred' }, E),
      C8: f({ fixed: 0.62, memory: 0.05, 'tool-results': 0.31, 'your-prompt': 0.02 }, E), C9: f(0.2), C10: f({ cacheReadRate: 0.9, shapes: 2, cwAfterChange: 30000, deferredLoaded: 3 }),
      // K7: il peso degli strati (la prima chiamata del capo, poi le somme della sessione)
      C11: f({ calls: 40, fixed0: 12000, memory0: 1100, fixedChars0: 36000, servers0: { github: 4600 }, fixedGrowth: 800,
        carried: { fixed: 520000, memory: 44000, toolResults: 260000, prompt: 9000, other: 70000 }, inputTotal: 903000, produced: { toolResults: 30000, prompt: 900 },
        costBy: { fixed: 0.4, memory: 0.03, toolResults: 0.9, prompt: 0.02, other: 0.15, output: 1.0 } }, E, { labels: { calls: M, fixed0: E, memory0: E, fixedChars0: M, servers0: E, fixedGrowth: E, carried: E, inputTotal: M, produced: E, costBy: E } }),
    },
    harness: {
      H1: f({ models: { 'lead:claude-opus-5-5': 40, 'verifier:claude-sonnet-5': 6 }, effort: { lead: 'high' } }),
      H2: f({ last: 'auto', changes: 0, default: 'auto' }, E, { labels: { last: M, changes: Dv, default: E } }),
      H3: f({ tools: { github: 12 }, deferred: { github: 10 }, hmac: { github: 'ddddddddddddddd1' }, unloaded: 0 }),
      H4: f({ handlers: { PreToolUse: 1 }, hmac: { PreToolUse: 'eeeeeeeeeeeeeee1' }, ours: true, ran: 10, failed: 0, stopped: 0 }, E),
      H5: f({ agents: ['verifier'], agentsMore: 0, skills: ['tdd'], skillsMore: 0, hmac: { 'agent:verifier': 'fffffffffffffff1', 'skill:tdd': 'fffffffffffffff2' } }, E),
      H6: f({ available: { test: true, lint: true, typecheck: false, build: false, format: false }, runner: 'npm', ran: { test: 3, lint: 0, typecheck: 0, build: 0, format: 0 } }, E),
      H7: none('not-watched'), H8: f({ version: '2.1.335', entrypoint: 'claude-desktop' }), H9: f({ used: [], defined: [], enabled: [], other: 0 }, E),
      H10: f({ source: { config: 4 }, reason: { rule: 4 }, subagents: 0 }),
    },
    loop: {
      L1: f({ kind: 'interactive', certainty: 'high' }, Dv), L2: f({ messages: 3, actions: 60, perMessage: 20 }, Dv),
      L3: f({ count: 2, parallel: 1, forks: 0, teams: 0, roles: { verifier: 1, review: 0, implement: 1, explore: 0, other: 0 }, types: ['verifier', 'general-purpose'], typesMore: 0 }, E),
      L4: f({ plan: true, read: true, edited: true, ticked: 3, open: 1, pathHash: '9999999999999991', board: false }, E),
      L5: f({ turnsEnded: 4, fixCycles: 1 }, Dv), L6: f('finished', Dv), L7: f(0),
    },
    outcomes: {
      O1: f({ todosDone: 0, releases: 1, boxesTicked: 3 }, Dv), O2: f('yes', Dv), O3: f({ wallMs: 40 * 60000, activeMs: 30 * 60000, costUSD: 2.5, source: 'cost-state', subscription: false }, M),
      O4: f({ answered: 2, userRejected: 0, corrections: 1, answers: 1, interruptions: 0, total: 4 }, E), O5: f({ per100: 5, byGroup: {} }), O6: f({ loops: 0, stuck: 0, flaky: 0 }, E),
      O7: f(1, E), O8: f({ bad: 1, total: 6 }, E), O9: f({ files3: 1, maxEdits: 4, reverts: 0 }, E), O10: none('not-watched'), O11: f({ per100: 0, errors: 0, calls: 40 }),
    },
    harnessHash: { hash: '1234567890abcdef', elements: { H1: '1234567890abcde1' } },
    errors: {},
  };
}
const clone = v => JSON.parse(j(v));
// tutte le stringhe da 16 cifre esadecimali dentro un'impronta (gli hash)
function hashesOf(v, out = new Set()) {
  if (typeof v === 'string') { if (/^[0-9a-f]{16}$/.test(v)) out.add(v); }
  else if (Array.isArray(v)) v.forEach(x => hashesOf(x, out));
  else if (v && typeof v === 'object') for (const x of Object.values(v)) hashesOf(x, out);
  return out;
}
const lines = (out, layer) => out.layers[layer].lines.map(l => l.text);
const allText = out => j(out);
function both(fn) { const r = {}; for (const lang of ['it', 'en']) r[lang] = i18n.withLang(lang, fn); return r; }

function run(ok) {
  console.log('confronto di due sessioni: compare/diff.js');
  const A = base();
  // la tabella preparazione / andamento copre ogni parte del catalogo
  {
    const missing = [], bad = [];
    for (const layer of D.LAYERS) for (const id of D.IDS[layer]) {
      const parts = D.partsOf(id);
      if (!parts.length) missing.push(id);
      for (const p of parts) { const n = D.NATURE[p === null ? id : id + '.' + p]; if (!n) missing.push(p === null ? id : id + '.' + p); else if (!['setup', 'behaviour', 'setup-if-defined', 'setup-if-at-start', 'setup-if-existed'].includes(n)) bad.push(id + '.' + p); }
    }
    const extra = Object.keys(D.NATURE).filter(k => { const [id, p] = k.split('.'); return !D.partsOf(id).includes(p === undefined ? null : p); });
    ok(!missing.length && !bad.length && !extra.length, `NATURE: ogni parte delle ${D.LAYERS.reduce((n, l) => n + D.IDS[l].length, 0)} caratteristiche è preparazione o andamento, nessuna di troppo (mancano ${j(missing)}, fuori catalogo ${j(extra)})`);
    ok(D.natureOf('L3', 'verifier', { verifierDefined: true }) === 'setup' && D.natureOf('L3', 'verifier', {}) === 'behaviour' && D.natureOf('H4', 'ran') === 'behaviour' && D.natureOf('H4', 'handlers') === 'setup',
      'NATURE: il verificatore è preparazione solo se è definito (H5); gli hook partiti sono andamento, quelli configurati preparazione');
  }
  // la tabella intera, scritta qui (CMP-COMPARE-2): ogni cambio di natura è un cambio visibile di questa prova.
  // K7 (CMP-STAT-26): C1.mean e C1.max passano all'andamento (mescolano i sottoagenti lanciati e gli strumenti caricati
  // durante); la parte fissa della preparazione è C11.fixed0, la prima chiamata del capo, con C11.memory0.
  // CMP-REAL-2: H3.tools e H3.toolList passano all'andamento (seguono gli strumenti differiti caricati)
  {
    const SNAP = {
      setup: 'P2.chars P2.tokens P3.headings P3.lists P3.fences P3.refs P4.flag P4.count P5 P9 C3.listingChars C11.fixed0 C11.memory0 H1.models H1.effort H2.default H3.servers H3.unloaded H4.handlers H4.commands H4.ours H5.agents H5.skills H5.agentFile H5.skillFile H6.available H6.runner H7.feedback H7.guard H8.version H8.entrypoint H9.defined H9.enabled L1.kind',
      behaviour: 'P1.typed P1.queued P6 P7.asked P7.answered P7.exitPlan P8 P10 C1.mean C1.max C1.share C3.calls C3.by C4.share C5.per100Calls C5.perBlock C6.count C6.auto C6.manual C6.meanPreTokens C7.max C7.p90 C7.limit C8 C9 C10.cacheReadRate C10.shapes C10.cwAfterChange C10.deferredLoaded C11.fixedGrowth C11.carried C11.produced C11.costBy H2.last H2.changes H3.tools H3.toolList H4.ran H4.failed H4.stopped H6.ran H9.used H9.other H10.source H10.subagents L1.certainty L2.actions L2.perMessage L3.count L3.parallel L3.forks L3.teams L3.roles L3.types L4.board L4.ticked L4.open L5.turnsEnded L5.fixCycles L6 L7',
      'setup-if-at-start': 'C2.file',
      'setup-if-defined': 'L3.verifier',
      'setup-if-existed': 'L4.plan L4.pathHash',
    };
    const want = {};
    for (const [n, keys] of Object.entries(SNAP)) for (const k of keys.split(' ')) want[k] = n;
    const diffs = [...new Set([...Object.keys(want), ...Object.keys(D.NATURE)])].filter(k => want[k] !== D.NATURE[k]).map(k => `${k}: ${want[k]} → ${D.NATURE[k]}`);
    ok(!diffs.length && Object.keys(want).length === Object.keys(D.NATURE).length, `NATURE: la tabella intera è quella scritta qui (${j(diffs)})`);
  }
  // le differenze che sembrano preparazione ma sono andamento (CMP-COMPARE-2): da sole non cambiano nessun livello
  {
    const alone = (what, edit, layer) => {
      const B = clone(A); edit(B);
      const d = D.diff(A, B);
      const ch = d.layers[layer].changes;
      ok(ch.length > 0 && ch.every(c => c.nature === 'behaviour') && !d.reading.changed.includes(layer) && d.layers[layer].setup.changed.length === 0,
        `NATURE: ${what} da sola è andamento, il livello non cambia (${j(ch.map(c => c.id + '.' + c.part + ':' + c.nature))}, ${j(d.reading.changed)})`);
    };
    alone('la lavagna (L4.board, TodoWrite usato)', B => { B.loop.L4.value.board = true; }, 'loop');
    alone('i nomi di skill di plugin visti (H9.other)', B => { B.harness.H9.value.other = 3; }, 'harness');
    alone('il riempimento massimo (C7.max)', B => { B.context.C7.value.max = 0.95; }, 'context');
    alone('un CLAUDE.md annidato solo in B (C2, sottocartella)', B => { B.context.C2.value.push({ path: 'src/api/CLAUDE.md', role: 'project', pathHash: null, chars: 900, lines: 30, hash: 'ccccccccccccccc5', sends: 1 }); }, 'context');
    alone('un file del progetto solo hash, solo in B (C2: non si sa dove sta)', B => { B.context.C2.value.push({ path: null, role: 'project', pathHash: 'bbbbbbbbbbbbbbb7', chars: 900, lines: 30, hash: 'ccccccccccccccc6', sends: 1 }); }, 'context');
    alone('un piano a caselle scritto dall\'agente solo in B (L4.plan)', B => { A.loop.L4.value = { plan: false, read: false, edited: false, ticked: 0, open: null, pathHash: null, board: false }; Object.assign(B.loop.L4.value, { plan: true, read: false, edited: true }); }, 'loop');
    A.loop.L4.value = base().loop.L4.value;
    const setupOne = (what, edit, layer, part) => {
      const B = clone(A); edit(B);
      const d = D.diff(A, B);
      ok(d.layers[layer].changes.some(c => c.part === part && c.nature === 'setup') && d.reading.changed.includes(layer), `NATURE: ${what} è preparazione (${j(d.layers[layer].changes.map(c => c.id + '.' + c.part + ':' + c.nature))})`);
    };
    setupOne('un CLAUDE.md nella radice solo in B', B => { B.context.C2.value = B.context.C2.value.filter(m => m.path !== 'CLAUDE.md'); }, 'context', 'file');
    setupOne('un CLAUDE.md annidato con lo stesso percorso e un contenuto diverso', B => { A.context.C2.value.push({ path: 'src/CLAUDE.md', role: 'project', pathHash: null, chars: 9, lines: 3, hash: 'ccccccccccccccc3', sends: 1 }); B.context.C2.value.push({ path: 'src/CLAUDE.md', role: 'project', pathHash: null, chars: 9, lines: 4, hash: 'ccccccccccccccc4', sends: 1 }); }, 'context', 'file');
    A.context.C2.value = base().context.C2.value;
    setupOne('un file dell\'utente solo in A', B => { B.context.C2.value = B.context.C2.value.filter(m => m.role !== 'user'); }, 'context', 'file');
    const A2 = clone(A);
    A2.loop.L4.value = { plan: false, read: false, edited: false, ticked: 0, open: null, pathHash: null, board: false };
    const B2 = clone(A); Object.assign(B2.loop.L4.value, { plan: true, read: true, edited: false });
    const d2 = D.diff(A2, B2);
    ok(d2.layers.loop.changes.some(c => c.part === 'plan' && c.nature === 'setup') && d2.reading.changed.includes('loop'), `NATURE: un piano che c'era già (letto, mai modificato) solo in B è preparazione (${j(d2.layers.loop.changes.map(c => c.part + ':' + c.nature))})`);
    ok(D.planExisted(B2, B2) && !D.planExisted(A, A) && !D.planExisted(A2, A2) && !D.planExisted(B2, A),
      'planExisted: solo se ogni parte con un piano lo ha letto e mai modificato (e almeno una ce l\'ha)');
    ok(D.atStart({ path: 'CLAUDE.md' }) && D.atStart({ path: '.claude/CLAUDE.md' }) && D.atStart({ path: 'CLAUDE.local.md' }) && D.atStart({ role: 'user' }) && D.atStart({ role: 'auto-memory' }) &&
      !D.atStart({ path: 'docs/CLAUDE.md' }) && !D.atStart({ role: 'project' }) && !D.atStart({ role: 'unknown' }) && !D.atStart({ role: 'project-local' }),
      'atStart: radice del progetto e fuori dal progetto sì; sottocartelle e file senza percorso no');
  }
  {
    // un tipo "stessa prima richiesta" senza nome (K10): la frase lo dice una volta, con il progetto, senza
    // "stesso tipo di lavoro: stessa prima richiesta"
    const o = { kind: 'same', kindName: 'Stessa prima richiesta · officina-web', kindFirst: 'officina-web' };
    const it = i18n.withLang('it', () => D.kindSentence(o)), en = i18n.withLang('en', () => D.kindSentence(o));
    const named = i18n.withLang('en', () => D.kindSentence({ kind: 'same', kindName: 'Login' }));
    ok(it === 'Stessa prima richiesta in officina-web.' && en === 'Same first prompt in officina-web.' && named === 'Same kind of task: Login.' && !/tipo di lavoro/.test(it) && !/kind of task/.test(en),
      `frase del tipo: «${it}» / «${en}»; con un nome «${named}»`);
  }
  {
    const d = D.diff(A, clone(A));
    const out = i18n.withLang('it', () => D.describe(d, { kind: 'same', kindName: 'Rifattorizzazioni' }));
    ok(D.LAYERS.every(l => out.layers[l].lines.length === 0 && out.layers[l].changed === 0 && out.layers[l].status === 'same') && j(d.reading.changed) === '[]' && out.layers.harness.unmeasured === 0 && out.layers.harness.neither === 1,
      `diff: due impronte uguali → nessuna riga, nessun livello diverso; H7 che manca da tutte e due non si conta (${j(d.reading)})`);
    ok(out.reading.sentences[0] === 'Stesso tipo di lavoro: Rifattorizzazioni.' && /La preparazione sembra la stessa/.test(out.reading.sentences[1]) && /anche durante il lavoro non differisce niente/.test(out.reading.sentences[1]) && /dal compito, dal caso o da quello che Platypus non misura/.test(out.reading.sentences[2]),
      `lettura: stesso tipo, con il nome; la preparazione sembra la stessa; "il compito, il caso, quello che Platypus non misura" (${j(out.reading.sentences)})`);
    ok(out.outcomes.every(o => /^0( min|,00 \$| punti| ogni 100 chiamate)?$/.test(o.diff) || o.diff === 'uguale') && out.outcomes.find(o => o.id === 'O2').diff === 'uguale' && !out.outcomes.some(o => o.id === 'O10') && j(out.neither) === '["paure mancate"]',
      `esiti: due impronte uguali → differenza 0 senza segno (o "uguale"); un esito che manca da tutte e due (O10) si dice in una riga a parte (${j(out.outcomes.map(o => o.diff))})`);
  }
  // gli esempi del piano, uno per livello: tutti di preparazione
  {
    const B = clone(A);
    B.context.C2.value[0] = { ...B.context.C2.value[0], lines: 158, chars: 5200, hash: 'ccccccccccccccc9' };
    B.harness.H1.value.models = { 'lead:claude-sonnet-5': 38, 'verifier:claude-sonnet-5': 6 };
    B.loop.L3.value.roles.verifier = 0; B.loop.L3.value.types = ['general-purpose'];
    B.prompt.P4.value = { count: 0, flag: false };
    const d = D.diff(A, B);
    const it = i18n.withLang('it', () => D.describe(d, { kind: 'same', kindName: 'X' }));
    const en = i18n.withLang('en', () => D.describe(d, { kind: 'same', kindName: 'X' }));
    const setup = (o, l) => o.layers[l].setupLines.map(x => x.text);
    ok(setup(it, 'context').includes('file di memoria CLAUDE.md: diverso, in B +38 righe') && setup(en, 'context').includes('memory file CLAUDE.md: different, in B +38 lines'),
      `C2: "file di memoria CLAUDE.md: diverso, in B +38 righe" (${j(setup(en, 'context'))})`);
    ok(setup(it, 'harness').includes('modello del capo: claude-opus-5-5 → claude-sonnet-5') && setup(en, 'harness').includes('model of the lead: claude-opus-5-5 → claude-sonnet-5'),
      `H1: "modello del capo: opus → sonnet"; il numero di chiamate non conta (${j(setup(it, 'harness'))})`);
    ok(setup(it, 'loop').includes('verificatore: presente → assente') && setup(en, 'loop').includes('verifier: present → absent'), `L3: il verificatore definito in H5 → "presente / assente" è preparazione (${j(setup(en, 'loop'))})`);
    ok(setup(it, 'prompt').includes('prima richiesta: criteri di accettazione: sì → no') && setup(en, 'prompt').includes('first prompt: acceptance criteria: yes → no'), `P4: "criteri di accettazione sì / no" (${j(setup(en, 'prompt'))})`);
    const sIt = it.reading.sentences.join(' '), sEn = en.reading.sentences.join(' ');
    ok(j(d.reading.changed) === j(['prompt', 'context', 'harness', 'loop']) && sIt.includes('Le due sessioni differiscono in quello che era stato preparato prima: nel prompt, nel contesto, nell\'harness e nel loop.') &&
      sIt.includes('Con due sessioni non si può dire se questi cambiamenti abbiano a che fare con la differenza negli esiti, né quale: contano anche il compito, il caso e quello che Platypus non misura.') &&
      sEn.includes('With two sessions it cannot be said whether these changes have anything to do with the difference in outcomes, let alone which one: the task, chance and what Platypus does not measure count too.'),
      `lettura: "differiscono in quello che era stato preparato prima", e "non si può dire se questi cambiamenti abbiano a che fare… né quale" (${sEn})`);
    ok(it.layers.context.setupLines.find(l => /CLAUDE\.md/.test(l.text)).letter === 'M' && it.layers.prompt.setupLines.find(l => /criteri/.test(l.text)).letter === 'S' && en.layers.prompt.setupLines.find(l => /acceptance/.test(l.text)).letter === 'E' &&
      en.layers.prompt.setupLines.find(l => /acceptance/.test(l.text)).labelText === 'estimated' && it.legend === 'M misurato · D derivato · S stimato' && en.legend === 'M measured · D derived · E estimated',
      `etichette: una lettera per riga (M, D, S in italiano; M, D, E in inglese) e la legenda (${it.legend} / ${en.legend})`);
    ok(en.layers.harness.setupLines.every(l => l.nature === 'setup') && it.layers.harness.setupLines.some(l => l.help && /ragiona/.test(l.help)), 'righe: ogni riga di preparazione è segnata setup; H1 ha la sua spiegazione (effort)');
  }
  // la stessa preparazione, solo l'andamento diverso (il caso 1 dello statistico): niente livelli diversi
  {
    const B = clone(A);
    B.prompt.P1.value.typed = 4; B.prompt.P10.value.human = 4; B.prompt.P6.value = 2; B.prompt.P8.value = 1;
    B.context.C1.value.mean = 13100; B.context.C1.value.share = 0.5; B.context.C10.value.cacheReadRate = 0.88; B.context.C8.value.fixed = 0.5; B.context.C8.value['tool-results'] = 0.33;
    B.harness.H4.value.ran = 12; B.harness.H6.value.ran.test = 4; B.harness.H10.value.source.config = 5; B.harness.H10.value.reason.rule = 5;
    B.loop.L2.value.actions = 66; B.loop.L2.value.perMessage = 16.5; B.loop.L5.value.turnsEnded = 5; B.loop.L4.value.ticked = 4;
    const d = D.diff(A, B);
    const it = i18n.withLang('it', () => D.describe(d, { kind: 'same', kindName: 'X' })), en = i18n.withLang('en', () => D.describe(d, { kind: 'same', kindName: 'X' }));
    const beh = D.LAYERS.flatMap(l => it.layers[l].behaviourLines.map(x => x.text));
    ok(j(d.reading.changed) === '[]' && j(d.reading.same) === j(D.LAYERS) && D.LAYERS.every(l => it.layers[l].setupLines.length === 0) && beh.length >= 8 && d.reading.behaviourChanges >= 8,
      `andamento: la stessa preparazione e un'altra corsa (messaggi, correzioni, cache, hook partiti, azioni) → nessun livello diverso, ${beh.length} righe "è andato diversamente" (${j(d.reading)})`);
    ok(it.reading.sentences[1] === 'La preparazione sembra la stessa, in quello che Platypus misura; le due sessioni sono andate diversamente durante il lavoro.' &&
      en.reading.sentences[1] === 'The setup looks the same, in what Platypus measures; the two sessions went differently during the work.', `lettura: "la preparazione sembra la stessa… sono andate diversamente durante il lavoro" (${en.reading.sentences[1]})`);
    ok(!beh.some(t => /^ingresso: parte fissa/.test(t)) && !beh.some(t => /^turni che vengono da la persona/.test(t)) && !it.layers.harness.lines.some(l => /per regola/.test(l.text)) && beh.some(t => /^parte fissa sull'ingresso/.test(t)),
      `una cosa sola, una riga sola: C8 "parte fissa" (= C1.share), P10 "la persona" (= P1), H10 il perché (= chi) non si ripetono (${j(beh)})`);
    ok(beh.includes('correzioni probabili: 1 → 2 (+1)') && beh.includes('interruzioni: 0 → 1 (+1)') && !D.LAYERS.some(l => it.layers[l].setupLines.some(x => /correzioni|interruzioni/.test(x.text))), 'P6 e P8 (correzioni, interruzioni) solo come andamento');
    // una differenza di andamento alla volta non fa mai un livello diverso
    const flips = [b => { b.prompt.P1.value.typed = 4; }, b => { b.prompt.P8.value = 1; }, b => { b.prompt.P7.value.asked = 2; }, b => { b.context.C10.value.cacheReadRate = 0.894; }, b => { b.context.C9.value = 0.21; },
      b => { b.context.C6.value.count = 2; b.context.C6.value.auto = 2; }, b => { b.harness.H4.value.ran = 11; }, b => { b.harness.H6.value.ran.test = 4; }, b => { b.harness.H2.value.changes = 1; },
      b => { b.loop.L2.value.actions = 61; }, b => { b.loop.L6.value = 'interrupted'; }, b => { b.loop.L5.value.turnsEnded = 5; }];
    const flipped = flips.filter(fn => { const b = clone(A); fn(b); return D.diff(A, b).reading.changed.length > 0; });
    ok(!flipped.length, `andamento: ${flips.length} differenze di andamento da sole (P1, P7, P8, C6, C9, C10, H2, H4, H6, L2, L5, L6) → nessun livello diverso (${flipped.length} lo cambiano)`);
  }
  // la frase con una differenza sola, e con un livello senza differenze: mai "escluso"
  {
    const one = clone(A); one.harness.H2.value.default = 'plan';
    const t1 = i18n.withLang('it', () => D.describe(D.diff(A, one)).reading.sentences.join(' '));
    ok(t1.includes('Le due sessioni differiscono in quello che era stato preparato prima: nell\'harness.') && t1.includes('Nel prompt, nel contesto e nel loop non differisce niente di quello che Platypus misura.') &&
      /se questa differenza abbia a che fare con la differenza negli esiti: contano anche il compito, il caso/.test(t1), `lettura: una differenza sola, al singolare; gli altri livelli "non differisce niente di quello che Platypus misura" (${t1})`);
    const B = clone(A); B.harness.H2.value.default = 'plan'; B.loop.L6.value = 'interrupted';
    const en = i18n.withLang('en', () => D.describe(D.diff(A, B), { kind: 'same', kindName: 'X' })).reading.sentences.join(' ');
    ok(en.includes('The two sessions differ in what was set up before: in the harness.') && en.includes('During the work 1 measured thing also went differently.'), `lettura: l'andamento si conta a parte, dopo (${en})`);
  }
  // un livello con troppo poco da confrontare (sparse.js dello statistico): mai "uguale"
  {
    const B = clone(A);
    for (const id of ['P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10']) B.prompt[id] = none('no-source');
    B.harness.H1.value.models = { 'lead:claude-sonnet-5': 40 };
    const d = D.diff(A, B);
    const it = i18n.withLang('it', () => D.describe(d, { kind: 'same', kindName: 'K' }));
    ok(it.layers.prompt.status === 'unmeasured' && !d.reading.same.includes('prompt') && it.reading.sentences.some(s => s === 'Nel prompt mancano i dati: non si può confrontare.'), `troppo poco: il prompt con solo P1 confrontabile (andamento) → "mancano i dati", non "uguale" (${j(it.reading.sentences)})`);
    const T = clone(A); for (const id of ['P2', 'P3', 'P4']) T.prompt[id] = none('no-source');
    const t = i18n.withLang('it', () => D.describe(D.diff(A, T)));
    ok(t.layers.prompt.status === 'thin' && t.layers.prompt.compared === 2 && t.layers.prompt.total === 5 && t.reading.sentences.includes('Nel prompt ci sono troppo pochi dati per confrontare la preparazione.'),
      `troppo poco: 2 su 5 caratteristiche di preparazione confrontate (meno della metà) → "troppo pochi dati" (${t.layers.prompt.compared}/${t.layers.prompt.total})`);
  }
  // i tipi di lavoro e i progetti, per primi
  {
    const d = D.diff(A, clone(A));
    const diffIt = i18n.withLang('it', () => D.describe(d, { kind: 'different', kindNames: { a: 'Dashboard MES', b: 'Security review' } })).reading.sentences;
    const diffEn = i18n.withLang('en', () => D.describe(d, { kind: 'different', kindNames: { a: 'Dashboard MES', b: 'Security review' } })).reading.sentences;
    const two = i18n.withLang('it', () => D.describe(d, { kind: 'unknown', projects: { a: 'platypus', b: 'officina-web', same: false } })).reading.sentences;
    const twoEn = i18n.withLang('en', () => D.describe(d, { kind: 'unknown', projects: { a: 'platypus', b: 'officina-web', same: false } })).reading.sentences;
    const unk = i18n.withLang('en', () => D.describe(d, { kind: 'unknown', projects: { a: 'p', b: 'p', same: true } })).reading.sentences;
    ok(diffIt[0] === 'Tipi di lavoro diversi (Dashboard MES · Security review): il confronto mescola il lavoro con il modo in cui è stato fatto.' && diffEn[0] === 'Different kinds of task (Dashboard MES · Security review): the comparison mixes the task with the way it was done.',
      'lettura: tipi diversi detto per primo, con i due nomi');
    ok(two[0] === 'Due progetti diversi (platypus, officina-web) e nessun tipo di lavoro in comune: il confronto mescola il compito con il modo in cui è stato fatto.' && twoEn[0] === 'Two different projects (platypus, officina-web) and no kind of task in common: the comparison mixes the task with the way it was done.' && /does not know whether/.test(unk[0]),
      'lettura: due progetti senza un tipo in comune lo dice con i nomi; stesso progetto senza tipo, "Platypus non sa"');
    ok(D.kindRelation({ id: 'a1', rev: 1 }, { id: 'a1', rev: 2 }) === 'same' && D.kindRelation({ id: 'a1' }, { id: 'b2' }) === 'different' && D.kindRelation({ id: null }, { id: 'b2' }) === 'unknown' && D.kindRelation(null, null) === 'unknown',
      'kindRelation: stesso id → same (rev a parte), id diversi → different, un lato senza tipo → unknown');
  }
  // una caratteristica che manca da una parte non è un cambiamento
  {
    const B = clone(A);
    B.harness.H7 = f({ feedback: { loop: 'on' }, guard: 'auto' });
    B.prompt.P9 = none('too-short');
    B.context.C2 = none('no-source');
    const d = D.diff(A, B);
    const it = i18n.withLang('it', () => D.describe(d, {}));
    ok(it.layers.harness.lines.length === 0 && it.layers.prompt.lines.length === 0 && it.layers.context.lines.length === 0 && j(d.reading.changed) === '[]',
      `non misurato: H7 solo in B, P9 troppo corta, C2 senza fonte → nessuna differenza (${j(d.reading)})`);
    const nm = [...it.layers.harness.notMeasured, ...it.layers.prompt.notMeasured, ...it.layers.context.notMeasured].map(n => n.text);
    ok(nm.includes('feedback e guardia di Platypus: non misurato in A · Platypus non ha seguito questa sessione dal vivo') && nm.includes('testo della prima richiesta: non misurato in B · la prima richiesta è troppo corta') && nm.some(t => /^file di memoria: non misurato in B/.test(t)),
      `non misurato: una riga a parte con il motivo, il lato e il nome (${j(nm)})`);
    ok(it.layers.harness.unmeasured === 1 && it.layers.prompt.unmeasured === 1 && it.layers.harness.same === 8 && it.layers.harness.compared === 8 && it.layers.harness.total === 9,
      `non misurato: contato a parte, mai tra le uguali né tra le diverse (harness ${it.layers.harness.compared} su ${it.layers.harness.total} confrontate)`);
    const P = clone(A); delete P.harness.H2.value.default; delete P.harness.H2.labels.default;
    const dp = i18n.withLang('en', () => D.describe(D.diff(A, P)));
    ok(dp.layers.harness.lines.length === 0 && dp.layers.harness.notMeasured.some(n => /^default permission mode: not measured in B/.test(n.text)), 'una sotto-chiave che manca da una parte (H2 default) è "non misurata", non un cambiamento');
  }
  // gli hash: confrontati, mai mostrati
  {
    const B = clone(A);
    B.prompt.P9.value = 'aaaaaaaaaaaaaaa2';
    B.harness.H3.value.hmac.github = 'ddddddddddddddd2';
    B.harness.H4.value.hmac.PreToolUse = 'eeeeeeeeeeeeeee2';
    B.harness.H5.value.hmac['agent:verifier'] = 'fffffffffffffff9';
    B.loop.L4.value.pathHash = '9999999999999992';
    B.context.C2.value[1].hash = 'ccccccccccccccc8';
    B.harnessHash = { hash: 'fedcba0987654321', elements: { H1: 'fedcba098765432f' } };
    const d = D.diff(A, B);
    const out = both(() => D.describe(d, { kind: 'same', kindName: 'X' }));
    const hashes = new Set([...hashesOf(A), ...hashesOf(B)]);
    const txt = j(out) + j(d);
    ok(![...hashes].some(x => txt.includes(x)) && !HASH_RE.test(j(out)), `hash: ${hashes.size} hash nelle due impronte, nessuno nel confronto (né nelle strutture né nelle parole)`);
    const it = out.it;
    ok(lines(it, 'prompt').includes('testo della prima richiesta: diverso') && lines(it, 'harness').includes('server MCP github: stesso numero di strumenti, elenco diverso') &&
      lines(it, 'harness').includes('hook su PreToolUse: stesso numero di hook, comandi diversi') && lines(it, 'harness').includes('agente definito verifier: file diverso') &&
      lines(it, 'loop').includes('file del piano: diverso') && lines(it, 'context').includes('file di memoria fuori dal progetto (dell\'utente): diverso (stesse righe, testo diverso)'),
      `hash: solo "uguale / diverso" (P9, H3, H4, H5, L4, C2) (${j([...lines(it, 'prompt'), ...lines(it, 'harness')])})`);
  }
  // la tolleranza: i conteggi esatti, le stime da un 10% del più grande (CMP-STAT-10)
  {
    const at = (x, y, set) => { const a = clone(A), b = clone(A); set(a, x); set(b, y); return i18n.withLang('it', () => D.describe(D.diff(a, b))); };
    const mean = (fp, v) => { fp.context.C1.value.mean = v; };
    ok(at(12499, 12501, mean).layers.context.lines.length === 0 && at(10600, 11400, mean).layers.context.lines.length === 0 && at(10400, 10600, mean).layers.context.lines.length === 0,
      'stime: 12.499 e 12.501 uguali; 10.600 e 11.400 (7%) uguali, come 10.400 e 10.600: sotto il 10% del più grande non conta');
    const big = at(14000, 16000, (fp, v) => { fp.context.C11.value.fixed0 = v; }).layers.context.setupLines.map(l => l.text);
    ok(big.some(t => t.startsWith('parte fissa per chiamata all\'inizio, capo (token): ≈14.000 → ≈16.000 (+≈2.000); ')), `stime: 14.000 → 16.000 (12,5%) conta, con la differenza vera arrotondata e il separatore delle migliaia (${j(big)})`);
    const six = at(14000, 14600, (fp, v) => { fp.context.C11.value.fixed0 = v; }).layers.context.lines.length;
    const tok = i18n.withLang('it', () => D.describe(D.diff(A, (() => { const b = clone(A); b.prompt.P2.value = { chars: 901, tokens: 221 }; return b; })())));
    ok(six === 0 && j(tok.layers.prompt.lines.map(l => l.text)) === j(['lunghezza della prima richiesta (caratteri): 900 → 901 (+1)']), 'conteggi misurati esatti (+1 carattere si vede), token stimati no; 600 su 14.600 non conta');
    const share = at(0.6249, 0.6251, (fp, v) => { fp.context.C9.value = v; }).layers.context.lines.length;
    const share2 = at(0.615, 0.6449, (fp, v) => { fp.context.C9.value = v; }).layers.context.lines.map(l => l.text);
    ok(share === 0 && j(share2) === j(['ragionamento sull\'uscita: 62% → 64% (+3 punti)']), `quote misurate: 0,6249 e 0,6251 uguali; 61,5% → 64,5% "+3 punti" dalla differenza vera (${j(share2)})`);
    ok(D.sig2(12889) === 13000 && D.sig2(44) === 44 && D.sig2(0.0714) === 0.071 && D.sig2(0) === 0, 'sig2: due cifre significative');
  }
  // H3, H4, H5, H6, H7, L1, L6: le altre forme
  {
    const B = clone(A);
    B.harness.H3.value = { tools: { github: 15, jira: 4 }, deferred: { github: 10, jira: 0 }, hmac: { github: 'ddddddddddddddd3', jira: 'ddddddddddddddd4' }, unloaded: 1 };
    B.harness.H4.value = { handlers: { PreToolUse: 2, Stop: 1 }, hmac: { PreToolUse: 'eeeeeeeeeeeeeee3', Stop: 'eeeeeeeeeeeeeee4' }, ours: false, ran: 30, failed: 1, stopped: 0 };
    B.harness.H5.value = { agents: ['verifier', 'reviewer'], agentsMore: 0, skills: [], skillsMore: 0, hmac: { 'agent:verifier': 'fffffffffffffff1', 'agent:reviewer': 'fffffffffffffff5' } };
    B.harness.H6.value.available.test = false;
    B.harness.H1.value.effort = { lead: 'low' };
    B.loop.L1.value = { kind: 'scripted', certainty: 'high' };
    B.loop.L6.value = 'api-error';
    const it = i18n.withLang('it', () => D.describe(D.diff(A, B)));
    const H = it.layers.harness.setupLines.map(l => l.text), Hb = it.layers.harness.behaviourLines.map(l => l.text), L = it.layers.loop;
    // CMP-REAL-2: il numero di strumenti di un server segue i differiti caricati: va tra le righe dell'andamento
    ok(H.includes('server MCP: solo in B: jira') && Hb.includes('server MCP github: 12 → 15 strumenti') && !H.some(l => /strumenti$/.test(l)) && H.includes('server MCP configurati e non caricati: 0 → 1 (+1)'), `H3: server in più (preparazione), strumenti (andamento), non caricati (${j(H)} / ${j(Hb)})`);
    ok(H.includes('hook su PreToolUse: 1 → 2 (+1)') && H.includes('hook su Stop: 0 → 1 (+1)') && H.includes('hook di Platypus: sì → no') && Hb.includes('hook partiti: 10 → 30 (+20)') && Hb.includes('hook falliti: 0 → 1 (+1)'),
      'H4: hook configurati e di Platypus (preparazione); partiti e falliti (andamento)');
    ok(H.includes('agenti definiti: solo in B: reviewer') && H.includes('skill definite: solo in A: tdd') && H.includes('test disponibile nel progetto: sì → no') && H.includes('effort del capo: high → low'), 'H5, H6, H1: agenti e skill definiti, test disponibili, effort');
    ok(L.setupLines.map(l => l.text).includes('forma del lavoro: interattivo → da script') && L.behaviourLines.map(l => l.text).includes('come è finita: finita → errore dell\'API'), `L1 preparazione, L6 andamento, con le parole degli elenchi chiusi (${j(L.lines.map(l => l.text))})`);
  }
  // gli esiti
  {
    const B = clone(A);
    B.outcomes.O3.value = { wallMs: 95 * 60000, activeMs: 50 * 60000, costUSD: 1.75, source: 'cost-state', subscription: false };
    B.outcomes.O4.value = { ...A.outcomes.O4.value, total: 1, answered: 0 };
    B.outcomes.O2.value = 'no';
    B.outcomes.O8.value = { bad: 3, total: 9 };
    B.loop.L2.value.actions = 120;
    const d = D.diff(A, B);
    const it = i18n.withLang('it', () => D.describe(d)), en = i18n.withLang('en', () => D.describe(d));
    const row = (o, id, part) => o.outcomes.find(r => r.id === id && r.part === part);
    ok(row(it, 'O3', 'wallMs').a === '40 min' && row(it, 'O3', 'wallMs').b === '1 h 35' && row(it, 'O3', 'wallMs').diff === '+55 min' && row(en, 'O3', 'costUSD').diff === '−$0.75' && row(it, 'O3', 'costUSD').a === '2,50 $',
      `esiti: durata e costo con la loro unità e la differenza B − A (${j([row(it, 'O3', 'wallMs'), row(en, 'O3', 'costUSD')])})`);
    ok(row(it, 'O4', 'total').diff === '−3' && row(it, 'O4', 'total').per100.text === 'ogni 100 azioni: A 6,7 (su 60) · B 0,8 (su 120)' && /correzioni probabili e le interruzioni/.test(row(it, 'O4', 'total').note) && row(it, 'O2', null).diff === 'diverso' && row(it, 'O2', null).b === 'no',
      `esiti: conteggi con la differenza; ogni 100 azioni con A, B e il denominatore; la nota sotto O4 (${j(row(it, 'O4', 'total'))})`);
    ok(row(en, 'O8', 'bad').a === '1 of 6 (17%)' && row(en, 'O8', 'bad').b === '3 of 9 (33%)' && row(en, 'O8', 'bad').diff === '+17 points' && /su A 60 · B 120 azioni/.test(row(it, 'O5', 'per100').note),
      `esiti: "x su n" con la quota e la differenza in punti (non in conteggi); O5 con il denominatore (${j(row(en, 'O8', 'bad'))})`);
    const r2 = clone(A), r3 = clone(A); r2.outcomes.O8.value = { bad: 1, total: 6 }; r3.outcomes.O8.value = { bad: 2, total: 40 };
    const o8 = i18n.withLang('en', () => D.describe(D.diff(r2, r3))).outcomes.find(o => o.id === 'O8');
    const z = clone(A); z.outcomes.O8.value = { bad: 0, total: 0 };
    const o8z = i18n.withLang('it', () => D.describe(D.diff(z, r3))).outcomes.find(o => o.id === 'O8');
    ok(o8.diff === '−12 points' && o8z.a === '—' && o8z.diff === null, `esiti: 1 su 6 → 2 su 40 è "−12 punti" (la quota scende); "0 su 0" → "—", nessuna differenza (${o8.diff}, ${o8z.a})`);
    ok(it.outcomes.every(o => !('verdict' in o) && !/megli|peggi/i.test(j(o))) && en.outcomes.every(o => !/better|worse/i.test(j(o))), 'esiti: nessun verdetto');
    const short = clone(A); short.loop.L2.value.actions = 5;
    const s = i18n.withLang('it', () => D.describe(D.diff(A, short)));
    ok(!s.rated && s.outcomes.filter(o => o.per100).every(o => !o.per100.ok && /troppo poche azioni \(A 60, B 5; ne servono circa 30 per parte\)/.test(o.per100.text)) && row(s, 'O5', 'per100').b === 'troppo poche azioni' && row(s, 'O5', 'per100').diff === null,
      `esiti: sotto ${D.RATE_MIN} azioni per parte niente valori ogni 100 azioni, "troppo poche azioni" con i due denominatori (${j(row(s, 'O4', 'total').per100)})`);
  }
  // un livello senza dati da nessuna parte confrontabile
  {
    const B = clone(A);
    for (const id of D.IDS.harness) B.harness[id] = none('error');
    const it = i18n.withLang('it', () => D.describe(D.diff(A, B)));
    ok(j(it.reading.unmeasured) === '["harness"]' && it.reading.sentences.some(s => s === 'Nell\'harness mancano i dati: non si può confrontare.'), `lettura: un livello senza dati lo dice (${j(it.reading.sentences)})`);
  }
  // la lettura, su tante combinazioni: mai "causa", "meglio", "causes", "better"; il compito e il caso sempre
  {
    const variants = [];
    const muts = [b => { b.prompt.P4.value.flag = false; }, b => { b.context.C6.value.count = 5; }, b => { b.harness.H2.value.default = 'plan'; }, b => { b.loop.L6.value = 'open'; },
      b => { for (const id of D.IDS.context) b.context[id] = none('no-source'); }];
    for (let mask = 0; mask < 32; mask++) { const b = clone(A); muts.forEach((m, i) => { if (mask & (1 << i)) m(b); }); variants.push(b); }
    let bad = [], n = 0, noChance = 0;
    for (const b of variants) for (const kind of ['same', 'different', 'unknown']) for (const lang of ['it', 'en']) {
      const s = i18n.withLang(lang, () => D.describe(D.diff(A, b), { kind, kindName: 'Nome', kindNames: { a: 'Uno', b: 'Due' }, projects: { a: 'p1', b: 'p2', same: kind !== 'unknown' } }).reading.sentences.join(' '));
      n++;
      if (FORBIDDEN.test(s)) bad.push(s);
      if (!/caso|chance/.test(s)) noChance++;
    }
    ok(!bad.length && !noChance, `lettura: ${n} frasi (32 combinazioni × 3 relazioni × 2 lingue), nessuna con causa/meglio/causes/better, tutte con il caso (${j(bad.slice(0, 2))})`);
  }
  // le impronte vere delle fixture, a coppie: niente errori, niente hash, nessun testo vietato
  {
    const FX = path.join(ROOT, 'scripts', 'fixtures', 'compare');
    const mains = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (e.name !== 'subagents' && e.name !== 'generated') mains(p, out); } else if (e.name.endsWith('.jsonl')) out.push(p); } return out; };
    const fps = mains(FX).map(p => F.fingerprint(S.filesOf(p, { cwd: '' }), { secret: 'prova-segreto-k4' }));
    let pairs = 0, errs = 0, leaks = 0, words = 0;
    for (let i = 0; i < fps.length; i++) for (let k = i + 1; k < fps.length; k += 3) {
      pairs++;
      try {
        for (const lang of ['it', 'en']) {
          const out = i18n.withLang(lang, () => D.describe(D.diff(fps[i], fps[k]), { kind: 'unknown' }));
          const hs = new Set([...hashesOf(fps[i]), ...hashesOf(fps[k])]);
          const t = j(out);
          if ([...hs].some(x => t.includes(x)) || HASH_RE.test(t)) leaks++;
          if (FORBIDDEN.test(out.reading.sentences.join(' '))) words++;
        }
      } catch (e) { errs++; }
    }
    ok(fps.length > 30 && pairs > 100 && !errs && !leaks && !words, `fixture: ${fps.length} impronte vere, ${pairs} coppie in due lingue; ${errs} errori, ${leaks} con un hash, ${words} con parole vietate`);
  }
  // ---------------------------------------------------------------- K7: il peso degli strati e O11 (regola 3 dello statistico)
  {
    const ctx = (o, l) => o.layers.context[l].map(x => x.text);
    // CMP-STAT-26: un sottoagente lanciato solo in B alza la parte fissa media e massima su tutti gli agenti (C1), non quella
    // del capo all'inizio (C11.fixed0): è andamento, la preparazione del contesto resta la stessa
    {
      const B = clone(A); B.context.C1.value.mean = 20000; B.context.C1.value.max = 31000;
      const d = D.diff(A, B);
      ok(d.layers.context.changes.length === 2 && d.layers.context.changes.every(c => c.id === 'C1' && c.nature === 'behaviour') && !d.reading.changed.includes('context') && d.layers.context.setup.changed.length === 0,
        `CMP-STAT-26: un sottoagente in più (C1.mean, C1.max) è andamento, il contesto non cambia (${j(d.layers.context.changes.map(c => c.id + '.' + c.part + ':' + c.nature))})`);
      const B2 = clone(A); B2.context.C11.value.fixed0 = 16000;
      const d2 = D.diff(A, B2);
      ok(d2.layers.context.changes.some(c => c.id === 'C11' && c.part === 'fixed0' && c.nature === 'setup') && d2.reading.changed.includes('context'), 'CMP-STAT-26: la parte fissa della prima chiamata del capo (C11.fixed0) è preparazione');
    }
    // la tolleranza delle stime anche per la memoria all'inizio: 1100 → 1150 (4%) uguale, 1100 → 1300 (15%) conta
    {
      const at = v => { const B = clone(A); B.context.C11.value.memory0 = v; return D.diff(A, B).layers.context.changes.filter(c => c.id === 'C11'); };
      ok(at(1150).length === 0 && at(1300).length === 1 && at(1300)[0].nature === 'setup', 'C11.memory0: una stima, sotto il 10% del più grande non conta; sopra è preparazione');
    }
    // la divisione contabile della parte fissa per server MCP (regola 3.1): "di cui", con il resto; solo in B
    {
      const B = clone(A);
      Object.assign(B.context.C11.value, { fixed0: 21100, servers0: { github: 4600, jira: 4100, linear: 400 } });
      const d = D.diff(A, B);
      const sp = d.layers.context.changes.find(c => c.id === 'C11' && c.part === 'fixed0').split;
      ok(sp.available && sp.total === 9100 && j(sp.servers.map(x => [x.name, x.d, x.only])) === j([['jira', 4100, 'b'], ['linear', 400, 'b']]) && sp.rest === 4600,
        `C11: la divisione per server: jira +4100 e linear +400 solo in B, github uguale fuori, il resto 4600 (${j(sp)})`);
      const o = both(() => D.describe(d));
      ok(ctx(o.it, 'setupLines').includes('parte fissa per chiamata all\'inizio, capo (token): ≈12.000 → ≈21.000 (+≈9.100); di cui gli strumenti di jira +≈4.100 (solo in B) e gli strumenti di linear +≈400 (solo in B); il resto +≈4.600 (prompt di sistema, strumenti di serie, elenchi)') &&
        ctx(o.en, 'setupLines').includes('fixed part per call at the start, lead (tokens): ≈12,000 → ≈21,000 (+≈9,100); of which tools of jira +≈4,100 (only in B) and tools of linear +≈400 (only in B); the rest +≈4,600 (system prompt, built-in tools, listings)') && !FORBIDDEN.test(j([ctx(o.it, 'setupLines'), ctx(o.en, 'setupLines')])),
        `C11: "di cui" per server e il resto, in due lingue, senza parole di causa (${j(ctx(o.en, 'setupLines'))})`);
      const C = clone(B); delete C.context.C11.value.servers0;
      const oc = both(() => D.describe(D.diff(A, C)));
      ok(/; per-server split not available \(older Claude Code/.test(ctx(oc.en, 'setupLines')[0]) && /; la divisione per server MCP non c'è/.test(ctx(oc.it, 'setupLines')[0]), 'C11: senza la forma della richiesta da una parte la divisione per server non c\'è, e si dice');
      // il costo per gruppo e i token portati sono andamento
      const E2 = clone(A); E2.context.C11.value.costBy.fixed = 0.6; E2.context.C11.value.carried.toolResults = 400000;
      const de = D.diff(A, E2);
      const oe = both(() => D.describe(de));
      ok(de.layers.context.changes.length === 2 && de.layers.context.changes.every(c => c.nature === 'behaviour') && !de.reading.changed.includes('context') &&
        ctx(oe.it, 'behaviourLines').includes('costo stimato: parte fissa: ≈0,400 $ → ≈0,600 $ (+≈0,200 $)'), `C11: costo per gruppo e token portati sono andamento (${j(ctx(oe.it, 'behaviourLines'))})`);
    }
    // O11 (CMP-STAT-31): sempre "x su n chiamate"; ogni 100 e la differenza solo da 30 chiamate per parte
    {
      const B = clone(A); B.outcomes.O11.value = { per100: 5, errors: 2, calls: 40 };
      const r = both(() => D.describe(D.diff(A, B)).outcomes.find(o => o.id === 'O11'));
      ok(r.it.a === '0 su 40 chiamate (0 ogni 100)' && r.it.b === '2 su 40 chiamate (5 ogni 100)' && r.it.diff === '+5 ogni 100 chiamate' && r.en.b === '2 of 40 calls (5 per 100)' && /calls to Claude/.test(r.en.note),
        `O11: da 30 chiamate per parte il valore ogni 100 e la differenza (${j(r.it)})`);
      const C = clone(A); C.outcomes.O11.value = { per100: 10, errors: 2, calls: 20 };
      const q = i18n.withLang('it', () => D.describe(D.diff(A, C)).outcomes.find(o => o.id === 'O11'));
      ok(q.b === '2 su 20 chiamate' && q.diff === null && q.a === '0 su 40 chiamate (0 ogni 100)', `O11: sotto le 30 chiamate solo "x su n", nessuna differenza (${j(q)})`);
    }
  }
}

// ---------------------------------------------------------------- l'API sul motore della prova di fumo
async function apiTests(ok, { port, get, core, withSession }) {
  console.log('confronto di due sessioni: l\'API');
  const store = core.history.store;
  const fpc = store.collection('fingerprints');
  const K = 'cccccccccccccccc', T0 = Date.now() - 5 * 86400000;
  const doc = (sid, t, mut) => { const fp = base(); if (mut) mut(fp); return { _id: sid, project: K, t, ...req('compare/store').toDoc(fp, { at: t + 1000 }) }; };
  fpc.put(doc('k4-smoke-a', T0));
  fpc.put(doc('k4-smoke-b', T0 + 3600000, fp => { fp.harness.H1.value.models = { 'lead:claude-sonnet-5': 10 }; fp.loop.L3.value.roles.verifier = 0; }));
  fpc.put({ _id: 'k4-smoke-skip', project: K, t: T0 + 7200000, v: F.VERSION, skipped: 'too-big', at: T0 });
  fpc.put({ ...doc('k4-smoke-old1', T0 - 86400000), v: F.VERSION - 1, old: true }); // di una versione vecchia, senza transcript
  core.kinds.invalidate();
  const raw = (p, headers = {}) => new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', headers }, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    r.on('error', e => resolve({ status: 0, body: e.message }));
    r.end();
  });
  const Q = '/api/compare?a=k4-smoke-a&b=k4-smoke-b';
  const noSession = await raw(Q), foreign = await raw(Q, { Origin: 'http://localhost:3000', ...withSession(port) }), evilHost = await raw(Q, { Host: 'evil.example', ...withSession(port) });
  ok(noSession.status === 401 && foreign.status === 403 && evilHost.status === 403, `API: senza sessione ${noSession.status}, da un'altra origine ${foreign.status}, da un altro host ${evilHost.status}`);
  const EVIL = 'mario.rossi@example.com';
  const bad = await get(port, '/api/compare?a=' + encodeURIComponent('../' + EVIL) + '&b=k4-smoke-b'), none2 = await get(port, '/api/compare?a=k4-smoke-a'), same = await get(port, '/api/compare?a=k4-smoke-a&b=k4-smoke-a');
  const long = await get(port, '/api/compare?a=' + 'x'.repeat(200) + '&b=k4-smoke-b');
  ok(bad.status === 400 && JSON.parse(bad.body).reason === 'session' && !bad.body.includes('mario') && none2.status === 400 && same.status === 400 && JSON.parse(same.body).reason === 'same' && long.status === 400 && !long.body.includes('xxxx'),
    `API: id non validi (come SID_RE di compare/history.js), assenti, troppo lunghi o uguali → 400 con un codice, mai l'ingresso (${bad.body})`);
  const r = await get(port, Q), j1 = JSON.parse(r.body);
  const hashes = [...hashesOf(base())];
  ok(r.status === 200 && j1.ok && !j1.why && j1.a.sid === 'k4-smoke-a' && j1.b.sid === 'k4-smoke-b' && j1.a.status === 'stored' && j1.result && j1.result.layers.harness.lines.some(l => /claude-sonnet-5/.test(l.text)) &&
    j1.result.layers.loop.lines.some(l => l.id === 'L3') && !hashes.some(x => r.body.includes(x)) && !/"(fp|harnessHash|hmac|pathHash|P9|C2|value)"\s*:/.test(r.body),
    'API: due impronte nello storico → il confronto per livello, nessun hash né impronta grezza nella risposta');
  ok(j1.a.kind && 'id' in j1.a.kind && 'rev' in j1.a.kind && 'rev' in j1.b.kind && ['same', 'different', 'unknown'].includes(j1.relation) && j1.result.reading.sentences.length >= 3,
    `API: (kindId, rev) di ogni lato e la relazione tra i tipi (${j1.relation}, ${j(j1.a.kind)})`);
  // un'altra sessione di un altro progetto, senza tipo: i due progetti si dicono per primi
  fpc.put({ ...doc('k4-smoke-c', T0 + 5400000, fp => { fp.prompt.P9.value = 'aaaaaaaaaaaaaaa9'; }), project: 'dddddddddddddddd' });
  core.kinds.invalidate();
  const two = JSON.parse((await get(port, '/api/compare?a=k4-smoke-a&b=k4-smoke-c')).body);
  ok(j1.relation === 'same' && j1.projects && j1.projects.same === true && two.relation === 'unknown' && two.projects.same === false && /^Due progetti diversi|^Two different projects/.test(two.result.reading.sentences[0]) && !two.body,
    `API: i progetti dei due lati (nome e se è lo stesso); due progetti senza un tipo in comune → la frase lo dice per prima (${two.result.reading.sentences[0]})`);
  // l'ordine: A è la più vecchia, anche se la si chiede per seconda
  const rev = JSON.parse((await get(port, '/api/compare?a=k4-smoke-b&b=k4-smoke-a')).body);
  ok(rev.a.sid === 'k4-smoke-a' && rev.b.sid === 'k4-smoke-b', 'API: A è sempre la sessione più vecchia (la freccia A → B va nel verso del tempo)');
  const sk = JSON.parse((await get(port, '/api/compare?a=k4-smoke-a&b=k4-smoke-skip')).body);
  ok(sk.ok && sk.why === 'skipped' && sk.result === null && sk.b.skipped === 'too-big', 'API: un\'impronta skipped (troppo grande) → nessun confronto, il motivo come codice');
  const listing = JSON.parse((await get(port, '/api/kinds')).body);
  const ls = (listing.sessions || []).find(x => x.sid === 'k4-smoke-skip'), la = (listing.sessions || []).find(x => x.sid === 'k4-smoke-a');
  ok(ls && ls.skipped === 'too-big' && !ls.usable && la && la.skipped === null && la.old === false, 'API: /api/kinds dice anche quali impronte sono saltate (per l\'elenco della scelta del confronto)');
  const old = JSON.parse((await get(port, '/api/compare?a=k4-smoke-old1&b=k4-smoke-a')).body);
  ok(old.ok && old.why === 'version' && old.a.status === 'old' && old.a.old === true && old.result === null, `API: un'impronta vecchia senza transcript, di un'altra versione → "version", nessun confronto (${old.why})`);
  const miss = await get(port, '/api/compare?a=k4-smoke-a&b=nessuna-sessione-k4'), missQuick = await get(port, '/api/compare?a=k4-smoke-a&b=nessuna-sessione-k4&compute=0');
  ok(miss.status === 404 && JSON.parse(miss.body).reason === 'missing' && JSON.parse(miss.body).side === 'b' && !miss.body.includes('nessuna-sessione') && missQuick.status === 200 && JSON.parse(missQuick.body).why === 'pending',
    'API: una sessione sconosciuta → 404 "missing" (il lato, mai l\'id); con compute=0 risponde subito "pending"');
  const demo = [...core.state.sessions.values()].find(s => s.demo);
  const dm = demo ? await get(port, '/api/compare?a=k4-smoke-a&b=' + encodeURIComponent(demo.id)) : { status: 409 };
  ok(dm.status === 409, 'API: una sessione della demo → 409 (non ha un\'impronta)');
  // a richiesta: le due sessioni finte della prova di fumo hanno il transcript; senza impronta si calcola, una volta
  core.history.flush();
  for (const sid of ['bottega-smoke-0000', 'bottega-smoke-0001']) fpc.delete(sid);
  const quick = JSON.parse((await get(port, '/api/compare?a=bottega-smoke-0000&b=bottega-smoke-0001&compute=0')).body);
  const [c1, c2] = await Promise.all([get(port, '/api/compare?a=bottega-smoke-0000&b=bottega-smoke-0001'), get(port, '/api/compare?a=bottega-smoke-0001&b=bottega-smoke-0000')]);
  const k1 = JSON.parse(c1.body), k2 = JSON.parse(c2.body);
  core.history.flush();
  // si salvano solo le impronte delle sessioni che Platypus conosce: con il riassunto o in ufficio (CMP-COMPARE-1)
  const knows = sid => { let d = null; try { d = store.collection('sessions').get(sid); } catch {} const s = core.state.sessions.get(sid); return !!d || !!(s && s.cwd && !s.demo); };
  const smoke = ['bottega-smoke-0000', 'bottega-smoke-0001'];
  const side = sid => (k1.a.sid === sid ? k1.a : k1.b);
  ok(quick.why === 'pending' && quick.a.status === 'missing' && k1.ok && !k1.why && [k1.a.status, k1.b.status].every(s => s === 'computed' || s === 'stored') && k1.a.sid === 'bottega-smoke-0000' && k2.ok && k2.a.sid === k1.a.sid &&
    smoke.every(sid => !!fpc.get(sid) === knows(sid) && side(sid).stored === knows(sid)) && k1.result && !/Sistema il login|Aggiorna i test/.test(c1.body),
    `API: a richiesta le impronte mancanti si calcolano (${k1.a.status}/${k1.b.status}) e si salvano solo se Platypus conosce la sessione (${smoke.map(knows).join('/')}); due richieste insieme; nessun testo delle richieste nella risposta`);
  // una sessione archiviata che Platypus non ha mai visto (senza riassunto, fuori dall'ufficio): calcolata, mai salvata
  {
    const sid = 'bottega-smoke-0000';
    const saved = { s: store.collection('sessions').get(sid), f: fpc.get(sid) };
    const s = core.state.sessions.get(sid);
    const off = !(s && s.cwd && !s.demo);
    if (saved.s) store.collection('sessions').delete(sid);
    fpc.delete(sid);
    const r = JSON.parse((await get(port, '/api/compare?a=bottega-smoke-0000&b=bottega-smoke-0001')).body);
    core.history.flush();
    const mine = r.a && r.a.sid === sid ? r.a : r.b;
    ok(!off || (r.ok && !r.why && mine.status === 'computed' && mine.stored === false && mine.t > 0 && !fpc.get(sid) && r.result),
      `API: una sessione archiviata mai vista si confronta, con l'impronta calcolata in memoria e niente nello storico (CMP-COMPARE-1; fuori dall'ufficio: ${off})`);
    if (saved.s) store.collection('sessions').put(saved.s);
    if (saved.f) fpc.put(saved.f);
  }
  // due richieste insieme aspettano lo stesso calcolo (CMP-COMPARE-5): un calcolo finto e lento che conta le chiamate
  {
    const fx = core.fingerprints, orig = fx.fingerprintOf;
    const calls = {};
    fx.fingerprintOf = (sid, o) => { calls[sid] = (calls[sid] || 0) + 1; return new Promise(res => setTimeout(() => res(orig.call(fx, sid, o)), 150)); };
    let r1 = null, r2 = null;
    try {
      [r1, r2] = await Promise.all([get(port, '/api/compare?a=bottega-smoke-0000&b=bottega-smoke-0001'), get(port, '/api/compare?a=bottega-smoke-0001&b=bottega-smoke-0000')]);
    } finally { fx.fingerprintOf = orig; }
    ok(r1.status === 200 && r2.status === 200 && calls['bottega-smoke-0000'] === 1 && calls['bottega-smoke-0001'] === 1,
      `API: due richieste insieme per le stesse sessioni → un solo calcolo per sessione (${j(calls)})`);
  }
  const after = JSON.parse((await get(port, '/api/compare?a=bottega-smoke-0000&b=bottega-smoke-0001&compute=0')).body);
  ok(smoke.every(sid => { const x = after.a.sid === sid ? after.a : after.b; return knows(sid) ? x.status === 'stored' : x.status === 'missing'; }) && (after.why === null) === smoke.every(knows),
    'API: dopo il calcolo le impronte delle sessioni conosciute sono nello storico (compute=0 le legge), le altre no');
  for (const sid of ['k4-smoke-a', 'k4-smoke-b', 'k4-smoke-c', 'k4-smoke-skip', 'k4-smoke-old1']) fpc.delete(sid);
  core.kinds.invalidate();
}

module.exports = { run, apiTests, base };
if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-compare-diff');
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  done();
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
