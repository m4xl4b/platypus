'use strict';
// I tipi di lavoro (2.21, K3 di docs/plans/2.21-session-comparison.md, regole dello statistico in
// .review/2.21/statistician-k3-2026-12-10.md): l'osservazione confronta le sessioni solo dentro lo stesso tipo di lavoro.
//
// UN TIPO PER SESSIONE (una partizione: tipi che si sovrappongono conterebbero due volte la stessa sessione). La
// precedenza, dalla più forte:
//   1. un esperimento (K6, compare/experiments.js, con l'aggancio experimentOf): la sessione messa dall'ufficio o con il
//      marcatore nella prima richiesta sta nel suo esperimento, mai in un tipo;
//   2. un'etichetta di Max: la sessione l'ha messa lui in un tipo (source 'label');
//   3. la stessa prima richiesta nello stesso progetto, (progetto, P9), mai P9 da solo (source 'p9'): una richiesta
//      generica o ripetuta dà lo stesso hash in repository diversi;
//   4. niente. Il progetto da solo è un ambito, non un tipo: mescola lavori diversi.
//
// I TIPI AUTOMATICI. Due o più sessioni dello stesso progetto con lo stesso P9 formano un tipo "stessa prima
// richiesta". Restano virtuali (calcolati dalle impronte) finché Max non li tocca; il loro id è stabile e opaco:
// l'HMAC con la chiave dell'installazione (compare-key) di progetto e P9, 16 cifre, mai il P9 stesso. Quando Max li
// tocca (nome, unione, divisione, una sessione in più) diventano un documento con la regola (progetto, P9): le
// sessioni nuove con quella regola ci entrano da sole.
//
// LA COLLEZIONE `kinds`: un documento per tipo, con soli id, numeri e hash (nessun testo):
//   _id          16 cifre esadecimali: generato a caso, oppure l'id virtuale del tipo automatico
//   rev          sale a ogni cambio dei gruppi (chi c'è dentro, le regole); un nome nuovo non lo cambia
//   changedAt    quando è cambiato l'ultima volta; t: quando è nato
//   mergedInto   unito in un altro tipo (id), oppure null. Un tipo unito resta come segno, vuoto, perché un risultato
//                vecchio sappia dov'è finito il suo gruppo
//   members      le sessioni messe da Max: { s: sessione, t: il suo inizio, p: la chiave del progetto }, al massimo 200
//   rules        le regole automatiche (progetto, P9)
//   formerRules  le regole tolte da una divisione: le sessioni nuove con quel P9 restano "da sistemare", in nessuno dei
//                due lati, finché Max non le mette (non si sa da che parte stanno)
//   projects     le chiavi dei progetti che il tipo tocca (per "Dimentica"); project: la chiave se è una sola
//
// I NOMI non stanno nello store: sono nelle opzioni di Platypus (settings.json, kindNames: id → nome), corti, senza
// caratteri di controllo, e vanno solo alla pagina che li mostra (GET /api/kinds). Mai nei registri, mai negli errori.
//
// OGNI RISULTATO che usa un tipo porta (kindId, rev): changedSince(id, rev) dice se i gruppi sono cambiati da allora.
//
// "DIMENTICA" e CONSERVAZIONE: il progetto dimenticato esce da ogni tipo (sessioni e regole); un tipo rimasto vuoto
// se ne va con il suo nome; i segni dei tipi uniti che toccano il progetto se ne vanno. La conservazione toglie le
// sessioni scadute (come le sessioni: lo stesso inizio e gli stessi giorni) e i segni vecchi.
//
// I CLUSTER delle prime richieste (embed/) non sono qui (CMP-STAT-1: la cache dei vettori tiene uno sha1 semplice
// del testo): nessuna prima richiesta va al motore del significato.
//
// LA PAGINA dei tipi non mostra mai un risultato (nessun numero degli esiti, nessun costo, nessun errore): decidere i
// gruppi guardando i risultati fabbrica associazioni (CMP-STAT-5). Il listato porta solo date, progetti, lingua,
// lunghezza della prima richiesta a fasce e quante impronte servono ai confronti di gruppo.

const crypto = require('crypto');
const { hmac } = require('./common');
const { MIN_N } = require('../experiments');

