#!/usr/bin/env node
'use strict';
// Gli orari del pacco (2.19.1, K2/K4, docs/plans/2.19.1-parcel-clarity.md), su transcript finti:
//   - /api/parcel senza `from` restituisce l'ultima pagina (le chiamate più recenti), non la prima; i più pesanti
//     dicono quale chiamata aprire nella pagina mostrata;
//   - nel transcript principale le risposte di un sottoagente scritte lì (isSidechain, formato vecchio) non sono
//     chiamate del capo; nel transcript del sottoagente invece contano;
//   - nella demo il capo della sessione con i sottoagenti riprende dopo che hanno finito (orari in ordine).
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = p => require(path.join(ROOT, 'src', 'core', 'parcel', p));
const { Synth, fake } = P('synth');
const { Parcels } = P('index');
const { buildDemo } = P('demo');

const write = (f, lines) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); };
const lastCallTime = lines => { const a = lines.filter(l => l.type === 'assistant'); return Date.parse(a[a.length - 1].timestamp); };

function run(ok) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-parcel-times-'));
  try {
    // ---- l'ultima pagina
    {
      const s = new Synth({ t0: Date.parse('2026-12-01T08:00:00Z'), sid: 'times-page' });
      s.prompt('Run the checks again and again.');
      for (let i = 0; i < 2500; i++) { const ids = s.call([{ tool: 'Bash', input: { command: 'npm test' } }]); s.results([{ id: ids[0], text: 'ok ' + i }]); }
      const f = path.join(tmp, 'page', 'times-page.jsonl');
      write(f, s.lines);
      const svc = new Parcels();
      svc.register('times-page', { main: f, cwd: '' });
      // come la chiede la vista (worldmap.js): limit=2000, senza from; il server passa null (q.get('from'))
      const d = svc.summary('times-page', 'main', { from: null, limit: '2000' });
      const last = d && d.calls[d.calls.length - 1];
      ok(d && d.page.total === 2500 && d.page.from === 500 && d.page.count === 2000, 'orari: senza from, la pagina è l\'ultima (chiamate 501–2500 di 2500)');
      ok(last && last.n === 2500 && last.t === lastCallTime(s.lines), 'orari: l\'ultima barra è l\'ultima chiamata del transcript, con il suo orario');
      const d0 = svc.summary('times-page', 'main');
      ok(d0 && d0.calls.length === 400 && d0.calls[0].n === 2101 && d0.calls[399].n === 2500, 'orari: senza nulla, le ultime 400 chiamate');
      const de = svc.summary('times-page', 'main', { from: '', limit: 2000 });
      ok(de && de.page.from === 500, 'orari: from vuoto vale come assente');
      const d1 = svc.summary('times-page', 'main', { from: '0', limit: '2000' });
      ok(d1 && d1.page.from === 0 && d1.calls[0].n === 1 && d1.calls[1999].n === 2000, 'orari: con from=0 esplicito, la prima pagina (le più vecchie si possono ancora chiedere)');
      const d2 = svc.summary('times-page', 'main', { from: 2400, limit: 2000 });
      ok(d2 && d2.page.from === 2400 && d2.calls.length === 100, 'orari: un from qualsiasi resta com\'era');
      // K4: l'inizio dell'agente, uguale su ogni pagina (la prima chiamata di tutte, non della pagina)
      ok(d && d1 && d2 && d.start === d1.calls[0].t && d2.start === d.start && d.start < d.calls[0].t, 'orari: start è la prima chiamata dell\'agente, anche sull\'ultima pagina');
      // una sessione corta: una pagina sola, dalla prima chiamata
      const t = new Synth({ t0: Date.parse('2026-12-01T08:00:00Z'), sid: 'times-short' });
      t.prompt('Just one thing.');
      t.call([{ text: 'Done.' }]); t.prompt('And another.'); t.call([{ text: 'Done again.' }]);
      const g = path.join(tmp, 'page', 'times-short.jsonl');
      write(g, t.lines);
      svc.register('times-short', { main: g, cwd: '' });
      const ds = svc.summary('times-short', 'main', { limit: 2000 });
      ok(ds && ds.page.from === 0 && ds.calls.length === 2 && ds.calls[0].n === 1, 'orari: una sessione più corta della pagina parte dalla prima chiamata');
    }

    // ---- i più pesanti e la pagina: la chiamata da aprire è nella pagina mostrata, o non c'è
    {
      const s = new Synth({ t0: Date.parse('2026-12-01T08:00:00Z'), sid: 'times-heavy' });
      s.prompt('Read the lockfile, then keep testing.');
      let ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/package-lock.json' } }]);
      s.results([{ id: ids[0], text: fake('json', 60000) }]); // entra nella chiamata 2, esce alla compattazione
      for (let i = 0; i < 300; i++) { ids = s.call([{ tool: 'Bash', input: { command: 'npm test' } }]); s.results([{ id: ids[0], text: 'ok ' + i }]); }
      s.compact(fake('en', 3000));
      s.prompt('Go on.');
      ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/src/big.js' } }]);
      s.results([{ id: ids[0], text: fake('code', 30000) }]); // entra dopo la compattazione e viaggia fino alla fine
      for (let i = 0; i < 2200; i++) { ids = s.call([{ tool: 'Bash', input: { command: 'npm test' } }]); s.results([{ id: ids[0], text: 'ok ' + i }]); }
      const f = path.join(tmp, 'heavy', 'times-heavy.jsonl');
      write(f, s.lines);
      const svc = new Parcels();
      svc.register('times-heavy', { main: f, cwd: '' });
      const d = svc.summary('times-heavy', 'main', { from: null, limit: '2000' });
      const a = d && d.calls[0].n;
      const lock = d && d.heavy.find(x => x.label && x.label.includes('package-lock')), big = d && d.heavy.find(x => x.label && x.label.includes('big.js'));
      ok(lock && big && lock.n === 2 && lock.last < a && big.n < a && big.last === d.page.total, 'orari: i più pesanti dicono dove entrano e fin dove viaggiano (n, last)');
      ok(lock && lock.open === null, 'orari: un blocco che non viaggia nella pagina mostrata non apre niente (open null)');
      ok(big && big.open === a && d.calls.some(c => c.n === big.open), 'orari: un blocco entrato prima della pagina apre la prima chiamata della pagina in cui viaggia');
      const d1 = svc.summary('times-heavy', 'main', { from: 0, limit: 2000 });
      const lock1 = d1 && d1.heavy.find(x => x.label && x.label.includes('package-lock'));
      ok(lock1 && lock1.open === lock1.n, 'orari: nella pagina in cui entra, il blocco apre la sua chiamata');
    }

    // ---- le righe di un sottoagente nel transcript del capo (formato vecchio)
    {
      const build = withSide => {
        const s = new Synth({ t0: Date.parse('2026-12-01T10:00:00Z'), sid: 'times-side', fixed: 14000 });
        s.prompt('Look at the parser.');
        s.call([{ text: 'Reading it now.' }]);
        if (withSide) {
          const side = new Synth({ t0: s.t, sid: 'times-side', agentId: 'old1', fixed: 9000 });
          side.prompt('Find the empty-input bug.');
          side.call([{ text: 'Looking.' }]);
          side.call([{ text: 'Found it in parse().' }]);
          for (const l of side.lines) { delete l.agentId; s.lines.push(l); } // isSidechain: true, nello stesso file
          s.t = side.t;
        }
        s.prompt('Now fix it.');
        s.call([{ text: 'Fixed.' }]);
        return s.lines;
      };
      const fa = path.join(tmp, 'side', 'with.jsonl'), fb = path.join(tmp, 'side', 'without.jsonl');
      write(fa, build(true)); write(fb, build(false));
      const svc = new Parcels();
      svc.register('times-side', { main: fa, cwd: '' });
      svc.register('times-plain', { main: fb, cwd: '' });
      const a = svc.summary('times-side', 'main'), b = svc.summary('times-plain', 'main');
      ok(a && a.calls.length === 2, 'orari: le risposte di un sottoagente nel file del capo non sono chiamate del capo (2, non 4)');
      ok(a && b && a.calls.map(c => c.total).join() === b.calls.map(c => c.total).join(), 'orari: le chiamate del capo pesano come senza le righe del sottoagente');

      // il transcript di un sottoagente (tutte righe isSidechain) conta le sue chiamate
      const lead = new Synth({ t0: Date.parse('2026-12-01T11:00:00Z'), sid: 'times-team' });
      lead.prompt('Split the work.');
      const ids = lead.call([{ tool: 'Agent', input: { description: 'check', prompt: 'Check the parser.', subagent_type: 'general-purpose' } }]);
      const sub = lead.spawn(ids[0], { agentId: 'sub1', description: 'check', prompt: 'Check the parser.' });
      sub.call([{ text: 'Checking.' }]); sub.call([{ text: 'All good.' }]);
      lead.t = sub.t;
      lead.results([{ id: ids[0], text: 'All good.', toolUseResult: { status: 'completed', agentId: 'sub1' } }]);
      lead.call([{ text: 'Done.' }]);
      const fm = path.join(tmp, 'team', 'times-team.jsonl');
      write(fm, lead.lines);
      const fs1 = path.join(tmp, 'team', 'times-team', 'subagents', 'agent-sub1.jsonl');
      write(fs1, sub.lines);
      fs.writeFileSync(fs1.slice(0, -6) + '.meta.json', JSON.stringify(sub.meta));
      svc.register('times-team', { main: fm, cwd: '' });
      const sm = svc.summary('times-team', 'main'), ss = svc.summary('times-team', 'sub1');
      ok(sm && sm.calls.length === 2 && ss && ss.calls.length === 2, 'orari: il capo ha le sue 2 chiamate, il sottoagente le sue 2');
    }

    // ---- la demo: il capo riprende dopo i sottoagenti
    {
      const subs = [{ id: 'dsub1', type: 'general-purpose', desc: 'vendite' }, { id: 'dsub2', type: 'general-purpose', desc: 'benchmark' }, { id: 'dsub3', type: 'general-purpose', desc: 'grafici' }];
      const out = buildDemo(path.join(tmp, 'demo'), { a: { sid: 'demo-times-a', cwd: '/work/demo' }, d: { sid: 'demo-times-d', cwd: '/work/demo', subs } });
      const svc = new Parcels();
      for (const [k, v] of Object.entries(out)) svc.register(k, v);
      const lead = svc.summary('demo-times-d', 'main', { limit: 2000 });
      const ends = subs.map(x => { const d = svc.summary('demo-times-d', x.id, { limit: 2000 }); return d && d.calls.length ? d.calls[d.calls.length - 1].t : Infinity; });
      const after = lead && lead.calls[lead.calls.length - 1];
      ok(after && ends.every(t => Number.isFinite(t) && after.t > t), 'orari: nella demo il capo riprende dopo che i sottoagenti hanno finito');
      const inOrder = d => d && d.calls.every((c, i) => i === 0 || c.t >= d.calls[i - 1].t);
      ok(inOrder(lead) && inOrder(svc.summary('demo-times-a', 'main', { limit: 2000 })), 'orari: nella demo le chiamate di ogni agente sono in ordine di tempo');
      const mail = svc.mail('demo-times-d');
      ok(mail && mail.letters.length === 3 && mail.letters.every((l, i) => l.t1 && l.t1 >= ends[subs.findIndex(x => x.id === l.to)] && l.t1 > l.t0), 'orari: nella demo ogni lettera torna dopo l\'ultima chiamata del suo sottoagente');
    }

    // ---- la demo: i sottoagenti che i transcript finti ricevono sono tutti quelli dell'ufficio partiti con Agent (orari)
    {
      const { OfficeState } = require(path.join(ROOT, 'src', 'core', 'state'));
      const { Demo } = require(path.join(ROOT, 'src', 'core', 'demo'));
      const { demoParcelSubs } = require(path.join(ROOT, 'src', 'core', 'index'));
      const st = new OfficeState({});
      const demo = new Demo(st, {});
      try {
        demo.start({ scale: 1 });
        const sa = st.sessions.get(demo.ids.a), sd = st.sessions.get(demo.ids.d);
        const ds = demoParcelSubs(sd), as = demoParcelSubs(sa);
        const officeD = [...sd.subs.values()].filter(x => !x.workflow);
        ok(ds.length === officeD.length && ds.some(x => x.type === 'Explore') && ds.filter(x => x.type === 'general-purpose').length === 3, 'orari: la demo passa ai transcript finti tutti i sottoagenti della sessione D, anche l\'Explore');
        ok(ds.every(x => x.id && x.parent === 'main' && x.desc), 'orari: ogni sottoagente della D ha id, descrizione e chi l\'ha mandato (il capo)');
        const arch = as.find(x => x.type === 'architect');
        ok(arch && arch.parent === 'main' && as.some(x => x.type === 'Explore' && x.parent === arch.id), 'orari: nella sessione A i sottoagenti mandati dall\'architetto dicono chi li ha mandati');
        ok(demoParcelSubs({ subs: new Map([['w1', { id: 'w1', type: 'general-purpose', workflow: 'run1' }], ['g1', { id: 'g1', type: 'Explore' }]]) }).map(x => x.id).join() === 'g1', 'orari: gli agenti di un Workflow non sono lettere (nessuna chiamata Agent li fa partire)');

        // i transcript finti con quei sottoagenti: la posta del motore conta le stesse lettere dell'ufficio
        const now = Date.now();
        const out = buildDemo(path.join(tmp, 'demo-office'), { a: { sid: sa.id, cwd: sa.cwd, subs: as }, d: { sid: sd.id, cwd: sd.cwd, subs: ds } });
        const svc = new Parcels();
        for (const [k, v] of Object.entries(out)) svc.register(k, v);
        const sent = x => (x.parent === 'main' ? 'main' : x.parent);
        for (const [name, s, subs] of [['A', sa, as], ['D', sd, ds]]) {
          const m = svc.mail(s.id);
          const pairs = l => l.from + '>' + l.to;
          const want = subs.map(x => sent(x) + '>' + x.id).sort().join();
          ok(m && m.letters.length === subs.length && m.letters.map(pairs).sort().join() === want, `orari: nella demo la sessione ${name} ha una lettera per ogni sottoagente dell'ufficio, da chi l'ha mandato (${m ? m.letters.length : 0}/${subs.length})`);
          const ends = new Map(subs.map(x => { const d = svc.summary(s.id, x.id, { limit: 2000 }); return [x.id, d && d.calls.length ? d.calls[d.calls.length - 1].t : NaN]; }));
          ok(subs.every(x => Number.isFinite(ends.get(x.id))), `orari: nella demo ogni sottoagente della ${name} ha il suo pacco (nessuno «non disponibile»)`);
          ok(m && m.letters.every(l => l.t1 > l.t0 && l.t1 >= ends.get(l.to)), `orari: nella demo ${name} ogni lettera torna dopo l'ultima chiamata del suo sottoagente`);
        }
        const la = svc.summary(sa.id, 'main', { limit: 2000 });
        const lastA = la && la.calls[la.calls.length - 1].t;
        ok(la && la.calls.every((c, i) => i === 0 || c.t >= la.calls[i - 1].t) && lastA <= now - 60000 && lastA >= now - 5 * 60000, 'orari: nella demo la sessione A con la squadra resta in ordine e finisce da poco');
        // la squadra entra dopo la compattazione: le chiamate non esatte del filo restano quelle (lettore-esatto, K5)
        const { DEMO_LOST } = P('demo');
        const notReady = la ? la.calls.filter(c => !c.exactReady).map(c => c.n) : [];
        const firstComp = la ? (la.calls.find(c => c.compact) || {}).n : 0;
        ok(notReady.length >= 2 && notReady[0] === DEMO_LOST + 1 && notReady.every(n => n < firstComp), `orari: con la squadra le chiamate non esatte della demo restano prima della compattazione (${notReady.join(', ')})`);
      } finally { try { demo.stop(); } catch {} }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
module.exports = { run };

if (require.main === module) {
  require('./test-guard').requireTempDataDir('unit-parcel-times');
  let failed = 0;
  run((cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failed++; });
  console.log(failed ? `\n${failed} controlli falliti` : '\nTutto a posto.');
  process.exit(failed ? 1 : 0);
}
