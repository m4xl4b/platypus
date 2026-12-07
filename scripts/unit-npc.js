#!/usr/bin/env node
'use strict';
// I personaggi dell'ufficio dal vivo, senza finestra (piano 2.17, V6): fino a qui nessuna prova faceva girare
// updateNpcs o drawCat, e un gatto che non si alza mai dal pouf passava tutte le prove (UI-BUG-6).
// Come scripts/unit-perf.js fa per frameGate, le funzioni vere si estraggono da renderer/game.js e girano in una vm,
// con un piano finto: una sala creativa con il pouf, due scrivanie, due agenti seduti. Il tempo lo fa avanzare la prova,
// a 60 passi al secondo. Si può lanciare anche da sola: node scripts/unit-npc.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

// le funzioni di game.js che servono, prese dal sorgente (finiscono alla prima "}" a inizio riga, come frameGate)
const WANTED = ['settingOn', 'poufPlace', 'besidePlace', 'corridorEndPlace', 'npcGo', 'routeBetweenPlaces', 'makeNpc', 'dropNpc', 'catGo', 'catTurn', 'catReroute', 'catStrollPlaces', 'relayoutPeople', 'updateNpcs', 'drawCat', 'floorStill'];
function extract(src) {
  const out = [], missing = [];
  for (const name of WANTED) {
    // su una riga sola (function f() { ... }) oppure fino alla graffa di chiusura a inizio riga
    const m = new RegExp('^function ' + name + '\\([^\\n]*\\}$', 'm').exec(src) || new RegExp('^function ' + name + '\\([\\s\\S]*?\\n\\}', 'm').exec(src);
    if (m) out.push(m[0]); else missing.push(name);
  }
  const consts = /^const CAT_NAP_MS = [^\n]*$/m.exec(src);
  return { code: (consts ? consts[0] + '\n' : '') + out.join('\n'), missing, idle: !!consts };
}

// il piano finto e quello che updateNpcs si aspetta intorno; alla fine un oggetto per guidarlo dalla prova
const PRELUDE = `
const ELEV = { x: 20, y: 37 }, W = 480, SPEED = 46;
const C = new Proxy({}, { get: (_, k) => String(k) }), PAL = { cat: { brown: 'brown' }, shared: {}, npc: {} };
const tr = s => s;
const snap = { settings: { pestEnabled: false, hrEnabled: false, elderEnabled: false, nightAuto: false, catEnabled: true } };
const chars = new Map();
const confetti = [];
let npcs = [], npcT0 = 0, energy = false;
const DESKS = { a1: { agentId: 'a1', x: 100, top: 150, seatX: 110, seatY: 170 }, a2: { agentId: 'a2', x: 380, top: 150, seatX: 390, seatY: 170 } };
const floor = { s: { id: 's1' }, lineYs: [60, 140], corridorY: line => 60 + line * 80, creative: { doorX: 300, line: 0, x: 260, y: 70, w: 100, h: 50, boards: [{ key: 'A', spot: { x: 290, y: 108 } }] }, rooms: [{ desks: Object.values(DESKS) }] };
function geomOf() { return null; }
function deskFor(id) { const c = chars.get(id); return c && !c.noDesk && DESKS[id] || null; }
function entryPath(desk) { const cy = floor.corridorY(1); return [{ x: ELEV.x, y: ELEV.y }, { x: ELEV.x, y: cy }, { x: desk.x, y: cy }, { x: desk.x, y: cy + 10 }, { x: desk.seatX, y: cy + 10 }, { x: desk.seatX, y: desk.seatY }]; }
function placeEntry() { return { corr: { x: ELEV.x, y: floor.corridorY(0) }, inner: [{ x: ELEV.x, y: ELEV.y }] }; }
function isNight() { return false; }
function openElevator() {}
function updateFear() {}
function fearOn() { return false; }
function hrName() { return ''; }
const fearState = { queue: [] }, elder = { sid: null, hints: [], back: new Map(), last: new Map() };
const drawn = [];
function R(x, y, w, h) { drawn.push({ x, y, w, h }); }
function pixText(s, x, y) { drawn.push({ text: s, x, y }); }
function tk(t, n) { return t / n; }
function deco(t, n) { return energy ? 0 : t / n; }
`;
const API = `
({
  chars, DESKS, snap, floor,
  relayout: () => relayoutPeople(),
  board: () => { const p = catStrollPlaces()[0]; return p.inner[p.inner.length - 1]; },
  cat: () => npcs.find(n => n.npc === 'cat'),
  npcs: () => npcs,
  step: (dt, t) => updateNpcs(dt, t),
  still: () => floorStill(),
  pouf: () => { const p = poufPlace(); return p.inner[p.inner.length - 1]; },
  beside: id => { const p = besidePlace(DESKS[id]); return p.inner[p.inner.length - 1]; },
  draw: (t) => { drawn.length = 0; const c = npcs.find(n => n.npc === 'cat'); if (c) drawCat(c, t); return drawn.slice(); },
  setRandom: f => { Math.random = f; },
  setEnergy: on => { energy = on; },
})`;