const SID_RE = /^[A-Za-z0-9._:-]{1,120}$/;  // come compare/history.js
const ID_RE = /^[0-9a-f]{16}$/;
const MAX_MEMBERS = 200;                     // il tetto degli elenchi della guardia (privacy.js MAX_LIST)
const MAX_RULES = 20;
const MAX_MERGE = 20;
const MAX_NAME = 60;
const MAX_NAMES = 1000;
const MAX_SCAN = 5000;                       // le impronte più recenti lette per un listato
const CACHE_MS = 10000;
const MIN_PATTERNS = 2 * MIN_N;              // impronte utilizzabili che servono a PATTERNS (K5): 2 × MIN_N
const OPS = ['create', 'assign', 'unassign', 'rename', 'merge', 'split'];

// ---------------------------------------------------------------- la dichiarazione per la guardia
const RULE = { project: 'hash', p9: 'hash' };
const FIELDS = {
  rev: 'number', changedAt: 'number', mergedInto: 'hash',
  members: [{ s: 'name', t: 'number', p: 'hash' }],
  rules: [RULE], formerRules: [RULE],
  projects: ['hash'],
};

// ---------------------------------------------------------------- nomi (solo nelle opzioni)
// un nome scritto da Max: niente caratteri di controllo né di direzione del testo, spazi compattati, al massimo 60
function cleanName(v) {
  if (typeof v !== 'string') return null;
  return v.slice(0, 4 * MAX_NAME).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
}
// la mappa dei nomi dalle opzioni: solo id validi e nomi puliti, non vuoti
function cleanNames(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [id, v] of Object.entries(obj)) {
    if (Object.keys(out).length >= MAX_NAMES) break;
    const n = cleanName(v);
    if (ID_RE.test(id) && n) out[id] = n;
  }
  return out;
}

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const ruleKey = (project, p9) => project + '|' + p9;
const uniq = a => [...new Set(a)];
// la lunghezza della prima richiesta a fasce (P2, token): un'informazione per riconoscere le sessioni, non un risultato
const lenBucket = n => (!Number.isFinite(n) ? null : n < 50 ? 'short' : n < 300 ? 'medium' : 'long');
const fail = (status, reason) => ({ ok: false, status, reason });
// un documento letto dallo store con gli elenchi sempre presenti (uno scritto a mano o rovinato non fa cadere niente)
const listOf = (a, ok) => (Array.isArray(a) ? a.filter(ok) : []);
const isMember = m => isRecord(m) && typeof m.s === 'string' && SID_RE.test(m.s) && typeof m.p === 'string' && ID_RE.test(m.p);
const isRule = r => isRecord(r) && typeof r.project === 'string' && ID_RE.test(r.project) && typeof r.p9 === 'string' && ID_RE.test(r.p9);
function normal(d) {
  return { ...d, members: listOf(d.members, isMember), rules: listOf(d.rules, isRule), formerRules: listOf(d.formerRules, isRule), projects: listOf(d.projects, p => typeof p === 'string' && ID_RE.test(p)) };
}

class Kinds {
  // history: lo storico (store, keys); secret(): la chiave degli hash (compare-key); names: kindNames dalle opzioni;
  // saveNames(names): li riscrive nelle opzioni; experimentOf(sid): { id, rev } del marcatore di un esperimento (K6)
  constructor({ history, secret, names = {}, saveNames = () => {}, experimentOf = () => null, clock = Date.now, log = () => {},
    version = () => require('./fingerprint').VERSION, cacheMs = CACHE_MS } = {}) {
    this.history = history;
    this.secretOf = typeof secret === 'function' ? secret : () => secret;
    this.namesMap = cleanNames(names);
    this.saveNamesFn = saveNames;
    this.experimentOf = experimentOf;
    this.clock = clock;
    this.log = log;
    this.version = version;
    this.cacheMs = cacheMs;
    this.cache = null; // { at, view }
  }

  coll() { return this.history.store.collection('kinds'); }
  canon(k) { try { return k && this.history.keys && typeof this.history.keys.canonical === 'function' ? this.history.keys.canonical(k) : k; } catch { return k; } }
  invalidate() { this.cache = null; }
  // l'id di un tipo automatico: stabile e opaco, mai il P9
  virtualId(project, p9) { return hmac(this.secretOf(), 'kind\n' + project + '\n' + p9); }
  newId(taken) { for (;;) { const id = crypto.randomBytes(8).toString('hex'); if (!taken.has(id)) return id; } }

