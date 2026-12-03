#!/usr/bin/env node
'use strict';
// I transcript ripresi (2.19.1, K2/K4, docs/plans/2.19.1-parcel-clarity.md), su transcript finti con la forma di quelli
// veri: il file nuovo comincia con le righe copiate da una sessione più vecchia (il suo sessionId, i suoi orari), poi
// le righe sue (sessionId = il nome del file).
//   - il pacco: le chiamate copiate non contano (né orari né token), i loro blocchi viaggiano; le loro lettere no;
//   - l'ufficio: le righe copiate non creano né aggiornano la sessione vecchia; la nascita è la prima riga sua;
//     la sessione vecchia, se ha ancora il suo file, la segue quel file;
//   - la guardia: un file senza righe con il suo nome resta com'era.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', p));
const { Synth, fake } = req('parcel/synth');
const { Parcels } = req('parcel/index');
const { OfficeState } = req('state');
const { TranscriptWatcher } = req('sources');

const OLD = 'aaaaaaaa-0000-4000-8000-0000000000a1', NEW = 'bbbbbbbb-0000-4000-8000-0000000000b2';
const DAY = 86400000;
const write = (f, lines) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); };

// 20 chiamate della sessione vecchia (3 giorni fa, una con una lettera), poi 8 della nuova (10 minuti fa, una con una lettera)
function resumed(now, { big = false } = {}) {
  const s = new Synth({ t0: now - 3 * DAY, sid: OLD, cwd: '/work/demo' });
  s.prompt('Old work on the parser.');
  let ids = s.call([{ tool: 'Agent', input: { description: 'old letter', prompt: 'Look at the old parser.', subagent_type: 'Explore' } }]);
  s.results([{ id: ids[0], text: 'Old answer.' }]);
  for (let i = 0; i < 19; i++) { ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/a' + i } }]); s.results([{ id: ids[0], text: fake('code', big ? 80000 : 2000) }]); }
  const old = s.lines.slice();
  s.sid = NEW; s.t = now - 10 * 60000;
  s.prompt('Resumed: go on.');
  ids = s.call([{ tool: 'Agent', input: { description: 'new letter', prompt: 'Check the tests.', subagent_type: 'Explore' } }]);
  s.results([{ id: ids[0], text: 'New answer.' }]);
  for (let i = 0; i < 7; i++) { ids = s.call([{ tool: 'Bash', input: { command: 'npm test' } }]); s.results([{ id: ids[0], text: 'ok ' + i }]); }
  return { all: s.lines, old, firstOwn: Date.parse(s.lines[old.length].timestamp) };
}
const callTimes = lines => lines.filter(l => l.type === 'assistant').map(l => Date.parse(l.timestamp));

function office(base) {
  const st = new OfficeState({});
  const w = new TranscriptWatcher(st, { base });
  w.watcher = { close() {} };
  w.scan(true);
  return st;
}

function run(ok) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-parcel-resume-'));
  const now = Date.now();
  try {
    // ---- il pacco
    {
      const { all, old, firstOwn } = resumed(now);
      const f = path.join(tmp, 'parcel', NEW + '.jsonl');
      write(f, all);
      const svc = new Parcels();
      svc.register(NEW, { main: f, cwd: '' });
      const d = svc.summary(NEW, 'main', { limit: 2000 });
      const own = callTimes(all).filter(t => t >= firstOwn);
      ok(d && d.calls.length === 8 && d.older === 20, `ripresa: il pacco conta le 8 chiamate della sessione, non le 20 copiate (${d && d.calls.length}, copiate ${d && d.older})`);
      ok(d && d.calls[0].t === own[0] && d.calls.every(c => c.t >= firstOwn), 'ripresa: la prima barra è la prima chiamata della sessione ripresa, non di tre giorni prima');
      const c1 = svc.call(NEW, 'main', 1);
      const copiedReads = c1 && c1.blocks.filter(b => b.cat === 'tool-results' && /Read/.test(b.tool)).length;
      ok(c1 && c1.ok && copiedReads === 19, `ripresa: la conversazione copiata viaggia nel pacco della prima chiamata (${copiedReads} risultati di Read)`);
      const oldTotal = Math.max(...old.filter(l => l.type === 'assistant').map(l => { const u = l.message.usage; return u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens; }));
      ok(d && d.calls[0].total >= oldTotal, 'ripresa: la prima chiamata pesa almeno quanto l\'ultima copiata (il contesto riparte con lei)');
      const m = svc.mail(NEW);
      ok(m && m.letters.length === 1 && m.letters[0].description === 'new letter', 'ripresa: la posta ha la lettera della sessione, non quella copiata da quella vecchia');

      // la guardia: un file il cui nome non è il sessionId di nessuna riga resta com'era
      const g = path.join(tmp, 'parcel', 'some-other-name.jsonl');
      write(g, all);
      svc.register('some-other-name', { main: g, cwd: '' });
      const dg = svc.summary('some-other-name', 'main', { limit: 2000 });
      ok(dg && dg.calls.length === 28 && dg.older === 0, 'ripresa: un file senza righe con il suo nome conta tutte le chiamate, come prima');
      // un transcript normale: niente da togliere
      const n = new Synth({ t0: now - 60000, sid: 'cccccccc-0000-4000-8000-0000000000c3' });
      n.prompt('Plain.'); n.call([{ text: 'One.' }]); n.prompt('Again.'); n.call([{ text: 'Two.' }]);
      const h = path.join(tmp, 'parcel', n.sid + '.jsonl');
      write(h, n.lines);
      svc.register(n.sid, { main: h, cwd: '' });
      const dn = svc.summary(n.sid, 'main');
      ok(dn && dn.calls.length === 2 && dn.older === 0, 'ripresa: un transcript normale resta com\'era');
    }

    // ---- l'ufficio
    for (const big of [false, true]) {
      const tag = big ? ' (file oltre 1 MB)' : '';
      const base = path.join(tmp, 'office' + (big ? '-big' : ''));
      const { all, firstOwn } = resumed(now, { big });
      write(path.join(base, 'projects', '-work-demo', NEW + '.jsonl'), all);
      const st = office(base);
      const sn = st.sessions.get(NEW);
      ok(!st.sessions.has(OLD), 'ripresa: le righe copiate non creano una sessione fantasma con l\'id vecchio' + tag);
      ok(sn && sn.createdAt === firstOwn && sn.lastActivity >= firstOwn, 'ripresa: la sessione nasce alla sua prima riga, non a quella copiata di tre giorni prima' + tag);
    }
    {
      // la sessione vecchia con il suo file (ancora recente): la segue quel file, una volta sola
      const base = path.join(tmp, 'office-both');
      const { all, old } = resumed(now);
      write(path.join(base, 'projects', '-work-demo', NEW + '.jsonl'), all);
      const alone = path.join(tmp, 'office-old-alone');
      write(path.join(alone, 'projects', '-work-demo', OLD + '.jsonl'), old);
      write(path.join(base, 'projects', '-work-demo', OLD + '.jsonl'), old);
      const st = office(base), ref = office(alone);
      const so = st.sessions.get(OLD), ro = ref.sessions.get(OLD);
      ok(so && ro && so.tok.out === ro.tok.out && so.tok.out > 0 && so.lastActivity === ro.lastActivity, `ripresa: la sessione vecchia con il suo file c'è ancora, con i suoi token contati una volta sola (${so && so.tok.out} = ${ro && ro.tok.out})`);
      ok(st.sessions.has(NEW) && st.sessions.get(NEW).tok.out < so.tok.out, 'ripresa: la sessione nuova ha solo i suoi token');
    }
    {
      // la guardia dell'ufficio: un file senza righe con il suo nome resta com'era (le righe vanno al loro sessionId)
      const base = path.join(tmp, 'office-guard');
      const s = new Synth({ t0: now - 60000, sid: OLD });
      s.prompt('x'); s.call([{ text: 'y' }]);
      write(path.join(base, 'projects', '-work-demo', 'dddddddd-0000-4000-8000-0000000000d4.jsonl'), s.lines);
      const st = office(base);
      ok(st.sessions.has(OLD), 'ripresa: un file senza righe con il suo nome resta com\'era nell\'ufficio');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { run };

if (require.main === module) {
  require('./test-guard').requireTempDataDir('unit-parcel-resume');
  let failed = 0;
  run((cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failed++; });
  console.log(failed ? `\n${failed} controlli falliti` : '\nTutto a posto.');
  process.exit(failed ? 1 : 0);
}