function world(src) {
  const ex = extract(src);
  if (ex.missing.length) return { missing: ex.missing };
  const w = vm.runInNewContext(PRELUDE + ex.code + API, {}, { filename: 'game.js (estratto)' });
  w.idle = ex.idle;
  w.t = 1000;
  w.jump = 0; // il passo più lungo del gatto in un giro: se compare altrove senza camminare, si vede qui
  // fa avanzare il tempo fino a `until` (al massimo `sec` secondi): un giro ogni 1/60 s, come il ciclo vero
  // (w.fps = 15: il passo del risparmio energetico)
  w.fps = 60;
  w.run = (sec, until) => {
    for (let i = 0; i < sec * w.fps; i++) {
      const c0 = w.cat(), x0 = c0 && c0.x, y0 = c0 && c0.y;
      w.t += 1000 / w.fps;
      w.step(1 / w.fps, w.t);
      const c = w.cat();
      if (c && c0 === c) w.jump = Math.max(w.jump, Math.hypot(c.x - x0, c.y - y0));
      if (until && until()) return true;
    }
    return !until;
  };
  w.seat = (id, extra = {}) => { const c = { id, phase: 'seated', x: w.DESKS[id].seatX, y: w.DESKS[id].seatY, alpha: 1, data: { status: 'working' }, ...extra }; w.chars.set(id, c); return c; };
  return w;
}
const near = (a, b, d = 1.5) => !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) <= d;

