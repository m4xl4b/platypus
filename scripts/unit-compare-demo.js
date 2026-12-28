#!/usr/bin/env node
'use strict';
// Prove della DEMO del confronto (2.21, K10 di docs/plans/2.21-session-comparison.md; src/core/compare/demo.js):
//   - si costruisce: tre mesi, due progetti, impronte della VERSION di adesso con i cinque livelli, la guardia 'reject'
//     dello store senza niente da ridire (anche ricopiate in uno store nuovo), niente testo nello store;
//   - le etichette (misurato, derivato, stimato) sono quelle che danno gli estrattori veri sulle fixture;
//   - SCHEMI: la riga del verificatore (O8) spicca; qualche "potrebbe essere il caso", la maggior parte senza differenza;
//   - l'esperimento 1 è pulito, ha le corse previste e il verdetto sull'esito principale; l'esperimento 2 non è pulito e
//     l'avviso nomina i due livelli (harness e prompt);
//   - le righe del report date dalla regola vera, il segno HARNESS CAMBIATO su qualche riga, mai su una corsa;
//   - la stessa demo a ogni costruzione (seme fisso), anche con un "adesso" diverso;
//   - niente sul disco: la cartella dei dati resta com'era;
//   - l'API (apiTests, sul motore della prova di fumo con la demo accesa): archivio, tipi, schemi, esperimenti, carta,
//     confronto e report dalla demo; le modifiche restano in memoria; a demo spenta (afterStop) non c'è più niente.
// Ogni prova fallisce se la sua regola si toglie. Scrivono solo in memoria.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const DEMO = req('compare/demo');
const F = req('compare/fingerprint');
const CS = req('compare/store');
const S = req('compare/session');
const { openStore } = req('store');
const { declareCollections } = req('store/collections');
const i18n = require(path.join(ROOT, 'src', 'i18n'));

const DAY = 86400000, WEEK = 7 * DAY;
const NOW = Date.parse('2026-12-14T15:00:00Z');
const LAYERS = ['prompt', 'context', 'harness', 'loop', 'outcomes'];
const j = x => JSON.stringify(x);

