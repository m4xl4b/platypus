'use strict';
// Gli ESPERIMENTI (2.21, K6 di docs/plans/2.21-session-comparison.md). Un esperimento è un compito, più VARIANTI, più
// CORSE per variante; ogni variante cambia un livello solo (prompt, contesto, harness o loop) rispetto al CONTROLLO.
// Le regole sono dello statistico, decise prima del codice (.review/2.21/statistician-k6-2026-12-10.md, regole 1–6,
// CMP-STAT-18..25): qui si seguono.
//
// DOVE STA CHE COSA (decisione 6 di Max, CMP-PRIV-5, CMP-PRIV-13):
//   - le definizioni stanno solo nelle opzioni (settings.json, `experiments`), fuori dallo stato dell'ufficio come i nomi
//     dei tipi (kindNames): il nome, il compito (una descrizione libera), lo slug del marcatore, i nomi corti delle
//     varianti, il livello di ogni variante, il controllo, l'esito principale, le differenze che contano (δ), quando
//     l'esito principale si è bloccato. Vanno solo alla pagina degli esperimenti (GET /api/experiments); mai nello
//     storico, mai nei registri, mai negli errori;
//   - lo storico tiene la collezione `experiment_runs` (regola 6): un documento per (sessione, come è stata messa), con
//     gli id generati dell'esperimento e della variante, la versione degli estrattori, i quattro HMAC della preparazione
//     (uno per livello, con compare-key), quando, come (dall'ufficio o dal marcatore) e la chiave del progetto (per
//     "Dimentica"); niente testo;
//   - il marcatore `[platypus-exp: <slug> / <variante>]` della prima richiesta non si salva mai: le impronte tengono solo
//     il suo HMAC (`mk`, compare/history.js), e qui lo si confronta con gli slug delle opzioni. Un marcatore che non
//     corrisponde a niente lascia la sessione nel suo tipo; un esperimento creato dopo con quello slug la riconosce.
//
// UNA SESSIONE, UN ESPERIMENTO E UNA VARIANTE (regola 5.1). Messa dall'ufficio e con un marcatore che dice un'altra cosa:
// "messa due volte", e non conta finché Max non sceglie (op resolve). Una sessione di un esperimento esce dal suo tipo
// (kinds.js, experimentOf) e dagli SCHEMI per progetto (patterns.js); un esperimento non è mai un ambito degli SCHEMI.
//
// L'ESITO PRINCIPALE si sceglie alla creazione (O2 se Max non ne sceglie uno) e si blocca alla prima corsa; cambiarlo dopo
// fa diventare secondari tutti gli esiti di quell'esperimento ("principale cambiato dopo i dati", regola 2.2). Prima del
// blocco si può cambiare tutto; dopo, solo il nome, il compito e l'esito principale (con quella conseguenza).
//
// LA PULIZIA (regole 1.1–1.9): conta solo la PREPARAZIONE (diff.js NATURE). Ogni variante ha una corsa di riferimento
// (la medoide: meno cambi di preparazione rispetto alle altre corse della variante; a pari merito la prima); una corsa
// che ne differisce esce dai risultati da sola, con la riga che dice dove (nessun interruttore per rimetterla: si toglie
// o si mette in un'altra variante). Ogni variante si confronta con il controllo attraverso i riferimenti: un cambio in un
// livello diverso da quello dichiarato → "non pulito", con la parte, la variante e i valori; nessun cambio nel livello
// dichiarato → "niente da confrontare"; un altro livello con troppo pochi dati, o parti delle opzioni lette più di un
// giorno dopo la corsa → "controllato in parte". La versione di Claude Code non toglie corse: si mostra la sua quota per
// variante, e una quota che differisce di 50 punti dal controllo rende l'esperimento non pulito.
//
// I RISULTATI (regole 2.1–2.6): gli otto esiti degli SCHEMI (patterns.js OUTCOMES, outcomeOf, cell); principale con Holm
// al 5% sui k − 1 confronti con il controllo, secondari con Benjamini–Hochberg a q = 0,10; la frase "l'esperimento
// sostiene una differenza" solo con esperimento pulito, controllato del tutto, esito principale, almeno MIN_N corse per
// variante e corse non a blocchi; sempre la frase sulle corse non assegnate a caso. Mai "causa", "perché", "meglio".
// Le corse consigliate (regola 3) con le formule corrette dello statistico; l'ordine delle corse (regola 4).

const crypto = require('crypto');
const i18n = require('../../i18n');
const { tr, trn } = i18n;
const X = require('../experiments');
const D = require('./diff');
const PT = require('./patterns');
const C = require('./common');

const { MIN_N } = X;
const LAYERS = ['prompt', 'context', 'harness', 'loop'];
const OUTCOME_IDS = PT.OUTCOMES.map(o => o.id);
const TYPE_OF = Object.fromEntries(PT.OUTCOMES.map(o => [o.id, o.type]));
const DEFAULT_PRIMARY = 'O2';
const ALPHA = 0.05, Q = 0.10;
const Z975 = 1.95996, Z80 = 0.84162;
const U_HIGH = 0.8, U_LOW = 0.2;            // l'ordine a blocchi (regola 4.1)
const VERSION_GAP = 0.5;                     // la quota di una versione di Claude Code: 50 punti (regola 1.7)
const PILOT = 5;                             // corse per variante per stimare la varianza (regola 3.2)
const MAX_PLANNED = 100000;                  // le corse previste per variante (K8): un numero intero, al massimo questo
const HISTORY_MIN = 2 * MIN_N, HISTORY_SCAN = 200;
const ID_RE = /^[0-9a-f]{16}$/;
const SID_RE = /^[A-Za-z0-9._:-]{1,120}$/;   // come compare/history.js e kinds.js
const MAX_EXPERIMENTS = 100, MAX_VARIANTS = 6, MIN_VARIANTS = 2;
const MAX_NAME = 60, MAX_TASK = 500;
const MAX_RUNS = 20000;                      // le corse lette per una vista
const MAX_RECOMPUTE = 5;
const FRESH_MS = 24 * 60 * 60 * 1000;        // le opzioni lette entro un giorno dalla fine della corsa sono "in tempo" (CMP-EXP-1)                     // impronte vecchie o mancanti ricalcolate per richiesta
const CACHE_MS = 10000;
const OPS = ['create', 'edit', 'tag', 'untag', 'resolve', 'delete'];
const PLANNED_FROM = ['advised', 'min', 'declared']; // da dove vengono le corse previste (K8; 'declared' K9)
const HOWS = ['office', 'marker'];

// ---------------------------------------------------------------- la dichiarazione per la guardia (regola 6.1)
const FIELDS = {
  experiment: 'hash', variant: 'hash', sid: 'name', v: 'number',
  setup: { prompt: 'hash', context: 'hash', harness: 'hash', loop: 'hash' },
  settings: 'hash', // l'HMAC delle parti lette dalle opzioni (BY_AGE_KEYS), preso la prima volta che sono in tempo; mai riscritto
  at: 'number', how: 'enum:office|marker',
  off: 'boolean', // un marcatore messo da parte da Max (tolto, o una scelta per una sessione messa due volte)
};

// ---------------------------------------------------------------- le definizioni (solo nelle opzioni)
const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  return v.slice(0, 4 * max).replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}
const cleanName = v => cleanText(v, MAX_NAME);
// uno slug per il marcatore dal nome: minuscole, cifre, trattini
function slugOf(name) {
  const s = String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return C.EXP_SLUG_RE.test(s) ? s : null;
}
// δ di un esito, come lo scrive Max: punti (1–100) per le quote, un numero ogni 100 azioni per i tassi, un rapporto
// (diverso da 1) per tempo e costo. null se non vale
function cleanDelta(id, v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const t = TYPE_OF[id];
  if (t === 'prop' || t === 'share') return n > 0 && n <= 100 ? n : null;
  if (t === 'rate') return n > 0 && n <= 1000 ? n : null;
  if (t === 'log') return n > 0.05 && n < 20 && Math.abs(n - 1) > 1e-6 ? n : null;
  return null;
}
// un esperimento letto dalle opzioni (o da scrivere): solo campi validi; null se non sta in piedi
function cleanDef(id, d) {
  if (!ID_RE.test(id) || !isRecord(d)) return null;
  const name = cleanName(d.name);
  const slug = typeof d.slug === 'string' && C.EXP_SLUG_RE.test(d.slug) ? d.slug : null;
  if (!name || !slug || !Array.isArray(d.variants)) return null;
  const variants = [];
  const seen = new Set();
  for (const v of d.variants.slice(0, MAX_VARIANTS)) {
    if (!isRecord(v) || typeof v.id !== 'string' || !ID_RE.test(v.id) || typeof v.name !== 'string' || !C.VARIANT_SLUG_RE.test(v.name)) return null;
    if (seen.has(v.name.toLowerCase()) || variants.some(x => x.id === v.id)) return null;
    seen.add(v.name.toLowerCase());
    variants.push({ id: v.id, name: v.name, layer: LAYERS.includes(v.layer) ? v.layer : null });
  }
  if (variants.length < MIN_VARIANTS) return null;
  const control = variants.some(v => v.id === d.control) ? d.control : variants[0].id;
  for (const v of variants) if (v.id === control) v.layer = null; else if (!v.layer) return null;
  const delta = {};
  if (isRecord(d.delta)) for (const [k, x] of Object.entries(d.delta)) { if (OUTCOME_IDS.includes(k)) { const c = cleanDelta(k, x); if (c !== null) delta[k] = c; } }
  const num = x => (Number.isFinite(Number(x)) && Number(x) >= 0 ? Number(x) : 0);
  return {
    id, name, task: cleanText(d.task, MAX_TASK) || '', slug, variants, control,
    primary: OUTCOME_IDS.includes(d.primary) ? d.primary : DEFAULT_PRIMARY, primaryChanged: d.primaryChanged === true,
    delta, locked: num(d.locked) || null, t: num(d.t), rev: Math.floor(num(d.rev)),
    // le corse previste per variante (K8, regola 2.1 dello statistico, CMP-STAT-34): fissate una volta, come locked
    // o dichiarate da Max alla creazione (K9, regola 2 dello statistico K9): 'declared', bloccate alla prima corsa
    ...(Number.isInteger(d.planned) && d.planned >= 1 && d.planned <= MAX_PLANNED ? { planned: d.planned, plannedFrom: PLANNED_FROM.includes(d.plannedFrom) ? d.plannedFrom : 'advised' } : { planned: null, plannedFrom: null }),
  };
}
// le definizioni dalle opzioni: { id: def }, solo quelle valide, slug unici
function cleanDefs(obj) {
  const out = {};
  if (!isRecord(obj)) return out;
  const slugs = new Set();
  for (const [id, d] of Object.entries(obj)) {
    if (Object.keys(out).length >= MAX_EXPERIMENTS) break;
    const c = cleanDef(id, d);
    if (!c || slugs.has(c.slug.toLowerCase())) continue;
    slugs.add(c.slug.toLowerCase());
    out[id] = c;
  }
  return out;
}

// ---------------------------------------------------------------- la preparazione di una corsa (regole 6.2, 1.6, 1.7)
const has = f => !!f && f.value !== null && f.value !== undefined;
const labelOf = (f, part) => (f && part && isRecord(f.labels) && f.labels[part]) || (f && f.label) || null;
// le parti di preparazione esatte di ogni livello: [chiavi del valore] (null: il valore intero), oppure una regola a
// parte. Fuori: le stime (euristiche: P2.tokens, P3.refs, P4, P5, C1, C3.listingChars, e per età: sotto), la versione di
// Claude Code (H8.version, regola 1.7), il verificatore (L3.verifier dipende dalla coppia). H1: il modello e l'effort del
// capo (fingerprint.js configOf), mai i sottoagenti; H3: i server MCP per presenza e quelli non caricati, mai quanti
// strumenti né quali (seguono gli strumenti differiti caricati), come il segno e CONFRONTA (CMP-REAL-2)
const SETUP_KEYS = {
  prompt: { P2: ['chars'], P3: ['headings', 'lists', 'fences', 'refs'], P4: ['flag', 'count'], P5: null, P9: null },
  context: { C2: 'files' },
  harness: { H1: 'config', H2: ['default'], H3: 'servers', H4: ['handlers', 'hmac', 'ours'], H5: ['agents', 'skills', 'hmac'], H6: ['available', 'runner'], H7: ['feedback', 'guard'], H8: ['entrypoint'], H9: ['defined', 'enabled'] },
  loop: { L1: ['kind'], L4: 'plan' },
};
// le parti lette dalle opzioni: stimate quando l'impronta è calcolata più di un giorno dopo la corsa (CMP-COMPARE-6).
// Qui: id → parti del diff (null: tutta la caratteristica). H7 (feedback e guardia di Platypus) è letto allo stesso modo
const BY_AGE = { H2: ['default'], H3: ['unloaded'], H4: ['handlers', 'commands', 'ours'], H5: null, H6: ['available', 'runner'], H7: null, H9: ['defined', 'enabled'] };
// le stesse, come chiavi del valore dell'impronta
const BY_AGE_KEYS = { H2: ['default'], H3: ['unloaded'], H4: ['handlers', 'hmac', 'ours'], H5: null, H6: ['available', 'runner'], H7: null, H9: ['defined', 'enabled'] };