function run(ok) {
  console.log('personaggi dell\'ufficio dal vivo (gatto)');
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'game.js'), 'utf8');
  const probe = world(src);
  ok(!probe.missing, 'personaggi: le funzioni del gatto si estraggono da renderer/game.js' + (probe.missing ? ' (mancano: ' + probe.missing.join(', ') + ')' : ''));
  if (probe.missing) return;

  // ---- un agente bloccato: il gatto lascia il pouf, cammina fino alla sua scrivania, e torna quando l'avviso finisce
  {
    const w = world(src);
    w.setRandom(() => 0.999); // il giretto senza avvisi il più tardi possibile: qui si guarda solo l'avviso
    const a1 = w.seat('a1');
    w.run(1);
    const cat = w.cat(), pouf = w.pouf();
    ok(cat && cat.phase === 'nap' && near(cat, { x: pouf.x, y: pouf.y - 6 }) && w.still(), 'gatto: senza avvisi dorme sul pouf della sala creativa, e il piano è fermo');
    const napDraw = w.draw(w.t);
    ok(napDraw.length > 5 && napDraw.some(d => d.text === 'Z') && napDraw.every(d => Math.abs(d.x - pouf.x) < 16), 'gatto: addormentato si disegna sul pouf, con la Z');
    a1.alert = { kind: 'stuck', id: 'x' };
    w.run(0.1);
    const left = cat.phase === 'walk' && cat.path.length > 0 && !w.still();
    w.run(1);
    const walkDraw = w.draw(w.t), onTheWay = !near(cat, pouf, 20) && !near(cat, w.beside('a1'), 20);
    const arrived = w.run(60, () => cat.phase === 'keys');
    ok(left && onTheWay, 'gatto: con un agente bloccato si alza dal pouf e si mette in cammino (il piano non è più fermo)');
    ok(arrived && near(cat, w.beside('a1')) && cat.target === 'a1' && !cat.path.length, `gatto: arriva alla scrivania di chi è bloccato (${Math.round(cat.x)},${Math.round(cat.y)})`);
    ok(w.jump < 8, `gatto: ci arriva camminando, mai di colpo (passo più lungo ${w.jump.toFixed(1)} px)`);
    const keysDraw = w.draw(w.t);
    ok(walkDraw.length > 5 && !walkDraw.some(d => d.text) && keysDraw.some(d => d.text === 'Z') && keysDraw.filter(d => !d.text).every(d => Math.abs(d.x - (w.DESKS.a1.x + 12)) < 16 && Math.abs(d.y - (w.DESKS.a1.top + 24)) < 16),
      'gatto: in cammino si disegna dov\'è, arrivato si disegna sulla tastiera');
    w.run(20);
    ok(cat.phase === 'keys' && w.still(), 'gatto: resta sulla tastiera finché l\'avviso dura, senza tenere sveglio il ciclo');
    a1.alert = null;
    w.jump = 0;
    const home = w.run(60, () => cat.phase === 'nap');
    ok(home && near(cat, pouf) && !cat.target && w.jump < 8, 'gatto: finito l\'avviso torna al pouf, camminando, e si riaddormenta');
    // l'avviso «errors» vale come «stuck»; un agente che non è seduto no
    a1.alert = { kind: 'errors', id: 'y' }; a1.phase = 'walk';
    w.run(2);
    const ignored = cat.phase === 'nap';
    a1.phase = 'seated';
    ok(ignored && w.run(60, () => cat.phase === 'keys'), 'gatto: va anche da chi sbaglia tre volte di fila, ma solo se è seduto');

    // ---- UI-BUG-6b: l'avviso sparisce mentre cammina → torna indietro subito, senza arrivare fino in fondo
    a1.alert = null; w.run(60, () => cat.phase === 'nap');
    a1.alert = { kind: 'stuck', id: 'z' };
    w.run(2.5); // a metà strada
    const mid = { x: cat.x, y: cat.y }, walking = cat.phase === 'walk' && cat.path.length > 0;
    a1.alert = null;
    w.jump = 0;
    let reached = false, t0 = w.t;
    const back = w.run(60, () => { if (cat.phase === 'keys' || near(cat, w.beside('a1'), 3)) reached = true; return cat.phase === 'nap'; });
    const took = (w.t - t0) / 1000;
    ok(walking && !near(mid, pouf, 30) && back && !reached && near(cat, pouf) && w.jump < 8 && took < 4,
      `gatto (UI-BUG-6b): se l'avviso sparisce mentre cammina torna subito sui suoi passi (${took.toFixed(1)} s per tornare, senza passare dalla scrivania)`);
    // e se torna mentre sta rientrando, alla scrivania ci arriva lo stesso
    a1.alert = { kind: 'stuck', id: 'k' }; w.run(2); a1.alert = null; w.run(0.5); a1.alert = { kind: 'stuck', id: 'k2' };
    ok(w.run(90, () => cat.phase === 'keys') && near(cat, w.beside('a1')), 'gatto: un avviso che torna mentre rientra lo fa ripartire, e arriva');
    // l'opzione spenta toglie il gatto, riaccesa lo rimette sul pouf
    w.snap.settings.catEnabled = false; w.run(0.1);
    const gone = !w.cat();
    w.snap.settings.catEnabled = true; a1.alert = null; w.run(0.1);
    ok(gone && w.cat() && w.cat().phase === 'nap', 'gatto: con «Gatto dell\'ufficio» spento non c\'è; riacceso riparte dal pouf');
  }

  // ---- UI-BUG-6a: senza avvisi il gatto non dorme per sempre. Ogni 1–3 minuti va a trovare qualcuno che è seduto
  // (meglio se ha appena finito), ci resta 15–40 secondi e torna al pouf
  if (!probe.idle) { ok(false, 'gatto (UI-BUG-6a): i tempi del giretto (CAT_NAP_MS) non sono in renderer/game.js'); return; }
  {
    const w = world(src);
    w.setRandom(() => 0); // il sonno più corto (60 s), la visita più corta (15 s), il primo della lista
    w.seat('a1'); w.seat('a2', { data: { status: 'done' } });
    w.run(1);
    const cat = w.cat(), pouf = w.pouf();
    let awake = 0;
    w.run(58, () => { if (!w.still() || cat.phase !== 'nap') awake++; return false; });
    ok(awake === 0 && cat.phase === 'nap', 'gatto (UI-BUG-6a): mentre dorme il piano resta fermo (il ciclo non ha motivo di svegliarsi) per tutto il primo minuto');
    w.jump = 0;
    const went = w.run(30, () => cat.phase === 'keys');
    ok(went && cat.target === 'a2' && cat.idle && near(cat, w.beside('a2')) && w.jump < 8, `gatto (UI-BUG-6a): dopo un minuto va, camminando, da chi ha appena finito (${cat.target})`);
    const t0 = w.t;
    w.run(14);
    const stays = cat.phase === 'keys' && w.still();
    w.jump = 0;
    const home = w.run(40, () => cat.phase === 'nap');
    ok(stays && home && near(cat, pouf) && !cat.target && w.jump < 8 && w.t - t0 < 15000 + 25000, `gatto (UI-BUG-6a): resta un po' (${Math.round((w.t - t0) / 1000)} s tra visita e ritorno) e torna al pouf a dormire`);
    ok(w.run(59) && cat.phase === 'nap' && w.still() && w.run(30, () => cat.phase === 'keys'), 'gatto (UI-BUG-6a): dorme un altro minuto (contato da quando è tornato) e riparte');
    // un avviso viene prima: lascia la visita e va da chi è bloccato, e lì resta oltre il tempo di una visita
    const a1 = w.chars.get('a1');
    a1.alert = { kind: 'stuck', id: 's' };
    const moved = w.run(60, () => cat.phase === 'keys' && cat.target === 'a1');
    w.run(60);
    ok(moved && cat.phase === 'keys' && cat.target === 'a1' && !cat.idle && near(cat, w.beside('a1')), 'gatto: un avviso ha la precedenza sulla visita, e sulla tastiera di chi è bloccato resta finché l\'avviso dura');
    a1.alert = null;
    ok(w.run(40, () => cat.phase === 'nap') && near(cat, pouf), 'gatto: finito l\'avviso torna al pouf anche dopo una visita interrotta');
    // dal sonno: l'avviso non aspetta l'ora del giretto
    a1.alert = { kind: 'errors', id: 'e' };
    ok(w.run(30, () => cat.phase === 'keys' && cat.target === 'a1'), 'gatto: mentre dorme, un avviso lo fa partire subito');
    a1.alert = null; w.run(40, () => cat.phase === 'nap');
    // chi andava a trovare si alza mentre il gatto è per strada: torna indietro
    w.run(61, () => cat.phase === 'walk');
    w.run(2);
    const going = cat.phase === 'walk' && cat.idle && cat.target === 'a2';
    w.chars.get('a2').phase = 'walk';
    let reached = false;
    const back = w.run(30, () => { if (cat.phase === 'keys') reached = true; return cat.phase === 'nap'; });
    ok(going && back && !reached && near(cat, pouf), 'gatto (UI-BUG-6a): se chi andava a trovare si alza, torna al pouf senza arrivare alla scrivania');
  }
  {
    // con l'opzione spenta niente gatto; a 15 passi al secondo cammina lo stesso (nessuno seduto: più sotto, UI-BUG-10c)
    const w2 = world(src);
    w2.setRandom(() => 0); w2.snap.settings.catEnabled = false; w2.seat('a1');
    w2.run(200);
    ok(!w2.cat() && w2.npcs().length === 0, 'gatto (UI-BUG-6a): con «Gatto dell\'ufficio» spento nessun giretto');
    const w3 = world(src);
    w3.setRandom(() => 0); w3.setEnergy(true); w3.fps = 15; w3.seat('a1');
    w3.run(60);
    const went = w3.run(30, () => w3.cat().phase === 'keys');
    const d = w3.draw(w3.t).filter(x => x.text === 'Z'), d2 = w3.draw(w3.t + 5000).filter(x => x.text === 'Z');
    ok(went && near(w3.cat(), w3.beside('a1')) && w3.jump < 40 / 15 + 8 && d.length === 1 && d[0].x === d2[0].x,
      'gatto (UI-BUG-6a): con il risparmio energetico (15 passi al secondo) cammina lo stesso; ferma resta solo la Z');
    // i tempi: 1–3 minuti di sonno, 15–40 secondi di visita
    const w4 = world(src);
    w4.setRandom(() => 0.999); w4.seat('a1'); w4.run(1);
    w4.run(178);
    const late = w4.cat().phase === 'nap';
    const goes = w4.run(40, () => w4.cat().phase === 'keys'), t1 = w4.t;
    w4.run(39);
    const still39 = w4.cat().phase === 'keys';
    ok(late && goes && still39 && w4.run(5, () => w4.cat().phase === 'walk') && w4.t - t1 <= 41500, 'gatto (UI-BUG-6a): al più tardi dopo 3 minuti parte, e una visita dura al massimo 40 secondi');
  }
  idleLifeTests(ok, src);
  windowTests(ok, src);
  mailBoardTests(ok, src);
}