// le etichette che danno gli estrattori veri, per caratteristica, su tutte le fixture del confronto
function realLabels() {
  const FX = path.join(ROOT, 'scripts', 'fixtures', 'compare');
  const mains = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'subagents' && e.name !== 'generated') mains(p, out); } else if (e.name.endsWith('.jsonl')) out.push(p);
    }
    return out;
  };
  const seen = {};
  for (const m of mains(FX)) {
    let fp; try { fp = F.fingerprint(S.filesOf(m, { cwd: '' }), { secret: 'x' }); } catch { continue; }
    for (const l of LAYERS) for (const [id, f] of Object.entries(fp[l] || {})) if (f && f.value != null) (seen[l + '.' + id] = seen[l + '.' + id] || new Set()).add(f.label);
  }
  // l'harness letto dalle impostazioni: le cartelle sintetiche di unit-compare-harness, un'ora dopo la sessione e con
  // l'ufficio che la guardava (come le sessioni della demo, calcolate a fine sessione); le fixture qui sopra non hanno
  // impostazioni accanto, e lì le stesse parti sono stimate
  const H = req('compare/harness');
  const make = require('./fixtures/compare/harness/make');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pp-demo-harness-'));
  try {
    const FX2 = make.build(tmp);
    const watched = { feedback: { sessionLessons: 'on', fear: 'shadow' }, guard: 'auto' };
    for (const sess of Object.keys(FX2.sessions)) {
      let hv; try { hv = S.runOne(H, S.filesOf(FX2.sessions[sess], { cwd: FX2.proj, home: FX2.home, source: 'code' }), { secret: 'x', platypus: watched, now: () => FX2.T0 + 3600 * 1000 }); } catch { continue; }
      for (const [id, f] of Object.entries(hv || {})) if (f && f.value != null) (seen['harness.' + id] = seen['harness.' + id] || new Set()).add(f.label);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return seen;
}

async function run(ok) {
  console.log('demo del confronto: si costruisce');
  const dataDir = process.env.PLATYPUS_DATA_DIR || '';
  const before = dataDir && fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : [];
  const t0 = Date.now();
  const w = await DEMO.buildCompareDemo({ now: NOW });
  let ms = Date.now() - t0, tries = 1;
  // fino a tre prove, ci si ferma alla prima che sta nel tempo: una pausa del runner della CI (su macOS lo stesso codice
  // cambia di parecchie volte da un giro all'altro) non è il costo del codice, mentre un codice lento è lento a ogni prova
  // (CMP-RUNNER-10)
  while (ms >= 5000 && tries < 3) { const t = Date.now(); await DEMO.buildCompareDemo({ now: NOW }); ms = Date.now() - t; tries++; }
  const fpc = w.store.collection('fingerprints');
  const docs = fpc.find({});
  const fps = docs.map(d => CS.fromDoc(d));
  const projects = new Set(docs.map(d => d.project));
  const span = Math.max(...docs.map(d => d.t)) - Math.min(...docs.map(d => d.t));
  ok(docs.length === w.seeded.sessions && docs.length >= 150 && projects.size === 2 && span > 12 * WEEK && span < 13 * WEEK && docs.every(d => d.t < NOW && d.t > NOW - 13 * WEEK),
    `demo: ${docs.length} sessioni in ${projects.size} progetti, in ${Math.round(span / DAY)} giorni; costruita in ${ms} ms`);
  ok(ms < 5000, `demo: costruzione con il rigioco del report sotto i 5 s (${ms} ms; prove ${tries} di 3), una volta per accensione della demo`);
  ok(fps.every(fp => fp.version === F.VERSION && LAYERS.every(l => fp[l] && Object.keys(fp[l]).length > 0)) && docs.every(d => d.v === F.VERSION),
    `demo: ogni impronta è della versione ${F.VERSION} e ha i cinque livelli`);
  // la guardia 'reject' c'era già (lo store della demo): qui ogni documento ricopiato in uno store nuovo, nelle due modalità
  // ('drop' toglierebbe in silenzio quello che non va: lì il documento riletto deve essere uguale)
  let copied = 0, refused = null, dropped = 0;
  for (const guard of ['reject', 'drop']) {
    const st = declareCollections(openStore({ backend: 'memory', guard, requireFields: true }));
    try {
      for (const c of ['projects', 'fingerprints', 'kinds', 'experiment_runs', 'daily_lines']) for (const d of w.store.collection(c).find({})) {
        st.collection(c).put(d); copied++;
        if (guard === 'drop' && j(st.collection(c).get(d._id)) !== j(d)) dropped++;
      }
    } catch (e) { refused = e && e.message; }
  }
  ok(refused === null && dropped === 0 && copied > 2 * docs.length, `demo: la guardia dello store non trova niente da ridire (${copied} documenti ricopiati, 'reject' e 'drop', ${dropped} cambiati)${refused ? ': ' + refused : ''}`);
  // niente testo nello store: né i titoli dell'archivio, né i compiti o i nomi degli esperimenti, né i nomi dei tipi
  const dump = j(['projects', 'fingerprints', 'kinds', 'experiment_runs', 'daily_lines'].map(c => w.store.collection(c).find({})));
  const words = [...new Set(w.rows.map(r => r.title))].concat(Object.values(w.experiments.defs).flatMap(d => [d.name, d.task]), [w.kinds.nameOf(w.seeded.kinds.label)]).filter(Boolean);
  ok(words.length > 10 && words.every(t => !dump.includes(t)) && !/C:\/Progetti|D:\/dev/.test(dump), `demo: nello store nessuno dei ${words.length} testi (titoli, compiti, nomi) e nessuna cartella`);
  // niente sul disco
  const after = dataDir && fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : [];
  ok(j(before) === j(after), `demo: la cartella dei dati resta com'era (${after.length} voci)`);

  console.log('demo del confronto: le etichette degli estrattori veri');
  const real = realLabels();
  let checked = 0; const wrong = [];
  for (const fp of fps.slice(0, 20)) for (const l of LAYERS) for (const [id, f] of Object.entries(fp[l])) {
    const set = real[l + '.' + id];
    if (!set || !f || f.value == null) continue;
    checked++;
    if (!set.has(f.label)) wrong.push(l + '.' + id + ':' + f.label + ' (vere: ' + [...set].join('/') + ')');
  }
  ok(checked > 400 && wrong.length === 0, `demo: ${checked} etichette confrontate con quelle degli estrattori veri sulle fixture${wrong.length ? '; diverse: ' + [...new Set(wrong)].slice(0, 6).join(', ') : ''}`);

  console.log('demo del confronto: SCHEMI, esperimenti, report, segni');
  const kinds = w.kinds.kinds();
  const label = kinds.find(k => k.id === w.seeded.kinds.label), p9 = kinds.find(k => k.source === 'p9');
  ok(kinds.length === 2 && label && label.source === 'label' && label.usable >= 40 && p9 && p9.usable >= 20 && w.kinds.nameOf(label.id) === i18n.tr('Login e sessioni') && !w.kinds.nameOf(p9.id),
    `demo: due tipi di lavoro, un'etichetta (${label && label.usable} sessioni, con nome) e "stessa prima richiesta" (${p9 && p9.usable}, senza nome)`);
  const pv = await w.patterns.view({ kind: label.id });
  const rows = pv.body.result.outcomes.flatMap(o => o.rows);
  const tiers = {}; for (const r of rows) tiers[r.tier] = (tiers[r.tier] || 0) + 1;
  tiers.none = (tiers.none || 0) + pv.body.result.outcomes.reduce((a, o) => a + (Array.isArray(o.folded) ? o.folded.length : 0), 0); // "nessuna differenza chiara" è piegata
  const stand = rows.filter(r => r.tier === 'stands');
  ok(pv.status === 200 && stand.length === 1 && stand[0].key === 'L3.verifier.defined' && stand[0].outcome === 'O8' && /^−/.test(stand[0].diff),
    `SCHEMI della demo: spicca solo «verificatore» con meno affermazioni senza prove (${stand.map(r => r.key + '/' + r.outcome).join(', ')})`);
  ok((tiers.chance || 0) >= 1 && (tiers.none || 0) > 3 * ((tiers.chance || 0) + (tiers.stands || 0)), `SCHEMI della demo: il resto onesto, ${j(tiers)}`);
  const [e1, e2] = w.seeded.experiments;
  const r1 = await w.experiments.results(e1), r2 = await w.experiments.results(e2);
  const c1 = r1.result.comparisons[0], c2 = r2.result.comparisons[0];
  const p1 = c1.rows.find(x => x.primary), p2 = c2.rows.find(x => x.primary);
  ok(r1.ok && c1.status.some(s => s.kind === 'clean') && !c1.status.some(s => s.kind === 'unclean') && c1.badge.state === 'supports' && p1.outcome === 'O2' && p1.tier === 'supports' && /10/.test(p1.n),
    `esperimento 1 della demo: pulito, 10 corse per variante, il verdetto sull'esito principale (${p1.values}, ${p1.diff})`);
  const warn = (c2.status.find(s => s.kind === 'unclean') || {}).text || '';
  ok(r2.ok && c2.badge.state === 'unclean' && p2.unclean && p2.tier !== 'supports' && new RegExp(i18n.tr("nell'harness")).test(warn) && new RegExp(i18n.tr('al prompt')).test(warn) && /claude-opus-5-5/.test(warn),
    `esperimento 2 della demo: non pulito, l'avviso nomina harness e prompt («${warn.slice(0, 90)}…»)`);
  const lines = w.store.collection('daily_lines').find({});
  const lp = lines.filter(d => d.what === 'pattern'), le = lines.filter(d => d.what === 'experiment');
  const lpText = lp.length ? w.daily.report(lp[0].day, w.names()).items.map(i => i.text).join(' ') : '';
  ok(lp.length === 1 && lp[0].kind === label.id && lp[0].outcome === 'O8' && le.length === 2 && new Set(le.map(d => d.experiment)).size === 2 && lpText.includes(i18n.tr('Login e sessioni')),
    `report della demo: dalla regola vera una riga sullo schema (${lp[0] && lp[0].day}) e una per esperimento (${le.map(d => d.day).join(', ')})`);
  const sg = await w.cards.signs();
  const signed = Object.keys(sg.signs);
  const runs = new Set(w.store.collection('experiment_runs').find({}).map(r => r.sid).concat(docs.filter(d => d.mk).map(d => d._id)));
  ok(sg.ok && signed.length >= 5 && signed.every(s => w.has(s) && !runs.has(s)), `segno HARNESS CAMBIATO: su ${signed.length} sessioni della demo, mai su una corsa di esperimento`);
  const card = await w.cards.card(signed[0], { compute: false });
  ok(card.status === 200 && card.body.ok && card.body.sign && card.body.sign.changed && card.body.card.layers.length === 4, 'la carta d\'identità di una sessione della demo, con il segno');
  ok(w.rows.length === docs.length && w.rows.every(r => r.demo === true && w.has(r.id) && r.title) && w.rows.every((r, i) => !i || w.rows[i - 1].start >= r.start),
    `archivio della demo: ${w.rows.length} righe segnate demo, dalla più recente`);

  console.log('demo del confronto: i numeri della demo di serie (CMP-DEMO-1)');
  {
    // i valori fissati del seme di serie, in italiano: un seme che cambia a ogni avvio del motore (due costruzioni nello
    // stesso processo sono uguali anche così) li sposta e queste prove falliscono
    const prevLang = i18n.getLang();
    i18n.setLang('it'); // withLang non aspetta una Promise
    const it = await (async () => {
      const x = await DEMO.buildCompareDemo({ now: NOW });
      const v = await x.patterns.view({ kind: x.seeded.kinds.label });
      const st = v.body.result.outcomes.flatMap(o => o.rows).find(r => r.tier === 'stands') || {};
      const ex = [];
      for (const id of x.seeded.experiments) { const c = (await x.experiments.results(id)).result.comparisons[0]; const p = c.rows.find(r => r.primary); ex.push([c.badge.state, p.values, p.n]); }
      const days = x.store.collection('daily_lines').find({}).map(d => d.what + ':' + Math.round((NOW - Date.parse(d.day + 'T12:00:00Z')) / DAY)).sort();
      return { n: x.store.collection('fingerprints').count({}), signs: Object.keys((await x.cards.signs()).signs).length, st, ex, days };
    })().finally(() => i18n.setLang(prevLang));
    ok(it.n === 168 && it.signs === 7, `demo di serie: 168 sessioni e 7 segni (${it.n}, ${it.signs})`);
    ok(it.st.values === 'con: 10% · senza: 38%' && it.st.n === '41 sessioni con · 29 senza' && it.st.diff === '−28 punti (95% −37 … −18)', `demo di serie: la riga del verificatore ${it.st.values} · ${it.st.n} · ${it.st.diff}`);
    ok(j(it.ex) === j([['supports', 'A 30% · B 90%', 'n = 10 contro 10'], ['unclean', 'base 60% · criteri 50%', 'n = 10 contro 10']]), `demo di serie: esperimenti ${j(it.ex)}`);
    ok(j(it.days) === j(['experiment:0', 'experiment:2', 'pattern:44']), `demo di serie: le righe del report a −44, −2 e 0 giorni (${it.days.join(', ')})`);
  }

  console.log('demo del confronto: le parti dell\'ingresso tornano (CMP-DEMO-3)');
  {
    let bad = 0, otherZero = 0; const why = [];
    for (const fp of fps) {
      const c = fp.context.C11.value, c8 = fp.context.C8.value;
      const sum = Object.values(c.carried).reduce((a, b) => a + b, 0);
      const s8 = Object.values(c8).reduce((a, b) => a + b, 0);
      const toolTok = Object.values(fp.context.C4.value.tokens).reduce((a, b) => a + b, 0);
      if (c.carried.other === 0) otherZero++;
      const e = [];
      if (sum !== c.inputTotal) e.push('somma ' + sum + ' ≠ ' + c.inputTotal);
      if (Object.values(c.carried).some(v => v < 0)) e.push('parte negativa');
      if (Math.abs(fp.context.C1.value.share - c8.fixed) > 1e-9 || Math.abs(c8.fixed - c.carried.fixed / c.inputTotal) > 1e-4) e.push('C1/C8 fissa');
      if (Math.abs(c8.memory - c.carried.memory / c.inputTotal) > 1e-4 || Math.abs(c8['tool-results'] - c.carried.toolResults / c.inputTotal) > 1e-4 || Math.abs(c8['your-prompt'] - c.carried.prompt / c.inputTotal) > 1e-4) e.push('C8 ≠ C11');
      if (Math.abs(s8 - 1) > 0.002) e.push('C8 somma ' + s8.toFixed(4));
      if (toolTok !== c.carried.toolResults || Math.abs(fp.context.C4.value.share - c8['tool-results']) > 1e-9) e.push('C4');
      if (e.length) { bad++; why.push(e.join('; ')); }
    }
    ok(bad === 0 && otherZero === 0, `C11 della demo: in tutte le ${fps.length} sessioni le parti portate fanno il totale, il resto non è mai 0, C1, C4 e C8 sono quote degli stessi numeri${bad ? ' — ' + [...new Set(why)].slice(0, 3).join(' | ') : ''}`);
  }

  console.log('demo del confronto: sempre la stessa');
  const w2 = await DEMO.buildCompareDemo({ now: NOW });
  const w3 = await DEMO.buildCompareDemo({ now: NOW + 3 * DAY + 4321 });
  const shape = x => j(['fingerprints', 'experiment_runs', 'daily_lines', 'kinds'].map(c => x.store.collection(c).find({}).map(d => ({ ...d, t: 0, at: 0, changedAt: 0, day: '', members: d.members ? d.members.length : 0 }))));
  const res = async x => j(await Promise.all(x.seeded.experiments.map(async id => (await x.experiments.results(id)).result.comparisons.map(c => [c.badge, c.rows.map(r => r.values)]))));
  ok(shape(w2) === shape(w) && j(w2.rows) === j(w.rows) && (await res(w2)) === (await res(w)), 'demo: due costruzioni con lo stesso "adesso" danno la stessa demo');
  ok(shape(w3) === shape(w) && (await res(w3)) === (await res(w)) && w3.rows.length === w.rows.length, 'demo: con un altro "adesso" gli stessi numeri, solo spostati nel tempo');
}

// ---------------------------------------------------------------- l'API sul motore della prova di fumo (demo accesa)
async function apiTests(ok, { port, get, core, settingsPath }) {
  console.log('demo del confronto: l\'API');
  const J = async (u, m, b) => { const r = await get(port, u, m, b); return { status: r.status, body: r.body ? JSON.parse(r.body) : null }; };
  const settingsBefore = fs.readFileSync(settingsPath, 'utf8');
  const realFp = core.history.store.collection('fingerprints').count({});
  const ar = await J('/api/archive');
  const demoRows = ar.body.filter(r => r.demo);
  const kn = await J('/api/kinds');
  const xp = await J('/api/experiments');
  const sid = demoRows.find(r => r.id.startsWith(DEMO.SID_PREFIX)).id;
  const sg = await J('/api/compare?signs=1');
  const signed = Object.keys(sg.body.signs).filter(s => s.startsWith(DEMO.SID_PREFIX));
  ok(demoRows.length >= 150 && demoRows.every(r => r.id.startsWith(DEMO.SID_PREFIX)) && kn.body.kinds.length === 2 && xp.body.experiments.length === 2 && signed.length >= 5,
    `API con la demo accesa: archivio (${demoRows.length} righe demo), tipi, esperimenti e segni (${signed.length}) dalla demo del confronto`);
  const label = kn.body.kinds.find(k => k.source === 'label');
  const pt = await J('/api/patterns?kind=' + label.id);
  const res = await J('/api/experiments?id=' + xp.body.experiments[0].id);
  const card = await J('/api/compare?card=' + signed[0]);
  const prev = card.body && card.body.prev ? card.body.prev.sid : null;
  const cmp = await J('/api/compare?a=' + prev + '&b=' + signed[0]);
  ok(pt.status === 200 && pt.body.result.outcomes.some(o => o.rows.some(r => r.tier === 'stands' && r.key === 'L3.verifier.defined')) && res.status === 200 && res.body.result.comparisons.length === 1 &&
    card.status === 200 && card.body.sign.changed && cmp.status === 200 && cmp.body.ok && cmp.body.relation === 'same' && cmp.body.projects.same === true && cmp.body.result &&
    !/tipo di lavoro: Stessa prima richiesta|kind of task: Same first prompt/.test(cmp.body.result.reading.sentences.join(' ')),
    'API con la demo accesa: SCHEMI con il verificatore, i risultati di un esperimento, la carta con il segno e CONFRONTA tra due sessioni dello stesso tipo');
  // le modifiche durante la demo: in memoria, mai nelle opzioni né nello storico vero
  const mk = await J('/api/experiments', 'POST', j({ op: 'create', name: 'prova demo', variants: [{ name: 'A', layer: null }, { name: 'B', layer: 'prompt' }], primary: 'O2' }));
  const nm = await J('/api/kinds', 'POST', j({ op: 'rename', kind: label.id, name: 'Rinominato in demo' }));
  const rp = await J('/api/report');
  ok(mk.status === 200 && mk.body.experiments.length === 3 && nm.status === 200 && fs.readFileSync(settingsPath, 'utf8') === settingsBefore && core.history.store.collection('fingerprints').count({}) === realFp &&
    rp.body.lines && Array.isArray(rp.body.lines.items),
    'API con la demo accesa: creare un esperimento o rinominare un tipo resta in memoria (opzioni e storico veri come prima); il report ha le righe della demo');
  // i dati inventati si dichiarano: il segno nelle risposte, anche dopo una modifica, e nei titoli (R22-DEMO-2)
  const page = f => fs.readFileSync(path.join(ROOT, 'renderer', f), 'utf8');
  ok([kn, xp, pt, mk, nm].every(r => r.body.demo === true) && /K\.data\.demo \? ' \[DEMO\]'/.test(page('kinds.js')) && /E\.data\.demo \? ' \[DEMO\]'/.test(page('experiments.js')) && /P\.data\.demo \? ' \[DEMO\]'/.test(page('patterns.js')) && /x\.demo \? ' \[DEMO\]'/.test(page('game.js')) && /\.demo \? ' \[DEMO\]'/.test(page('compare.js')),
    'API con la demo accesa: tipi, SCHEMI ed esperimenti dicono demo: true, e le schermate scrivono [DEMO]');
  return { sid };
}
// a demo spenta: niente della demo del confronto
async function afterStop(ok, { port, get, core }, { sid } = {}) {
  const J = async u => { const r = await get(port, u); return { status: r.status, body: r.body ? JSON.parse(r.body) : null }; };
  const ar = await J('/api/archive'), xp = await J('/api/experiments'), kn = await J('/api/kinds'), sg = await J('/api/compare?signs=1'), card = await J('/api/compare?card=' + sid);
  ok(!xp.body.demo && !kn.body.demo, 'demo spenta: tipi ed esperimenti non dicono più demo');
  ok(!ar.body.some(r => r.demo || String(r.id).startsWith(DEMO.SID_PREFIX)) && !xp.body.experiments.some(e => /prova demo|CLAUDE\.md/.test(e.name)) &&
    !Object.keys(sg.body.signs).some(s => s.startsWith(DEMO.SID_PREFIX)) && card.status !== 200,
    'demo spenta: archivio, esperimenti, segni e carta non hanno più niente della demo del confronto');
  // riaccesa (CMP-DEMO-2): una demo nuova, senza l'esperimento creato né il nome cambiato prima
  if (core) {
    core.demo.start({ scale: 0.02 });
    try {
      const xp2 = await J('/api/experiments'), kn2 = await J('/api/kinds');
      ok(xp2.body.experiments.length === 2 && !xp2.body.experiments.some(e => e.name === 'prova demo') && kn2.body.kinds.length === 2 && !Object.values(kn2.body.names || {}).includes('Rinominato in demo'),
        `demo riaccesa: di nuovo i due esperimenti e i due tipi della demo, senza le modifiche di prima (${xp2.body.experiments.length} esperimenti)`);
    } finally { core.demo.stop(); }
  }
}

if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-compare-demo');
  let fails = 0;
  run((c, m) => { if (!c) { fails++; console.log('  FALLITA: ' + m); } else console.log('  ok: ' + m); }).then(() => { done(); if (fails) { console.log(fails + ' prove fallite'); process.exit(1); } console.log('Tutto a posto.'); process.exit(0); });
}
module.exports = { run, apiTests, afterStop };
