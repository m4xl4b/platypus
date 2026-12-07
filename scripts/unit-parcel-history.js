#!/usr/bin/env node
'use strict';
// Prove del pacco nello storico (2.19, C9 di docs/plans/2.19-the-parcel.md), su transcript finti con numeri veri per
// costruzione (src/core/parcel/synth.js e la demo del pacco, parcel/demo.js):
//   - i documenti `parcels`: esattamente i campi dichiarati, accettati dalla guardia in modo 'reject';
//   - le scritture incrementali (l'ultima chiamata aspetta, i giri sono limitati, dopo un riavvio niente si riscrive);
//   - le cinque metriche del pacco per sessione, nel riassunto e nello storico nel tempo (history-query.js);
//   - la lezione heavy-read: nasce dopo una sessione, diventa forte alla seconda;
//   - la funzione context-diet: resta in ombra anche se la si accende, e non dà mai contesto all'agente.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', ...p.split('/')));
const { Synth, fake } = req('core/parcel/synth');
const { buildDemo } = req('core/parcel/demo');
const { Parcels } = req('core/parcel/index');
const PH = req('core/parcel/history');
const C = req('core/parcel/calls');
const { openStore } = req('core/store');
const { declareCollections, COLLECTIONS } = req('core/store/collections');
const { History, PARCEL_FIELDS } = req('core/history');
const HQ = req('core/history-query');
const bt = req('core/bottega');
const feedback = req('core/feedback');
req('core/feedback-rules');
const i18n = req('i18n');

const MIN = 60000;
const near = (a, b, rel, abs = 0.02) => Math.abs(a - b) <= Math.max(abs, Math.abs(b) * rel);
function write(file, lines) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); return file; }

// uno storico finto attorno a uno store vero in memoria con la guardia in modo 'reject': ogni documento con un campo
// non dichiarato fa fallire la scrittura (e la prova)
function rejectHistory() {
  const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
  const h = { store, keys: { keyNow: () => 'proj-1' }, stats: new Map(), rejected: 0, written: 0 };
  h.queue = (coll, doc) => { try { store.collection(coll).put(doc); h.written++; } catch (e) { h.rejected++; h.lastError = e.message; } };
  h.setParcelStats = (sid, v) => h.stats.set(sid, v);
  return h;
}
// una sessione come la vede l'ufficio, solo quello che serve
const officeSession = (sid, cwd, subs = []) => ({ id: sid, cwd, demo: false, ended: false, lastActivity: 1, createdAt: 0, main: { id: 'main', name: 'CLAUDE' }, subs: new Map(subs.map(a => [a, { id: a, finished: false }])) });
// i numeri attesi di una sessione, rifatti dalle analisi (quelle del servizio, non dai documenti scritti)
function expected(parcels, sid, aids) {
  let total = 0, fixed = 0, tools = 0, rent = 0, mainTotal = 0, mainPrompt = 0;
  for (const aid of aids) {
    const an = parcels.analysisOf(parcels.fileOf(sid, aid));
    for (const c of an.A.calls) {
      total += c.total; fixed += c.input.fixed; tools += c.input['tool-results'];
      for (const k of C.INPUT_CATS) if (k !== 'fixed' && k !== 'memory') rent += c.input[k];
      if (aid === 'main') { mainTotal += c.total; mainPrompt += c.input['your-prompt']; }
    }
  }
  return { fixed_share: 100 * fixed / total, tool_results_share: 100 * tools / total, context_rent: rent, prompt_share: 100 * mainPrompt / mainTotal };
}