  // ---------------------------------------------------------------- la vista: chi sta in quale tipo
  view({ fresh = false } = {}) {
    const now = this.clock();
    if (!fresh && this.cache && now - this.cache.at < this.cacheMs) return this.cache.view;
    const view = this.compute();
    this.cache = { at: now, view };
    return view;
  }
  compute() {
    const store = this.history.store;
    let docs = [];
    try { docs = this.coll().find({}).map(normal); } catch {}
    const byId = new Map(docs.map(d => [d._id, d]));
    const live = docs.filter(d => !d.mergedInto);
    const explicit = new Map(); // sessione → il tipo dove l'ha messa Max
    for (const d of live) for (const m of d.members || []) if (m && typeof m.s === 'string' && !explicit.has(m.s)) explicit.set(m.s, d._id);
    const ruleOf = new Map(), former = new Map();
    for (const d of live) {
      for (const r of d.rules || []) { const k = ruleKey(this.canon(r.project), r.p9); if (!ruleOf.has(k)) ruleOf.set(k, d._id); }
      for (const r of d.formerRules || []) { const k = ruleKey(this.canon(r.project), r.p9); if (!former.has(k)) former.set(k, new Set()); former.get(k).add(d._id); }
    }
    // le sessioni: dalle impronte (le più recenti), più quelle messe da Max che non ci sono
    const V = this.version();
    const sessions = new Map();
    const fromFp = r => {
      const P = isRecord(r.prompt) ? r.prompt : {};
      const p9 = P.P9 && typeof P.P9.value === 'string' && ID_RE.test(P.P9.value) ? P.P9.value : null;
      const tokens = P.P2 && isRecord(P.P2.value) ? Number(P.P2.value.tokens) : NaN;
      const lang = P.P5 && typeof P.P5.value === 'string' ? P.P5.value : null;
      return { sid: r._id, t: Number(r.t) || 0, project: typeof r.project === 'string' && ID_RE.test(r.project) ? this.canon(r.project) : null, p9, usable: r.v === V && !r.skipped && !r.old, fingerprint: true, skipped: typeof r.skipped === 'string' ? r.skipped : null, old: !!r.old || r.v !== V, lang, len: lenBucket(tokens) };
    };
    const FPF = ['project', 't', 'v', 'skipped', 'old', 'prompt.P9.value', 'prompt.P2.value.tokens', 'prompt.P5.value'];
    let rows = [];
    try { rows = store.collection('fingerprints').find({}, { sort: { t: -1, _id: -1 }, limit: MAX_SCAN, fields: FPF }); } catch {}
    for (const r of rows) if (typeof r._id === 'string' && SID_RE.test(r._id)) sessions.set(r._id, fromFp(r));
    for (const d of live) for (const m of d.members || []) {
      if (!m || sessions.has(m.s)) continue;
      let r = null;
      try { r = store.collection('fingerprints').get(m.s); } catch {}
      sessions.set(m.s, r ? fromFp(r) : { sid: m.s, t: Number(m.t) || 0, project: m.p ? this.canon(m.p) : null, p9: null, usable: false, fingerprint: false, lang: null, len: null });
    }
    // un tipo per sessione, con la precedenza
    const entry = new Map(), cand = new Map(), unplaced = [];
    for (const s of sessions.values()) {
      let ex = null;
      try { ex = this.experimentOf(s.sid); } catch {}
      if (ex && typeof ex.id === 'string' && ID_RE.test(ex.id)) { entry.set(s.sid, { id: ex.id, rev: Number(ex.rev) || 0, source: 'experiment' }); continue; }
      if (explicit.has(s.sid)) { const id = explicit.get(s.sid); entry.set(s.sid, { id, rev: byId.get(id).rev || 0, source: 'label' }); continue; }
      if (!s.p9 || !s.project) { entry.set(s.sid, { id: null, rev: 0, source: null }); continue; }
      const k = ruleKey(s.project, s.p9);
      if (ruleOf.has(k)) { const id = ruleOf.get(k); entry.set(s.sid, { id, rev: byId.get(id).rev || 0, source: 'p9' }); continue; }
      if (former.has(k)) { const near = [...former.get(k)].sort(); entry.set(s.sid, { id: null, rev: 0, source: null, unplaced: true, near }); unplaced.push(s.sid); continue; }
      if (!cand.has(k)) cand.set(k, []);
      cand.get(k).push(s);
    }
    // i tipi automatici virtuali: almeno due sessioni con la stessa (progetto, P9)
    const virtual = new Map(); // id → { project, p9 }
    for (const list of cand.values()) {
      if (list.length < 2) { for (const s of list) entry.set(s.sid, { id: null, rev: 0, source: null }); continue; }
      const { project, p9 } = list[0];
      let id = null;
      try { id = this.virtualId(project, p9); } catch { id = null; }
      for (const s of list) entry.set(s.sid, id ? { id, rev: 0, source: 'p9' } : { id: null, rev: 0, source: null });
      if (id) virtual.set(id, { project, p9 });
    }
    // i tipi, con le loro sessioni
    const kinds = new Map();
    const add = (id, base) => { if (!kinds.has(id)) kinds.set(id, { sessions: [], usable: 0, ...base }); return kinds.get(id); };
    for (const d of live) add(d._id, { id: d._id, rev: d.rev || 0, changedAt: d.changedAt || 0, t: d.t || 0, virtual: false, mergedInto: null, rule: (d.rules || []).length > 0, split: (d.formerRules || []).length > 0, placed: (d.members || []).length });
    for (const [id] of virtual) add(id, { id, rev: 0, changedAt: 0, t: 0, virtual: true, mergedInto: null, rule: true, split: false, placed: 0 });
    for (const [sid, e] of entry) {
      if (!e.id || e.source === 'experiment' || !kinds.has(e.id)) continue;
      const k = kinds.get(e.id), s = sessions.get(sid);
      k.sessions.push(sid);
      if (s.usable) k.usable++;
    }
    for (const k of kinds.values()) {
      const ss = k.sessions.map(sid => sessions.get(sid)).sort((a, b) => b.t - a.t || (a.sid < b.sid ? -1 : 1));
      k.sessions = ss.map(s => s.sid);
      k.n = ss.length;
      k.source = k.rule ? 'p9' : 'label';
      k.projects = uniq(ss.map(s => s.project).filter(Boolean)).sort();
      const d = byId.get(k.id);
      if (d) k.projects = uniq([...k.projects, ...(d.projects || []).map(p => this.canon(p))]).sort();
      k.enough = k.usable >= MIN_PATTERNS;
    }
    // truncated: c'erano più impronte di quante se ne leggono; le più vecchie non hanno un tipo automatico (CMP-KINDS-4)
    return { at: this.clock(), docs: byId, live, sessions, entry, kinds, virtual, unplaced, ruleOf, former, truncated: rows.length >= MAX_SCAN };
  }

