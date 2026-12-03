'use strict';
// I prezzi indicativi delle chiamate (2.19, C3): la tabella modificabile in prices.json, datata. Un modello si
// riconosce dal prefisso più lungo del suo nome, senza il suffisso [1m] e senza la data ("claude-opus-4-8-20260101").
// Con un abbonamento il costo è "equivalente": quanto sarebbe costato con l'API, non quanto si è speso.

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'prices.json');
const KEYS = ['input', 'output', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead'];
let cached = null;

function valid(p) { return !!p && KEYS.every(k => typeof p[k] === 'number' && p[k] >= 0 && Number.isFinite(p[k])); }

// la tabella: quella del file, o una vuota (con il ripiego) se il file è rovinato
function table(file = FILE) {
  if (cached && cached.file === file) return cached.t;
  let t = null;
  try { t = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const models = {};
  if (t && t.models && typeof t.models === 'object') for (const [k, v] of Object.entries(t.models)) if (valid(v)) models[k.toLowerCase()] = v;
  const out = { date: t && typeof t.date === 'string' ? t.date.slice(0, 20) : '', currency: (t && t.currency) || 'USD', models, fallback: t && valid(t.fallback) ? t.fallback : null };
  cached = { file, t: out };
  return out;
}

// il nome senza [1m], senza la data finale e in minuscolo
function bare(model) { return String(model || '').toLowerCase().replace(/\[[^\]]*\]/g, '').replace(/-\d{8}$/, '').trim(); }

// i prezzi di un modello: { ...prezzi, model: la voce usata, known } (known false: il ripiego)
function priceOf(model, t = table()) {
  const m = bare(model);
  let best = null;
  for (const k of Object.keys(t.models)) if ((m === k || m.startsWith(k + '-') || m.startsWith(k + '[')) && (!best || k.length > best.length)) best = k;
  if (best) return { ...t.models[best], model: best, known: true };
  return t.fallback ? { ...t.fallback, model: '', known: false } : null;
}

// il costo indicativo di una chiamata in dollari. u: { in, cw, cw1h, cr, out } (cw1h: la parte di cw scritta per un'ora)
function costOf(model, u, t = table()) {
  const p = priceOf(model, t);
  if (!p || !u) return 0;
  const cw1h = Math.min(u.cw1h || 0, u.cw || 0);
  return ((u.in || 0) * p.input + ((u.cw || 0) - cw1h) * p.cacheWrite5m + cw1h * p.cacheWrite1h + (u.cr || 0) * p.cacheRead + (u.out || 0) * p.output) / 1e6;
}

module.exports = { table, priceOf, costOf, bare, FILE };
