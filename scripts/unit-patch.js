#!/usr/bin/env node
'use strict';
// Prove delle differenze tra stati (src/core/state-patch.js, P4 #3 di docs/plans/2.16-performance.md): applicare la
// differenza allo stato di prima, dopo un giro in JSON come sullo stream, deve dare esattamente lo stato nuovo.
// Le richiama smoke-test.js; si possono lanciare anche da sole.

const path = require('path');
const ROOT = path.join(__dirname, '..');

function run(ok) {
  console.log('differenze tra stati (stream /events)');
  const { diff, apply } = require(path.join(ROOT, 'src', 'core', 'state-patch'));
  const wire = x => JSON.parse(JSON.stringify(x)); // come sullo stream
  const check = (a, b) => JSON.stringify(apply(wire(a), wire(diff(a, b)))) === JSON.stringify(b);

  const agent = (id, extra = {}) => ({ id, kind: 'sub', status: 'working', action: 'Legge ' + id, steps: [1, 2], ...extra });
  const session = (id, subs, extra = {}) => ({ id, project: 'p' + id, main: agent('main'), subs, messages: ['a'], ...extra });
  const A = { now: 1, sessions: [session('s1', [agent('a1'), agent('a2')]), session('s2', [])], log: [{ t: 1, text: 'x' }], settings: { lang: 'it' }, approvals: [] };

  ok(diff(A, wire(A)) === null, 'stati uguali: nessuna differenza');
  const B = wire(A); B.now = 2; B.sessions[0].subs[1].action = 'Scrive'; B.sessions[0].subs[1].status = 'waiting';
  const dB = diff(A, B);
  ok(check(A, B) && JSON.stringify(dB).length < 160, `un campo di un sottoagente: arriva solo quello (${JSON.stringify(dB)})`);
  const C = wire(A); C.sessions[0].subs.push(agent('a3')); C.sessions.reverse(); delete C.settings.lang; C.settings.theme = 'x'; C.log.push({ t: 2, text: 'y' });
  ok(check(A, C), 'agente nuovo, piani in un altro ordine, chiave tolta e aggiunta, lista senza id cambiata');
  const D = wire(A); D.sessions[0].subs = []; D.sessions = D.sessions.slice(0, 1); D.approvals = [{ id: 7, text: 'ok?' }];
  ok(check(A, D), 'sottoagenti spariti, un piano chiuso, un permesso con id numerico');
  const E = wire(A); E.sessions[0].main = null; E.settings = 'strano'; E.extra = { x: [1, { id: 'q' }] };
  ok(check(A, E), 'valori che cambiano tipo (oggetto → null, oggetto → stringa)');

  // chiavi che vengono dai dati (tipi di agente): "__proto__", "constructor" e simili sono chiavi come le altre
  const P1 = JSON.parse('{"costByType":{"Explore":1,"constructor":2},"subs":[{"id":"__proto__","a":1},{"id":"x"}],"mix":[{"id":5},{"id":"6"}]}');
  const P2 = JSON.parse('{"costByType":{"Explore":1,"__proto__":3,"toString":4},"subs":[{"id":"__proto__","a":2},{"id":"x"},{"id":"constructor"}],"mix":[{"id":5},{"id":"5"}]}');
  const got = apply(wire(P1), wire(diff(P1, P2)));
  ok(JSON.stringify(got) === JSON.stringify(P2) && Object.getPrototypeOf(got.costByType) === Object.prototype && ({}).polluted === undefined,
    'chiavi e id "__proto__", "constructor", "toString", id 5 e "5": arrivano tutti, nessun prototipo cambiato');

  // lo stato di prima non si tocca, e le parti non cambiate restano gli stessi oggetti
  const before = JSON.stringify(A);
  const next = apply(A, diff(A, B));
  ok(JSON.stringify(A) === before && next.sessions[1] === A.sessions[1] && next.settings === A.settings && next.sessions[0] !== A.sessions[0], 'apply non modifica lo stato di prima e rifà solo il percorso cambiato');

  // a caso: 300 coppie di stati con piani, agenti e campi che nascono, cambiano e spariscono
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const randState = () => {
    const ss = [];
    for (let i = 0, n = Math.floor(rnd() * 4); i < n; i++) {
      const subs = [];
      for (let j = 0, m = Math.floor(rnd() * 5); j < m; j++) subs.push(agent('a' + Math.floor(rnd() * 6), rnd() < 0.5 ? { status: pick(['working', 'idle', 'waiting']) } : { note: rnd() < 0.5 ? null : [rnd() < 0.5] }));
      ss.push(session('s' + Math.floor(rnd() * 5), subs.filter((x, k) => subs.findIndex(y => y.id === x.id) === k), rnd() < 0.3 ? { title: 't' + Math.floor(rnd() * 3) } : {}));
    }
    return { now: Math.floor(rnd() * 1e6), sessions: ss.filter((x, k) => ss.findIndex(y => y.id === x.id) === k), log: rnd() < 0.5 ? [] : [{ t: 1 }], weather: rnd() < 0.5 ? null : { kind: pick(['rain', 'sun']) } };
  };
  let bad = 0;
  for (let k = 0; k < 300; k++) { const a = randState(), b = randState(); if (!check(a, b)) bad++; }
  ok(bad === 0, `300 coppie di stati a caso: la differenza applicata ridà sempre lo stato nuovo (${bad} sbagliate)`);
}

module.exports = { run };
if (require.main === module) { let bad = 0; run((c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }); process.exit(bad ? 1 : 0); }
