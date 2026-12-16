#!/usr/bin/env node
'use strict';
// Prove degli ESPERIMENTI (2.21, K6 di docs/plans/2.21-session-comparison.md; regole dello statistico in
// .review/2.21/statistician-k6-2026-12-10.md, CMP-STAT-18..25):
//   - lo schema della collezione `experiment_runs` (solo id generati, HMAC, numeri), nelle due modalità della guardia;
//   - la preparazione di una corsa: i quattro HMAC, senza le parti stimate, la versione di Claude Code, il verificatore;
//   - la pulizia: corsa di riferimento, corsa che differisce, non pulito, niente da confrontare, controllato in parte,
//     opzioni lette dopo il tempo, quote delle versioni;
//   - i risultati: Holm sul principale, BH sui secondari, le condizioni della frase dell'esperimento, le corse consigliate
//     (con i numeri dello statistico), l'indice d'ordine U, i blocchi, l'ordine bilanciato suggerito;
//   - i tipi (un esperimento vince), gli SCHEMI per progetto (le corse escono, con la riga in fondo);
//   - il marcatore (riconosciuto per HMAC, mai salvato), messa due volte e la scelta;
//   - la riservatezza: nomi mai nello store, CMP-PRIV-6 sull'impronta intera, "Dimentica", conservazione;
//   - l'API (apiTests, sul motore della prova di fumo) con le sue protezioni.
// Si possono lanciare anche da sole (solo la prima parte). Scrivono solo in cartelle temporanee loro.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const XP = req('compare/experiments');
const XC = req('experiments'); // la t di Student (tQuantile), per rifare a mano gli intervalli di K7
const F = req('compare/fingerprint');
const CS = req('compare/store');
const KM = req('compare/kinds');
const PT = req('compare/patterns');
const C = req('compare/common');
const S = req('compare/session');
const { openStore } = req('store');
const { declareCollections, COLLECTIONS } = req('store/collections');
const { runRetention } = req('retention');
const U = require('./unit-compare-diff');
const i18n = require(path.join(ROOT, 'src', 'i18n'));

const SECRET = 'prova-segreto-esperimenti-k6';
const PJ = '0123456789abcdef', PJ2 = 'fedcba9876543210';
const DAY = 86400000, HOUR = 3600000;
const T0 = Date.parse('2026-12-01T09:00:00Z');
const j = v => JSON.stringify(v);
const near = (a, b, e) => Math.abs(a - b) <= e;
const NAME = 'Verificatore di Mario sul cruscotto';
const TASK = 'Aggiungi il grafico delle scorte di Mario';
const FORBIDDEN = /caus|megli|miglior|peggi|improv|perch[eé]|because|better|worse|significativ|significant|dimostr/i;
const LAYERS = ['prompt', 'context', 'harness', 'loop'];
const IDA = '1111111111111111', IDB = '2222222222222222', IDC = '3333333333333333', EXP = 'aaaaaaaaaaaaaaaa';

// un'impronta "fresca": le parti lette dalle opzioni misurate, come per una sessione calcolata in giornata
function fresh(mut) {
  const f = U.base();
  for (const id of ['H2', 'H4', 'H5', 'H6', 'H9']) { f.harness[id].label = 'measured'; delete f.harness[id].labels; }
  if (mut) mut(f);
  return f;
}
const withJira = f => { f.harness.H3.value.tools = { github: 12, jira: 4 }; f.harness.H3.value.hmac = { github: 'ddddddddddddddd1', jira: 'ddddddddddddddd2' }; };
const def2 = (o = {}) => ({ id: EXP, name: 'x', slug: 'x', variants: [{ id: IDA, name: 'A', layer: null }, { id: IDB, name: 'B', layer: 'harness' }], control: IDA, primary: 'O2', primaryChanged: false, delta: {}, rev: 0,
  // K8 (CMP-STAT-34): il verdetto aspetta le corse previste; qui fissate a 10, la regola ha le sue prove in unit-compare-office.js
  planned: 10, plannedFrom: 'advised', ...o });
// corse alternate A, B, A, B… con O2 "yes" secondo la quota
function runsOf({ n = 12, pa = 0.25, pb = 0.75, mutA = null, mutB = null, order = 'alt', t0 = T0 } = {}) {
  const out = [];
  let t = t0;
  const yes = (i, p) => (i < Math.round(n * p) ? 'yes' : 'no');
  const a = i => ({ sid: 'a' + String(i).padStart(2, '0'), variant: IDA, state: 'ok', fp: fresh(f => { f.outcomes.O2.value = yes(i, pa); if (mutA) mutA(f, i); }) });
  const b = i => ({ sid: 'b' + String(i).padStart(2, '0'), variant: IDB, state: 'ok', fp: fresh(f => { withJira(f); f.outcomes.O2.value = yes(i, pb); if (mutB) mutB(f, i); }) });
  if (order === 'alt') for (let i = 0; i < n; i++) { out.push({ ...a(i), t: t += HOUR }); out.push({ ...b(i), t: t += HOUR }); }
  else { for (let i = 0; i < n; i++) out.push({ ...a(i), t: t += HOUR }); for (let i = 0; i < n; i++) out.push({ ...b(i), t: t += HOUR }); }
  return out;
}
function mkStore(guard = 'reject') { return declareCollections(openStore({ backend: 'memory', guard, requireFields: true })); }
function fakeHistory(store) { return { store, keys: { canonical: k => k, allKeys: k => [k] } }; }
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
}
const both = fn => ({ it: i18n.withLang('it', fn), en: i18n.withLang('en', fn) });
const fpDoc = (sid, project, t, fp, mk = null) => ({ _id: sid, project, t, ...CS.toDoc(fp, { at: t + HOUR, mk }) });
function mkX(store, opts = {}) {
  const saved = { defs: null, calls: 0 };
  const clock = { now: T0 + 30 * DAY };
  const x = new XP.Experiments({ history: fakeHistory(store), secret: SECRET, clock: () => clock.now, saveDefs: d => { saved.defs = d; saved.calls++; }, cacheMs: 0, ...opts });
  return { x, saved, clock };
}