// ---- 2.19.3: la bacheca del piano è HTML sopra il disegno, e una busta che le volava dietro spariva. La strada della
// busta (mailRoute, mailAt) si fa girare in una vm: punto per punto, come la disegna drawMail, non entra mai nella bacheca
function mailBoardTests(ok, src) {
  const fn = name => (new RegExp('^function ' + name + '\\([\\s\\S]*?\\n\\}', 'm').exec(src) || [''])[0];
  const code = fn('mailRoute') + '\n' + fn('mailAt');
  let w = null;
  try { w = vm.runInNewContext(code + '\n({ mailRoute, mailAt })', {}, { filename: 'game.js (buste)' }); } catch (e) { ok(false, 'buste: mailRoute e mailAt si estraggono da renderer/game.js (' + e.message + ')'); return; }
  // il disegno di drawMail: la posizione a frazione k più l'arco
  const path = (a, b, lift, box) => { const rt = w.mailRoute(a, b, lift, box), pts = []; for (let i = 0; i <= 200; i++) { const k = i / 200, p = w.mailAt(a, b, rt.via, k); pts.push({ x: p.x, y: p.y - Math.sin(Math.PI * k) * rt.lift }); } return { rt, pts }; };
  const inBox = (p, box) => p.x > box.x0 && p.x < box.x1 && p.y > box.y0 && p.y < box.y1;
  // una bacheca come nel piano vero: a destra dell'ufficio del capo, in alto
  const box = { x0: 214, y0: 50, x1: 466, y1: 190 };
  const boss = { x: 150, y: 120 }, under = { x: 330, y: 260 }, right = { x: 470, y: 240 }, far = { x: 60, y: 300 };
  const cases = [[boss, under], [under, boss], [boss, right], [right, boss], [boss, far], [under, right]];
  const bad = cases.filter(([a, b]) => path(a, b, 40, box).pts.some(p => inBox(p, box)));
  ok(!bad.length, 'buste (2.19.3): nessuna busta passa dietro la bacheca, all\'andata e al ritorno' + (bad.length ? ` (${bad.length} strade la attraversano)` : ''));
  // la strada arriva dove deve e resta continua (nessun salto tra un fotogramma e l'altro)
  const p1 = path(boss, under, 40, box), last = p1.pts[p1.pts.length - 1];
  const jump = Math.max(...p1.pts.slice(1).map((p, i) => Math.hypot(p.x - p1.pts[i].x, p.y - p1.pts[i].y)));
  ok(p1.rt.via && Math.hypot(last.x - under.x, last.y - under.y) < 0.01 && Math.hypot(p1.pts[0].x - boss.x, p1.pts[0].y - boss.y) < 0.01 && jump < 3,
    `buste (2.19.3): il giro sotto la bacheca parte dalla scrivania, arriva alla scrivania e non salta (passo massimo ${jump.toFixed(2)})`);
  // lontano dalla bacheca, o senza bacheca, la busta fa l'arco di sempre
  const plain = w.mailRoute(boss, far, 40, box), none = w.mailRoute(boss, under, 40, null);
  ok(!plain.via && plain.lift === 40 && !none.via && none.lift === 40, 'buste (2.19.3): dove la bacheca non c\'entra l\'arco resta quello di prima');
}

