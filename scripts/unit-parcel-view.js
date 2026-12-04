#!/usr/bin/env node
'use strict';
// Prove della linea dei pacchi (2.19.1, K1 di docs/plans/2.19.1-parcel-clarity.md): l'asse del tempo del dente di sega.
// renderer/parcel.js gira in una vm con una finestra finta (niente canvas: le funzioni dell'asse sono pure) e la prova
// usa window.PlatypusParcel.axis su un elenco finto di chiamate: le pause oltre la soglia, la disposizione delle barre con
// le interruzioni, gli orari sotto le barre (inizio, fine, adesso, dopo una pausa, senza sovrapposizioni, la data quando la
// sessione passa la mezzanotte) e quando la sessione è in corso. Si può lanciare anche da sola: node scripts/unit-parcel-view.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

function load() {
  const fill = (s, p) => String(s).replace(/\{(\w+)\}/g, (m, k) => (p && k in p ? String(p[k]) : m));
  const ctx = {
    AO_I18N: { locale: 'it-IT' },
    tr: fill, trn: (a, b, n, p) => fill(n === 1 ? a : b, { n, ...p }),
    C: new Proxy({}, { get: (_, k) => String(k) }),
    PAL: { tint: { bg: 'bg', panel: 'panel', raised: 'raised' }, light: { faint: 'faint' } },
    Intl, Date, Math, console,
  };
  ctx.window = ctx; // come nel browser: window è l'oggetto globale
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'parcel.js'), 'utf8'), ctx, { filename: 'parcel.js' });
  load.last = ctx.window.PlatypusParcel || {};
  return ctx.window.PlatypusParcel && ctx.window.PlatypusParcel.axis;
}

// le chiamate finte: raffiche a 30 s, una pausa di 42 min, una di 4 min (sotto soglia), una chiamata senza orario
const MIN = 60000;
// oggi alle 9, ora locale: la prova non dipende dal fuso né dal giorno in cui gira (un orario di un altro giorno
// porta la data, e le prove sugli orari senza data fallirebbero il giorno dopo)
const T0 = (() => { const d = new Date(); d.setHours(9, 0, 0, 0); return d.getTime(); })();
function calls(spec) {
  const out = []; let t = T0, n = 1;
  for (const s of spec) {
    if (s.gap) { t += s.gap; continue; }
    for (let k = 0; k < s.burst; k++) { out.push({ n: n++, t: s.noTime && k === 0 ? 0 : t }); t += 30000; }
  }
  return out;
}