  // ---------------------------------------------------------------- per K4, K5, K8
  // il tipo di una sessione: { id, rev, source: 'label' | 'p9' | 'experiment' | null } (più unplaced e near se da sistemare)
  kindOf(sid, opts) {
    const e = typeof sid === 'string' ? this.view(opts).entry.get(sid) : null;
    if (!e) return { id: null, rev: 0, source: null };
    return e.unplaced ? { id: null, rev: 0, source: null, unplaced: true, near: e.near.slice() } : { id: e.id, rev: e.rev, source: e.source };
  }
  // i tipi vivi: { id, rev, changedAt, source, virtual, sessions, n, usable, enough, projects, placed, split }
  kinds(opts) {
    return [...this.view(opts).kinds.values()].map(k => ({ ...k, sessions: k.sessions.slice(), projects: k.projects.slice() }))
      .sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1));
  }
  // un tipo per id, anche unito o sparito: { id, rev, mergedInto } oppure null
  stamp(id, opts) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    const v = this.view(opts);
    const k = v.kinds.get(id);
    if (k) return { id, rev: k.rev, mergedInto: null };
    const d = v.docs.get(id);
    return d ? { id, rev: d.rev || 0, mergedInto: d.mergedInto || null } : null;
  }
  // un risultato fatto con (id, rev): i gruppi sono cambiati da allora? (unito, sparito, o rev diverso)
  changedSince(id, rev, opts) {
    const s = this.stamp(id, opts);
    return !s || !!s.mergedInto || s.rev !== rev;
  }

  // ---------------------------------------------------------------- i nomi
  names() { return { ...this.namesMap }; }
  nameOf(id) { return this.namesMap[id] || null; }
  saveNames() { try { this.saveNamesFn(this.names()); } catch (e) { this.log('tipi di lavoro: nomi non salvati'); } }
  // via i nomi dei tipi che non ci sono più (vivi o uniti); true se è cambiato qualcosa
  gcNames(docs) {
    let changed = false;
    for (const id of Object.keys(this.namesMap)) {
      const d = docs.get(id);
      if (!d || d.mergedInto) { delete this.namesMap[id]; changed = true; }
    }
    return changed;
  }

  // ---------------------------------------------------------------- il listato per la pagina (GET /api/kinds)
  // fresh: false dopo un'operazione, che ha appena rifatto la vista (CMP-KINDS-4: una vista per POST, non tre)
  listing({ fresh = true } = {}) {
    const v = this.view({ fresh });
    if (this.gcNames(v.docs)) this.saveNames();
    let projectNames = {};
    const keys = new Set();
    for (const s of v.sessions.values()) if (s.project) keys.add(s.project);
    try {
      for (const k of keys) { const p = this.history.store.collection('projects').get(k); if (p && typeof p.name === 'string') projectNames[k] = p.name; }
    } catch { projectNames = {}; }
    const sessions = [...v.sessions.values()].sort((a, b) => b.t - a.t || (a.sid < b.sid ? -1 : 1)).map(s => {
      const e = v.entry.get(s.sid) || {};
      const out = { sid: s.sid, t: s.t, project: s.project, kind: e.id || null, source: e.source || null, usable: s.usable, fingerprint: s.fingerprint, skipped: s.skipped || null, old: !!s.old, lang: s.lang, len: s.len };
      if (e.unplaced) { out.unplaced = true; out.near = e.near.slice(); }
      return out;
    });
    return { ok: true, kinds: this.kinds({ fresh: false }), sessions, names: this.names(), projects: projectNames, minPatterns: MIN_PATTERNS, maxMembers: MAX_MEMBERS, maxScan: MAX_SCAN, truncated: !!v.truncated };
  }

  // ---------------------------------------------------------------- le operazioni (POST /api/kinds)
  // { op, … } → { ok, status, reason } o { ok: true, id, rev }. Ogni ingresso si controlla qui; gli errori dicono un
  // codice, mai il nome né un id ricevuto
  apply(j) {
    if (!isRecord(j) || !OPS.includes(j.op)) return fail(400, 'op');
    const v = this.view({ fresh: true });
    const now = this.clock();
    const namesBefore = this.names();
    const name = j.name === undefined ? undefined : cleanName(j.name);
    if (name === null) return fail(400, 'name');
    const sids = (min, max) => {
      if (!Array.isArray(j.sessions) || j.sessions.length < min || j.sessions.length > max) return null;
      if (!j.sessions.every(s => typeof s === 'string' && SID_RE.test(s))) return null;
      const u = uniq(j.sessions);
      return u.length === j.sessions.length ? u : null;
    };
    const kindId = x => (typeof x === 'string' && ID_RE.test(x) ? x : null);
    // un tipo su cui si può lavorare: vivo nello store, oppure virtuale (allora si scrive com'è, con la sua regola)
    const work = new Map(); // id → documento da scrivere
    const del = new Set();
    const target = id => {
      if (work.has(id)) return work.get(id);
      const d = v.docs.get(id);
      if (d && !d.mergedInto) { const c = normal(JSON.parse(JSON.stringify(d))); work.set(id, c); return c; }
      const vt = v.virtual.get(id);
      if (vt) { const c = { _id: id, t: now, rev: 0, changedAt: now, mergedInto: null, members: [], rules: [{ project: vt.project, p9: vt.p9 }], formerRules: [], projects: [vt.project] }; work.set(id, c); return c; }
      if (d && d.mergedInto) return { merged: true };
      return null;
    };
    const bump = d => { d.rev = (d.rev || 0) + 1; d.changedAt = now; };
    // dove sta una sessione (inizio e progetto): dalla vista, oppure dal suo riassunto
    const locate = sid => {
      const s = v.sessions.get(sid);
      if (s && s.project) return { s: sid, t: s.t || 0, p: s.project };
      try { const d = this.history.store.collection('sessions').get(sid); if (d && typeof d.project === 'string' && ID_RE.test(d.project)) return { s: sid, t: Number(d.t) || 0, p: this.canon(d.project) }; } catch {}
      return null;
    };
    // toglie le sessioni da ogni tipo dove le ha messe Max (tranne keep)
    const takeOut = (list, keep = null) => {
      const set = new Set(list);
      for (const d of v.live) {
        if (d._id === keep || !(d.members || []).some(m => set.has(m.s))) continue;
        const w = target(d._id);
        w.members = w.members.filter(m => !set.has(m.s));
        bump(w);
      }
    };
    const placeable = list => {
      const out = [];
      for (const sid of list) {
        const e = v.entry.get(sid);
        if (e && e.source === 'experiment') return { error: fail(409, 'experiment') };
        const m = locate(sid);
        if (!m) return { error: fail(404, 'session') };
        out.push(m);
      }
      return { members: out };
    };
    let result = null;
    switch (j.op) {
      case 'create': {
        const list = sids(1, MAX_MEMBERS);
        if (!list) return fail(400, 'sessions');
        const p = placeable(list);
        if (p.error) return p.error;
        takeOut(list);
        const id = this.newId(new Set([...v.docs.keys(), ...v.virtual.keys()]));
        work.set(id, { _id: id, t: now, rev: 1, changedAt: now, mergedInto: null, members: p.members, rules: [], formerRules: [], projects: [] });
        if (name) this.namesMap[id] = name;
        result = id;
        break;
      }
      case 'assign': {
        const id = kindId(j.kind), list = sids(1, MAX_MEMBERS);
        if (!id) return fail(400, 'kind');
        if (!list) return fail(400, 'sessions');
        const t0 = target(id);
        if (!t0) return fail(404, 'kind');
        if (t0.merged) return fail(409, 'merged');
        const p = placeable(list);
        if (p.error) return p.error;
        takeOut(list, id);
        const t = target(id);
        const have = new Set(t.members.map(m => m.s));
        const fresh = p.members.filter(m => !have.has(m.s));
        if (t.members.length + fresh.length > MAX_MEMBERS) return fail(409, 'too-many');
        if (fresh.length) { t.members.push(...fresh); bump(t); }
        result = id;
        break;
      }
      case 'unassign': {
        const list = sids(1, MAX_MEMBERS);
        if (!list) return fail(400, 'sessions');
        for (const sid of list) {
          const e = v.entry.get(sid);
          if (!e || !e.id) return fail(409, 'not-placed');
          if (e.source === 'p9') return fail(409, 'automatic'); // una sessione della regola: si divide, o si mette altrove
          if (e.source === 'experiment') return fail(409, 'experiment');
        }
        takeOut(list);
        break;
      }
      case 'rename': {
        const id = kindId(j.kind);
        if (!id) return fail(400, 'kind');
        if (name === undefined) return fail(400, 'name');
        const t = target(id);
        if (!t) return fail(404, 'kind');
        if (t.merged) return fail(409, 'merged');
        if (name) this.namesMap[id] = name; else delete this.namesMap[id];
        if (Object.keys(this.namesMap).length > MAX_NAMES) { delete this.namesMap[id]; return fail(409, 'too-many'); }
        if (v.docs.has(id)) work.delete(id); // un tipo già scritto non cambia: il nome sta nelle opzioni
        result = id;
        break;
      }
      case 'merge': {
        if (!Array.isArray(j.kinds) || j.kinds.length < 2 || j.kinds.length > MAX_MERGE || !j.kinds.every(kindId) || uniq(j.kinds).length !== j.kinds.length) return fail(400, 'kinds');
        const src = [];
        for (const id of j.kinds) {
          const t = target(id);
          if (!t) return fail(404, 'kind');
          if (t.merged) return fail(409, 'merged');
          src.push(t);
        }
        const members = [], seen = new Set();
        for (const t of src) for (const m of t.members) if (!seen.has(m.s)) { seen.add(m.s); members.push(m); }
        const rk = r => ruleKey(r.project, r.p9);
        const rules = uniq(src.flatMap(t => t.rules).map(r => JSON.stringify({ project: r.project, p9: r.p9 }))).map(s => JSON.parse(s));
        const rset = new Set(rules.map(rk));
        const formerRules = uniq(src.flatMap(t => t.formerRules).map(r => JSON.stringify({ project: r.project, p9: r.p9 }))).map(s => JSON.parse(s)).filter(r => !rset.has(rk(r)));
        if (members.length > MAX_MEMBERS) return fail(409, 'too-many');
        if (rules.length > MAX_RULES || formerRules.length > MAX_RULES) return fail(409, 'too-many');
        const id = this.newId(new Set([...v.docs.keys(), ...v.virtual.keys()]));
        work.set(id, { _id: id, t: now, rev: 1, changedAt: now, mergedInto: null, members, rules, formerRules, projects: [] });
        const first = j.kinds.map(k => this.namesMap[k]).find(Boolean);
        for (const t of src) {
          t.projects = uniq([...(t.projects || []), ...t.members.map(m => m.p), ...t.rules.map(r => r.project), ...t.formerRules.map(r => r.project)]);
          t.mergedInto = id; t.members = []; t.rules = []; t.formerRules = [];
          bump(t);
          delete this.namesMap[t._id];
        }
        if (name || first) this.namesMap[id] = name || first;
        result = id;
        break;
      }
      case 'split': {
        const id = kindId(j.kind), list = sids(1, MAX_MEMBERS);
        if (!id) return fail(400, 'kind');
        if (!list) return fail(400, 'sessions');
        const k = v.kinds.get(id);
        const t = target(id);
        if (!t) return fail(404, 'kind');
        if (t.merged) return fail(409, 'merged');
        const all = k ? k.sessions : [];
        const inKind = new Set(all);
        if (!list.every(s => inKind.has(s))) return fail(409, 'not-member');
        if (list.length >= all.length) return fail(409, 'all');
        const moved = new Set(list);
        const mem = sid => t.members.find(m => m.s === sid) || locate(sid);
        const movedMembers = list.map(mem);
        if (movedMembers.some(m => !m)) return fail(404, 'session');
        const hadRules = t.rules.length > 0;
        if (hadRules) {
          // la regola automatica se ne va: chi resta viene scritto come messo da Max; le sessioni nuove con quel P9
          // restano da sistemare
          const rest = all.filter(sid => !moved.has(sid)).map(mem);
          if (rest.some(m => !m)) return fail(404, 'session');
          if (rest.length > MAX_MEMBERS) return fail(409, 'too-many');
          t.members = rest;
          t.formerRules = [...t.formerRules, ...t.rules].slice(0, MAX_RULES);
        } else t.members = t.members.filter(m => !moved.has(m.s));
        const formerRules = hadRules ? t.rules.slice(0, MAX_RULES) : [];
        t.rules = [];
        bump(t);
        const nid = this.newId(new Set([...v.docs.keys(), ...v.virtual.keys()]));
        work.set(nid, { _id: nid, t: now, rev: 1, changedAt: now, mergedInto: null, members: movedMembers, rules: [], formerRules, projects: [] });
        if (name) this.namesMap[nid] = name;
        result = nid;
        break;
      }
    }
    // i tipi rimasti vuoti se ne vanno (con il nome, e con i segni dei tipi uniti in loro)
    for (const [id, d] of work) {
      if (d.mergedInto) continue;
      if (!d.members.length && !d.rules.length) { work.delete(id); if (v.docs.has(id)) del.add(id); delete this.namesMap[id]; }
    }
    this.chainOf(v.docs, del);
    try { this.write(work, del); }
    catch (e) { this.log('tipi di lavoro: non salvati (' + (e && e.code || 'errore') + ')'); this.namesMap = namesBefore; return fail(500, 'store'); }
    this.saveNames();
    this.invalidate();
    this.view({ fresh: true }); // la vista nuova, una volta: la usano il timbro qui e il listato della risposta
    const st = result ? this.stamp(result) : null;
    return { ok: true, id: result, rev: st ? st.rev : 0 };
  }

  // i segni dei tipi uniti in un tipo che se ne va, anche a catena
  chainOf(docs, del) {
    let grew = true;
    while (grew) {
      grew = false;
      for (const d of docs.values()) if (d.mergedInto && del.has(d.mergedInto) && !del.has(d._id)) { del.add(d._id); delete this.namesMap[d._id]; grew = true; }
    }
  }
  // scrive in una transazione: progetti calcolati, `project` se è uno solo
  write(work, del) {
    if (!work.size && !del.size) return;
    const c = this.coll();
    this.history.store.transaction(() => {
      for (const id of del) c.delete(id);
      for (const d of work.values()) {
        if (!d.mergedInto) d.projects = uniq([...d.members.map(m => m.p), ...d.rules.map(r => r.project), ...d.formerRules.map(r => r.project)]).sort();
        const doc = { _id: d._id, t: d.t || this.clock(), rev: d.rev || 0, changedAt: d.changedAt || 0, mergedInto: d.mergedInto || null, members: d.members, rules: d.rules, formerRules: d.formerRules, projects: d.projects || [] };
        if (doc.projects.length === 1) doc.project = doc.projects[0];
        c.put(doc);
      }
    });
  }

  // ---------------------------------------------------------------- "Dimentica questo progetto" (history.forgetProject)
  // keys: le chiavi del progetto (con gli alias); sessions: le sue sessioni. Restituisce quanti tipi se ne sono andati
  forget(keys, sessions) {
    const k = keys instanceof Set ? keys : new Set(keys || []);
    const ids = sessions instanceof Set ? sessions : new Set(sessions || []);
    let docs = [];
    try { docs = this.coll().find({}).map(normal); } catch { return 0; }
    const now = this.clock();
    const byId = new Map(docs.map(d => [d._id, d]));
    const work = new Map(), del = new Set();
    const touches = d => (d.projects || []).some(p => k.has(p) || k.has(this.canon(p)));
    for (const d of docs) {
      if (d.mergedInto) { if (touches(d)) del.add(d._id); continue; }
      const gone = m => ids.has(m.s) || k.has(m.p) || k.has(this.canon(m.p));
      const keep = r => !k.has(r.project) && !k.has(this.canon(r.project));
      const members = (d.members || []).filter(m => !gone(m));
      const rules = (d.rules || []).filter(keep), formerRules = (d.formerRules || []).filter(keep);
      if (members.length === (d.members || []).length && rules.length === (d.rules || []).length && formerRules.length === (d.formerRules || []).length) continue;
      if (!members.length && !rules.length) { del.add(d._id); continue; }
      work.set(d._id, { ...d, members, rules, formerRules, rev: (d.rev || 0) + 1, changedAt: now });
    }
    for (const id of del) delete this.namesMap[id];
    this.chainOf(byId, del);
    for (const id of del) work.delete(id);
    try { this.write(work, del); } catch (e) { this.log('tipi di lavoro: dimentica non riuscito (' + (e && e.code || 'errore') + ')'); }
    const after = new Map(byId);
    for (const id of del) after.delete(id);
    this.gcNames(after);
    this.saveNames();
    this.invalidate();
    return del.size;
  }

  // ---------------------------------------------------------------- conservazione (retention.js)
  // cutoff: l'inizio più vecchio che le sessioni tengono (null: per sempre). Toglie le sessioni scadute, i segni dei
  // tipi uniti più vecchi, i tipi rimasti vuoti (anche quelli con una regola che non trova più nessuna sessione)
  prune({ cutoff = null } = {}) {
    const out = { sessions: 0, kinds: 0 };
    let docs = [];
    try { docs = this.coll().find({}).map(normal); } catch { return out; }
    const now = this.clock();
    const work = new Map(), del = new Set();
    for (const d of docs) {
      if (d.mergedInto) { if (cutoff !== null && (d.changedAt || 0) < cutoff) del.add(d._id); continue; }
      if (cutoff === null) continue;
      const members = (d.members || []).filter(m => (Number(m.t) || 0) >= cutoff);
      if (members.length === (d.members || []).length) continue;
      out.sessions += (d.members || []).length - members.length;
      work.set(d._id, { ...d, members, rev: (d.rev || 0) + 1, changedAt: now });
    }
    const byId = new Map(docs.map(d => [d._id, d]));
    try { this.write(work, new Set()); } catch (e) { this.log('tipi di lavoro: conservazione non riuscita (' + (e && e.code || 'errore') + ')'); return out; }
    this.invalidate();
    // vuoti: nessuna sessione, né messa da Max né trovata dalla regola (cercata nelle impronte, anche le più vecchie)
    const fps = this.history.store.collection('fingerprints');
    const allKeys = p => { try { return this.history.keys && typeof this.history.keys.allKeys === 'function' ? uniq([p, ...this.history.keys.allKeys(p)]) : [p]; } catch { return [p]; } };
    const found = r => { try { return fps.find({ project: { $in: allKeys(r.project) }, 'prompt.P9.value': r.p9 }, { limit: 1, fields: [] }).length > 0; } catch { return true; } };
    for (const d of docs) {
      if (d.mergedInto || del.has(d._id)) continue;
      const members = work.has(d._id) ? work.get(d._id).members : d.members;
      if (!members.length && !d.rules.some(found)) del.add(d._id);
    }
    for (const id of del) delete this.namesMap[id];
    this.chainOf(byId, del);
    try { this.write(new Map(), del); } catch (e) { this.log('tipi di lavoro: conservazione non riuscita (' + (e && e.code || 'errore') + ')'); }
    out.kinds = del.size;
    const after = new Map(byId);
    for (const id of del) after.delete(id);
    if (this.gcNames(after) || del.size) this.saveNames();
    this.invalidate();
    return out;
  }
}

module.exports = { Kinds, FIELDS, cleanName, cleanNames, SID_RE, ID_RE, MAX_MEMBERS, MAX_RULES, MAX_MERGE, MAX_NAME, MIN_PATTERNS, OPS };
