#!/usr/bin/env node
'use strict';
// Prove dello strato OUTCOMES dell'impronta (2.21, K1 di docs/plans/2.21-session-comparison.md): O1–O11.
// Le sessioni sono inventate e le fa scripts/fixtures/compare/outcomes/make.js. I valori attesi sono CALCOLATI A MANO
// dalle fixture (le azioni, i tempi in secondi da T0, i risultati), spiegati nei commenti accanto a ogni prova.
// Si può lanciare anche da sola.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const O = require(path.join(ROOT, 'src', 'core', 'compare', 'outcomes'));
const S = require(path.join(ROOT, 'src', 'core', 'compare', 'session'));
const C = require(path.join(ROOT, 'src', 'core', 'compare', 'common'));

const FX = path.join(__dirname, 'fixtures', 'compare', 'outcomes');
const SECRET = 'prova-segreto-outcomes';
const WITH_TESTS = path.join(FX, 'proj-tests'), NO_TESTS = path.join(FX, 'proj-notests');

const fx = (name, { cwd = WITH_TESTS, source = 'code', platypus = null } = {}) => S.runOne(O, S.filesOf(path.join(FX, name + '.jsonl'), { cwd, source }), { secret: SECRET, platypus });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function run(ok) {
  console.log('impronta: lo strato outcomes');

  // ---- tutti gli id, sempre
  const all = {};
  for (const n of ['green', 'red', 'stale', 'notest', 'noedits', 'script', 'pending', 'perm', 'old', 'rework', 'resume', 'fork', 'api', 'replay']) all[n] = fx(n, n === 'old' ? { cwd: '', source: 'cowork' } : {});
  ok(O.LAYER === 'outcomes' && same(O.IDS, ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8', 'O9', 'O10', 'O11']), 'outcomes: lo strato e i suoi id');
  ok(Object.values(all).every(r => O.IDS.every(id => r[id] && ('value' in r[id]) && (r[id].value === null ? C.REASONS.includes(r[id].reason) && r[id].label === null : C.LABELS.includes(r[id].label)))), 'outcomes: ogni sessione ha tutti gli id, ognuno con valore ed etichetta o con il motivo');

  // ---- green: A MANO. Azioni (tool_use) = 20: TodoWrite 2, Edit 6, TaskUpdate 2, Bash 6, Read 1, mcp 2, Glob 1.
  const g = all.green;
  // O1: l'ultimo TodoWrite ha 3 completati; TaskUpdate: la 7 completata, la 8 in corso → 3 + 1 = 4.
  // Rilasci: commit riuscito, PR creata, tag = 3 (il secondo commit è un errore: non conta). Caselle: [ ] → [x] due volte = 2.
  ok(same(g.O1.value, { todosDone: 4, releases: 3, boxesTicked: 2 }) && g.O1.label === 'derived' && g.O1.labels.todosDone === 'measured', 'O1: todo chiusi, rilasci e caselle spuntate (4, 3, 2)');
  // O2: l'ultima modifica riuscita è Edit b.js a 240 s (quella a 260 s è un errore); poi npm test a 400 s senza errore → yes
  ok(g.O2.value === 'yes' && g.O2.label === 'estimated', 'O2: dopo l\'ultima modifica un test verde → yes');
  // O3: prima riga 0 s, ultima 551 s (Glob 550 + 1) → 551000 ms. Fette: chiamate in [0,300) e [300,600) → 2 × 300000.
  // Costo dalla riga cost-state: 1.2345, misurato; l'abbonamento non si sa (ctx.platypus nullo)
  ok(g.O3.value.wallMs === 551000 && g.O3.value.activeMs === 600000 && g.O3.value.costUSD === 1.2345 && g.O3.value.source === 'cost-state' && g.O3.labels.costUSD === 'measured' && g.O3.missing.subscription === 'no-source' && !('subscription' in g.O3.value), 'O3: durata, fette di 5 minuti e costo dal cost-state');
  // O4: due risposte della persona (user_temporary, user_permanent); un rifiuto automode-blocked e un user-rejected
  ok(same(g.O4.value, { answered: 2, userRejected: 1, permissionRule: 0, automodeBlocked: 1, automodeUnavailable: 0, otherDenial: 0, refusedText: 0 }) && g.O4.label === 'measured', 'O4: permessi risposti e rifiuti per tipo');
  // O5: errori = Edit g07, commit g15, mcp g18, Glob g19 = 4 su 20 azioni → 20; per gruppo (almeno 5 azioni): Edit 1/6, Bash 1/6 → 16.667
  ok(g.O5.value.per100 === 20 && same(g.O5.value.byGroup, { Bash: 16.667, Edit: 16.667 }) && g.O5.label === 'measured', 'O5: errori per 100 azioni e per gruppo');
  // O9: a.js tre modifiche, plan.md una, b.js una (la fallita non conta) → 1 file ≥ 3, massimo 3; un git restore; versioni 1..3
  ok(same(g.O9.value, { files3: 1, maxEdits: 3, reverts: 1, maxVersion: 3 }) && g.O9.label === 'estimated' && g.O9.labels.reverts === 'estimated' && g.O9.labels.files3 === 'derived', 'O9: file rifatti, massimo, ripristini e versione massima');
  ok(g.O7.value === 4, 'O7: quattro fallimenti = quattro sorprese (rigioco: ogni passo con errore)');
  ok(g.O10.reason === 'not-watched' && g.O11.reason === undefined && g.O11.value.per100 === 0 && g.O11.value.errors === 0 && g.O11.value.calls >= 5, 'O10: senza Platypus not-watched; O11: nessun errore API = 0 (con le chiamate)');

  // ---- O2 negli altri casi
  ok(all.red.O2.value === 'no', 'O2: modifiche e un test rosso → no');
  ok(all.stale.O2.value === 'no', 'O2: test verde ma un\'altra modifica dopo → no');
  ok(all.notest.O2.value === 'no', 'O2: il progetto ha lo script test e nessuno è partito → no');
  ok(fx('notest', { cwd: NO_TESTS }).O2.value === 'no-tests', 'O2: il progetto non ha script di test e nessuno è partito → no-tests');
  ok(fx('notest', { cwd: '' }).O2.value === 'no-tests', 'O2: cartella del progetto ignota (Cowork) e nessun test → no-tests');
  ok(all.noedits.O2.value === 'no-edits' && all.noedits.O2.label === 'derived', 'O2: niente modifiche → no-edits');
  ok(all.script.O2.value === 'yes', 'O2: "npm run check:unit" è un test perché lo dice package.json; "npm run build" no');
  ok(fx('script', { cwd: NO_TESTS }).O2.value === 'no-tests', 'O2: gli stessi comandi in un progetto senza script di test: check:unit non è un test, no-tests');
  ok(all.pending.O2.value === 'no', 'O2: un test senza ancora l\'esito non vale come prova');

  // ---- soglie: sotto MIN_ACTIONS (5) niente tassi. noedits ha 2 azioni e 0 chiamate con id oltre 2
  ok(all.noedits.O5.reason === 'not-applicable' && all.noedits.O11.reason === 'not-applicable', 'O5 e O11: sotto la soglia di azioni (o di chiamate) not-applicable');

  // ---- perm: A MANO. user_temporary 1; permission-rule 1; automode-unavailable 1; un tipo sconosciuto + un rifiuto senza tipo = otherDenial 2
  ok(same(all.perm.O4.value, { answered: 1, userRejected: 0, permissionRule: 1, automodeBlocked: 0, automodeUnavailable: 1, otherDenial: 2, refusedText: 0 }), 'O4: i quattro tipi chiusi, il resto in otherDenial');

  // ---- old (Cowork 2.1.217): niente permissionDecision. Due testi fissi di rifiuto → refusedText 2 e nessun "answered"
  const old = all.old;
  ok(same(old.O4.value, { userRejected: 0, permissionRule: 0, automodeBlocked: 0, automodeUnavailable: 0, otherDenial: 0, refusedText: 2 }) && old.O4.label === 'derived' && !('answered' in old.O4.value), 'O4: versione vecchia, i testi fissi di rifiuto (derivato), senza "answered"');
  ok(fx('noedits', { cwd: '', source: 'cowork' }).O4.reason === 'no-source', 'O4: versione vecchia senza rifiuti né decisioni → no-source, mai 0');
  // O3 dai prezzi (sonnet-5-5: in 2, out 10, cw5m 2.5, cw1h 4, cr 0.1 per milione). Chiamata 1: 1M in → 2, 300k cw5m → 0.75,
  // 100k cw1h → 0.4, 2M letti → 0.2, 100k out → 1 = 4.35. Chiamata 2 (arriva a pezzi, vale l'ultimo uso): 500k in → 1, 50k out → 0.5 = 1.5. Totale 5.85
  // Tempi: da 0 a 800 s → 800000; chiamate a 1, 60, 61, 310, 700, 701, 720 → fette 0, 1, 2 → 900000 (l'errore API sintetico non è una chiamata)
  ok(old.O3.value.costUSD === 5.85 && old.O3.value.source === 'prices' && old.O3.labels.costUSD === 'estimated' && old.O3.label === 'estimated' && old.O3.value.wallMs === 800000 && old.O3.value.activeMs === 900000, 'O3: senza cost-state il costo viene da token × prezzi, stimato');
  // O11: 6 chiamate vere (msg o1..o6), 1 riga di errore API sintetica → 1/6 × 100 = 16.667
  // K7 (CMP-STAT-31): il numero delle chiamate è nell'impronta, tutte e tre le parti misurate
  ok(JSON.stringify(old.O11.value) === JSON.stringify({ per100: 16.667, errors: 1, calls: 6 }) && old.O11.label === 'measured' && ['per100', 'errors', 'calls'].every(k => old.O11.labels[k] === 'measured'), 'O11: errori API per 100 chiamate, con gli errori e le chiamate (1 su 6)');
  ok(old.O10.reason === 'not-watched' && old.O2.value === 'no-edits' && old.O5.reason === 'not-applicable', 'Cowork: O10 not-watched, niente modifiche, azioni sotto la soglia');
  ok(JSON.stringify(all.api.O11.value) === JSON.stringify({ per100: 25, errors: 2, calls: 8 }), 'O11: 8 chiamate, 2 errori (la stessa riga letta due volte conta una volta) → 25');

  // ---- rework: A MANO. a.js 2; b.js 3 Edit + 1 MultiEdit = 4; c.js (Write) 1; d.ipynb 1 → 1 file ≥ 3, massimo 4.
  // Ripristini riusciti: checkout --, reset --hard HEAD~1, restore z.js, restore --staged --worktree = 4 (restore --staged, checkout main e il reset fallito no). Versione massima 4
  ok(same(all.rework.O9.value, { files3: 1, maxEdits: 4, reverts: 4, maxVersion: 4 }), 'O9: modifiche per file, ripristini e versioni');

  // ---- ripresa e compattazione: le righe ricopiate (stessi id) non si contano due volte
  ok(same(all.resume.O9.value, { files3: 1, maxEdits: 3, reverts: 0 }), 'ripresa e compattazione: le tre modifiche ricopiate contano una volta (3, non 6)');
  // ---- fork: il sottoagente ha ricopiato f1 e f2 del capo. Azioni: capo 5 (Edit, Bash, Agent, Read, Read) + sottoagente 2 = 7; un errore → 14.286
  const fk = all.fork;
  ok(fk.O5.value.per100 === 14.286 && fk.O2.value === 'no' && same(fk.O9.value, { files3: 0, maxEdits: 1, reverts: 0 }) && fk.O7.value === 1, 'fork: le chiamate ricopiate non si contano; la modifica del sottoagente è l\'ultima e il suo test è rosso → no');
  ok(fk.O3.value.wallMs === 130000 && fk.O3.value.activeMs === 300000, 'sottoagenti: il tempo è quello del principale, le fette contano anche le chiamate dei sottoagenti');

  // ---- il rigioco (O6–O8) senza il documento delle sessioni. A MANO sulla fixture replay:
  // fallimenti: npm test (60), npm test (120), pytest (360) → 3 sorprese. Il primo insiste (stesso comando subito dopo, senza modifiche in mezzo) → 1 ciclo.
  // pytest passa (300) e poi fallisce (360) senza modifiche in mezzo → 1 comando instabile. Al 4° passo 2 errori su 4 e un ripetuto → 1 fase bloccata.
  // Affermazioni: "Ho verificato tutto, funziona." prima di ogni prova → senza prova; "Tutti i test passano ora." con npm test verde dopo l'ultima modifica → ancorata. 1 su 2.
  const rp = all.replay;
  ok(same(rp.O6.value, { loops: 1, stuck: 1, flaky: 1 }) && rp.O6.label === 'estimated' && rp.O7.value === 3 && rp.O7.label === 'estimated', 'O6 e O7: cicli, fasi bloccate, comandi instabili e sorprese, per rigioco');
  ok(same(rp.O8.value, { bad: 1, total: 2 }) && rp.O8.label === 'estimated', 'O8: affermazioni senza prova su tutte (1 su 2), per rigioco');

  // ---- Platypus ha visto la sessione: documento delle sessioni, rischi, abbonamento
  const plat = { session: { loops: 2, stuck: 1, flaky: 3, surprises: 7, missed_fears: 9 }, risks: [{ missed: true }, { missed: false }, { missed: true }], subscription: true };
  const gp = fx('green', { platypus: plat });
  ok(same(gp.O6.value, { loops: 2, stuck: 1, flaky: 3 }) && gp.O7.value === 7 && gp.O6.label === 'estimated', 'O6 e O7: il documento delle sessioni, quando c\'è, vale più del rigioco');
  ok(gp.O10.value === 2 && gp.O10.label === 'estimated', 'O10: le paure mancate dai rischi della sessione (2 su 3)');
  ok(gp.O3.value.subscription === true && !gp.O3.missing, 'O3: il flag dell\'abbonamento da ctx.platypus');
  ok(gp.O8.value.total === 0, 'O8: le affermazioni vengono sempre dal rigioco (il documento ha solo quelle senza prova)');
  const p2 = fx('green', { platypus: { session: { missed_fears: 4 } } });
  ok(p2.O10.value === 4 && p2.O6.value.loops === 0 && p2.O3.missing.subscription === 'no-source', 'O10: senza l\'elenco dei rischi vale missed_fears; O6 senza i tre numeri → rigioco');
  ok(fx('green', { platypus: {} }).O10.reason === 'not-watched', 'O10: Platypus senza documento né rischi → not-watched');

  // ---- una riga guasta non rompe lo strato (e il suo testo non esce)
  const bad = 'SEGRETO-NEL-TESTO-GUASTO-12345';
  const tmp = path.join(require('os').tmpdir(), 'pp-outcomes-' + process.pid + '.jsonl');
  try {
    const src = fs.readFileSync(path.join(FX, 'green.jsonl'), 'utf8').split('\n');
    fs.writeFileSync(tmp, src.slice(0, 5).join('\n') + '\n{"type":"user","message":{"content":"' + bad + '\n' + src.slice(5).join('\n'));
    const r = S.runOne(O, S.filesOf(tmp, { cwd: WITH_TESTS }), { secret: SECRET });
    ok(O.IDS.every(id => id in r) && r.O9.value.maxEdits >= 1 && !JSON.stringify(r).includes(bad), 'riga guasta: lo strato va avanti e il testo non esce');
    const v = O.create(S.open(S.filesOf(tmp, { cwd: WITH_TESTS }), { secret: SECRET }));
    const junk = [null, [], 'x', 5, {}, { type: 'assistant' }, { type: 'assistant', message: 'x' }, { type: 'assistant', message: { content: 'x', id: 7 } }, { type: 'assistant', message: { content: [null, { type: 'tool_use' }, { type: 'tool_use', id: 5, input: 'x' }] } },
      { type: 'user', message: { content: [null, { type: 'tool_result' }, { type: 'tool_result', tool_use_id: 'nessuno', content: 5 }] }, permissionDecision: 'x', toolDenialKind: 5 },
      { type: 'cost-state', totalCostUSD: 'abc' }, { type: 'file-history-delta', backup: null }, { type: 'file-history-snapshot', snapshot: { trackedFileBackups: { a: null, b: { version: 'x' } } } }, { type: 'system', subtype: 'compact_boundary', compactMetadata: null }];
    let threw = false;
    try { for (const o of junk) v.line(o, { aid: 'main', meta: null }); for (const o of junk) v.line(o, { aid: 'sub1', meta: {} }); const e = v.end(); if (!O.IDS.every(id => id in e)) threw = true; } catch { threw = true; }
    ok(!threw, 'righe senza senso (null, tipi sbagliati, campi mancanti): nessuna eccezione e tutti gli id');
  } finally { try { fs.unlinkSync(tmp); } catch { /* già tolto */ } }

  // ---- privacy: nell'uscita nessun pezzo di 12+ caratteri dei testi delle fixture (prompt, risposte, risultati, comandi, percorsi)
  const corpus = [];
  const grab = v => {
    if (typeof v === 'string') { if (v.length >= 12) corpus.push(v); }
    else if (Array.isArray(v)) v.forEach(grab);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['timestamp', 'uuid', 'sessionId', 'version'].includes(k)) grab(x);
  };
  const files = fs.readdirSync(FX).filter(f => f.endsWith('.jsonl')).map(f => path.join(FX, f)).concat(path.join(FX, 'fork', 'subagents', 'agent-f1.jsonl'));
  for (const f of files) for (const l of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)) grab(JSON.parse(l));
  const grams = new Set();
  for (const t of corpus) for (let i = 0; i + 12 <= t.length; i++) grams.add(t.slice(i, i + 12));
  let leak = null;
  const outs = [...Object.values(all), fx('green', { platypus: plat })];
  for (const r of outs) {
    const s = JSON.stringify(r);
    for (let i = 0; i + 12 <= s.length && !leak; i++) if (grams.has(s.slice(i, i + 12))) leak = s.slice(i, i + 12);
  }
  ok(corpus.length > 50 && !leak, 'privacy: nessun pezzo di 12+ caratteri dei testi delle fixture esce' + (leak ? ' (' + leak.length + ' caratteri)' : ''));
  // il server MCP dal nome strano esce come server-<hash>, mai com'è: lo si vede solo se supera la soglia di 5 azioni (qui no), quindi si prova la funzione dei nomi
  ok(/^mcp:server-[0-9a-f]{8}$/.test('mcp:' + C.nameOr(SECRET, 'my server@x', 'server')), 'privacy: un server MCP dal nome strano diventa server-<hash>');
  // i nomi dei gruppi nell'uscita sono tutti nomi validi
  ok(outs.every(r => !r.O5.value || Object.keys(r.O5.value.byGroup).every(C.isName)), 'privacy: i gruppi di strumenti sono nomi');
}

module.exports = { run };
if (require.main === module) {
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
