#!/usr/bin/env node
'use strict';
// Prove delle impronte nello storico (2.21, K2 di docs/plans/2.21-session-comparison.md):
//   - lo schema della collezione `fingerprints`: solo tipi stretti, gli elenchi chiusi uguali a quelli degli estrattori;
//   - il codec (compare/store.js): su ogni transcript di prova fromDoc(toDoc(fp)) è l'impronta senza marcatore, e la
//     guardia in modo 'reject' non trova niente da ridire (memory e sqlite); le chiavi con un punto passano come coppie;
//   - quando si calcola (compare/history.js): a fine sessione una volta, il passato a lotti con il suo segno, il worker
//     per le sessioni grandi (con tempo massimo, errore, troppo grande), la versione cambiata, a richiesta;
//   - "Dimentica" toglie le impronte; la chiave degli hash (compare-key) si crea una volta e si riusa.
// Si possono lanciare anche da sole. Scrivono solo in cartelle temporanee loro.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const F = req('compare/fingerprint');
const S = req('compare/session');
const CS = req('compare/store');
const FH = req('compare/history');
const { openStore } = req('store');
const { declareCollections, COLLECTIONS } = req('store/collections');
const { History } = req('history');
const { retentionFromSettings } = req('retention');
const secret = req('secret');
const make = require('./fixtures/compare/harness/make');

const SECRET = 'prova-segreto-impronte-k2';
const FX = path.join(ROOT, 'scripts', 'fixtures', 'compare');
const P = '0123456789abcdef', P2 = 'fedcba9876543210';
const T0 = Date.parse('2026-12-10T10:00:00Z');
const MIN = 60000;
const j = v => JSON.stringify(v);
const same = (a, b) => F.canonical(a) === F.canonical(b);
const noMarker = fp => { const { marker, ...rest } = fp; return rest; };

// tutti i transcript principali delle fixture, con la cartella e la home che vogliono (come le prove di K1)
function mains(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'subagents' && e.name !== 'generated') mains(p, out); }
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}
function ctxFor(f) {
  const n = path.basename(f, '.jsonl');
  if (f.includes(path.join('compare', 'context'))) {
    if (n === 'memory-posix') return { cwd: '/work/demo', home: '/home/u/.claude' };
    if (n === 'memory-win') return { cwd: 'C:\\work\\demo', home: 'C:\\Users\\u\\.claude' };
    if (n === 'cowork-217') return { cwd: '/sessions/calm-test-curie', source: 'cowork' };
  }
  if (/cowork/.test(f)) return { source: 'cowork' };
  return { cwd: '', home: null };
}
function allJobs(tmp) {
  const jobs = mains(FX).map(f => ({ f, o: ctxFor(f) }));
  const B = make.build(path.join(tmp, 'h'));
  for (const f of mains(B.root)) if (!/[\\/]generated[\\/]/.test(f)) jobs.push({ f, o: { cwd: B.proj, home: B.home } });
  for (const f of mains(path.join(FX, 'outcomes'))) jobs.push({ f, o: { cwd: path.join(FX, 'outcomes', 'proj-tests'), home: null } });
  return jobs;
}
// ogni tipo usato in una dichiarazione
function typesOf(spec, out = new Set()) {
  if (typeof spec === 'string') out.add(spec.startsWith('enum:') ? 'enum' : spec);
  else if (Array.isArray(spec)) typesOf(spec[0], out);
  else for (const v of Object.values(spec)) typesOf(v, out);
  return out;
}
// ogni stringa di un valore (anche le chiavi)
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
}

// uno storico finto attorno a uno store vero in memoria, con la guardia in modo 'reject': ogni campo non dichiarato o
// di un tipo sbagliato fa fallire la scrittura, e la prova lo vede in errors
function fakeHistory(store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }))) {
  const h = {
    store, keys: { keyNow: () => P }, writes: 0, errors: [],
    queue(coll, doc, { merge = false } = {}) {
      const c = store.collection(coll), old = merge ? c.get(doc._id) : null;
      try { c.put(old ? { ...old, ...doc } : doc); h.writes++; } catch (e) { h.errors.push(e.message); }
    },
    flush() {},
  };
  return h;
}
// il servizio del pacco finto: sid → il transcript principale (sottoagenti dalla cartella accanto)
function fakeParcels(map) {
  return { files: sid => { const x = map.get(sid); return x ? S.filesOf(x.main, { cwd: x.cwd || '', home: x.home || null }) : null; } };
}
// una sessione dell'ufficio, come la vede state.js quel tanto che serve
const live = (id, extra = {}) => ({ id, cwd: '/work/demo', demo: false, ended: true, createdAt: T0, endedAt: T0 + 10 * MIN, lastActivity: T0 + 10 * MIN, ...extra });
const stateOf = list => ({ sessions: new Map(list.map(s => [s.id, s])) });

