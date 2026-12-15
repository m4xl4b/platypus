#!/usr/bin/env node
'use strict';
// Prove dell'UFFICIO del confronto (2.21, K8 di docs/plans/2.21-session-comparison.md; regole dello statistico in
// .review/2.21/statistician-k8-2026-12-11.md, CMP-STAT-14, -33..36; proposta del ux-reviewer in
// .review/2.21/ux-reviewer-k8-2026-12-11.md, CMP-UX-16..21; CMP-PRIV-5):
//   - la riga del report sugli SCHEMI: la regola dei punti di controllo contro la simulazione dello statistico (con il
//     seme: su tipi senza effetti non più righe false della sua stima), una volta sola, la ripartenza con una rev nuova o
//     meno sessioni, i limiti per giorno, il giorno salvato, i nomi letti al momento e mai nello storico, le due modalità
//     della guardia, "Dimentica";
//   - la riga sugli ESPERIMENTI: una volta, quando ogni variante ha le corse previste, qualunque sia l'esito;
//   - CMP-STAT-34: le corse previste fissate una volta; prima, "una differenza finora", mai il verdetto;
//   - lo stato delle varianti per il Libro nell'ordine della regola 4.1;
//   - la carta d'identità e il segno HARNESS CAMBIATO: parti stimate, la sola versione, la precedente che manca, il
//     ripiego entro 5 sessioni e 30 giorni, Cowork e le corse fuori, una sessione viva mai salvata;
//   - la pagina: la scheda ESPERIMENTI del Libro, il segno sotto la data dell'archivio, le azioni dell'archivio a 560 px
//     (CMP-UX-16), la riga nel report.
// Ogni prova fallisce se la sua regola si toglie. Scrivono solo in memoria.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const P = req('compare/patterns');
const DL = req('compare/daily');
const CARD = req('compare/card');
const XP = req('compare/experiments');
const CS = req('compare/store');
const F = req('compare/fingerprint');
const { openStore } = req('store');
const { declareCollections, COLLECTIONS } = req('store/collections');
const { retentionFromSettings } = req('retention');
const i18n = require(path.join(ROOT, 'src', 'i18n'));
const TP = require('./unit-compare-patterns');
const TX = require('./unit-compare-experiments');
const U = require('./unit-compare-diff');

const DAY = 86400000, HOUR = 3600000;
const T0 = Date.parse('2026-12-01T09:00:00Z');
const KID = '0a0a0a0a0a0a0a0a', KID2 = '0b0b0b0b0b0b0b0b', KXP = '0c0c0c0c0c0c0c0c';
const PJ = '0123456789abcdef', PJ2 = 'fedcba9876543210';
const SECRET = 'prova-segreto-ufficio-k8';
const NAME = 'Bug del cruscotto di Mario';
const j = v => JSON.stringify(v);
const both = fn => ({ it: i18n.withLang('it', fn), en: i18n.withLang('en', fn) });
const FORBIDDEN = /significativ|significant|caus|perch[eé]|because|pista|\blead\b|megli|worse|better|peggi/i;
const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(x => strings(x, out)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); } return out; };
function mkStore(guard = 'reject', onGuard = undefined) { return declareCollections(openStore({ backend: 'memory', guard, requireFields: true, ...(onGuard ? { onGuard } : {}) })); }
const fakeHistory = store => ({ store, keys: { canonical: k => k, allKeys: k => [k] } });
// le prime n sessioni di una matrice sintetica (come se il tipo crescesse)
function slice(full, n) {
  return { ...full, n, t: full.t.slice(0, n), sids: full.sids.slice(0, n),
    elements: full.elements.map(e => ({ ...e, vals: e.vals.slice(0, n) })),
    outcomes: full.outcomes.map(o => ({ ...o, vals: o.vals.slice(0, n), lab: o.lab.slice(0, n) })) };
}

// un tipo che cresce, con la vista vera degli SCHEMI (patterns.analyse) e il servizio Daily su uno store in memoria
function office({ guard = 'reject', onGuard, effects, seed = 31, experiments = null, kinds: ks = null } = {}) {
  const full = TP.simKind(TP.rng(seed), 160, 30, effects);
  const cur = { n: 0, rev: 0, kinds: ks || [{ id: KID, source: 'label', projects: [PJ] }, { id: KXP, source: 'experiment', projects: [PJ] }] };
  const store = mkStore(guard, onGuard);
  const clock = { now: T0 };
  const computed = [];
  const kinds = { kinds: () => cur.kinds.map(k => ({ ...k, rev: cur.rev, sessions: cur.n, usable: cur.n })) };
  const patterns = { compute: async sc => { computed.push(sc.scope.n); return P.analyse(slice(full, sc.scope.n)); } };
  const scopeOf = q => ({ ok: true, scope: { scope: 'kind', id: q.kind, rev: cur.rev, n: cur.n } });
  const dl = new DL.Daily({ history: fakeHistory(store), kinds, patterns, experiments, secret: SECRET, clock: () => clock.now, scopeOf, log: () => {} });
  const at = async (n, { day = null } = {}) => { cur.n = n; if (day !== null) clock.now = T0 + day * DAY; return dl.sweep({ force: true }); };
  const lines = () => store.collection('daily_lines').find({});
  const state = () => JSON.parse(store.getMeta(DL.META) || '{}');
  return { dl, store, cur, clock, at, lines, state, computed };
}
const BIG = [{ e: 0, o: 0, size: 3.2 }, { e: 4, o: 1, size: -3 }];

