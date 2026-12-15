#!/usr/bin/env node
'use strict';
// Prove dei tipi di lavoro (2.21, K3 di docs/plans/2.21-session-comparison.md; regole dello statistico):
//   - lo schema della collezione `kinds`: solo numeri, hash e nomi (gli id delle sessioni), nelle due modalità della guardia;
//   - un tipo per sessione con la precedenza esperimento > etichetta > (progetto, P9) > niente; P9 mai da solo;
//     l'id di un tipo automatico è l'HMAC con la chiave dell'installazione, mai il P9;
//   - unire (id nuovo, mergedInto), dividere (id nuovo per le sessioni spostate), rev che sale, (id, rev) dei risultati;
//     dopo una divisione le sessioni nuove con quel P9 restano da sistemare, in nessuno dei due lati;
//   - i nomi solo nelle opzioni: mai nello store, mai negli errori;
//   - "Dimentica" e conservazione; un tipo vuoto se ne va con il suo nome;
//   - ogni ingresso dell'operazione controllato; l'API (run dal motore della prova di fumo: apiTests) con le sue protezioni.
// Si possono lanciare anche da sole (solo la prima parte). Scrivono solo in cartelle temporanee loro.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const F = req('compare/fingerprint');
const KM = req('compare/kinds');
const { hmac } = req('compare/common');
const { openStore } = req('store');
const { declareCollections, COLLECTIONS } = req('store/collections');
const { History } = req('history');
const { runRetention } = req('retention');

const SECRET = 'prova-segreto-tipi-k3';
const P = '0123456789abcdef', P2 = 'fedcba9876543210', P3 = 'aaaaaaaaaaaaaaaa';
const X = '1111111111111111', Y = '2222222222222222', Z = '3333333333333333';
const DAY = 86400000;
const T0 = Date.parse('2026-12-10T10:00:00Z');
const j = v => JSON.stringify(v);
const NAME = 'Rifattorizzazioni di Mario';

// un'impronta minima: progetto, inizio, P9 (e lingua e lunghezza, per il listato)
function fp(sid, project, p9, t, extra = {}) {
  return { _id: sid, project, t, v: F.VERSION, at: t + 1000, source: 'code',
    prompt: { P9: p9 ? { value: p9, label: 'derived' } : { value: null, label: null, reason: 'too-short' }, P5: { value: 'it', label: 'estimated' }, P2: { value: { chars: 900, tokens: 220 }, label: 'measured' } }, ...extra };
}
function mkStore(guard = 'reject') { return declareCollections(openStore({ backend: 'memory', guard, requireFields: true })); }
function fakeHistory(store) { return { store, keys: { canonical: k => k, allKeys: k => [k] } }; }
function mk(store, opts = {}) {
  const saved = { names: null, calls: 0 };
  const clock = { now: T0 + 30 * DAY };
  const k = new KM.Kinds({ history: fakeHistory(store), secret: SECRET, clock: () => clock.now, saveNames: n => { saved.names = n; saved.calls++; }, cacheMs: 0, ...opts });
  return { k, saved, clock };
}
// tutte le stringhe di un valore, chiavi comprese
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
}

