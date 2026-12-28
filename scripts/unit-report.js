#!/usr/bin/env node
'use strict';
// Prove del report di sessione e della sua esportazione (2.20, P5 di docs/plans/2.20-session-report.md), sulla sessione
// finta con la verità nota (src/core/ledger-synth.js):
//   - le sezioni: copertina, riepilogo, supervisione, conseguenze, deleghe, errori, limiti; mai il testo se non chiesto;
//   - il testo a richiesta: le caselle, scrub sui segreti, i risultati degli strumenti fuori se non spuntati;
//   - la cartella: cinque file, la catena, il manifest; la verifica scopre un byte cambiato, un evento cambiato, un
//     evento tolto; una cartella con un report non si riscrive; l'HTML senza script e con il testo protetto;
//   - senza transcript, dal registro: lo stesso report, e i limiti lo dicono.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', ...p.split('/')));
const SR = req('core/session-report');
const L = req('core/ledger');
const { scenario, SECRET, PROMPT } = req('core/ledger-synth');
const { openStore } = req('core/store');
const { declareCollections } = req('core/store/collections');

const write = (file, lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); return file; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function run(ok) {
  console.log('report di sessione: il report');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-report-'));
  try {
    const base = path.join(tmp, 'claude'), cwd = path.join(tmp, 'work', 'app').replace(/\\/g, '/');
    const S = scenario({ cwd });
    const { sid } = S;
    const main = write(path.join(base, 'projects', 'p', sid + '.jsonl'), S.main);
    const sub = write(path.join(base, 'projects', 'p', sid, 'subagents', 'agent-sub1.jsonl'), S.subs.sub1);
    const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
    const P = 'proj-1';
    store.collection('projects').put({ _id: P, name: 'app' });
    for (const d of S.ledger) store.collection('ledger').put({ ...d, project: P });
    for (const d of S.feedback) store.collection('feedback').put({ ...d, project: P });
    for (const d of S.risks) store.collection('risks').put({ ...d, project: P });
    const files = { main, cwd, source: 'code', subs: [{ aid: 'sub1', path: sub }] };
    const id = t => `${sid}:main:${t}`;

    // senza testo
    const r = SR.make(sid, { files, store, base, now: Date.parse('2026-12-08T10:00:00Z') });
    const keys = ['format', 'cover', 'summary', 'oversight', 'consequences', 'delegation', 'model', 'errors', 'rules', 'limits', 'timeline'];
    ok(r && keys.every(k => k in r) && r.cover.project === 'app' && r.cover.coverage.from === 'transcript' && r.cover.coverage.office && r.cover.claudeCode.includes('2.1.330') && r.cover.modes.join() === 'default,acceptEdits',
      'le sezioni del report; la copertina: progetto, fonte, ufficio, versioni di Claude Code, modalità');
    const bare = SR.make(sid, { files, base }), noCwd = SR.make(sid, { files: { ...files, cwd: '' }, base });
    ok(bare && bare.cover.project === 'app' && noCwd && noCwd.cover.project === 'app', 'senza registro il progetto è il nome della cartella, come nell\'archivio');
    // la pagina (P6): renderer/sreport.js mette ogni valore con textContent, e index.html la carica
    const page = fs.readFileSync(path.join(ROOT, 'renderer', 'sreport.js'), 'utf8'), index = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
    ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(page) && /<script src="sreport\.js"><\/script>/.test(index) && /<div id="sreport" hidden><\/div>/.test(index),
      'la pagina del report: nessun innerHTML (tutto con textContent), caricata da index.html');
    const s = r.summary;
    ok(s.actions === 13 && s.prompts === 4 && s.irreversible === 1 && s.damage === 1 && s.subagents === 1 && s.fastOffice === 1 && s.approved.mode === 6, 'il riepilogo: i conteggi della timeline');
    const ids = xs => xs.map(x => x.id);
    { // con una domanda dell'interruzione: a parte, anche nell'esportazione (R22-BOOK-1)
      const st = { collection: n => (n === 'feedback' ? { find: q => [...store.collection(n).find(q), { _id: 'gq', t: S.feedback[0].t + 1, sid, agent: 'main', feature: 'guard', mode: 'on', event: 'PreToolUse', toolUseId: 'toolu_2', text: 'Platypus (guardia): Confermi?' }, { _id: 'gs', t: S.feedback[0].t + 2, sid, agent: 'main', feature: 'fear', mode: 'shadow', event: 'PreToolUse', text: 'x' }, { _id: 'gl', t: S.feedback[0].t + 3, sid, agent: 'main', feature: 'elder', mode: 'on', outcome: 'late', event: 'PreToolUse', text: 'x' }] } : store.collection(n)) };
      const g = SR.make(sid, { files, store: st, base }), md = SR.render(g, { files, base }).files['report.md'];
      ok(g.summary.questions === 1 && g.summary.platypus === r.summary.platypus && ids(g.oversight.questions).join() === 'fb:gq' && !ids(g.oversight.platypus).includes('fb:gq') && g.timeline.some(e => e.id === 'fb:gq') && /Platypus \(guardia\): Confermi\?/.test(md),
        'la domanda dell\'interruzione: contata e elencata a parte dai messaggi agli agenti, e resta nella timeline');
    }
    { // nella timeline dell'esportazione si vede che cosa non è mai partito (R22-BOOK-3)
      const st = { collection: n => (n === 'feedback' ? { find: () => [['a', 'shadow'], ['b', 'on', 'late'], ['c', 'on']].map(([_id, mode, outcome], i) => ({ _id, t: S.feedback[0].t + i, sid, agent: 'main', feature: 'fear', mode, ...(outcome ? { outcome } : {}), text: 'x' })) } : store.collection(n)) };
      const g = SR.make(sid, { files, store: st, base }), R = SR.render(g, { files, base }).files;
      ok(g.timeline.filter(e => e.unsent).map(e => e.id).join() === 'fb:a,fb:b' && ['report.md', 'report.html'].every(f => (R[f].match(/fear \((non mandato|not sent)\)/g) || []).length === 2), 'la timeline del report dice quali messaggi non sono mai partiti');
    }
    const o = r.oversight;
    ok(ids(o.asked).includes(id('toolu_1')) && ids(o.asked).includes(id('toolu_7')) && ids(o.irreversibleWithoutAsking).join() === id('toolu_3') && ids(o.refusedByMachine).includes(id('toolu_2')) && ids(o.refusedByMachine).includes(`${sid}:sub1:toolu_s1`) && o.platypus.length === 1 && o.turns.human >= 1 && o.denials.total === 1,
      'la supervisione: chi è stato chiesto, l\'irreversibile approvato senza chiedere, i rifiuti della macchina, il messaggio di Platypus, chi ha cominciato i turni');
    const q = r.consequences;
    ok(q.files.join() === 'notes/new.md,src/app.js' && ids(q.irreversible).join() === id('toolu_3') && ids(q.damage).join() === id('toolu_8') && ids(q.git).length === 3 && ids(q.external).includes(id('toolu_8')),
      'le conseguenze: i file, l\'irreversibile, il danno, git, gli effetti esterni');
    ok(r.delegation.length === 1 && r.delegation[0].agent === 'sub1' && r.model.compactions.length === 1 && ids(r.errors).join() === id('toolu_5'), 'le deleghe, le compattazioni, gli errori');
    ok(r.limits.some(l => /2 azioni|2 actions/.test(l)) && r.limits.some(l => /sha256/.test(l)), `i limiti scritti per questo report (${r.limits.length})`);
    ok(r.timeline.every(e => !e.text) && r.timeline.find(e => e.id === id('p:u1')).textSha256 === L.sha256(PROMPT), 'senza testo: di ogni testo solo lo sha256');
    const plain = JSON.stringify(r);
    ok(!plain.includes('hunter2') && !plain.includes(SECRET) && !plain.includes('drop table') && !plain.includes(cwd), 'senza testo: nessun testo della sessione, nessun segreto, nessuna cartella');

    // con il testo: le caselle
    console.log('report di sessione: il testo a richiesta');
    const rt = SR.make(sid, { files, store, base, options: { text: { prompts: true, inputs: true, tasks: true, results: false } } });
    const ev = i => rt.timeline.find(e => e.id === i);
    const all = JSON.stringify(rt);
    ok(ev(id('p:u1')).text.text === PROMPT && /drop table/.test(ev(id('toolu_2')).text.input) && !all.includes(SECRET) && /\[token\]/.test(ev(id('toolu_2')).text.input),
      'con il testo: la richiesta e l\'input dello strumento ci sono, il token passa da scrub');
    ok(!ev(id('toolu_5')).text.result && ev(id('toolu_5')).text.input && ev(id('toolu_4')).text.result === 'done' && !ev(id('i:u7'))?.text && /find the secret/.test(ev(id('toolu_4')).text.input) && ev(`${sid}:sub1:p:su1`).text.text.startsWith('find the secret') && rt.cover.coverage.text.join() === 'prompts,inputs,tasks',
      'i risultati degli strumenti restano fuori se non spuntati; i compiti dei sottoagenti e le loro risposte ci sono');
    const onlyRes = SR.make(sid, { files, store, base, options: { text: { results: true } } });
    ok(onlyRes.timeline.find(e => e.id === id('toolu_5')).text.result === '1 failing' && !onlyRes.timeline.find(e => e.id === id('p:u1')).text, 'ogni casella vale da sola');

    // la cartella
    console.log('report di sessione: l\'esportazione');
    const out = SR.exportTo(rt, { dir: path.join(tmp, 'out'), files, base });
    const names = fs.readdirSync(out.dir).sort();
    const man = JSON.parse(fs.readFileSync(path.join(out.dir, 'manifest.json'), 'utf8'));
    const rep = JSON.parse(fs.readFileSync(path.join(out.dir, 'report.json'), 'utf8'));
    ok(names.join() === 'VERIFY.txt,manifest.json,report.html,report.json,report.md' && man.head === out.head && rep.head === out.head && man.sources.length === 2 && man.sources.every(x => x.path.startsWith('projects/') && /^[0-9a-f]{64}$/.test(x.sha256)) && man.options.text.join() === 'prompts,inputs,tasks',
      'cinque file; il manifest: le fonti relative con il loro sha256, le opzioni, la testa');
    const rawJson = fs.readFileSync(path.join(out.dir, 'report.json'), 'utf8');
    ok(rawJson.split('\n').length >= rep.timeline.length + 10 && rep.timeline.every((e, i) => e.prev === (i ? rep.timeline[i - 1].hash : L.sha256(L.canon(man.sources)))), 'report.json: un evento per riga, ogni evento legato a quello prima');
    const v = SR.verify(out.dir, { base, known: h => (h === out.head ? { t: 1 } : null) });
    ok(v.ok && v.exported && v.sources.every(x => x.state === 'same'), 'la verifica: i file, la catena, la testa, Platypus la conosce, i transcript sono gli stessi');
    let threw = false;
    try { SR.exportTo(rt, { dir: out.dir, files, base }); } catch { threw = true; }
    ok(threw, 'una cartella con un report non si riscrive');

    // le manomissioni
    const copy = name => { const d = path.join(tmp, name); fs.mkdirSync(d); for (const f of SR.ALL_FILES) fs.copyFileSync(path.join(out.dir, f), path.join(d, f)); return d; };
    const d1 = copy('t1');
    fs.writeFileSync(path.join(d1, 'report.html'), fs.readFileSync(path.join(d1, 'report.html'), 'utf8').replace('</body>', ' </body>'));
    const v1 = SR.verify(d1, {});
    const d2 = copy('t2');
    const fake = rep.timeline.map(e => (e.id === id('toolu_3') ? { ...e, approvedBy: 'human-once' } : e));
    const reJson = SR.toJson({ ...rep, timeline: fake });
    fs.writeFileSync(path.join(d2, 'report.json'), reJson);
    fs.writeFileSync(path.join(d2, 'manifest.json'), L.canon({ ...man, files: { ...man.files, 'report.json': sha(reJson) } }) + '\n');
    const v2 = SR.verify(d2, {});
    const d3 = copy('t3');
    const cutJson = SR.toJson({ ...rep, timeline: rep.timeline.filter(e => e.id !== id('toolu_2')) });
    fs.writeFileSync(path.join(d3, 'report.json'), cutJson);
    fs.writeFileSync(path.join(d3, 'manifest.json'), L.canon({ ...man, files: { ...man.files, 'report.json': sha(cutJson) } }) + '\n');
    const v3 = SR.verify(d3, {});
    const bad = (x, n) => x.checks.find(c => c.name === n && !c.ok);
    ok(!v1.ok && bad(v1, 'report.html') && !v2.ok && bad(v2, 'chain') && !v3.ok && bad(v3, 'chain') && !SR.verify(path.join(tmp, 'nothing'), {}).ok && !SR.verify(out.dir, { known: () => null }).ok,
      `la verifica scopre un byte cambiato, un'approvazione riscritta, un evento tolto, una cartella vuota, una testa che Platypus non conosce (${bad(v2, 'chain').detail})`);

    // lo script da riga di comando, senza Platypus
    const cli = d => require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'verify-report.js'), d, '--claude', base], { encoding: 'utf8' });
    const c0 = cli(out.dir), c1 = cli(d1);
    ok(c0.status === 0 && /consistent/.test(c0.stdout) && /source projects\/p\/.*: same/.test(c0.stdout) && c1.status === 1 && /FAIL report.html/.test(c1.stdout), 'scripts/verify-report.js: 0 se torna, 1 se no, e dice che cosa');

    // HTML e Markdown
    const html = fs.readFileSync(path.join(out.dir, 'report.html'), 'utf8'), md = fs.readFileSync(path.join(out.dir, 'report.md'), 'utf8');
    const evil = SR.toHtml({ ...rep, timeline: [{ ...rep.timeline[0], what: '<script>alert(1)</script>', text: { input: '</pre><img src=x onerror=alert(1)>' } }] });
    ok(!/<script/i.test(html) && /Content-Security-Policy/.test(html) && !/<script|<img/i.test(evil) && /&lt;script&gt;/.test(evil) && !/\b(src|href)=["']?https?:/i.test(html),
      'l\'HTML: niente script, niente risorse esterne, il testo della sessione non diventa HTML');
    ok(/^# /.test(md) && md.includes(out.head) && md.includes('| ') && /```text/.test(md), 'il Markdown: le sezioni, la timeline in tabella, i testi in blocchi, la testa');

    // dal registro, senza transcript
    console.log('report di sessione: dal registro');
    const h = { store, keys: { keyNow: () => P }, queue: (coll, doc, { merge = false } = {}) => { const cl = store.collection(coll); const old = merge ? cl.get(doc._id) : null; cl.put(old ? { ...old, ...doc } : doc); }, flush: () => 0 };
    new L.Ledger({ history: h, parcels: { files: () => null }, base, readSettings: () => null }).sweep({ sessions: new Map() });
    fs.rmSync(path.join(base, 'projects'), { recursive: true, force: true });
    const rl = SR.make(sid, { files: null, store, base });
    const pick = x => x.timeline.map(e => [e.id, e.approvedBy || '', e.refusedBy || '', e.consequence || ''].join('|')).sort().join('\n');
    ok(rl && rl.cover.coverage.from === 'ledger' && pick(rl) === pick(r) && JSON.stringify(rl.summary) === JSON.stringify(r.summary) && rl.limits.some(l => /transcript/.test(l)),
      'senza transcript, dal registro: la stessa timeline e lo stesso riepilogo, e i limiti lo dicono');
    const rlt = SR.make(sid, { files: null, store, base, options: { text: { prompts: true } } });
    ok(rlt.timeline.every(e => !e.text) && rlt.cover.coverage.text.join() === 'prompts' && SR.make('nessuna', { store }) === null && SR.make('../x', { store }) === null,
      'senza transcript il testo non c\'è più; una sessione che non c\'è, o un id strano: niente report');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// chi ha cominciato i turni in una sessione dell'app desktop (verifica finale 2.21 sui dati veri): le parole della
// persona arrivano con turnOrigin/promptSource "sdk", spesso senza origin; dal registro scritto prima della correzione
// il report non riscrive niente e lo dice nei limiti
function deskRun(ok) {
  console.log('report di sessione: i turni dell\'app desktop');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-report-desk-'));
  try {
    const base = path.join(tmp, 'claude'), cwd = path.join(tmp, 'work', 'app').replace(/\\/g, '/');
    const sid = 'desk-1', T0 = Date.parse('2026-12-14T10:00:00Z');
    const c = { sessionId: sid, cwd, version: '2.1.340', entrypoint: 'claude-desktop', userType: 'external' };
    const u = (uuid, n, content, extra = {}) => ({ ...c, type: 'user', uuid, timestamp: new Date(T0 + n * 1000).toISOString(), turnOrigin: 'sdk', promptSource: 'sdk', ...extra, message: { role: 'user', content } });
    const lines = [
      u('d1', 0, 'fix the login bug please'),
      { ...c, type: 'assistant', uuid: 'a1', timestamp: new Date(T0 + 1000).toISOString(), message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'ok' }] } },
      u('d2', 10, 'and now the tests', { origin: { kind: 'human' } }),
      u('d3', 20, '<task-notification>done</task-notification>'),
      u('d4', 30, 'Continue from where you left off.', { promptSource: 'system' }),
      u('d5', 40, 'thanks, ship it'),
    ];
    const main = write(path.join(base, 'projects', 'p', sid + '.jsonl'), lines);
    const files = { main, cwd, source: 'code', subs: [] };
    const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
    const P = 'proj-1';
    store.collection('projects').put({ _id: P, name: 'app' });
    const r = SR.make(sid, { files, store, base, now: T0 + 3600000 });
    const turns = JSON.stringify(r.oversight.turns);
    ok(r.cover.kind === 'claude-desktop' && r.oversight.turns.human === 3 && r.oversight.turns.system === 2 && !r.oversight.turns.sdk, `dal transcript: i tuoi turni nell'app desktop contano come tuoi, non come "sdk" (${turns})`);
    // il registro come l'ha scritto una versione di prima: i turni come "sdk", poi il sigillo
    const ctx = { sid, aid: 'main', cwd: '' }, led = store.collection('ledger');
    lines.forEach((j, i) => { for (const e of L.extract(j, ctx, i)) { const doc = { ...(e.merge ? led.get(e.doc._id) || {} : {}), ...e.doc, project: P }; if (doc.kind === 'prompt') doc.origin = 'sdk'; led.put(doc); } });
    const c0 = L.chainOf(sid, led.find({ session: sid }));
    led.put({ _id: `${sid}:main:seal:${c0.count}`, project: P, t: T0 + 7200000, session: sid, agent: 'main', kind: 'seal', head: c0.head, count: c0.count, first: c0.first, last: c0.last });
    const rl = SR.make(sid, { files: null, store, base, now: T0 + 7200000 });
    const note = rl.limits.find(l => /"sdk"/.test(l));
    ok(rl.cover.coverage.from === 'ledger' && rl.cover.coverage.sealed === 'intact' && rl.oversight.turns.sdk === 5 && note && note.includes('5'),
      `dal registro di prima: niente si riscrive, il sigillo è intatto, e i limiti dicono che i turni "sdk" sono probabilmente tuoi (${note || 'nessun limite'})`);
    // il registro con la lettura di oggi: nessun turno "sdk", nessun limite in più
    for (const d of led.find({ session: sid })) led.delete(d._id);
    lines.forEach((j, i) => { for (const e of L.extract(j, { ...ctx, started: false }, i)) led.put({ ...(e.merge ? led.get(e.doc._id) || {} : {}), ...e.doc, project: P }); });
    const rn = SR.make(sid, { files: null, store, base, now: T0 + 7200000 });
    ok(rn.oversight.turns.human === 3 && !rn.limits.some(l => /"sdk"/.test(l)), 'dal registro letto oggi: i turni sono tuoi e i limiti non ne parlano');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const runAll = ok => { run(ok); deskRun(ok); };
module.exports = { run: runAll };

if (require.main === module) {
  let fails = 0;
  runAll((cond, msg) => { if (cond) console.log('  ✓ ' + msg); else { fails++; console.log('  ✗ ' + msg); } });
  if (fails) { console.log(`\n${fails} prove fallite`); process.exit(1); }
  console.log('\ntutte le prove passate');
}