let FP = null;
const fpMod = () => FP || (FP = require('./fingerprint'));
// il JSON con le chiavi in ordine (come fingerprint.canonical, senza caricare gli estrattori)
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (isRecord(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
// le parti di preparazione esatte di un'impronta, per livello (oggetti da cui si fa l'hash)
function setupParts(fp) {
  const out = {};
  for (const layer of LAYERS) {
    const o = {};
    for (const [id, keys] of Object.entries(SETUP_KEYS[layer])) {
      const f = fp && fp[layer] && fp[layer][id];
      if (!has(f)) { o[id] = null; continue; }
      if (keys === null) { o[id] = f.label === 'estimated' ? '~' : f.value; continue; }
      if (keys === 'files') {
        // C2: i file caricati all'avvio (D.atStart), con il loro hash
        o[id] = (Array.isArray(f.value) ? f.value : []).filter(c => isRecord(c) && D.atStart(c))
          .map(c => [typeof c.path === 'string' ? 'p:' + c.path : 'r:' + (c.role || 'unknown'), c.hash || null]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        continue;
      }
      if (keys === 'config') { o[id] = labelOf(f, 'models') === 'estimated' ? '~' : fpMod().configOf('H1', f); continue; }
      if (keys === 'servers') {
        // H3: i nomi dei server caricati (se misurati) e i non caricati (se non stimati per età)
        const v = isRecord(f.value) ? f.value : {}, x = {};
        if (isRecord(v.tools) && labelOf(f, 'tools') !== 'estimated') x.servers = Object.keys(v.tools).sort();
        if ('unloaded' in v && labelOf(f, 'unloaded') !== 'estimated') x.unloaded = v.unloaded;
        o[id] = x;
        continue;
      }
      if (keys === 'plan') {
        // L4: il piano conta solo se c'era già (letto e mai modificato), come in diff.js planExisted
        const v = f.value || {};
        o[id] = v.plan === true && v.read === true && v.edited !== true ? { existed: true, pathHash: v.pathHash || null } : { existed: false };
        continue;
      }
      const v = {};
      for (const k of keys) {
        if (!isRecord(f.value) || !(k in f.value)) continue;
        if (labelOf(f, k) === 'estimated') continue; // stimate: per euristica o per età
        v[k] = f.value[k];
      }
      o[id] = v;
    }
    out[layer] = o;
  }
  return out;
}
// la chiave di preparazione di un'impronta (senza segreto: per raggruppare corse uguali)
const setupKey = fp => { const p = setupParts(fp); return LAYERS.map(l => canonical(p[l])).join('\n'); };
// i quattro HMAC della preparazione (regola 6.2)
function setupHashes(secret, fp) {
  const p = setupParts(fp);
  return Object.fromEntries(LAYERS.map(l => [l, C.hmac(secret, 'setup\n' + l + '\n' + canonical(p[l]))]));
}
// le caratteristiche di un'impronta lette dalle opzioni dopo il tempo (stimate per età)
function lateParts(fp) {
  const out = [];
  const H = (fp && fp.harness) || {};
  for (const [id, keys] of Object.entries(BY_AGE_KEYS)) {
    const f = H[id];
    if (!has(f)) continue;
    if (keys === null ? f.label === 'estimated' : keys.some(k => isRecord(f.value) && k in f.value && labelOf(f, k) === 'estimated')) out.push(id);
  }
  return out;
}
// la regola dello statistico per le parti lette dalle opzioni (CMP-EXP-1, sostituisce "per età" della regola 1.6):
// un'impronta è IN TEMPO se è stata calcolata entro un giorno dalla fine della corsa (at − fine ≤ FRESH_MS). Allora anche
// H7 stimata (le modalità di Platypus lette a sessione finita, live false) conta come letta al momento della corsa: entro
// un giorno Max può aver cambiato un'opzione, rischio accettato come per H2–H9. Senza i tempi: non in tempo
function onTime(at, end) {
  return Number.isFinite(at) && Number.isFinite(end) && end > 0 && at - end <= FRESH_MS;
}
// l'impronta con H7 "misurata" se è in tempo (una copia; le altre parti per età le stima già harness.js con lo stesso giorno)
function timely(fp, ok) {
  const f = ok && fp && fp.harness && fp.harness.H7;
  if (!f || f.label !== 'estimated') return fp;
  return { ...fp, harness: { ...fp.harness, H7: { ...f, label: 'measured' } } };
}
// l'istantanea delle opzioni (regola 2 di CMP-EXP-1): HMAC delle parti BY_AGE_KEYS, solo se nessuna è stimata; se no null
function settingsHash(secret, fp) {
  if (!secret || !fp || !fp.harness || lateParts(fp).length) return null;
  const H = fp.harness, o = {};
  for (const [id, keys] of Object.entries(BY_AGE_KEYS)) {
    const f = H[id];
    if (!has(f)) { o[id] = null; continue; }
    if (keys === null) { o[id] = f.value; continue; }
    const v = {};
    for (const k of keys) if (isRecord(f.value) && k in f.value) v[k] = f.value[k];
    o[id] = v;
  }
  return C.hmac(secret, 'settings\n' + canonical(o));
}
// un cambio del diff che non conta per la pulizia: letto dalle opzioni dopo il tempo, la versione di Claude Code, o il
// peso degli strati (C11, K7 regola 4.1: una stima, la misura del trattamento e non la sua causa; H3, H5 e H9 prendono già
// esatte le cose che lo fanno cambiare)
function ignored(c) {
  if (c.id === 'H8' && c.part === 'version') return true;
  if (c.id === 'C11') return true;
  const k = BY_AGE[c.id];
  if (k === undefined || c.label !== 'estimated') return false;
  return k === null || k.includes(c.part);
}
// i cambi di preparazione che contano, per livello: { prompt: [c…], … }
function setupChanges(d) {
  const out = {};
  for (const l of LAYERS) out[l] = ((d.layers[l] && d.layers[l].changes) || []).filter(c => c.nature === 'setup' && !ignored(c));
  return out;
}
// lo stato della preparazione di un livello senza i cambi ignorati: changed | same | thin | unmeasured
function layerStatus(d, l, changes) {
  const st = d.layers[l].setup;
  if (changes[l].length) return 'changed';
  return st.compared === 0 ? 'unmeasured' : st.compared * 2 < st.total ? 'thin' : 'same';
}

// ---------------------------------------------------------------- i numeri (puri)
const ceil5 = n => Math.ceil(n / 5) * 5;
const clip = p => Math.min(0.99, Math.max(0.01, p));
// regola 3.1: le corse per variante per vedere δ in punti 8 volte su 10 al 95%, con la correzione di continuità di Fleiss
function advisedProp(pbar, delta) {
  const p1 = clip(pbar - delta / 2), p2 = clip(pbar + delta / 2);
  const d = p2 - p1;
  if (!(d > 0)) return null;
  const pb = (p1 + p2) / 2;
  const n0 = (Z975 * Math.sqrt(2 * pb * (1 - pb)) + Z80 * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (d * d);
  return Math.ceil(n0 / 4 * (1 + Math.sqrt(1 + 4 / (n0 * d))) ** 2);
}
// regola 3.2: per le medie (Welch t): n = 2 (z.975 + z.80)² σ² / δ² + z.975² / 4
function advisedMean(sd, delta) {
  if (!(delta > 0) || !(sd >= 0)) return null;
  return Math.ceil(2 * (Z975 + Z80) ** 2 * sd * sd / (delta * delta) + Z975 * Z975 / 4);
}
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const variance = a => { if (a.length < 2) return 0; const m = mean(a); return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1); };
function pooledSd(a, b) {
  const df = a.length + b.length - 2;
  return df > 0 ? Math.sqrt(((a.length - 1) * variance(a) + (b.length - 1) * variance(b)) / df) : null;
}
// Holm al livello alpha: per ogni p, se passa (m: il numero dei confronti della famiglia)
function holm(ps, alpha = ALPHA, m = ps.length) {
  const idx = ps.map((p, i) => [Number.isFinite(p) ? p : 1, i]).sort((x, y) => x[0] - y[0]);
  const pass = new Set();
  for (let j = 0; j < idx.length; j++) { if (idx[j][0] <= alpha / (m - j)) pass.add(idx[j][1]); else break; }
  return ps.map((_, i) => pass.has(i));
}
// l'indice d'ordine U: la quota delle coppie (corsa del controllo, corsa della variante) dove quella del controllo è partita
// prima (a pari istante mezza)
function orderIndex(tc, tv) {
  if (!tc.length || !tv.length) return null;
  let s = 0;
  for (const a of tc) for (const b of tv) s += a < b ? 1 : a === b ? 0.5 : 0;
  return s / (tc.length * tv.length);
}
// il calendario consigliato (regola 4.2): blocchi di 2k, una permutazione a caso (fissa per l'esperimento) e la sua
// rovescia (AB BA BA AB …). Platypus lo suggerisce soltanto
// l'ordine a blocchi da leggere: i nomi di un blocco separati da uno spazio, i blocchi da " · " (prima si incollavano,
// "haikusonnet sonnethaiku", CMP-CLI-5)
function orderText(names, k) {
  const out = [];
  for (let i = 0; i < names.length; i += k) out.push(names.slice(i, i + k).join(' '));
  return out.join(' · ');
}
function schedule(id, k, blocks) {
  const out = [];
  for (let b = 0; b < blocks; b++) {
    const h = crypto.createHash('sha256').update(id + ':' + b).digest();
    const perm = [...Array(k).keys()];
    for (let i = k - 1; i > 0; i--) { const j = h[i % h.length] % (i + 1); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    out.push(...perm, ...perm.slice().reverse());
  }
  return out;
}

// il valore che serve per δ (regola 3.3): dalle parole di Max o il predefinito, nella scala dei valori dell'esito
// (frazioni per quote, ogni 100 azioni per i tassi, logaritmi per tempo e costo). controlMean: per O4, O5
function deltaOf(id, stated, controlMean) {
  const t = TYPE_OF[id];
  if (stated !== undefined && stated !== null) {
    if (t === 'prop' || t === 'share') return { delta: stated / 100, from: 'stated' };
    if (t === 'rate') return { delta: stated, from: 'stated' };
    if (t === 'log') return { delta: Math.abs(Math.log(stated)), from: 'stated', ratio: stated };
  }
  if (t === 'prop') return { delta: 0.20, from: 'default' };
  if (t === 'share') return { delta: 0.15, from: 'default' };
  if (t === 'rate') return Number.isFinite(controlMean) && controlMean > 0 ? { delta: 0.3 * controlMean, from: 'default', share: 0.3 } : null;
  if (t === 'log') return { delta: Math.log(1.25), from: 'default', ratio: 0.8 };
  return null;
}
// le corse consigliate per una comparazione e un esito (regola 3): { n, shown, delta, mdd, sdFrom } o { wait: true }
function advise(id, vc, vv, { stated, history } = {}) {
  const t = TYPE_OF[id];
  const enough = vc.length >= PILOT && vv.length >= PILOT;
  const h = history && history[id];
  const SE = (sd, p) => (vc.length && vv.length ? (Z975 + Z80) * (p !== undefined ? Math.sqrt(p * (1 - p) * (1 / vc.length + 1 / vv.length)) : sd * Math.sqrt(1 / vc.length + 1 / vv.length)) : null);
  if (t === 'prop') {
    const pbar = enough ? (vc.reduce((s, v) => s + v, 0) + vv.reduce((s, v) => s + v, 0)) / (vc.length + vv.length) : 0.5;
    const dl = deltaOf(id, stated, null);
    const n = advisedProp(pbar, dl.delta);
    return { type: t, n, shown: n === null ? null : Math.max(MIN_N, ceil5(n)), delta: dl, pbar, pFrom: enough ? 'runs' : 'worst', mdd: SE(null, pbar) };
  }
  let sd = null, sdFrom = null;
  if (enough) { sd = pooledSd(vc, vv); sdFrom = 'runs'; }
  else if (h && h.n >= HISTORY_MIN && Number.isFinite(h.sd)) { sd = h.sd; sdFrom = 'history'; }
  const controlMean = vc.length >= PILOT ? mean(vc) : h && h.n >= HISTORY_MIN ? h.mean : null;
  const dl = deltaOf(id, stated, controlMean);
  if (sd === null || !dl) return { type: t, wait: true, delta: dl, mdd: null };
  const n = advisedMean(sd, dl.delta);
  return { type: t, n, shown: n === null ? null : Math.max(MIN_N, ceil5(n)), delta: dl, sd, sdFrom, mdd: SE(sd) };
}

// ---------------------------------------------------------------- il peso degli strati (K7, regola 4 dello statistico)
// Righe DESCRITTIVE, sotto un titolo loro, fuori dalla famiglia di Holm e di BH e senza gradini (regola 4.4): sono
// meccanismi, o funzioni di O2 e di O3.cost che nella famiglia ci sono già. Sempre con l'intervallo (CMP-STAT-28).
//   - la preparazione (fixed0, memory0, regola 4.1): la misura del trattamento, non un esito: per variante dalla corsa di
//     riferimento, B − A senza intervallo; il minimo e il massimo delle corse se si allargano oltre il 10%. La differenza
//     della parte fissa si divide per server MCP dai riferimenti (D.fixedSplit: contabile, con il resto, regola 4.5);
//   - l'andamento (token portati e prodotti, costo per gruppo, crescita della parte fissa, regola 4.2): per variante la
//     media geometrica, il rapporto con il controllo e l'intervallo di Welch sui logaritmi (come O3.cost); una corsa con 0
//     → la differenza delle medie (Welch) per quella riga;
//   - il costo per corsa chiusa con prove (regola 4.3, CMP-STAT-27): CPC = Σ costo / numero di corse con O2 sì, tra le
//     corse con O2 sì o no (le altre fuori, contate); il rapporto con il controllo e l'intervallo exp(L ± t(min n − 1)·se)
//     con se² = Σ var(u)/n, u_i = c_i/c̄ − s_i/p̂ (il metodo delta; .review/2.21/k7s/ratio.js, ratio2.js).
const W_SETUP = ['fixed0', 'memory0'];
const W_GROUPS = ['fixed', 'memory', 'toolResults', 'prompt', 'other'];
const W_ROWS = [
  ...[...W_GROUPS, 'output'].map(g => ({ key: 'costBy.' + g, unit: 'usd' })),
  ...W_GROUPS.map(g => ({ key: 'carried.' + g, unit: 'tokens' })),
  { key: 'produced.toolResults', unit: 'tokens' }, { key: 'produced.prompt', unit: 'tokens' },
  { key: 'fixedGrowth', unit: 'tokens' },
];
const fin = x => typeof x === 'number' && Number.isFinite(x);
const c11 = fp => { const f = fp && fp.context && fp.context.C11; return has(f) && isRecord(f.value) ? f.value : null; };
function partOf(v, key) {
  if (!v) return null;
  const [a, b] = key.split('.');
  const x = b === undefined ? v[a] : isRecord(v[a]) ? v[a][b] : undefined;
  return fin(x) ? x : null;
}
// una riga di andamento: vc, vv i valori delle corse contate del controllo e della variante
function weightRow(vc, vv) {
  const out = { nC: vc.length, nV: vv.length };
  if (vc.length < MIN_N || vv.length < MIN_N) return { ...out, few: true };
  if (vc.some(x => x <= 0) || vv.some(x => x <= 0)) {
    const r = X.meanDiff(vv, vc, { t: true });
    return { ...out, mode: 'abs', a: r.m2, b: r.m1, diff: r.diff, lo: r.lo, hi: r.hi };
  }
  const r = X.meanDiff(vv.map(Math.log), vc.map(Math.log), { t: true });
  return { ...out, mode: 'ratio', a: Math.exp(r.m2), b: Math.exp(r.m1), ratio: Math.exp(r.diff), lo: Math.exp(r.lo), hi: Math.exp(r.hi) };
}
// il costo per corsa chiusa con prove di due varianti. c, v: [{ cost, closed }] (corse con O2 sì o no e il costo)
function costPerClosed(c, v) {
  const side = list => {
    const n = list.length, closed = list.filter(x => x.closed).length;
    const cbar = n ? list.reduce((s, x) => s + x.cost, 0) / n : 0, p = n ? closed / n : 0;
    if (!(n >= 2) || !(cbar > 0) || !(p > 0)) return { n, closed, cpc: null };
    const u = list.map(x => x.cost / cbar - (x.closed ? 1 : 0) / p);
    const m = u.reduce((s, x) => s + x, 0) / n;
    const vu = u.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1);
    return { n, closed, cpc: cbar / p, se2: vu / n };
  };
  const C0 = side(c), V0 = side(v);
  const out = { nC: C0.n, nV: V0.n, closedC: C0.closed, closedV: V0.closed };
  if (C0.n < MIN_N || V0.n < MIN_N) return { ...out, few: true };
  if (!C0.closed || !V0.closed) return { ...out, noneClosed: !C0.closed && !V0.closed ? 'both' : !C0.closed ? 'control' : 'variant' };
  if (C0.cpc === null || V0.cpc === null) return { ...out, zero: true }; // nessun costo da una parte (0 dollari): nessun rapporto
  const L = Math.log(V0.cpc / C0.cpc), se = Math.sqrt(C0.se2 + V0.se2), df = Math.min(C0.n, V0.n) - 1;
  const q = X.tQuantile(0.975, df);
  return { ...out, cpcC: C0.cpc, cpcV: V0.cpc, ratio: Math.exp(L), lo: Math.exp(L - q * se), hi: Math.exp(L + q * se), se, df };
}
// le corse per il costo per corsa chiusa: { list, left } (left: le corse senza O2 sì/no o senza costo, lasciate fuori)
function closedRuns(runs) {
  const list = [];
  let left = 0;
  for (const r of runs) {
    const o2 = r.fp && r.fp.outcomes && r.fp.outcomes.O2, o3 = r.fp && r.fp.outcomes && r.fp.outcomes.O3;
    const cost = has(o3) && fin(o3.value.costUSD) && o3.value.costUSD >= 0 ? o3.value.costUSD : null;
    if (has(o2) && (o2.value === 'yes' || o2.value === 'no') && cost !== null) list.push({ cost, closed: o2.value === 'yes' ? 1 : 0 });
    else left++;
  }
  return { list, left };
}
// il peso degli strati di un confronto: C, W le varianti (corse contate), refC, refW le corse di riferimento
function weightsOf(C, W, refC, refW) {
  const rc = c11(refC.fp), rw = c11(refW.fp);
  const setup = {};
  for (const k of W_SETUP) {
    const spread = list => {
      const vs = list.map(r => partOf(c11(r.fp), k)).filter(fin);
      if (!vs.length) return null;
      const lo = Math.min(...vs), hi = Math.max(...vs);
      return { n: vs.length, min: lo, max: hi, spread: hi - lo > D.TOL.rel * Math.max(Math.abs(lo), Math.abs(hi)) };
    };
    const a = partOf(rc, k), b = partOf(rw, k);
    setup[k] = { a, b, diff: fin(a) && fin(b) ? b - a : null, runsC: spread(C.counted), runsV: spread(W.counted) };
  }
  setup.split = fin(setup.fixed0.diff) ? D.fixedSplit(rc, rw) : null;
  const rows = W_ROWS.map(R => {
    const vals = list => list.map(r => partOf(c11(r.fp), R.key)).filter(fin);
    return { key: R.key, unit: R.unit, ...weightRow(vals(C.counted), vals(W.counted)) };
  });
  const cc = closedRuns(C.counted), cv = closedRuns(W.counted);
  // nessuna corsa con O2 sì o no da tutte e due le parti (un progetto senza test): niente riga (regola 4.3)
  const cpc = !cc.list.length && !cv.list.length ? null : { ...costPerClosed(cc.list, cv.list), leftC: cc.left, leftV: cv.left };
  return { setup, rows, cpc };
}

// ---------------------------------------------------------------- le corse previste e lo stato (K8)
// Le corse previste per variante (regola 2.1 dello statistico K8, CMP-STAT-34): letto dopo ogni corsa, il verdetto di K6
// sbaglia il 6–22% delle volte su esperimenti nulli; letto a un numero fissato prima, il 2–5%. Il numero è quello
// consigliato per l'esito principale (il più grande tra i confronti con il controllo), la prima volta che esiste con
// almeno PILOT corse per variante (la varianza delle corse pilota è messa insieme, cieca alla differenza); se non esiste
// quando ogni variante ha MIN_N corse, è MIN_N e "non era stato pianificato". Fissato nelle opzioni (planned), come locked:
// qui solo il calcolo, puro. → { n, from: 'advised' | 'min', frozen } o null (non ancora)
function plannedOf(def, res) {
  if (Number.isInteger(def.planned) && def.planned >= 1) return { n: def.planned, from: PLANNED_FROM.includes(def.plannedFrom) ? def.plannedFrom : 'advised', frozen: true };
  const prim = res.comparisons.map(c => c.rows.find(r => r.outcome === def.primary));
  if (!prim.length || prim.some(r => !r)) return null;
  if (prim.every(r => r.nC >= PILOT && r.nV >= PILOT && r.advised && !r.advised.wait && Number.isFinite(r.advised.shown) && r.advised.shown >= 1)) {
    return { n: Math.min(MAX_PLANNED, Math.max(...prim.map(r => r.advised.shown))), from: 'advised', frozen: false };
  }
  if (prim.every(r => r.nC >= MIN_N && r.nV >= MIN_N)) return { n: MIN_N, from: 'min', frozen: false };
  return null;
}
// lo stato di una variante contro il controllo, per il Libro (regola 4.1): il primo che vale vince
//   unclean (anche la versione di Claude Code, o il livello dichiarato senza cambi) → blocked → few (l'esito principale
//   sotto MIN_N da una parte) → running (k di N previste: nessuna parola di verdetto) → supports → confirm → none
function badgeOf(c, planned, primaryId) {
  // CMP-STAT-39 R1: non pulito (anche controllato in parte o niente da confrontare) o a blocchi: solo quella parola
  if (c.ready && (!c.clean || c.nothing || c.partlyChecked)) return { state: 'unclean' };
  if (c.ready && c.blocked) return { state: 'blocked' };
  const p = c.rows.find(r => r.outcome === primaryId);
  if (!c.ready || !p || p.tier === 'few') return { state: 'few' };
  const k = Math.min(p.nC, p.nV);
  if (!planned || k < planned.n) return { state: 'running', k, n: planned ? planned.n : null };
  if (p.tier === 'supports') return { state: 'supports' };
  if (p.tier === 'confirm' || p.tier === 'sofar' || p.tier === 'chance') return { state: 'confirm' };
  return { state: 'none' };
}

// ---------------------------------------------------------------- l'analisi (pura, senza lingua)
// def: la definizione; runs: [{ sid, variant, t, how, state ('ok' | 'running' | 'twice' | 'skipped' | 'old' | 'missing' |
// 'pending'), fp, recomputed, settings (l'istantanea delle opzioni o null), at (quando è stata calcolata l'impronta) }];
// opts.history: { O: { sd, mean, n } } dallo storico del progetto (regola 3.2)
function analyse(def, runs, { history = {} } = {}) {
  const vById = new Map(def.variants.map(v => [v.id, v]));
  const ctl = def.control;
  const primary = def.primaryChanged ? null : def.primary;
  const byVar = new Map(def.variants.map(v => [v.id, []]));
  for (const r of runs) if (byVar.has(r.variant)) byVar.get(r.variant).push({ ...r });
  const res = { id: def.id, control: ctl, primary, declaredPrimary: def.primary, primaryChanged: !!def.primaryChanged, minN: MIN_N, variants: [], leftOut: [], late: {}, lateAt: {}, recomputed: [], comparisons: [], tagged: 0 };
  // le parti lette tardi di una corsa (vuoto se in tempo: results() mette H7 misurata)
  const lateOf = r => lateParts(r.fp);
  // le opzioni di due corse (CMP-EXP-1, regola 3): tutte e due in tempo → il diff come sempre (null qui); se no, con le
  // due istantanee: 'same' o 'differ'; senza → null (non si controllano: le dice res.late)
  const snap = (x, y) => (!lateOf(x).length && !lateOf(y).length) || !x.settings || !y.settings ? null : x.settings === y.settings ? 'same' : 'differ';
  const V = new Map();
  for (const v of def.variants) {
    const all = byVar.get(v.id).sort((a, b) => (a.t || 0) - (b.t || 0) || (a.sid < b.sid ? -1 : 1));
    all.forEach((r, i) => { r.name = v.name + (i + 1); });
    res.tagged += all.length;
    const usable = all.filter(r => r.state === 'ok' && r.fp);
    for (const r of all) if (!(r.state === 'ok' && r.fp)) res.leftOut.push({ run: r.name, sid: r.sid, t: r.t || 0, why: r.state });
    // una corsa letta tardi con la sua istantanea si controlla con quella (sotto); senza, quelle parti non si controllano
    for (const r of usable) {
      if (!r.settings) for (const id of lateOf(r)) { (res.late[id] = res.late[id] || []).push(r.name); if (Number.isFinite(r.at)) (res.lateAt[id] = res.lateAt[id] || []).push(r.at); }
      if (r.recomputed) res.recomputed.push(r.name);
    }
    // la corsa di riferimento: la medoide tra i gruppi di corse con la stessa preparazione (regola 1.2)
    const groups = new Map();
    for (const r of usable) { const k = setupKey(r.fp); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const gs = [...groups.values()];
    const memo = new Map();
    const changes = (i, j) => {
      const key = i < j ? i + ':' + j : j + ':' + i;
      if (!memo.has(key)) { const ch = setupChanges(D.diff(gs[i][0].fp, gs[j][0].fp)); memo.set(key, LAYERS.reduce((s, l) => s + ch[l].length, 0)); }
      return memo.get(key);
    };
    let best = -1, bestCost = Infinity;
    gs.forEach((g, i) => {
      let cost = 0;
      gs.forEach((h, j) => { if (i !== j) cost += h.length * changes(i, j); });
      if (cost < bestCost || (cost === bestCost && best >= 0 && (g[0].t || 0) < (gs[best][0].t || 0))) { best = i; bestCost = cost; }
    });
    const ref = best >= 0 ? gs[best][0] : null;
    const counted = [], deviating = [];
    gs.forEach((g, i) => {
      if (i === best) { counted.push(...g); return; }
      const d = D.diff(ref.fp, g[0].fp);
      const ch = setupChanges(d);
      if (LAYERS.some(l => ch[l].length)) for (const r of g) deviating.push({ run: r.name, sid: r.sid, t: r.t || 0, ref: ref.name, changes: ch });
      else counted.push(...g);
    });
    // le istantanee delle opzioni rispetto al riferimento: diverse → la corsa differisce, non si sa in quale parte
    for (let i = counted.length - 1; i >= 0; i--) {
      const r = counted[i];
      if (r !== ref && snap(ref, r) === 'differ') { counted.splice(i, 1); deviating.push({ run: r.name, sid: r.sid, t: r.t || 0, ref: ref.name, changes: Object.fromEntries(LAYERS.map(l => [l, []])), settings: true }); }
    }
    counted.sort((a, b) => (a.t || 0) - (b.t || 0) || (a.sid < b.sid ? -1 : 1));
    deviating.sort((a, b) => a.t - b.t || (a.sid < b.sid ? -1 : 1));
    const versions = {};
    for (const r of counted) { const f = r.fp.harness && r.fp.harness.H8; const ver = has(f) && typeof f.value.version === 'string' ? f.value.version : null; if (ver) versions[ver] = (versions[ver] || 0) + 1; }
    const ts = all.map(r => r.t || 0).filter(Boolean);
    const out = { id: v.id, name: v.name, layer: v.layer, control: v.id === ctl, all: all.length, usable: usable.length, counted, deviating,
      ref: ref ? { run: ref.name, sid: ref.sid, t: ref.t || 0 } : null, versions, first: ts.length ? Math.min(...ts) : null, last: ts.length ? Math.max(...ts) : null };
    V.set(v.id, out);
    res.variants.push(out);
  }
  // ogni variante contro il controllo (regola 2.3)
  const C0 = V.get(ctl);
  for (const v of def.variants) {
    if (v.id === ctl) continue;
    const W = V.get(v.id);
    const cmp = { variant: v.id, name: v.name, layer: v.layer, ready: !!(C0.counted.length && W.counted.length), notClean: [], partly: [], late: [], nothing: false, versionGap: null, rows: [] };
    if (cmp.ready) {
      const refC = C0.counted.find(r => r.sid === C0.ref.sid) || C0.counted[0];
      const refW = W.counted.find(r => r.sid === W.ref.sid) || W.counted[0];
      const d = D.diff(refC.fp, refW.fp);
      const ch = setupChanges(d);
      // le istantanee delle opzioni dei due riferimenti, se uno è stato letto tardi (CMP-EXP-1): diverse → l'harness differisce
      const sn = snap(refC, refW);
      cmp.settings = sn;
      for (const l of LAYERS) {
        let st = layerStatus(d, l, ch);
        if (l === 'harness' && sn === 'differ') {
          if (l !== v.layer) { cmp.notClean.push({ layer: l, changes: ch[l], settings: true }); continue; }
          st = 'changed';
        }
        if (l === v.layer) { if (st !== 'changed') cmp.nothing = true; cmp.declared = { status: st, compared: d.layers[l].setup.compared, total: d.layers[l].setup.total }; continue; }
        if (st === 'changed') cmp.notClean.push({ layer: l, changes: ch[l] });
        else if (st === 'thin' || st === 'unmeasured') cmp.partly.push({ layer: l, compared: d.layers[l].setup.compared, total: d.layers[l].setup.total });
      }
      // le parti lette dalle opzioni dopo il tempo, nelle corse contate dei due lati (regola 1.6)
      const mine = new Set([...C0.counted, ...W.counted].map(r => r.name));
      for (const [id, names] of Object.entries(res.late)) { const n = names.filter(x => mine.has(x)); if (n.length) cmp.late.push({ id, runs: n }); }
      // la versione di Claude Code (regola 1.7)
      const share = (vs, n) => k => (vs[k] || 0) / n;
      const nC = C0.counted.length, nW = W.counted.length;
      let gap = 0, at = null;
      for (const k of new Set([...Object.keys(C0.versions), ...Object.keys(W.versions)])) { const g = Math.abs(share(C0.versions, nC)(k) - share(W.versions, nW)(k)); if (g > gap) { gap = g; at = k; } }
      cmp.versionGap = { gap, version: at, bad: gap >= VERSION_GAP };
      cmp.refs = { control: refC.name, variant: refW.name };
      // il peso degli strati (K7): descrittivo, fuori dalla famiglia e dai gradini
      cmp.weights = weightsOf(C0, W, refC, refW);
      cmp.clean = !cmp.notClean.length && !cmp.versionGap.bad;
      cmp.partlyChecked = cmp.partly.length > 0 || cmp.late.length > 0;
      cmp.U = orderIndex(C0.counted.map(r => r.t || 0), W.counted.map(r => r.t || 0));
      cmp.blocked = nC >= 2 && nW >= 2 && cmp.U !== null && (cmp.U >= U_HIGH || cmp.U <= U_LOW);
    }
    // gli esiti (regola 2.1): V − controllo
    for (const O of PT.OUTCOMES) {
      const vals = list => { const out = []; for (const r of list) { let g = null; try { g = PT.outcomeOf(r.fp, O.id); } catch {} if (g && Number.isFinite(g.v)) out.push(g.v); } return out; };
      const vc = vals(C0.counted), vv = vals(W.counted);
      const row = { outcome: O.id, type: O.type, unit: O.unit || null, nC: vc.length, nV: vv.length, primary: O.id === primary };
      if (vc.length < MIN_N || vv.length < MIN_N) row.few = true;
      else row.cell = PT.cell(O.type, vv, vc);
      if (O.id === def.primary) row.advised = advise(O.id, vc, vv, { stated: def.delta[O.id], history });
      cmp.rows.push(row);
    }
    res.comparisons.push(cmp);
  }
  // molti confronti (regola 2.4): il principale con Holm sui k − 1 confronti, i secondari con BH a q = 0,10
  const k1 = res.comparisons.length;
  const prim = res.comparisons.map(c => c.rows.find(r => r.primary)).filter(Boolean);
  const hp = holm(prim.map(r => (r.cell ? r.cell.p : 1)), ALPHA, k1);
  prim.forEach((r, i) => { r.pass = hp[i]; });
  const sec = res.comparisons.flatMap(c => c.rows.filter(r => !r.primary && r.cell));
  const bp = X.bh(sec.map(r => r.cell.p), Q);
  sec.forEach((r, i) => { r.pass = bp[i]; });
  res.family = { primary: k1, secondary: sec.length };
  // le corse previste per variante (K8, regola 2.1, CMP-STAT-34): il verdetto si legge solo lì, non dopo ogni corsa
  res.planned = plannedOf(def, res);
  // i gradini (regola 2.5): supports (la frase dell'esperimento) | sofar (una differenza finora: il verdetto aspetta le
  // corse previste, K8) | confirm (da confermare) | none (nessuna differenza chiara)
  for (const c of res.comparisons) {
    for (const r of c.rows) {
      if (!r.cell) { r.tier = 'few'; continue; }
      const excludes0 = r.cell.lo > 0 || r.cell.hi < 0;
      // CMP-STAT-39 R3: "nessuna differenza chiara" solo se l'intervallo comprende lo 0; se lo esclude ma non passa la
      // correzione per i confronti (Holm sul principale, BH sui secondari) è "può uscire per caso: da confermare"
      if (!excludes0) { r.tier = 'none'; continue; }
      if (!r.pass) { r.tier = 'chance'; continue; }
      if (!(r.primary && c.ready && c.clean && !c.partlyChecked && !c.nothing && !c.blocked)) { r.tier = 'confirm'; continue; }
      r.tier = res.planned && Math.min(r.nC, r.nV) >= res.planned.n ? 'supports' : 'sofar';
    }
    // CMP-OFFICE-5: prima delle corse previste l'esito principale non ha nessun gradino di verdetto, nemmeno "nessuna
    // differenza chiara" o "da confermare": aspetta, in qualsiasi direzione (sofarDiff: c'è una differenza finora)
    for (const r of c.rows) {
      if (!r.primary || !r.cell || r.tier === 'few') continue;
      if (res.planned && Math.min(r.nC, r.nV) >= res.planned.n) continue;
      r.sofarDiff = r.tier === 'sofar' || r.tier === 'confirm';
      r.tier = 'sofar';
    }
    // CMP-STAT-39 R2: un confronto non pulito (anche controllato in parte o niente da confrontare) o con le corse a
    // blocchi non ha nessuna lettura, né positiva né nulla: le righe tengono valori, intervallo e n, senza gradino
    if (c.ready && (!c.clean || c.partlyChecked || c.nothing || c.blocked)) {
      c.unreadable = !c.clean || c.partlyChecked || c.nothing ? 'unclean' : 'blocked';
      for (const r of c.rows) if (r.cell) { r.tier = 'unreadable'; delete r.sofarDiff; }
    }
    const p = c.rows.find(r => r.primary);
    c.verdict = p && p.tier === 'supports' ? 'supports' : null;
    c.badge = badgeOf(c, res.planned, def.primary);
  }
  // il prossimo nell'ordine consigliato
  const k = def.variants.length;
  const sch = schedule(def.id, k, Math.ceil((res.tagged + 1) / (2 * k)) + 1);
  res.next = def.variants[sch[res.tagged]].id;
  res.order = schedule(def.id, k, 2).map(i => def.variants[i].name);
  return res;
}

// ---------------------------------------------------------------- le parole
const LAYER_IN = () => ({ prompt: tr('nel prompt'), context: tr('nel contesto'), harness: tr('nell\'harness'), loop: tr('nel loop') });
const LAYER_ONLY = () => ({ prompt: tr('è cambiato solo il prompt'), context: tr('è cambiato solo il contesto'), harness: tr('è cambiato solo l\'harness'), loop: tr('è cambiato solo il loop') });
const LAYER_TO = () => ({ prompt: tr('al prompt'), context: tr('al contesto'), harness: tr('all\'harness'), loop: tr('al loop') });
const LAYER_THE = () => ({ prompt: tr('il prompt'), context: tr('il contesto'), harness: tr('l\'harness'), loop: tr('il loop') });
const STATE_WORD = () => ({
  running: tr('ancora in corso: non conta finché non finisce'),
  twice: tr('messa due volte (dall\'ufficio e con il marcatore, in varianti diverse): non conta finché non scegli'),
  skipped: tr('impronta non calcolata (transcript troppo grande o calcolo non riuscito): non controllata'),
  old: tr('impronta di un Platypus più vecchio, che non si può ricalcolare (il transcript non c\'è più)'),
  missing: tr('nessuna impronta (il transcript non c\'è più, o la sessione è appena finita)'),
  pending: tr('impronta non ancora calcolata (al massimo {n} per volta): riapri i risultati per calcolarne altre', { n: MAX_RECOMPUTE }),
});
// le parole dello stato di una variante (K8, regola 4.1): le stesse dei gradini di K6, più non pulito e a blocchi
const BADGE_WORD = () => ({ unclean: tr('NON PULITO'), blocked: tr('CORSE A BLOCCHI'), few: tr('DATI INSUFFICIENTI'), supports: tr('SOSTIENE UNA DIFFERENZA'), confirm: tr('DA CONFERMARE'), none: tr('NESSUNA DIFFERENZA CHIARA') });
const TAIL = () => tr('Le corse non sono state assegnate a caso e le condizioni possono cambiare tra una corsa e l\'altra; quello che Platypus non misura non è controllato.');
const when = t => { try { return new Date(t).toLocaleString(i18n.localeTag(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const day = t => { try { return new Date(t).toLocaleDateString(i18n.localeTag(), { day: 'numeric', month: 'short' }); } catch { return ''; } };
const pct = v => D.nf({ style: 'percent', maximumFractionDigits: 0 }).format(v);
const listOf = words => { try { return new Intl.ListFormat(i18n.localeTag(), { style: 'long', type: 'conjunction' }).format(words); } catch { return words.join(', '); } };
const vName = (def, id) => (def.variants.find(v => v.id === id) || {}).name || '?';

// una differenza piccola, nell'unità dell'esito (per "solo differenze di circa … si vedono")
function sizeText(type, x) {
  if (type === 'prop' || type === 'share') { const p = Math.round(x * 100); return trn('{n} punto', '{n} punti', p, { n: p }); }
  if (type === 'rate') return tr('{v} ogni 100 azioni', { v: D.nf({ maximumFractionDigits: 1 }).format(x) });
  return tr('{v} volte', { v: D.nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.exp(x)) }); // tempo e costo: un rapporto
}
function deltaText(type, dl) {
  if (!dl) return null;
  if (type === 'prop' || type === 'share') return sizeText(type, dl.delta);
  if (type === 'rate') return dl.from === 'default' ? tr('il 30% della media del controllo ({v} ogni 100 azioni)', { v: D.nf({ maximumFractionDigits: 1 }).format(dl.delta) }) : sizeText(type, dl.delta);
  return tr('un rapporto di {r}', { r: D.nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(dl.ratio || Math.exp(-dl.delta)) });
}
function advisedText(a, cmpName, nC, nV, planned = null) {
  if (!a) return null;
  const out = {};
  const dt = deltaText(a.type, a.delta);
  const from = a.delta && a.delta.from === 'stated' ? tr('detta da te') : tr('quella predefinita');
  if (a.wait || a.shown === null || a.shown === undefined) {
    out.text = a.delta ? tr('Il numero di corse consigliato compare dopo {k} corse per variante.', { k: PILOT }) : tr('Il numero di corse consigliato compare dopo {k} corse per variante (serve la media del controllo).', { k: PILOT });
  } else {
    // fissate le corse previste (K8, CMP-OFFICE-5): il numero di adesso si dice, ma le corse previste non cambiano più
    out.text = planned && planned.frozen
      ? tr('Corse consigliate per variante, per vedere una differenza di {d} ({from}) 8 volte su 10, con le corse di adesso: circa {n}. Le corse previste restano {p}.', { d: dt, from, n: a.shown, p: planned.n })
      : tr('Corse consigliate per variante, per vedere una differenza di {d} ({from}) 8 volte su 10: circa {n}. È una stima, cambia con le corse che arrivano.', { d: dt, from, n: a.shown });
    out.n = a.shown; out.raw = a.n;
    if (a.type === 'prop') out.basis = a.pFrom === 'runs' ? tr('con la quota vista nelle corse') : tr('con la quota più prudente (50%), finché ogni variante non ha {k} corse', { k: PILOT });
    else out.basis = a.sdFrom === 'runs' ? tr('con la variabilità vista nelle corse') : tr('con la variabilità delle sessioni del progetto, finché ogni variante non ha {k} corse', { k: PILOT });
  }
  if (a.mdd !== null && a.mdd !== undefined && Number.isFinite(a.mdd) && nC && nV) {
    const n = Math.min(nC, nV);
    out.mdd = trn('Con {n} corsa per variante si vedono solo differenze di circa {d}.', 'Con {n} corse per variante si vedono solo differenze di circa {d}.', n, { n, d: sizeText(a.type, a.mdd) });
  }
  return out;
}

// i nomi delle corse, con le serie consecutive di una variante raccolte: A1–A4, B2, B5–B6
function runRange(names) {
  const by = new Map();
  for (const n of names) { const m = /^(.*?)(\d+)$/.exec(n); if (!m) continue; if (!by.has(m[1])) by.set(m[1], []); by.get(m[1]).push(Number(m[2])); }
  const out = [];
  for (const [v, list] of by) {
    const xs = [...new Set(list)].sort((a, b) => a - b);
    for (let i = 0; i < xs.length;) {
      let k = i;
      while (k + 1 < xs.length && xs[k + 1] === xs[k] + 1) k++;
      out.push(k > i ? v + xs[i] + '–' + v + xs[k] : v + xs[i]);
      i = k + 1;
    }
  }
  return out.join(', ');
}
// le righe di un cambio, con i nomi dei due lati al posto di A e B
const changeLines = (list, sides) => list.map(c => D.changeText(c, sides));

// ---------------------------------------------------------------- il peso degli strati, a parole (K7)
// Mai "perché" per un esito: "di cui" solo per la divisione contabile della parte fissa (D.splitText), con il resto
// un rapporto con le parole delle righe degli esiti: "1,24 volte (95% da 1,19 a 1,30 volte)" (CMP-PARCEL-4)
const ratioText = r => PT.interval({ type: 'log', diff: Math.log(r.ratio), lo: Math.log(r.lo), hi: Math.log(r.hi) });
function weightsText(w, ctl, name) {
  const sides = { a: ctl, b: name };
  const tok = v => D.fmtValue('est', v), dTok = x => D.fmtDelta('est', 0, x, 'estimated');
  const val = (unit, v) => (unit === 'usd' ? D.fmtValue('usd', v) : tok(v));
  const dVal = (unit, x) => D.fmtDelta(unit === 'usd' ? 'usd' : 'est', 0, x, 'estimated');
  const s = w.setup;
  const setup = [];
  // una differenza entro il 10% del più grande (la tolleranza delle stime di COMPARE) non si divide per server
  const within = x => Math.abs(x.diff) <= D.TOL.rel * Math.max(Math.abs(x.a), Math.abs(x.b));
  const moved = fin(s.fixed0.diff) && !within(s.fixed0);
  if (fin(s.fixed0.diff)) {
    const t = tr('Parte fissa per chiamata all\'inizio, capo: {c} {a} · {v} {b} ({d} token, stima)', { c: ctl, a: tok(s.fixed0.a), v: name, b: tok(s.fixed0.b), d: dTok(s.fixed0.diff) });
    setup.push(t + (moved ? '; ' + D.splitText(s.split, sides) : tr('; uguale entro il 10%')) + '.');
  }
  if (fin(s.memory0.diff)) setup.push(tr('Memoria per chiamata all\'inizio, capo: {c} {a} · {v} {b} ({d} token, stima).', { c: ctl, a: tok(s.memory0.a), v: name, b: tok(s.memory0.b), d: dTok(s.memory0.diff) }));
  const WHAT = { fixed0: tr('la parte fissa all\'inizio'), memory0: tr('la memoria all\'inizio') };
  const spread = [];
  for (const k of W_SETUP) for (const [who, x] of [[ctl, s[k].runsC], [name, s[k].runsV]]) {
    if (x && x.spread) spread.push(tr('{what} di {v} va da {min} a {max} tra le corse', { what: WHAT[k], v: who, min: tok(x.min), max: tok(x.max) }));
  }
  if (setup.length) setup.push(spread.length ? cap(listOf(spread)) + '.' : tr('Uguali in tutte le corse di ciascuna variante, entro il 10%: è la misura di quello che la variante cambia, non un esito.'));
  const rows = w.rows.map(r => {
    const [part, key] = r.key.includes('.') ? r.key.split('.') : [r.key, undefined];
    const row = { key: r.key, name: partNameOf(part, key), n: tr('n = {c} contro {v}', { c: r.nC, v: r.nV }) };
    if (r.few) row.text = tr('Dati insufficienti: servono almeno {min} corse per variante.', { min: MIN_N });
    else if (r.mode === 'ratio') { row.values = tr('{c} {a} · {v} {b}', { c: ctl, a: val(r.unit, r.a), v: name, b: val(r.unit, r.b) }); row.diff = ratioText(r); }
    else {
      row.values = tr('{c} {a} · {v} {b}', { c: ctl, a: val(r.unit, r.a), v: name, b: val(r.unit, r.b) });
      row.diff = tr('{d} (95% {lo} … {hi})', { d: dVal(r.unit, r.diff), lo: dVal(r.unit, r.lo), hi: dVal(r.unit, r.hi) });
      row.note = tr('una corsa con 0: la differenza delle medie al posto del rapporto');
    }
    return row;
  });
  let cpc = null, cpcShort = null;
  const c = w.cpc;
  if (c) {
    if (c.few) { cpc = tr('Costo per corsa chiusa con prove: dati insufficienti (servono almeno {min} corse per variante con l\'esito «chiusa con prove» sì o no: {c} {nc}, {v} {nv}).', { min: MIN_N, c: ctl, nc: c.nC, v: name, nv: c.nV }); cpcShort = tr('dati insufficienti'); }
    else if (c.noneClosed) {
      cpc = c.noneClosed === 'both' ? tr('Costo per corsa chiusa con prove: nessuna corsa di {c} né di {v} ha chiuso il compito con prove.', { c: ctl, v: name })
        : tr('Costo per corsa chiusa con prove: nessuna corsa di {v} ha chiuso il compito con prove.', { v: c.noneClosed === 'control' ? ctl : name });
      cpcShort = c.noneClosed === 'both' ? tr('nessuna corsa chiusa con prove') : tr('nessuna corsa di {v} chiusa con prove', { v: c.noneClosed === 'control' ? ctl : name });
    } else if (c.zero) { cpc = tr('Costo per corsa chiusa con prove: non si calcola (costo zero da una parte).'); cpcShort = tr('non si calcola'); }
    else {
      cpc = tr('Costo per corsa chiusa con prove: {c} {a} · {v} {b}; {r}, n = {nc} contro {nv}.', { c: ctl, a: i18n.money(c.cpcC), v: name, b: i18n.money(c.cpcV), r: ratioText(c), nc: c.nC, nv: c.nV });
      cpcShort = ratioText(c);
    }
    const left = (c.leftC || 0) + (c.leftV || 0);
    if (left) cpc += ' ' + trn('{n} corsa senza «chiusa con prove» sì o no (o senza costo) lasciata fuori.', '{n} corse senza «chiusa con prove» sì o no (o senza costo) lasciate fuori.', left, { n: left });
  }
  // la frase per la persona (l'esempio del piano, onesto): la divisione contabile e il costo con il suo intervallo
  const bits = [];
  if (moved) bits.push(tr('la parte fissa alla prima chiamata {d} token (stima), {split}', { d: dTok(s.fixed0.diff), split: D.splitText(s.split, sides) }));
  if (cpcShort) bits.push(tr('costo per corsa chiusa con prove {cpc}', { cpc: cpcShort }));
  const sentence = bits.length ? tr('{v}: {bits}.', { v: name, bits: bits.join('; ') }) : null;
  return {
    title: tr('Dove vanno i token (descrittivo)'),
    note: tr('Righe descrittive: fuori dalle correzioni per molti confronti e senza gradini. Dicono quanto pesa ogni parte, non che cosa ha fatto la differenza negli esiti. Valori tipici: medie geometriche delle corse contate, rapporto con {c}; intervalli al 95%.', { c: ctl }),
    sentence, setup, rows, cpc,
  };
}
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
// il nome di una riga del peso degli strati (le stesse parole di COMPARE)
const partNameOf = (part, key) => D.partName({ id: 'C11', part, key });

// res (analyse), def → le parole per la pagina
function describe(res, def) {
  const OW = PT.OUTCOME_WORD(), ON = PT.OUTCOME_NOTE();
  const IN = LAYER_IN(), TO = LAYER_TO(), THE = LAYER_THE(), ONLY = LAYER_ONLY(), FW = D.FEATURE_WORD(), SW = STATE_WORD();
  const ctlName = vName(def, def.control);
  const head = [tr('Esperimento: le corse le hai fatte e messe tu, una variante alla volta. Qui una differenza si può legare al livello che la variante cambia, se l\'esperimento è pulito.')];
  if (res.primaryChanged) head.push(tr('L\'esito principale è cambiato dopo le prime corse: tutti gli esiti contano come secondari, e nessuno dà la frase dell\'esperimento.'));
  else head.push(tr('Esito principale, scelto prima delle corse: {o}.', { o: OW[res.primary] || res.primary }));
  // le corse previste (K8, CMP-STAT-34): il verdetto si legge lì
  const pl = res.planned;
  if (pl && pl.from === 'declared') head.push(tr('Corse previste: {n} per variante, dichiarate prima delle corse; il verdetto si legge solo quando ogni variante le ha.', { n: pl.n }));
  else if (pl && pl.from === 'advised') head.push(tr('Corse previste: fissate a {n} per variante; il verdetto si legge solo quando ogni variante le ha.', { n: pl.n }));
  else if (pl) head.push(tr('Corse previste: il minimo, {n} per variante (il numero non era stato pianificato); il verdetto si legge solo quando ogni variante le ha.', { n: pl.n }));
  else head.push(tr('Corse previste: si fissano quando ogni variante ha {k} corse; il verdetto si legge solo quando ogni variante le ha.', { k: PILOT }));
  const BADGE = BADGE_WORD();
  const warnings = [];
  const variants = res.variants.map(v => {
    const out = { id: v.id, name: v.name, control: v.control, layer: v.layer,
      layerText: v.control ? tr('controllo') : tr('cambia {layer}', { layer: THE[v.layer] }),
      runs: trn('{n} corsa messa', '{n} corse messe', v.all, { n: v.all }) + ' · ' + trn('{k} contata', '{k} contate', v.counted.length, { k: v.counted.length }),
      ref: v.ref ? tr('Corsa di riferimento: {run} ({when})', { run: v.ref.run, when: when(v.ref.t) }) : null,
      dates: v.first ? (v.first === v.last ? tr('il {d}', { d: day(v.first) }) : tr('dal {a} al {b}', { a: day(v.first), b: day(v.last) })) : null,
      deviating: v.deviating.map(x => {
        if (x.settings) return tr('La corsa {run} ({when}) differisce dalle altre corse di {v} nelle opzioni registrate al momento (H2–H9); quale parte, non si sa più. Lasciata fuori dai risultati.', { run: x.run, when: when(x.t), v: v.name });
        const layers = LAYERS.filter(l => x.changes[l].length);
        const lines = layers.flatMap(l => changeLines(x.changes[l], { a: x.ref, b: x.run })).slice(0, 4);
        return tr('La corsa {run} ({when}) differisce dalle altre corse di {v} {layers}: {lines}. Lasciata fuori dai risultati.', { run: x.run, when: when(x.t), v: v.name, layers: listOf(layers.map(l => IN[l])), lines: lines.join(' · ') });
      }),
    };
    const vs = Object.entries(v.versions).sort((a, b) => b[1] - a[1]);
    out.versions = vs.length ? tr('Claude Code: {list}', { list: vs.map(([k, n]) => tr('{v} {n} su {of}', { v: k, n, of: v.counted.length })).join(', ') }) : null;
    return out;
  });
  const leftOut = res.leftOut.map(x => tr('{run} ({when}): {why}', { run: x.run, when: when(x.t), why: SW[x.why] || x.why }));
  // la data in cui le opzioni sono state lette (una, o la prima e l'ultima); mai "di oggi" (CMP-EXP-1, regola 4)
  const readOn = ats => {
    const ds = [...new Set((ats || []).slice().sort((a, b) => a - b).map(day).filter(Boolean))];
    return !ds.length ? '' : ds.length === 1 ? tr(' (il {d})', { d: ds[0] }) : tr(' (tra il {a} e il {b})', { a: ds[0], b: ds[ds.length - 1] });
  };
  const late = Object.entries(res.late).map(([id, runs]) => tr('Letto dalle opzioni più di un giorno dopo la corsa{on}, non controllato: {what} delle corse {runs}.', { on: readOn(res.lateAt[id]), what: (FW[id] || id) + ' (' + id + ')', runs: runRange(runs) }));
  if (res.recomputed.length) warnings.push({ kind: 'recomputed', text: tr('Impronta ricalcolata dopo che la corsa è stata messa: {runs}. Il controllo usa quella di adesso.', { runs: res.recomputed.join(', ') }) });
  const comparisons = res.comparisons.map(c => {
    const name = c.name;
    const o = { variant: c.variant, name, title: tr('{v} contro {c} (controllo) · {v} cambia {layer}', { v: name, c: ctlName, layer: THE[c.layer] }), status: [], rows: [] };
    if (!c.ready) o.status.push({ kind: 'wait', text: tr('Ancora niente da confrontare: servono corse contate di {c} e di {v}.', { c: ctlName, v: name }) });
    else {
      const sides = { a: ctlName, b: name };
      for (const n of c.notClean) {
        if (n.settings) o.status.push({ kind: 'unclean', text: tr('Non pulito: la variante {v} differisce anche nelle opzioni registrate al momento delle corse (H2–H9); quale parte, non si sa più. I risultati qui sotto non si possono legare solo {declared}.', { v: name, declared: TO[c.layer] }) });
        if (n.settings && !n.changes.length) continue;
        o.status.push({ kind: 'unclean', text: tr('Non pulito: la variante {v} differisce anche {layer} (da {c} a {v}): {lines}. I risultati qui sotto non si possono legare solo {declared}.', { v: name, c: ctlName, layer: IN[n.layer], lines: changeLines(n.changes, sides).slice(0, 4).join(' · '), declared: TO[c.layer] }) });
      }
      if (c.versionGap && c.versionGap.bad) o.status.push({ kind: 'unclean', text: tr('Non pulito: la versione di Claude Code {ver} ha quote diverse tra {c} e {v} ({gap} di differenza): un aggiornamento arrivato con una variante si mescola con la variante.', { ver: c.versionGap.version, c: ctlName, v: name, gap: trn('{n} punto', '{n} punti', Math.round(c.versionGap.gap * 100), { n: Math.round(c.versionGap.gap * 100) }) }) });
      // il livello dichiarato senza cambi: se non si è misurato (o quasi) non si può dire che non differisce (CMP-EXP-2)
      const blind = c.declared && (c.declared.status === 'unmeasured' || c.declared.status === 'thin');
      if (c.nothing && blind) o.status.push({ kind: 'nothing', text: tr('Non si è potuto controllare {layer}, il livello che la variante {v} dichiara ({k} di {n} caratteristiche di preparazione confrontate): non si sa se differisce da {c}.', { v: name, c: ctlName, layer: THE[c.layer], k: c.declared.compared, n: c.declared.total }) });
      else if (c.nothing) o.status.push({ kind: 'nothing', text: tr('La variante {v} non differisce da {c} {layer}, il livello che dichiara: non c\'è niente da confrontare.', { v: name, c: ctlName, layer: IN[c.layer] }) });
      for (const p of c.partly) o.status.push({ kind: 'partly', text: tr('Controllato in parte: non si è potuto controllare {layer} ({k} di {n} caratteristiche di preparazione confrontate).', { layer: THE[p.layer], k: p.compared, n: p.total }) });
      if (c.late.length) o.status.push({ kind: 'partly', text: tr('Controllato in parte: alcune parti sono state lette dalle opzioni più di un giorno dopo la corsa e non si controllano ({list}).', { list: c.late.map(x => x.id).join(', ') }) });
      if (c.clean && !c.partlyChecked && !c.nothing) o.status.push({ kind: 'clean', text: tr('Pulito: tra i riferimenti {a} e {b} la preparazione differisce solo {layer}, in quello che Platypus misura.', { a: c.refs.control, b: c.refs.variant, layer: IN[c.layer] }) });
      if (c.blocked) o.status.push({ kind: 'blocked', text: tr('Corse a blocchi: quasi tutte le corse di {first} sono venute prima di quelle di {second}. Quello che è cambiato nel frattempo (un modello aggiornato con lo stesso nome, il progetto, la persona) si mescola con la variante.', { first: c.U >= U_HIGH ? ctlName : name, second: c.U >= U_HIGH ? name : ctlName }) });
    }
    const unclean = c.ready && (!c.clean || c.partlyChecked);
    for (const r of c.rows) {
      const ow = OW[r.outcome] || r.outcome;
      const row = { outcome: r.outcome, name: ow, note: ON[r.outcome] || null, primary: r.primary, tier: r.tier, unclean,
        n: tr('n = {c} contro {v}', { c: r.nC, v: r.nV }) };
      if (r.few) {
        const short = [[ctlName, r.nC], [name, r.nV]].filter(([, n]) => n < MIN_N);
        row.text = tr('Dati insufficienti: {list}.', { list: short.map(([v, n]) => trn('{v} ha {n} corsa con questo esito (ne mancano {k} per arrivare al minimo di {min})', '{v} ha {n} corse con questo esito (ne mancano {k} per arrivare al minimo di {min})', n, { v, n, k: MIN_N - n, min: MIN_N })).join('; ') });
      } else {
        const cl = { ...r.cell, type: r.type, unit: r.unit };
        row.values = tr('{c} {a} · {v} {b}', { c: ctlName, a: PT.fmtValue(cl, r.cell.b), v: name, b: PT.fmtValue(cl, r.cell.a) });
        row.diff = PT.interval(cl);
        if (r.tier === 'supports') {
          row.text = tr('L\'esperimento sostiene una differenza con la variante {v} ({only}): {a} contro {b}, {diff}, n = {nc} contro {nv}.', { v: name, only: ONLY[c.layer], a: PT.fmtValue(cl, r.cell.b), b: PT.fmtValue(cl, r.cell.a), diff: PT.interval(cl), nc: r.nC, nv: r.nV });
        } else if (r.tier === 'sofar') {
          // CMP-STAT-34: prima delle corse previste nessun verdetto, nemmeno se l'intervallo esclude lo 0
          // CMP-OFFICE-5: in qualsiasi direzione; "una differenza finora" solo quando c'è
          row.text = r.sofarDiff === false
            ? (pl ? trn('Il verdetto aspetta {n} corsa per variante.', 'Il verdetto aspetta {n} corse per variante.', pl.n, { n: pl.n }) : tr('Il verdetto aspetta che ogni variante abbia le corse previste.'))
            : (pl ? trn('Una differenza finora; il verdetto aspetta {n} corsa per variante.', 'Una differenza finora; il verdetto aspetta {n} corse per variante.', pl.n, { n: pl.n })
              : tr('Una differenza finora; il verdetto aspetta che ogni variante abbia le corse previste.'));
        } else if (r.tier === 'unreadable') {
          row.text = c.unreadable === 'blocked' ? tr('Non leggibile: corse a blocchi (vedi sopra).') : tr('Non leggibile: il confronto non è pulito (vedi sopra).');
        } else if (r.tier === 'chance') {
          row.text = tr('Tra {k} confronti una differenza così può uscire per caso: da confermare con un esperimento nuovo.', { k: r.primary ? res.family.primary : res.family.secondary });
        } else if (r.tier === 'confirm') {
          row.text = r.primary ? tr('Una differenza, da confermare con un esperimento nuovo: le condizioni per dire di più non ci sono tutte.') : tr('Una differenza, da confermare con un esperimento nuovo (un esito secondario).');
        } else row.text = tr('Nessuna differenza chiara.');
      }
      if (r.advised) row.advised = advisedText(r.advised, name, r.nC, r.nV, pl);
      o.rows.push(row);
    }
    // il peso degli strati (K7): sotto un titolo suo, dopo le righe della famiglia
    if (c.ready && c.weights) o.weights = weightsText(c.weights, ctlName, name);
    o.verdict = c.verdict;
    // lo stato per il Libro (K8, regola 4.1): una parola, mai un colore
    o.badge = { state: c.badge.state, text: c.badge.state === 'running' ? (c.badge.n ? tr('IN CORSO: {k} DI {n} CORSE PREVISTE', { k: c.badge.k, n: c.badge.n }) : tr('IN CORSO: {k} CORSE', { k: c.badge.k })) : BADGE[c.badge.state] };
    return o;
  });
  const foot = [
    tr('Ogni variante si confronta solo con il controllo ({c}). Intervalli al 95%, senza correzione; per decidere, l\'esito principale tiene conto dei {k} confronti con il controllo (Holm al 5%), i secondari di tutte le righe secondarie (falsi positivi al 10%).', { c: ctlName, k: res.family.primary }),
    tr('Conta solo la preparazione (quello che si decide prima di partire): come è andata una corsa è quello che l\'esperimento misura.'),
  ];
  return { head, warnings, variants, leftOut, late, comparisons, foot, tail: TAIL(),
    next: { variant: res.next, text: tr('Prossima corsa consigliata: {v}. Ordine bilanciato suggerito: {order} … (Platypus lo suggerisce soltanto).', { v: vName(def, res.next), order: orderText(res.order, def.variants.length) }) } };
}

// ---------------------------------------------------------------- il servizio (motore)
const fail = (status, reason) => ({ ok: false, status, reason });

class Experiments {
  // history: lo storico (store, keys); secret(): compare-key; defs: `experiments` dalle opzioni; saveDefs(defs): le
  // riscrive nelle opzioni; fingerprintOf(sid): l'impronta a richiesta (Promise, come index.js); liveOf(sid): la sessione
  // è in corso nell'ufficio; officeOf(sid): { project, t, demo } di una sessione in ufficio; onChange(): i tipi e gli
  // SCHEMI ricalcolano
  constructor({ history, secret, defs = {}, saveDefs = () => {}, fingerprintOf = null, liveOf = () => false, officeOf = () => null,
    onChange = () => {}, clock = Date.now, log = () => {}, version = () => fpMod().VERSION, cacheMs = CACHE_MS, recompute = MAX_RECOMPUTE } = {}) {
    this.history = history;
    this.secretOf = typeof secret === 'function' ? secret : () => secret;
    this.defs = cleanDefs(defs);
    this.saveDefsFn = saveDefs;
    this.fingerprintOf = fingerprintOf;
    this.liveOf = liveOf;
    this.officeOf = officeOf;
    this.onChange = onChange;
    this.clock = clock;
    this.log = log;
    this.version = version;
    this.cacheMs = cacheMs;
    this.recompute = recompute;
    this.cache = null;
  }

  coll() { return this.history.store.collection('experiment_runs'); }
  invalidate() { this.cache = null; }
  saved() { return JSON.parse(JSON.stringify(this.defs)); }
  saveDefs() { try { this.saveDefsFn(this.saved()); } catch { this.log('esperimenti: opzioni non salvate'); } }
  canon(k) { try { return k && this.history.keys && typeof this.history.keys.canonical === 'function' ? this.history.keys.canonical(k) : k; } catch { return k; } }
  newId(taken) { for (;;) { const id = crypto.randomBytes(8).toString('hex'); if (!taken.has(id)) return id; } }

  // gli HMAC dei marcatori degli esperimenti delle opzioni: mk → { exp, variant }
  markers() {
    const out = new Map();
    let secret = null;
    try { secret = this.secretOf(); } catch { return out; }
    for (const d of Object.values(this.defs)) for (const v of d.variants) out.set(C.markerHash(secret, d.slug, v.name), { exp: d.id, variant: v.id });
    return out;
  }

  // ---------------------------------------------------------------- chi sta in quale esperimento
  // { runs: documenti, bySid: sid → { office, marker }, eff: sid → { exp, variant, how, twice, office, marker } }
  map({ fresh = false } = {}) {
    const now = this.clock();
    if (!fresh && this.cache && now - this.cache.at < this.cacheMs) return this.cache.map;
    try { this.claim(now); } catch (e) { this.log('esperimenti: marcatori non letti (' + C.errClass(e) + ')'); }
    let docs = [];
    try { docs = this.coll().find({}, { limit: MAX_RUNS }); } catch {}
    const bySid = new Map();
    for (const d of docs) {
      if (typeof d.sid !== 'string' || !SID_RE.test(d.sid) || !HOWS.includes(d.how)) continue;
      const def = this.defs[d.experiment];
      if (!def || !def.variants.some(v => v.id === d.variant)) continue; // un esperimento cancellato o rovinato
      const e = bySid.get(d.sid) || { office: null, marker: null };
      e[d.how] = d;
      bySid.set(d.sid, e);
    }
    const eff = new Map();
    for (const [sid, e] of bySid) {
      const marker = e.marker && !e.marker.off ? e.marker : null;
      const office = e.office;
      if (!office && !marker) continue;
      const twice = !!(office && marker && (office.experiment !== marker.experiment || office.variant !== marker.variant));
      const d = office || marker;
      eff.set(sid, { exp: d.experiment, variant: d.variant, how: office ? 'office' : 'marker', twice, office, marker, t: Number(d.t) || 0, project: d.project || null });
    }
    const map = { runs: docs, bySid, eff };
    this.cache = { at: now, map };
    return map;
  }
  // i marcatori: le impronte con un mk di un esperimento delle opzioni, senza una corsa dal marcatore, diventano corse
  claim(now) {
    const mk = this.markers();
    if (!mk.size) return 0;
    const store = this.history.store;
    const rows = store.collection('fingerprints').find({ mk: { $in: [...mk.keys()] } }, { fields: ['mk', 'project', 't', 'v'], limit: MAX_RUNS });
    const c = this.coll();
    const fresh = [];
    for (const r of rows) {
      if (typeof r._id !== 'string' || !SID_RE.test(r._id) || typeof r.project !== 'string') continue;
      if (c.get(r._id + '|marker')) continue;
      const m = mk.get(r.mk);
      fresh.push({ sid: r._id, project: r.project, t: Number(r.t) || 0, ...m });
    }
    if (!fresh.length) return 0;
    const touched = new Set();
    store.transaction(() => {
      for (const f of fresh) {
        const doc = { _id: f.sid + '|marker', project: f.project, t: f.t, experiment: f.exp, variant: f.variant, sid: f.sid, ...this.setupOf(f.sid), at: now, how: 'marker', off: false };
        let office = null;
        try { office = c.get(f.sid + '|office'); } catch {}
        if (office && office.settings) doc.settings = office.settings; // l'istantanea non si riscrive mai
        c.put(doc);
        touched.add(f.exp);
      }
    });
    for (const id of touched) { const d = this.defs[id]; if (d) { if (!d.locked) d.locked = now; d.rev++; } }
    this.saveDefs();
    try { this.onChange(); } catch {}
    return fresh.length;
  }
  // la fine di una sessione (dalle sessioni dello storico; se manca, il suo inizio: più prudente), per onTime
  endOf(sid, t = 0) {
    let s = null;
    try { s = this.history.store.collection('sessions').get(sid); } catch {}
    const end = s && Number(s.end) > 0 ? Number(s.end) : s && Number(s.t) > 0 ? Number(s.t) : Number(t) || 0;
    return end;
  }
  // { v, setup, settings } dall'impronta salvata, se c'è (di questa versione e calcolata). settings: l'istantanea delle
  // opzioni se l'impronta è in tempo, se no null
  setupOf(sid) {
    let d = null;
    try { d = this.history.store.collection('fingerprints').get(sid); } catch {}
    if (!d || d.skipped || d.old || d.v !== this.version() || !isRecord(d.prompt)) return { v: null, setup: null, settings: null };
    try {
      const secret = this.secretOf();
      const fp = timely(require('./store').fromDoc(d), onTime(Number(d.at), this.endOf(sid, d.t)));
      return { v: d.v, setup: setupHashes(secret, fp), settings: settingsHash(secret, fp) };
    } catch { return { v: null, setup: null, settings: null }; }
  }

  // per kinds.js (K3, l'aggancio): { id, rev } dell'esperimento di una sessione, o null
  experimentOf(sid) {
    const e = this.map().eff.get(sid);
    if (!e) return null;
    const d = this.defs[e.exp];
    return d ? { id: d.id, rev: d.rev || 0 } : null;
  }

  // ---------------------------------------------------------------- il listato per la pagina (GET /api/experiments)
  listing({ fresh = true } = {}) {
    const m = this.map({ fresh });
    const projects = {};
    const runs = [];
    for (const [sid, e] of m.eff) {
      runs.push({ sid, experiment: e.exp, variant: e.variant, how: e.how, twice: e.twice, t: e.t, project: e.project ? this.canon(e.project) : null,
        office: e.office ? { experiment: e.office.experiment, variant: e.office.variant } : null, marker: e.marker ? { experiment: e.marker.experiment, variant: e.marker.variant } : null });
    }
    try { for (const r of runs) if (r.project && !(r.project in projects)) { const p = this.history.store.collection('projects').get(r.project); if (p && typeof p.name === 'string') projects[r.project] = p.name; } } catch {}
    runs.sort((a, b) => b.t - a.t || (a.sid < b.sid ? -1 : 1));
    const experiments = Object.values(this.defs).sort((a, b) => b.t - a.t || (a.id < b.id ? -1 : 1)).map(d => {
      const mine = runs.filter(r => r.experiment === d.id);
      const k = d.variants.length;
      const sch = schedule(d.id, k, Math.ceil((mine.length + 1) / (2 * k)) + 1);
      return { id: d.id, name: d.name, task: d.task, slug: d.slug, t: d.t, locked: d.locked, primary: d.primary, primaryChanged: d.primaryChanged, delta: { ...d.delta }, control: d.control,
        variants: d.variants.map(v => ({ id: v.id, name: v.name, layer: v.layer, control: v.id === d.control, marker: '[platypus-exp: ' + d.slug + ' / ' + v.name + ']', runs: mine.filter(r => r.variant === v.id).length })),
        runs: mine.length, twice: mine.filter(r => r.twice).length, last: mine.reduce((m, r) => Math.max(m, r.t || 0), 0) || null, planned: d.planned || null, plannedFrom: d.planned ? d.plannedFrom : null, next: d.variants[sch[mine.length]].id, order: schedule(d.id, k, 2).map(i => d.variants[i].name) };
    });
    const OW = PT.OUTCOME_WORD();
    return { ok: true, experiments, runs, projects, outcomes: OUTCOME_IDS.map(id => ({ id, type: TYPE_OF[id], name: OW[id] || id })), layers: LAYERS, minN: MIN_N, maxVariants: MAX_VARIANTS, maxName: MAX_NAME, maxTask: MAX_TASK };
  }

  // ---------------------------------------------------------------- i risultati (GET /api/experiments?id=)
  // opts.recompute: quante impronte ricalcolare al massimo (il giro del report, K8, ne chiede 0: legge solo lo storico)
  async results(id, { recompute } = {}) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return fail(400, 'experiment');
    const def = this.defs[id];
    if (!def) return fail(404, 'experiment');
    const m = this.map({ fresh: true });
    const fps = this.history.store.collection('fingerprints');
    const CS = require('./store');
    const V = this.version();
    let budget = Number.isInteger(recompute) && recompute >= 0 ? recompute : this.recompute, secret = null;
    try { secret = this.secretOf(); } catch {}
    const runs = [];
    const fill = [];
    for (const [sid, e] of m.eff) {
      if (e.exp !== id) continue;
      const tag = e.office || e.marker;
      const r = { sid, variant: e.variant, t: e.t, how: e.how, state: 'ok', fp: null, recomputed: false };
      runs.push(r);
      if (e.twice) { r.state = 'twice'; continue; }
      let live = false;
      try { live = !!this.liveOf(sid); } catch {}
      if (live) { r.state = 'running'; continue; }
      let d = null;
      try { d = fps.get(sid); } catch {}
      if ((!d || d.v !== V) && this.fingerprintOf && budget > 0) {
        budget--;
        let g = null;
        try { g = await this.fingerprintOf(sid); } catch {}
        try { d = fps.get(sid); } catch {}
        if (g && (g.status === 'computed' || g.status === 'stored') && g.fingerprint && !g.fingerprint.skipped) { r.fp = g.fingerprint; }
        else if (g && g.status === 'skipped') { r.state = 'skipped'; continue; }
        else if (g && g.status === 'old') { r.state = 'old'; continue; }
        else if (!d) { r.state = 'missing'; continue; }
      }
      if (!r.fp) {
        if (!d) { r.state = budget > 0 || !this.fingerprintOf ? 'missing' : 'pending'; continue; }
        if (d.skipped) { r.state = 'skipped'; continue; }
        if (d.v !== V || d.old) { r.state = budget > 0 || !this.fingerprintOf ? 'old' : 'pending'; continue; }
        r.fp = CS.fromDoc(d);
      }
      if (!r.fp || !r.fp.prompt) { r.state = 'missing'; r.fp = null; continue; }
      // in tempo (CMP-EXP-1, regola 1): calcolata entro un giorno dalla fine della corsa; allora H7 conta come misurata
      let at = d && Number(d.at);
      if (!Number.isFinite(at) || at <= 0) at = null;
      r.at = at;
      r.onTime = onTime(at, this.endOf(sid, e.t));
      r.fp = timely(r.fp, r.onTime);
      // l'istantanea delle opzioni: quella salvata (mai riscritta); se non c'è e l'impronta è in tempo, adesso (regola 2)
      const other = e.office && e.marker ? (tag === e.office ? e.marker : e.office) : null;
      const kept = tag.settings || (other && other.settings) || null;
      const snapNow = !kept && r.onTime ? settingsHash(secret, r.fp) : null;
      r.settings = kept || snapNow;
      // la preparazione salvata quando la corsa è stata messa; se non c'era, adesso (regola 6.3)
      if (secret) {
        const now = setupHashes(secret, r.fp);
        const f = { doc: tag };
        if (tag.setup && isRecord(tag.setup)) r.recomputed = LAYERS.some(l => tag.setup[l] !== now[l]);
        else { f.setup = now; f.v = r.fp.version; }
        if (snapNow) f.settings = snapNow;
        if (f.setup || f.settings) fill.push(f);
      }
    }
    if (fill.length) {
      try { this.history.store.transaction(() => { for (const f of fill) this.coll().put({ ...f.doc, ...(f.setup ? { v: f.v, setup: f.setup } : {}), ...(f.settings ? { settings: f.settings } : {}) }); }); } catch (e) { this.log('esperimenti: preparazione non salvata (' + C.errClass(e) + ')'); }
      this.invalidate();
    }
    const history = this.historyOf(def, runs);
    const res = analyse(def, runs, { history });
    this.freeze(def, res);
    return { ok: true, id, rev: def.rev || 0, result: describe(res, def), numbers: numbersOf(res) };
  }
  // le corse previste (K8, regola 2.1): la prima volta che esistono si fissano nelle opzioni, come locked, e non cambiano più
  freeze(def, res) {
    const p = res.planned;
    if (!p || p.frozen || def.planned) return false;
    def.planned = p.n; def.plannedFrom = p.from;
    p.frozen = true;
    this.saveDefs();
    return true;
  }
  // la variabilità di un esito nelle sessioni del progetto delle corse (regola 3.2: prima di 5 corse per variante),
  // solo per l'esito principale e solo se è una media
  historyOf(def, runs) {
    const id = def.primary;
    if (TYPE_OF[id] === 'prop') return {};
    const per = new Map();
    for (const r of runs) per.set(r.variant, (per.get(r.variant) || 0) + (r.fp ? 1 : 0));
    if (def.variants.every(v => (per.get(v.id) || 0) >= PILOT)) return {};
    const count = new Map();
    for (const [, e] of this.map().eff) if (e.exp === def.id && e.project) count.set(e.project, (count.get(e.project) || 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1])[0];
    if (!top) return {};
    const mine = new Set([...this.map().eff.keys()]);
    let keys = [top[0]];
    try { if (this.history.keys && typeof this.history.keys.allKeys === 'function') keys = [...new Set([top[0], ...this.history.keys.allKeys(top[0])])]; } catch {}
    const CS = require('./store');
    const V = this.version();
    const vals = [];
    try {
      for (const d of this.history.store.collection('fingerprints').find({ project: { $in: keys } }, { sort: { t: -1, _id: -1 }, limit: HISTORY_SCAN })) {
        if (mine.has(d._id) || d.v !== V || d.skipped || d.old || !isRecord(d.prompt)) continue;
        let g = null;
        try { g = PT.outcomeOf(CS.fromDoc(d), id); } catch {}
        if (g && Number.isFinite(g.v)) vals.push(g.v);
      }
    } catch {}
    if (vals.length < HISTORY_MIN) return {};
    return { [id]: { n: vals.length, mean: mean(vals), sd: Math.sqrt(variance(vals)) } };
  }

  // ---------------------------------------------------------------- le operazioni (POST /api/experiments)
  // { op, … } → { ok: false, status, reason } o { ok: true, id }. Gli errori dicono un codice, mai un nome né un id ricevuto
  apply(j) {
    if (!isRecord(j) || !OPS.includes(j.op)) return fail(400, 'op');
    const now = this.clock();
    const expId = x => (typeof x === 'string' && ID_RE.test(x) ? x : null);
    const sidOf = x => (typeof x === 'string' && SID_RE.test(x) ? x : null);
    let result = null;
    const changed = () => { this.invalidate(); try { this.onChange(); } catch {} };
    switch (j.op) {
      case 'create':
      case 'edit': {
        const editing = j.op === 'edit';
        const cur = editing ? this.defs[expId(j.id)] : null;
        if (editing && !expId(j.id)) return fail(400, 'experiment');
        if (editing && !cur) return fail(404, 'experiment');
        if (!editing && Object.keys(this.defs).length >= MAX_EXPERIMENTS) return fail(409, 'too-many');
        const locked = !!(cur && cur.locked);
        const next = cur ? JSON.parse(JSON.stringify(cur)) : { id: null, t: now, rev: 0, locked: null, primaryChanged: false, delta: {}, task: '' };
        if (j.name !== undefined || !editing) { const n = cleanName(j.name); if (!n) return fail(400, 'name'); next.name = n; }
        if (j.task !== undefined) { if (typeof j.task !== 'string') return fail(400, 'task'); next.task = cleanText(j.task, MAX_TASK) || ''; }
        // le corse previste dichiarate (K9, regola 2 dello statistico K9): come le varianti, si bloccano alla prima corsa
        const structural = ['slug', 'variants', 'control', 'delta', 'planned'].filter(k => j[k] !== undefined);
        if (locked && structural.length) return fail(409, 'locked');
        if (j.slug !== undefined) { if (typeof j.slug !== 'string' || !C.EXP_SLUG_RE.test(j.slug)) return fail(400, 'slug'); next.slug = j.slug; }
        else if (!editing) next.slug = slugOf(next.name) || null;
        if (j.variants !== undefined || !editing) {
          if (!Array.isArray(j.variants) || j.variants.length < MIN_VARIANTS || j.variants.length > MAX_VARIANTS) return fail(400, 'variants');
          const seen = new Set(), list = [];
          const taken = new Set();
          for (const v of j.variants) {
            if (!isRecord(v) || typeof v.name !== 'string' || !C.VARIANT_SLUG_RE.test(v.name) || seen.has(v.name.toLowerCase())) return fail(400, 'variants');
            if (v.layer !== undefined && v.layer !== null && !LAYERS.includes(v.layer)) return fail(400, 'layer');
            seen.add(v.name.toLowerCase());
            const vid = this.newId(taken); taken.add(vid);
            list.push({ id: vid, name: v.name, layer: v.layer || null });
          }
          const ci = j.control === undefined ? 0 : j.control;
          if (!Number.isInteger(ci) || ci < 0 || ci >= list.length) return fail(400, 'control');
          for (let i = 0; i < list.length; i++) { if (i === ci) list[i].layer = null; else if (!list[i].layer) return fail(400, 'layer'); }
          next.variants = list; next.control = list[ci].id;
        } else if (j.control !== undefined) return fail(400, 'control'); // il controllo non dichiara un livello: si sceglie con le varianti
        if (j.primary !== undefined) {
          if (!OUTCOME_IDS.includes(j.primary)) return fail(400, 'primary');
          if (locked && j.primary !== next.primary) next.primaryChanged = true; // regola 2.2: dopo i dati, tutto secondario
          next.primary = j.primary;
        } else if (!editing) next.primary = DEFAULT_PRIMARY;
        if (j.delta !== undefined) {
          if (!isRecord(j.delta)) return fail(400, 'delta');
          const dl = {};
          for (const [k, x] of Object.entries(j.delta)) {
            if (!OUTCOME_IDS.includes(k)) return fail(400, 'delta');
            if (x === null || x === '') continue;
            const c = cleanDelta(k, x);
            if (c === null) return fail(400, 'delta');
            dl[k] = c;
          }
          next.delta = dl;
        }
        if (j.planned !== undefined) {
          // vuoto: nessun numero dichiarato (K6 fissa il suo consiglio, CMP-STAT-34); un numero: da MIN_N in su
          if (j.planned === null || j.planned === '') { next.planned = null; next.plannedFrom = null; }
          else if (Number.isInteger(j.planned) && j.planned >= MIN_N && j.planned <= MAX_PLANNED) { next.planned = j.planned; next.plannedFrom = 'declared'; }
          else return fail(400, 'planned');
        }
        const id = cur ? cur.id : this.newId(new Set(Object.keys(this.defs)));
        if (!next.slug) next.slug = 'exp-' + id.slice(0, 6);
        if (Object.values(this.defs).some(d => d.id !== id && d.slug.toLowerCase() === next.slug.toLowerCase())) return fail(409, 'slug');
        next.id = id;
        if (editing) next.rev = (next.rev || 0) + 1;
        const clean = cleanDef(id, next);
        if (!clean) return fail(400, 'variants');
        this.defs[id] = clean;
        result = id;
        break;
      }
      case 'tag': {
        const id = expId(j.id), sid = sidOf(j.sid), vid = expId(j.variant);
        if (!id) return fail(400, 'experiment');
        if (!sid) return fail(400, 'session');
        if (!vid) return fail(400, 'variant');
        const def = this.defs[id];
        if (!def) return fail(404, 'experiment');
        if (!def.variants.some(v => v.id === vid)) return fail(404, 'variant');
        const where = this.locate(sid);
        if (where && where.demo) return fail(409, 'demo');
        if (!where) return fail(404, 'session');
        const doc = { _id: sid + '|office', project: where.project, t: where.t, experiment: id, variant: vid, sid, ...this.setupOf(sid), at: now, how: 'office', off: false };
        let prior = null;
        try { prior = this.coll().get(doc._id); } catch {}
        // l'istantanea delle opzioni non si riscrive mai: quella di prima (o della stessa sessione dal marcatore) resta
        let mark = null;
        try { mark = this.coll().get(sid + '|marker'); } catch {}
        const keep = (prior && prior.settings) || (mark && mark.settings) || null;
        if (keep) doc.settings = keep;
        if (prior && prior.experiment !== id && this.defs[prior.experiment]) this.defs[prior.experiment].rev++; // messa in un altro esperimento: lo lascia
        try { this.coll().put(doc); } catch (e) { this.log('esperimenti: corsa non salvata (' + C.errClass(e) + ')'); return fail(500, 'store'); }
        if (!def.locked) def.locked = now; // l'esito principale si blocca alla prima corsa (regola 2.2)
        def.rev++;
        result = id;
        break;
      }
      case 'untag':
      case 'resolve': {
        const sid = sidOf(j.sid);
        if (!sid) return fail(400, 'session');
        const e = this.map({ fresh: true }).bySid.get(sid);
        const office = e && e.office, marker = e && e.marker && !e.marker.off ? e.marker : null;
        let drop = null, park = null;
        if (j.op === 'untag') {
          if (j.how !== undefined && !HOWS.includes(j.how)) return fail(400, 'how');
          const how = j.how || (office ? 'office' : 'marker');
          if (how === 'office') { if (!office) return fail(409, 'not-tagged'); drop = office; }
          else { if (!marker) return fail(409, 'not-tagged'); park = marker; }
        } else {
          if (!HOWS.includes(j.keep)) return fail(400, 'keep');
          if (!office || !marker || (office.experiment === marker.experiment && office.variant === marker.variant)) return fail(409, 'not-twice');
          if (j.keep === 'office') park = marker; else drop = office;
        }
        const touched = (drop || park).experiment;
        try {
          this.history.store.transaction(() => {
            if (drop) this.coll().delete(drop._id);
            if (park) this.coll().put({ ...park, off: true });
          });
        } catch (e) { this.log('esperimenti: corsa non cambiata (' + C.errClass(e) + ')'); return fail(500, 'store'); }
        if (this.defs[touched]) this.defs[touched].rev++;
        result = touched;
        break;
      }
      case 'delete': {
        const id = expId(j.id);
        if (!id) return fail(400, 'experiment');
        if (!this.defs[id]) return fail(404, 'experiment');
        try { this.history.store.transaction(() => { this.coll().deleteMany({ experiment: id }); }); }
        catch (e) { this.log('esperimenti: non cancellato (' + C.errClass(e) + ')'); return fail(500, 'store'); }
        delete this.defs[id];
        result = id;
        break;
      }
    }
    this.saveDefs();
    changed();
    return { ok: true, id: result };
  }
  // dove sta una sessione: { project, t, demo } dall'impronta, dal riassunto o dall'ufficio
  locate(sid) {
    const store = this.history.store;
    let o = null;
    try { o = this.officeOf(sid); } catch {}
    if (o && o.demo) return { demo: true };
    for (const c of ['fingerprints', 'sessions']) {
      let d = null;
      try { d = store.collection(c).get(sid); } catch {}
      if (d && typeof d.project === 'string' && ID_RE.test(d.project)) return { project: d.project, t: Number(d.t) || 0 };
    }
    if (o && typeof o.project === 'string' && ID_RE.test(o.project)) return { project: o.project, t: Number(o.t) || 0 };
    return null;
  }

  // ---------------------------------------------------------------- "Dimentica questo progetto" (history.forgetProject)
  // le corse del progetto se ne vanno; un esperimento rimasto senza corse se ne va con i suoi nomi (era di quel progetto).
  // Restituisce quanti esperimenti se ne sono andati
  forget(keys, sessions) {
    const k = keys instanceof Set ? keys : new Set(keys || []);
    const ids = sessions instanceof Set ? sessions : new Set(sessions || []);
    let docs = [];
    try { docs = this.coll().find({}, { limit: MAX_RUNS }); } catch { return 0; }
    const gone = docs.filter(d => ids.has(d.sid) || k.has(d.project) || k.has(this.canon(d.project)));
    if (!gone.length) return 0;
    const touched = new Set(gone.map(d => d.experiment));
    try { this.history.store.transaction(() => { for (const d of gone) this.coll().delete(d._id); }); } catch (e) { this.log('esperimenti: dimentica non riuscito (' + C.errClass(e) + ')'); }
    const goneIds = new Set(gone.map(d => d._id));
    let removed = 0;
    for (const id of touched) {
      if (!this.defs[id]) continue;
      if (docs.some(d => d.experiment === id && !goneIds.has(d._id))) { this.defs[id].rev++; continue; }
      delete this.defs[id];
      removed++;
    }
    this.saveDefs();
    this.invalidate();
    try { this.onChange(); } catch {}
    return removed;
  }
}

// i numeri di un risultato per le prove e per K8 (solo numeri e id, nessuna parola)
function numbersOf(res) {
  return {
    tagged: res.tagged, primary: res.primary, declaredPrimary: res.declaredPrimary, primaryChanged: res.primaryChanged, family: res.family,
    variants: res.variants.map(v => ({ id: v.id, all: v.all, usable: v.usable, counted: v.counted.length, deviating: v.deviating.length, ref: v.ref ? v.ref.sid : null, versions: v.versions })),
    leftOut: res.leftOut.map(x => ({ sid: x.sid, why: x.why })),
    late: Object.keys(res.late),
    planned: res.planned ? { n: res.planned.n, from: res.planned.from, frozen: !!res.planned.frozen } : null,
    comparisons: res.comparisons.map(c => ({ variant: c.variant, layer: c.layer, badge: c.badge, ready: c.ready, clean: !!c.clean, partly: !!c.partlyChecked, nothing: c.nothing, notClean: c.notClean.map(n => n.layer), versionBad: !!(c.versionGap && c.versionGap.bad), U: c.U === undefined ? null : c.U, blocked: !!c.blocked, verdict: c.verdict,
      rows: c.rows.map(r => ({ outcome: r.outcome, type: r.type, unit: r.unit, primary: r.primary, nC: r.nC, nV: r.nV, tier: r.tier, pass: !!r.pass, p: r.cell ? r.cell.p : null, diff: r.cell ? r.cell.diff : null,
      a: r.cell ? r.cell.a : null, b: r.cell ? r.cell.b : null, lo: r.cell ? r.cell.lo : null, hi: r.cell ? r.cell.hi : null, advised: r.advised ? { n: r.advised.n === undefined ? null : r.advised.n, shown: r.advised.shown === undefined ? null : r.advised.shown, wait: !!r.advised.wait } : null })),
      weights: c.weights || null })),
    next: res.next,
  };
}

module.exports = {
  Experiments, FIELDS, FRESH_MS, onTime, timely, settingsHash, analyse, describe, numbersOf, runRange, cleanDefs, cleanDef, cleanDelta, slugOf, setupParts, setupKey, setupHashes, lateParts, ignored, setupChanges,
  advisedProp, advisedMean, advise, deltaOf, holm, orderIndex, schedule, orderText, pooledSd, plannedOf, badgeOf, BADGE_WORD, MAX_PLANNED, PLANNED_FROM, MIN_N,
  weightsOf, weightRow, costPerClosed, closedRuns, W_ROWS, // il peso degli strati (K7)
  SETUP_KEYS, BY_AGE, LAYERS, OUTCOME_IDS, TYPE_OF, DEFAULT_PRIMARY, MAX_VARIANTS, MAX_EXPERIMENTS, MAX_NAME, MAX_TASK, OPS, ID_RE, SID_RE, PILOT, U_HIGH, U_LOW, VERSION_GAP, Z975, Z80,
};
