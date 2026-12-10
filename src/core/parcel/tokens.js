'use strict';
// Contare i token senza un tokenizzatore e senza la rete (2.19, C2). Quello che si sa davvero sono i totali scritti
// nel transcript (misurati) e le loro differenze (derivati). Per dividere un totale nei suoi blocchi si stima dalla
// lunghezza, con un rapporto caratteri per token che dipende dal tipo di contenuto:
//   en    prosa inglese          it    prosa italiana (o di altre lingue con molte parole lunghe)
//   code  codice                 json  JSON e uscite molto strutturate
//   b64   base64 e altre stringhe senza spazi (chiavi, hash): pochi caratteri per token
// I rapporti di partenza si correggono sulla sessione stessa (calibrate): una regressione sui gruppi di cui si conosce
// il numero esatto di token (la differenza tra due chiamate di fila), tirata verso i valori di partenza quando i casi
// sono pochi, e mai oltre la metà o il doppio di quei valori.

const KINDS = ['en', 'it', 'code', 'json', 'b64'];
// caratteri per token di partenza (tokenizzatore dei modelli 4.7 e successivi, un po' più fitto dei precedenti)
const DEFAULT_CPT = Object.freeze({ en: 3.6, it: 3.1, code: 2.9, json: 2.5, b64: 1.6 });
const SAMPLE = 4000; // quanto testo si guarda per decidere il tipo (all'inizio, al centro e alla fine)

const IT_WORDS = /\b(che|non|per|una|della|delle|sono|questo|anche|nella|come|più|perché|già|così|essere|quando|dove)\b/gi;
const EN_WORDS = /\b(the|and|that|with|this|from|have|which|would|there|their|should|because|into|when|where)\b/gi;

function sample(s) {
  if (s.length <= SAMPLE) return s;
  const k = SAMPLE / 4 | 0, mid = s.length / 2 | 0;
  return s.slice(0, 2 * k) + '\n' + s.slice(mid - k / 2, mid + k / 2) + '\n' + s.slice(-k);
}

// il tipo di un testo
function kindOf(text) {
  const s = sample(String(text || ''));
  if (!s) return 'en';
  const n = s.length;
  const t = s.trimStart();
  // una stringa lunga senza spazi fatta di lettere, cifre e + / = - _: base64, chiavi, hash
  const longRun = /[A-Za-z0-9+/=_-]{200,}/.exec(s);
  if (longRun && longRun[0].length > n * 0.5) return 'b64';
  const quotes = (s.match(/"/g) || []).length, colons = (s.match(/":/g) || []).length;
  if ((t[0] === '{' || t[0] === '[') && colons > 2 && quotes / n > 0.04) return 'json';
  const sym = (s.match(/[{}()[\];=<>&|$\\]/g) || []).length;
  const indent = (s.match(/\n[ \t]{2,}\S/g) || []).length;
  if (sym / n > 0.035 || (indent > 3 && sym / n > 0.015)) return 'code';
  const it = (s.match(IT_WORDS) || []).length, en = (s.match(EN_WORDS) || []).length;
  return it > en ? 'it' : 'en';
}

// i caratteri di un testo per tipo: { en: n, … } (un testo solo ha un tipo solo)
function charsOf(text) {
  const s = String(text || '');
  return s ? { [kindOf(s)]: s.length } : {};
}
function addChars(acc, c) { for (const k in c) acc[k] = (acc[k] || 0) + c[k]; return acc; }

// la stima dei token di un gruppo di caratteri per tipo
function estimate(chars, cpt = DEFAULT_CPT) {
  let t = 0;
  for (const k in chars) t += chars[k] / (cpt[k] || DEFAULT_CPT[k] || DEFAULT_CPT.en);
  return t;
}

// risolve A x = b (piccolo, Gauss con pivot); null se singolare
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