async function run(ok) {
  console.log('impronte nello storico: lo schema');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-k2-'));
  try {
    // ------------------------------------------------------------ lo schema
    const fields = COLLECTIONS.fingerprints.fields;
    const types = typesOf(fields);
    ok([...types].sort().join() === 'boolean,enum,hash,name,number,relpath', `schema: solo numeri, flag, nomi, hash, percorsi relativi corti ed elenchi chiusi (${[...types].sort().join()})`);
    ok(COLLECTIONS.fingerprints.retention.days === 365 && j(COLLECTIONS.fingerprints.indexes) === '[["project","t"],"mk","t"]' && fields.mk === 'hash' && !('marker' in fields) && fields.v === 'number' && fields.source === 'enum:code|cowork' && fields.skipped === 'enum:too-big|error|timeout',
      'schema: 365 giorni, indice progetto e tempo e quello dell\'HMAC del marcatore (mk, K6); versione, fonte, skipped; il marcatore non c\'è (CMP-PRIV-13)');
    ok(Object.entries(F.IDS).every(([l, ids]) => j(Object.keys(fields[l]).sort()) === j(ids.slice().sort())), 'schema: ogni caratteristica del catalogo ha il suo campo, nessuna in più');
    // gli elenchi chiusi copiati in store.js sono quelli degli estrattori
    const H = req('compare/harness'), L = req('compare/loop'), PR = req('compare/prompt');
    const fb = req('feedback'), gd = req('guard'), CM = req('compare/common');
    const Lx = CS.LISTS, plus = a => [...a, 'other'];
    const lists = [
      ['EFFORTS', Lx.EFFORTS, H.EFFORTS], ['PERM_MODES', Lx.PERM_MODES, plus(H.PERM_MODES)], ['HOOK_EVENTS', Lx.HOOK_EVENTS, plus(H.HOOK_EVENTS)], ['CLASSES', Lx.CLASSES, H.CLASSES],
      ['ENTRYPOINTS', Lx.ENTRYPOINTS, plus(H.ENTRYPOINTS)], ['DECISION_SOURCES', Lx.DECISION_SOURCES, plus(H.SOURCES)], ['DECISION_REASONS', Lx.DECISION_REASONS, plus(H.REASONS)],
      ['ROLES', Lx.ROLES, L.ROLES], ['ORIGINS', Lx.ORIGINS, plus(PR.ORIGINS)], ['GUARD_MODES', Lx.GUARD_MODES, plus(gd.MODES)], ['LAYERS', Lx.LAYERS, Object.keys(F.IDS)],
    ];
    const differ = lists.filter(([, a, b]) => j(a) !== j(b)).map(([n]) => n);
    ok(!differ.length && fields.harness.H7.value.feedback['*key'] === 'enum:' + Object.keys(fb.FEATURES).join('|') && fields.prompt.P1.label === 'enum:' + CM.LABELS.join('|') && fields.prompt.P1.reason === 'enum:' + CM.REASONS.join('|'),
      'schema: gli elenchi chiusi sono quelli degli estrattori, del feedback e della guardia' + (differ.length ? ' — diversi: ' + differ.join(', ') : ''));
    ok(PR.language('x'.repeat(10)) === 'unknown' && Lx.LANGS.includes(PR.language('x'.repeat(10))), 'schema: la lingua di P5 è un valore dell\'elenco');

    // ------------------------------------------------------------ il codec, su ogni transcript di prova
    console.log('impronte nello storico: il codec');
    const jobs = allJobs(tmp);
    const plat = { session: { loops: 1, stuck: 2, flaky: 0, surprises: 3, missed_fears: 1 }, feedback: { loop: 'on', fbFear: 'shadow' }, guard: 'auto', risks: [{ missed: true }], subscription: true };
    for (const backend of ['memory', 'sqlite']) {
      const store = declareCollections(openStore({ backend, dir: path.join(tmp, 'db-' + backend), guard: 'reject', requireFields: true }));
      const coll = store.collection('fingerprints');
      let n = 0;
      const bad = [], loose = [];
      for (const platypus of [null, plat]) for (const x of jobs) {
        const fp = F.fingerprint(S.filesOf(x.f, { cwd: x.o.cwd || '', home: x.o.home || null, source: x.o.source || 'code' }), { secret: SECRET, platypus, now: () => T0 });
        const id = 's' + (++n);
        const name = path.relative(FX, x.f) + (platypus ? ' +platypus' : '');
        try {
          const doc = { _id: id, project: P, t: T0, ...CS.toDoc(fp, { at: T0 }) };
          coll.put(doc);
          const back = CS.fromDoc(coll.get(id));
          if (!same(back, noMarker(fp))) bad.push(name);
          for (const s of strings(coll.get(id))) if (/[\s@]/.test(s)) loose.push(name + ': ' + s.slice(0, 20));
        } catch (e) { bad.push(name + ': ' + e.message.slice(0, 160)); }
      }
      ok(n >= 130 && !bad.length, `codec, ${backend}: su ${n} impronte (${jobs.length} transcript, con e senza quello che sa Platypus) fromDoc(toDoc(fp)) è l'impronta senza marcatore, e la guardia 'reject' non rifiuta niente${bad.length ? ' — ' + bad.slice(0, 3).join(' | ') : ''}`);
      ok(!loose.length, `codec, ${backend}: nessuna stringa con spazi o @ nei documenti salvati${loose.length ? ' — ' + loose.slice(0, 3).join(' | ') : ''}`);
      store.close();
    }
    // le chiavi con un punto (un vecchio id di modello) passano come coppie; la guardia ferma una chiave che non è un nome
    {
      const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
      const fp = F.fingerprint(S.filesOf(jobs[0].f, { cwd: '' }), { secret: SECRET, now: () => T0 });
      fp.harness.H1 = { value: { models: { 'lead:claude-3.5-sonnet': 4, 'verifier:claude-haiku-4-5': 1 }, effort: { lead: 'high' } }, label: 'measured' };
      fp.marker = { experiment: 'e1', variant: 'v1' };
      const doc = CS.toDoc(fp, { at: T0 });
      store.collection('fingerprints').put({ _id: 'dot', project: P, t: T0, ...doc });
      const back = CS.fromDoc(store.collection('fingerprints').get('dot'));
      ok(j(doc.harness.H1.value.models) === j([{ k: 'lead:claude-3.5-sonnet', v: 4 }, { k: 'verifier:claude-haiku-4-5', v: 1 }]) && same(back, noMarker(fp)) && !('marker' in doc) && !('marker' in back),
        'codec: una mappa con chiavi libere diventa un elenco di coppie ordinate (anche con un punto nella chiave) e torna uguale; il marcatore non si salva');
      const evil = CS.toDoc({ ...fp, harness: { ...fp.harness, H1: { value: { models: { 'lead:mario rossi@acme': 1 } }, label: 'measured' } } });
      let code = null;
      try { store.collection('fingerprints').put({ _id: 'evil', project: P, t: T0, ...evil }); } catch (e) { code = e.code; }
      const seen = [];
      const drop = declareCollections(openStore({ backend: 'memory', guard: 'drop', requireFields: true, onGuard: m => seen.push(m) }));
      const kept = drop.collection('fingerprints').put({ _id: 'evil', project: P, t: T0, ...evil, prompt: { ...evil.prompt, P1: { value: { typed: 1, text: 'segreto' }, label: 'measured' } }, testo: 'segreto' });
      // in 'drop' di una coppia con la chiave sbagliata resta solo il numero, e fromDoc la salta
      ok(code === 'undeclared-field' && j(CS.fromDoc(kept).harness.H1.value.models) === '{}' && kept.prompt.P1.value.typed === 1 && !('text' in kept.prompt.P1.value) && !('testo' in kept) && !seen.join(' ').includes('rossi') && !seen.join(' ').includes('segreto'),
        'codec: un nome con spazi o @ è un errore in \'reject\'; in \'drop\' se ne va solo lui (e un campo non dichiarato), senza finire nel registro');
    {
      // CMP-PRIV-15: il nome di un campo non dichiarato va nel problema solo se ha la forma di un nome di campo
      const privacy = req('store/privacy');
      const probs = [];
      privacy.guardDoc({ _id: 'x', a: { 'Bob Smith prompt': 1, altro: 2 }, 'Mario Rossi': 3 }, privacy.parseFields('t', { a: { b: 'number' } }), probs);
      const fields = probs.map(x => x.field);
      ok(fields.includes('a.?') && fields.includes('a.altro') && fields.includes('?') && !fields.join(' ').includes('Bob') && !fields.join(' ').includes('Mario'), `guardia: una chiave che non sembra un nome di campo non si ripete (CMP-PRIV-15, ${fields.join(', ')})`);
    }
      store.close(); drop.close();
    }

    // ------------------------------------------------------------ quando si calcola
    console.log('impronte nello storico: quando si calcola');
    // le sessioni: copie di transcript di prova con un id loro
    const pick = ['loop/interactive.jsonl', 'loop/plan.jsonl', 'loop/fixcycle.jsonl', 'loop/end-finished.jsonl', 'loop/end-hook.jsonl', 'loop/scripted.jsonl', 'loop/old.jsonl', 'loop/end-api-error.jsonl', 'outcomes/green.jsonl', 'outcomes/red.jsonl'];
    const dir = path.join(tmp, 'projects', 'p');
    fs.mkdirSync(dir, { recursive: true });
    const sid = i => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const map = new Map();
    pick.forEach((rel, i) => { const f = path.join(dir, sid(i) + '.jsonl'); fs.copyFileSync(path.join(FX, ...rel.split('/')), f); map.set(sid(i), { main: f, cwd: '' }); });
    const clock = { now: T0 + 30 * MIN };
    const mk = (h, extra = {}) => new FH.FingerprintHistory({ history: h, parcels: fakeParcels(map), secret: SECRET, clock: () => clock.now, settings: () => ({ fbLoop: 'on', parcelBilling: 'api' }), log: () => {}, ...extra });

    // 1. fine sessione: dopo la quiete, una volta
    {
      const h = fakeHistory();
      h.store.collection('sessions').put({ _id: sid(0), project: P, t: T0, end: T0 + 10 * MIN, loops: 2, stuck: 0, flaky: 1, surprises: 4, missed_fears: 0 });
      h.store.collection('risks').put({ _id: sid(0) + ':r1', project: P, t: T0, session: sid(0), missed: true });
      h.store.collection('projects').put({ _id: P, guard: 'on' });
      const fh = mk(h);
      const st = stateOf([live(sid(0), { endedAt: clock.now - 30000, lastActivity: clock.now - 30000 }), live(sid(1), { ended: false }), live(sid(2), { demo: true }), live(sid(3), { cwd: '' })]);
      const r0 = fh.sweep(st);
      const quiet = h.store.collection('fingerprints').count({});
      clock.now += 3 * MIN;
      const r1 = fh.sweep(st);
      const doc = h.store.collection('fingerprints').get(sid(0));
      const writes = h.writes;
      clock.now += 3 * MIN;
      fh.sweep(st);
      const again = mk(h).sweep(st); // dopo un riavvio: il documento c'è già
      ok(quiet === 0 && r0.ended === 0 && r1.ended === 1 && doc && doc.v === F.VERSION && doc.project === P && doc.t === T0 && doc.at === T0 + 33 * MIN && h.writes === writes && again.ended === 0 && h.store.collection('fingerprints').count({}) === 1 && !h.errors.length,
        `fine sessione: dopo ${FH.QUIET_MS / MIN} minuti di quiete, una volta sola (anche dopo un riavvio); non le sessioni aperte, della demo o senza cartella${h.errors.length ? ' — ' + h.errors[0] : ''}`);
      const fp = CS.fromDoc(doc);
      ok(j(fp.harness.H7.value) === j({ feedback: { loop: 'on' }, guard: 'on' }) && fp.outcomes.O3.value.subscription === false && fp.outcomes.O10.value === 1 && j(fp.outcomes.O6.value) === j({ loops: 2, stuck: 0, flaky: 1 }),
        `fine sessione: quello che Platypus sa (modi del feedback dalle opzioni, guardia del progetto, azioni rischiose, abbonamento, riassunto) entra nell'impronta (${j(fp.harness.H7.value)})`);
      // la sessione riprende e finisce di nuovo: si rifà
      st.sessions.get(sid(0)).endedAt = clock.now; st.sessions.get(sid(0)).lastActivity = clock.now;
      clock.now += 3 * MIN;
      const r2 = fh.sweep(st);
      ok(r2.ended === 1 && h.store.collection('fingerprints').get(sid(0)).at === clock.now, 'fine sessione: una sessione ripresa e finita di nuovo si rifà');
      // una sessione che Platypus non ha mai visto: niente riassunto, H7 not-watched
      const r3 = mk(h).sweep(stateOf([live(sid(4), { endedAt: T0, lastActivity: T0 })]));
      const f4 = CS.fromDoc(h.store.collection('fingerprints').get(sid(4)));
      ok(r3.ended >= 1 && f4.harness.H7.reason === 'not-watched' && f4.outcomes.O10.reason === 'not-watched', 'fine sessione: senza riassunto nello storico ctx.platypus è null (not-watched)');
      // CMP-STORE-4: l'ufficio toglie una sessione finita dopo pochi secondi, quindi un giro può non vederla mai finita:
      // basta che non ci sia più. E una sessione in ufficio quando Platypus si ferma, che al riavvio non c'è, è finita
      {
        const hs = fakeHistory();
        const a1 = mk(hs);
        const open = () => stateOf([live(sid(1), { ended: false, endedAt: 0, lastActivity: clock.now })]);
        const seen = a1.sweep(open());
        const gone = a1.sweep(stateOf([]));
        clock.now += FH.QUIET_MS + MIN;
        const after = a1.sweep(stateOf([]));
        const d1 = hs.store.collection('fingerprints').get(sid(1));
        const a2 = mk(hs);
        a2.sweep(stateOf([live(sid(2), { ended: false, endedAt: 0, lastActivity: clock.now })]));
        const pending = JSON.parse(hs.store.getMeta(FH.META_PENDING));
        clock.now += FH.QUIET_MS + MIN;
        const rb = mk(hs).sweep(stateOf([])); // riavvio: la sessione 2 non c'è più
        ok(seen.ended === 0 && gone.ended === 0 && after.ended === 1 && d1 && d1.v === F.VERSION && sid(2) in pending && rb.ended === 1 && hs.store.collection('fingerprints').get(sid(2)),
          'fine sessione: una sessione uscita dall\'ufficio senza essere vista finita ha la sua impronta, anche dopo un riavvio (CMP-STORE-4)');
        // ripresa: torna in ufficio, non è più in attesa
        const a3 = mk(hs);
        a3.sweep(stateOf([live(sid(3), { ended: false, endedAt: 0, lastActivity: clock.now })]));
        a3.sweep(stateOf([]));
        a3.sweep(stateOf([live(sid(3), { ended: false, endedAt: 0, lastActivity: clock.now })]));
        clock.now += FH.QUIET_MS + MIN;
        const r3b = a3.sweep(stateOf([live(sid(3), { ended: false, endedAt: 0, lastActivity: clock.now - FH.QUIET_MS - MIN })]));
        ok(r3b.ended === 0 && !hs.store.collection('fingerprints').get(sid(3)), 'fine sessione: una sessione che torna in ufficio non è più in attesa');
      }
    }

    // 2. il passato a lotti, con il segno
    {
      const h = fakeHistory();
      for (let i = 0; i < 9; i++) h.store.collection('sessions').put({ _id: sid(i), project: P, t: T0 + i * MIN, end: T0 + i * MIN + 1000 });
      h.store.collection('sessions').put({ _id: 'bbbbbbbb-0000-4000-8000-000000000099', project: P, t: T0 + 4 * MIN + 500 }); // senza transcript
      h.store.collection('fingerprints').put({ _id: sid(8), project: P, t: T0 + 8 * MIN, v: F.VERSION, at: T0 }); // già fatta
      const fh = mk(h, { backfillSessions: 3 });
      const order = [];
      const orig = fh.compute.bind(fh);
      fh.compute = (p, now, o) => { order.push(p.sid); return orig(p, now, o); };
      const b1 = fh.sweep(stateOf([live(sid(7), { ended: false })]));
      const m1 = JSON.parse(h.store.getMeta(FH.META_BACKFILL));
      const restarted = mk(h, { backfillSessions: 3 });
      restarted.compute = fh.compute;
      // la sessione 7 è ancora in ufficio dopo il riavvio (se non ci fosse più, sarebbe finita: strada 1)
      const still = () => stateOf([live(sid(7), { ended: false })]);
      const b2 = restarted.sweep(still());
      const b3 = restarted.sweep(still());
      const m3 = JSON.parse(h.store.getMeta(FH.META_BACKFILL));
      const b4 = restarted.sweep(still());
      const ids = order.map(s => Number(s.slice(-2)));
      ok(b1.backfill === 3 && j(ids.slice(0, 3)) === '[6,5,4]' && m1.v === F.VERSION && m1.id === sid(4) && b2.backfill === 3 && j(ids.slice(3, 6)) === '[3,2,1]' && b3.backfill === 1 && ids[6] === 0 && m3.done === true && b4.backfill === 0 && order.length === 7 && !h.errors.length,
        `passato: dalla più recente, 3 per giro, con il segno nello storico che sopravvive a un riavvio; salta quelle già fatte, quelle in ufficio e quelle senza transcript (${j(ids)})`);
      ok(h.store.collection('fingerprints').count({}) === 8 && !h.store.collection('fingerprints').get(sid(7)) && !h.store.collection('fingerprints').get('bbbbbbbb-0000-4000-8000-000000000099'), 'passato: tutte quelle con il transcript hanno la loro impronta, tranne quella in ufficio (è della fine sessione)');
      // una sessione nuova dopo la fine: si riparte solo per lei
      h.store.collection('sessions').put({ _id: sid(9), project: P, t: T0 + 20 * MIN });
      order.length = 0;
      const b5 = restarted.sweep(still());
      ok(b5.backfill === 1 && j(order) === j([sid(9)]) && JSON.parse(h.store.getMeta(FH.META_BACKFILL)).done === true, 'passato: finito il giro, si riparte solo per le sessioni più nuove');
    }

    // CMP-STAT-30: la versione 2 non cambia la preparazione degli esperimenti. Le parti della v1 (senza C11, O11 un numero)
    // e della v2 dello stesso transcript danno gli stessi quattro HMAC
    {
      const XP = req('compare/experiments');
      let n = 0, bad = [];
      for (const name of ['shapes', 'memory-posix', 'compactions']) {
        const o = name === 'memory-posix' ? { cwd: '/work/demo', home: '/home/u/.claude' } : {};
        const v2 = F.fingerprint(S.filesOf(path.join(FX, 'context', name + '.jsonl'), o), { secret: SECRET, now: () => T0 });
        const v1 = JSON.parse(j(v2));
        v1.version = 1; delete v1.context.C11;
        if (v1.outcomes.O11 && v1.outcomes.O11.value) { v1.outcomes.O11.value = v1.outcomes.O11.value.per100; delete v1.outcomes.O11.labels; }
        n++;
        if (j(XP.setupHashes(SECRET, v1)) !== j(XP.setupHashes(SECRET, v2))) bad.push(name);
        if (!v2.context.C11 || v2.context.C11.value === null) bad.push(name + ' senza C11');
      }
      ok(n === 3 && !bad.length, `CMP-STAT-30: v1 e v2 dello stesso transcript danno la stessa preparazione (${n} transcript${bad.length ? ' — diversi: ' + bad.join(', ') : ''})`);
    }

    // 3. la versione: vecchia con il transcript → si rifà; vecchia senza → old
    {
      const h = fakeHistory();
      h.store.collection('sessions').put({ _id: sid(1), project: P, t: T0 });
      h.store.collection('fingerprints').put({ _id: sid(1), project: P, t: T0, v: F.VERSION - 1, at: T0 });
      h.store.collection('fingerprints').put({ _id: 'gone-1', project: P, t: T0, v: F.VERSION - 1, at: T0 });
      const fh = mk(h);
      const r1 = await fh.fingerprintOf(sid(1));
      // CMP-STORE-6: il segno old porta progetto e inizio, così se il documento sparisce prima della scrittura non resta un
      // pezzo senza progetto che né la pulizia né "dimentica" toglierebbero
      const queued = [];
      const q0 = h.queue;
      h.queue = (coll, doc, o) => { queued.push(doc); return q0(coll, doc, o); };
      const r2 = await fh.fingerprintOf('gone-1');
      h.queue = q0;
      ok(queued.length === 1 && queued[0].project === P && queued[0].t === T0 && queued[0].old === true, 'versione: il segno old porta il progetto e l\'inizio (CMP-STORE-6)');
      const r3 = await fh.fingerprintOf(sid(1));
      const r4 = await fh.fingerprintOf('nessuna', { compute: false });
      const r5 = await fh.fingerprintOf('con spazi');
      const r6 = await fh.fingerprintOf(sid(2), { compute: false });
      ok(r1.status === 'computed' && r1.fingerprint.version === F.VERSION && h.store.collection('fingerprints').get(sid(1)).v === F.VERSION && r3.status === 'stored' && same(r3.fingerprint, r1.fingerprint),
        'versione: un\'impronta vecchia con il transcript si rifà a richiesta, e poi si legge dallo storico');
      // K7: la versione 2 aggiunge C11 e porta O11 a { per100, errors, calls }; una v1 si rifà con le parti nuove (la 3, CMP-REAL-1, le tiene)
      const o11 = r1.fingerprint.outcomes.O11;
      ok(F.VERSION >= 2 && 'C11' in r1.fingerprint.context && (o11.value === null || (typeof o11.value === 'object' && 'calls' in o11.value)), 'versione 2 (K7): l\'impronta rifatta ha C11 e O11 con le chiamate');
      ok(r2.status === 'old' && r2.fingerprint.old === true && h.store.collection('fingerprints').get('gone-1').old === true && h.store.collection('fingerprints').get('gone-1').v === F.VERSION - 1,
        'versione: un\'impronta vecchia senza transcript resta com\'è, segnata old');
      ok(r4.status === 'missing' && r4.fingerprint === null && r5.status === 'invalid' && r6.status === 'missing' && !h.store.collection('fingerprints').get(sid(2)), 'a richiesta: compute false legge soltanto; un id non valido non si cerca');
      // anche il passato segna old le impronte vecchie senza transcript
      h.store.collection('sessions').put({ _id: 'gone-2', project: P, t: T0 + MIN });
      h.store.collection('fingerprints').put({ _id: 'gone-2', project: P, t: T0, v: F.VERSION - 1, at: T0 });
      fh.sweep(stateOf([]));
      ok(h.store.collection('fingerprints').get('gone-2').old === true, 'versione: il passato segna old anche le sue');
    }

    // 4. il worker: sopra la soglia il calcolo va in un thread a parte; tempo scaduto, errore, troppo grande
    {
      const h = fakeHistory();
      h.store.collection('sessions').put({ _id: sid(5), project: P, t: T0 });
      // sessioni che Platypus conosce (con il riassunto): a richiesta la loro impronta si salva (CMP-COMPARE-1). Il passato
      // segnato finito, così i giri qui sotto non le calcolano per conto loro
      for (const i of [2, 3, 4, 6, 7, 8, 9]) h.store.collection('sessions').put({ _id: sid(i), project: P, t: T0 });
      h.store.setMeta(FH.META_BACKFILL, JSON.stringify({ v: F.VERSION, hi: T0 + 60 * MIN, lo: null, t: null, id: null, done: true }));
      // lo stesso giro di fine sessione, senza worker: il risultato da ritrovare (a richiesta H7 sarebbe stimata)
      const here = mk(h);
      here.sweep(stateOf([live(sid(5), { endedAt: T0, lastActivity: T0 })]));
      await here.chain;
      const want = CS.fromDoc(h.store.collection('fingerprints').get(sid(5)));
      h.store.collection('fingerprints').delete(sid(5));
      const fw = mk(h, { workerBytes: 1 });
      const r = fw.sweep(stateOf([live(sid(5), { endedAt: T0, lastActivity: T0 })]));
      const busy = fw.busy();
      await fw.chain;
      const doc = h.store.collection('fingerprints').get(sid(5));
      ok(r.jobs === 1 && r.ended === 0 && busy && doc && !doc.skipped && same(CS.fromDoc(doc), want) && !fw.busy(), 'worker: una sessione sopra la soglia si calcola in un thread a parte, con lo stesso risultato');
      const ft = mk(h, { workerBytes: 1, timeoutMs: 1 });
      const t1 = await ft.fingerprintOf(sid(6));
      const bad = path.join(tmp, 'rotto.js');
      fs.writeFileSync(bad, 'throw new TypeError("rotto")\n');
      const fe = mk(h, { workerBytes: 1, workerModule: bad });
      const e1 = await fe.fingerprintOf(sid(7));
      const fb2 = mk(h, { maxBytes: 10 });
      const g1 = await fb2.fingerprintOf(sid(8));
      const big = h.store.collection('fingerprints').get(sid(8));
      ok(t1.status === 'skipped' && t1.fingerprint.skipped === 'timeout' && e1.fingerprint.skipped === 'error' && g1.fingerprint.skipped === 'too-big' && big.v === F.VERSION && !('prompt' in big) && !h.errors.length,
        `worker: tempo scaduto, errore e transcript oltre il tetto danno un documento senza livelli (skipped: ${[t1, e1, g1].map(x => x.fingerprint && x.fingerprint.skipped).join(', ')})`);
      const at = big.at;
      clock.now += 5 * MIN;
      const st = stateOf([live(sid(8), { endedAt: T0, lastActivity: T0 })]);
      fb2.sweep(st);
      const r2 = await fb2.fingerprintOf(sid(8));
      ok(h.store.collection('fingerprints').get(sid(8)).at === at && r2.status === 'skipped', 'worker: un documento skipped non si riprova a ogni giro (solo a versione nuova)');
      // un lavoro alla volta: due richieste grandi insieme vanno una dopo l'altra
      const fq = mk(h, { workerBytes: 1 });
      let max = 0;
      const orig = fq.workerJob.bind(fq);
      let running = 0;
      fq.workerJob = async (p, now) => { running++; max = Math.max(max, running); try { return await orig(p, now); } finally { running--; } };
      const [q1, q2] = await Promise.all([fq.fingerprintOf(sid(2)), fq.fingerprintOf(sid(3))]);
      ok(q1.status === 'computed' && q2.status === 'computed' && max === 1, 'worker: un lavoro alla volta');
      // CMP-PRIV-16: dal worker passano nel registro solo le righe fisse degli estrattori
      const chatty = path.join(tmp, 'chiacchierone.js');
      fs.writeFileSync(chatty, `const F = require(${JSON.stringify(path.join(ROOT, 'src', 'core', 'compare', 'fingerprint'))});
module.exports = { fingerprint: (f, o) => { o.log('Mario Rossi testo segreto'); o.log("impronta: l'estrattore loop non ha funzionato (TypeError)"); return F.fingerprint(f, o); } };\n`);
      const said = [];
      h.store.collection('fingerprints').delete(sid(4));
      const fc = mk(h, { workerBytes: 1, workerModule: chatty, log: m => said.push(String(m)) });
      const c1 = await fc.fingerprintOf(sid(4));
      ok(c1.status === 'computed' && said.length === 1 && /estrattore loop/.test(said[0]) && !said.join(' ').includes('Mario'), `worker: nel registro solo la riga fissa di un estrattore, mai altro testo (CMP-PRIV-16, ${said.length} righe)`);
      // CMP-PRIV-17: un lavoro che finisce dopo "dimentica" non salva niente
      h.store.collection('fingerprints').delete(sid(9));
      const ff = mk(h, { workerBytes: 1 });
      const pf = ff.fingerprintOf(sid(9));
      h.forgetGen = (h.forgetGen || 0) + 1;
      await pf;
      ok(!h.store.collection('fingerprints').get(sid(9)) && (await ff.fingerprintOf(sid(9))).status === 'computed', 'worker: dopo "dimentica" il risultato di un lavoro in coda o in corso non si salva, e si rifà al giro dopo (CMP-PRIV-17)');
    }

    // 5. "Dimentica questo progetto" toglie le impronte
    {
      const h = new History({ dir: path.join(tmp, 'forget'), backend: 'memory', log: () => {} });
      h.store.collection('sessions').put({ _id: 'f1', project: P, t: T0 });
      h.store.collection('fingerprints').put({ _id: 'f1', project: P, t: T0, v: F.VERSION });
      h.store.collection('fingerprints').put({ _id: 'f2', project: P, t: T0, v: F.VERSION });
      h.store.collection('steps').put({ _id: 'f3:a', project: P, t: T0, session: 'f3' });
      h.store.collection('fingerprints').put({ _id: 'f3', project: 'cartella-vecchia', t: T0, v: F.VERSION }); // scritta con la chiave della cartella
      h.store.collection('fingerprints').put({ _id: 'g1', project: P2, t: T0, v: F.VERSION });
      h.queue('fingerprints', { _id: 'f4', project: P, t: T0, v: F.VERSION });
      // in coda con la chiave della cartella, ma la sessione è del progetto: se ne va per id di sessione (CMP-STORE-7)
      h.store.collection('sessions').put({ _id: 'f5', project: P, t: T0 });
      h.queue('fingerprints', { _id: 'f5', project: 'cartella-vecchia', t: T0, v: F.VERSION });
      const removed = h.forgetProject(P);
      const left = h.store.collection('fingerprints').find({}).map(d => d._id).sort();
      ok(removed && j(left) === '["g1"]', `dimentica: le impronte del progetto se ne vanno (anche quelle in coda, per progetto e per sessione, e quelle scritte con la chiave della cartella), le altre restano (${j(left)})`);
      h.stop();
    }
    {
      // CMP-STORE-8 e 9: una sessione del progetto finita da poco, in attesa, non torna dopo "dimentica"; nei meta dello
      // store l'attesa tiene la chiave del progetto, mai la cartella
      const h = new History({ dir: path.join(tmp, 'forget2'), backend: 'memory', log: () => {} });
      h.keys.keyNow = () => P;
      const fh = mk(h);
      fh.sweep(stateOf([live(sid(1), { ended: false, endedAt: 0, lastActivity: clock.now, cwd: '/work/Mario Rossi/demo' }), live(sid(2), { ended: false, endedAt: 0, lastActivity: clock.now, cwd: '/work/Mario Rossi/demo' })]));
      fh.sweep(stateOf([live(sid(2), { ended: false, endedAt: 0, lastActivity: clock.now, cwd: '/work/Mario Rossi/demo' })])); // la 1 è uscita: in attesa
      const meta = h.store.getMeta(FH.META_PENDING);
      const saved = JSON.parse(meta);
      h.forgetProject(P, { fingerprints: fh });
      clock.now += FH.QUIET_MS + MIN;
      const r = fh.sweep(stateOf([]));
      const after = JSON.parse(h.store.getMeta(FH.META_PENDING) || '{}');
      ok(saved[sid(1)] && saved[sid(1)].project === P && !meta.includes('Mario') && !meta.includes('work'), `attesa: nei meta dello store la chiave del progetto, mai la cartella (CMP-STORE-9)`);
      ok(r.ended === 0 && !h.store.collection('fingerprints').get(sid(1)) && !h.store.collection('fingerprints').get(sid(2)) && !(sid(1) in after) && !(sid(2) in after),
        'dimentica: le sessioni del progetto in attesa o in ufficio escono dall\'attesa e la loro impronta non torna (CMP-STORE-8)');
      h.stop();
    }
    {
      // CMP-PRIV-19, -20, -22: "dimentica" prima del primo giro non perde l'attesa degli altri progetti; un'attesa senza
      // progetto se ne va; istanti non finiti o nel futuro lontano non entrano
      const h = new History({ dir: path.join(tmp, 'forget3'), backend: 'memory', log: () => {} });
      h.keys.keyNow = () => P;
      const far = clock.now + 400 * 24 * 3600000;
      h.store.setMeta(FH.META_PENDING, JSON.stringify({ [sid(1)]: { end: T0, project: P2, t: T0 }, [sid(2)]: { end: T0, project: null, t: T0 }, [sid(3)]: { end: far, project: P2, t: T0 }, [sid(4)]: { end: T0, project: P2, t: far } }));
      const fh = mk(h);
      h.forgetProject(P, { fingerprints: fh });
      const kept = JSON.parse(h.store.getMeta(FH.META_PENDING));
      ok(j(Object.keys(kept).sort()) === j([sid(1), sid(4)]) && kept[sid(4)].t === 0,
        `attesa: "dimentica" prima del primo giro tiene gli altri progetti, toglie le attese senza progetto, scarta gli istanti impossibili (CMP-PRIV-19, -20, -22: ${Object.keys(kept).map(x => x.slice(-1)).join(',')})`);
      h.stop();
    }
    {
      // CMP-STORE-5: un giro non va mai oltre il suo budget sul thread del motore (nemmeno con la prima sessione)
      const hb = fakeHistory();
      const size = fs.statSync(map.get(sid(1)).main).size;
      const tight = mk(hb, { syncBytes: size - 1 });
      const r1 = tight.sweep(stateOf([live(sid(1))]));
      const roomy = mk(hb, { syncBytes: size + 1 });
      const r2 = roomy.sweep(stateOf([live(sid(1))]));
      ok(r1.ended === 0 && r1.bytes === 0 && r2.ended === 1, `budget: una sessione più grande del budget aspetta (${size} byte; CMP-STORE-5)`);
      // CMP-STORE-7: un transcript principale sparito vale come nessun file
      const gone = path.join(tmp, 'sparito.jsonl');
      map.set(sid(20), { main: gone, cwd: '' });
      const r3 = await mk(hb).fingerprintOf(sid(20));
      map.delete(sid(20));
      ok(r3.status === 'missing' && !hb.store.collection('fingerprints').get(sid(20)), 'file: un transcript sparito non dà un\'impronta vuota (CMP-STORE-7)');
    }
    {
      // CMP-COMPARE-1: a richiesta si salva solo l'impronta di una sessione che Platypus conosce (riassunto o ufficio)
      const h = new History({ dir: path.join(tmp, 'ondemand'), backend: 'memory', log: () => {} });
      h.keys.keyNow = () => P;
      const fps = () => h.store.collection('fingerprints').find({}).map(d => d._id).sort();
      const fh = mk(h);
      const never = await fh.fingerprintOf(sid(1));
      const big = await mk(h, { maxBytes: 10 }).fingerprintOf(sid(2));
      const w = await mk(h, { workerBytes: 1 }).fingerprintOf(sid(3));
      h.flush();
      ok(never.status === 'computed' && never.stored === false && never.fingerprint && never.fingerprint.prompt && never.t > 0 && never.project === P &&
        big.status === 'skipped' && big.stored === false && big.fingerprint.skipped === 'too-big' && w.status === 'computed' && w.stored === false && j(fps()) === '[]',
        `a richiesta: una sessione archiviata mai vista si calcola in memoria e non si salva, anche troppo grande o nel worker (CMP-COMPARE-1, ${j(fps())})`);
      h.store.collection('sessions').put({ _id: sid(4), project: P, t: T0 });
      const known = await fh.fingerprintOf(sid(4));
      const office = await fh.fingerprintOf(sid(5), { state: stateOf([live(sid(5), { ended: false })]) });
      h.flush();
      ok(known.status === 'computed' && known.stored === true && office.status === 'computed' && office.stored === true && j(fps()) === j([sid(4), sid(5)]),
        `a richiesta: con il riassunto o in ufficio l'impronta si salva (${j(fps())})`);
      h.forgetProject(P, { fingerprints: fh });
      const again = await fh.fingerprintOf(sid(4));
      h.flush();
      ok(again.status === 'computed' && again.stored === false && j(fps()) === '[]' && !h.store.collection('sessions').get(sid(4)),
        `dimentica, poi un confronto: l'impronta si calcola in memoria e niente torna nello storico (CMP-COMPARE-1, ${j(fps())})`);
      h.stop();
    }

    // 6. la chiave degli hash: creata una volta, poi la stessa; un file rovinato si rifà
    {
      const d = path.join(tmp, 'dati');
      const k1 = secret.loadCompareKey(d), k2 = secret.loadCompareKey(d);
      const file = path.join(d, secret.COMPARE_KEY_FILE);
      const onDisk = fs.readFileSync(file, 'utf8').trim();
      const mode = process.platform === 'win32' ? 0o600 : fs.statSync(file).mode & 0o777;
      fs.writeFileSync(file, 'rovinato');
      const k3 = secret.loadCompareKey(d);
      ok(/^[0-9a-f]{64}$/.test(k1) && k1 === k2 && onDisk === k1 && mode === 0o600 && /^[0-9a-f]{64}$/.test(k3) && k3 !== k1 && k1 !== secret.loadToken(d),
        'chiave: compare-key è di 32 byte esadecimali, si crea una volta (0600) e si riusa; rovinata si rifà; non è il gettone');
    }

    // 7. il resto: la conservazione segue le sessioni; l'inizio di un transcript dà cartella e istante
    {
      const r = retentionFromSettings({ storeKeepSessions: 30 });
      const f = path.join(tmp, 'head.jsonl');
      fs.writeFileSync(f, [{ type: 'summary' }, { type: 'user', timestamp: '2026-12-10T10:00:00Z', cwd: '/work/demo', message: { role: 'user', content: 'x' } }].map(l => JSON.stringify(l)).join('\n') + '\n');
      const hd = FH.headOf(f);
      ok(r.fingerprints === 30 && r.risks === 30 && hd.cwd === '/work/demo' && hd.t === T0 && FH.headOf(path.join(tmp, 'non-esiste')).cwd === '', 'conservazione: le impronte seguono i riassunti delle sessioni; l\'inizio del transcript dà la cartella e l\'istante');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

module.exports = { run };
if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-compare-store');
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } })
    .then(() => { done(); console.log(`${pass} ok, ${fail} falliti`); process.exit(fail ? 1 : 0); })
    .catch(e => { console.error(e); process.exit(1); });
}