// ---- UI-BUG-10: le tre riserve del verificatore sulla vita del gatto senza avvisi
function idleLifeTests(ok, src) {
  // (a) un viaggio andato a vuoto non costa un altro sonno intero
  {
    const w = world(src);
    w.setRandom(() => 0.999); // sonno di 3 minuti: se ripartisse da capo si vedrebbe
    w.seat('a1'); const a2 = w.seat('a2', { data: { status: 'done' } });
    w.run(1);
    const cat = w.cat(), pouf = w.pouf();
    w.run(185, () => cat.phase === 'walk');
    w.run(2);
    const going = cat.phase === 'walk' && cat.idle && cat.target === 'a2';
    a2.phase = 'walk'; // si alza: viaggio a vuoto
    const t0 = w.t;
    const home = w.run(30, () => cat.phase === 'nap');
    a2.phase = 'seated';
    const again = w.run(40, () => cat.phase === 'walk');
    const waited = (w.t - t0) / 1000;
    ok(going && home && near(cat, pouf) && again && waited >= 19 && waited <= 22,
      `gatto (UI-BUG-10a): dopo un viaggio andato a vuoto ci riprova dopo ${waited.toFixed(0)} s, non dopo un altro sonno intero (3 minuti)`);
    // arrivato davvero, la visita spende il sonno: poi dorme di nuovo per intero
    w.run(60, () => cat.phase === 'keys'); w.run(90, () => cat.phase === 'nap');
    const t1 = w.t;
    w.run(200, () => cat.phase === 'walk');
    ok((w.t - t1) / 1000 > 170, `gatto (UI-BUG-10a): dopo una visita vera il sonno è di nuovo intero (${Math.round((w.t - t1) / 1000)} s)`);
    // un avviso interrompe il sonno a metà: finito l'avviso vale il sonno che restava, non uno nuovo
    const w2 = world(src);
    w2.setRandom(() => 0.999);
    const b1 = w2.seat('a1'); w2.run(1);
    const c2 = w2.cat(), s0 = w2.t;
    w2.run(100);
    b1.alert = { kind: 'stuck', id: 'q' };
    w2.run(60, () => c2.phase === 'keys'); b1.alert = null; w2.run(60, () => c2.phase === 'nap');
    const napping = c2.phase === 'nap' && (w2.t - s0) < 150000;
    w2.run(200, () => c2.phase === 'walk');
    const total = (w2.t - s0) / 1000;
    ok(napping && c2.idle && total > 175 && total < 185, `gatto (UI-BUG-10a): un avviso a metà sonno non lo fa ricominciare (il giretto parte a ${total.toFixed(0)} s dall'inizio, come senza avviso)`);
  }
  // (b) le sale si spostano mentre cammina: rifà la strada da dov'è, senza comparire altrove
  {
    const w = world(src);
    w.setRandom(() => 0);
    w.seat('a1'); const a2 = w.seat('a2', { data: { status: 'done' } });
    w.run(1);
    const cat = w.cat();
    w.run(62, () => cat.phase === 'walk');
    w.run(2);
    const before = { x: cat.x, y: cat.y }, walking = cat.phase === 'walk' && cat.target === 'a2';
    // la scrivania di a2 finisce 150 px più in là e una fila più giù, come quando compare una sala nuova
    Object.assign(w.DESKS.a2, { x: 230, top: 230, seatX: 240, seatY: 250 }); a2.x = 240; a2.y = 250;
    w.relayout();
    const stayed = near(cat, before, 0.01) && cat.alpha === 1 && cat.phase === 'walk' && cat.path.length > 0 && cat.target === 'a2';
    w.jump = 0;
    const arrived = w.run(60, () => cat.phase === 'keys');
    ok(walking && stayed && arrived && near(cat, w.beside('a2')) && w.jump < 8,
      `gatto (UI-BUG-10b): se le sale si spostano mentre cammina resta dov'è e arriva alla scrivania nuova camminando (passo più lungo ${w.jump.toFixed(1)} px; prima saltava di 130–170)`);
    // fermo (sulla tastiera) segue la scrivania che si sposta sotto di lui, come prima
    Object.assign(w.DESKS.a2, { x: 300, seatX: 310 });
    w.relayout();
    ok(cat.phase === 'keys' && near(cat, w.beside('a2')), 'gatto (UI-BUG-10b): da fermo segue la scrivania che si è spostata');
    // per strada verso qualcuno che dopo lo spostamento non ha più la scrivania: torna al pouf, camminando
    w.run(60, () => cat.phase === 'nap'); w.run(62, () => cat.phase === 'walk'); w.run(2);
    const tgt = w.chars.get(cat.target), onWay = cat.phase === 'walk' && !!tgt;
    if (tgt) tgt.noDesk = true;
    w.relayout();
    w.jump = 0;
    const home = w.run(60, () => cat.phase === 'nap');
    ok(onWay && home && near(cat, w.pouf()) && !cat.target && w.jump < 8, 'gatto (UI-BUG-10b): se dopo lo spostamento non c\'è più la scrivania torna al pouf, sempre camminando');
  }
  // (c) nessuno seduto: due passi fino a una lavagna (o a una scrivania vuota) e ritorno
  {
    const w = world(src);
    w.setRandom(() => 0); // sonno 60 s, la prima meta: la lavagna A
    w.run(1);
    const cat = w.cat(), pouf = w.pouf(), board = w.board();
    let awake = 0;
    w.run(58, () => { if (!w.still()) awake++; return false; });
    const left = w.run(5, () => cat.phase === 'walk');
    w.jump = 0;
    const there = w.run(20, () => cat.phase === 'nap' && !cat.path.length);
    const at = { x: cat.x, y: cat.y }, t0 = w.t;
    w.run(7);
    const stays = near(cat, at, 0.01) && w.still();
    const back = w.run(30, () => near(cat, pouf) && cat.phase === 'nap' && !cat.path.length);
    ok(awake === 0 && left && there && near(at, board) && !near(at, pouf, 30) && stays && back && w.jump < 8 && !cat.stroll && !cat.target,
      `gatto (UI-BUG-10c): con nessuno seduto dopo il sonno fa due passi fino alla lavagna (${Math.round(at.x)},${Math.round(at.y)}) e dopo ${Math.round((w.t - t0) / 1000)} s è di nuovo sul pouf; da fermo il piano è fermo`);
    ok(w.run(55) && cat.phase === 'nap' && near(cat, pouf), 'gatto (UI-BUG-10c): tornato dal giretto dorme di nuovo, non riparte subito');
    // la meta può essere una scrivania vuota (chi ci lavora è in pausa)
    w.seat('a1', { phase: 'break' });
    w.setRandom(() => 0.5); // tra lavagna, a1 e a2: quella di mezzo
    const toDesk = w.run(200, () => cat.phase === 'nap' && !cat.path.length && near(cat, w.beside('a1')));
    ok(toDesk && cat.stroll && !cat.target, 'gatto (UI-BUG-10c): la meta può essere una scrivania dove adesso non siede nessuno');
    // l'avviso viene prima anche durante i due passi
    const a2 = w.seat('a2'); a2.alert = { kind: 'stuck', id: 'p' };
    ok(w.run(30, () => cat.phase === 'keys' && cat.target === 'a2') && !cat.stroll, 'gatto (UI-BUG-10c): un avviso lo fa andare da chi è bloccato anche durante i due passi');
    a2.alert = null;
    ok(w.run(40, () => cat.phase === 'nap' && near(cat, pouf)), 'gatto (UI-BUG-10c): e poi torna al pouf');
  }
}