async function run(ok) {
  console.log('esperimenti: lo schema');
  {
    const types = new Set();
    const walk = s => { if (typeof s === 'string') types.add(s.startsWith('enum:') ? 'enum' : s); else for (const v of Object.values(s)) walk(v); };
    walk(COLLECTIONS.experiment_runs.fields);
    ok([...types].sort().join() === 'boolean,enum,hash,name,number' && COLLECTIONS.experiment_runs.retention.days === 365 && j(COLLECTIONS.experiment_runs.indexes) === '["experiment","sid"]' &&
      j(Object.keys(COLLECTIONS.experiment_runs.fields).sort()) === j(['at', 'experiment', 'how', 'off', 'settings', 'setup', 'sid', 'v', 'variant']),
      `schema: id generati, HMAC, numeri, l'id della sessione, come (${[...types].sort().join()}); nessun campo per un nome, il compito o il marcatore; 365 giorni`);
    const good = { _id: 's-0001|office', project: PJ, t: T0, experiment: EXP, variant: IDB, sid: 's-0001', v: 1, setup: { prompt: 'a1a1a1a1a1a1a1a1', context: 'b2b2b2b2b2b2b2b2', harness: 'c3c3c3c3c3c3c3c3', loop: 'd4d4d4d4d4d4d4d4' }, at: T0 + 5, how: 'office', off: false };
    const hostile = [{ name: NAME }, { task: TASK }, { sid: 'sessione con spazi' }, { experiment: 'mario-dashboard' }, { variant: 'B' }, { setup: { prompt: 'testo della richiesta di Mario', context: null, harness: null, loop: null } },
      { how: 'a mano' }, { settings: 'opzioni di Mario' }, { marker: '[platypus-exp: cruscotto / B]' }, { slug: 'cruscotto' }, { sid: 'mario.rossi@example.com' }];
    const sr = mkStore('reject'), c = sr.collection('experiment_runs');
    const back = c.put(good);
    let rejected = 0;
    for (const bad of hostile) { try { c.put({ ...good, _id: 'x|office', ...bad }); } catch (e) { if (e.code === 'undeclared-field' || e.code === 'guard') rejected++; else rejected += /guard|campo|field/i.test(e.message) ? 1 : 0; } }
    const seen = [];
    const sd = declareCollections(openStore({ backend: 'memory', guard: 'drop', requireFields: true, onGuard: m => seen.push(m) }));
    const dropped = hostile.map((bad, i) => sd.collection('experiment_runs').put({ ...good, _id: 'y' + i + '|office', ...bad }));
    const leaked = strings(dropped).concat(seen).join('\n');
    ok(j(back) === j(good) && j(c.get(good._id)) === j(good) && rejected === hostile.length && c.count({}) === 1,
      `guardia 'reject': una corsa vera entra ed esce uguale; nomi, compito, slug, marcatore, testo al posto di un HMAC sono errori (${rejected}/${hostile.length})`);
    ok(!/Mario|mario|spazi|richiesta|cruscotto|a mano|platypus-exp|grafico/.test(leaked) && dropped.every(d => d.v === 1 && d.project === PJ && d.at === T0 + 5),
      'guardia \'drop\': si scarta solo la voce sbagliata, il resto resta; né il valore né la chiave vanno nel registro');
  }

  console.log('esperimenti: la preparazione di una corsa');
  {
    const A = fresh(), h = XP.setupHashes(SECRET, A);
    const same = XP.setupHashes(SECRET, fresh());
    const hb = XP.setupHashes(SECRET, fresh(withJira));
    ok(LAYERS.every(l => /^[0-9a-f]{16}$/.test(h[l]) && h[l] === same[l]) && hb.harness !== h.harness && hb.prompt === h.prompt && hb.context === h.context && hb.loop === h.loop,
      'preparazione: quattro HMAC; uguali per corse uguali; un server MCP in più cambia solo quello dell\'harness');
    const vary = (mut) => XP.setupHashes(SECRET, fresh(mut));
    const noChange = [
      ['la versione di Claude Code (regola 1.7)', f => { f.harness.H8.value.version = '2.1.400'; }],
      ['il verificatore (L3, dipende dalla coppia)', f => { f.loop.L3.value.roles.verifier = 0; }],
      ['la lingua del prompt (P5 stimata)', f => { f.prompt.P5.value = 'en'; }],
      ['i token del prompt (stimati)', f => { f.prompt.P2.value.tokens = 999; }],
      ['quante parti del contesto pesano (C1, stimata)', f => { f.context.C1.value.mean = 1; }],
      ['il peso degli strati (C11, K7: anche la parte fissa all\'inizio)', f => { f.context.C11.value.fixed0 = 1; f.context.C11.value.servers0 = { jira: 9 }; }],
      ['un file di memoria letto dopo l\'avvio', f => { f.context.C2.value.push({ path: 'docs/x.md', role: 'nested', pathHash: 'bbbbbbbbbbbbbbb3', chars: 10, lines: 1, hash: 'ccccccccccccccc3', sends: 1, at: 'later' }); }],
      ['un piano scritto nella sessione (non c\'era)', f => { f.loop.L4.value.pathHash = '9999999999999992'; }],
      ['come è andata la corsa (esiti, azioni)', f => { f.outcomes.O2.value = 'no'; f.loop.L2.value.actions = 999; }],
      // CMP-REAL-2: i server per presenza, mai il numero o l'elenco degli strumenti caricati; il capo, mai i sottoagenti
      ['gli strumenti differiti caricati di un server (H3, quanti e quali)', f => { f.harness.H3.value.tools = { github: 9 }; f.harness.H3.value.deferred = { github: 7 }; f.harness.H3.value.hmac = { github: 'ddddddddddddddd9' }; }],
      ['modelli ed effort dei sottoagenti (H1)', f => { f.harness.H1.value.models = { 'lead:claude-opus-5-5': 40, 'other:claude-haiku-5': 2 }; f.harness.H1.value.effort = { lead: 'high', other: 'low' }; }],
    ];
    const bad = noChange.filter(([, m]) => LAYERS.some(l => vary(m)[l] !== h[l])).map(([w]) => w);
    // CMP-REAL-6 (M13, M14): i server entrano nella preparazione solo se la parte tools è misurata; i non caricati entrano
    const estTools = fresh(f => { f.harness.H3.labels = { tools: 'estimated', deferred: 'estimated', hmac: 'estimated', unloaded: 'measured' }; });
    const pEst = XP.setupParts(estTools).harness.H3, pOk = XP.setupParts(fresh()).harness.H3;
    const unl = XP.setupHashes(SECRET, fresh(f => { f.harness.H3.value.unloaded = 2; }));
    ok(!('servers' in pEst) && j(pOk) === j({ servers: ['github'], unloaded: 0 }) && unl.harness !== h.harness && unl.prompt === h.prompt,
      `preparazione H3: senza server se gli strumenti sono stimati, con i server e i non caricati se misurati (${j([pEst, pOk])})`);
    // l'hash dell'harness dell'impronta segue la stessa regola: i server per presenza, il capo (CMP-REAL-2)
    const hh = m => F.harnessHash(SECRET, fresh(m).harness).elements;
    const h0 = hh(), hTools = hh(noChange[noChange.length - 2][1]), hSubs = hh(noChange[noChange.length - 1][1]), hJira = hh(withJira);
    ok(h0.H3 === hTools.H3 && h0.H1 === hSubs.H1 && h0.H3 !== hJira.H3, 'hash dell\'harness: gli strumenti caricati e i sottoagenti non lo cambiano, un server MCP in più sì');
    ok(!bad.length, `preparazione: restano fuori ${noChange.map(x => x[0]).join(', ')}${bad.length ? ' — NON fuori: ' + bad.join(', ') : ''}`);
    const changes = [
      ['P9', 'prompt', f => { f.prompt.P9.value = 'aaaaaaaaaaaaaaa2'; }],
      ['C2 all\'avvio', 'context', f => { f.context.C2.value[0].hash = 'ccccccccccccccc9'; }],
      ['H1 modelli', 'harness', f => { f.harness.H1.value.models = { 'lead:claude-sonnet-5': 40 }; }],
      ['H5 agenti', 'harness', f => { f.harness.H5.value.agents = []; }],
      ['L1 tipo di loop', 'loop', f => { f.loop.L1.value.kind = 'headless'; }],
      ['L4 piano che c\'era', 'loop', f => { f.loop.L4.value.edited = false; }],
    ];
    const wrong = changes.filter(([, layer, m]) => { const x = vary(m); return LAYERS.some(l => (l === layer) !== (x[l] !== h[l])); }).map(([w]) => w);
    ok(!wrong.length, `preparazione: ogni parte esatta cambia solo il suo livello (${changes.map(x => x[0]).join(', ')})${wrong.length ? ' — sbagliate: ' + wrong.join(', ') : ''}`);
    const late = U.base(); // le parti delle opzioni stimate per età
    const late2 = U.base(); late2.harness.H5.value.agents = [];
    ok(j(XP.setupHashes(SECRET, late)) === j(XP.setupHashes(SECRET, late2)) && j(XP.lateParts(late)) === j(['H2', 'H4', 'H5', 'H6', 'H9']),
      'preparazione: le parti lette dalle opzioni dopo il tempo (stimate) non entrano nell\'HMAC; si sa quali sono');
  }

  console.log('esperimenti: la pulizia');
  {
    // tutto a posto: pulito, la frase dell'esperimento
    const r = XP.analyse(def2(), runsOf());
    const n = XP.numbersOf(r), c = n.comparisons[0];
    ok(c.ready && c.clean && !c.partly && !c.nothing && !c.blocked && c.verdict === 'supports' && c.rows[0].tier === 'supports' && n.variants.every(v => v.counted === 12 && v.deviating === 0) && n.variants[0].ref === 'a00',
      'pulizia: un esperimento pulito, con il riferimento la prima corsa (a pari merito la prima), sostiene la differenza sull\'esito principale');
    // una corsa che differisce dalle altre della sua variante: lasciata fuori, con la riga
    const rd = XP.analyse(def2(), runsOf({ mutB: (f, i) => { if (i === 4) f.harness.H1.value.models = { 'lead:claude-sonnet-5': 40 }; } }));
    const nd = XP.numbersOf(rd);
    const wd = both(() => XP.describe(rd, def2()));
    const line = wd.en.variants[1].deviating[0] || '';
    ok(nd.variants[1].deviating === 1 && nd.variants[1].counted === 11 && /^Run B5 \(.+\) differs from the other runs of B in the harness: .*lead.*Left out of the results\.$/.test(line) && wd.it.variants[1].deviating[0].startsWith('La corsa B5'),
      `pulizia: la corsa che differisce esce da sola, con dove (${line.slice(0, 140)})`);
    // la medoide: la maggioranza fa il riferimento anche se la prima corsa è quella diversa
    const rm = XP.analyse(def2(), runsOf({ mutA: (f, i) => { if (i === 0) f.prompt.P9.value = 'aaaaaaaaaaaaaaa9'; } }));
    ok(XP.numbersOf(rm).variants[0].ref === 'a01' && XP.numbersOf(rm).variants[0].deviating === 1, 'pulizia: il riferimento è la medoide (meno cambi), non la prima corsa se è quella diversa');
    // CMP-REAL-2: corse che differiscono solo per gli strumenti differiti caricati e per i sottoagenti sono pulite; una
    // corsa con un server MCP in più no (esce dalla sua variante), e una variante del prompt con un server in più non è pulita
    {
      const noise = (f, i) => { f.harness.H3.value.tools.github = 6 + (i % 4); f.harness.H3.value.hmac.github = 'dddddddddddddd' + String(i % 4).padStart(2, '0'); f.harness.H1.value.models = { 'lead:claude-opus-5-5': 40, ['other:claude-' + (i % 2 ? 'haiku-5' : 'sonnet-5')]: 3 }; f.harness.H1.value.effort = { lead: 'high', other: i % 2 ? 'low' : 'high' }; };
      // B è una variante del prompt; i riferimenti dei due lati hanno strumenti caricati e sottoagenti diversi (i + 1)
      const defP = def2({ variants: [{ id: IDA, name: 'A', layer: null }, { id: IDB, name: 'B', layer: 'prompt' }] });
      const noJira = f => { delete f.harness.H3.value.tools.jira; delete f.harness.H3.value.hmac.jira; };
      const rq = XP.numbersOf(XP.analyse(defP, runsOf({ mutA: noise, mutB: (f, i) => { noJira(f); noise(f, i + 1); f.prompt.P9.value = 'aaaaaaaaaaaaaaa7'; } })));
      const rs = XP.numbersOf(XP.analyse(defP, runsOf({ mutA: (f, i) => { noise(f, i); if (i === 3) f.harness.H3.value.tools.linear = 5; }, mutB: (f, i) => { noJira(f); noise(f, i + 1); f.prompt.P9.value = 'aaaaaaaaaaaaaaa7'; } })));
      const rp = XP.numbersOf(XP.analyse(defP, runsOf({ mutA: noise, mutB: (f, i) => { noise(f, i + 1); f.prompt.P9.value = 'aaaaaaaaaaaaaaa7'; } })));
      ok(rq.comparisons[0].clean && rq.variants.every(v => v.counted === 12 && v.deviating === 0) && rs.variants[0].deviating === 1 && rs.variants[0].counted === 11 && !rp.comparisons[0].clean && j(rp.comparisons[0].notClean) === j(['harness']),
        `pulizia: strumenti caricati e sottoagenti diversi restano puliti; un server MCP in più fa uscire la corsa, e sporca una variante del prompt (CMP-REAL-2: ${j([rq.comparisons[0].clean, rq.variants.map(v => v.deviating), rs.variants[0].deviating, rp.comparisons[0].notClean])})`);
    }
    // non pulito: B cambia anche il contesto
    const ru = XP.analyse(def2(), runsOf({ mutB: f => { f.context.C2.value[0].hash = 'ccccccccccccccc9'; } }));
    const cu = XP.numbersOf(ru).comparisons[0];
    const wu = both(() => XP.describe(ru, def2()));
    const st = wu.en.comparisons[0].status.find(s => s.kind === 'unclean');
    // CMP-STAT-39 R1, R2: nessuna lettura, né positiva né nulla; valori, intervallo e n restano
    const ruRows = wu.en.comparisons[0].rows.filter(r => r.values), ruRowsIt = wu.it.comparisons[0].rows.filter(r => r.values);
    ok(!cu.clean && j(cu.notClean) === j(['context']) && cu.verdict === null && cu.rows.every(r => r.tier === 'unreadable' || r.tier === 'few') && st && /B also differs in the context \(from A to B\): .*CLAUDE\.md/.test(st.text) && wu.en.comparisons[0].rows[0].unclean &&
      wu.en.comparisons[0].badge.state === 'unclean' && wu.en.comparisons[0].badge.text === 'NOT CLEAN' &&
      ruRows.length >= 5 && ruRows.every(r => r.text === 'Not readable: the comparison is not clean (see above).' && r.diff && r.n) && ruRowsIt.every(r => r.text === 'Non leggibile: il confronto non è pulito (vedi sopra).') &&
      !/no clear difference|supports a difference|to be confirmed/i.test(j(ruRows.map(r => r.text))),
      `pulizia: un cambio in un altro livello → non pulito, con la parte e i due lati; solo NOT CLEAN e ogni riga «non leggibile» con valori, intervallo e n (CMP-STAT-39; ${st ? st.text.slice(0, 80) : '—'})`);
    // niente da confrontare: B dichiara l'harness ma non lo cambia
    const rn = XP.analyse(def2(), runsOf({ mutB: f => { f.harness.H3.value = U.base().harness.H3.value; } }));
    const cn = XP.numbersOf(rn).comparisons[0];
    const wn = both(() => XP.describe(rn, def2()));
    ok(cn.nothing && cn.verdict === null && wn.en.comparisons[0].status.some(s => s.kind === 'nothing' && /does not differ from A in the harness/.test(s.text)),
      'pulizia: nessun cambio nel livello dichiarato → "niente da confrontare", nessuna frase dell\'esperimento');
    // il livello dichiarato non si misura: "non si è potuto controllare", non "non differisce" (CMP-EXP-2)
    const thinC = f => { for (const id of ['C1', 'C2', 'C3', 'C11']) f.context[id] = { value: null, label: null, reason: 'not-applicable' }; };
    const defC = def2({ variants: [{ id: IDA, name: 'A', layer: null }, { id: IDB, name: 'B', layer: 'context' }] });
    const rx = XP.analyse(defC, runsOf({ mutA: thinC, mutB: f => { thinC(f); f.harness.H3.value = U.base().harness.H3.value; } }));
    const wx = both(() => XP.describe(rx, defC));
    const sx = wx.en.comparisons[0].status.find(s => s.kind === 'nothing'), sxi = wx.it.comparisons[0].status.find(s => s.kind === 'nothing');
    ok(rx.comparisons[0].nothing && rx.comparisons[0].verdict === null && sx && /^Could not check the context, the layer variant B declares \(0 of 3 setup features compared\)/.test(sx.text) && !/does not differ|nothing to compare/.test(j(wx.en.comparisons[0].status)) &&
      sxi && /^Non si è potuto controllare il contesto, il livello che la variante B dichiara/.test(sxi.text) && !/non differisce/.test(j(wx.it.comparisons[0].status)),
      `pulizia: il livello dichiarato senza misure → "non si è potuto controllare", non "non differisce" (${sx ? sx.text.slice(0, 90) : '—'})`);
    // controllato in parte: il contesto non si misura (nessuna caratteristica di preparazione)
    const thin = f => { for (const id of ['C1', 'C2', 'C3', 'C11']) f.context[id] = { value: null, label: null, reason: 'not-applicable' }; };
    const rp = XP.analyse(def2(), runsOf({ mutA: thin, mutB: thin }));
    const cp = XP.numbersOf(rp).comparisons[0];
    const wp = both(() => XP.describe(rp, def2()));
    ok(cp.partly && cp.clean && cp.verdict === null && cp.rows[0].tier === 'unreadable' && wp.en.comparisons[0].status.some(s => s.kind === 'partly' && /Could not check the context \(0 of 3 setup features compared\)/.test(s.text)) &&
      wp.en.comparisons[0].badge.state === 'unclean' && wp.en.comparisons[0].rows.filter(r => r.values).every(r => /^Not readable: the comparison is not clean/.test(r.text)),
      'pulizia: un livello senza dati → "controllato in parte" (0 di 3): niente frase dell\'esperimento, nessuna lettura (NOT CLEAN, CMP-STAT-39)');
    // le opzioni lette dopo il tempo: H5 stimato nelle corse del controllo
    const lateA = f => { f.harness.H5.label = 'estimated'; f.harness.H5.value.agents = ['verifier', 'altro']; };
    const rl = XP.analyse(def2(), runsOf({ mutA: (f, i) => { if (i < 4) lateA(f); } }));
    const nl = XP.numbersOf(rl);
    const wl = both(() => XP.describe(rl, def2()));
    ok(j(nl.late) === j(['H5']) && nl.comparisons[0].partly && nl.comparisons[0].clean && nl.variants[0].deviating === 0 && nl.comparisons[0].verdict === null &&
      /^Read from the settings more than a day after the run, not checked: .*\(H5\) of runs A1–A4\.$/.test(wl.en.late[0] || '') && !/today|oggi/.test(j(wl)),
      `pulizia: parti lette dalle opzioni dopo il tempo → non si controllano, al massimo "in parte" (${wl.en.late[0] || '—'})`);
    ok(wl.en.comparisons[0].status.some(s => s.kind === 'partly' && /\(H5\)/.test(s.text)) && wl.it.comparisons[0].status.some(s => s.kind === 'partly' && /\(H5\)/.test(s.text)) && !wl.en.comparisons[0].status.some(s => s.kind === 'clean'),
      'pulizia: le parti lette dopo il tempo hanno anche la loro riga nello stato del confronto (H5), e non c\'è la riga "pulito"');
    // le versioni di Claude Code: una quota che differisce di 50 punti o più → non pulito; meno, si mostra e basta
    const rv = XP.analyse(def2(), runsOf({ mutB: f => { f.harness.H8.value.version = '2.1.400'; } }));
    const rv2 = XP.analyse(def2(), runsOf({ mutB: (f, i) => { if (i < 5) f.harness.H8.value.version = '2.1.400'; } }));
    const nv = XP.numbersOf(rv), nv2 = XP.numbersOf(rv2);
    ok(nv.comparisons[0].versionBad && !nv.comparisons[0].clean && nv.variants[1].deviating === 0 && j(nv.variants[1].versions) === j({ '2.1.400': 12 }) &&
      !nv2.comparisons[0].versionBad && nv2.comparisons[0].clean && nv2.variants[1].versions['2.1.335'] === 7 && nv2.variants[1].versions['2.1.400'] === 5,
      'pulizia: la versione non toglie corse; quote per variante; 100 punti di differenza → non pulito, 42 → si mostra soltanto');
    // le corse che non contano: in corso, messe due volte, saltate, vecchie
    const odd = runsOf();
    odd[0] = { ...odd[0], state: 'running', fp: null }; odd[2] = { ...odd[2], state: 'twice' }; odd[4] = { ...odd[4], state: 'skipped', fp: null }; odd[6] = { ...odd[6], state: 'old', fp: null };
    const ro = XP.analyse(def2(), odd);
    const wo = both(() => XP.describe(ro, def2()));
    ok(j(XP.numbersOf(ro).leftOut.map(x => x.why)) === j(['running', 'twice', 'skipped', 'old']) && XP.numbersOf(ro).variants[0].counted === 8 && wo.en.leftOut.length === 4 && wo.en.leftOut.every(t => /^A\d+ \(/.test(t)),
      'pulizia: le corse in corso, messe due volte, senza impronta o vecchie non contano, e si dice perché');
  }

  console.log('esperimenti: i risultati');
  {
    // Holm sui k − 1 confronti del principale
    ok(j(XP.holm([0.01, 0.04])) === j([true, true]) && j(XP.holm([0.03, 0.04])) === j([false, false]) && j(XP.holm([0.02, 0.06])) === j([true, false]) && j(XP.holm([0.04])) === j([true]),
      'Holm al 5%: 0,01 e 0,04 passano; 0,03 e 0,04 no (0,03 > 0,025); con un confronto solo è il livello semplice');
    // tre varianti: due confronti, Holm; BH sui secondari di tutte le righe
    const def3 = def2({ variants: [{ id: IDA, name: 'A', layer: null }, { id: IDB, name: 'B', layer: 'harness' }, { id: IDC, name: 'C', layer: 'prompt' }] });
    const runs3 = runsOf({ n: 12, pa: 0.1, pb: 0.9 });
    let t = runs3[runs3.length - 1].t;
    for (let i = 0; i < 12; i++) runs3.push({ sid: 'c' + i, variant: IDC, state: 'ok', t: t += HOUR, fp: fresh(f => { f.prompt.P9.value = 'aaaaaaaaaaaaaaa7'; f.outcomes.O2.value = i < 4 ? 'yes' : 'no'; }) });
    const r3 = XP.analyse(def3, runs3);
    const n3 = XP.numbersOf(r3);
    const c1r = r3.comparisons[1].rows[0];
    ok(n3.family.primary === 2 && n3.family.secondary === 14 && n3.comparisons[0].rows[0].pass && !c1r.pass && c1r.tier === (r3.comparisons[1].blocked || !r3.comparisons[1].clean ? 'unreadable' : (c1r.cell.lo > 0 || c1r.cell.hi < 0) ? 'chance' : 'none'),
      `molti confronti: il principale con Holm sui ${n3.family.primary} confronti con il controllo, i secondari con BH su ${n3.family.secondary} righe`);
    // Holm vero: B 3/12 contro 9/12 (p 0,039) passa da solo al 5%, non con due confronti (serve p ≤ 0,025)
    const o2 = (ka, kb) => runsOf({ mutA: (f, i) => { f.outcomes.O2.value = i < ka ? 'yes' : 'no'; }, mutB: (f, i) => { f.outcomes.O2.value = i < kb ? 'yes' : 'no'; } });
    const hRuns = o2(3, 9);
    const solo = XP.numbersOf(XP.analyse(def2(), hRuns)).comparisons[0].rows[0];
    let th = hRuns[hRuns.length - 1].t;
    for (let i = 0; i < 12; i++) hRuns.push({ sid: 'c' + i, variant: IDC, state: 'ok', t: th += HOUR, fp: fresh(f => { f.prompt.P9.value = 'aaaaaaaaaaaaaaa7'; f.outcomes.O2.value = i < 3 ? 'yes' : 'no'; }) });
    const hr = XP.analyse(def3, hRuns);
    const hb = hr.comparisons[0].rows[0];
    // CMP-STAT-39 R3: l'intervallo esclude lo 0 ma Holm non passa → "può uscire per caso: da confermare", mai "nessuna differenza chiara"
    const hw = both(() => XP.describe(hr, def3)), hrow = hw.en.comparisons[0].rows[0], hrowIt = hw.it.comparisons[0].rows[0];
    ok(solo.tier === 'supports' && hb.cell.p > 0.025 && hb.cell.p <= 0.05 && hb.cell.lo > 0 && !hb.pass && hb.tier === 'chance' && hr.comparisons[0].verdict === null &&
      hrow.text === 'Among 2 comparisons a difference like this can appear by chance: to be confirmed with a new experiment.' && hrowIt.text === 'Tra 2 confronti una differenza così può uscire per caso: da confermare con un esperimento nuovo.' &&
      hw.en.comparisons[0].badge.state === 'confirm',
      `Holm: p ${hb.cell.p.toFixed(4)} con due confronti con il controllo non passa (al 5% semplice passerebbe): «può uscire per caso, da confermare» (CMP-STAT-39 R3)`);
    // BH sui secondari: O6 0/12 contro 5/12 (p 0,037) passa al 5% semplice, non con BH su 7 righe (serve p ≤ 0,014);
    // O6 0/12 contro 7/12 passa BH ma resta "da confermare": un esito secondario non dà mai la frase dell'esperimento
    const o6 = kb => XP.analyse(def2(), runsOf({ mutA: f => { f.outcomes.O6.value = { loops: 0, stuck: 0, flaky: 0 }; }, mutB: (f, i) => { f.outcomes.O6.value = { loops: i < kb ? 1 : 0, stuck: 0, flaky: 0 }; } }));
    const b5 = o6(5), b7 = o6(7);
    const s5 = b5.comparisons[0].rows.find(r => r.outcome === 'O6'), s7 = b7.comparisons[0].rows.find(r => r.outcome === 'O6');
    const w7 = both(() => XP.describe(b7, def2()));
    const w5 = both(() => XP.describe(b5, def2())), t5 = w5.en.comparisons[0].rows.find(r => r.outcome === 'O6').text;
    // R3: "nessuna differenza chiara" solo quando l'intervallo comprende lo 0
    const noneOk = w5.en.comparisons[0].rows.every((r, i) => { const c = b5.comparisons[0].rows.find(x => x.outcome === r.outcome); return !c || !c.cell || r.text !== 'No clear difference.' || !(c.cell.lo > 0 || c.cell.hi < 0); });
    ok(b5.family.secondary === 7 && s5.cell.p <= 0.05 && s5.cell.p > 0.1 / 7 && s5.cell.lo > 0 && !s5.pass && s5.tier === 'chance' && t5 === 'Among 7 comparisons a difference like this can appear by chance: to be confirmed with a new experiment.' && noneOk &&
      s7.pass && s7.tier === 'confirm' && b7.comparisons[0].verdict === 'supports' && b7.comparisons[0].rows.filter(r => r.tier === 'supports').length === 1 &&
      /secondary outcome/.test(w7.en.comparisons[0].rows.find(r => r.outcome === 'O6').text),
      `BH: un secondario con p ${s5.cell.p.toFixed(4)} non passa (BH su 7 righe); uno che passa (p ${s7.cell.p.toFixed(4)}) resta "da confermare", mai "sostiene"`);
    // il principale cambiato dopo i dati: tutto secondario, nessuna frase dell'esperimento
    const rc = XP.analyse(def2({ primaryChanged: true }), runsOf());
    const nc = XP.numbersOf(rc);
    ok(nc.primary === null && nc.comparisons[0].verdict === null && nc.comparisons[0].rows.every(r => !r.primary && r.tier !== 'supports') && nc.comparisons[0].rows.every(r => !r.advised || r.outcome === 'O2'),
      'esito principale cambiato dopo i dati: tutti gli esiti secondari (con BH), al massimo "da confermare"');
    // pochi dati: meno di MIN_N per variante
    const rf = XP.analyse(def2(), runsOf({ n: 7 }));
    const wf = both(() => XP.describe(rf, def2()));
    ok(XP.numbersOf(rf).comparisons[0].rows.every(r => r.tier === 'few') && /^Not enough data: A has 7 runs with this outcome \(3 more to reach the minimum of 10\); B has 7 runs/.test(wf.en.comparisons[0].rows[0].text),
      `pochi dati: sotto 10 corse "dati insufficienti", con quante ne mancano (${wf.en.comparisons[0].rows[0].text.slice(0, 100)})`);
    // le parole: mai causa, perché, meglio; sempre la frase sulle corse non a caso; la frase dell'esperimento come detto
    const w = both(() => XP.describe(XP.analyse(def2(), runsOf()), def2()));
    const sup = w.en.comparisons[0].rows[0].text;
    ok(!FORBIDDEN.test(j(w)) && w.en.tail === 'Runs were not assigned at random and conditions can change between runs; what Platypus does not measure is not checked.' && w.it.tail.startsWith('Le corse non sono state assegnate a caso') &&
      /^The experiment supports a difference with variant B \(only the harness was changed\): 25% vs 75%, \+50 points \(95% \+\d+ … \+\d+\), n = 12 vs 12\.$/.test(sup),
      `parole: mai causa, perché, meglio (it, en); la frase sulle corse non assegnate a caso; «${sup}»`);
  }

  console.log('esperimenti: le corse consigliate, l\'ordine');
  {
    // i numeri dello statistico (k6s/propcc.js): proporzioni con la correzione di continuità, medie, tempo e costo
    const prop = [[0.6, 0.2, 103], [0.5, 0.2, 107], [0.65, 0.3, 45], [0.45, 0.3, 49], [0.75, 0.3, 38], [0.35, 0.3, 45], [0.2, 0.2, 72], [0.15, 0.2, 59]];
    const mean = [[0.5, 64], [0.8, 26], [1.0, 17], [1.2, 12]];
    const badP = prop.filter(([pb, d, n]) => XP.advisedProp(pb, d) !== n), badM = mean.filter(([d, n]) => XP.advisedMean(1, d) !== n);
    const o3 = [XP.advisedMean(0.6, Math.log(1.25)), XP.advisedMean(0.9, Math.log(1.25)), XP.advisedMean(0.6, Math.log(1 / 0.7))];
    ok(!badP.length && !badM.length && j(o3) === j([115, 257, 46]),
      `corse consigliate: le otto proporzioni (103, 107, 45, 49, 38, 45, 72, 59), le medie per d = 0,5…1,2 (64, 26, 17, 12) e tempo e costo (115, 257, 46) come lo statistico`);
    // arrotondate a 5, almeno MIN_N; la differenza più piccola visibile; prima di 5 corse, la quota prudente o l'attesa
    const a1 = XP.advise('O2', [1, 0, 1, 0, 1, 0, 1, 0, 1, 0], [1, 0, 1, 0, 1, 0, 1, 0, 1, 0], {});
    const a2 = XP.advise('O2', [1, 0], [1, 1], {});
    const a3 = XP.advise('O3.active', [1, 2], [1, 2], {});
    const a4 = XP.advise('O3.active', [0, 0.6, 1.2, 0.3, 0.9], [0, 0.6, 1.2, 0.3, 0.9], { stated: 0.8 });
    ok(a1.n === 107 && a1.shown === 110 && near(a1.mdd, 0.626, 0.001) && a2.pFrom === 'worst' && a2.pbar === 0.5 && a3.wait && XP.advise('O3.active', [], [], { history: { 'O3.active': { n: 25, sd: 1, mean: 3 } } }).n === XP.advisedMean(1, Math.log(1.25)) && XP.advise('O3.active', [], [], { history: { 'O3.active': { n: 19, sd: 1, mean: 3 } } }).wait && a4.sdFrom === 'runs' && a4.delta.from === 'stated' && a4.shown % 5 === 0,
      'corse consigliate: 107 → circa 110 (multipli di 5); con 10 corse per lato si vedono solo 63 punti; prima di 5 corse la quota del 50% o la varianza dello storico (≥ 20 sessioni), se no si aspetta');
    const wa = both(() => XP.describe(XP.analyse(def2({ planned: null }), runsOf({ n: 3 })), def2({ planned: null }))); // K8: prima che le corse previste si fissino
    ok(/The advised number appears after 5 runs per variant/.test(wa.en.comparisons[0].rows[0].advised.text) === false && /about 110/.test(wa.en.comparisons[0].rows[0].advised.text) && /50%/.test(wa.en.comparisons[0].rows[0].advised.basis) && /estimate, it changes as runs come in/.test(wa.en.comparisons[0].rows[0].advised.text),
      `corse consigliate: con 3 corse, la quota del 50% (${wa.en.comparisons[0].rows[0].advised.text})`);
    const dl = [XP.deltaOf('O2'), XP.deltaOf('O8'), XP.deltaOf('O5', undefined, 10), XP.deltaOf('O3.cost'), XP.deltaOf('O2', 15), XP.deltaOf('O3.cost', 0.7)];
    ok(dl[0].delta === 0.2 && dl[1].delta === 0.15 && near(dl[2].delta, 3, 1e-9) && near(dl[3].delta, Math.log(1.25), 1e-12) && dl[4].delta === 0.15 && dl[4].from === 'stated' && near(dl[5].delta, Math.log(1 / 0.7), 1e-12),
      'δ: 20 punti, 15 per O8, il 30% della media del controllo per i tassi, ln 1,25 per tempo e costo; detto da Max se c\'è; mai la differenza vista');
    // l'indice d'ordine U e i blocchi
    const blocks = XP.analyse(def2(), runsOf({ order: 'blocks' }));
    const cb = XP.numbersOf(blocks).comparisons[0];
    const wb = both(() => XP.describe(blocks, def2()));
    const alt = XP.numbersOf(XP.analyse(def2(), runsOf())).comparisons[0];
    ok(cb.U === 1 && cb.blocked && cb.verdict === null && cb.rows[0].tier === 'unreadable' && wb.en.comparisons[0].badge.text === 'RUNS IN BLOCKS' &&
      wb.en.comparisons[0].rows.filter(r => r.values).every(r => r.text === 'Not readable: runs in blocks (see above).') && wb.it.comparisons[0].rows.filter(r => r.values).every(r => r.text === 'Non leggibile: corse a blocchi (vedi sopra).') && wb.en.comparisons[0].status.some(s => s.kind === 'blocked' && /^Runs in blocks: almost all runs of A came before those of B\./.test(s.text)) && near(alt.U, 0.542, 0.001) && !alt.blocked && XP.orderIndex([1, 2], [1, 2]) === 0.5,
      `ordine: U = 1 (tutto A prima di B) → corse a blocchi, niente frase dell'esperimento; alternate U = ${alt.U.toFixed(3)}`);
    // U = 0,847 (A×10, B×11, A, A, B): sopra 0,8 → a blocchi; una corsa per lato (U = 1) → nessun avviso, servono 2 per lato
    const r85 = runsOf(), as = r85.filter(r => r.variant === IDA), bs = r85.filter(r => r.variant === IDB);
    const seq = [...as.slice(0, 10), ...bs.slice(0, 11), as[10], as[11], bs[11]];
    seq.forEach((r, i) => { r.t = T0 + (i + 1) * HOUR; });
    const c85 = XP.numbersOf(XP.analyse(def2(), seq)).comparisons[0];
    const one = XP.analyse(def2(), runsOf({ n: 1 }));
    const c1 = XP.numbersOf(one).comparisons[0];
    const w1 = both(() => XP.describe(one, def2()));
    ok(near(c85.U, 122 / 144, 1e-9) && c85.blocked && c85.verdict === null && c1.U === 1 && !c1.blocked && !w1.en.comparisons[0].status.some(s => s.kind === 'blocked'),
      `ordine: U = ${c85.U.toFixed(3)} (sopra 0,8) → a blocchi; 1 + 1 corse (U = 1) → nessun avviso di blocchi`);
    // l'ordine bilanciato suggerito: ogni blocco di 2k ha ogni variante due volte, a specchio
    const sch = XP.schedule(EXP, 3, 4);
    const okBlocks = [0, 1, 2, 3].every(b => { const s = sch.slice(b * 6, b * 6 + 6); return [0, 1, 2].every(v => s.filter(x => x === v).length === 2) && j(s.slice(3)) === j(s.slice(0, 3).reverse()); });
    ok(okBlocks && j(XP.schedule(EXP, 3, 4)) === j(sch) && XP.numbersOf(XP.analyse(def2(), [])).next === [IDA, IDB][XP.schedule(EXP, 2, 1)[0]],
      'ordine bilanciato: blocchi di 2k, ogni variante due volte, la seconda metà rovescia la prima (AB BA); fisso per l\'esperimento; il prossimo è la posizione dopo le corse messe');
    // i nomi dentro un blocco separati, i blocchi da " · " (CMP-CLI-5: prima "haikusonnet sonnethaiku")
    const d2 = def2(), r0 = XP.analyse(d2, []);
    const nextText = XP.describe(r0, d2).next.text;
    const names = r0.order;
    ok(XP.orderText(['haiku', 'sonnet', 'sonnet', 'haiku'], 2) === 'haiku sonnet · sonnet haiku' && XP.orderText(['a', 'b', 'c'], 3) === 'a b c' && names.length === 8 &&
      nextText.includes(': ' + names[0] + ' ' + names[1] + ' · ' + names[2] + ' ' + names[3] + ' · ') && nextText.includes(XP.orderText(names, 2)) && !nextText.includes(names[0] + names[1]),
      'ordine bilanciato (CMP-CLI-5): nel testo del motore i nomi di un blocco sono separati e i blocchi divisi da " · "');
  }

  console.log('esperimenti: definizioni, corse, marcatore');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-k6-'));
  try {
    const store = mkStore('reject');
    const fpc = store.collection('fingerprints');
    const { x, saved, clock } = mkX(store);
    // gli ingressi
    const bads = [
      [{ op: 'create', name: '', variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] }, 'name'],
      [{ op: 'create', name: NAME, variants: [{ name: 'A' }] }, 'variants'],
      [{ op: 'create', name: NAME, variants: [{ name: 'A' }, { name: 'a', layer: 'harness' }] }, 'variants'],
      [{ op: 'create', name: NAME, variants: [{ name: 'A' }, { name: 'B con spazi', layer: 'harness' }] }, 'variants'],
      [{ op: 'create', name: NAME, variants: [{ name: 'A' }, { name: 'B' }] }, 'layer'],
      [{ op: 'create', name: NAME, variants: [{ name: 'A' }, { name: 'B', layer: 'mario' }] }, 'layer'],
      [{ op: 'create', name: NAME, slug: 'con spazi', variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] }, 'slug'],
      [{ op: 'create', name: NAME, primary: 'O99', variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] }, 'primary'],
      [{ op: 'create', name: NAME, delta: { O2: -5 }, variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] }, 'delta'],
      [{ op: 'create', name: NAME, control: 5, variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] }, 'control'],
      [{ op: 'tag', id: 'mario', sid: 's1', variant: IDA }, 'experiment'],
      [{ op: 'boh' }, 'op'], [null, 'op'],
    ];
    const got = bads.map(([b]) => x.apply(b));
    ok(got.every((r, i) => !r.ok && r.reason === bads[i][1] && !j(r).includes('Mario') && !j(r).includes('mario')) && saved.calls === 0,
      `ingressi: ogni errore è un codice (${got.map(r => r.reason).join(', ')}), mai il valore ricevuto; niente salvato`);
    const cr = x.apply({ op: 'create', name: NAME, task: TASK, variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }], delta: { O2: 15 } });
    const id = cr.id;
    const d0 = saved.defs[id];
    ok(cr.ok && /^[0-9a-f]{16}$/.test(id) && d0.name === NAME && d0.task === TASK && d0.slug === 'verificatore-di-mario-sul-cruscotto' && d0.control === d0.variants[0].id && d0.variants[0].layer === null && d0.primary === 'O2' && d0.delta.O2 === 15 && !d0.locked && store.collection('experiment_runs').count({}) === 0,
      'crea: id generato; nome, compito, slug (dal nome), varianti e δ solo nelle opzioni; controllo la prima variante; esito principale O2');
    const dup = x.apply({ op: 'create', name: 'altro', slug: d0.slug.toUpperCase(), variants: [{ name: 'A' }, { name: 'B', layer: 'loop' }] });
    ok(!dup.ok && dup.status === 409 && dup.reason === 'slug', 'crea: lo slug è unico (senza maiuscole)');
    const [VA, VB] = d0.variants.map(v => v.id);
    // le sessioni: impronte nello storico, una con il marcatore della variante B
    for (let i = 0; i < 12; i++) {
      fpc.put(fpDoc('ka' + i, PJ, T0 + (2 * i) * HOUR, fresh(f => { f.outcomes.O2.value = i < 3 ? 'yes' : 'no'; })));
      fpc.put(fpDoc('kb' + i, PJ, T0 + (2 * i + 1) * HOUR, fresh(f => { withJira(f); f.outcomes.O2.value = i < 9 ? 'yes' : 'no'; }), i === 11 ? C.markerHash(SECRET, d0.slug, 'b') : null));
    }
    for (let i = 0; i < 25; i++) fpc.put(fpDoc('other' + i, PJ, T0 - (i + 1) * DAY, fresh(f => { f.prompt.P9.value = 'aaaaaaaaaaaaaaa5'; })));
    const tagBad = [x.apply({ op: 'tag', id, sid: 'ka0', variant: 'ffffffffffffffff' }), x.apply({ op: 'tag', id, sid: 'nessuna', variant: VA }), x.apply({ op: 'tag', id, sid: 'con spazi', variant: VA })];
    ok(tagBad[0].reason === 'variant' && tagBad[0].status === 404 && tagBad[1].reason === 'session' && tagBad[1].status === 404 && tagBad[2].reason === 'session' && tagBad[2].status === 400, 'metti: variante sconosciuta 404, sessione non nello storico 404, id non valido 400');
    for (let i = 0; i < 12; i++) x.apply({ op: 'tag', id, sid: 'ka' + i, variant: VA });
    for (let i = 0; i < 11; i++) x.apply({ op: 'tag', id, sid: 'kb' + i, variant: VB });
    const docs = store.collection('experiment_runs').find({});
    const all = strings(docs).join('\n');
    ok(docs.length === 23 && docs.every(d => d.how === 'office' && d.project === PJ && d.v === F.VERSION && LAYERS.every(l => /^[0-9a-f]{16}$/.test(d.setup[l]))) && !/Mario|verificatore|cruscotto|grafico/i.test(all) && saved.defs[id].locked === clock.now,
      'metti: una corsa per sessione con id generati, versione, i quattro HMAC; nessun nome nello store; l\'esito principale si blocca alla prima corsa');
    // il marcatore: kb11 ha l'HMAC del marcatore "verificatore-di-mario-sul-cruscotto / b" (senza maiuscole)
    const m = x.map({ fresh: true });
    const e11 = m.eff.get('kb11');
    const mdoc = store.collection('experiment_runs').get('kb11|marker');
    ok(e11 && e11.exp === id && e11.variant === VB && e11.how === 'marker' && mdoc && !strings(mdoc).some(s => /platypus-exp|cruscotto|mario/i.test(s)) && !('marker' in (fpc.get('kb11') || {})),
      'marcatore: riconosciuto per HMAC al calcolo (senza maiuscole); diventa una corsa "dal marcatore"; il testo non si salva mai (CMP-PRIV-13)');
    // dopo il blocco: le varianti non si cambiano; l'esito principale sì, e tutto diventa secondario
    const ed = x.apply({ op: 'edit', id, variants: [{ name: 'A' }, { name: 'C', layer: 'loop' }] });
    const ed2 = x.apply({ op: 'edit', id, name: NAME + ' 2' });
    ok(!ed.ok && ed.status === 409 && ed.reason === 'locked' && ed2.ok && saved.defs[id].name === NAME + ' 2' && !saved.defs[id].primaryChanged, 'cambia: dopo la prima corsa le varianti no (409 locked); il nome sì');
    // i risultati dal servizio (K8: le corse previste fissate a 10, come in def2)
    x.defs[id].planned = 10; x.defs[id].plannedFrom = 'advised';
    const res = await x.results(id);
    ok(res.ok && res.numbers.variants.every(v => v.counted === 12) && res.numbers.comparisons[0].clean && res.numbers.comparisons[0].verdict === 'supports' && !FORBIDDEN.test(j(res.result)),
      `risultati: dalle impronte dello storico, 12 corse per variante, pulito (${res.numbers.comparisons[0].rows[0].tier})`);
    const r404 = await x.results('ffffffffffffffff'), r400 = await x.results('mario');
    ok(r404.status === 404 && r400.status === 400 && !j(r400).includes('mario'), 'risultati: un esperimento sconosciuto 404, un id non valido 400, senza eco');
    // messa due volte: kb11 dall'ufficio in A (il marcatore dice B)
    x.apply({ op: 'tag', id, sid: 'kb11', variant: VA });
    const tw = x.map({ fresh: true }).eff.get('kb11');
    const rt = await x.results(id);
    ok(tw.twice && rt.numbers.leftOut.some(l => l.sid === 'kb11' && l.why === 'twice') && x.listing().runs.find(r => r.sid === 'kb11').twice, 'messa due volte: ufficio A e marcatore B → non conta finché Max non sceglie');
    const rs0 = x.apply({ op: 'resolve', sid: 'kb11', keep: 'boh' });
    const rs = x.apply({ op: 'resolve', sid: 'kb11', keep: 'marker' });
    const after = x.map({ fresh: true }).eff.get('kb11');
    ok(rs0.reason === 'keep' && rs.ok && after && !after.twice && after.how === 'marker' && after.variant === VB && !store.collection('experiment_runs').get('kb11|office'), 'scegli: tenere il marcatore toglie la corsa dall\'ufficio');
    // togliere una corsa dal marcatore la mette da parte (resta da parte anche dopo un nuovo calcolo)
    x.apply({ op: 'untag', sid: 'kb11' });
    const parked = store.collection('experiment_runs').get('kb11|marker');
    ok(parked && parked.off === true && !x.map({ fresh: true }).eff.has('kb11'), 'togli: una corsa dal marcatore resta da parte (off), e il marcatore non la rimette');
    // l'esito principale cambiato dopo i dati
    x.apply({ op: 'edit', id, primary: 'O8' });
    const rpc = await x.results(id);
    ok(saved.defs[id].primaryChanged && rpc.numbers.primaryChanged && rpc.numbers.primary === null && rpc.numbers.comparisons[0].verdict === null, 'cambia: l\'esito principale cambiato dopo i dati → tutto secondario');

    // i tipi: una sessione di un esperimento sta nel suo esperimento, mai in un tipo; un'etichetta su di lei è 409
    const kinds = new KM.Kinds({ history: fakeHistory(store), secret: SECRET, clock: () => clock.now, cacheMs: 0, experimentOf: sid => x.experimentOf(sid) });
    const ek = kinds.kindOf('ka0'), ok5 = kinds.kindOf('other0');
    const lab = kinds.apply({ op: 'create', sessions: ['ka0'] });
    ok(ek.source === 'experiment' && ek.id === id && ok5.source === 'p9' && !kinds.kinds().some(k => k.sessions.includes('ka0')) && !lab.ok && lab.status === 409 && lab.reason === 'experiment',
      'tipi: un esperimento vince su etichette e prima richiesta; le sue sessioni non stanno in nessun tipo; metterle in un tipo → 409');
    // gli SCHEMI per progetto: le corse dell'esperimento restano fuori, con la riga in fondo; un esperimento non è un ambito
    const sc = PT.scopeOf({ history: fakeHistory(store), kinds, version: () => F.VERSION }, { project: PJ });
    const foot = both(() => PT.describe({ enough: false, n: sc.sids.length }, sc.scope).foot);
    ok(sc.ok && sc.sids.length === 26 && sc.sids.includes('kb11') && sc.scope.experimentRuns === 23 && !sc.sids.some(s => /^k[ab]/.test(s) && s !== 'kb11') && /23 sessions of experiments left out: see EXPERIMENTS/.test(foot.en.join(' ')) && /23 sessioni di esperimenti lasciate fuori/.test(foot.it.join(' ')),
      `SCHEMI per progetto: le ${sc.scope.experimentRuns} corse escono, con la riga in fondo (${foot.en.join(' ')})`);
    const asKind = PT.scopeOf({ history: fakeHistory(store), kinds, version: () => F.VERSION }, { kind: id });
    ok(PT.validate(new URLSearchParams('experiment=' + id)).ok === false && !asKind.ok && asKind.status === 404, 'SCHEMI: un esperimento non è un ambito (né come parametro né come tipo)');

    // conservazione: experiment_runs segue le sessioni (almeno quanto le impronte)
    const ret = req('retention').retentionFromSettings ? req('retention').retentionFromSettings({ storeKeepSessions: 30 }) : null;
    ok(!ret || (ret.experiment_runs === ret.fingerprints && ret.experiment_runs === 30), `conservazione: le corse seguono le sessioni come le impronte (${ret ? ret.experiment_runs : 'n/d'} giorni)`);

    // "Dimentica": le corse del progetto se ne vanno; l'esperimento senza più corse se ne va con i suoi nomi
    const other = x.apply({ op: 'create', name: 'Senza corse', variants: [{ name: 'A' }, { name: 'B', layer: 'prompt' }] });
    const removed = x.forget(new Set([PJ]), new Set());
    ok(removed === 1 && store.collection('experiment_runs').count({}) === 0 && !saved.defs[id] && saved.defs[other.id] && !x.experimentOf('ka0'),
      'Dimentica: le corse del progetto se ne vanno; l\'esperimento rimasto senza corse se ne va con il nome; quello mai usato resta');
    // cancellare: le corse se ne vanno, le sessioni tornano nei loro tipi
    const del = x.apply({ op: 'delete', id: other.id });
    ok(del.ok && !saved.defs[other.id] && x.apply({ op: 'delete', id: other.id }).status === 404, 'cancella: via l\'esperimento; una seconda volta 404');
    // le opzioni rovinate a mano: si leggono solo le definizioni valide
    const clean = XP.cleanDefs({ [EXP]: { name: NAME, slug: 'ok', variants: [{ id: IDA, name: 'A' }, { id: IDB, name: 'B', layer: 'harness' }] }, bbbbbbbbbbbbbbbb: { name: 'x', slug: 'ok', variants: [] }, 'non-un-id': { name: 'x' }, cccccccccccccccc: { name: 'y', slug: 'OK', variants: [{ id: IDA, name: 'A' }, { id: IDB, name: 'B', layer: 'loop' }] } });
    ok(j(Object.keys(clean)) === j([EXP]) && clean[EXP].control === IDA, 'opzioni: si leggono solo le definizioni valide, slug unici');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  console.log('esperimenti: le opzioni lette in tempo e l\'istantanea (CMP-EXP-1)');
  {
    // H7 come la calcola harness.js: le modalità di Platypus, stimate se lette a sessione finita (live false)
    const H7 = (label, guard = 'off') => ({ value: { feedback: { elder: 'on' }, guard }, label });
    const onTimeFp = mut => fresh(f => { f.harness.H7 = H7('estimated'); if (mut) mut(f); });      // a richiesta, entro un giorno
    const liveFp = mut => fresh(f => { f.harness.H7 = H7('measured'); if (mut) mut(f); });         // a fine sessione, in ufficio
    const lateFp = mut => { const f = U.base(); f.harness.H7 = H7('estimated'); if (mut) mut(f); return f; }; // più di un giorno dopo
    const END = 40 * 60000;
    // un esperimento con 12 + 12 corse; at(i): dopo quanto dalla fine della corsa si calcola l'impronta
    const setup = async ({ make, at, layer = 'harness', mutB = null }) => {
      const store = mkStore('reject');
      const { x } = mkX(store);
      const cr = x.apply({ op: 'create', name: 'Opzioni ' + layer, variants: [{ name: 'A' }, { name: 'B', layer }] });
      const d = x.listing().experiments.find(e => e.id === cr.id);
      const put = (mk, i) => {
        for (const [p, v] of [['oa', 0], ['ob', 1]]) {
          const sid = p + i, t = T0 + (2 * i + v) * HOUR;
          store.collection('sessions').put({ _id: sid, project: PJ, t, end: t + END });
          const fp = mk(f => { f.outcomes.O2.value = i < (v ? 10 : 3) ? 'yes' : 'no'; if (v) { withJira(f); if (mutB) mutB(f); } });
          store.collection('fingerprints').put({ _id: sid, project: PJ, t, ...CS.toDoc(fp, { at: t + END + at(i) }) });
        }
      };
      for (let i = 0; i < 12; i++) put(make, i);
      x.defs[cr.id].planned = 10; x.defs[cr.id].plannedFrom = 'advised'; // K8: le corse previste, come in def2
      for (let i = 0; i < 12; i++) { x.apply({ op: 'tag', id: cr.id, sid: 'oa' + i, variant: d.variants[0].id }); x.apply({ op: 'tag', id: cr.id, sid: 'ob' + i, variant: d.variants[1].id }); }
      return { store, x, id: cr.id };
    };
    const inLang = async (lang, p) => { const prev = i18n.getLang(); i18n.setLang(lang); try { return await p(); } finally { i18n.setLang(prev); } };
    // 1. a richiesta, corse di 1–20 ore prima: lo stesso esito che a fine sessione
    const od = await setup({ make: onTimeFp, at: i => (1 + i * 1.7) * HOUR });
    const lv = await setup({ make: liveFp, at: () => 0 });
    const rod = await od.x.results(od.id), rlv = await lv.x.results(lv.id);
    const cod = rod.numbers.comparisons[0], clv = rlv.numbers.comparisons[0];
    ok(cod.verdict === 'supports' && clv.verdict === 'supports' && !cod.partly && !rod.numbers.late.length && j(rod.numbers.comparisons[0].rows[0]) === j(rlv.numbers.comparisons[0].rows[0]) && !rod.result.late.length,
      `opzioni in tempo: impronte a richiesta 1–20 ore dopo le corse (H7 stimata) danno lo stesso esito di quelle a fine sessione (${cod.verdict} / ${clv.verdict})`);
    const snaps = od.store.collection('experiment_runs').find({}).map(r => r.settings);
    ok(snaps.length === 24 && snaps.every(h => /^[0-9a-f]{16}$/.test(h)) && new Set(snaps).size === 1,
      'istantanea: alla prima lettura in tempo ogni corsa ha l\'HMAC delle sue opzioni (uguali: A e B differiscono solo nei server MCP)');
    // 2. un ricalcolo più di un giorno dopo (una VERSION nuova): l'istantanea resta, l'esito anche
    for (let i = 0; i < 12; i++) for (const [p, v] of [['oa', 0], ['ob', 1]]) {
      const sid = p + i, t = T0 + (2 * i + v) * HOUR;
      const fp = lateFp(f => { f.outcomes.O2.value = i < (v ? 10 : 3) ? 'yes' : 'no'; if (v) withJira(f); });
      od.store.collection('fingerprints').put({ _id: sid, project: PJ, t, ...CS.toDoc(fp, { at: t + END + 3 * DAY }) });
    }
    const rbump = await od.x.results(od.id);
    const snaps2 = od.store.collection('experiment_runs').find({}).map(r => r.settings);
    ok(rbump.numbers.comparisons[0].verdict === 'supports' && !rbump.numbers.comparisons[0].partly && !rbump.numbers.late.length && j(snaps2) === j(snaps),
      `istantanea: ricalcolate 3 giorni dopo, le opzioni si controllano con l\'istantanea presa in tempo (mai riscritta); l\'esito resta (${rbump.numbers.comparisons[0].verdict})`);
    // 3. calcolate la prima volta 3 giorni dopo: nessuna istantanea, controllato in parte, con la data
    const old = await setup({ make: lateFp, at: () => 3 * DAY });
    const rold = await inLang('en', () => old.x.results(old.id));
    const roldIt = await inLang('it', () => old.x.results(old.id));
    ok(rold.numbers.comparisons[0].partly && rold.numbers.comparisons[0].verdict === null && old.store.collection('experiment_runs').find({}).every(r => !r.settings) &&
      /^Read from the settings more than a day after the run \((on|between) \d+ \w+( and \d+ \w+)?\), not checked: .*\(H2\) of runs A1–A12, B1–B12\.$/.test(rold.result.late[0] || '') && !/today/.test(j(rold.result)) &&
      /^Letto dalle opzioni più di un giorno dopo la corsa \((il|tra il) /.test(roldIt.result.late[0] || '') && !/oggi/.test(j(roldIt.result)),
      `opzioni lette tardi, senza istantanea: controllato in parte, con la data (${(rold.result.late[0] || '').slice(0, 110)})`);
    // 4. due istantanee diverse (B ha un agente in più) e impronte poi ricalcolate tardi: non pulito, con la riga
    const addAgent = f => { f.harness.H5.value = { ...f.harness.H5.value, agents: ['verifier', 'revisore'] }; };
    const df = await setup({ make: onTimeFp, at: () => 2 * HOUR, layer: 'prompt', mutB: f => { f.prompt.P9.value = 'aaaaaaaaaaaaaaa7'; f.harness.H3.value = U.base().harness.H3.value; addAgent(f); } });
    const rdf0 = await df.x.results(df.id);
    for (let i = 0; i < 12; i++) for (const [p, v] of [['oa', 0], ['ob', 1]]) {
      const sid = p + i, t = T0 + (2 * i + v) * HOUR;
      const fp = lateFp(f => { f.outcomes.O2.value = i < (v ? 10 : 3) ? 'yes' : 'no'; if (v) { f.prompt.P9.value = 'aaaaaaaaaaaaaaa7'; addAgent(f); } });
      df.store.collection('fingerprints').put({ _id: sid, project: PJ, t, ...CS.toDoc(fp, { at: t + END + 3 * DAY }) });
    }
    const rdf = await inLang('en', () => df.x.results(df.id));
    const st = rdf.result.comparisons[0].status.find(s => s.kind === 'unclean');
    ok(j(rdf0.numbers.comparisons[0].notClean) === j(['harness']) && j(rdf.numbers.comparisons[0].notClean) === j(['harness']) && rdf.numbers.comparisons[0].verdict === null && !rdf.numbers.comparisons[0].partly &&
      st && /settings recorded at the time of the runs \(H2–H9\); which part is no longer known/.test(st.text),
      `istantanee diverse: non pulito, "${st ? st.text.slice(0, 100) : '—'}"`);
    const itx = await inLang('it', () => df.x.results(df.id));
    ok(itx.result.comparisons[0].status.some(s => s.kind === 'unclean' && /opzioni registrate al momento delle corse \(H2–H9\); quale parte, non si sa più/.test(s.text)),
      'istantanee diverse: la riga anche in italiano');
  }

  console.log('esperimenti: il peso degli strati (K7)');
  {
    // il riferimento dello statistico (.review/2.21/k7s/ratio2.js, st()): CPC = c̄/p̂, se² = var(u)/n con u_i = c_i/c̄ − s_i/p̂
    const st = (c, sv) => { const n = c.length, C = c.reduce((a, b) => a + b, 0) / n, P = sv.reduce((a, b) => a + b, 0) / n; const inf = c.map((x, i) => x / C - sv[i] / P); const m = inf.reduce((a, b) => a + b, 0) / n; return { cpc: C / P, se2: inf.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1) / n }; };
    const T9 = 2.262; // t al 97,5% con 9 gradi di libertà (ratio2.js): df = min n − 1 = 9
    const costA = i => 1 + 0.2 * i, costB = i => 1.5 + 0.1 * i;
    const setCost = c => (f, i) => { f.outcomes.O3.value.costUSD = c(i); };
    const r = XP.analyse(def2(), runsOf({ n: 10, pa: 0.3, pb: 0.7, mutA: setCost(costA), mutB: setCost(costB) }));
    const w = r.comparisons[0].weights;
    const cA = Array.from({ length: 10 }, (_, i) => costA(i)), cB = Array.from({ length: 10 }, (_, i) => costB(i));
    const sA = Array.from({ length: 10 }, (_, i) => (i < 3 ? 1 : 0)), sB = Array.from({ length: 10 }, (_, i) => (i < 7 ? 1 : 0));
    const a = st(cA, sA), b = st(cB, sB), L = Math.log(b.cpc / a.cpc), se = Math.sqrt(a.se2 + b.se2);
    const rel = (x, y) => Math.abs(x - y) <= 2e-3 * Math.abs(y);
    ok(w.cpc && w.cpc.df === 9 && near(w.cpc.ratio, Math.exp(L), 1e-9) && rel(w.cpc.lo, Math.exp(L - T9 * se)) && rel(w.cpc.hi, Math.exp(L + T9 * se)) && near(w.cpc.cpcC, a.cpc, 1e-9) && near(w.cpc.cpcV, b.cpc, 1e-9),
      `costo per corsa chiusa: il rapporto e l'intervallo del metodo delta con t(df = min n − 1) (×${w.cpc.ratio.toFixed(3)}, ${w.cpc.lo.toFixed(3)} … ${w.cpc.hi.toFixed(3)}; atteso ×${Math.exp(L).toFixed(3)}, ${Math.exp(L - T9 * se).toFixed(3)} … ${Math.exp(L + T9 * se).toFixed(3)})`);
    const wt = both(() => XP.describe(r, def2())).en.comparisons[0].weights;
    ok(/^Cost per run closed with evidence: A \$[\d.]+ · B \$[\d.]+; \d\.\d\d times \(95% \d\.\d\d to \d\.\d\d times\), n = 10 vs 10\.$/.test(wt.cpc) && /cost per run closed with evidence \d\.\d\d times \(95% \d\.\d\d to /.test(wt.sentence),
      `costo per corsa chiusa: sempre con l'intervallo, nella riga e nella frase per la persona (${wt.cpc} | ${wt.sentence})`);
    // fuori dalla famiglia: le righe, i gradini e le correzioni sono gli stessi con o senza C11; nessun gradino nelle righe K7
    const noC11 = f => { f.context.C11 = { value: null, label: null, reason: 'not-applicable' }; };
    const r0 = XP.analyse(def2(), runsOf({ n: 10, pa: 0.3, pb: 0.7, mutA: (f, i) => { setCost(costA)(f, i); noC11(f); }, mutB: (f, i) => { setCost(costB)(f, i); noC11(f); } }));
    const strip = n => j({ ...n, comparisons: n.comparisons.map(c => ({ ...c, weights: null })) });
    ok(strip(XP.numbersOf(r)) === strip(XP.numbersOf(r0)) && !/"tier"|"pass"|"p":/.test(j(w)) && !FORBIDDEN.test(j(both(() => XP.describe(r, def2())).en.comparisons[0].weights)),
      'peso degli strati: fuori dalla famiglia di Holm e di BH (stesse righe, stessi gradini con o senza C11), nessun gradino, nessuna parola di causa');
    // le soglie: meno di MIN_N corse con O2 sì o no, nessuna chiusa da una parte, un progetto senza test, le corse lasciate fuori
    const few = XP.analyse(def2(), runsOf({ n: 8, pa: 0.5, pb: 0.5 })).comparisons[0].weights.cpc;
    const none = XP.analyse(def2(), runsOf({ n: 10, pa: 0.5, pb: 0 }));
    const noTests = XP.analyse(def2(), runsOf({ n: 10, mutA: f => { f.outcomes.O2.value = 'no-tests'; }, mutB: f => { f.outcomes.O2.value = 'no-tests'; } })).comparisons[0].weights.cpc;
    const left = XP.analyse(def2(), runsOf({ n: 12, pa: 0.5, pb: 0.5, mutA: (f, i) => { if (i === 11) f.outcomes.O2.value = 'no-edits'; } })).comparisons[0].weights.cpc;
    const nt = both(() => XP.describe(none, def2())).en.comparisons[0].weights.cpc;
    ok(few.few && none.comparisons[0].weights.cpc.noneClosed === 'variant' && nt.startsWith('Cost per run closed with evidence: no run of B closed the task with evidence.') && noTests === null && left.leftC === 1 && left.nC === 11 && Number.isFinite(left.ratio),
      `costo per corsa chiusa: meno di 10 corse → dati insufficienti; nessuna chiusa → "no run of B…"; senza test nessuna riga; una corsa senza sì/no fuori e contata (${nt})`);
    // le righe di andamento: il rapporto delle medie geometriche (B il doppio di A → ×2), una corsa con 0 → la differenza delle medie
    const carry = k => (f, i) => { f.context.C11.value.carried.toolResults = 100000 * (1 + 0.1 * i) * k; if (k === 1 && i === 0) f.context.C11.value.carried.memory = 0; };
    const rg = XP.analyse(def2(), runsOf({ n: 10, mutA: carry(1), mutB: carry(2) })).comparisons[0].weights.rows;
    const tr0 = rg.find(x => x.key === 'carried.toolResults'), mem = rg.find(x => x.key === 'carried.memory');
    ok(tr0.mode === 'ratio' && near(tr0.ratio, 2, 1e-9) && tr0.lo < 2 && tr0.hi > 2 && mem.mode === 'abs' && Number.isFinite(mem.diff) && rg.length === XP.W_ROWS.length,
      `righe di andamento: ×2 tra le medie geometriche con l'intervallo; una corsa con 0 → differenza delle medie (${tr0.ratio}, ${mem.mode})`);
    // CMP-PARCEL-5: l'intervallo di una riga è di Welch con t sui logaritmi, rifatto a mano (non z)
    {
      const la = Array.from({ length: 10 }, (_, i) => Math.log(100000 * (1 + 0.1 * i))), lb = la.map(x => x + Math.log(2) + (x - la[0]) * 0.5);
      const mean = v => v.reduce((x, y) => x + y, 0) / v.length, vr = v => { const m = mean(v); return v.reduce((x, y) => x + (y - m) ** 2, 0) / (v.length - 1); };
      const sa = vr(la) / 10, sb = vr(lb) / 10, se = Math.sqrt(sa + sb), df = (sa + sb) ** 2 / (sa ** 2 / 9 + sb ** 2 / 9);
      const q = XC.tQuantile(0.975, df), d = mean(lb) - mean(la);
      const row = XP.weightRow(la.map(Math.exp), lb.map(Math.exp));
      ok(row.mode === 'ratio' && near(Math.log(row.lo), d - q * se, 1e-9) && near(Math.log(row.hi), d + q * se, 1e-9) && q > 2.05,
        `CMP-PARCEL-5: l'intervallo di una riga usa t di Welch (gl ${df.toFixed(1)}, t ${q.toFixed(3)}), non z`);
    }
    // CMP-PARCEL-5: le righe descrittive vogliono almeno MIN_N corse per variante: con 9 sono "dati insufficienti"
    {
      const r9 = XP.analyse(def2(), runsOf({ n: 9, mutA: carry(1), mutB: carry(2) })).comparisons[0].weights;
      const w9 = both(() => XP.describe(XP.analyse(def2(), runsOf({ n: 9 })), def2())).en.comparisons[0].weights;
      ok(r9.rows.every(x => x.few && x.ratio === undefined) && w9.rows.every(x => /^Not enough data: at least 10 runs per variant/.test(x.text) && !x.values),
        'CMP-PARCEL-5: con 9 corse per variante ogni riga descrittiva dice "dati insufficienti" e nessun rapporto');
    }
    // la preparazione non conta per la pulizia (regola 4.1): una parte fissa diversa con l'harness dichiarato resta pulito
    const big = f => { f.context.C11.value.fixed0 = 16100; f.context.C11.value.servers0 = { github: 4600, jira: 4100 }; };
    const rc = XP.analyse(def2(), runsOf({ n: 10, mutA: f => { f.context.C11.value.servers0 = { github: 4600 }; }, mutB: big }));
    ok(rc.comparisons[0].clean && !rc.comparisons[0].notClean.length, 'pulizia: la parte fissa all\'inizio (C11) diversa non rende l\'esperimento non pulito (H3 lo prende già)');
    const ws = both(() => XP.describe(rc, def2()));
    const sw = ws.it.comparisons[0].weights, se2 = ws.en.comparisons[0].weights;
    ok(sw.setup[0] === 'Parte fissa per chiamata all\'inizio, capo: A ≈12.000 · B ≈16.000 (+≈4.100 token, stima); di cui gli strumenti di jira +≈4.100 (solo in B); il resto ≈0 (prompt di sistema, strumenti di serie, elenchi).' &&
      /^Same in all runs of each variant, within 10%/.test(se2.setup[se2.setup.length - 1]) && /^B: the fixed part at the first call \+≈4,100 tokens \(estimate\), of which tools of jira \+≈4,100 \(only in B\)/.test(se2.sentence) && !/[0-9a-f]{16}/.test(j([sw, se2])),
      `preparazione: B − A dai riferimenti, senza intervallo, con la divisione per server e il resto (${sw.setup[0]} | ${se2.sentence})`);
    const sp = XP.analyse(def2(), runsOf({ n: 10, mutA: (f, i) => { f.context.C11.value.fixed0 = 12000 + 300 * i; } }));
    const ss = both(() => XP.describe(sp, def2())).it.comparisons[0].weights.setup;
    ok(ss.some(t => /^La parte fissa all'inizio di A va da ≈12\.000 a ≈15\.000 tra le corse/.test(t)) && ss[0].endsWith('(≈0 token, stima); uguale entro il 10%.'), `preparazione: le corse che si allargano oltre il 10% si dicono con il minimo e il massimo (${j(ss)})`);
  }

  console.log('esperimenti: il marcatore e l\'impronta intera (CMP-PRIV-6)');
  {
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-k6m-'));
    try {
      const body = 'Aggiungi al cruscotto il grafico delle scorte per reparto, con i test e il controllo dei tipi prima di chiudere.';
      const mk = (name, text) => {
        const f = path.join(tmp2, name + '.jsonl');
        const at = i => new Date(T0 + i * 1000).toISOString();
        fs.writeFileSync(f, [
          { type: 'user', uuid: 'u1', sessionId: name, timestamp: at(0), turnOrigin: 'human', message: { role: 'user', content: text } },
          { type: 'assistant', uuid: 'a1', sessionId: name, timestamp: at(1), message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Fatto.' }], usage: { input_tokens: 10, output_tokens: 5 } } },
        ].map(o => JSON.stringify(o)).join('\n') + '\n');
        return F.fingerprint(S.filesOf(f, { cwd: '' }), { secret: SECRET, now: () => T0 + HOUR });
      };
      const a = mk('a', body), b = mk('b', '[platypus-exp: cruscotto / B]\n' + body);
      const { marker: ma, ...ra } = a, { marker: mb, ...rb } = b;
      // i caratteri del marcatore restano nelle stime di andamento del pacco (CMP-EXP-4): in C11 solo i token delle parole
      // della persona (prodotti e portati) e il loro costo; il resto dell'impronta è lo stesso
      const c11 = x => { const v = x.context.C11.value; return j({ ...v, produced: { ...v.produced, prompt: 0 }, carried: { ...v.carried, prompt: 0 }, costBy: { ...v.costBy, prompt: 0 } }); };
      ok(c11(a) === c11(b), 'CMP-EXP-4 (K7): il marcatore cambia in C11 solo le parole della persona, che sono andamento');
      ra.context = { ...ra.context, C11: null }; rb.context = { ...rb.context, C11: null };
      const doc = CS.toDoc(b, { mk: C.markerHash(SECRET, mb.experiment, mb.variant) });
      // il livello prompt intero (ogni caratteristica, valori ed etichette, anche i token stimati) e la preparazione
      ok(j(a.prompt) === j(b.prompt) && j(ra) === j(rb) && Number.isFinite(a.prompt.P2.value.tokens) && j(XP.setupHashes(SECRET, a)) === j(XP.setupHashes(SECRET, b)) && ma === null && mb && mb.experiment === 'cruscotto' &&
        !j(doc).includes('cruscotto') && !j(doc).includes('platypus-exp') && /^[0-9a-f]{16}$/.test(doc.mk),
        `CMP-PRIV-6: due prime richieste che differiscono solo per il marcatore danno lo stesso livello prompt (anche P9 e i token, ${a.prompt.P2.value.tokens} e ${b.prompt.P2.value.tokens}), la stessa impronta e la stessa preparazione; nello storico solo il suo HMAC`);
    } finally { fs.rmSync(tmp2, { recursive: true, force: true }); }
  }

  // K9 (regola 2 dello statistico K9): le corse previste per variante dichiarate alla creazione, bloccate alla prima corsa;
  // K6 usa il numero dichiarato invece di fissare il suo consiglio (CMP-STAT-34 resta per gli esperimenti senza)
  console.log('esperimenti: le corse previste dichiarate (K9)');
  {
    const store = mkStore('reject');
    const fpc = store.collection('fingerprints');
    const { x, saved } = mkX(store);
    const V2 = [{ name: 'A' }, { name: 'B', layer: 'harness' }];
    const bad = [9, 0, -3, 12.5, '20', 'tante', XP.MAX_PLANNED + 1, true].map(planned => x.apply({ op: 'create', name: 'Dichiarato', variants: V2, planned }));
    ok(bad.every(r => !r.ok && r.status === 400 && r.reason === 'planned') && saved.calls === 0,
      'corse previste dichiarate: sotto MIN_N, non intere, testo o troppe → 400 planned, niente salvato');
    const cr = x.apply({ op: 'create', name: 'Dichiarato', variants: V2, planned: 20 });
    const id = cr.id;
    const l0 = x.listing().experiments.find(e => e.id === id);
    ok(cr.ok && saved.defs[id].planned === 20 && saved.defs[id].plannedFrom === 'declared' && l0.planned === 20 && l0.plannedFrom === 'declared' &&
      XP.cleanDef(id, saved.defs[id]).plannedFrom === 'declared' && XP.cleanDef(id, { ...saved.defs[id], plannedFrom: 'boh' }).plannedFrom === 'advised',
      'corse previste dichiarate: alla creazione, nelle opzioni come planned con plannedFrom «declared», nel listato; una provenienza rovinata torna «advised»');
    const e1 = x.apply({ op: 'edit', id, planned: 30 });
    const d1 = saved.defs[id].planned;
    const e2 = x.apply({ op: 'edit', id, planned: null });
    const d2 = [saved.defs[id].planned, saved.defs[id].plannedFrom];
    const e3 = x.apply({ op: 'edit', id, planned: 20 });
    ok(e1.ok && d1 === 30 && e2.ok && d2[0] === null && d2[1] === null && e3.ok && saved.defs[id].planned === 20,
      'corse previste dichiarate: prima della prima corsa si cambiano e si tolgono (vuoto: nessun numero dichiarato)');
    const [VA, VB] = saved.defs[id].variants.map(v => v.id);
    for (let i = 0; i < 12; i++) {
      fpc.put(fpDoc('da' + i, PJ, T0 + (2 * i) * HOUR, fresh(f => { f.outcomes.O2.value = i < 3 ? 'yes' : 'no'; })));
      fpc.put(fpDoc('db' + i, PJ, T0 + (2 * i + 1) * HOUR, fresh(f => { withJira(f); f.outcomes.O2.value = i < 9 ? 'yes' : 'no'; })));
    }
    for (let i = 0; i < 12; i++) { x.apply({ op: 'tag', id, sid: 'da' + i, variant: VA }); x.apply({ op: 'tag', id, sid: 'db' + i, variant: VB }); }
    const lk = x.apply({ op: 'edit', id, planned: 40 });
    const lk2 = x.apply({ op: 'edit', id, planned: null });
    ok(!lk.ok && lk.status === 409 && lk.reason === 'locked' && !lk2.ok && lk2.reason === 'locked' && saved.defs[id].planned === 20 && saved.defs[id].plannedFrom === 'declared' && saved.defs[id].locked,
      'corse previste dichiarate: bloccate alla prima corsa, come le varianti (409 locked, né cambiate né tolte)');
    const res = await x.results(id);
    const dD = def2({ planned: 20, plannedFrom: 'declared' });
    const w = both(() => XP.describe(XP.analyse(dD, runsOf()), dD));
    ok(res.ok && res.numbers.planned.n === 20 && res.numbers.planned.from === 'declared' && res.numbers.planned.frozen && saved.defs[id].planned === 20 && saved.defs[id].plannedFrom === 'declared' &&
      res.numbers.comparisons[0].badge.state === 'running' && res.numbers.comparisons[0].badge.n === 20 && res.numbers.comparisons[0].verdict === null &&
      res.result.head.some(h => h === 'Corse previste: 20 per variante, dichiarate prima delle corse; il verdetto si legge solo quando ogni variante le ha.') &&
      w.en.head.some(h => h === 'Planned runs: 20 per variant, declared before the runs; the verdict is read only when every variant has them.'),
      `corse previste dichiarate: K6 legge il verdetto a 20 (stato «in corso» con 12, nessun verdetto) e non fissa il suo consiglio al posto del numero dichiarato; «${res.result.head.find(h => /Corse previste/.test(h))}»`);
    // senza un numero dichiarato K6 fa come prima (CMP-STAT-34): fissa il suo consiglio, una volta
    const fz = XP.plannedOf({ planned: 20, plannedFrom: 'declared' }, { comparisons: [] });
    const und = x.apply({ op: 'create', name: 'Senza numero', variants: V2 });
    const dU = saved.defs[und.id];
    const before = dU.planned;
    const frozeU = x.freeze(dU, { planned: { n: 14, from: 'advised', frozen: false } });
    const frozeD = x.freeze(saved.defs[id], { planned: { n: 14, from: 'advised', frozen: false } });
    ok(fz.n === 20 && fz.from === 'declared' && fz.frozen && und.ok && before === null && frozeU && dU.planned === 14 && dU.plannedFrom === 'advised' && !frozeD,
      'corse previste: senza numero dichiarato K6 fissa il consiglio (CMP-STAT-34); con un numero dichiarato non lo sostituisce mai');
    // il report del giorno accetta la provenienza «declared» nella guardia
    const DLm = req('compare/daily');
    ok(/declared/.test(DLm.FIELDS.plannedFrom), 'corse previste dichiarate: la riga del report del giorno le dichiara nella guardia (plannedFrom: declared)');
  }
}

// ---------------------------------------------------------------- l'API, sul motore della prova di fumo
// un esperimento già nelle opzioni all'avvio (smoke-test.js lo scrive prima di startCore): mai nello stato né in /api/settings
const BOOT_EXP = 'Esperimento Segreto Avvio';
const BOOT_EXPERIMENTS = { dddddddddddddddd: { name: BOOT_EXP, task: 'Compito segreto di avvio', slug: 'avvio-segreto', t: T0, rev: 0, variants: [{ id: IDA, name: 'A', layer: null }, { id: IDB, name: 'B', layer: 'loop' }], control: IDA, primary: 'O2' } };
async function apiTests(ok, { port, get, core, settingsPath, withSession }) {
  console.log('esperimenti: l\'API');
  const store = core.history.store;
  const K = 'cccccccccccccccc';
  const f = store.collection('fingerprints');
  for (let i = 0; i < 3; i++) f.put(fpDoc('k6-smoke-' + i, K, T0 + i * DAY, fresh()));
  core.kinds.invalidate();
  const raw = (p, { method = 'GET', headers = {}, body = null } = {}) => new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    r.on('error', e => resolve({ status: 0, body: e.message }));
    if (body) r.write(body);
    r.end();
  });
  const create = { op: 'create', name: NAME, task: TASK, variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] };
  const noSession = await raw('/api/experiments');
  const noSessionPost = await raw('/api/experiments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: j(create) });
  const foreign = await raw('/api/experiments', { method: 'POST', headers: { Origin: 'http://localhost:3000', 'Content-Type': 'text/plain', ...withSession(port) }, body: j(create) });
  const evilHost = await raw('/api/experiments', { headers: { Host: 'evil.example', ...withSession(port) } });
  const big = await get(port, '/api/experiments', 'POST', j({ ...create, pad: 'x'.repeat(70 * 1024) }));
  ok(noSession.status === 401 && noSessionPost.status === 401 && foreign.status === 403 && evilHost.status === 403 && big.status === 413 && store.collection('experiment_runs').count({}) === 0 && Object.keys(core.compareExperiments.saved()).length === 1,
    `API: senza sessione ${noSession.status}/${noSessionPost.status}, da un'altra origine ${foreign.status}, da un altro host ${evilHost.status}, corpo oltre 64 KB ${big.status}; non scrive niente`);
  const bad = await get(port, '/api/experiments', 'POST', j({ ...create, slug: 'Mario Rossi' }));
  const badOp = await get(port, '/api/experiments', 'POST', '{"op":"boh"}');
  const notJson = await get(port, '/api/experiments', 'POST', 'non json');
  const badId = await get(port, '/api/experiments?id=Mario');
  ok(bad.status === 400 && JSON.parse(bad.body).reason === 'slug' && !bad.body.includes('Mario') && badOp.status === 400 && notJson.status === 400 && badId.status === 400 && !badId.body.includes('Mario'),
    `API: ingressi sbagliati → 400 con un codice, mai il valore (${bad.body})`);
  const boot = JSON.parse((await get(port, '/api/experiments')).body);
  const st0 = (await get(port, '/api/state')).body, sets0 = (await get(port, '/api/settings')).body;
  ok(boot.ok && boot.experiments.some(e => e.name === BOOT_EXP && e.variants[1].marker === '[platypus-exp: avvio-segreto / B]') && !/Segret/.test(st0) && !/Segret/.test(sets0) && !sets0.includes('"experiments"'),
    'API: gli esperimenti letti dalle opzioni all\'avvio vanno alla pagina degli esperimenti, mai nello stato o in /api/settings (CMP-PRIV-5)');
  const cr = JSON.parse((await get(port, '/api/experiments', 'POST', j(create))).body);
  const id = cr.result && cr.result.id;
  const x = cr.experiments && cr.experiments.find(e => e.id === id);
  const vb = x && x.variants[1].id;
  const tag = JSON.parse((await get(port, '/api/experiments', 'POST', j({ op: 'tag', id, sid: 'k6-smoke-0', variant: vb }))).body);
  const tagDemo = await get(port, '/api/experiments', 'POST', j({ op: 'tag', id, sid: 'nessuna-sessione', variant: vb }));
  const res = JSON.parse((await get(port, '/api/experiments?id=' + id)).body);
  const st = (await get(port, '/api/state')).body, sets = (await get(port, '/api/settings')).body;
  const file = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const inStore = j(store.collection('experiment_runs').find({}));
  ok(cr.ok && /^[0-9a-f]{16}$/.test(id) && x.name === NAME && x.variants[1].marker === '[platypus-exp: verificatore-di-mario-sul-cruscotto / B]' && tag.ok && tag.runs.length === 1 && tagDemo.status === 404 &&
    res.ok && res.result && res.result.tail && file.experiments && file.experiments[id].name === NAME && file.experiments[id].task === TASK &&
    !/Mario|grafico/.test(st) && !/Mario|grafico/.test(sets) && !st.includes('"experiments"') && !sets.includes('"experiments"') && !/Mario|grafico|cruscotto/.test(inStore),
    'API: il nome, il compito e il marcatore vanno nelle opzioni (settings.json) e alla pagina degli esperimenti; mai nello store, nello stato dell\'ufficio o in /api/settings');
  // l'etichetta dei tipi su una sessione dell'esperimento
  const kl = await get(port, '/api/kinds', 'POST', j({ op: 'create', sessions: ['k6-smoke-0'] }));
  ok(kl.status === 409 && JSON.parse(kl.body).reason === 'experiment', 'API: una sessione di un esperimento non si mette in un tipo (409 experiment)');
  // le opzioni salvate dalla pagina non cancellano gli esperimenti dal file
  await get(port, '/api/settings', 'POST', j({ budgetUSD: core.state.settings.budgetUSD }));
  const file2 = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  ok(file2.experiments && file2.experiments[id] && file2.experiments[id].name === NAME, 'API: salvare le opzioni lascia gli esperimenti nel file');
  // "Dimentica" dal motore: le corse del progetto e l'esperimento rimasto senza corse, con i nomi dal file
  const fg = JSON.parse((await get(port, '/api/store', 'POST', j({ action: 'forget', key: K, confirm: true }))).body);
  const file3 = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const l1 = JSON.parse((await get(port, '/api/experiments')).body);
  ok(fg.ok && fg.experiments === 1 && store.collection('experiment_runs').count({}) === 0 && !(file3.experiments || {})[id] && (file3.experiments || {}).dddddddddddddddd && !l1.experiments.some(e => e.id === id) && !l1.runs.length,
    'API: «Dimentica questo progetto» toglie le corse e l\'esperimento rimasto senza, con i nomi dal file; quello mai usato resta');
}

module.exports = { run, apiTests, BOOT_EXPERIMENTS, def2, runsOf, fresh, withJira, mkStore, mkX, fpDoc, SECRET, IDA, IDB, IDC, EXP, PJ, PJ2, T0, FORBIDDEN };
if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-compare-experiments');
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } })
    .then(() => { done(); console.log(`${pass} ok, ${fail} falliti`); process.exit(fail ? 1 : 0); })
    .catch(e => { console.error(e); process.exit(1); });
}
