#!/usr/bin/env node
'use strict';
// Prove degli SCHEMI (2.21, K5 di docs/plans/2.21-session-comparison.md; il metodo dello statistico in
// .review/2.21/statistician-k5-2026-12-10.md, le sue simulazioni in .review/2.21/k5s/):
//   - i p esatti di experiments.js contro valori noti (quantili della t, t di Welch, Fisher, Benjamini–Hochberg) e
//     meanDiff senza opzioni uguale a prima;
//   - gli elementi dalle impronte: una regola per tipo di parte, le parti nascoste (sconosciuto non è assente, le
//     impostazioni stimate, la prima richiesta dentro un tipo "stessa prima richiesta"), gli hash mai elementi;
//   - le coppie escluse (una tabella fissa, nessuna compare mai); i p delle celle sono quelli esatti;
//   - la correzione su tutta la vista (tutti i livelli, il gruppo "durante"): nascondere un livello non la cambia;
//   - sotto l'ipotesi nulla (simulazione con il seme) le righe che spiccano per sbaglio restano vicine a q; un effetto
//     piantato si trova;
//   - gli elementi che vanno insieme (una riga sola, "quasi sempre insieme", "spesso insieme"); il prima e dopo;
//   - il tipo e la sua rev ("i gruppi sono cambiati"), dati insufficienti sotto 20, le parole (mai "causa", "meglio",
//     "significativo", mai "% in meno") in italiano e in inglese, nessun hash in uscita; il tempo a 5000 impronte.
// L'API (apiTests) gira sul motore della prova di fumo: protezioni, ingressi, tipo, progetto, rev, unito, Dimentica.
// Si possono lanciare anche da sole (solo la prima parte). Scrivono solo in memoria.

const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const X = req('experiments');
const P = req('compare/patterns');
const CS = req('compare/store');
const F = req('compare/fingerprint');
const KM = req('compare/kinds');
const { openStore } = req('store');
const { declareCollections, COLLECTIONS } = req('store/collections');
const U = require('./unit-compare-diff');
const i18n = require(path.join(ROOT, 'src', 'i18n'));

const j = v => JSON.stringify(v);
const near = (a, b, e) => Math.abs(a - b) <= e;
// le parole che una vista prudente non dice mai (anche dentro altre parole), e le differenze relative
const FORBIDDEN = /caus|megli|miglior|peggi|better|worse|because|significativ|significant|\bprove[sd]\b|dimostr/i;
const RELATIVE = /%\s*(in meno|in più|fewer|less|more)\b/i;
const LAYERS = ['prompt', 'context', 'harness', 'loop'];
const DAY = 86400000, T0 = Date.parse('2026-11-01T10:00:00Z');

// ---------------------------------------------------------------- dati sintetici
// un generatore con il seme (LCG come in k5s/sim.js)
function rng(seed) {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const norm = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const poisson = l => { if (l > 50) return Math.max(0, Math.round(l + Math.sqrt(l) * norm())); const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > L); return k - 1; };
  const gamma = k => { if (k < 1) return gamma(k + 1) * Math.pow(rnd(), 1 / k); const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) { let x, v; do { x = norm(); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = rnd(); if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v; } };
  return { rnd, norm, poisson, gamma };
}
const Phi = z => X.normCdf(z);
// un tipo sintetico come nella simulazione dello statistico: n sessioni, E elementi correlati da 3 "stili", 8 esiti
// correlati da una "difficoltà"; effects: [{ e, o, size }]. → la matrice che analyse vuole
function simKind(R, n, E, effects = []) {
  const el = Array.from({ length: E }, () => new Int8Array(n)), out = Array.from({ length: 8 }, () => new Float64Array(n).fill(NaN));
  for (let i = 0; i < n; i++) {
    const diff = R.norm(), styles = [R.norm(), R.norm(), R.norm()];
    const has = [];
    for (let e = 0; e < E; e++) { const prev = 0.25 + 0.5 * ((e * 0.37) % 1); const zz = 0.6 * styles[e % 3] + 0.8 * R.norm(); has.push(Phi(zz) < prev ? 1 : 0); el[e][i] = has[e]; }
    const eff = o => effects.filter(f => f.o === o && has[f.e]).reduce((s, f) => s + f.size, 0);
    const actions = Math.max(5, Math.round(Math.exp(4 + 0.8 * R.norm() + 0.3 * diff)));
    const lg = (o, b) => Math.log(1 / (1 / b - 1)) + 0.6 * diff + eff(o);
    const pr = (o, b) => (R.rnd() < 1 / (1 + Math.exp(-lg(o, b))) ? 1 : 0);
    const claims = R.poisson(4);
    const shareP = 1 / (1 + Math.exp(-(Math.log(0.25 / 0.75) + 0.5 * diff + eff(1))));
    let bad = 0; for (let c = 0; c < claims; c++) if (R.rnd() < shareP) bad++;
    const rateFail = R.gamma(1.5) / 1.5 * 6 * Math.exp(0.4 * diff + eff(2)), rateInt = R.gamma(1) * 4 * Math.exp(0.3 * diff + eff(3));
    const o = [pr(0, 0.5), claims ? bad / claims : NaN, 100 * R.poisson(rateFail * actions / 100) / actions, 100 * R.poisson(rateInt * actions / 100) / actions,
      pr(4, 0.3), pr(5, 0.35), Math.log(20 * 60000) + 0.9 * R.norm() + 0.4 * diff + Math.log(actions / 55) * 0.5 + eff(6), Math.log(2) + 1.0 * R.norm() + 0.4 * diff + Math.log(actions / 55) * 0.7 + eff(7)];
    o.forEach((v, k) => { out[k][i] = v; });
  }
  return matrix(n, el.map((vals, e) => ({ key: 'E' + e, vals, layer: LAYERS[e % 4] })), out);
}
// una matrice a mano: elements [{ key, vals, layer?, group?, src? }], outs: 8 Float64Array nell'ordine di OUTCOMES
function matrix(n, elements, outs) {
  return {
    n, t: Array.from({ length: n }, (_, i) => T0 + i * DAY), sids: Array.from({ length: n }, (_, i) => 's' + i),
    elements: elements.map(e => ({ key: e.key, src: e.src || e.key, fam: e.fam || e.key, layer: e.layer || 'loop', group: e.group || 'setup', type: 'flag', params: {}, lab: 0, vals: Int8Array.from(e.vals) })),
    outcomes: P.OUTCOMES.map((O, k) => ({ ...O, vals: outs[k], lab: new Int8Array(n) })),
    versions: [],
  };
}
// 8 esiti a caso (nessun effetto)
function noise(R, n) {
  return P.OUTCOMES.map(O => Float64Array.from({ length: n }, () => (O.type === 'prop' ? (R.rnd() < 0.5 ? 1 : 0) : O.type === 'share' ? R.rnd() : O.type === 'rate' ? 10 * R.rnd() : Math.log(10) + R.norm())));
}
const coin = (R, n, p = 0.5) => Array.from({ length: n }, () => (R.rnd() < p ? 1 : 0));

// impronte vere (le forme di compare/store.js): da base() di unit-compare-diff, con mut(fp, i)
function fps(n, mut, { project = '0123456789abcdef', t0 = T0 } = {}) {
  return Array.from({ length: n }, (_, i) => { const fp = U.base(); mut(fp, i); return { sid: 'k5-s' + String(i).padStart(3, '0'), t: t0 + i * DAY, fp, project }; });
}
const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(x => strings(x, out)); else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out); return out; };
function hashesOf(v, out = new Set()) {
  if (typeof v === 'string') { if (/^[0-9a-f]{16}$/.test(v)) out.add(v); }
  else if (Array.isArray(v)) v.forEach(x => hashesOf(x, out));
  else if (v && typeof v === 'object') for (const x of Object.values(v)) hashesOf(x, out);
  return out;
}