// ---- UI-BUG-6c (scelta di Max, 2.17): il meteo alle finestre resta anche con il risparmio energetico (pioggia, neve,
// sole e nuvole che si muovono), a scatti più radi: 5 al secondo invece di 10 per quello che cade
function windowTests(ok, src) {
  const fn = name => (new RegExp('^function ' + name + '\\([\\s\\S]*?\\n\\}', 'm').exec(src) || [''])[0];
  const code = fn('drawDayWindow') + '\n' + fn('drawPrecip');
  const prelude = `
    const any = () => new Proxy({}, { get: (_, k) => String(k) });
    const C = any(), PAL = new Proxy({}, { get: () => any() });
    const dress = { wx: 'clear' }, ctx = { fillStyle: '', fillRect(x, y, w, h) { drawn.push({ x, y, w, h, c: 'fill' }); } };
    let energy = false, drawn = [], steps = [];
    function R(x, y, w, h, c) { drawn.push({ x, y, w, h, c }); }
    function hash(s) { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; }
    function tk(t, n) { steps.push(n); return t / n; }
    function deco(t, n) { return energy ? 0 : tk(t, n); }
  `;
  const api = `({ shot: (wx, en, t) => { dress.wx = wx; energy = en; drawn = []; steps = []; drawDayWindow(10, 10, t, 1); return { drawn, steps }; } })`;
  let w = null;
  try { w = vm.runInNewContext(prelude + code + api, {}, { filename: 'game.js (finestre)' }); } catch (e) { ok(false, 'finestre: drawDayWindow e drawPrecip si estraggono da renderer/game.js (' + e.message + ')'); return; }
  const drops = s => s.drawn.filter(d => d.w === 1 && d.h === 4).map(d => d.x + ',' + d.y).join(' ');
  const flakes = s => s.drawn.filter(d => d.w === 1 && d.h === 1 && d.c === 'white').map(d => d.x + ',' + d.y).join(' ');
  const cloud = s => { const c = s.drawn.find(d => d.w === 10 && d.h === 3); return c ? c.x : null; };
  const rainOn = w.shot('rain', true, 10000), rainOn2 = w.shot('rain', true, 10900), rainOff = w.shot('rain', false, 10000);
  ok(drops(rainOn).split(' ').length === 16 && drops(rainOn) !== drops(rainOn2), 'finestre (UI-BUG-6c): con il risparmio energetico la pioggia c\'è e scende');
  ok(Math.min(...rainOn.steps) === 200 && Math.min(...rainOff.steps) === 100, `finestre (UI-BUG-6c): la pioggia chiede un ridisegno ogni 200 ms con il risparmio energetico (5 al secondo), ogni 100 senza (scatti: ${Math.min(...rainOn.steps)} e ${Math.min(...rainOff.steps)} ms)`);
  // stessa velocità: dopo 1,8 s le gocce sono scese uguale, con o senza risparmio
  ok(drops(w.shot('rain', true, 11800)) === drops(w.shot('rain', false, 11800)), 'finestre (UI-BUG-6c): la pioggia scende alla stessa velocità, solo a scatti più radi');
  const snowOn = w.shot('snow', true, 10000), snowOn2 = w.shot('snow', true, 16000);
  ok(flakes(snowOn).length > 0 && flakes(snowOn) !== flakes(snowOn2), 'finestre (UI-BUG-6c): con il risparmio energetico la neve c\'è e scende');
  const sunOn = w.shot('clear', true, 10000), sunOn2 = w.shot('clear', true, 14000);
  ok(cloud(sunOn) != null && cloud(sunOn) !== cloud(sunOn2) && Math.min(...sunOn.steps) === 400 && !drops(sunOn),
    'finestre (UI-BUG-6c): con il sereno le nuvole si muovono anche con il risparmio energetico (uno scatto ogni 400 ms), e non piove');
  const fogOn = w.shot('fog', true, 10000);
  ok(fogOn.drawn.some(d => d.c === 'fill' && d.w === 44) && !/if \(energy\) return;[^\n]*meteo/.test(src) && !/energy \? 'clear' : dress\.wx/.test(src),
    'finestre (UI-BUG-6c): anche la nebbia resta; il meteo non è più tra le cose che il risparmio energetico spegne');
}

module.exports = { run, world, near };

if (require.main === module) {
  let failed = 0;
  run((cond, name) => { if (!cond) failed++; console.log((cond ? '  ok  ' : '  NO  ') + name); });
  process.exit(failed ? 1 : 0);
}