function run(ok) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-parcel-history-'));
  try { body(ok, tmp); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function body(ok, tmp) {
  // ---------------------------------------------------------------- documenti, guardia e scritture incrementali
  console.log('pacco nello storico: documenti, guardia, scritture incrementali');
  const cwd = '/work/inc';
  const s = new Synth({ fixed: 14000, sid: 'ph-sess-1', cwd });
  s.prompt('Fix the importer, then check the exporter please.');
  const spread = () => { s.t += 4 * MIN; }; // le chiamate a 4 minuti l'una dall'altra: un'ora di lavoro vera
  let ids = s.call([{ thinking: 200 }, { tool: 'Read', input: { file_path: cwd + '/src/importer.js' } }]);
  s.results([{ id: ids[0], text: fake('code', 8000) }]); spread();
  for (let i = 0; i < 3; i++) { ids = s.call([{ tool: 'Bash', input: { command: 'npm test' } }]); s.results([{ id: ids[0], text: fake('en', 1500) }]); spread(); }
  const phase1 = s.lines.slice();
  const calls1 = s.truthCalls.length; // 4
  for (let i = 0; i < 4; i++) { ids = s.call([{ tool: 'Grep', input: { pattern: 'export' } }]); s.results([{ id: ids[0], text: fake('code', 2500) }]); spread(); }
  s.compact(fake('en', 2000));
  s.prompt('Now the exporter.');
  ids = s.call([{ thinking: 100 }, { tool: 'Agent', input: { description: 'Check exporter', prompt: fake('en', 600), subagent_type: 'reviewer' } }]);
  const sub = s.spawn(ids[0], { agentId: 'sub01', type: 'reviewer', description: 'Check exporter', prompt: fake('en', 600) });
  for (let i = 0; i < 3; i++) { const t = sub.call([{ tool: 'mcp__claude.ai_docs__search', input: { q: 'x' } }]); sub.results([{ id: t[0], text: fake('en', 3000) }]); }
  sub.call([{ text: fake('en', 400) }]);
  s.t = sub.t;
  s.results([{ id: ids[0], text: fake('en', 400), toolUseResult: { status: 'completed', agentId: 'sub01' } }]); spread();
  for (let i = 0; i < 3; i++) { ids = s.call([{ tool: 'Bash', input: { command: 'npm test' } }]); s.results([{ id: ids[0], text: fake('en', 1200) }]); spread(); }
  s.call([{ text: 'Done.' }]);
  const callsAll = s.truthCalls.length;

  const dir = path.join(tmp, 'claude', 'projects', '-work-inc');
  const mainFile = path.join(dir, s.sid + '.jsonl');
  const subFile = path.join(dir, s.sid, 'subagents', 'agent-sub01.jsonl');
  write(mainFile, phase1);
  // il servizio del pacco con il suo orologio: la sua LRU tiene un'analisi per STALE_MS (3 s) anche se il file cresce
  let pnow = Date.now();
  const parcels = new Parcels({ locate: sid => (sid === s.sid ? { main: mainFile, cwd } : null), now: () => pnow });
  const H = rejectHistory();
  const logs = [];
  const ph = new PH.ParcelHistory({ history: H, parcels, log: m => logs.push(m) });
  const off = officeSession(s.sid, cwd, ['sub01']);
  const state = { sessions: new Map([[s.sid, off]]) };
  const coll = H.store.collection('parcels');
  const lastT1 = Date.parse(phase1[phase1.length - 1].timestamp);
  let now = lastT1 + 30000;

  let r = ph.sweep(state, { now });
  ok(r.sessions === 1 && coll.count({}) === calls1 - 1 && H.rejected === 0, `incrementale: al primo giro ${coll.count({})} chiamate di ${calls1}; l'ultima aspetta (può essere ancora in corso)`);
  const declared = new Set([...Object.keys(COLLECTIONS.parcels.fields), '_id', 'project', 't']);
  const docs = coll.find({});
  ok(docs.every(d => Object.keys(d).every(k => declared.has(k)) && Object.keys(COLLECTIONS.parcels.fields).every(k => k in d)), 'documenti: esattamente i campi dichiarati, tutti presenti');
  ok(docs.every(d => d._id === `${s.sid}:main:${d.n}` && d.project === 'proj-1' && d.agent === 'main' && d.session === s.sid && typeof d.t === 'number' && d.t > 0), 'documenti: _id "<sessione>:<agente>:<n>", progetto e tempo');
  ok(docs.every(d => Object.keys(d.input).every(k => C.INPUT_CATS.includes(k)) && Object.values(d.tools).every(v => typeof v === 'number') && typeof d.cost === 'number' && d.subscription === true), 'documenti: solo numeri, con le categorie del pacco come chiavi; il nome degli strumenti come chiave di tools');
  ok(!JSON.stringify(docs).includes('importer') && !JSON.stringify(docs).includes(fake('code', 40)), 'documenti: nessun nome di file, nessun testo del transcript');
  off.lastActivity = 2;
  r = ph.sweep(state, { now: now + 1000 });
  ok(r.sessions === 0 && coll.count({}) === calls1 - 1, 'incrementale: una sessione si guarda al massimo ogni 5 minuti');
  now += PH.SWEEP_MS;
  r = ph.sweep(state, { now });
  ok(coll.count({}) === calls1, 'incrementale: passato il tempo, l\'ultima chiamata entra (il file non è cambiato)');
  // la seconda parte della sessione, con il sottoagente (finito)
  write(mainFile, s.lines);
  write(subFile, sub.lines); fs.writeFileSync(subFile.slice(0, -6) + '.meta.json', JSON.stringify(sub.meta));
  off.lastActivity = 3; off.subs.get('sub01').finished = true;
  now = Date.parse(s.lines[s.lines.length - 1].timestamp) + 10 * MIN;
  // la vista del pacco ha appena analizzato il file (meno di 3 s fa): l'analisi è indietro, il resto aspetta il giro dopo
  r = ph.sweep(state, { now });
  ok(coll.count({ agent: 'main' }) === calls1 && ph.sessions.get(s.sid).held, 'incrementale: con un\'analisi di pochi secondi prima (la LRU del servizio) non si salta niente: il resto al giro dopo');
  pnow += 10000; now += PH.SWEEP_MS;
  r = ph.sweep(state, { now });
  const mainN = coll.find({ agent: 'main' }).map(d => d.n).sort((a, b) => a - b), subN = coll.find({ agent: 'sub01' }).map(d => d.n).sort((a, b) => a - b);
  ok(mainN.length === callsAll && mainN.every((n, i) => n === i + 1) && subN.length === sub.truthCalls.length && subN.every((n, i) => n === i + 1) && H.rejected === 0,
    `incrementale: tutte le chiamate una volta sola, in ordine (capo ${mainN.length} di ${callsAll}, sottoagente ${subN.length} di ${sub.truthCalls.length}); nessun doppione`);
  const subDocs = coll.find({ agent: 'sub01' });
  ok(subDocs.every(d => d.sidechain === true) && subDocs.some(d => Object.keys(d.tools).includes('MCP claude_ai_docs')) && coll.find({ agent: 'main' }).every(d => d.sidechain === false),
    'documenti: un sottoagente è sidechain; un nome di strumento con un punto diventa una chiave valida (senza "." né "$")');
  ok(coll.find({ compact: true }).length === 1, 'documenti: la compattazione segnata sulla chiamata dopo');
  const docsBefore = coll.count({});
  // un riavvio: un servizio nuovo rilegge il segno dallo storico e non riscrive niente, nemmeno alla fine della sessione
  const ph2 = new PH.ParcelHistory({ history: H, parcels });
  off.ended = true;
  const w0 = H.written;
  r = ph2.sweep(state, { now: now + 1000 });
  ok(coll.count({}) === docsBefore && H.written === w0 && r.docs === 0, 'riavvio: il segno di ogni agente viene dallo storico, nessuna chiamata riscritta');
  ok(ph2.sweep(state, { now: now + PH.SWEEP_MS * 3 }).sessions === 0, 'fine: dopo l\'ultimo giro la sessione finita non si guarda più');

  // ---------------------------------------------------------------- lo storico scritto prima della 2.19.2 (2.19.3)
  console.log('pacco nello storico: le chiamate scritte prima della 2.19.2 si rifanno');
  {
    const cwdM = '/work/mail';
    const m = new Synth({ fixed: 9000, sid: 'ph-mail-1', cwd: cwdM });
    m.prompt('Start the team, please.').origin = { kind: 'human' };
    for (let i = 0; i < 3; i++) {
      m.prompt('Another Claude session sent a message:\n<teammate-message teammate_id="reader">\n' + fake('en', 4000) + '\n</teammate-message>');
      m.call([{ text: 'Noted.' }]); m.t += 4 * MIN;
    }
    const fileM = write(path.join(tmp, 'claude', 'projects', '-work-mail', m.sid + '.jsonl'), m.lines);
    const parcelsM = new Parcels({ locate: sid => (sid === m.sid ? { main: fileM, cwd: cwdM } : null) });
    const HM = rejectHistory();
    const offM = { ...officeSession(m.sid, cwdM), ended: true };
    new PH.ParcelHistory({ history: HM, parcels: parcelsM }).sweep({ sessions: new Map([[m.sid, offM]]) }, { now: Date.now() + 10 * MIN });
    const collM = HM.store.collection('parcels');
    const right = collM.find({ session: m.sid }).sort((a, b) => a.n - b.n);
    // com'erano prima della 2.19.2: i messaggi del compagno nel tuo prompt, senza la chiave agent-mail; e una chiamata il
    // cui totale non torna più (i numeri delle chiamate cambiati fra le versioni): quella resta com'è
    for (const d of right) {
      const input = { ...d.input, 'your-prompt': d.input['your-prompt'] + d.input['agent-mail'] };
      delete input['agent-mail'];
      collM.put({ ...d, input, ...(d.n === 1 ? { total: d.total + 7 } : {}) });
    }
    const oldShare = PH.statsOf((() => { const r = { sums: { total: 0, fixed: 0, tools: 0, rent: 0, mainTotal: 0, mainPrompt: 0, compact: 0 }, slots: new Set() }; for (const d of collM.find({})) { r.sums.total += d.total; r.sums.mainTotal += d.total; r.sums.mainPrompt += d.input['your-prompt']; } return r; })()).prompt_share;
    // un'altra sessione vecchia, il cui transcript non c'è più
    collM.put({ ...right[0], _id: 'ph-gone:main:1', session: 'ph-gone', input: (({ 'agent-mail': _, ...rest }) => rest)(right[0].input) });
    const phM = new PH.ParcelHistory({ history: HM, parcels: parcelsM });
    const r1 = phM.sweep({ sessions: new Map() }, { now: Date.now() });
    const after = collM.find({ session: m.sid }).sort((a, b) => a.n - b.n);
    const share = HM.stats.get(m.sid) && HM.stats.get(m.sid).prompt_share;
    ok(r1.restaled && r1.restaled.session === 'ph-gone' && collM.get('ph-gone:main:1').input['agent-mail'] === 0, 'storico vecchio: una sessione senza transcript tiene i suoi numeri, con agent-mail a 0 (non si cerca più)');
    const r2 = phM.sweep({ sessions: new Map() }, { now: Date.now() });
    const after2 = collM.find({ session: m.sid }).sort((a, b) => a.n - b.n);
    ok(r2.restaled && r2.restaled.session === m.sid && r2.restaled.rewritten === right.length - 1 && after2.every(d => 'agent-mail' in d.input) && HM.rejected === 0,
      `storico vecchio: la sessione si rianalizza fuori dall'ufficio, ${r2.restaled && r2.restaled.rewritten} chiamate di ${right.length} riscritte con lo stesso _id; la guardia non scarta niente`);
    ok(after2.slice(1).every((d, i) => JSON.stringify(d.input) === JSON.stringify(right[i + 1].input) && d.t === right[i + 1].t) && after2[0].input['agent-mail'] === 0 && after2[0].total === right[0].total + 7,
      'storico vecchio: le chiamate riscritte hanno la divisione nuova e l\'ora di allora; quella col totale cambiato resta com\'era');
    const share2 = HM.stats.get(m.sid) && HM.stats.get(m.sid).prompt_share;
    ok(oldShare > 20 && share2 < oldShare / 3, `storico vecchio: le tue parole nel riassunto passano da ${oldShare}% a ${share2}%`);
    ok(phM.sweep({ sessions: new Map() }, { now: Date.now() }).restaled === null && phM.restaleDone, 'storico vecchio: finito il lavoro, i giri dopo non cercano più');
    void after; void share;
  }

  // ---------------------------------------------------------------- le metriche per sessione
  console.log('pacco nello storico: le metriche per sessione');
  const want = expected(parcels, s.sid, ['main', 'sub01']);
  const got = H.stats.get(s.sid), first = ph.sessions.get(s.sid);
  ok(got && near(got.fixed_share, want.fixed_share, 0.01) && near(got.tool_results_share, want.tool_results_share, 0.01), `metriche: parte fissa ${got && got.fixed_share}% (attesa ${want.fixed_share.toFixed(2)}), risultati degli strumenti ${got && got.tool_results_share}% (attesa ${want.tool_results_share.toFixed(2)})`);
  ok(got && near(got.context_rent, want.context_rent, 0.01, 50) && near(got.prompt_share, want.prompt_share, 0.02), `metriche: affitto ${got && got.context_rent} token (atteso ${Math.round(want.context_rent)}), le tue parole ${got && got.prompt_share}% del pacco del capo (attese ${want.prompt_share.toFixed(2)})`);
  const times = coll.find({}).map(d => d.t), slots = new Set(times.map(t => Math.floor(t / PH.SLOT_MS))), hours = slots.size * PH.SLOT_MS / 3600000;
  ok(got && hours >= 0.25 && near(got.compactions_per_hour, 1 / hours, 0.02), `metriche: compattazioni per ora di lavoro ${got && got.compactions_per_hour} (una in ${hours.toFixed(2)} h di fette con almeno una chiamata)`);
  ok(JSON.stringify(PH.statsOf(ph2.sessions.get(s.sid))) === JSON.stringify(PH.statsOf(first)), 'metriche: dopo un riavvio, le stesse (rifatte dai documenti nello storico)');
  ok(PH.statsOf({ sums: { total: 1000, fixed: 100, tools: 0, rent: 900, mainTotal: 1000, mainPrompt: 10, compact: 3 }, slots: new Set([1, 2]) }).compactions_per_hour === undefined, 'metriche: con meno di un quarto d\'ora di lavoro, niente compattazioni per ora (sarebbero numeri a caso)');
  ok(PH.toolField('MCP claude.ai') === 'MCP claude_ai' && PH.toolField('a$b') === 'a_b', 'chiavi degli strumenti: senza "." né "$"');

  // nel riassunto della sessione (History vero, in memoria) e nello storico nel tempo
  {
    const logsH = [];
    const real = new History({ dir: path.join(tmp, 'hist'), backend: 'memory', log: m => logsH.push(m) });
    const phR = new PH.ParcelHistory({ history: real, parcels });
    const offR = { ...officeSession(s.sid, cwd, ['sub01']), ended: true, createdAt: Date.parse(s.lines[0].timestamp) };
    offR.subs.get('sub01').finished = true;
    const st = { sessions: new Map([[s.sid, offR]]), costOf: () => 0 };
    phR.sweep(st, { now });
    real.summarize(st);
    real.flush();
    const doc = real.store.collection('sessions').get(s.sid);
    ok(doc && PARCEL_FIELDS.every(k => Number.isFinite(doc[k])) && real.store.collection('parcels').count({ session: s.sid }) === docsBefore && !logsH.some(m => /store:/.test(m)),
      `riassunto: i cinque numeri del pacco nella sessione (${doc && PARCEL_FIELDS.map(k => k + ' ' + doc[k]).join(', ')}); le chiamate in parcels; la guardia non ha scartato niente`);
    const all = HQ.queryAll(real.store, { from: offR.createdAt - 7 * 86400000, to: offR.createdAt + 86400000, bucket: 'week' });
    const b = all.tool_results_share.buckets.find(x => x.counted);
    ok(HQ.PARCEL_METRICS.every(m => HQ.SESSION_METRICS.includes(m) && all[m]) && b && near(b.perSession, doc.tool_results_share, 0.0001), 'storia: le metriche del pacco tra quelle delle sessioni, lette dal riassunto');
    real.stop();
  }
  // la tendenza: più basso è meglio per risultati degli strumenti, affitto e compattazioni; le due quote informative non giudicano
  {
    const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
    const NOW = Date.parse('2026-12-03T12:00:00Z'), DAY = 86400000;
    for (let i = 0; i < 12; i++) {
      const old = i >= 6;
      store.collection('sessions').put({ _id: 'S' + i, project: 'p1', t: NOW - (old ? 40 : 3) * DAY - i * 3600000, fixed_share: old ? 20 : 12, tool_results_share: old ? 55 : 35, context_rent: old ? 9e6 : 5e6, compactions_per_hour: old ? 0.9 : 0.4, prompt_share: old ? 0.4 : 0.9 });
    }
    const all = HQ.queryAll(store, { projects: ['p1'], from: NOW - 70 * DAY, to: NOW, metrics: HQ.PARCEL_METRICS });
    const t = m => HQ.trend(all[m], NOW);
    ok(['tool_results_share', 'context_rent', 'compactions_per_hour'].every(m => t(m).verdict === 'fewer' && t(m).better === true && HQ.LOWER_IS_BETTER.has(m)), 'tendenza: meno risultati degli strumenti, meno affitto, meno compattazioni = meglio');
    ok(t('fixed_share').verdict === 'fewer' && t('fixed_share').better === null && t('prompt_share').verdict === 'more' && t('prompt_share').better === null, 'tendenza: la parte fissa e le tue parole si leggono senza giudizio (dipendono dalla lunghezza delle sessioni)');
    let bad = null;
    try { store.collection('sessions').put({ _id: 'S99', project: 'p1', t: NOW, parcel_text: 'x' }); } catch (e) { bad = e; }
    ok(bad && bad.code === 'undeclared-field', 'riassunto: un campo del pacco non dichiarato non entra');
  }

  // ---------------------------------------------------------------- la lezione heavy-read
  console.log('pacco nello storico: la lezione heavy-read');
  const book = new bt.Bottega({ log: () => {} });
  try {
    const shop = '/work/shop';
    const learnLog = [];
    const runDemo = (name, ended) => {
      const sid = 'ph-demo-' + name;
      const out = buildDemo(path.join(tmp, 'demo-' + name), { a: { sid, cwd: shop } });
      const pp = new Parcels({ locate: () => null });
      pp.register(sid, out[sid]);
      const hh = rejectHistory();
      const p = new PH.ParcelHistory({ history: hh, parcels: pp, learn: (c, cases) => { learnLog.push(...cases); return book.learn(c, cases); }, nameOf: () => 'CLAUDE' });
      const o = { ...officeSession(sid, shop), ended };
      p.sweep({ sessions: new Map([[sid, o]]) }, { now: Date.now() + 10 * MIN });
      return { hh, pp, p, sid, o };
    };
    const live = runDemo('live', false);
    ok(live.hh.written > 30 && !learnLog.length, `heavy-read: mentre la sessione è aperta si scrivono le chiamate (${live.hh.written}), ma nessun caso (le quote cambiano ancora)`);
    const d1 = runDemo('one', true);
    const c1 = learnLog.filter(c => c.sid === d1.sid);
    const lock = c1.find(c => c.key === 'Read package-lock.json');
    ok(lock && c1.every(c => c.kind === 'heavy-read') && /^\d+% · \d+k$/.test(lock.excerpt) && Number(lock.excerpt.split('%')[0]) >= 20,
      `heavy-read: il lockfile letto intero pesa nel pacco (${lock && lock.excerpt}); la chiave è il solo nome del file, la prova solo numeri`);
    ok(!c1.some(c => /session\.ts|login\.md|logout/.test(c.key)), 'heavy-read: i file letti ma leggeri non diventano lezioni');
    ok(d1.hh.rejected === 0 && !JSON.stringify(d1.hh.store.collection('parcels').find({})).includes('package-lock'), 'heavy-read: nei documenti `parcels` il nome del file non c\'è');
    let L = book.view(shop).lessons.find(l => l.kind === 'heavy-read' && l.key === 'Read package-lock.json');
    ok(L && L.level === 'observation' && L.count === 1, 'heavy-read: dopo una sessione è un\'osservazione');
    const d2 = runDemo('two', true);
    L = book.view(shop).lessons.find(l => l.kind === 'heavy-read' && l.key === 'Read package-lock.json');
    ok(L && L.level === 'lesson' && L.count === 2 && L.sessions.length === 2 && L.evidence.every(e => /^\d+% · \d+k$/.test(e.excerpt)), `heavy-read: dopo due sessioni è una lezione forte (peso ${L && L.weight})`);
    ok(L && L.title.includes('package-lock.json') && L.detail.includes(String(bt.heavyShare(L)) + '%'), `heavy-read: titolo e spiegazione con la quota media («${L && L.title}»)`);
    ok(bt.lessonLines([L]).length === 0, 'heavy-read: per ora non va né nel CLAUDE.md né nelle lezioni a inizio sessione (context-diet è in ombra)');
    // la stessa sessione riletta da capo (un riavvio): gli stessi casi, con gli stessi tempi, non contano due volte
    const again = new PH.ParcelHistory({ history: rejectHistory(), parcels: d2.pp, learn: (c, cases) => { learnLog.push(...cases); return book.learn(c, cases); }, nameOf: () => 'CLAUDE' });
    const before = learnLog.length;
    again.sweep({ sessions: new Map([[d2.sid, d2.o]]) }, { now: Date.now() + 10 * MIN });
    ok(learnLog.length > before && book.view(shop).lessons.find(l => l.key === 'Read package-lock.json').count === 2, 'heavy-read: la stessa sessione riletta dopo un riavvio non conta due volte');
    // il Nonno nel fumetto: l'agente sta leggendo proprio quel file
    const agentReading = [{ id: 'main', name: 'CLAUDE', world: { steps: [{ act: 'read', target: 'package-lock.json', t: Date.now(), err: null }] } }];
    const hint = bt.hints({ id: 'x', cwd: shop }, agentReading, book.view(shop).lessons, Date.now())[0];
    ok(hint && hint.kind === 'heavy-read' && hint.text.includes('package-lock.json'), `heavy-read: il Nonno lo dice nel fumetto quando l'agente lo legge («${hint && hint.text}»)`);
    ok(bt.heavyParts('Read package-lock.json').file === 'package-lock.json' && bt.heavyParts('Bash').tool === 'Bash' && !bt.heavyParts('MCP github').file, 'heavy-read: la chiave è "Read <nome>" per un file, il tipo di strumento altrimenti');
    ok(PH.heavyKey({ tool: 'Read', label: 'Read package-lock.json' }) === 'Read package-lock.json' && PH.heavyKey({ tool: 'Read', label: 'Read ' + 'x'.repeat(60) }) === null && PH.heavyKey({ tool: 'Agent', label: 'Agent x' }) === null && PH.heavyKey({ tool: 'Bash', label: 'Bash npm test' }) === 'Bash',
      'heavy-read: un\'etichetta forse tagliata non dà un nome; le lettere dei sottoagenti non sono letture');

    // ---------------------------------------------------------------- context-diet: solo in ombra
    console.log('pacco nello storico: context-diet resta in ombra');
    const lessons = () => book.view(shop).lessons;
    const pre = (input = {}) => ({ hook_event_name: 'PreToolUse', session_id: 'ph-diet', tool_name: 'Read', tool_input: { file_path: shop + '/package-lock.json', ...input }, tool_use_id: 'toolu_1', cwd: shop });
    const go = (settings, input) => feedback.respond(pre(input), { now: Date.now, settings, cwd: shop, lessons, log: { append: (c, e) => e } }, new feedback.Gate());
    ok(feedback.FEATURES.contextDiet === 'fbContextDiet' && feedback.SHADOW_ONLY.has('contextDiet') && feedback.modeOf({}, 'contextDiet') === 'off' && go({}).entry === null, 'context-diet: registrata nel feedback, spenta di base');
    ok(feedback.modeOf({ fbContextDiet: 'on' }, 'contextDiet') === 'shadow' && feedback.cleanMode('fbContextDiet', 'on') === 'shadow' && feedback.cleanMode('fbContextDiet', 'experiment') === 'shadow', 'context-diet: "accesa" ed "esperimento" diventano ombra');
    const lang = i18n.getLang();
    i18n.setLang('it');
    let on;
    try { on = go({ fbContextDiet: 'on' }); } finally { i18n.setLang(lang); }
    ok(on.out === null && on.entry && on.entry.mode === 'shadow' && on.entry.feature === 'contextDiet' && on.entry.lessonId === L.id && /^Platypus: in this project reading `package-lock\.json` whole has taken on average \d+% of the context/.test(on.entry.text) && on.entry.local && on.entry.local !== on.entry.text,
      `context-diet: accesa, registra soltanto quello che avrebbe detto, mai contesto all'agente («${on.entry && on.entry.text.slice(0, 80)}…»)`);
    ok(go({ fbContextDiet: 'shadow' }, { offset: 1, limit: 200 }).entry === null && go({ fbContextDiet: 'shadow' }, { file_path: shop + '/src/app.js' }).entry === null, 'context-diet: una lettura parziale o un altro file non dicono niente');
    ok(feedback.respond({ ...pre(), tool_name: 'Bash', tool_input: { command: 'cat package-lock.json' } }, { now: Date.now, settings: { fbContextDiet: 'shadow' }, cwd: shop, lessons, log: { append: (c, e) => e } }, new feedback.Gate()).entry === null, 'context-diet: solo per Read');
    const judged = req('core/outcomes').judge({ t: 0, feature: 'contextDiet', about: { kind: 'heavy-read', file: 'package-lock.json' } }, null, 1);
    ok(judged && judged.outcome === 'unclear', 'context-diet: l\'esito non si può dire (i passi non hanno offset e limit)');
  } finally { book.stop(); }

  // la demo dell'ufficio non scrive niente
  {
    const hh = rejectHistory();
    const p = new PH.ParcelHistory({ history: hh, parcels });
    p.sweep({ sessions: new Map([[s.sid, { ...officeSession(s.sid, cwd), demo: true, ended: true }]]) }, { now });
    ok(hh.written === 0, 'demo: le sessioni della demo non lasciano niente nello storico');
  }
  ok(!logs.length, 'nessun avviso nel registro: niente transcript troppo grandi, nessuna analisi fallita');
}

module.exports = { run };

if (require.main === module) {
  require('./test-guard').requireTempDataDir('unit-parcel-history');
  let failed = 0;
  run((cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failed++; });
  console.log(failed ? `\n${failed} controlli falliti` : '\nTutto a posto.');
  process.exit(failed ? 1 : 0);
}