async function run(ok) {
  console.log('schemi: i p esatti (experiments.js)');
  {
    const q = [X.tQuantile(0.975, 1), X.tQuantile(0.975, 10), X.tQuantile(0.975, 30), X.tQuantile(0.975, Infinity)];
    ok(near(q[0], 12.7062, 1e-4) && near(q[1], 2.2281, 1e-4) && near(q[2], 2.0423, 1e-4) && near(q[3], 1.95996, 1e-5) && near(X.tQuantile(0.025, 10), -2.2281, 1e-4),
      `t: quantili al 97,5% con 1, 10, 30, ∞ gradi di libertà come nelle tavole (${q.map(x => x.toFixed(4)).join(', ')})`);
    ok(near(X.tTwoSided(2, 5), 0.10194, 1e-5) && near(X.tCdf(2.228139, 10), 0.975, 1e-6) && near(X.tTwoSided(0, 7), 1, 1e-12) && near(X.tCdf(-1.812461, 10), 0.05, 1e-6),
      `t: P(|T| >= 2) con 5 gradi = ${X.tTwoSided(2, 5).toFixed(5)} (0,10194); la ripartizione in 2,228 con 10 gradi = 0,975`);
    // l'esempio di ?t.test in R: t.test(1:10, y = c(7:20)), Welch: t = −5,4349, df = 21,982, p = 1,855e-05
    const w = X.meanDiff([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], { t: true });
    const w2 = X.meanDiff([1, 2, 3, 4, 5], [2, 3, 4, 5, 6], { t: true });
    ok(near(w.df, 21.982, 1e-3) && near(w.p, 1.855e-5, 2e-8) && near(w.diff / w.se, -5.4349, 1e-4) && near(w2.df, 8, 1e-9) && near(w2.p, 0.34659, 1e-5) && near(w2.lo, -3.306004, 1e-6) && near(w2.hi, 1.306004, 1e-6),
      `Welch: t.test(1:10, 7:20) df ${w.df.toFixed(3)} p ${w.p.toExponential(3)}; 1:5 contro 2:6 → −1 (95% −3,306 … 1,306), p 0,3466`);
    const old = X.meanDiff([1, 2, 3, 4, 5], [2, 3, 4, 5, 6]);
    ok(j(Object.keys(old)) === j(['m1', 'm2', 'diff', 'lo', 'hi']) && near(old.lo, -2.96, 1e-12) && near(old.hi, 0.96, 1e-12), 'meanDiff senza opzioni: lo stesso di prima (z = 1,96, le stesse chiavi)');
    // Fisher: il tè della signora (3/4 contro 1/4) = 0,4857; l'esempio di fisher.test in R (1/10 contro 11/14) = 0,002759
    ok(near(X.fisherP(3, 4, 1, 4), 0.485714, 1e-6) && near(X.fisherP(1, 10, 11, 14), 0.0027595, 1e-7) && near(X.fisherP(5, 10, 5, 10), 1, 1e-12) && near(X.fisherP(0, 10, 10, 10), 1.0825e-5, 1e-8),
      `Fisher esatto a due code: 3/4 contro 1/4 = ${X.fisherP(3, 4, 1, 4).toFixed(4)}; 1/10 contro 11/14 = ${X.fisherP(1, 10, 11, 14).toFixed(6)}; 0/10 contro 10/10 = 2/C(20,10)`);
    // Benjamini e Hochberg (1995), i 15 p dell'articolo: a q = 0,05 passano i primi 4
    const ps = [0.0001, 0.0004, 0.0019, 0.0095, 0.0201, 0.0278, 0.0298, 0.0344, 0.0459, 0.3240, 0.4262, 0.5719, 0.6528, 0.7590, 1];
    const shuffled = [ps[7], ps[0], ps[14], ps[3], ps[1], ps[9], ps[2], ps[4], ps[5], ps[6], ps[8], ps[10], ps[11], ps[12], ps[13]];
    const b = X.bh(shuffled, 0.05);
    ok(X.bh(ps, 0.05).filter(Boolean).length === 4 && j(shuffled.filter((p, i) => b[i]).sort()) === j([0.0001, 0.0004, 0.0019, 0.0095].sort()) && X.bh([], 0.1).length === 0,
      'Benjamini–Hochberg: i 15 p dell\'articolo del 1995, a q = 0,05 passano i primi 4, in qualunque ordine');
  }

  console.log('schemi: gli elementi dalle impronte');
  const scope = fps(24, (fp, i) => {
    fp.harness.H3.value.tools = i % 2 ? { github: 12, jira: 3 } : { github: 12 };
    fp.harness.H1.value.models = { ['lead:' + ['claude-opus-5-5', 'claude-sonnet-5', 'claude-haiku-5'][i % 3]]: 30, 'verifier:claude-sonnet-5': 4 };
    fp.harness.H1.value.effort = { lead: i % 2 ? 'high' : 'low' };
    fp.prompt.P2.value = { chars: 100 * (i + 1), tokens: 25 * (i + 1) };
    // K7: la parte fissa e la memoria della prima chiamata del capo (C11), e la media su tutti gli agenti (C1) che non è più un elemento
    Object.assign(fp.context.C11.value, { fixed0: 10000 + 500 * i, memory0: 1000 + 10 * i, fixedGrowth: 100 * i });
    fp.context.C1.value.mean = 9000 + 700 * i;
    fp.prompt.P3.value = { headings: i % 4 ? 0 : 2, lists: 5, fences: 1, refs: 2 };
    fp.prompt.P9.value = 'aaaaaaaaaaaaa' + String(100 + i);
    // H5 letto dalle impostazioni: misurato (sessione recente) nelle pari, stimato (dopo 24 ore) nelle dispari
    fp.harness.H5.label = i % 2 ? 'estimated' : 'measured';
    fp.harness.H5.value.agents = i % 4 === 0 ? ['verifier'] : ['reviewer'];
    fp.loop.L3.value.roles.verifier = i % 3 ? 1 : 0;
    fp.prompt.P4 = i % 5 ? fp.prompt.P4 : { value: null, label: null, reason: 'too-short' };
  });
  const mx = P.elementsOf(scope);
  const E = new Map(mx.elements.map(e => [e.key, e]));
  const known = e => [...e.vals].filter(v => v >= 0).length;
  ok(E.has('H3.servers|jira') && E.has('H3.servers|github') && ['claude-opus-5-5', 'claude-sonnet-5', 'claude-haiku-5'].every(m => E.has('H1.lead|' + m)) && E.has('H1.effort=high') && !E.has('H1.effort=low') && E.get('H1.effort=high').params.other === 'low',
    'elementi: un insieme dà un elemento per nome; un elenco chiuso uno contro gli altri, con due soli valori una riga sola (effort high contro low)');
  const p2 = E.get('P2.chars>med');
  ok(p2 && p2.params.median === 1250 && [...p2.vals].filter(v => v === 1).length === 12 && E.get('P3.headings>0') && [...E.get('P3.headings>0').vals].filter(v => v === 1).length === 6,
    `elementi: una misura si divide alla mediana dell'ambito (P2 ${p2 && p2.params.median} caratteri, la soglia si scrive); un conteggio è > 0 contro 0`);
  ok(known(E.get('H5.agents|reviewer')) === 12 && [...E.get('H5.agents|reviewer').vals].every((v, i) => (i % 2 ? v === -1 : v >= 0)) && known(E.get('P4.flag')) === 24 - 5 && E.get('P4.flag').lab === 2,
    'elementi: le impostazioni lette dopo 24 ore (stimate) sono sconosciute, non assenti; una parte che manca esce dalla riga; una stima di metodo (P4) resta, etichettata stimata');
  // K7 (regola 5): la grandezza della preparazione del contesto è C11.fixed0 e C11.memory0, divisi alla mediana e stimati;
  // C1.mean e C1.max non sono più elementi (sono andamento, CMP-STAT-26), né altro di C11
  const f0 = E.get('C11.fixed0>med'), m0 = E.get('C11.memory0>med');
  ok(f0 && m0 && f0.params.median === 15750 && f0.params.approx && m0.params.median === 1115 && f0.group === 'setup' && f0.lab === 2 && [...f0.vals].filter(v => v === 1).length === 12 &&
    !mx.elements.some(e => /^C1\./.test(e.src) || (/^C11\./.test(e.src) && !['C11.fixed0', 'C11.memory0'].includes(e.src))) &&
    i18n.withLang('it', () => P.elementName(f0)) === 'parte fissa alla prima chiamata oltre ≈16.000 token (la mediana qui)',
    `elementi: la parte fissa e la memoria all'inizio (C11) si dividono alla mediana, stimate; C1 no (${f0 && f0.params.median}, ${f0 && i18n.withLang('it', () => P.elementName(f0))})`);
  const vd = E.get('L3.verifier.defined'), vb = E.get('L3.verifier');
  ok(vd && vb && vd.group === 'setup' && vb.group === 'during' && [...vd.vals].every((v, i) => (i % 4 === 0 ? v >= 0 : v === -1)) && [...vb.vals].every((v, i) => (i % 4 === 0 ? v === -1 : v >= 0)),
    'elementi: il verificatore lanciato è preparazione dove la sessione ha un agente verificatore definito (H5), altrove va nel gruppo «durante la sessione»');
  ok(!mx.elements.some(e => /^(P9|H8\.version|C2\.hash|H3\.toolList|H4\.commands|H5\.file|P1|P6|P7|P8|P10|L2|L5|L6|L7|C4|C5|C7|C8|C9|C10|H10|H2\.last|H4\.ran)/.test(e.src)) && mx.versions.some(v => v.fam === 'P9'),
    'elementi: gli hash, la versione di Claude Code e l\'andamento (P1, P6–P8, P10, L2, L5–L7, C4, C5, C7–C10, H10…) non sono mai elementi; gli hash vanno solo al prima e dopo');
  const hid = P.elementsOf(scope, { hideFirst: true });
  ok(!hid.elements.some(e => /^P[2-5]/.test(e.src)) && !hid.versions.some(v => v.fam === 'P9') && hid.elements.length === mx.elements.length - mx.elements.filter(e => /^P[2-5]/.test(e.src)).length,
    'elementi: dentro un tipo «stessa prima richiesta» le parti della prima richiesta (P2–P5, P9) non ci sono');
  const groups = new Set(mx.elements.map(e => e.group)), layers = new Set(mx.elements.map(e => e.layer));
  ok(groups.has('during') && groups.has('setup') && LAYERS.every(l => layers.has(l)) && mx.elements.filter(e => e.group === 'during').every(e => /^(L3\.(verifier|count|parallel|teams)|L4\.board|C3\.by|C6)/.test(e.src)),
    'elementi: il gruppo «durante la sessione» ha solo verificatore, sottoagenti, due insieme, squadra, lista, skill usata, compattazione');

  console.log('schemi: le coppie escluse, i p delle celle, la famiglia della correzione');
  {
    const snap = [['P1,P6,P7,P8,P10', 'O4'], ['L2', 'O4,O5,O3'], ['L4.board,L4.ticked', 'O1'], ['H6.available.test,H6.ran', 'O2'], ['L5.fixCycles', 'O5,O9'], ['C6,C7', 'O3']];
    ok(j(P.EXCLUDED.map(([a, b]) => [a.join(), b.join()])) === j(snap), 'coppie escluse: la tabella è quella dello statistico (regola 1.7), scritta qui');
    const R = rng(4242), n = 60;
    const srcs = ['C6', 'H6.available.test', 'P6', 'L2.actions', 'L4.board', 'L5.fixCycles', 'C7.max', 'H3.servers.github'];
    const m = matrix(n, srcs.map((s, k) => ({ key: 'x' + k, src: s, vals: coin(R, n), layer: LAYERS[k % 4] })), noise(R, n));
    const res = P.analyse(m);
    const has = (src, o) => res.cells.some(c => res.rows.find(r => r.key === c.row).members.some(x => x.src === src) && c.outcome === o);
    const bad = [['C6', 'O3.active'], ['C6', 'O3.cost'], ['H6.available.test', 'O2'], ['P6', 'O4'], ['L2.actions', 'O4'], ['L2.actions', 'O5'], ['L2.actions', 'O3.active'], ['L2.actions', 'O3.cost'], ['L5.fixCycles', 'O5'], ['L5.fixCycles', 'O9'], ['C7.max', 'O3.active'], ['C7.max', 'O3.cost']];
    ok(!bad.some(([s, o]) => has(s, o)) && has('C6', 'O2') && has('H6.available.test', 'O8') && has('H3.servers.github', 'O3.cost') && res.excluded === bad.length && res.m === srcs.length * 8 - bad.length,
      `coppie escluse: nessuna delle ${bad.length} compare; le altre coppie degli stessi elementi sì (m = ${res.m})`);
    // i p delle celle sono quelli esatti, ricalcolati qui dai due gruppi
    let worst = 0;
    for (const c of res.cells) {
      const r = res.rows.find(x => x.key === c.row), el = m.elements.find(e => e.key === r.members[0].key), o = m.outcomes.find(x => x.id === c.outcome);
      const A = [], B = [];
      for (let i = 0; i < n; i++) if (!Number.isNaN(o.vals[i])) (el.vals[i] ? A : B).push(o.vals[i]);
      // i tassi: il più grande tra il p sui valori e quello su log1p (CMP-PATTERNS-2)
      const lp = v => v.map(Math.log1p);
      const p = o.type === 'prop' ? X.fisherP(A.reduce((s, v) => s + v, 0), A.length, B.reduce((s, v) => s + v, 0), B.length)
        : o.type === 'rate' ? Math.max(X.meanDiff(A, B, { t: true }).p, X.meanDiff(lp(A), lp(B), { t: true }).p) : X.meanDiff(A, B, { t: true }).p;
      worst = Math.max(worst, Math.abs(p - c.p));
    }
    const rc = res.cells.find(c => c.type === 'rate');
    ok(worst < 1e-12 && res.cells.some(c => c.type === 'prop') && res.cells.some(c => c.type === 'log') && rc, `celle: i p sono Fisher esatto (proporzioni) e t di Welch (medie, logaritmi; per i tassi il più grande tra valori e log1p), non l'approssimazione normale (scarto massimo ${worst})`);
    const pass = X.bh(res.cells.map(c => c.p), P.Q);
    ok(res.cells.every((c, i) => c.bh === pass[i]) && new Set(res.cells.map(c => res.rows.find(r => r.key === c.row).layers[0])).size === 4,
      'correzione: Benjamini–Hochberg a q = 0,10 su tutte le celle della vista, dei quattro livelli insieme');
  }
  // la correzione non dipende dall'interruttore dei livelli: una riga forte in un livello cambia i gradini di un altro
  {
    const R = rng(77), n = 80;
    const els = [], outs = noise(R, n);
    for (let k = 0; k < 12; k++) els.push({ key: 'h' + k, vals: coin(R, n), layer: k < 6 ? 'harness' : 'prompt' });
    // un effetto netto su O2 nel livello harness
    els[0].vals = Array.from({ length: n }, (_, i) => (i % 2));
    outs[0] = Float64Array.from({ length: n }, (_, i) => (i % 2 ? (R.rnd() < 0.9 ? 1 : 0) : (R.rnd() < 0.15 ? 1 : 0)));
    const res = P.analyse(matrix(n, els, outs));
    const only = c => res.rows.find(r => r.key === c.row).layers.includes('prompt');
    const sub = res.cells.filter(only), passSub = X.bh(sub.map(c => c.p), P.Q);
    const d = P.describe(res, { scope: 'kind', id: 'abcdefabcdefabcd', rev: 3 });
    ok(res.m === res.cells.length && d.m === res.m && sub.length < res.m && res.cells.some(c => c.tier === 'stands' && c.row === 'h0'),
      `correzione: m = ${res.m} conta le celle di tutti i livelli; la vista non ha un parametro per livello (l'interruttore è solo della pagina) e la famiglia è sempre intera`);
    ok(P.validate({ kind: 'abcdefabcdefabcd', layer: 'prompt' }).ok && !('layer' in P.validate({ kind: 'abcdefabcdefabcd', layer: 'prompt' }).q) && sub.every((c, i) => typeof passSub[i] === 'boolean'),
      'correzione: un livello chiesto all\'API non entra nella richiesta (validate lo ignora)');
  }

  console.log('schemi: simulazioni con il seme (ipotesi nulla, effetti piantati)');
  {
    // ipotesi nulla: 30 elementi × 8 esiti, n = 60; la vista mostra una riga che spicca nel ~10% dei casi (q), non nel 22%
    const R = rng(20261210), reps = 150;
    let anyStand = 0, chance = 0, m = 0;
    for (let k = 0; k < reps; k++) {
      const res = P.analyse(simKind(R, 60, 30));
      m += res.m;
      if (res.cells.some(c => c.tier === 'stands')) anyStand++;
      chance += res.cells.filter(c => c.tier === 'chance').length;
    }
    const rate = anyStand / reps;
    ok(rate <= 0.2 && chance / reps > 5 && chance / reps < 20, `nulla: ${reps} viste di puro rumore (n = 60, m medio ${(m / reps).toFixed(0)}): almeno una riga «spicca» nel ${(100 * rate).toFixed(0)}% (q = 10%; con p approssimati era il 22%); «potrebbe essere il caso» ${(chance / reps).toFixed(1)} righe per vista`);
    // effetti piantati grandi (×1,6), n = 120: la vista ne trova la maggior parte
    const planted = [{ e: 0, o: 0, size: 1.4 }, { e: 4, o: 1, size: -1.2 }, { e: 8, o: 2, size: -0.7 }, { e: 12, o: 6, size: -0.6 }].map(f => ({ ...f, size: f.size * 1.6 }));
    const reps2 = 30;
    let found = 0, falseRows = 0, rows = 0;
    for (let k = 0; k < reps2; k++) {
      const res = P.analyse(simKind(R, 120, 30, planted));
      const st = res.cells.filter(c => c.tier === 'stands');
      const isTrue = c => planted.some(f => c.row === 'E' + f.e && c.outcome === P.OUTCOMES[f.o].id);
      found += st.filter(isTrue).length; falseRows += st.filter(c => !isTrue(c)).length; rows += st.length;
    }
    ok(found / reps2 >= 2.5, `piantati: 4 effetti grandi, n = 120: ne spiccano ${(found / reps2).toFixed(2)} su 4 per vista (lo statistico: 3,17); righe in più ${(falseRows / reps2).toFixed(2)} (elementi correlati, CMP-STAT-13)`);
  }

  console.log('schemi: le soglie di MIN_N (CMP-PATTERNS-1)');
  {
    // 9 sessioni da una parte: rifiutato, e il piede lo conta; 10: accettato. Una vista per soglia
    const R = rng(1010), n = 40, MIN = X.MIN_N;
    // per elemento: 9 sessioni con → non è una riga, va nel piede; 10 → una riga
    const e = P.analyse(matrix(n, [{ key: 'nine', vals: Array.from({ length: n }, (_, i) => (i % 4 === 0 && i < 4 * (MIN - 1) ? 1 : 0)) }, { key: 'ten', vals: Array.from({ length: n }, (_, i) => (i % 4 === 1 ? 1 : 0)) }], noise(R, n)));
    const dE = i18n.withLang('it', () => P.describe(e, {}));
    ok(MIN === 10 && !e.rows.some(r => r.key === 'nine') && e.rows.some(r => r.key === 'ten') && e.few.elements === 1 && dE.foot.some(x => /^Dati insufficienti: 1 elemento è presente, o assente, in meno di 10 sessioni/.test(x)),
      'soglie: un elemento in 9 sessioni non è una riga e il piede lo conta; in 10 sì (per elemento)');
    // per cella: l'esito conosciuto in 9 sessioni con l'elemento → nessuna cella, il piede lo conta; in 10 → la cella
    const half = Array.from({ length: n }, (_, i) => (i % 2));
    const outs = noise(R, n);
    let seen = 0; outs[0] = outs[0].map((v, i) => (half[i] && ++seen > MIN - 1 ? NaN : v)); // O2: 9 con, 20 senza
    seen = 0; outs[1] = outs[1].map((v, i) => (half[i] && ++seen > MIN ? NaN : v));     // O8: 10 con, 20 senza
    const c = P.analyse(matrix(n, [{ key: 'half', vals: half }], outs));
    const dC = i18n.withLang('it', () => P.describe(c, {}));
    ok(!c.cells.some(x => x.outcome === 'O2') && c.cells.some(x => x.outcome === 'O8' && x.nA === MIN) && c.few.cells === 1 && dC.foot.some(x => /^1 confronto lasciato fuori: per quell'esito meno di 10 sessioni da una parte/.test(x)),
      'soglie: un esito conosciuto in 9 sessioni da una parte non dà una cella e il piede lo conta; in 10 sì (per cella)');
    // prima e dopo: 9 sessioni dopo un esito → «dati insufficienti (prima x, dopo 9)»; 10 → i due valori
    const m2 = 50, step = Array.from({ length: m2 }, (_, i) => (i >= 30 ? 1 : 0));
    const o2 = noise(R, m2);
    let after = 0; o2[0] = o2[0].map((v, i) => (i >= 30 && ++after > MIN - 1 ? NaN : v));
    after = 0; o2[1] = o2[1].map((v, i) => (i >= 30 && ++after > MIN ? NaN : v));
    const b = P.analyse(matrix(m2, [{ key: 'switch', vals: step }], o2));
    const tm = b.times.find(x => x.row === 'switch');
    const lines = tm && i18n.withLang('it', () => P.describe(b, {})).times[0].outcomes;
    ok(tm && tm.outcomes.find(x => x.outcome === 'O2').few === true && tm.outcomes.find(x => x.outcome === 'O2').nAfter === MIN - 1 && !tm.outcomes.find(x => x.outcome === 'O8').few && lines.some(x => /dati insufficienti \(prima 30, dopo 9\)/.test(x)),
      `soglie: prima e dopo con 9 sessioni dopo → «dati insufficienti (prima 30, dopo 9)»; con 10 i due valori (${lines && lines[0]})`);
    // il taglio: 9 sessioni dopo non fanno un «cambiato una volta», 10 sì
    const tail = k => Array.from({ length: m2 }, (_, i) => (i >= m2 - k || i === 5 ? 1 : 0));
    const t9 = P.analyse(matrix(m2, [{ key: 'tail', vals: tail(MIN - 1) }], noise(R, m2))), t10 = P.analyse(matrix(m2, [{ key: 'tail', vals: tail(MIN) }], noise(R, m2)));
    ok(t9.rows.some(r => r.key === 'tail') && !t9.times.length && t10.times.length === 1 && t10.times[0].nAfter === MIN,
      'soglie: un elemento che compare solo nelle ultime 9 sessioni (più una a caso) non è «cambiato una volta»; nelle ultime 10 sì (il taglio)');
  }

  console.log('schemi: i tassi storti (CMP-PATTERNS-2)');
  {
    // ipotesi nulla con i tassi ogni 100 azioni lognormali (sigma 0,8), n = 80, 30 elementi: la vista resta vicina a q
    const R = rng(2027), reps = 300, n = 80;
    let any = 0, anyRate = 0;
    for (let k = 0; k < reps; k++) {
      const mx = simKind(R, n, 30);
      for (const o of [2, 3]) mx.outcomes[o].vals = Float64Array.from({ length: n }, () => Math.exp(Math.log(5) + 0.8 * R.norm()));
      const res = P.analyse(mx);
      if (res.cells.some(c => c.tier === 'stands')) any++;
      if (res.cells.some(c => c.tier === 'stands' && c.type === 'rate')) anyRate++;
    }
    const rate = any / reps, se = Math.sqrt(P.Q * (1 - P.Q) / reps);
    ok(rate <= P.Q + 2 * se, `tassi: ${reps} viste nulle con tassi lognormali (sigma 0,8, n = 80): almeno una riga «spicca» nel ${(100 * rate).toFixed(1)}% (q + 2 SE = ${(100 * (P.Q + 2 * se)).toFixed(1)}%), da un tasso nel ${(100 * anyRate / reps).toFixed(1)}%`);
  }

  console.log('schemi: gli elementi che vanno insieme');
  {
    const R = rng(99), n = 60;
    const A = Array.from({ length: n }, (_, i) => (i % 2));
    const B = A.slice(); B[3] ^= 1; B[10] ^= 1;          // come A, salvo due sessioni
    const C = A.map(v => 1 - v);                          // il contrario di A
    const Dn = A.map((v, i) => (v && i % 4 === 1 ? 1 : 0)); // solo dove c'è A: la metà
    const Ef = A.map((v, i) => (i % 5 === 0 ? 1 - v : v)); // come A nell'80%
    const res = P.analyse(matrix(n, [{ key: 'a', vals: A }, { key: 'b', vals: B }, { key: 'c', vals: C }, { key: 'd', vals: Dn }, { key: 'e', vals: Ef }, { key: 'z', vals: coin(R, n) }], noise(R, n)));
    const abc = res.rows.find(r => r.members.length === 3);
    const dRow = res.rows.find(r => r.key === 'd'), eRow = res.rows.find(r => r.key === 'e');
    ok(abc && j(abc.members.map(m => m.key).sort()) === j(['a', 'b', 'c']) && abc.members.find(m => m.key === 'c').flip === 1 && abc.members.find(m => m.key === 'b').flip === 0 && abc.differ.n === 2 && abc.differ.of === n && res.rows.length === 4,
      'insieme: accordo >= 90% e phi >= 0,6 (o il contrario) → una riga sola, che conta una volta; il contrario entra come «senza»; «differiscono in 2 sessioni su 60»');
    ok(dRow && dRow.notes.some(x => x.type === 'nested' && x.with === abc.key) && eRow && eRow.notes.some(x => x.type === 'often' && x.with === abc.key && near(x.share, 0.8, 1e-9)) && !res.rows.find(r => r.key === 'z').notes.length,
      'insieme: «quasi sempre insieme a» per un elemento annidato; «spesso insieme a (nell\'80% delle sessioni)» per |phi| >= 0,5; niente per uno indipendente');
    const d = i18n.withLang('it', () => P.describe(res, {}));
    const row = d.outcomes.flatMap(o => [...o.rows, ...o.folded]).find(r => r.key === abc.key);
    ok(row && /senza/.test(row.element) && /2 sessioni su 60/.test(row.merged), `insieme: la riga unita si legge (${row && row.element} · ${row && row.merged})`);
  }

  console.log('schemi: nel tempo');
  {
    // CMP-STAT-16: un elemento raro e a caso (8% di 200 sessioni) non è «cambiato una volta nel tempo»
    const R0 = rng(16), n0 = 200;
    let called = 0, views = 0;
    for (let k = 0; k < 60; k++) {
      const vals = coin(R0, n0, 0.08);
      if (vals.filter(Boolean).length < 10) continue; // sotto MIN_N non entra nemmeno
      views++;
      const res = P.analyse(matrix(n0, [{ key: 'rare', vals }, { key: 'r', vals: coin(R0, n0) }], noise(R0, n0)));
      if (res.times.length) called++;
    }
    ok(views > 20 && called === 0, `tempo: un elemento raro a caso (8% di 200 sessioni) non è mai «cambiato una volta» (${called} di ${views} viste; prima della correzione il 14%) (CMP-STAT-16)`);
  }
  {
    const R = rng(5), n = 50;
    const step = Array.from({ length: n }, (_, i) => (i < 25 ? 0 : 1)); step[7] = 1; // cambiato una volta (un fuori posto)
    const res = P.analyse(matrix(n, [{ key: 'new-server', vals: step, layer: 'harness' }, { key: 'r', vals: coin(R, n) }], noise(R, n)));
    const tm = res.times.find(x => x.row === 'new-server');
    ok(tm && tm.nBefore === 25 && tm.nAfter === 25 && tm.after === 1 && res.cells.filter(c => c.row === 'new-server').every(c => c.tier === 'time') && res.cells.filter(c => c.row === 'new-server').length === 8 && res.m === res.cells.length,
      'tempo: un elemento cambiato una volta sola esce dai gradini (un prima e dopo) ma resta nel conto dei confronti');
    ok(P.stepOf(Int8Array.from(coin(rng(1), 60))) === null && P.bestStep([0, 0, 1, 1]).mism === 0 && P.stepOf(Int8Array.from([0, 0, 0, 1, 1, 1])).at === 3,
      'tempo: un elemento a caso non è «cambiato una volta»; il taglio migliore si trova');
    // le versioni dalle impronte: Claude Code e un file di memoria cambiati una volta; una prima richiesta diversa ogni volta no
    const list = fps(30, (fp, i) => {
      fp.harness.H8.value.version = i < 15 ? '2.1.330' : '2.1.335';
      fp.context.C2.value[0].hash = i < 12 ? 'ccccccccccccccc1' : 'ccccccccccccccc7';
      fp.prompt.P9.value = (0x1000000000000 + i * 7919).toString(16).padStart(16, '0');
      fp.outcomes.O2.value = i % 3 ? 'yes' : 'no';
    });
    const r2 = P.analyse(P.elementsOf(list));
    const vh = r2.versions.find(v => v.fam === 'H8.version'), vc = r2.versions.find(v => v.fam === 'C2.hash');
    ok(vh && vh.nBefore === 15 && vh.show.before === '2.1.330' && vh.show.after === '2.1.335' && vc && vc.name === 'CLAUDE.md' && vc.nBefore === 12 && !r2.versions.some(v => v.fam === 'P9'),
      'tempo: la versione di Claude Code e un file di memoria cambiati una volta diventano un prima e dopo; una prima richiesta diversa ogni volta no');
    const d = i18n.withLang('it', () => P.describe(r2, { scope: 'project', id: '0123456789abcdef' }));
    const txt = j(d);
    ok(/2\.1\.330 → 2\.1\.335/.test(txt) && /CLAUDE\.md: versione nuova/.test(txt) && /prima e dopo, non un confronto/.test(txt) && !txt.includes('ccccccccccccccc'),
      'tempo: «versione di Claude Code: 2.1.330 → 2.1.335», «file di memoria CLAUDE.md: versione nuova», mai l\'hash');
  }

  console.log('schemi: mai un elemento con il suo contrario (CMP-UX-9)');
  {
    const R = rng(9);
    const list = fps(40, (fp, i) => { const opus = R.rnd() < 0.5; fp.harness.H1.value.models = { ['lead:' + (opus ? 'claude-opus-5-5' : 'claude-sonnet-5')]: 30 }; fp.loop.L3.value.roles.verifier = opus ? (R.rnd() < 0.8 ? 1 : 0) : (R.rnd() < 0.2 ? 1 : 0); fp.harness.H5.label = 'measured'; });
    const mx = P.elementsOf(list);
    const lead = mx.elements.filter(e => e.fam === 'H1.lead');
    const res = P.analyse(mx);
    const txt = j(i18n.withLang('it', () => P.describe(res, {})));
    const en = j(i18n.withLang('en', () => P.describe(res, {})));
    ok(lead.length === 1 && lead[0].params.other && /modello del capo: claude-[a-z0-9-]+ \(contro claude-[a-z0-9-]+\)/.test(txt) && /lead model: claude-[a-z0-9-]+ \(vs claude-[a-z0-9-]+\)/.test(en) && !/senza modello del capo|without lead model|differiscono solo in 0/.test(txt + en),
      `contrario: due soli modelli del capo → una riga «modello del capo: a (contro b)», mai «a + senza b» (${(txt.match(/modello del capo: [^"]*/) || [''])[0]})`);
    // due elementi della stessa famiglia, uno il contrario dell'altro (un enum con tre valori dove il terzo è raro): né uniti né in nota
    const n = 60, A = Array.from({ length: n }, (_, i) => (i % 2)), B = A.map((v, i) => (i === 5 ? 0 : 1 - v));
    const r2 = P.analyse(matrix(n, [{ key: 'F=a', fam: 'F', vals: A }, { key: 'F=b', fam: 'F', vals: B }, { key: 'G', fam: 'G', vals: A.map(v => 1 - v) }], noise(R, n)));
    const ra = r2.rows.find(r => r.members.some(m => m.key === 'F=a')), rb = r2.rows.find(r => r.members.some(m => m.key === 'F=b'));
    ok(ra !== rb && !ra.members.some(m => m.fam === 'F' && m.key !== 'F=a') && !ra.notes.some(x => x.with === rb.key) && !rb.notes.some(x => x.with === ra.key),
      'contrario: due valori della stessa famiglia che si escludono non diventano una riga sola né «spesso al posto di»; con un\'altra famiglia sì');
  }

  console.log('schemi: un valore raro in un elenco chiuso (CMP-PATTERNS-4)');
  {
    const R = rng(44);
    const models = i => ([1, 14, 27].includes(i) ? 'claude-haiku-5' : i % 2 ? 'claude-sonnet-5' : 'claude-opus-5-5'); // haiku in 3 sessioni su 40
    const list = fps(40, (fp, i) => { fp.harness.H1.value.models = { ['lead:' + models(i)]: 30 }; fp.harness.H1.value.effort = { lead: i % 17 === 3 ? 'max' : i % 2 ? 'high' : 'low' }; fp.outcomes.O2.value = R.rnd() < 0.5 ? 'yes' : 'no'; });
    const mx = P.elementsOf(list);
    const lead = mx.elements.filter(e => e.fam === 'H1.lead'), effort = mx.elements.filter(e => e.fam === 'H1.effort');
    const res = P.analyse(mx);
    const d = i18n.withLang('it', () => P.describe(res, {})), en = i18n.withLang('en', () => P.describe(res, {}));
    const cellsOf = f => res.cells.filter(c => res.rows.find(r => r.key === c.row).members.some(m => m.fam === f));
    const hk = [...lead[0].vals].filter((v, i) => models(i) === 'claude-haiku-5' && v === -1).length;
    ok(lead.length === 1 && lead[0].params.name === 'claude-opus-5-5' && lead[0].params.other === 'claude-sonnet-5' && hk === 3 && res.rows.filter(r => r.members.some(m => m.fam === 'H1.lead')).length === 1 && cellsOf('H1.lead').length <= P.OUTCOMES.length,
      `raro: opus 20, sonnet 17, haiku 3 → una riga «modello del capo: claude-opus-5-5 (contro claude-sonnet-5)», le 3 sessioni con haiku sconosciute, contata una volta in m (${cellsOf('H1.lead').length} celle)`);
    ok(effort.length === 1 && effort[0].params.value === 'high' && effort[0].params.other === 'low' && d.foot.some(x => x === 'modello del capo: 3 sessioni con un valore raro lasciate fuori (meno di 10 sessioni per valore).') && en.foot.some(x => x === 'model of the lead: 3 sessions with a rare value left out (fewer than 10 sessions per value).') && d.foot.some(x => /^effort del capo: \d sessioni? con un valore raro/.test(x)),
      `raro: anche un elenco chiuso (effort low/high, max raro) dà una riga; il piede conta le sessioni lasciate fuori (${d.foot.find(x => /valore raro/.test(x))})`);
    // tre valori comuni: uno contro gli altri, come prima
    const three = P.elementsOf(fps(45, (fp, i) => { fp.harness.H1.value.models = { ['lead:' + ['claude-opus-5-5', 'claude-sonnet-5', 'claude-haiku-5'][i % 3]]: 30 }; }));
    ok(three.elements.filter(e => e.fam === 'H1.lead').length === 3 && !three.rare.length, 'raro: con tre valori comuni resta uno contro gli altri, niente piede');
  }

  console.log('schemi: il tipo, la rev, il progetto, dati insufficienti');
  {
    const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
    const history = { store, keys: { canonical: k => k, allKeys: k => [k] } };
    const kinds = new KM.Kinds({ history, secret: 'prova-k5', cacheMs: 0 });
    const pat = new P.Patterns({ history, kinds });
    const K = '0123456789abcdef', p9 = 'aaaaaaaaaaaaaaa1';
    const R = rng(3);
    const put = (list, proj = K) => list.forEach(s => store.collection('fingerprints').put({ _id: s.sid, project: proj, t: s.t, ...CS.toDoc(s.fp, { at: s.t + 1000 }) }));
    put(fps(19, (fp, i) => { fp.prompt.P9.value = p9; fp.loop.L3.value.roles.verifier = i % 2; fp.outcomes.O2.value = R.rnd() < 0.5 ? 'yes' : 'no'; }));
    const auto = kinds.kinds().find(k => k.n === 19);
    const few = await pat.view({ kind: auto.id });
    const fewIt = i18n.withLang('it', () => P.describe(P.analyse(P.elementsOf([])), {})).head.join(' ');
    ok(few.status === 200 && few.body.enough === false && few.body.n === 19 && few.body.result.outcomes.length === 0 && /ne servono 20/.test(fewIt),
      `tipo: 19 impronte → «dati insufficienti per gli schemi (ne servono 20)», nessuna riga (${few.body.result.head.slice(-1)[0]})`);
    put(fps(11, (fp, i) => { fp.prompt.P9.value = p9; fp.loop.L3.value.roles.verifier = i % 2; fp.outcomes.O2.value = R.rnd() < 0.5 ? 'yes' : 'no'; }, { t0: T0 + 40 * DAY }).map(s => ({ ...s, sid: s.sid + 'b' })));
    const v1 = await pat.view({ kind: auto.id });
    ok(v1.status === 200 && v1.body.enough && v1.body.scope.scope === 'kind' && v1.body.scope.id === auto.id && v1.body.scope.rev === 0 && v1.body.scope.hideFirst === true && v1.body.result.m > 0 && v1.body.changed === null,
      `tipo: 30 impronte → la vista, con (kindId, rev) = (${auto.id.slice(0, 4)}…, ${v1.body.scope.rev}); dentro un tipo «stessa prima richiesta» la prima richiesta è nascosta`);
    // lo stesso tipo, poi diviso: la rev sale e la vista dice che i gruppi sono cambiati
    const same = await pat.view({ kind: auto.id, rev: 0 });
    const sp = kinds.apply({ op: 'split', kind: auto.id, sessions: ['k5-s000', 'k5-s001'] });
    const after = await pat.view({ kind: auto.id, rev: 0 });
    ok(same.body.changed === false && sp.ok && after.status === 200 && after.body.changed === true && after.body.scope.rev > 0 && after.body.n === 28,
      `tipo: con la rev vista prima → «i gruppi sono cambiati da allora» dopo una divisione (rev ${after.body.scope.rev}, ${after.body.n} impronte)`);
    const other = kinds.kinds().find(k => k.id !== auto.id);
    const mg = kinds.apply({ op: 'merge', kinds: [auto.id, other.id] });
    const gone = await pat.view({ kind: auto.id, rev: after.body.scope.rev });
    ok(mg.ok && gone.status === 404 && gone.body.reason === 'merged' && gone.body.mergedInto === mg.id, 'tipo: un tipo unito a un altro → 404 «merged», con il tipo dove è finito');
    const pr = await pat.view({ project: K });
    const pr2 = await pat.view({ project: K, n: pr.body.scope.n, last: pr.body.scope.lastT });
    const pr3 = await pat.view({ project: K, n: pr.body.scope.n - 1 });
    const prIt = i18n.withLang('it', () => P.describe(P.analyse(P.elementsOf(P.load(pat.ctx, { project: K }).sessions)), { scope: 'project' }));
    ok(pr.status === 200 && pr.body.scope.scope === 'project' && pr.body.n === 30 && pr.body.scope.hideFirst === false && /Tipi di lavoro diversi mescolati/.test(prIt.head[0]) && pr2.body.changed === false && pr3.body.changed === true,
      'progetto: un ambito con l\'avviso «tipi di lavoro diversi mescolati»; con n e l\'ultima sessione viste prima dice se ci sono sessioni nuove');
    const unk = await pat.view({ kind: 'fedcba9876543210' }), unp = await pat.view({ project: 'fedcba9876543210' });
    ok(unk.status === 404 && unk.body.reason === 'kind' && unp.status === 404 && unp.body.reason === 'project', 'ambito: un tipo o un progetto sconosciuti → 404 con un codice');
    // la cache: la stessa vista non si ricalcola; due richieste insieme aspettano lo stesso calcolo
    let calls = 0;
    const pat2 = new P.Patterns({ history, kinds });
    const origCompute = pat2.compute.bind(pat2);
    pat2.compute = sc => { if (!pat2.cache.has(sc.key) && !pat2.inflight.has(sc.key)) calls++; return origCompute(sc); };
    await Promise.all([pat2.view({ project: K }), pat2.view({ project: K })]);
    await pat2.view({ project: K });
    ok(calls === 1 && pat2.cache.size === 1, `cache: tre richieste della stessa vista (due insieme) → un calcolo solo (${calls}); niente nello storico`);
    ok(!Object.keys(COLLECTIONS).some(k => /pattern|schem/i.test(k)) && store.collection('fingerprints').count({}) === 30, 'niente di nuovo si salva: gli schemi non hanno una collezione, le impronte restano quelle');
  }

  console.log('schemi: le parole');
  {
    const R = rng(11);
    const planted = [{ e: 0, o: 0, size: 2.2 }, { e: 4, o: 1, size: -2 }, { e: 8, o: 6, size: -1 }];
    const results = [P.analyse(simKind(R, 120, 30, planted)), P.analyse(simKind(R, 40, 30)), P.analyse(simKind(R, 12, 30))];
    const list = fps(30, (fp, i) => { fp.harness.H8.value.version = i < 15 ? '2.1.330' : '2.1.335'; fp.loop.L3.value.roles.verifier = i % 2; fp.harness.H5.label = 'measured'; fp.harness.H3.value.tools = i % 3 ? { github: 2 } : { github: 2, jira: 1 }; });
    results.push(P.analyse(P.elementsOf(list)));
    const hashes = [...hashesOf(list.map(s => s.fp))];
    const bad = [], rel = [], leaks = [];
    let n = 0, emptySentence = 0, stands = 0;
    for (const lang of ['it', 'en']) {
      i18n.withLang(lang, () => {
        for (const res of results) for (const sc of [{ scope: 'kind', id: 'abcdefabcdefabcd', rev: 2 }, { scope: 'project', id: '0123456789abcdef' }]) {
          const d = P.describe(res, sc);
          const s = strings(d).filter(x => !/^[0-9a-f]{16}$/.test(x) && x.length > 3);
          n += s.length;
          for (const x of s) { if (FORBIDDEN.test(x)) bad.push(x); if (RELATIVE.test(x)) rel.push(x); }
          for (const h of hashes) if (j(d).includes(h)) leaks.push(h);
          if (d.enough && !d.stands && d.head.some(x => /Niente spicca ancora|Nothing stands out yet/.test(x))) emptySentence++;
          if (d.stands) stands++;
        }
      });
    }
    ok(n > 1000 && !bad.length && !rel.length, `parole: ${n} frasi in due lingue, nessuna con causa/meglio/significativo/causes/better/significant, nessun «% in meno» (${j(bad.slice(0, 2))} ${j(rel.slice(0, 2))})`);
    ok(!leaks.length && emptySentence > 0 && stands > 0, `parole: nessun hash delle impronte in uscita (${leaks.length}); il gradino «spicca» vuoto ha la sua frase (${emptySentence} viste) (CMP-STAT-15)`);
    const d = i18n.withLang('en', () => P.describe(results[0], { scope: 'kind', id: 'abcdefabcdefabcd', rev: 2 }));
    const st = d.outcomes.flatMap(o => o.rows).find(r => r.tier === 'stands');
    const ch = d.outcomes.flatMap(o => o.rows).find(r => r.tier === 'chance');
    ok(st && /^stands out even allowing for the \d+ comparisons: associated, not proven; an experiment can test it$/.test(st.tierText) && st.tierTag === 'stands out' && /with: .* · without: /.test(st.values) && /\(95% .* … .*\)/.test(st.diff) && /^\d+ sessions? with · \d+ without$/.test(st.n) && j(st.lead) === j({ element: st.key, outcome: st.outcome, kindId: 'abcdefabcdefabcd', rev: 2 }),
      `parole: una riga dice i due gruppi, la differenza con l'intervallo, le sessioni con e senza, il gradino «anche tenendo conto dei confronti»; e porta la chiave per K8 (${st && st.values} · ${st && st.diff} · ${st && st.n})`);
    ok(ch && /^could be chance: among \d+ comparisons a difference like this can appear by chance; to be confirmed with an experiment · associated, not proven$/.test(ch.tierText) && ch.tierTag === 'could be chance' && !('lead' in ch),
      `parole: «could be chance: among m comparisons a difference like this can appear by chance…»; la chiave per K8 solo sulle righe che spiccano (CMP-STAT-17) (${ch && ch.tierText})`);
    const dIt = i18n.withLang('it', () => P.describe(results[0], { scope: 'kind', id: 'abcdefabcdefabcd', rev: 2 })), dEn = d;
    ok(/confronti fatti insieme: con tanti confronti qualcuno sembra notevole anche per caso, e qui se ne tiene conto\.$/.test(dIt.head[0]) && dIt.head.some(x => /^Osservazione, non esperimento: /.test(x)) && dEn.head.some(x => /^Observation, not an experiment: /.test(x)) && /comparisons made at once/.test(dEn.head[0]),
      `parole: in testa che cosa vuol dire tenere conto dei confronti, e «Osservazione, non esperimento» (${dIt.head[0]})`);
    const per100 = d.outcomes.find(o => o.id === 'O5');
    const r100 = per100 && [...per100.rows, ...per100.folded][0];
    ok(r100 && /per 100 actions \(95% /.test(r100.diff), `parole: le differenze ogni 100 azioni hanno l'unità (${r100 && r100.diff})`);
    const o3 = d.outcomes.find(o => o.id === 'O3.active');
    const any = o3 && [...o3.rows, ...o3.folded][0];
    ok(any && /^\d\.\d\d times \(95% \d\.\d\d to \d\.\d\d times\)$/.test(any.diff) && /\d+ min|\d+ h/.test(any.values) && /typical value/.test(o3.name) && /geometric mean/.test(o3.note), `parole: il tempo attivo come «valore tipico» (la media geometrica in una nota) e un rapporto in «volte» (${any && any.values} · ${any && any.diff})`);
    // il gradino vuoto senza righe «potrebbe essere il caso»: la frase non le nomina (CMP-UX-15)
    const quiet = i18n.withLang('it', () => P.describe(P.analyse(matrix(40, [{ key: 'q', vals: Array.from({ length: 40 }, (_, i) => i % 2) }], P.OUTCOMES.map(() => Float64Array.from({ length: 40 }, (_, i) => (i % 4 < 2 ? 1 : 0))))), {}));
    ok(quiet.head.some(x => /^Niente spicca ancora/.test(x)) && !quiet.head.some(x => /potrebbe essere il caso/.test(x)), `parole: niente che spicca e niente che potrebbe essere il caso → la frase non nomina righe che non ci sono (${quiet.head[1]})`);
  }

  console.log('schemi: il tempo a 5000 impronte');
  {
    const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
    const history = { store, keys: { canonical: k => k, allKeys: k => [k] } };
    const kinds = new KM.Kinds({ history, secret: 'prova-k5' });
    const R = rng(8), K = '0123456789abcdef', N = 5000;
    const base = U.base();
    for (let i = 0; i < N; i++) {
      const fp = JSON.parse(j(base));
      fp.loop.L3.value.roles.verifier = R.rnd() < 0.5 ? 1 : 0;
      fp.context.C3.value.by = Object.fromEntries(Array.from({ length: 30 }, (_, k) => ['skill' + k, R.rnd() < 0.3 ? 2 : 0]));
      fp.harness.H3.value.tools = Object.fromEntries(Array.from({ length: 20 }, (_, k) => ['srv' + k, 3]).filter(() => R.rnd() < 0.5));
      fp.outcomes.O8.value = { bad: Math.round(10 * R.rnd()), total: 10 }; fp.outcomes.O2.value = R.rnd() < 0.5 ? 'yes' : 'no';
      fp.prompt.P2.value = { chars: Math.round(500 + 1000 * R.rnd()), tokens: Math.round(100 + 300 * R.rnd()) };
      fp.outcomes.O3.value.activeMs = 60000 * (10 + 40 * R.rnd()); fp.loop.L2.value.actions = 20 + Math.round(100 * R.rnd());
      store.collection('fingerprints').put({ _id: 'p' + i, project: K, t: T0 + i * 60000, ...CS.toDoc(fp, { at: T0 }) });
    }
    kinds.view(); // la vista dei tipi c'è già nel motore (10 s di cache): qui si misura solo il calcolo degli schemi
    // fino a tre prove, ci si ferma alla prima che sta nel tempo: una pausa del runner della CI (su macOS lo stesso codice
    // cambia di parecchie volte da un giro all'altro) non è il costo del codice, mentre un codice lento è lento a ogni prova
    // (CMP-RUNNER-10)
    const measure = async () => {
      const pat = new P.Patterns({ history, kinds }); // nuovo: niente cache dalla prova prima
      let worst = 0, last = Date.now();
      const iv = setInterval(() => { const now = Date.now(); worst = Math.max(worst, now - last); last = now; }, 5);
      const t0 = Date.now();
      const v = await pat.view({ project: K });
      const ms = Date.now() - t0;
      // anche il fermo in corso alla fine: un calcolo che non cede mai il passo non lascia scattare il timer (CMP-RUNNER-11)
      worst = Math.max(worst, Date.now() - last);
      const t1 = Date.now();
      await pat.view({ project: K });
      const cached = Date.now() - t1;
      clearInterval(iv);
      return { v, ms, worst, cached };
    };
    let r, tries = 0;
    // il fermo più lungo è un pezzo (SLICE) più il passo indivisibile più lungo (una pagina letta dal database): su una macchina
    // lenta quel passo costa di più, a ogni prova (sulla CI macOS 72 ms tre volte su tre). Un lavoro non spezzettato invece
    // ferma il motore per quasi tutto il giro: il limite è il numero fisso o metà del giro, il più grande (CMP-RUNNER-11)
        const stallOk = m => m.worst < Math.max(300, m.ms / 2);
    do { r = await measure(); tries++; } while (tries < 3 && !(stallOk(r) && r.cached < 500));
    const { v, ms, worst, cached } = r;
    ok(v.status === 200 && v.body.n === N && stallOk(r) && cached < 500, `5000 impronte: la prima vista ${ms} ms in tutto, ma il motore non resta fermo più di ${worst} ms di fila (pezzi da ${25} ms; limite 300, o metà del totale su una macchina lenta; prove ${tries} di 3); la stessa vista dalla cache ${cached} ms; m = ${v.body.result.m}`);
  }
}

// ---------------------------------------------------------------- l'API sul motore della prova di fumo
async function apiTests(ok, { port, get, core, withSession }) {
  console.log('schemi: l\'API');
  const store = core.history.store;
  const fpc = store.collection('fingerprints');
  const K = 'c5c5c5c5c5c5c5c5', p9 = 'abababababababab';
  const R = rng(55);
  const list = fps(24, (fp, i) => { fp.prompt.P9.value = p9; fp.loop.L3.value.roles.verifier = i % 2; fp.outcomes.O2.value = R.rnd() < 0.5 ? 'yes' : 'no'; }, { project: K, t0: Date.now() - 30 * DAY });
  for (const s of list) fpc.put({ _id: s.sid, project: K, t: s.t, ...CS.toDoc(s.fp, { at: s.t + 1000 }) });
  core.kinds.invalidate();
  const raw = (p, headers = {}) => new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', headers }, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    r.on('error', e => resolve({ status: 0, body: e.message }));
    r.end();
  });
  const Q = '/api/patterns?project=' + K;
  const noSession = await raw(Q), foreign = await raw(Q, { Origin: 'http://localhost:3000', ...withSession(port) }), evilHost = await raw(Q, { Host: 'evil.example', ...withSession(port) });
  ok(noSession.status === 401 && foreign.status === 403 && evilHost.status === 403, `API: senza sessione ${noSession.status}, da un'altra origine ${foreign.status}, da un altro host ${evilHost.status}`);
  const EVIL = 'mario.rossi@example.com';
  const tries = [
    ['/api/patterns', 'scope'], ['/api/patterns?kind=' + K + '&project=' + K, 'scope'], ['/api/patterns?kind=' + encodeURIComponent(EVIL), 'scope'],
    ['/api/patterns?project=' + 'x'.repeat(300), 'scope'], ['/api/patterns?kind=' + K.toUpperCase(), 'scope'], ['/api/patterns?project=' + K + '&n=' + encodeURIComponent('1; drop'), 'param'], ['/api/patterns?kind=' + K + '&rev=-1', 'param'],
  ];
  const got = [];
  for (const [p, why] of tries) { const r = await get(port, p); got.push(r.status === 400 && JSON.parse(r.body).reason === why && !/mario|xxxx|drop/i.test(r.body)); }
  ok(got.every(Boolean), `API: nessun ambito, due ambiti, un id che non è di 16 cifre esadecimali, troppo lungo, maiuscolo, un numero sbagliato → 400 con un codice, mai l'ingresso (${got.map(x => (x ? '✓' : '✗')).join('')})`);
  const unk = await get(port, '/api/patterns?kind=fedcba9876543210'), unp = await get(port, '/api/patterns?project=fedcba9876543210');
  ok(unk.status === 404 && JSON.parse(unk.body).reason === 'kind' && unp.status === 404 && JSON.parse(unp.body).reason === 'project', 'API: un tipo o un progetto che non ci sono → 404 con un codice');
  const pr = await get(port, Q), pj = JSON.parse(pr.body);
  const hashes = [...hashesOf(list.map(s => s.fp))].filter(h => h !== K);
  ok(pr.status === 200 && pj.ok && pj.enough && pj.n === 24 && pj.scope.scope === 'project' && pj.result.m > 0 && !hashes.some(h => pr.body.includes(h)) && !/"(fp|vals|bits|value|hmac|P9|harnessHash)"\s*:/.test(pr.body),
    `API: GET /api/patterns?project= → la vista (${pj.n} impronte, ${pj.result && pj.result.m} confronti, ${pj.ms} ms); nessun hash né impronta grezza nella risposta`);
  const listing = JSON.parse((await get(port, '/api/kinds')).body);
  const kind = listing.kinds.find(k => k.sessions.includes('k5-s000'));
  const kv = JSON.parse((await get(port, '/api/patterns?kind=' + kind.id)).body);
  const kv2 = JSON.parse((await get(port, '/api/patterns?kind=' + kind.id + '&rev=' + kv.scope.rev)).body);
  ok(kind && kind.source === 'p9' && kv.ok && kv.scope.id === kind.id && kv.scope.rev === kind.rev && kv.scope.hideFirst && kv2.changed === false && kv.result.outcomes.every(o => [...o.rows].every(r => (r.tier === 'stands' ? r.lead && r.lead.kindId === kind.id && r.lead.rev === kind.rev : !r.lead))),
    `API: GET /api/patterns?kind= → la vista del tipo con (kindId, rev); solo le righe che spiccano portano la chiave per K8; con la stessa rev «non cambiato»`);
  // "Dimentica": il progetto esce dagli schemi, anche dalla cache
  const fg = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', key: K, confirm: true }))).body);
  const after = await get(port, Q);
  ok(fg.ok && after.status === 404 && JSON.parse(after.body).reason === 'project' && core.patterns.cache.size === 0, 'API: dopo «Dimentica questo progetto» gli schemi del progetto non ci sono più, nemmeno nella cache');
  for (const s of list) fpc.delete(s.sid);
  core.kinds.invalidate();
}

module.exports = { run, apiTests, rng, simKind, matrix };
if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-compare-patterns');
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } })
    .then(() => { done(); console.log(`${pass} ok, ${fail} falliti`); process.exit(fail ? 1 : 0); })
    .catch(e => { console.error(e); process.exit(1); });
}
