'use strict';
// Piccoli conti per il harness di prestazioni: mediana, percentili, media, pendenza (minimi quadrati).

function sorted(a) { return a.filter(x => typeof x === 'number' && isFinite(x)).sort((x, y) => x - y); }
function pct(a, p) {
  const s = sorted(a);
  if (!s.length) return null;
  const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
const median = a => pct(a, 0.5);
function mean(a) { const s = sorted(a); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : null; }
// pendenza di y rispetto a x (stesse unità di y per unità di x)
function slope(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = mean(xs.slice(0, n)), my = mean(ys.slice(0, n));
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  return den ? num / den : null;
}
const round = (x, d = 1) => x == null ? null : Math.round(x * 10 ** d) / 10 ** d;

module.exports = { pct, median, mean, slope, round };