async function run(ok) {
  console.log('tipi di lavoro: lo schema');
  const types = new Set();
  const walk = s => { if (typeof s === 'string') types.add(s.startsWith('enum:') ? 'enum' : s); else if (Array.isArray(s)) walk(s[0]); else for (const v of Object.values(s)) walk(v); };
  walk(COLLECTIONS.kinds.fields);
  ok([...types].sort().join() === 'hash,name,number' && COLLECTIONS.kinds.retention === null && j(Object.keys(COLLECTIONS.kinds.fields).sort()) === j(['changedAt', 'formerRules', 'members', 'mergedInto', 'projects', 'rev', 'rules']),
    `schema: solo numeri, hash e nomi (gli id delle sessioni), nessun campo per un nome scritto da Max (${[...types].sort().join()}); nessuna conservazione per data del tipo`);
  // le due modalità della guardia: un documento vero passa uguale; testo, e-mail, spazi, campi in più no
  {
    const good = { _id: 'abcdef0123456789', project: P, t: T0, rev: 3, changedAt: T0 + 5, mergedInto: null, members: [{ s: 'sess-0001', t: T0, p: P }], rules: [{ project: P, p9: X }], formerRules: [], projects: [P] };
    const hostile = [{ name: NAME }, { members: [{ s: 'sess con spazi', t: T0, p: P }] }, { members: [{ s: 'mario.rossi@example.com', t: T0, p: P }] }, { rules: [{ project: P, p9: 'testo della richiesta' }] },
      { mergedInto: 'non-un-id' }, { projects: ['cartella di Mario'] }, { members: [{ s: 'a', t: T0, p: P, title: 'titolo' }] }, { label: 'x' }];
    const sr = mkStore('reject'), c = sr.collection('kinds');
    const back = c.put(good);
    let rejected = 0;
    for (const bad of hostile) { try { c.put({ ...good, _id: 'ffffffffffffffff', ...bad }); } catch (e) { if (e.code === 'undeclared-field') rejected++; } }
    const seen = [];
    const sd = declareCollections(openStore({ backend: 'memory', guard: 'drop', requireFields: true, onGuard: m => seen.push(m) }));
    const dropped = hostile.map((bad, i) => sd.collection('kinds').put({ ...good, _id: 'eeeeeeeeeeeee' + String(i).padStart(3, '0'), ...bad }));
    const leaked = strings(dropped).concat(seen).join('\n');
    ok(j(back) === j(good) && j(c.get(good._id)) === j(good) && rejected === hostile.length && c.count({}) === 1,
      `guardia 'reject': un tipo vero entra ed esce uguale; nome, spazi, e-mail, testo al posto di un hash, campi in più sono errori (${rejected}/${hostile.length})`);
    ok(!/Mario|mario|spazi|richiesta|titolo/.test(leaked) && dropped.every(d => d.rev === 3 && d.projects !== undefined), 'guardia \'drop\': si scarta solo la voce sbagliata, il resto resta; né il valore né la chiave vanno nel registro');
  }

  console.log('tipi di lavoro: un tipo per sessione');
  {
    const store = mkStore();
    const f = store.collection('fingerprints');
    f.put(fp('a1', P, X, T0)); f.put(fp('a2', P, X, T0 + DAY)); f.put(fp('b1', P2, X, T0 + 2 * DAY)); f.put(fp('c1', P, Y, T0 + 3 * DAY)); f.put(fp('n1', P, null, T0 + 4 * DAY));
    const { k } = mk(store);
    const vid = hmac(SECRET, 'kind\n' + P + '\n' + X);
    const a1 = k.kindOf('a1'), b1 = k.kindOf('b1'), c1 = k.kindOf('c1'), n1 = k.kindOf('n1');
    const other = new KM.Kinds({ history: fakeHistory(store), secret: 'un-altro-segreto', cacheMs: 0 }).kindOf('a1');
    ok(a1.id === vid && a1.rev === 0 && a1.source === 'p9' && k.kindOf('a2').id === vid && /^[0-9a-f]{16}$/.test(vid) && vid !== X && other.id !== vid && other.id && new KM.Kinds({ history: fakeHistory(store), secret: SECRET, cacheMs: 0 }).kindOf('a1').id === vid,
      'P9: due sessioni dello stesso progetto con la stessa prima richiesta fanno un tipo automatico; l\'id è l\'HMAC con la chiave dell\'installazione (stabile, mai il P9; un\'altra chiave dà un altro id)');
    ok(b1.id === null && b1.source === null && c1.id === null && n1.id === null && k.kinds().length === 1 && k.kinds()[0].n === 2,
      'P9: la stessa richiesta in un altro progetto non entra (mai P9 da solo); una sessione sola o senza P9 non ha tipo; il progetto da solo non è un tipo');
    // etichetta > P9
    const cr = k.apply({ op: 'create', sessions: ['a1', 'b1'] });
    const lab = k.kindOf('a1');
    ok(cr.ok && lab.id === cr.id && lab.source === 'label' && lab.rev === 1 && k.kindOf('b1').id === cr.id && k.kindOf('a2').id === null && j(k.kinds().find(x => x.id === cr.id).projects) === j([P2, P].sort()),
      'precedenza: un\'etichetta di Max vince sul tipo automatico; un tipo fatto a mano può toccare più progetti; a2 resta sola, quindi senza tipo');
    // esperimento > etichetta (l'aggancio di K6)
    const ke = new KM.Kinds({ history: fakeHistory(store), secret: SECRET, cacheMs: 0, experimentOf: sid => (sid === 'a1' ? { id: 'e0e0e0e0e0e0e0e0', rev: 2 } : null) });
    const ex = ke.kindOf('a1');
    const exPlace = ke.apply({ op: 'assign', kind: cr.id, sessions: ['a1'] });
    ok(ex.id === 'e0e0e0e0e0e0e0e0' && ex.rev === 2 && ex.source === 'experiment' && ke.kindOf('b1').source === 'label' && !exPlace.ok && exPlace.reason === 'experiment' && j(k.kindOf('zz')) === j({ id: null, rev: 0, source: null }),
      'precedenza: il marcatore di un esperimento vince su tutto (aggancio per K6, oggi vuoto); una sessione d\'esperimento non si mette in un tipo; una sessione sconosciuta non ha tipo');
  }

  console.log('tipi di lavoro: unire, dividere, rev');
  {
    const store = mkStore();
    const f = store.collection('fingerprints');
    for (const [sid, p9, d] of [['a1', X, 1], ['a2', X, 2], ['a3', X, 3], ['d1', Y, 4], ['d2', Y, 5], ['c1', Z, 6]]) f.put(fp(sid, P, p9, T0 + d * DAY));
    const { k, saved, clock } = mk(store);
    const vx = k.kindOf('a1').id, vy = k.kindOf('d1').id;
    const lab = k.apply({ op: 'create', sessions: ['c1'], name: '  Pulizie\u0007 di   fine mese ' });
    ok(lab.ok && saved.names[lab.id] === 'Pulizie di fine mese' && k.nameOf(lab.id) === 'Pulizie di fine mese', 'nomi: senza caratteri di controllo, spazi compattati, salvati nelle opzioni');
    // un nome nuovo non cambia la versione dei gruppi; un tipo automatico rinominato si scrive com'è (rev 0)
    const rn = k.apply({ op: 'rename', kind: vx, name: NAME });
    const sx = k.stamp(vx);
    ok(rn.ok && sx.rev === 0 && !k.changedSince(vx, 0) && store.collection('kinds').get(vx) && store.collection('kinds').get(vx).rules.length === 1 && k.kinds().find(x => x.id === vx).virtual === false,
      'rinomina: il tipo automatico diventa un documento con la sua regola, rev resta 0 (il nome sta nelle opzioni e i gruppi non cambiano)');
    clock.now += 1000;
    const mg = k.apply({ op: 'merge', kinds: [vx, lab.id, vy] });
    const m = mg.id, kx = k.stamp(vx), kl = k.stamp(lab.id), ky = k.stamp(vy);
    ok(mg.ok && m !== vx && m !== lab.id && m !== vy && kx.mergedInto === m && kl.mergedInto === m && ky.mergedInto === m && kx.rev === 1 && kl.rev === 2 && mg.rev === 1 &&
      k.kindOf('a1').id === m && k.kindOf('a1').source === 'p9' && k.kindOf('c1').source === 'label' && k.kindOf('d2').id === m && k.changedSince(vx, 0) && k.changedSince(lab.id, 1) && !k.changedSince(m, 1) &&
      k.nameOf(m) === NAME && !k.nameOf(vx) && k.kinds().length === 1,
      'unisci: un id nuovo; i vecchi restano come segno con mergedInto e rev + 1; le regole passano al tipo nuovo; i risultati fatti prima dicono che i gruppi sono cambiati; il nome del primo passa al nuovo');
    // una sessione nuova con la regola entra da sola nel tipo unito
    f.put(fp('a4', P, X, T0 + 7 * DAY));
    ok(k.kindOf('a4').id === m && k.kindOf('a4').source === 'p9', 'unisci: una sessione nuova con la stessa prima richiesta entra da sola');
    // dividi: le sessioni spostate in un id nuovo; la regola se ne va; chi resta è scritto come messo da Max
    const sp = k.apply({ op: 'split', kind: m, sessions: ['a2', 'd1'] });
    const n = sp.id;
    ok(sp.ok && n !== m && k.kindOf('a2').id === n && k.kindOf('d1').id === n && k.kindOf('a1').id === m && k.kindOf('a1').source === 'label' && k.kindOf('a4').id === m && k.stamp(m).rev === 2 && sp.rev === 1 && k.changedSince(m, 1),
      'dividi: le sessioni scelte vanno in un tipo nuovo, le altre restano (ora messe da Max), rev del tipo diviso + 1');
    f.put(fp('a5', P, X, T0 + 8 * DAY)); f.put(fp('d3', P, Y, T0 + 9 * DAY)); f.put(fp('a6', P, X, T0 + 10 * DAY));
    const u5 = k.kindOf('a5'), u6 = k.kindOf('a6'), lst = k.listing();
    ok(u5.id === null && u5.unplaced && j(u5.near) === j([m, n].sort()) && k.kindOf('d3').unplaced && u6.unplaced && !k.kinds().some(x => x.sessions.includes('a5')) && k.kinds().length === 2 &&
      lst.sessions.find(s => s.sid === 'a5').unplaced && lst.sessions.find(s => s.sid === 'a5').kind === null,
      'dividi: le sessioni nuove con quella prima richiesta restano da sistemare, in nessuno dei due lati, e non fanno un tipo automatico nuovo');
    const as = k.apply({ op: 'assign', kind: n, sessions: ['a5'] });
    ok(as.ok && k.kindOf('a5').id === n && k.kindOf('a5').source === 'label' && k.stamp(n).rev === 2, 'metti: Max mette una sessione da sistemare in un tipo (rev + 1)');
    // togli: l'ultima sessione toglie il tipo e il suo nome (una sessione della regola non si toglie: prova degli ingressi)
    const solo = k.apply({ op: 'create', sessions: ['a6'], name: 'Solo' });
    const out = k.apply({ op: 'unassign', sessions: ['a6'] });
    ok(solo.ok && out.ok && !k.stamp(solo.id) && !store.collection('kinds').get(solo.id) && !('Solo' in Object.fromEntries(Object.entries(saved.names).map(([a, b]) => [b, a]))) && k.kindOf('a6').unplaced,
      'togli: un tipo rimasto vuoto se ne va con il suo nome; la sessione torna da sistemare');
    // spostare una sessione da un'etichetta a un'altra la toglie dalla prima (una sessione, un tipo)
    const mv = k.apply({ op: 'assign', kind: m, sessions: ['a5'] });
    ok(mv.ok && k.kindOf('a5').id === m && !store.collection('kinds').get(n).members.some(x => x.s === 'a5'), 'metti: una sessione sta in un tipo solo');
    // tutte le sessioni non si dividono; una sessione d'altri no
    const all = k.apply({ op: 'split', kind: n, sessions: k.kinds().find(x => x.id === n).sessions });
    const foreign = k.apply({ op: 'split', kind: n, sessions: ['c1'] });
    ok(!all.ok && all.reason === 'all' && !foreign.ok && foreign.reason === 'not-member', 'dividi: non tutte le sessioni, solo quelle del tipo');
    // un tipo unito non si tocca più
    const late = k.apply({ op: 'assign', kind: vx, sessions: ['c1'] });
    ok(!late.ok && late.status === 409 && late.reason === 'merged', 'un tipo già unito non riceve sessioni (409, merged)');
    // i nomi non stanno mai nello store
    const everything = j(store.collection('kinds').find({})) + j(store.collection('fingerprints').find({}));
    ok(!everything.includes('Mario') && !everything.includes('Pulizie') && !everything.includes('Solo') && Object.values(saved.names).includes(NAME), 'i nomi stanno solo nelle opzioni: nello store non ce n\'è traccia');
  }

  console.log('tipi di lavoro: ogni ingresso controllato');
  {
    const store = mkStore();
    const f = store.collection('fingerprints');
    f.put(fp('s1', P, X, T0)); f.put(fp('s2', P, X, T0 + 1));
    const { k } = mk(store);
    const vid = k.kindOf('s1').id;
    const many = Array.from({ length: KM.MAX_MEMBERS + 1 }, (_, i) => 's' + i);
    const cases = [
      [null, 'op'], [[], 'op'], [{ op: 'boh' }, 'op'], [{ op: 'create' }, 'sessions'], [{ op: 'create', sessions: 's1' }, 'sessions'], [{ op: 'create', sessions: [] }, 'sessions'],
      [{ op: 'create', sessions: ['con spazi'] }, 'sessions'], [{ op: 'create', sessions: ['x'.repeat(121)] }, 'sessions'], [{ op: 'create', sessions: ['s1', 's1'] }, 'sessions'], [{ op: 'create', sessions: many }, 'sessions'],
      [{ op: 'create', sessions: [5] }, 'sessions'], [{ op: 'create', sessions: ['../x'] }, 'sessions'], [{ op: 'create', sessions: ['s1'], name: 5 }, 'name'], [{ op: 'create', sessions: ['ignota'] }, 'session'],
      [{ op: 'rename', kind: 'zz', name: NAME }, 'kind'], [{ op: 'rename', kind: vid }, 'name'], [{ op: 'rename', kind: '9999999999999999', name: NAME }, 'kind'],
      [{ op: 'assign', kind: vid, sessions: ['ignota'] }, 'session'], [{ op: 'assign', kind: 'ABCDEF0123456789', sessions: ['s1'] }, 'kind'],
      [{ op: 'merge', kinds: [vid] }, 'kinds'], [{ op: 'merge', kinds: [vid, vid] }, 'kinds'], [{ op: 'merge', kinds: Array.from({ length: 21 }, (_, i) => String(i).padStart(16, '0')) }, 'kinds'], [{ op: 'merge', kinds: [vid, '9999999999999999'] }, 'kind'],
      [{ op: 'split', kind: vid, sessions: ['s1', 's2'] }, 'all'], [{ op: 'unassign', sessions: ['ignota'] }, 'not-placed'], [{ op: 'unassign', sessions: ['s1'] }, 'automatic'],
    ];
    const wrong = cases.filter(([b, want]) => { const r = k.apply(b); return r.ok || r.reason !== want || !(r.status >= 400) || j(r).includes('Mario'); });
    ok(!wrong.length && store.collection('kinds').count({}) === 0 && k.names() && !Object.keys(k.names()).length,
      `ingressi: operazione, id dei tipi, id delle sessioni (come SID_RE, senza doppioni, al massimo ${KM.MAX_MEMBERS}), nomi, sessioni sconosciute: ogni errore dice un codice, mai il nome, e non scrive niente (${cases.length} casi${wrong.length ? '; sbagliati: ' + wrong.map(([b]) => j(b).slice(0, 50)).join(' | ') : ''})`);
    ok(KM.cleanName('a\u202eb\u2028c\u0000d') === 'a b c d' && KM.cleanName('x'.repeat(500)).length === KM.MAX_NAME && j(KM.cleanNames({ zz: 'a', [vid]: '  ', ['0'.repeat(16)]: 'ok', __proto__: 'x' })) === j({ ['0'.repeat(16)]: 'ok' }),
      'nomi: niente caratteri di controllo o di direzione, al massimo 60; dalle opzioni solo id validi e nomi non vuoti');
  }

  console.log('tipi di lavoro: il tempo a 5000 impronte (K10, CMP-DEMO-6)');
  {
    // 5000 sessioni in 10 progetti, 300 prime richieste diverse, in memoria e in SQLite (il motore vero): la vista dei
    // tipi (quella di GET /api/kinds, sincrona) entro ~300 ms, poi il tipo di molte sessioni di fila dalla cache
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-k10-kinds-'));
    try {
      for (const backend of ['memory', 'sqlite']) {
        const store = declareCollections(openStore({ backend, dir: path.join(dir, backend), guard: 'reject', requireFields: true }));
        const projs = Array.from({ length: 10 }, (_, i) => i.toString(16).repeat(16));
        store.transaction(() => { for (let i = 0; i < 5000; i++) store.collection('fingerprints').put(fp('t' + i, projs[i % 10], ('000000000000000' + (i % 300).toString(16)).slice(-16), T0 + i * 60000)); });
        // fino a tre prove, ci si ferma alla prima che sta nel tempo: una pausa del runner della CI (su macOS lo stesso codice
        // cambia di parecchie volte da un giro all'altro) non è il costo del codice, mentre un codice lento è lento a ogni prova
        // (CMP-RUNNER-10)
        const measure = () => {
          const k = new KM.Kinds({ history: fakeHistory(store), secret: SECRET }); // nuovo: niente cache dalla prova prima
          const t0 = Date.now();
          const l = k.listing();
          const first = Date.now() - t0;
          const t1 = Date.now();
          for (let i = 0; i < 500; i++) k.kindOf('t' + i * 7);
          return { l, first, many: Date.now() - t1 };
        };
        let r, tries = 0;
        do { r = measure(); tries++; } while (tries < 3 && !(r.first < 300 && r.many < 100));
        try { store.close(); } catch {}
        ok(r.l.kinds.length === 300 && r.first < 300 && r.many < 100, `tempo (${backend}): 5000 impronte, ${r.l.kinds.length} tipi; la vista ${r.first} ms (< 300), poi 500 tipi di sessione dalla cache ${r.many} ms (< 100); prove ${tries} di 3`);
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  console.log('tipi di lavoro: dimentica e conservazione');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-k3-'));
  try {
    {
      const h = new History({ dir: path.join(tmp, 'forget'), backend: 'memory', log: () => {} });
      const f = h.store.collection('fingerprints');
      f.put(fp('p1', P, X, T0)); f.put(fp('p2', P, X, T0 + 1)); f.put(fp('p3', P, Y, T0 + 2)); f.put(fp('q1', P2, Y, T0 + 3)); f.put(fp('q2', P2, Z, T0 + 4)); f.put(fp('q3', P2, Z, T0 + 5));
      h.store.collection('sessions').put({ _id: 'p1', project: P, t: T0 });
      const saved = {};
      const k = new KM.Kinds({ history: h, secret: SECRET, cacheMs: 0, saveNames: n => { saved.names = n; } });
      const vp = k.kindOf('p1').id, vq = k.kindOf('q2').id;
      const onlyP = k.apply({ op: 'create', sessions: ['p3'], name: 'Solo del progetto' });
      const both = k.apply({ op: 'create', sessions: ['p2', 'q1'], name: 'Misto' }); // p2 esce dal tipo automatico: p1 resta sola
      const rq = k.apply({ op: 'rename', kind: vq, name: 'Automatico Q' });
      const mixRev = k.stamp(both.id).rev;
      const removed = h.forgetProject(P, { kinds: k });
      const docs = h.store.collection('kinds').find({});
      const mix = h.store.collection('kinds').get(both.id);
      ok(onlyP.ok && both.ok && rq.ok && vp && !h.store.collection('kinds').get(onlyP.id) && mix && j(mix.members.map(m => m.s)) === j(['q1']) && j(mix.projects) === j([P2]) && mix.project === P2 && mix.rev === mixRev + 1 &&
        h.store.collection('kinds').get(vq) && !strings(docs).includes(P) && !saved.names[onlyP.id] && saved.names[both.id] === 'Misto' && saved.names[vq] === 'Automatico Q' && removed.kinds === 1,
        `dimentica: il tipo del solo progetto se ne va con il nome; da un tipo misto escono le sessioni del progetto (rev + 1); gli altri restano; nello store non resta la chiave del progetto (${removed.kinds} tipo tolto)`);
      // niente torna al giro dopo: né il tipo, né il nome, né un tipo automatico dalle impronte (tolte anch'esse)
      const after = k.listing();
      ok(!after.kinds.some(x => x.projects.includes(P)) && !after.sessions.some(s => s.project === P) && !Object.values(after.names).includes('Solo del progetto'), 'dimentica: al listato dopo non torna niente del progetto');
      // un segno di unione che toccava il progetto se ne va
      const k2 = k.apply({ op: 'merge', kinds: [both.id, vq] });
      h.store.collection('fingerprints').put(fp('r1', P3, X, T0)); h.store.collection('fingerprints').put(fp('r2', P3, X, T0 + 1));
      const vr = k.kindOf('r1').id;
      const k3 = k.apply({ op: 'merge', kinds: [k2.id, vr] });
      h.forgetProject(P3, { kinds: k });
      ok(k2.ok && k3.ok && !h.store.collection('kinds').get(vr) && h.store.collection('kinds').get(k3.id) && h.store.collection('kinds').get(k2.id).mergedInto === k3.id && !strings(h.store.collection('kinds').find({})).includes(P3),
        'dimentica: i segni dei tipi uniti che toccano il progetto se ne vanno; il tipo unito perde la regola del progetto');
      h.stop();
    }
    {
      // CMP-KINDS-3: un segno di unione con sessioni di due progetti; dimenticandone uno, il segno se ne va e la chiave non resta
      const h = new History({ dir: path.join(tmp, 'forget-mark'), backend: 'memory', log: () => {} });
      const f = h.store.collection('fingerprints');
      f.put(fp('a', P, X, T0)); f.put(fp('b', P2, Y, T0 + 1)); f.put(fp('c', P2, Z, T0 + 2));
      const k = new KM.Kinds({ history: h, secret: SECRET, cacheMs: 0, saveNames: () => {} });
      const L = k.apply({ op: 'create', sessions: ['a', 'b'] }).id, L2 = k.apply({ op: 'create', sessions: ['c'] }).id;
      const M = k.apply({ op: 'merge', kinds: [L, L2] }).id;
      const markBefore = h.store.collection('kinds').get(L);
      h.forgetProject(P, { kinds: k });
      const all = h.store.collection('kinds').find({});
      ok(markBefore && markBefore.mergedInto === M && !h.store.collection('kinds').get(L) && !strings(all).includes(P) && j(h.store.collection('kinds').get(M).members.map(m => m.s).sort()) === j(['b', 'c']),
        'dimentica: un segno di unione con sessioni di due progetti se ne va, e la chiave del progetto dimenticato non resta (CMP-KINDS-3)');
      h.stop();
    }
    {
      // conservazione: le sessioni scadute escono dai tipi (gli stessi giorni delle sessioni); un tipo vuoto se ne va con il
      // nome; un tipo automatico scritto, senza più impronte, se ne va; i segni vecchi pure
      const NOW = T0 + 400 * DAY;
      const h = new History({ dir: path.join(tmp, 'ret'), backend: 'sqlite', log: () => {} });
      const f = h.store.collection('fingerprints');
      f.put(fp('o1', P, X, T0)); f.put(fp('o2', P, X, T0 + 1)); f.put(fp('n1', P, Y, NOW - DAY)); f.put(fp('n2', P, Z, NOW - 2 * DAY)); f.put(fp('n3', P, Z, NOW - 3 * DAY));
      const saved = {};
      const clock = { now: NOW - 10 * DAY };
      const k = new KM.Kinds({ history: h, secret: SECRET, cacheMs: 0, clock: () => clock.now, saveNames: n => { saved.names = n; } });
      const vo = k.kindOf('o1').id, vz = k.kindOf('n2').id;
      const old = k.apply({ op: 'create', sessions: ['o1'], name: 'Vecchio' });          // solo una sessione scaduta
      const mixed = k.apply({ op: 'create', sessions: ['o2', 'n1'], name: 'Misto' });    // una scaduta e una no
      const keepZ = k.apply({ op: 'rename', kind: vz, name: 'Zeta' });
      const ret = await runRetention({ store: h.store, kinds: k, settings: {}, now: NOW });
      const mx = h.store.collection('kinds').get(mixed.id);
      // le impronte vecchie se ne sono andate con la conservazione; un tipo automatico scritto e ormai vuoto se ne va
      ok(vo && ret.removed.kinds >= 1 && ret.kindSessions === 2 && !h.store.collection('kinds').get(old.id) && !saved.names[old.id] && mx && j(mx.members.map(m => m.s)) === j(['n1']) && mx.rev === 2 && h.store.collection('kinds').get(vz) && saved.names[vz] === 'Zeta' && keepZ.ok,
        `conservazione: le sessioni scadute escono dai tipi (${ret.kindSessions}), un tipo vuoto se ne va con il nome (${ret.removed.kinds}); il resto resta`);
      // per sempre (storeKeepSessions 0): nessuna sessione esce per data
      const k2 = k.apply({ op: 'assign', kind: mixed.id, sessions: ['n3'] });
      const ret2 = await runRetention({ store: h.store, kinds: k, settings: { storeKeepSessions: 0 }, now: NOW + 1000 * DAY });
      ok(k2.ok && ret2.kindSessions === 0 && h.store.collection('kinds').get(mixed.id).members.length === 2, 'conservazione: con le sessioni tenute per sempre i tipi non perdono sessioni');
      // un segno di unione più vecchio della conservazione se ne va; un tipo automatico scritto senza più impronte pure
      const mg = k.apply({ op: 'merge', kinds: [mixed.id, vz] });
      f.delete('n2'); f.delete('n3');
      clock.now = NOW + 500 * DAY;
      const r3 = await runRetention({ store: h.store, kinds: k, settings: {}, now: NOW + 500 * DAY });
      ok(mg.ok && !h.store.collection('kinds').get(mixed.id) && !h.store.collection('kinds').get(vz) && !h.store.collection('kinds').get(mg.id) && r3.removed.kinds === 3 && !Object.keys(saved.names).length,
        `conservazione: i segni vecchi e i tipi rimasti senza sessioni (anche con una regola che non trova più impronte) se ne vanno, nomi compresi (${r3.removed.kinds})`);
      h.stop();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// ---------------------------------------------------------------- l'API, sul motore della prova di fumo
// get(port, path, method, body, headers): come smoke-test.js; settingsPath: le opzioni di quel motore
const BOOT_NAME = 'Nome Segreto Avvio';
async function apiTests(ok, { port, get, core, settingsPath, withSession }) {
  console.log('tipi di lavoro: l\'API');
  const store = core.history.store;
  const K = 'bbbbbbbbbbbbbbbb', p9 = '4444444444444444';
  const f = store.collection('fingerprints');
  for (const [sid, d] of [['k3-smoke-1', 1], ['k3-smoke-2', 2], ['k3-smoke-3', 3]]) f.put(fp(sid, K, d < 3 ? p9 : null, T0 + d * DAY));
  core.kinds.invalidate();
  const raw = (p, { method = 'GET', headers = {}, body = null } = {}) => new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    r.on('error', e => resolve({ status: 0, body: e.message }));
    if (body) r.write(body);
    r.end();
  });
  const noSession = await raw('/api/kinds');
  const noSessionPost = await raw('/api/kinds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"op":"create","sessions":["k3-smoke-3"]}' });
  const foreign = await raw('/api/kinds', { method: 'POST', headers: { Origin: 'http://localhost:3000', 'Content-Type': 'text/plain', ...withSession(port) }, body: '{"op":"create","sessions":["k3-smoke-3"]}' });
  const evilHost = await raw('/api/kinds', { headers: { Host: 'evil.example', ...withSession(port) } });
  const big = await get(port, '/api/kinds', 'POST', JSON.stringify({ op: 'create', sessions: ['k3-smoke-3'], pad: 'x'.repeat(70 * 1024) }));
  ok(noSession.status === 401 && noSessionPost.status === 401 && foreign.status === 403 && evilHost.status === 403 && big.status === 413 && store.collection('kinds').count({}) === 0,
    `API: senza sessione ${noSession.status}/${noSessionPost.status}, da un'altra origine ${foreign.status}, da un altro host ${evilHost.status}, corpo oltre 64 KB ${big.status}; non scrive niente`);
  const l0 = JSON.parse((await get(port, '/api/kinds')).body);
  const auto = l0.kinds.find(x => x.sessions.includes('k3-smoke-1'));
  const OUTCOMES = /"(cost|costUSD|errors|outcomes|O\d+|claims|loops|tokens|wallMs)"/;
  ok(l0.ok && auto && auto.source === 'p9' && auto.n === 2 && auto.usable === 2 && !auto.enough && l0.minPatterns === 20 && !OUTCOMES.test(JSON.stringify(l0)) && !JSON.stringify(l0).includes(p9),
    'API: GET /api/kinds elenca il tipo automatico (2 sessioni, «pochi dati»: ne servono 20); nessun risultato nel listato, mai il P9');
  const bad = await get(port, '/api/kinds', 'POST', JSON.stringify({ op: 'rename', kind: 'zz', name: NAME }));
  const badOp = await get(port, '/api/kinds', 'POST', '{"op":"boh"}');
  const notJson = await get(port, '/api/kinds', 'POST', 'non json');
  ok(bad.status === 400 && JSON.parse(bad.body).reason === 'kind' && !bad.body.includes('Mario') && badOp.status === 400 && notJson.status === 400, `API: ingressi sbagliati → 400 con un codice, mai il nome (${bad.body})`);
  const cr = JSON.parse((await get(port, '/api/kinds', 'POST', JSON.stringify({ op: 'create', sessions: ['k3-smoke-3'], name: NAME }))).body);
  const st = (await get(port, '/api/state')).body, sets = (await get(port, '/api/settings')).body;
  // CMP-KINDS-3: i nomi già in settings.json all'avvio (smoke-test.js li mette prima di startCore) non vanno nello stato
  ok(!st.includes(BOOT_NAME) && !sets.includes(BOOT_NAME) && !st.includes('kindNames') && !sets.includes('kindNames'),
    'API: i nomi dei tipi letti dalle opzioni all\'avvio restano fuori dallo stato e da /api/settings (CMP-KINDS-3)');
  const file = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const inStore = JSON.stringify(store.collection('kinds').find({}));
  ok(cr.ok && cr.result && /^[0-9a-f]{16}$/.test(cr.result.id) && cr.names[cr.result.id] === NAME && file.kindNames && file.kindNames[cr.result.id] === NAME && !st.includes('Mario') && !sets.includes('Mario') && !inStore.includes('Mario'),
    'API: il nome va nelle opzioni (settings.json) e alla pagina dei tipi; mai nello store, nello stato dell\'ufficio o in /api/settings');
  // le opzioni salvate dalla pagina non cancellano i nomi dal file
  await get(port, '/api/settings', 'POST', JSON.stringify({ budgetUSD: core.state.settings.budgetUSD }));
  const file2 = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  ok(file2.kindNames && file2.kindNames[cr.result.id] === NAME, 'API: salvare le opzioni lascia i nomi dei tipi nel file');
  // "Dimentica" dal motore: il tipo del progetto se ne va, con il nome dal file
  const fg = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', key: K, confirm: true }))).body);
  const file3 = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const l1 = JSON.parse((await get(port, '/api/kinds')).body);
  ok(fg.ok && fg.kinds === 1 && store.collection('kinds').count({}) === 0 && !(file3.kindNames || {})[cr.result.id] && !l1.sessions.some(s => s.project === K) && !l1.kinds.some(x => x.projects.includes(K)),
    'API: «Dimentica questo progetto» toglie i suoi tipi e i loro nomi dal file; il listato dopo è vuoto');
}

module.exports = { run, apiTests, BOOT_NAME };
if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-compare-kinds');
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } })
    .then(() => { done(); console.log(`${pass} ok, ${fail} falliti`); process.exit(fail ? 1 : 0); })
    .catch(e => { console.error(e); process.exit(1); });
}
