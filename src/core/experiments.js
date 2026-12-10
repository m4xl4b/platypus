'use strict';
// La modalità "esperimento" del feedback agli agenti (S11 di docs/plans/2.13-storage.md).
// Una funzione in esperimento non è né accesa né in ombra per tutti: ogni sessione nuova finisce in uno dei due gruppi,
// metà e metà, deciso dall'impronta dell'id della sessione con il nome della funzione (sempre lo stesso per la stessa
// sessione, e indipendente tra una funzione e l'altra). Nel gruppo "on" i messaggi partono, nel gruppo "shadow" si
// registrano soltanto. Perché così e non "prima e dopo": i due gruppi lavorano negli stessi giorni, con gli stessi
// modelli e sugli stessi progetti; un confronto prima/dopo mescolerebbe l'effetto del messaggio con tutto quello che è
// cambiato nel frattempo (un modello nuovo, un progetto diverso).
//
// Che cosa si confronta:
//   elder, loop       per ogni messaggio, l'esito già calcolato (outcomes.js): la quota di "probabilmente utile" tra
//                     quelli giudicati, nel gruppo on contro il gruppo shadow (che dice che cosa fanno gli agenti da soli)
//   sessionLessons    per ogni sessione, gli errori ogni 100 azioni (dai riassunti delle sessioni): con le lezioni a
//                     inizio sessione contro senza
// Sempre con il numero di casi e un intervallo al 95%; sotto MIN_N casi per gruppo, "dati insufficienti", mai un verdetto.

const crypto = require('crypto');

const MIN_N = 10;          // casi per gruppo sotto cui non si dice niente
const MIN_ACTIONS = 5;     // una sessione con meno azioni non dice niente sugli errori
const Z = 1.96;            // 95%
const MESSAGE_FEATURES = ['elder', 'loop', 'fear'];
const SESSION_FEATURES = ['sessionLessons'];
const FEATURES = [...SESSION_FEATURES, ...MESSAGE_FEATURES]; // le funzioni che possono stare in esperimento (quelle che possono essere accese)

// il gruppo di una sessione per una funzione: 'on' o 'shadow', metà e metà, sempre lo stesso
function groupOf(sid, feature) {
  const h = crypto.createHash('sha1').update(String(sid || '') + ':' + String(feature || '')).digest();
  return h[0] & 1 ? 'on' : 'shadow';
}

// intervallo di Wilson per una proporzione x/n
function wilson(x, n) {
  if (!n) return [0, 1];
  const p = x / n, z2 = Z * Z, d = 1 + z2 / n;
  const c = (p + z2 / (2 * n)) / d, h = (Z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
// differenza tra due proporzioni (p1 - p2) con l'intervallo di Newcombe (dai due intervalli di Wilson): regge anche con pochi casi
function propDiff(x1, n1, x2, n2) {
  const p1 = n1 ? x1 / n1 : 0, p2 = n2 ? x2 / n2 : 0, [l1, u1] = wilson(x1, n1), [l2, u2] = wilson(x2, n2);
  const d = p1 - p2;
  return { p1, p2, diff: d, lo: d - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2), hi: d + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2) };
}
// differenza tra due medie (a - b) con l'approssimazione normale di Welch. opts.t: con il quantile della t di Student
// e i gradi di libertà di Welch–Satterthwaite al posto di 1,96 (2.21, K5: con 10 casi per parte la z copre il 93%, la t
// il 95–96%, CMP-STAT-12); allora dà anche df, se e p (due code). Senza opts, lo stesso di sempre
function meanDiff(a, b, opts = {}) {
  const mean = x => x.reduce((s, v) => s + v, 0) / x.length;
  const vari = (x, m) => (x.length > 1 ? x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1) : 0);
  const ma = mean(a), mb = mean(b);
  if (!opts || !opts.t) {
    const se = Math.sqrt(vari(a, ma) / a.length + vari(b, mb) / b.length);
    const d = ma - mb;
    return { m1: ma, m2: mb, diff: d, lo: d - Z * se, hi: d + Z * se };
  }
  const va = vari(a, ma) / a.length, vb = vari(b, mb) / b.length, se = Math.sqrt(va + vb), d = ma - mb;
  // nessuna varianza: la differenza è quella che è (p 1 se è zero, 0 altrimenti)
  if (!(se > 0)) return { m1: ma, m2: mb, diff: d, lo: d, hi: d, df: Infinity, se: 0, q: Z, p: d === 0 ? 1 : 0 };
  const df = welchDf(va, a.length, vb, b.length);
  const q = tQuantile(0.975, df);
  return { m1: ma, m2: mb, diff: d, lo: d - q * se, hi: d + q * se, df, se, q, p: tTwoSided(d / se, df) };
}