// la calibrazione: samples [{ chars: { en: n, … }, tokens, extra? }]: tokens = Σ chars_k / cpt_k + extra.
// extra: i token che il gruppo ha per forza oltre al testo (l'involucro dei messaggi), già noti. Restituisce
// { cpt, n, used } con i rapporti corretti. Regressione ai minimi quadrati, pesata per l'inverso dei token
// (ogni gruppo conta per l'errore relativo, non assoluto), con un termine che tira verso i valori di partenza.
function calibrate(samples, base = DEFAULT_CPT, { lambda = 2 } = {}) {
  const good = goodOf(samples);
  const kinds = KINDS.filter(k => good.some(s => (s.chars[k] || 0) > 0));
  if (!good.length || !kinds.length) return { cpt: { ...base }, n: 0, used: [] };
  const acc = accumulate(good, kinds);
  return { cpt: solveFrom(acc, kinds, good.length, base, lambda), n: good.length, used: kinds };
}

const goodOf = samples => (samples || []).filter(s => s && s.tokens > 20 && s.chars && Object.values(s.chars).some(v => v > 0));
// il contributo di un caso alle equazioni normali (le incognite sono a_k = 1 / cpt_k, token per carattere)
function contrib(s, kinds) {
  const w = 1 / s.tokens, x = kinds.map(k => s.chars[k] || 0), y = s.tokens - (s.extra || 0);
  return { w, x, y, mass: x.map(v => v * v / s.tokens) };
}
function accumulate(good, kinds) {
  const n = kinds.length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0), mass = new Array(n).fill(0);
  for (const s of good) addTo(A, b, mass, contrib(s, kinds), 1);
  return { A, b, mass };
}
function addTo(A, b, mass, c, sign) {
  const n = c.x.length;
  for (let i = 0; i < n; i++) {
    b[i] += sign * c.w * c.x[i] * c.y;
    mass[i] += sign * c.mass[i];
    for (let j = 0; j < n; j++) A[i][j] += sign * c.w * c.x[i] * c.x[j];
  }
}
// risolve con il termine che tira verso la partenza, in proporzione a quanto testo di quel tipo c'è nei casi
function solveFrom({ A, b, mass }, kinds, count, base, lambda) {
  const cpt = { ...base };
  const AA = A.map(r => r.slice()), bb = b.slice();
  kinds.forEach((k, i) => { const reg = lambda * Math.max(0, mass[i]) / Math.max(1, count); AA[i][i] += reg; bb[i] += reg / base[k]; });
  const a = solve(AA, bb);
  if (!a) return cpt;
  kinds.forEach((k, i) => {
    const v = a[i] > 0 ? 1 / a[i] : base[k] * 2;
    cpt[k] = Math.min(base[k] * 2, Math.max(base[k] / 2, v));
  });
  return cpt;
}

// l'errore della stima su gruppi noti: errore relativo medio e mediano (0.1 = 10%), e lo scarto con segno
// (positivo: la stima esagera). Con loo: ogni caso stimato con i rapporti calibrati sugli altri (più onesto);
// le equazioni di tutti si sommano una volta, e per ogni caso si toglie solo il suo contributo (lineare, non N²)
function errorOf(samples, cpt = DEFAULT_CPT, { loo = false, base = DEFAULT_CPT, lambda = 2 } = {}) {
  const good = (samples || []).filter(s => s && s.tokens > 20 && s.chars);
  if (!good.length) return null;
  const fit = goodOf(good);
  const kinds = KINDS.filter(k => fit.some(s => (s.chars[k] || 0) > 0));
  const acc = loo && fit.length && kinds.length ? accumulate(fit, kinds) : null;
  const errs = good.map(s => {
    let c = cpt;
    if (acc) {
      const inFit = Object.values(s.chars).some(v => v > 0);
      if (inFit) {
        const one = contrib(s, kinds);
        addTo(acc.A, acc.b, acc.mass, one, -1);
        c = solveFrom(acc, kinds, fit.length - 1, base, lambda);
        addTo(acc.A, acc.b, acc.mass, one, 1);
      } else c = solveFrom(acc, kinds, fit.length, base, lambda);
    }
    return (estimate(s.chars, c) + (s.extra || 0) - s.tokens) / s.tokens;
  });
  const abs = errs.map(Math.abs).sort((x, y) => x - y);
  return {
    n: good.length,
    mean: abs.reduce((x, y) => x + y, 0) / abs.length,
    median: abs[abs.length >> 1],
    bias: errs.reduce((x, y) => x + y, 0) / errs.length,
  };
}

module.exports = { KINDS, DEFAULT_CPT, kindOf, charsOf, addChars, estimate, calibrate, errorOf, IT_WORDS, EN_WORDS };