async function run(ok) {
  console.log('ufficio: lo schema delle righe del report (daily_lines)');
  {
    const types = new Set();
    const walk = s => { if (typeof s === 'string') types.add(s.startsWith('enum:') ? 'enum' : s); else for (const v of Object.values(s)) walk(v); };
    walk(COLLECTIONS.daily_lines.fields);
    ok([...types].sort().join() === 'boolean,enum,hash,name,number,relpath' && COLLECTIONS.daily_lines.retention.days === 365 && retentionFromSettings({ storeKeepSessions: 30 }).daily_lines === 30 && !('name' in COLLECTIONS.daily_lines.fields) && !('kindName' in COLLECTIONS.daily_lines.fields) && !('text' in COLLECTIONS.daily_lines.fields),
      `schema: solo numeri, flag, nomi, hash, percorsi relativi, elenchi chiusi (${[...types].sort().join()}); nessun campo per un nome di tipo o un testo; 365 giorni, come le sessioni e le impronte`);
    // gli elementi: dai nomi delle impronte e ritorno; un valore che non è un nome non si salva
    const ms = [
      { key: 'C2|path:docs/CLAUDE.md', fam: 'C2', type: 'set', flip: 0, params: { name: 'path:docs/CLAUDE.md', other: 'role:user' } },
      { key: 'H3|github', fam: 'H3', type: 'set', flip: 1, params: { name: 'github' } },
      { key: 'P5=it', fam: 'P5', type: 'enum', flip: 0, params: { value: 'it', sub: null, other: 'en' } },
      { key: 'P2>med', fam: 'P2', type: 'size', flip: 0, params: { median: 900, approx: true } },
      { key: 'L3>0', fam: 'L3', type: 'count', flip: 0, params: {} },
    ];
    const back = ms.map(m => DL.decodeMember(DL.encodeMember(m)));
    ok(back.every((b, i) => b.key === ms[i].key && b.fam === ms[i].fam && !!b.flip === !!ms[i].flip) && back[0].params.other === 'role:user' && back[3].params.median === 900 &&
      DL.encodeMember({ fam: 'P5', type: 'enum', params: { value: 'Mario Rossi' } }) === null && DL.encodeMember({ fam: 'C2', type: 'set', params: { name: 'path:../fuori/x.md' } }) === null,
      'elementi: modelli, server, percorsi relativi, valori chiusi si salvano come nomi e tornano la stessa riga; un valore con spazi o un percorso fuori dal progetto no');
  }

  console.log('ufficio: la regola dei punti di controllo contro la simulazione dello statistico (CMP-STAT-14, -33)');
  {
    // tipi senza nessun effetto, una sessione al giorno per 60 giorni (n da 20 a 79), 30 elementi × 8 esiti: k8s/daily.js
    // dà 0,038 righe false per tipo con questa regola, 0,48 guardando ogni giorno "spicca"
    const R = TP.rng(8801), reps = 200;
    let any = 0, lines = 0, naive = 0;
    for (let r = 0; r < reps; r++) {
      const full = TP.simKind(R, 79, 30);
      let st = null;
      const ann = new Set(), nv = new Set();
      for (let d = 0; d < 60; d++) {
        const n = 20 + d, due = DL.due(st, { rev: 0, n });
        if (!due.take) continue;
        const res = P.analyse(slice(full, n));
        for (const c of res.cells) if (c.tier === 'stands') nv.add(DL.cellKey(c));
        const s = DL.step(due.base, res, { rev: 0, n, hashOf: x => x, once: h => ann.has(h) });
        st = s.state;
        for (const c of s.leads) ann.add(DL.cellKey(c));
      }
      any += ann.size > 0; lines += ann.size; naive += nv.size > 0;
    }
    ok(any / reps <= 0.038 && naive / reps >= 0.15,
      `nulla: ${reps} tipi senza effetti, 60 giorni: almeno una riga falsa nel ${(100 * any / reps).toFixed(1)}% (lo statistico: 3,8%; ${(lines / reps).toFixed(3)} righe per tipo); annunciare ogni "spicca" ai punti darebbe il ${(100 * naive / reps).toFixed(0)}%`);
    // i punti: il primo a 20, poi ogni 10 in più; una rev nuova o meno sessioni ricominciano
    const s1 = DL.due(null, { rev: 0, n: 19 }), s2 = DL.due(null, { rev: 0, n: 20 }), s3 = DL.due({ rev: 0, n: 20, standing: [] }, { rev: 0, n: 29 }), s4 = DL.due({ rev: 0, n: 20, standing: [] }, { rev: 0, n: 30 });
    const s5 = DL.due({ rev: 0, n: 40, standing: ['x'] }, { rev: 1, n: 41 }), s6 = DL.due({ rev: 0, n: 40, standing: ['x'] }, { rev: 0, n: 35 });
    ok(!s1.take && s2.take && !s2.base && !s3.take && s4.take && s4.base && s5.reset && s5.take && !s5.base && s6.reset && s6.take && !s6.base,
      'punti: il primo a 20 impronte, poi ogni 10 in più (non ogni giorno); una rev nuova o meno sessioni ricominciano da capo, senza il punto di prima');
    // una riga che spicca adesso ma non spiccava al punto prima non si annuncia; serve anche BH a q = 0,02 adesso
    const cell = (row, p, tier = 'stands') => ({ row, outcome: 'O2', p, lo: 0.1, hi: 0.5, tier, nA: 20, nB: 20 });
    const res = { n: 40, cells: [cell('A', 0.0001), cell('B', 0.0001), cell('C', 0.03), ...Array.from({ length: 30 }, (_, i) => cell('Z' + i, 0.6, 'none'))] };
    const st = DL.step({ rev: 0, n: 30, standing: ['A\nO2', 'C\nO2'] }, res, { rev: 0, hashOf: x => x });
    ok(j(st.leads.map(c => c.row)) === '["A"]' && j(st.state.standing) === j(['A\nO2', 'B\nO2', 'C\nO2']),
      'regola: si annuncia solo la riga che spiccava al punto prima E passa adesso BH a q = 0,02 (A); B spicca solo adesso, C non passa q = 0,02');
    // una riga che adesso è un "prima e dopo" (time) non si annuncia, anche se spiccava al punto prima e passa q = 0,02
    const rt = { n: 40, cells: [cell('A', 0.0001, 'time'), cell('B', 0.0001), ...Array.from({ length: 30 }, (_, i) => cell('Z' + i, 0.6, 'none'))] };
    const stt = DL.step({ rev: 0, n: 30, standing: ['A\nO2', 'B\nO2'] }, rt, { rev: 0, hashOf: x => x });
    const rx = { n: 40, cells: [{ ...cell('A', 0.0001), lo: -0.05, hi: 0.5 }, cell('B', 0.0001), ...Array.from({ length: 30 }, (_, i) => cell('Z' + i, 0.6, 'none'))] };
    ok(j(DL.strict(rx).map(c => c.row)) === '["B"]', 'regola: una riga con l\'intervallo al 95% che comprende 0 non si annuncia, anche con p piccolo');
    const rn = { n: 40, cells: [{ ...cell('A', 0.0001), nA: 9 }, cell('B', 0.0001), ...Array.from({ length: 30 }, (_, i) => cell('Z' + i, 0.6, 'none'))] };
    ok(j(DL.strict(rn).map(c => c.row)) === '["B"]', 'regola: una riga con meno di 10 sessioni da una parte non si annuncia');
    ok(j(stt.leads.map(c => c.row)) === '["B"]' && !DL.strict(rt).some(c => c.row === 'A'), 'regola: una riga diventata un prima e dopo nel tempo (time) non si annuncia');
  }

  console.log('ufficio: la riga sugli SCHEMI nel servizio (una volta, ripartenza, giorno, nomi, guardia)');
  {
    const o = office({ effects: BIG });
    await o.at(15, { day: 0 });
    await o.at(20, { day: 1 });
    const l20 = o.lines().length;
    await o.at(25, { day: 2 });
    const comp25 = o.computed.length;
    await o.at(30, { day: 3 });
    const l30 = o.lines().length; // a 30 la riga spicca per la prima volta: non basta
    await o.at(40, { day: 4 });
    const first = o.lines();
    const st = o.state();
    ok(l20 === 0 && comp25 === 1 && l30 === 0 && first.length >= 1 && first.every(d => d.day === DL.dayKey(T0 + 4 * DAY) && d.kind === KID && d.rev === 0 && d.what === 'pattern') && !st.kinds[KXP] && st.kinds[KID].n === 40,
      `servizio: niente sotto 20; un calcolo per punto (non per giro); a 30 la riga spicca la prima volta e non si annuncia; a 40 ${first.length} righe, con il loro giorno; un tipo di un esperimento non si guarda (regola 1.1)`);
    // una volta sola: ai punti dopo la stessa riga non si riscrive (il giorno resta quello del primo annuncio)
    await o.at(50, { day: 5 });
    await o.at(60, { day: 6 });
    const later = o.lines();
    const same = first.every(d => { const x = later.find(y => y._id === d._id); return x && x.day === d.day && x.t === d.t; });
    ok(same, `una volta: ai punti dei 50 e dei 60 le righe già annunciate restano del ${first[0] && first[0].day} (${later.length} righe in tutto)`);
    // il PATTERNS lo dice: "notata nel report del …"
    const noted = o.dl.notedFor(KID, 0);
    const d0 = first[0];
    const row0 = DL.rowKeyOf(d0.members.map(DL.decodeMember));
    ok(noted(row0, d0.outcome) === d0.day && noted(row0, d0.outcome === 'O2' ? 'O5' : 'O2') === null && o.dl.notedFor(KID, 1)(row0, d0.outcome) === null,
      'SCHEMI: la riga annunciata dà il giorno del report (con la stessa rev); un altro esito o un\'altra rev no');
    // una rev nuova: il punto riparte, niente al primo; al successivo le righe con la rev nuova
    o.cur.rev = 1;
    await o.at(70, { day: 8 });
    const afterRev = o.lines().filter(d => d.rev === 1).length;
    const stR = o.state().kinds[KID];
    await o.at(80, { day: 9 });
    const rev1 = o.lines().filter(d => d.rev === 1);
    ok(afterRev === 0 && stR.rev === 1 && stR.n === 70 && rev1.length >= 1 && rev1.every(d => d.day === DL.dayKey(T0 + 9 * DAY)) && o.lines().filter(d => d.rev === 0).length === later.length,
      `rev nuova: il primo punto riparte senza righe, al successivo ${rev1.length} righe della rev 1; quelle della rev 0 restano nei loro report`);
    // meno sessioni (dimentica, conservazione): si riparte
    await o.at(75, { day: 10 });
    ok(o.state().kinds[KID].n === 75 && o.lines().filter(d => d.day === DL.dayKey(T0 + 10 * DAY)).length === 0, 'meno sessioni: il punto riparte da 75, senza righe');
    // la riservatezza: nello storico id, chiavi e numeri, mai il nome dato da Max
    const all = strings(o.lines());
    ok(all.every(s => !/Mario|cruscotto/i.test(s)) && o.lines().every(d => Object.keys(d).every(k => k === '_id' || k === 't' || k === 'project' || k in COLLECTIONS.daily_lines.fields)) && o.lines().every(d => d.projects.includes(PJ)),
      'riservatezza: nessun nome di tipo, nessun testo nello storico (CMP-UX-21, CMP-PRIV-5); solo i campi dichiarati');
    // le parole: il nome si legge al momento; senza nome, l'etichetta dei TIPI DI LAVORO
    const day = first[0].day;
    const named = both(() => o.dl.report(day, { kind: id => (id === KID ? NAME : null) }));
    const unnamed = both(() => o.dl.report(day, { kind: () => null, kindSource: () => 'label' }));
    const p9 = both(() => o.dl.report(day, { kind: () => null, kindSource: () => 'p9', project: () => 'cruscotto' }));
    const t = named.it.items[0].text, te = named.en.items[0].text;
    ok(t.startsWith('Spicca in «' + NAME + '»: le sessioni con ') && /intervallo al 95%/.test(t) && /Associato, non provato: un esperimento può metterlo alla prova\.$/.test(t) &&
      te.startsWith('Stands out in “' + NAME + '”: sessions with ') && /95% interval/.test(te) && /Associated, not proven; an experiment can test it\.$/.test(te) &&
      named.it.items[0].place === 'Nell\'ufficio: archivio, TIPI DI LAVORO, SCHEMI di «' + NAME + '».' && !FORBIDDEN.test(j(named)) &&
      unnamed.it.items[0].text.startsWith('Spicca in «Tipo senza nome · 0a0a»') && unnamed.en.items[0].text.startsWith('Stands out in “Unnamed kind · 0a0a”') && p9.it.items[0].text.startsWith('Spicca in «Stessa prima richiesta · cruscotto»'),
      `parole: «${t.slice(0, 150)}…» / "${te.slice(0, 80)}…"; mai "significativo", "pista", "causa"; il nome dalle opzioni al momento, senza nome l'etichetta neutra`);
    // la guardia in modalità "drop": nessun campo scartato (tutto dichiarato)
    const seen = [];
    const od = office({ guard: 'drop', onGuard: m => seen.push(m), effects: BIG });
    for (const n of [20, 30, 40]) await od.at(n, { day: n / 10 });
    ok(od.lines().length >= 1 && seen.length === 0, `guardia: anche in modalità "drop" le righe passano intere (${od.lines().length} righe, ${seen.length} campi scartati)`);
    // "Dimentica": le righe del progetto se ne vanno, le altre restano
    const os = office({ effects: BIG });
    for (const n of [20, 30, 40]) await os.at(n, { day: 1 });
    os.store.collection('daily_lines').put({ _id: 'p:' + KID2 + ':0:aaaaaaaaaaaaaaaa', t: T0, what: 'pattern', day: '2026-12-02', kind: KID2, rev: 0, cell: 'aaaaaaaaaaaaaaaa', outcome: 'O2', type: 'prop', members: [], projects: [PJ2], project: PJ2 });
    const nBefore = os.lines().length;
    const gone = os.dl.forget(new Set([PJ]));
    ok(nBefore >= 2 && gone === nBefore - 1 && os.lines().length === 1 && os.lines()[0].kind === KID2, `dimentica: ${gone} righe del progetto tolte, quella di un altro progetto resta`);
    // un tipo "stessa prima richiesta" (p9) ha le sue righe come uno con un'etichetta (regola 1.1)
    const op9 = office({ effects: BIG, kinds: [{ id: KID, source: 'p9', projects: [PJ] }] });
    for (const n of [20, 30, 40]) await op9.at(n, { day: 1 });
    ok(op9.lines().length >= 1 && op9.lines().every(d => d.kind === KID), `un tipo "stessa prima richiesta" (p9): ${op9.lines().length} righe, come uno con un'etichetta`);
    // CMP-PRIV-23: una riga tiene tutte le chiavi dei progetti (fino a 200): "Dimentica" di uno qualsiasi la toglie; oltre 200, nessuna riga
    const hexOf = i => (0x1000000000000000 + i * 7919).toString(16).slice(-16);
    const many = Array.from({ length: 60 }, (_, i) => hexOf(i));
    const o60 = office({ effects: BIG, kinds: [{ id: KID, source: 'label', projects: many }] });
    for (const n of [20, 30, 40]) await o60.at(n, { day: 1 });
    const kept = o60.lines().map(d => d.projects.length);
    const g55 = o60.dl.forget(new Set([many[54]]));
    const o201 = office({ effects: BIG, kinds: [{ id: KID, source: 'label', projects: Array.from({ length: 201 }, (_, i) => hexOf(i)) }] });
    for (const n of [20, 30, 40]) await o201.at(n, { day: 1 });
    ok(kept.length >= 1 && kept.every(n => n === 60) && g55 === kept.length && o60.lines().length === 0 && o201.lines().length === 0 && o201.state().kinds[KID],
      `progetti: una riga di un tipo su 60 progetti li tiene tutti (${kept[0]}) e "Dimentica" del 55° la toglie; su 201 progetti nessuna riga (CMP-PRIV-23)`);
    // CMP-PRIV-25: "Dimentica" toglie subito anche i punti di controllo dei tipi del progetto (meta compare.daily)
    const om = office({ effects: BIG, kinds: [{ id: KID, source: 'label', projects: [PJ] }, { id: KID2, source: 'label', projects: [PJ2] }] });
    for (const n of [20, 30]) await om.at(n, { day: 1 });
    const pre = Object.keys(om.state().kinds).sort();
    om.dl.forget(new Set([PJ]));
    const post = Object.keys(om.state().kinds);
    ok(j(pre) === j([KID, KID2].sort()) && j(post) === j([KID2]), `dimentica: i punti di controllo del tipo del progetto se ne vanno subito (${j(pre)} → ${j(post)}), gli altri restano (CMP-PRIV-25)`);
  }

  console.log('ufficio: i limiti per giorno (regola 1.6)');
  {
    const store = mkStore();
    const dl = new DL.Daily({ history: fakeHistory(store), kinds: { kinds: () => [] }, patterns: {}, secret: SECRET });
    const K = ['1111111111111111', '2222222222222222', '3333333333333333', '4444444444444444', '5555555555555555'];
    const put = (kind, i, p) => store.collection('daily_lines').put({ _id: 'p:' + kind + ':0:' + String(i).repeat(16).slice(0, 16), t: T0, what: 'pattern', day: '2026-12-03', kind, rev: 0, cell: String(i).repeat(16).slice(0, 16), outcome: 'O2', type: 'prop',
      members: [{ fam: 'H3', type: 'set', flip: false, name: 'srv' + i }], a: 0.8, b: 0.3, diff: 0.5, lo: 0.2, hi: 0.7, nA: 12, nB: 18, p, m: 120, projects: [PJ], project: PJ });
    K.forEach((k, i) => put(k, i + 1, 0.001 * (i + 1)));
    put(K[0], 7, 0.0005); put(K[0], 8, 0.002);
    store.collection('daily_lines').put({ _id: 'p:' + K[1] + ':0:9999999999999999', t: T0, what: 'pattern', day: '2026-12-04', kind: K[1], rev: 0, cell: '9999999999999999', outcome: 'O2', type: 'prop', members: [{ fam: 'H3', type: 'set', flip: false, name: 'x' }], a: 0.8, b: 0.3, diff: 0.5, lo: 0.2, hi: 0.7, nA: 12, nB: 18, p: 0.001, m: 1, projects: [PJ] });
    const r = both(() => dl.report('2026-12-03', { kind: id => 'tipo ' + id.slice(0, 1) }));
    const it = r.it;
    ok(it.items.length === 3 && it.items[0].text.includes('srv7') && /spiccano anche altre 2 righe/.test(it.items[0].more) && it.items.every(x => x.what === 'pattern') &&
      /altri 2 tipi di lavoro/.test(it.more) && /2 more kinds of task/.test(r.en.more) && dl.report('2026-12-04', {}).items.length === 1 && dl.report('2026-12-05', {}).items.length === 0 && dl.report('../x', {}).items.length === 0,
      `limiti: una riga per tipo (il p più piccolo) e tre tipi in un giorno, poi «${it.more}»; ogni riga resta nel suo giorno`);
  }

  console.log('ufficio: la riga sugli ESPERIMENTI (regola 2)');
  {
    const E1 = 'e1e1e1e1e1e1e1e1', E2 = 'e2e2e2e2e2e2e2e2', E3 = 'e3e3e3e3e3e3e3e3', E4 = 'e4e4e4e4e4e4e4e4';
    const defs = { [E1]: TX.def2({ id: E1, name: NAME }), [E2]: TX.def2({ id: E2, name: 'nullo' }), [E3]: TX.def2({ id: E3, name: 'presto', planned: 20 }), [E4]: TX.def2({ id: E4, name: 'minimo', plannedFrom: 'min' }) };
    const runs = { [E1]: TX.runsOf(), [E2]: TX.runsOf({ pa: 0.5, pb: 0.5 }), [E3]: TX.runsOf(), [E4]: TX.runsOf({ pa: 0.5, pb: 0.5 }) };
    let calls = 0;
    const fx = { defs, results: async (id, o) => { calls++; if (!o || o.recompute !== 0) return { ok: false }; return { ok: true, numbers: XP.numbersOf(XP.analyse(defs[id], runs[id])) }; },
      map: () => ({ eff: new Map([['a00', { exp: E1, project: PJ }], ['b00', { exp: E2, project: PJ2 }]]) }) };
    const store = mkStore();
    const clock = { now: T0 + 5 * DAY };
    const dl = new DL.Daily({ history: fakeHistory(store), kinds: { kinds: () => [] }, patterns: {}, experiments: fx, secret: SECRET, clock: () => clock.now });
    await dl.sweep({ force: true });
    const docs = store.collection('daily_lines').find({ what: 'experiment' });
    const ids = docs.map(d => d.experiment).sort();
    clock.now += DAY;
    runs[E1] = TX.runsOf({ n: 14, pa: 0.5, pb: 0.5 });
    await dl.sweep({ force: true });
    const again = store.collection('daily_lines').get('e:' + E1);
    const day = DL.dayKey(T0 + 5 * DAY);
    const names = { experiment: id => (defs[id] ? { name: defs[id].name, variants: Object.fromEntries(defs[id].variants.map(v => [v.id, v.name])) } : null) };
    const r = both(() => dl.report(day, names));
    const x1 = r.it.items.find(x => x.text.includes(NAME)), x2 = r.it.items.find(x => x.text.includes('nullo')), x4 = r.it.items.find(x => x.text.includes('minimo'));
    ok(j(ids) === j([E1, E2, E4].sort()) && again.day === day && again.variants[0].state === 'supports' && !strings(docs).some(s => /Mario|nullo|minimo|presto/.test(s)) && docs.find(d => d.experiment === E1).projects[0] === PJ,
      'esperimenti: una riga quando ogni variante ha le corse previste (non per «presto», 12 di 20); una volta sola (più corse dopo: la riga resta); nello storico id e numeri, mai il nome');
    ok(x1 && /^L'esperimento «Bug del cruscotto di Mario» ha le 10 corse previste per variante: sostiene una differenza con B \(è cambiato solo l'harness\): .+ le corse non sono state assegnate a caso\.$/.test(x1.text) &&
      x2 && /nessuna differenza chiara in .+ con B\.$/.test(x2.text) && x4 && /il minimo \(il numero non era stato pianificato\)/.test(x4.text) &&
      r.en.items.some(x => /^Experiment “Bug del cruscotto di Mario” has its planned 10 runs per variant: supports a difference with B/.test(x.text)) && !FORBIDDEN.test(j(r)) &&
      x1.place === 'Nell\'ufficio: archivio, ESPERIMENTI.' && dl.report(day, {}).items.some(x => x.text.includes('(cancellato)')),
      `esperimenti: «${x1 && x1.text.slice(0, 140)}…»; un esito nullo si dice come uno positivo; "il minimo" se non era pianificato; un esperimento cancellato ha un'etichetta neutra`);
  }

  console.log('ufficio: un esperimento controllato in parte non ha lettura nemmeno nella riga (CMP-STAT-39)');
  {
    const E5 = 'e5e5e5e5e5e5e5e5';
    const thin = f => { for (const id of ['C1', 'C2', 'C3', 'C11']) f.context[id] = { value: null, label: null, reason: 'not-applicable' }; };
    const defs = { [E5]: TX.def2({ id: E5, name: 'parziale' }) };
    const runs = { [E5]: TX.runsOf({ pa: 0.5, pb: 0.5, mutA: thin, mutB: thin }) };
    const fx = { defs, results: async (id, o) => (!o || o.recompute !== 0 ? { ok: false } : { ok: true, numbers: XP.numbersOf(XP.analyse(defs[id], runs[id])) }), map: () => ({ eff: new Map([['a00', { exp: E5, project: PJ }]]) }) };
    const store = mkStore();
    const clock = { now: T0 + 5 * DAY };
    const dl = new DL.Daily({ history: fakeHistory(store), kinds: { kinds: () => [] }, patterns: {}, experiments: fx, secret: SECRET, clock: () => clock.now });
    await dl.sweep({ force: true });
    const doc = store.collection('daily_lines').get('e:' + E5);
    const names = { experiment: id => (defs[id] ? { name: defs[id].name, variants: Object.fromEntries(defs[id].variants.map(v => [v.id, v.name])) } : null) };
    const r = both(() => dl.report(DL.dayKey(clock.now), names));
    ok(doc && doc.variants[0].state === 'partly' && /controllato in parte con B: nessun verdetto/.test(j(r.it)) && /partly checked with B: no verdict/.test(j(r.en)) && !/nessuna differenza chiara|no clear difference/i.test(j(r)),
      `esperimenti: controllato in parte → «nessun verdetto», mai «nessuna differenza chiara» (${doc && doc.variants[0].state})`);
  }

  console.log('ufficio: le corse previste e il verdetto (CMP-STAT-34)');
  {
    const r20 = XP.analyse(TX.def2({ planned: 20 }), TX.runsOf());
    const r10 = XP.analyse(TX.def2({ planned: 10 }), TX.runsOf());
    const p20 = r20.comparisons[0].rows.find(r => r.primary), p10 = r10.comparisons[0].rows.find(r => r.primary);
    const w = both(() => XP.describe(r20, TX.def2({ planned: 20 })));
    const row = w.it.comparisons[0].rows.find(r => r.primary), rowEn = w.en.comparisons[0].rows.find(r => r.primary);
    ok(p20.tier === 'sofar' && r20.comparisons[0].verdict === null && p10.tier === 'supports' && r10.comparisons[0].verdict === 'supports' &&
      row.text === 'Una differenza finora; il verdetto aspetta 20 corse per variante.' && rowEn.text === 'A difference so far; the verdict waits for 20 runs per variant.' &&
      w.it.comparisons[0].badge.text === 'IN CORSO: 12 DI 20 CORSE PREVISTE' && !/sostiene/i.test(j(w.it.comparisons[0])),
      `corse previste: con 12 di 20 «${row.text}» (mai «sostiene»), con 10 previste il verdetto; lo stato «${w.it.comparisons[0].badge.text}»`);
    // CMP-OFFICE-5: prima delle corse previste nessun gradino, nemmeno "nessuna differenza chiara"; la testa dice il numero
    // fissato; la riga delle corse consigliate non dice più "è una stima" quando le previste sono fissate
    const flat = TX.runsOf({ pa: 0.5, pb: 0.5 });
    const n20 = both(() => XP.describe(XP.analyse(TX.def2({ planned: 20 }), flat), TX.def2({ planned: 20 })));
    const n10 = both(() => XP.describe(XP.analyse(TX.def2({ planned: 10 }), flat), TX.def2({ planned: 10 })));
    const pr = w => w.comparisons[0].rows.find(r => r.primary);
    ok(pr(n20.it).tier === 'sofar' && pr(n20.it).text === 'Il verdetto aspetta 20 corse per variante.' && pr(n20.en).text === 'The verdict waits for 20 runs per variant.' &&
      pr(n10.it).text === 'Nessuna differenza chiara.' && pr(n10.it).tier === 'none' &&
      n20.it.head.some(h => h === 'Corse previste: fissate a 20 per variante; il verdetto si legge solo quando ogni variante le ha.') && !j(n20).includes('prime corse') && !j(n20.en).includes('first runs') &&
      /Le corse previste restano 20\./.test(pr(n20.it).advised.text) && !/È una stima/.test(pr(n20.it).advised.text) && /The planned runs stay 20\./.test(pr(n20.en).advised.text),
      `prima delle previste nessun verdetto in nessuna direzione: «${pr(n20.it).text}» (dopo: «${pr(n10.it).text}»); «${n20.it.head.find(h => /Corse previste/.test(h))}»; «${pr(n20.it).advised.text}»`);
    // non fissate: il numero consigliato con le corse pilota (≥ 5 per variante), o il minimo se non c'è
    const rp = XP.analyse(TX.def2({ planned: null }), TX.runsOf({ n: 6 }));
    const rmin = XP.analyse(TX.def2({ planned: null }), TX.runsOf({ n: 3 }));
    ok(rp.planned && rp.planned.from === 'advised' && rp.planned.frozen === false && rp.planned.n >= 5 && rmin.planned === null && XP.analyse(TX.def2({ planned: null }), TX.runsOf()).comparisons[0].rows.find(r => r.primary).tier !== 'supports' || rp.planned.n <= 12,
      `corse previste: con 6 corse per variante il numero consigliato (${rp.planned && rp.planned.n}), con 3 non ancora`);
    // si fissano una volta nelle opzioni, come locked
    const { x, saved } = TX.mkX(TX.mkStore());
    const cr = x.apply({ op: 'create', name: 'fissa', variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] });
    const d = x.defs[cr.id];
    const f1 = x.freeze(d, { planned: { n: 14, from: 'advised', frozen: false } }), f2 = x.freeze(d, { planned: { n: 30, from: 'advised', frozen: false } });
    const back = XP.cleanDef(cr.id, { ...saved.defs[cr.id] });
    ok(f1 && !f2 && saved.defs[cr.id].planned === 14 && back.planned === 14 && back.plannedFrom === 'advised' && XP.cleanDef(cr.id, { ...saved.defs[cr.id], planned: 'tante' }).planned === null,
      'fissate: la prima volta si scrivono nelle opzioni (14) e non cambiano più; un valore che non è un intero non passa');
  }

  console.log('ufficio: le corse previste si fissano solo da 5 corse per variante (regola 2)');
  {
    // pura: un numero consigliato c'è già (dallo storico del progetto), ma una variante ha 4 corse → niente numero
    const row = (nC, nV) => ({ outcome: 'O2', nC, nV, advised: { shown: 14, n: 14, wait: false } });
    const res = (...rows) => ({ comparisons: rows.map(r => ({ rows: [r] })) });
    const dp = { primary: 'O2', planned: null };
    ok(XP.plannedOf(dp, res(row(4, 12))) === null && XP.plannedOf(dp, res(row(12, 4))) === null && XP.plannedOf(dp, res(row(12, 12), row(12, 4))) === null &&
      XP.plannedOf(dp, res(row(5, 5))).n === 14 && XP.plannedOf(dp, res(row(5, 5))).frozen === false,
      'corse previste: con un numero consigliato già pronto ma una variante sotto 5 corse non c\'è un numero da fissare; con 5 e 5 sì');
    // il servizio: l'esito principale è una media, e lo storico del progetto (25 sessioni) dà un numero consigliato prima delle corse pilota
    const store = mkStore('reject');
    const { x, saved } = TX.mkX(store);
    const cr = x.apply({ op: 'create', name: 'Pilota', primary: 'O3.active', variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] });
    const id = cr.id, vs = x.listing().experiments.find(e => e.id === id).variants.map(v => v.id);
    let r = 7;
    const rnd = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
    const act = (f, base) => { f.outcomes.O3.value = { ...f.outcomes.O3.value, activeMs: (base + 20 * rnd()) * 60000 }; };
    for (let i = 0; i < 25; i++) { const t = T0 - (30 - i) * HOUR; store.collection('fingerprints').put(TX.fpDoc('hist' + i, PJ, t, TX.fresh(f => act(f, 20)))); }
    const add = (v, i) => {
      const sid = 'pv' + v + i, t = T0 + (2 * i + v) * HOUR;
      store.collection('sessions').put({ _id: sid, project: PJ, t, end: t + HOUR });
      store.collection('fingerprints').put(TX.fpDoc(sid, PJ, t, TX.fresh(f => { act(f, v ? 30 : 20); if (v) TX.withJira(f); })));
      x.apply({ op: 'tag', id, sid, variant: vs[v] });
    };
    const seen = [];
    const read = async label => { const out = await x.results(id); const p = out.numbers.comparisons[0].rows.find(y => y.outcome === 'O3.active'); seen.push([label, x.defs[id].planned || null, p && p.advised ? p.advised.shown : null]); };
    for (let i = 0; i < 2; i++) { add(0, i); add(1, i); }
    await read('2+2');
    for (let i = 2; i < 4; i++) { add(0, i); add(1, i); }
    add(1, 4);
    await read('4+5');
    add(0, 4);
    await read('5+5');
    const first = seen[0], mid = seen[1], last = seen[2];
    ok(Number.isFinite(first[2]) && first[2] >= 1 && first[1] === null && mid[1] === null && Number.isInteger(last[1]) && last[1] >= 10 && saved.defs[id].planned === last[1] && saved.defs[id].plannedFrom === 'advised',
      `corse previste: lette a 2+2 (già un consigliato dallo storico: ${first[2]}) e a 4+5 non si fissano; a 5+5 sì (${last[1]}), nelle opzioni`);
  }

  console.log('ufficio: lo stato delle varianti per il Libro (regola 4.1)');
  {
    const c = (o = {}) => ({ ready: true, clean: true, nothing: false, blocked: false, rows: [{ outcome: 'O2', nC: 12, nV: 12, tier: 'supports' }], ...o });
    const B = (o, planned = { n: 10 }) => XP.badgeOf(c(o), planned, 'O2').state;
    const order = [
      B({ clean: false, blocked: true }), B({ nothing: true, blocked: true }), B({ blocked: true, rows: [{ outcome: 'O2', nC: 3, nV: 12, tier: 'few' }] }),
      B({ rows: [{ outcome: 'O2', nC: 3, nV: 12, tier: 'few' }] }), B({}, { n: 20 }), B({}, null), B({}), B({ rows: [{ outcome: 'O2', nC: 12, nV: 12, tier: 'confirm' }] }), B({ rows: [{ outcome: 'O2', nC: 12, nV: 12, tier: 'none' }] }), B({ ready: false }),
    ];
    ok(j(order) === j(['unclean', 'unclean', 'blocked', 'few', 'running', 'running', 'supports', 'confirm', 'none', 'few']),
      `stato: non pulito → a blocchi → dati insufficienti → in corso (k di N, nessuna parola di verdetto) → sostiene → da confermare → nessuna differenza (${order.join(', ')})`);
    // il listato: l'ultima corsa per esperimento, per ordinare il Libro per data e mai per esito
    const store = TX.mkStore();
    const { x } = TX.mkX(store);
    const cr = x.apply({ op: 'create', name: 'libro', variants: [{ name: 'A' }, { name: 'B', layer: 'harness' }] });
    const fpc = store.collection('fingerprints');
    for (let i = 0; i < 3; i++) fpc.put(TX.fpDoc('lb' + i, PJ, T0 + i * HOUR, TX.fresh()));
    for (let i = 0; i < 3; i++) x.apply({ op: 'tag', id: cr.id, sid: 'lb' + i, variant: x.defs[cr.id].variants[i % 2].id });
    const e = x.listing().experiments.find(y => y.id === cr.id);
    ok(e && e.last === T0 + 2 * HOUR, `listato: l'ultima corsa (${e && e.last})`);
  }

  console.log('ufficio: il segno HARNESS CAMBIATO (regola 3)');
  {
    const fresh = TX.fresh;
    const same = CARD.sign(fresh(), fresh());
    const mcp = CARD.sign(fresh(TX.withJira), fresh());
    ok(same && !same.changed && !same.notChecked.length && mcp.changed && mcp.changes.some(c => c.id === 'H3'), 'segno: stessa preparazione nessun segno; un server MCP in più lo accende');
    const mt = both(() => CARD.signText(mcp, { t: T0 }, {}));
    const mBack = both(() => CARD.signText(CARD.sign(fresh(), fresh(TX.withJira)), { t: T0 }, {}));
    ok(mt.it.lines.some(l => /solo in questa: jira/.test(l)) && mt.en.lines.some(l => /only in this one: jira/.test(l)) && mBack.it.lines.some(l => /solo in quella del /.test(l)) && mBack.en.lines.some(l => /only in the session of /.test(l)) && !/\bin in\b/.test(JSON.stringify([mt, mBack])),
      'segno: i due lati in parole («solo in questa», «solo in quella del …»), mai «in in»');
    // una parte stimata da una delle due parti: "non controllato", mai "uguale" né segno (CMP-STAT-35)
    const late = U.base(); // H2.default stimato: letto dalle opzioni più di un giorno dopo
    const plan = fresh(f => { f.harness.H2.value.default = 'plan'; });
    const est = CARD.sign(plan, late);
    ok(!est.changed && est.notChecked.includes('H2.default') && !est.changes.some(c => c.id === 'H2'), `stimato: il modo dei permessi cambiato ma letto tardi da una parte va in "non controllato" (${est.notChecked.join(', ')}), niente segno`);
    const estT = both(() => CARD.signText(est, { t: T0 }, {}));
    ok(/^Non controllato: modo dei permessi predefinito, /.test(estT.it.notChecked) && /hook definiti/.test(estT.it.notChecked) && /^Not checked: /.test(estT.en.notChecked) && !/[{}]/.test(estT.it.notChecked + estT.en.notChecked),
      'stimato: la riga "non controllato" dice le parti in parole, per gruppo, senza segnaposto rimasti');
    // solo il comportamento dell'harness (hook eseguiti e falliti, sottoagenti): nessun segno, conta la preparazione (regola 3.2)
    const beh = CARD.sign(fresh(f => { f.harness.H4.value.ran = 3; f.harness.H4.value.failed = 2; f.harness.H10.value.subagents = 3; }), fresh());
    ok(beh && !beh.changed && !beh.changes.length, 'segno: hook eseguiti o falliti e sottoagenti diversi (comportamento) non lo accendono');
    // CMP-REAL-2: le righe dell'archivio vero. Il numero di strumenti di un server segue gli strumenti differiti che la
    // sessione ha caricato; i modelli e l'effort dei sottoagenti sono quello che è girato, non quello che si è deciso
    const loaded = CARD.sign(fresh(f => { f.harness.H3.value.tools = { github: 9 }; f.harness.H3.value.hmac = { github: 'ddddddddddddddd9' }; }), fresh(f => { f.harness.H3.value.tools = { github: 6 }; f.harness.H3.value.hmac = { github: 'ddddddddddddddd6' }; }));
    const sameCount = CARD.sign(fresh(f => { f.harness.H3.value.hmac = { github: 'ddddddddddddddd9' }; }), fresh());
    const subs = CARD.sign(fresh(f => { f.harness.H1.value = { models: { 'lead:claude-opus-5-5': 40, 'other:claude-haiku-5': 3, 'other:claude-sonnet-5': 4, 'other:claude-opus-5-5': 1 }, effort: { lead: 'high', other: 'high' } }; }),
      fresh(f => { f.harness.H1.value = { models: { 'lead:claude-opus-5-5': 40, 'other:claude-haiku-5': 3, 'other:claude-sonnet-5': 4 }, effort: { lead: 'high', other: 'medium' } }; }));
    ok(loaded && !loaded.changed && !loaded.changes.length && !sameCount.changed && subs && !subs.changed && !subs.changes.length,
      `segno: una sessione che differisce solo per gli strumenti differiti caricati (6 → 9, o lo stesso numero con un elenco diverso) e per modelli ed effort dei sottoagenti non lo accende (CMP-REAL-2: ${j([loaded.changes, sameCount.changes, subs.changes].map(l => l.map(c => c.id + '.' + c.part + ':' + (c.key || ''))))})`);
    const lead = CARD.sign(fresh(f => { f.harness.H1.value.models = { 'lead:claude-sonnet-5': 40 }; f.harness.H1.value.effort = { lead: 'medium' }; }), fresh());
    const gone = CARD.sign(fresh(f => { f.harness.H3.value.tools = {}; f.harness.H3.value.hmac = {}; }), fresh(f => { f.harness.H3.value.tools = { github: 6 }; }));
    ok(lead.changed && lead.changes.some(c => c.part === 'models' && c.key === 'lead') && lead.changes.some(c => c.part === 'effort' && c.key === 'lead') && gone.changed && gone.changes.length === 1 && gone.changes[0].part === 'servers',
      'segno: il modello e l\'effort del capo, e un server MCP tolto, lo accendono ancora (per presenza, mai per numero di strumenti)');
    // CMP-REAL-5: una sessione letta più di un giorno dopo (i non caricati stimati per età, gli strumenti misurati dalla
    // forma della richiesta): un server MCP in più accende ancora il segno; i non caricati restano "non controllato"
    const old = mut => fresh(f => { f.harness.H3.label = 'estimated'; f.harness.H3.labels = { tools: 'measured', deferred: 'measured', hmac: 'measured', unloaded: 'estimated' }; if (mut) mut(f); });
    const lateSrv = CARD.sign(old(TX.withJira), old());
    const lateTools = CARD.sign(old(f => { f.harness.H3.labels.tools = 'estimated'; TX.withJira(f); }), old(f => { f.harness.H3.labels.tools = 'estimated'; }));
    ok(lateSrv.changed && lateSrv.changes.some(c => c.id === 'H3' && c.part === 'servers') && lateSrv.notChecked.includes('H3.unloaded') && !lateSrv.notChecked.includes('H3.servers') && !lateTools.changed && lateTools.notChecked.includes('H3.servers'),
      `segno: su una sessione letta tardi un server MCP in più si vede (l'etichetta della parte misurata, CMP-REAL-5: ${j([lateSrv.changed, lateSrv.notChecked, lateTools.notChecked])}); con gli strumenti stimati no`);
    // in CONFRONTA le stesse parti restano, come andamento: l'harness non è "diverso" per loro
    const cd = req('compare/diff').diff(fresh(f => { f.harness.H3.value.tools = { github: 6 }; f.harness.H1.value.effort = { lead: 'high', other: 'medium' }; f.harness.H1.value.models['other:claude-haiku-5'] = 1; }),
      fresh(f => { f.harness.H3.value.tools = { github: 9 }; f.harness.H1.value.effort = { lead: 'high', other: 'high' }; f.harness.H1.value.models['other:claude-haiku-5'] = 1; f.harness.H1.value.models['other:claude-sonnet-5'] = 2; }));
    const hc = cd.layers.harness.changes;
    ok(hc.some(c => c.part === 'tools' && c.nature === 'behaviour') && hc.some(c => c.part === 'effort' && c.key === 'other' && c.nature === 'behaviour') && hc.some(c => c.part === 'models' && c.key === 'other' && c.nature === 'behaviour') && !cd.layers.harness.setup.changed.length,
      `CONFRONTA: strumenti caricati, modelli ed effort dei sottoagenti restano, come andamento; la preparazione dell'harness non cambia (${j(hc.map(c => c.id + '.' + c.part + ':' + (c.key || '') + ':' + c.nature))}, ${j(cd.layers.harness.setup.changed)})`);
    // CMP-REAL-3: il tipo di sottoagente non definito ('other' nell'impronta) in parole, nelle due lingue
    const DD = req('compare/diff');
    const words = both(() => DD.describe(cd).layers.harness.behaviourLines.map(l => l.text).join(' | '));
    const typesB = fresh(f => { f.loop.L3.value.types = ['other', 'verifier']; });
    const tl = both(() => DD.describe(DD.diff(fresh(), typesB)).layers.loop.behaviourLines.map(l => l.text).join(' | '));
    const card = both(() => CARD.layerItems(typesB, 'loop').map(x => x.text).join(' | '));
    ok(/modello di altri sottoagenti/.test(words.it) && /effort di altri sottoagenti/.test(words.it) && /model of other subagents/.test(words.en) && /effort of other subagents/.test(words.en)
      && /altri sottoagenti/.test(tl.it) && /other subagents/.test(tl.en) && /tipi di sottoagente: altri sottoagenti, verifier/.test(card.it) && /other subagents, verifier/.test(card.en)
      && ![words.it, tl.it, card.it].some(t => /\bother\b/.test(t)) && ![words.en, tl.en, card.en].some(t => /\bother\b(?! subagents)/.test(t)),
      `sottoagenti non definiti in parole, mai «other» (CMP-REAL-3: ${j([words, tl, card])})`);
    // una parte mancante o in errore da una parte sola: "non controllato", mai "uguale" (CMP-OFFICE-2)
    const none = r => ({ value: null, label: null, reason: r });
    const e3 = CARD.sign(fresh(TX.withJira), fresh(f => { f.harness.H3 = none('error'); }));
    const m5 = CARD.sign(fresh(), fresh(f => { delete f.harness.H5; }));
    const e1 = CARD.sign(fresh(f => { f.harness.H1 = none('error'); }), fresh());
    const e3t = both(() => CARD.signText(e3, { t: T0 }, {}));
    ok(!e3.changed && e3.notChecked.includes('H3.servers') && !e3.changes.some(c => c.id === 'H3') && m5.notChecked.includes('H5.agents') && !m5.changed && e1.notChecked.some(k => k.startsWith('H1.')) && !e1.changed &&
      /^Non controllato: .*server MCP/.test(e3t.it.notChecked) && /mancante o in errore/.test(e3t.it.notChecked) && /missing or in error/.test(e3t.en.notChecked) && /nelle parti controllate/.test(e3t.it.head),
      `mancante o in errore da una parte: in "non controllato" (${e3.notChecked.filter(k => k.startsWith('H3')).join(', ')}), niente segno, mai "uguale"`);
    // la sola versione di Claude Code: una nota, non il segno (CMP-STAT-36)
    const ver = CARD.sign(fresh(f => { f.harness.H8.value.version = '2.1.400'; }), fresh());
    const verMore = CARD.sign(fresh(f => { f.harness.H8.value.version = '2.1.400'; TX.withJira(f); }), fresh());
    const wv = both(() => CARD.signText(ver, { t: T0 }, {}));
    ok(!ver.changed && ver.version && ver.version.a === '2.1.335' && ver.version.b === '2.1.400' && verMore.changed && /da solo non accende il segno/.test(wv.it.version) && /on its own it does not light the sign/.test(wv.en.version),
      'versione: la sola versione di Claude Code dà una nota, non il segno; con un altro cambio il segno c\'è');
    // la precedente: l'ultima con impronta; il ripiego entro 5 sessioni e 30 giorni; Cowork e le corse fuori
    const ok1 = { v: F.VERSION, harness: {} };
    const T = T0 + 60 * DAY;
    const cands = (xs) => xs.map(([sid, h, fp, o = {}]) => ({ sid, t: T - h * HOUR, fp, cowork: false, exp: null, ...o }));
    const p1 = CARD.previousOf(cands([['a', 1, ok1], ['b', 2, ok1]]), { t: T });
    const p2 = CARD.previousOf(cands([['a', 1, null], ['b', 2, { v: F.VERSION, skipped: 'error' }], ['c', 3, ok1]]), { t: T });
    const p3 = CARD.previousOf(cands([['a', 1, null], ['b', 2, null], ['c', 3, null], ['d', 4, null], ['e', 5, null], ['f', 6, ok1]]), { t: T });
    const p4 = CARD.previousOf(cands([['a', 1, null], ['b', 31 * 24, ok1]]), { t: T });
    const p5 = CARD.previousOf(cands([['a', 1, ok1, { cowork: true }], ['b', 2, ok1, { exp: 'x' }], ['c', 3, ok1]]), { t: T });
    const p6 = CARD.previousOf(cands([['b', 2, ok1, { exp: 'x' }], ['c', 3, ok1]]), { t: T, exp: 'x' }); // anche dalla stessa: mai una corsa
    const p7 = CARD.previousOf(cands([['z', -1, ok1]]), { t: T });
    const p8 = CARD.previousOf(cands([['a', 1, { v: F.VERSION - 1, harness: {} }], ['b', 2, ok1]]), { t: T });
    const p9 = CARD.previousOf(cands([['a', 1, null], ['b', 2, null], ['c', 3, null], ['d', 4, null], ['e', 5, ok1]]), { t: T }); // la quinta indietro vale
    ok(p1.prev.sid === 'a' && p1.between === 0 && p2.prev.sid === 'c' && p2.between === 2 && !p3.prev && p3.why === 'none' && !p4.prev && p5.prev.sid === 'c' && p6.prev.sid === 'c' && !p7.prev && p7.why === 'first' && p8.prev.sid === 'b' && p9.prev && p9.prev.sid === 'e' && p9.between === 4,
      'precedente: la più recente con un\'impronta; se manca, l\'ultima con un\'impronta entro 5 sessioni e 30 giorni (e quante in mezzo); mai Cowork né la corsa di un esperimento (nemmeno dello stesso); una versione vecchia non vale');
    const wf = both(() => CARD.signText(mcp, { t: T0 }, { between: 2 }));
    ok(/l'ultima con un'impronta: 2 sessioni in mezzo non lette/.test(wf.it.fallback) && /^HARNESS CAMBIATO rispetto alla sessione precedente del progetto/.test(wf.it.head) && /^HARNESS CHANGED since the project's previous session/.test(wf.en.head) && !FORBIDDEN.test(j(wf)),
      `parole: «${wf.it.head}» · «${wf.it.fallback}»`);
    // il servizio: dallo storico; una sessione viva si calcola in memoria (store: false)
    const store = TX.mkStore();
    const fpc = store.collection('fingerprints'), ses = store.collection('sessions');
    const put = (sid, h, fp, o = {}) => { fpc.put({ ...TX.fpDoc(sid, PJ, T0 + h * HOUR, fp), ...o }); ses.put({ _id: sid, project: PJ, t: T0 + h * HOUR, kind: o.source === 'cowork' ? 'cowork' : 'code' }); };
    put('s1', 1, fresh());
    put('s2', 2, fresh(TX.withJira));
    put('s3', 3, fresh(TX.withJira), { source: 'cowork' });
    put('s4', 4, fresh(f => { TX.withJira(f); f.harness.H8.value.version = '2.1.400'; }));
    ses.put({ _id: 's5', project: PJ, t: T0 + 5 * HOUR, kind: 'code' }); // senza impronta
    put('s6', 6, fresh(TX.withJira));
    put('s7', 7.5, fresh(f => { f.harness.H3.value.tools = { github: 3 }; }));
    put('s8', 8, fresh(TX.withJira));
    const asked = [];
    const cards = new CARD.Cards({ history: fakeHistory(store), liveOf: sid => sid === 'live', experimentOf: sid => (sid === 's7' ? { id: KXP } : null),
      fingerprintOf: async (sid, o) => { asked.push([sid, o.store]); if (sid === 'live') return { status: 'computed', stored: false, t: T0 + 7 * HOUR, project: PJ, fingerprint: fresh() }; const d = fpc.get(sid); return d ? { status: 'stored', fingerprint: CS.fromDoc(d) } : { status: 'missing', fingerprint: null }; } });
    const c2 = (await cards.card('s2')).body, c4 = (await cards.card('s4')).body, c6 = (await cards.card('s6')).body, c1 = (await cards.card('s1')).body, cl = (await cards.card('live')).body;
    const bad = await cards.card('con spazi');
    const signs = (await cards.signs()).signs;
    ok(c2.sign.changed && c2.prev.sid === 's1' && !c4.sign.changed && c4.sign.versionOnly && c4.prev.sid === 's2' && c6.prev.sid === 's4' && c6.sign.between === 1 && !c6.sign.changed && !c1.prev && cl.live && cl.sign.changed && cl.prev.sid === 's6' && j(asked.find(a => a[0] === 'live')) === j(['live', false]) && bad.status === 400 &&
      j(signs) === j({ s2: 's1' }) && cl.card.live && c2.card.layers.length === 4 && c2.card.layers.find(l => l.layer === 'harness').items.some(i => /github/.test(i.text)),
      `servizio: s2 contro s1 segno; s4 solo la versione (nota); s6 con s4 (s5 senza impronta, Cowork fuori); la sessione viva in memoria e "finora"; nell'archivio il segno solo dove c'è (${j(signs)})`);
    // la carta: solo la preparazione, mai l'andamento (niente azioni, esiti, compattazioni)
    const mem = n => both(() => CARD.cardLines(fresh(f => { f.context.C2.value = f.context.C2.value.slice(0, n); })).find(l => l.layer === 'context').items.map(i => i.text).join(' | '));
    const m1 = mem(1), m2 = mem(2);
    ok(/1 memory file at start: /.test(m1.en) && /2 memory files at start: /.test(m2.en) && /1 file di memoria all'avvio: /.test(m1.it) && /file di memoria all'avvio \(2\): /.test(m2.it),
      `carta: «${m2.en.match(/\d memory files? at start/)}» al plurale in inglese (CMP-OFFICE-3)`);
    const lines = both(() => CARD.cardLines(fresh()));
    const txt = j(lines.it);
    ok(!/\bazioni\b|compattazion|finita|esito/i.test(txt) && /modello del capo: claude-opus-5-5/.test(txt) && /Claude Code 2\.1\.335/.test(txt) && /model of the lead: claude-opus-5-5/.test(j(lines.en)) && lines.it.every(l => l.items.length || l.empty),
      'carta: un livello per riga con le sole parti di preparazione, nomi e numeri dell\'impronta');
    // una corsa di un esperimento: la carta sì, il segno mai, una riga neutra; la sessione dopo salta la corsa
    const c7 = (await cards.card('s7')).body;
    const lang0 = i18n.getLang();
    i18n.setLang('en');
    let c7en;
    try { c7en = (await cards.card('s7')).body; } finally { i18n.setLang(lang0); }
    const c8 = (await cards.card('s8')).body;
    ok(c7.card.layers.length === 4 && !c7.sign.changed && c7.sign.experiment && c7.sign.text.none === 'Corsa di un esperimento: la pulizia la controlla ESPERIMENTI' && !c7.sign.text.head && !c7.prev &&
      c7en.sign.text.none === 'Run of an experiment: EXPERIMENTS checks cleanliness' && !(await cards.signs()).signs.s7 && c8.prev.sid === 's6' && !c8.sign.changed && !/HARNESS/.test(j(c7.sign)),
      'corsa di un esperimento: la carta con i quattro livelli, mai il segno (né in archivio), la riga «Corsa di un esperimento: la pulizia la controlla ESPERIMENTI»; la sessione dopo salta la corsa');
  }

  console.log('ufficio: il segno per l\'archivio su 5000 impronte in SQLite (CMP-OFFICE-1)');
  {
    const os = require('os');
    const base = process.env.PLATYPUS_DATA_DIR || os.tmpdir();
    fs.mkdirSync(base, { recursive: true });
    const dir = fs.mkdtempSync(path.join(base, 'k8-signs-'));
    let st = null;
    try {
      st = declareCollections(openStore({ backend: 'sqlite', dir, guard: 'reject', requireFields: true }));
      const fpc = st.collection('fingerprints');
      const projs = ['1111111111111111', '2222222222222222', '3333333333333333', '4444444444444444', '5555555555555555'];
      const A = TX.fresh(), B = TX.fresh(TX.withJira);
      st.transaction(() => { for (let i = 0; i < 5000; i++) fpc.put(TX.fpDoc('p' + i, projs[i % 5], T0 + i * HOUR, i % 3 ? A : B)); });
      st.flush();
      const hist = { store: st, keys: { canonical: k => k, allKeys: k => [k] }, writes: {}, writesOf(c) { return this.writes[c] || 0; } };
      const { performance } = require('perf_hooks');
      // fino a tre prove, ci si ferma alla prima che sta nel tempo: una pausa del runner della CI (su macOS lo stesso codice
      // cambia di parecchie volte da un giro all'altro) non è il costo del codice, mentre un codice lento è lento a ogni prova
      // (CMP-RUNNER-10)
      const measure = async () => {
        const cards = new CARD.Cards({ history: hist, fingerprintOf: async () => null }); // nuovo: niente cache dalla prova prima
        await new Promise(r => setTimeout(r, 20));
        let last = performance.now(), worst = 0;
        const iv = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; }, 1);
        await new Promise(r => setTimeout(r, 10));
        worst = 0; last = performance.now();
        const a0 = performance.now();
        const first = await cards.signs();
        const total = performance.now() - a0;
        worst = Math.max(worst, performance.now() - last);
        clearInterval(iv);
        const c0 = performance.now();
        const again = await cards.signs();
        return { cards, first, total, worst, again, cached: performance.now() - c0 };
      };
      let r, tries = 0;
      // il fermo più lungo è un pezzo (SLICE) più il passo indivisibile più lungo (una pagina letta dal database): su una macchina
      // lenta quel passo costa di più, a ogni prova (sulla CI macOS 72 ms tre volte su tre). Un lavoro non spezzettato invece
      // ferma il motore per quasi tutto il giro: il limite è il numero fisso o metà del giro, il più grande (CMP-RUNNER-11)
            const stallOk = m => m.worst < Math.max(60, m.total / 2);
      do { r = await measure(); tries++; } while (tries < 3 && !(stallOk(r) && r.total < 2000 && r.cached < 20));
      const { cards, first, total, worst, again, cached } = r;
      // una scrittura di un'impronta cambia il timbro: il giro si rifà
      hist.writes.fingerprints = 1;
      const redo = cards.signs();
      const n = Object.keys(first.signs).length;
      // il segno è giusto: jira (i % 3 === 0) da una parte sola, contro la precedente dello stesso progetto (5 indietro)
      const expect = {};
      for (let i = 4850; i < 5000; i++) if ((i % 3 === 0) !== ((i - 5) % 3 === 0)) expect['p' + i] = 'p' + (i - 5);
      const want = j(Object.entries(first.signs).sort()) === j(Object.entries(expect).sort());
      ok(want && again === first && (await redo) !== first && stallOk(r) && total < 2000 && cached < 20,
        `segno per l'archivio, 5000 impronte SQLite: giro ${Math.round(total)} ms, fermo più lungo ${Math.round(worst)} ms (< 60, o meno di metà del giro su una macchina lenta), dalla cache ${cached.toFixed(1)} ms; prove ${tries} di 3; ${n} segni, giusti; una scrittura lo rifà`);
    } finally { try { st && st.close(); } catch {} try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  }

  console.log('ufficio: la pagina (Libro, archivio, report, 560 px)');
  {
    const read = f => fs.readFileSync(path.join(ROOT, 'renderer', f), 'utf8');
    const bot = read('bottega.js'), game = read('game.js'), css = read('style.css'), rep = read('report.js'), cmp = read('compare.js'), xpr = read('experiments.js'), pat = read('patterns.js');
    ok(/\$\{tab\('experiments', B\.xp/.test(bot) && /mine\.sort\(\(a, b\) => \(b\.last \|\| 0\) - \(a\.last \|\| 0\)/.test(bot) && /\['lessons', 'feedback', 'history', 'fear', 'experiments'\]/.test(bot) && /openExperiments\(\{ show:/.test(bot) && /platypus-exp: /.test(bot),
      'Libro: la quinta scheda ESPERIMENTI (nelle schede), per ultima corsa (regola 4.2), apribile da openBottega, con APRI I RISULTATI e l\'esempio del marcatore');
    const hsRules = (css.replace(/\r/g, '').match(/[^}]*\.hsign[^{]*\{[^}]*\}/g) || []).join('\n');
    ok(/const hs = x\.id && !x\.live && harnessSign\[x\.id\]/.test(game) && /#archive td\.when \.hsign \{[^}]*background: var\(--lgrey\)/.test(hsRules) && !/pink|magenta|--red|--accent/.test(hsRules),
      'archivio: il segno mai su una riga viva, mai in rosa (grigio chiaro, neutro)');
    ok(/onclick: \(\) => openCompare\(d\.prev\.sid, d\.sid\)/.test(cmp) && /openCompare\(hsb\.dataset\.prev, row\.dataset\.sid\)/.test(game) && /if \(it\.letter\) p\.append\(' ', labelMark\(it\)\)/.test(cmp),
      'CONFRONTA CON LA PRECEDENTE: A la precedente, B questa; i segni D/S della carta con la loro parola (CMP-OFFICE-6)');
    // CMP-PRIV-24: la mail si taglia per code point, mai a metà di un'emoji
    const cutSrc = (rep.match(/function cutCodePoints\(s, n\) \{[^\n]*\}/) || [''])[0];
    let cutOk = false;
    try { const cut = new Function(cutSrc + '; return cutCodePoints;')(); const t = 'x'.repeat(1799) + '\u{1F600}' + 'y'; const c = cut(t, 1800); cutOk = encodeURIComponent(c).length > 0 && c.endsWith('\u{1F600}') && Array.from(c).length === 1800; } catch { cutOk = false; }
    ok(cutOk && /encodeURIComponent\(cutCodePoints\(text\(\), 1800\)\)/.test(rep), 'report: INVIA PER MAIL taglia a 1800 caratteri interi, un\'emoji al taglio non rompe il link (CMP-PRIV-24)');
    ok(/show/.test(xpr) && /sofar/.test(xpr), 'pannello degli esperimenti: si apre su un esperimento (show) e conosce «una differenza finora»');
    ok(/td\.when[\s\S]{0,400}harnessSign|harnessSign[\s\S]{0,400}when/.test(game) && /signs=1/.test(game), 'archivio: il segno HARNESS CAMBIATO sotto la data, dalle impronte già nello storico');
    ok(/@media \(max-width: 600px\)[^{]*\{[^}]*#archive td\.acts[^}]*flex-wrap: wrap/.test(css.replace(/\r/g, '')) || /#archive \.acts \{[^}]*flex-wrap: wrap/.test(css), 'archivio a 560 px: le azioni vanno a capo, nessuna fuori dalla vista (CMP-UX-16)');
    ok(/data\.lines/.test(rep) && /leadLines\(data\.lines\)/.test(rep), 'report: le righe su schemi ed esperimenti, anche nel testo da copiare');
    {
      // K10: la cella delle azioni resta una cella di tabella, alta quanto la riga: con display flex sulla td, a 560 px una
      // riga con il segno sotto la data lasciava un buco scuro sotto i bottoni. Il flex sta nel div dentro la cella
      const flat = css.replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
      const rules = [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2] }));
      const onCell = rules.filter(r => r.sel.split(',').some(x => /^#archive (td)?\.acts$/.test(x.trim())) && /display\s*:\s*(inline-)?(flex|grid|block)/.test(r.body));
      const inner = rules.some(r => r.sel.split(',').some(x => x.trim() === '#archive td.acts .acts-in') && /display\s*:\s*flex/.test(r.body));
      ok(onCell.length === 0 && inner && /<td class="acts"><div class="acts-in">/.test(game) && /<\/div><\/td><\/tr>/.test(game),
        `archivio: la cella delle azioni non è flex (resta alta quanto la riga, niente buco a 560 px); il flex nel div .acts-in${onCell.length ? ' — ' + onCell.map(r => r.sel).join(' | ') : ''}`);
    }
    ok(/\{ card: sid/.test(cmp) && /CONFRONTA CON LA PRECEDENTE/.test(cmp), 'CONFRONTA: la carta d\'identità in cima e il confronto con la precedente');
    ok(/noted/.test(pat), 'SCHEMI: «notata nel report del …»');
  }
}

// l'API sul motore vero (dalla prova di fumo): la carta e il segno, le righe nel report, le protezioni
async function apiTests(ok, { port, get, core }) {
  console.log('ufficio: l\'API');
  const store = core.history.store;
  const K = 'dddddddddddddddd';
  const fpc = store.collection('fingerprints');
  fpc.put(TX.fpDoc('k8-smoke-0', K, T0, TX.fresh()));
  fpc.put(TX.fpDoc('k8-smoke-1', K, T0 + HOUR, TX.fresh(TX.withJira)));
  const bad = await get(port, '/api/compare?card=' + encodeURIComponent('con spazi'));
  const c1 = JSON.parse((await get(port, '/api/compare?card=k8-smoke-1&compute=0')).body);
  const sg = JSON.parse((await get(port, '/api/compare?signs=1')).body);
  ok(bad.status === 400 && JSON.parse(bad.body).reason === 'session' && c1.ok && c1.sign.changed && c1.prev.sid === 'k8-smoke-0' && c1.card.layers.length === 4 && sg.ok && sg.signs['k8-smoke-1'] === 'k8-smoke-0',
    'API: GET /api/compare?card= la carta e il segno contro la precedente del progetto; ?signs=1 il segno per l\'archivio; un id non valido 400');
  // una riga salvata nel report del suo giorno, con il nome del tipo letto al momento (qui senza nome: l'etichetta neutra)
  const day = DL.dayKey(Date.now());
  store.collection('daily_lines').put({ _id: 'p:' + KID + ':0:aaaaaaaaaaaaaaa1', t: Date.now(), what: 'pattern', day, kind: KID, rev: 0, cell: 'aaaaaaaaaaaaaaa1', outcome: 'O2', type: 'prop',
    members: [{ fam: 'H3', type: 'set', flip: false, name: 'jira' }], a: 0.8, b: 0.3, diff: 0.5, lo: 0.2, hi: 0.7, nA: 12, nB: 18, p: 0.0001, m: 100, projects: [K], project: K });
  const rp = JSON.parse((await get(port, '/api/report?day=' + day)).body);
  ok(rp.lines && rp.lines.items.length === 1 && /Tipo senza nome · 0a0a|Unnamed kind · 0a0a/.test(rp.lines.items[0].text), 'API: GET /api/report porta la riga del giorno, con il nome risolto al momento');
  // una riga di un tipo su due progetti, con `project` dell'altro: la toglie "Dimentica" di questo (history.forgetProject → daily.forget)
  const OTHER = 'eeeeeeeeeeeeeeee';
  store.collection('daily_lines').put({ _id: 'p:' + KID2 + ':0:aaaaaaaaaaaaaaa2', t: Date.now(), what: 'pattern', day, kind: KID2, rev: 0, cell: 'aaaaaaaaaaaaaaa2', outcome: 'O2', type: 'prop',
    members: [], a: 0.8, b: 0.3, diff: 0.5, lo: 0.2, hi: 0.7, nA: 12, nB: 18, p: 0.0001, m: 100, projects: [OTHER, K], project: OTHER });
  // una sessione viva: la carta si calcola in memoria, mai nello storico (il collegamento di index.js, regola 3.5)
  const LIVE = 'k8-live-0001';
  const asked = [];
  const orig = core.fingerprints.fingerprintOf;
  // la sessione si fa come la fa il motore (ensureSession, l'unico che mette sessioni nello stato): un oggetto a mano senza
  // subs faceva cadere il tick di 1 s se passava mentre la richiesta qui sotto aspettava (CMP-OFFICE-7); il tick qui lo prova
  core.state.ensureSession(LIVE, 'C:\\k8\\live');
  core.state.tick();
  core.fingerprints.fingerprintOf = async (sid, o) => { asked.push([sid, o && o.store]); return { status: 'computed', stored: false, t: Date.now(), project: K, fingerprint: TX.fresh() }; };
  let cl = null;
  try { cl = JSON.parse((await get(port, '/api/compare?card=' + LIVE)).body); } finally { core.fingerprints.fingerprintOf = orig; core.state.sessions.delete(LIVE); }
  ok(cl && cl.ok && cl.live && asked.length >= 1 && asked.every(a => a[0] === LIVE && a[1] === false) && !fpc.get(LIVE),
    `API: la carta di una sessione viva chiede l'impronta con store: false (${j(asked)}) e non la scrive`);
  // "Dimentica": le righe e il segno del progetto se ne vanno
  const fg = JSON.parse((await get(port, '/api/store', 'POST', JSON.stringify({ action: 'forget', key: K, confirm: true }))).body);
  const sg2 = JSON.parse((await get(port, '/api/compare?signs=1')).body);
  ok(fg.ok && store.collection('daily_lines').count({ kind: KID }) === 0 && store.collection('daily_lines').count({ kind: KID2 }) === 0 && !sg2.signs['k8-smoke-1'], 'API: dopo «Dimentica questo progetto» le righe del report (anche di un tipo su due progetti) e il segno del progetto non ci sono più');
}

if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-compare-office');
  let fails = 0;
  run((c, m) => { if (!c) { fails++; console.log('  FALLITA: ' + m); } else console.log('  ok: ' + m); }).then(() => { done(); if (fails) { console.log(fails + ' prove fallite'); process.exit(1); } console.log('Tutto a posto.'); process.exit(0); });
}
module.exports = { run, apiTests };