// ---------------------------------------------------------------- p esatti (2.21, K5: gli SCHEMI)
// La correzione per molti confronti (Benjamini–Hochberg) guarda le code: p di 0,0004 e meno. Lì l'approssimazione
// normale è troppo ottimista con 10 casi per parte e raddoppia le righe false (CMP-STAT-12). Quindi p esatti: la t di
// Student (Welch) per le medie, Fisher per le proporzioni. Niente dipendenze: la t dalla beta incompleta regolarizzata.

// log Γ(x), Lanczos (errore relativo sotto 1e-10 per x > 0)
function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5;
  t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015;
  for (const k of c) s += k / ++y;
  return -t + Math.log(2.5066282746310005 * s / x);
}
// la frazione continua della beta incompleta (Lentz)
function betacf(a, b, x) {
  const TINY = 1e-300, qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return h;
}
// I_x(a, b), la beta incompleta regolarizzata
function ibeta(a, b, x) {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
// la normale standard, P(Z <= z) (per df infiniti): dalla funzione d'errore complementare (Numerical Recipes, 1,2e-7)
function normCdf(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.5 * x);
  const r = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return z >= 0 ? 1 - r / 2 : r / 2;
}
// P(|T| >= |t|) con df gradi di libertà (df anche non intero)
function tTwoSided(t, df) {
  if (Number.isNaN(t)) return 1;
  if (!Number.isFinite(t)) return 0;
  if (!(df > 0)) return 1;
  if (!Number.isFinite(df) || df > 1e7) return Math.min(1, 2 * (1 - normCdf(Math.abs(t))));
  return Math.min(1, ibeta(df / 2, 0.5, df / (df + t * t)));
}
// P(T <= t)
function tCdf(t, df) { const p = tTwoSided(t, df) / 2; return t >= 0 ? 1 - p : p; }
// il quantile p della t (p in (0, 1)): bisezione sulla funzione di ripartizione
function tQuantile(p, df) {
  if (!(p > 0 && p < 1)) return NaN;
  if (p === 0.5) return 0;
  if (p < 0.5) return -tQuantile(1 - p, df);
  let lo = 0, hi = 1;
  while (tCdf(hi, df) < p && hi < 1e8) hi *= 2;
  for (let i = 0; i < 200 && hi - lo > 1e-12 * Math.max(1, hi); i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
// i gradi di libertà di Welch–Satterthwaite (va, vb: varianze delle medie, s²/n)
function welchDf(va, na, vb, nb) {
  const num = (va + vb) ** 2, den = (na > 1 ? va * va / (na - 1) : 0) + (nb > 1 ? vb * vb / (nb - 1) : 0);
  return den > 0 ? num / den : Infinity;
}
// il p di Welch (due code) di due campioni
function welchP(a, b) { return meanDiff(a, b, { t: true }).p; }
// il test esatto di Fisher, due code: la somma delle tabelle con le stesse marginali e probabilità <= quella osservata
// (x1 su n1 contro x2 su n2). lf: i logaritmi dei fattoriali, se chi chiama ne ha già una tabella abbastanza lunga
function logFactorials(n) { const lf = new Float64Array(n + 1); for (let i = 2; i <= n; i++) lf[i] = lf[i - 1] + Math.log(i); return lf; }
function fisherP(x1, n1, x2, n2, lf = null) {
  const N = n1 + n2, K = x1 + x2;
  if (!lf || lf.length <= N) lf = logFactorials(N);
  const lch = (n, k) => lf[n] - lf[k] - lf[n - k];
  const lo = Math.max(0, K - n2), hi = Math.min(K, n1), base = lch(N, K);
  const pr = k => Math.exp(lch(n1, k) + lch(n2, K - k) - base);
  const p0 = pr(x1);
  let s = 0;
  for (let k = lo; k <= hi; k++) { const q = pr(k); if (q <= p0 * (1 + 1e-7)) s += q; }
  return Math.min(1, s);
}
// Benjamini–Hochberg: per ogni p, se passa al livello q (tasso di false scoperte) in questa famiglia
function bh(ps, q) {
  const m = ps.length;
  const idx = ps.map((p, i) => [Number.isFinite(p) ? p : 1, i]).sort((x, y) => x[0] - y[0]);
  let k = 0;
  idx.forEach(([p], j) => { if (p <= (q * (j + 1)) / m) k = j + 1; });
  const pass = new Set(idx.slice(0, k).map(([, i]) => i));
  return ps.map((_, i) => pass.has(i));
}

// I risultati dello storico, per una funzione. projects: le chiavi dei progetti (null = tutti)
function resultFor(store, feature, projects = null) {
  const where = projects ? { project: { $in: projects } } : {};
  if (MESSAGE_FEATURES.includes(feature)) {
    const c = { on: { helped: 0, ignored: 0, unclear: 0, waiting: 0 }, shadow: { helped: 0, ignored: 0, unclear: 0, waiting: 0 } };
    for (const e of store.collection('feedback').find({ ...where, feature, group: { $in: ['on', 'shadow'] } }, { fields: ['group', 'outcome'] })) {
      const g = c[e.group];
      if (e.outcome === 'helped' || e.outcome === 'ignored' || e.outcome === 'unclear') g[e.outcome]++;
      else if (e.outcome !== 'late') g.waiting++;
    }
    const n = { on: c.on.helped + c.on.ignored, shadow: c.shadow.helped + c.shadow.ignored };
    const out = { feature, kind: 'messages', counts: c, n, enough: n.on >= MIN_N && n.shadow >= MIN_N };
    if (out.enough) out.result = propDiff(c.on.helped, n.on, c.shadow.helped, n.shadow);
    return out;
  }
  if (SESSION_FEATURES.includes(feature)) {
    const groups = { on: [], shadow: [] };
    const assigned = store.collection('experiments').find({ ...where, feature }, { fields: ['sid', 'group'] });
    const sessions = store.collection('sessions');
    for (const x of assigned) {
      if (!groups[x.group]) continue;
      const s = sessions.get(x.sid);
      if (!s || !(s.actions >= MIN_ACTIONS)) continue;
      groups[x.group].push(100 * (s.errors || 0) / s.actions);
    }
    const n = { on: groups.on.length, shadow: groups.shadow.length };
    const out = { feature, kind: 'sessions', n, assigned: assigned.length, enough: n.on >= MIN_N && n.shadow >= MIN_N };
    if (out.enough) out.result = meanDiff(groups.on, groups.shadow);
    return out;
  }
  return null;
}
function results(store, projects = null) {
  return FEATURES.map(f => resultFor(store, f, projects));
}

module.exports = { groupOf, wilson, propDiff, meanDiff, resultFor, results, FEATURES, MESSAGE_FEATURES, SESSION_FEATURES, MIN_N, MIN_ACTIONS,
  lgamma, ibeta, normCdf, tTwoSided, tCdf, tQuantile, welchDf, welchP, logFactorials, fisherP, bh };