function run(ok) {
  const A = load();
  ok(!!A && typeof A.pausesOf === 'function' && typeof A.layout === 'function' && typeof A.timeTicks === 'function',
    'parcel.js: le funzioni dell\'asse del tempo si caricano in una vm (window.PlatypusParcel.axis)');
  if (!A) return;

  // ---- le pause
  const cs = calls([{ burst: 10 }, { gap: 42 * MIN }, { burst: 6 }, { gap: 4 * MIN }, { burst: 5 }, { gap: 3 * 3600000 }, { burst: 4, noTime: true }]);
  const ps = A.pausesOf(cs);
  ok(A.PAUSE_MS === 5 * MIN && ps.length === 1 && ps[0].i === 10 && Math.abs(ps[0].ms - (42 * MIN + 30000)) < 1,
    'pacco, asse: una pausa oltre i 5 minuti si trova (la chiamata dopo, la durata); 4 minuti no; una chiamata senza orario non fa pausa: ' + JSON.stringify(ps));
  const ps2 = A.pausesOf(cs, 3 * MIN);
  ok(ps2.length === 2 && ps2[1].i === 16, 'pacco, asse: la soglia si può cambiare (3 min: anche la pausa di 4 minuti)');
  ok(A.dur(42 * MIN) === '42 min' && A.dur(65 * MIN) === '1 h 5 min' && A.dur(120 * MIN) === '2 h' && A.dur(50 * 3600000) === '2 g 2 h',
    'pacco, asse: le durate si leggono (42 min, 1 h 5 min, 2 h, 2 g 2 h): ' + [A.dur(42 * MIN), A.dur(65 * MIN), A.dur(120 * MIN), A.dur(50 * 3600000)].join(' · '));

  // ---- la disposizione: barre per indice, uno spazio per pausa
  const c2 = calls([{ burst: 10 }, { gap: 42 * MIN }, { burst: 10 }]);
  const p2 = A.pausesOf(c2);
  const L = A.layout(c2, 500, { pauses: p2 });
  const widths = L.x.slice(1).map((x, i) => x - L.x[i]);
  ok(L.breaks.length === 1 && L.breaks[0].i === 10 && L.breaks[0].x1 - L.breaks[0].x0 === 24 && Math.abs(L.end - 500) < 1e-6 && Math.abs(L.bw - (500 - 24) / 20) < 1e-9,
    'pacco, asse: le barre hanno tutte la stessa larghezza e la pausa ha il suo spazio (24 px), e il totale è la larghezza: ' + JSON.stringify(L.breaks));
  ok(widths.filter(w => Math.abs(w - L.bw) > 1e-9).length === 1 && Math.abs(L.x[10] - L.x[9] - L.bw - 24) < 1e-9,
    'pacco, asse: solo fra la chiamata 10 e la 11 c\'è lo spazio della pausa');
  ok(A.idxAt(L.x, L.x[10] - 1) === 9 && A.idxAt(L.x, L.x[10]) === 10 && A.idxAt(L.x, -5) === -1,
    'pacco, asse: la ricerca della barra sotto una x funziona anche dopo una pausa');
  // in corso: dall'ultima chiamata a adesso sono passati 12 minuti, una pausa anche quella, in fondo
  const Lt = A.layout(c2, 500, { pauses: p2, tail: 12 * MIN, endW: 6 });
  ok(Lt.breaks.length === 2 && Lt.breaks[1].i === 20 && Lt.breaks[1].ms === 12 * MIN && Math.abs(Lt.end - 494) < 1e-6,
    'pacco, asse: con la sessione in corso, una pausa fino a adesso ha il suo spazio in fondo, prima del segno di "adesso"');
  const Ls = A.layout(c2, 500, { pauses: p2, tail: 2 * MIN });
  ok(Ls.breaks.length === 1, 'pacco, asse: due minuti dall\'ultima chiamata non sono una pausa');
  // tante pause in poco spazio: gli spazi si stringono, le barre restano
  const many = []; for (let k = 0; k < 40; k++) many.push({ n: k + 1, t: T0 + k * 10 * MIN });
  const Lm = A.layout(many, 300, { pauses: A.pausesOf(many) });
  ok(Lm.breaks.length === 39 && Lm.bw > 0 && Lm.breaks.reduce((s, b) => s + b.x1 - b.x0, 0) <= 300 * 0.3 + 1e-6,
    'pacco, asse: con 39 pause in 300 px gli spazi delle pause non superano un terzo della larghezza');

  // ---- gli orari sotto le barre
  const w8 = s => s.length * 8;
  const xs = L.x.map(x => x + L.bw / 2);
  const tk = A.timeTicks(c2, xs, { x0: 0, x1: 500, pauses: p2, w: w8 });
  const kinds = tk.map(t => t.kind), byI = new Map(tk.map(t => [t.i, t]));
  ok(kinds[0] === 'start' && kinds[kinds.length - 1] === 'end' && /^inizio 09:00$/.test(tk[0].text) && /^fine /.test(tk[tk.length - 1].text),
    'pacco, asse: il primo orario dice l\'inizio e l\'ultimo la fine: ' + tk.map(t => t.text).join(' | '));
  ok(byI.has(10) && byI.get(10).text === new Date(c2[10].t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
    'pacco, asse: la prima chiamata dopo la pausa ha il suo orario');
  ok(tk.every((t, k) => k === 0 || t.l >= tk[k - 1].l + tk[k - 1].w) && tk.every(t => t.l >= 0 && t.l + t.w <= 500),
    'pacco, asse: gli orari non si sovrappongono e restano dentro il grafico');
  ok(new Set(tk.filter(t => t.kind === 'time').map(t => t.text)).size === tk.filter(t => t.kind === 'time').length,
    'pacco, asse: mai due volte lo stesso minuto');
  // stretto: restano inizio e fine, prima di tutto il resto
  const tn = A.timeTicks(c2, c2.map((c, i) => 4 + i * 9.8), { x0: 0, x1: 200, pauses: p2, w: w8 });
  ok(tn.length >= 2 && tn[0].kind === 'start' && tn[tn.length - 1].kind === 'end',
    'pacco, asse: in poco spazio inizio e fine vincono sugli altri orari: ' + tn.map(t => t.text).join(' | '));
  // in corso: niente "fine", c'è "adesso" in fondo
  const tl = A.timeTicks(c2, xs, { x0: 0, x1: 520, pauses: p2, live: true, nowX: 515, w: w8 });
  ok(tl.some(t => t.kind === 'now' && t.text === 'adesso') && !tl.some(t => t.kind === 'end'),
    'pacco, asse: con la sessione in corso l\'asse finisce con "adesso", non con la fine');
  // una pagina di mezzo: né inizio né fine (non sono l'inizio e la fine della sessione)
  const tm = A.timeTicks(c2, xs, { x0: 0, x1: 500, pauses: p2, first: false, last: false, w: w8 });
  ok(!tm.some(t => t.kind === 'start' || t.kind === 'end'), 'pacco, asse: una pagina di mezzo non segna inizio e fine');
  // fuori vista (zoom): nessun orario fuori dal grafico
  const tz = A.timeTicks(c2, xs.map(x => x * 4 - 600), { x0: 0, x1: 500, pauses: p2, w: w8 });
  ok(tz.every(t => t.x >= 0 && t.x <= 500) && !tz.some(t => t.kind === 'start'), 'pacco, asse: con lo zoom gli orari fuori vista non si scrivono');
  // passata la mezzanotte: la data compare all'inizio e sul primo orario del giorno dopo
  const night = [{ n: 1, t: new Date(2026, 11, 3, 23, 50).getTime() }, { n: 2, t: new Date(2026, 11, 3, 23, 55).getTime() }, { n: 3, t: new Date(2026, 11, 4, 0, 20).getTime() }, { n: 4, t: new Date(2026, 11, 4, 0, 21).getTime() }];
  const pn = A.pausesOf(night), Ln = A.layout(night, 600, { pauses: pn });
  const tnight = A.timeTicks(night, Ln.x.map(x => x + Ln.bw / 2), { x0: 0, x1: 600, pauses: pn, w: w8 });
  const t3 = tnight.find(t => t.i === 2);
  ok(/dic/.test(tnight[0].text) && t3 && /4 dic/.test(t3.text) && !/dic/.test((tnight.find(t => t.i === 1) || { text: '' }).text),
    'pacco, asse: una sessione che passa la mezzanotte mostra la data all\'inizio e al cambio di giorno: ' + tnight.map(t => t.text).join(' | '));

  // ---- le etichette su una riga (compattazioni): una per gruppo, la lunga se ci sta, se no la corta
  const lab = A.placeLabels([{ x: 10, w: 150, pri: 2, align: 'left', g: 1 }, { x: 10, w: 60, pri: 1, align: 'left', g: 1 }, { x: 170, w: 250, pri: 2, align: 'left', g: 2 }, { x: 170, w: 60, pri: 1, align: 'left', g: 2 }, { x: 60, w: 40, pri: 1, align: 'left', g: 3 }], 0, 400);
  ok(lab.length === 2 && lab[0].g === 1 && lab[0].w === 150 && lab[1].g === 2 && lab[1].w === 60 && lab[1].l === 170,
    'pacco, asse: due etichette vicine non si coprono: la lunga se ci sta, se no la corta, una per gruppo, e quella che non ci sta resta fuori: ' + JSON.stringify(lab.map(l => [l.g, l.w, Math.round(l.l)])));

  // ---- i bordi (dalle mutazioni sopravvissute alla revisione di K1): ogni regola provata da sola, senza sovrapposizioni
  const ex = [{ n: 1, t: T0 }, { n: 2, t: T0 + 5 * MIN }, { n: 3, t: T0 + 5 * MIN + 299999 }];
  ok(A.pausesOf(ex).length === 1 && A.pausesOf(ex)[0].i === 1 && A.pausesOf([{ t: T0 }, { t: T0 + 5 * MIN - 1 }]).length === 0,
    'pacco, asse: una pausa di 5 minuti esatti conta; un millisecondo in meno no');
  const same = []; for (let k = 0; k < 6; k++) same.push({ n: k + 1, t: T0 + 2 * MIN + k * 5000 }); // sei chiamate nello stesso minuto
  const ts = A.timeTicks(same, same.map((c, i) => 100 + i * 200), { x0: 0, x1: 1400, first: false, last: false, w: w8 });
  ok(ts.length === 2 && ts.every(t => t.kind === 'time'), 'pacco, asse: lo stesso minuto non si ripete anche quando c\'è posto (resta il primo, e l\'ultima chiamata): ' + ts.map(t => t.i + ':' + t.text).join(' | '));
  const tlive = A.timeTicks(c2, c2.map((c, i) => 10 + i * 60), { x0: 0, x1: 2000, pauses: p2, live: true, nowX: 1990, w: w8 });
  ok(!tlive.some(t => t.kind === 'end') && tlive.some(t => t.kind === 'now') && tlive.some(t => t.i === 19 && t.kind === 'time'),
    'pacco, asse: in corso l\'ultima chiamata ha il suo orario ma non "fine", anche con "adesso" lontano');
  const grp = A.placeLabels([{ x: 10, w: 50, pri: 2, align: 'left', g: 7 }, { x: 300, w: 50, pri: 1, align: 'left', g: 7 }], 0, 400);
  ok(grp.length === 1 && grp[0].x === 10, 'pacco, asse: un\'etichetta sola per gruppo, anche quando la seconda ci starebbe');
  ok(A.dur(59600) === '1 min' && A.dur(89000) === '1 min' && A.dur(91000) === '2 min' && A.dur(3599000) === '1 h',
    'pacco, asse: le durate si arrotondano al minuto più vicino: ' + [A.dur(59600), A.dur(89000), A.dur(91000), A.dur(3599000)].join(' · '));
  // stretto: la chiamata dopo la pausa vince sulla chiamata normale accanto
  const pp = [{ n: 1, t: T0 }, { n: 2, t: T0 + MIN }, { n: 3, t: T0 + 2 * MIN }, { n: 4, t: T0 + 60 * MIN }, { n: 5, t: T0 + 61 * MIN }];
  const tp = A.timeTicks(pp, [0, 100, 236, 270, 500], { x0: 0, x1: 600, pauses: A.pausesOf(pp), first: false, last: false, w: w8 });
  ok(tp.some(t => t.i === 3) && !tp.some(t => t.i === 2), 'pacco, asse: in poco spazio l\'orario dopo una pausa vince su quello prima: ' + tp.map(t => t.i + ':' + t.text).join(' | '));

  // ---- la data negli orari (K4): un orario di ieri non si confonde con uno di oggi
  const P = load.last;
  const now = new Date(2026, 11, 4, 10, 0).getTime(), today = new Date(2026, 11, 4, 9, 30).getTime(), yday = new Date(2026, 11, 3, 9, 30).getTime();
  ok(A.whenOf(today, false, now) === '09:30' && /^3 dic 09:30$/.test(A.whenOf(yday, false, now)) && /dic/.test(A.whenOf(today, true, now)) && A.whenOf(0, false, now) === '',
    'pacco, orari: hh:mm per oggi, con la data per un altro giorno o in una sessione a cavallo di due giorni: ' + [A.whenOf(today, false, now), A.whenOf(yday, false, now), A.whenOf(today, true, now)].join(' | '));
  const ty = A.timeTicks(c2, xs, { x0: 0, x1: 500, pauses: p2, w: w8, now: c2[19].t + 86400000 });
  ok(/^inizio \d+ dic 09:00$/.test(ty[0].text), 'pacco, asse: una sessione di ieri ha la data sull\'inizio: ' + ty[0].text);

  // ---- i nomi dei blocchi (K3, UI-PARCEL-2): le chiavi del motore non arrivano a chi legge
  const bn = P.blockName;
  const names = [bn({ cat: 'your-prompt', label: 'prompt' }), bn({ cat: 'summary', label: 'summary' }), bn({ cat: 'memory', label: 'nested_memory' }), bn({ cat: 'reminders', label: 'reminders' }),
    bn({ cat: 'platypus', label: 'platypus' }), bn({ cat: 'fixed', label: 'skill_listing' }), bn({ cat: 'reminders', label: 'some_new_type' }), bn({ cat: 'tool-results', label: 'Read src/a.ts' }), bn({ cat: 'hook-context', label: 'hook-context' })];
  ok(names.every(x => !/_|^(prompt|summary|reminders|platypus|hook-context)$/.test(x)) && names[7] === 'Read src/a.ts' && names[0] === 'il tuo prompt' && names[6] === 'promemoria di sistema',
    'pacco, blocchi: prompt, summary, nested_memory, skill_listing e le altre chiavi diventano nomi; "Read src/a.ts" resta: ' + names.join(' | '));

  // ---- quanto sbagliano le stime (K3, UI-PARCEL-9): dall'errore dopo la calibrazione, mai "NaN"
  const et = P.errText({ samples: 12, before: { n: 12, mean: 0.2 }, after: { n: 12, mean: 0.081, median: 0.05, bias: 0.01 }, cpt: { en: 3.6, code: 2.9 } });
  ok(/8,1%/.test(et) && /12 chiamate/.test(et) && !/NaN|object/.test(et) && P.errText({ samples: 0, before: null, after: null }) === '' && P.errText({}) === '',
    'pacco, legenda: la frase sull\'errore delle stime usa error.after e c\'è solo se ci sono campioni: ' + et);

  // ---- K6: il segno esatto, i perché tradotti, la sezione MCP (solo numeri e nomi dei server)
  ok(P.HOW && P.HOW.exact && P.HOW.exact.sign && P.HOW.exact.sign !== P.HOW.estimated.sign, 'pacco, K6: le righe "exact" hanno il loro segno, diverso da ~ stimato');
  const codes = ['no-request', 'missing-base', 'missing-messages', 'missing-shape', 'too-big', 'qualcosa-di-nuovo'];
  const whys = codes.map(P.whyText);
  ok(whys.every((w, i) => w && !w.includes(codes[i]) && !/[a-z]+-[a-z]+/.test(w)) && new Set(whys).size === whys.length,
    'pacco, K6: i perché di una chiamata non esatta sono frasi, mai il codice del motore: ' + whys.join(' | '));
  // esc arriva con mount() (le prime righe): un riquadro finto basta per averla
  const fakeMount = { esc: x => String(x).replace(/[&<>"']/g, '_'), justPanned: () => false, zoomOf: () => ({ k: 1, x: 0 }), where: () => ({}), fitCanvas: () => ({}), stats: () => {} };
  try { P.mount({ innerHTML: '', querySelector: () => ({ addEventListener() {}, set onclick(v) {} }) }, fakeMount); } catch (e) { /* il riquadro finto non regge tutto: basta esc */ }
  const mcp = { calls: 6, shapes: 1, how: 'estimated', system: { chars: 9000, tokens: 3000 }, groups: [
    { key: 'built-in', server: null, tools: 7, chars: 7560, perCall: 2520, session: { tokens: 15120, read: 10080, write: 5040, fresh: 0, calls: 6 } },
    { key: 'mcp:linear', server: 'linear', tools: 3, chars: 6480, perCall: 2160, session: { tokens: 12960, read: 8640, write: 4320, fresh: 0, calls: 6 } },
    { key: 'mcp:github', server: 'github', tools: 6, chars: 12960, perCall: 4320, session: { tokens: 25920, read: 17280, write: 8640, fresh: 0, calls: 6 } }] };
  let mh = '';
  try { mh = P.mcpHtml({ mcp }); } catch (e) { mh = 'ERR ' + e.message; }
  const rowsOrder = [...mh.matchAll(/<td class="l">([^<]+)<\/td>/g)].map(x => x[1]);
  ok(rowsOrder.join() === 'github,linear,strumenti di Claude Code' && /4,3k/.test(mh) && /26k/.test(mh),
    'pacco, K6: i server MCP dal più pesante per chiamata, gli strumenti nativi in fondo, per chiamata e sulla sessione: ' + rowsOrder.join(' | '));
  const none = P.mcpHtml({ mcp: null });
  ok(/Claude Code più vecchio/.test(none) && !/<table/.test(none), 'pacco, K6: senza i dati, la sezione dice che questo transcript non lo dice');

  // ---- K8: il ritorno senza dettaglio (verde pieno) ha la sua voce nella legenda solo quando c'è
  ok(A.hasPlainReturn([{ output: 500, out: {} }]) && A.hasPlainReturn([{ output: 500 }]) && !A.hasPlainReturn([{ output: 500, out: { text: 300, thinking: 200 } }]) && !A.hasPlainReturn([{ output: 0 }]) && !A.hasPlainReturn([]),
    'pacco, K8: un ritorno misurato senza divisione si riconosce; uno diviso o vuoto no');

  // ---- in corso o no
  const d = { calls: c2, page: { from: 0, count: 20, total: 20 } }, lastT = c2[19].t;
  ok(A.isLive(d, {}, lastT + 2 * MIN) && !A.isLive(d, {}, lastT + 3 * 3600000) && !A.isLive(d, { replay: true }, lastT) &&
    A.isLive(d, { live: true }, lastT + 3 * 3600000) && !A.isLive({ calls: c2, page: { from: 0, count: 10, total: 20 } }, {}, lastT),
    'pacco, asse: in corso se lo dice la mappa; se no, se l\'ultima chiamata è recente; mai in una registrazione o in una pagina vecchia');
}

module.exports = { run };

if (require.main === module) {
  let bad = 0;
  run((cond, msg) => { if (!cond) bad++; console.log((cond ? 'ok   ' : 'FAIL ') + msg); });
  if (bad) { console.log(bad + ' prove fallite'); process.exit(1); }
  console.log('Tutto a posto.');
}
