#!/usr/bin/env node
'use strict';
// Prove della modalità mini di Electron (src/mini.js) con una finestra finta: R3-1 (la finestra non cresce a ogni
// giro, nemmeno se lo schermo arrotonda i pixel) e R3-2 (da ingrandita la striscia è davvero una striscia, e uscendo
// la finestra torna com'era, ingrandita compresa) e UI-BUG-8 (spostarla non la fa crescere). La stessa cosa per Tauri è nelle prove Rust di office.rs (mod mini).
// Si può lanciare anche da sola: node scripts/unit-mini.js

const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const { createMini, STRIP_W, STRIP_H } = require(path.join(ROOT, 'src', 'mini.js'));

const WORK = { x: 0, y: 0, width: 2048, height: 1232 }; // 2560x1600 al 125%, barra in basso
const MAXED = { x: -6, y: -6, width: 2060, height: 1244 };

// Una finestra come quella vera al 125%: dopo setBounds dice di essere `grow` px più larga di quanto chiesto, e chi le
// ridà i limiti misurati la fa crescere ancora. Tiene da parte i limiti normali mentre è ingrandita, come il sistema.
// round: una finestra che arrotonda la larghezza al multiplo di 4 sopra (qui togliere la differenza non basta).
function fakeWindow(start, grow = 2, round = false) {
  const w = {
    b: { ...start }, normal: { ...start }, max: false, full: false, top: null, min: null, calls: [],
    getBounds() { return { ...w.b }; },
    getNormalBounds() { return w.max || w.full ? { ...w.normal } : { ...w.b }; },
    setBounds(nb) { w.calls.push('setBounds'); if (w.max || w.full) return; w.b = { ...nb, width: round ? Math.ceil(nb.width / 4) * 4 : nb.width + grow }; }, // ingrandita: setBounds non fa niente (R3-2)
    setSize(width, height) { w.calls.push('setSize'); w.b = { ...w.b, width, height }; },
    isMaximized: () => w.max, isFullScreen: () => w.full,
    maximize() { if (!w.max) w.normal = { ...w.b }; w.max = true; w.b = { ...MAXED }; },
    unmaximize() { if (w.max) { w.max = false; w.b = { ...w.normal }; } },
    setFullScreen(on) { if (on && !w.full) w.normal = { ...w.b }; if (on) w.b = { x: 0, y: 0, width: 2048, height: 1280 }; else if (w.full) w.b = { ...w.normal }; w.full = !!on; },
    setMinimumSize(a, b) { w.min = [a, b]; },
    setAlwaysOnTop(on) { w.top = on; },
  };
  return w;
}

function run(ok) {
  console.log('modalità mini (Electron, finestra finta)');
  const START = { x: 100, y: 80, width: 1284, height: 800 };
  const strip = { x: WORK.width - STRIP_W - 12, y: WORK.height - STRIP_H - 12, width: STRIP_W, height: STRIP_H };
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const make = (w, extra = {}) => createMini({ win: () => w, workArea: () => WORK, wayland: false, pin: () => false, ...extra });

  // ---- R3-1: 25 giri, la finestra non cresce
  {
    const w = fakeWindow(START), mini = make(w);
    const widths = [], saved = [];
    let stripOk = true;
    for (let i = 0; i < 25; i++) {
      mini.set(true);
      stripOk = stripOk && eq(w.getBounds(), strip) && w.top === true && eq(w.min, [300, 120]);
      mini.set(false);
      widths.push(w.getBounds().width);
      saved.push(mini.exact(w.getBounds())); // quello che main.js scrive in config.json
    }
    ok(stripOk, 'mini: la striscia è 380×150 nell\'angolo in basso a destra, in primo piano');
    ok(widths.every(x => x === START.width) && eq(w.getBounds(), START),
      `mini (R3-1): dopo 25 giri la finestra è esattamente dov'era (${widths[24]} px di larghezza, partiva da ${START.width}; prima cresceva di 2 px a giro)`);
    ok(saved.every(b => eq(b, START)), 'mini (R3-1): i limiti da salvare restano quelli di prima della mini, non quelli arrotondati');
    ok(w.top === false && eq(w.min, [380, 260]) && !mini.isOn(), 'mini: uscendo tornano il minimo normale e il primo piano scelto dall\'utente');
    // senza la correzione questa finestra finta cresce davvero: la prova non è vuota
    const w0 = fakeWindow(START);
    for (let i = 0; i < 25; i++) { const b = w0.getBounds(); w0.setBounds(strip); w0.setBounds(b); }
    ok(w0.getBounds().width === START.width + 50, 'mini (R3-1): la finestra finta, usata come prima (setBounds(getBounds())), cresce di 50 px in 25 giri');
    // l'utente ridimensiona tra un giro e l'altro: valgono le misure nuove
    w.b = { x: 300, y: 200, width: 1100, height: 700 };
    ok(eq(mini.exact(w.getBounds()), w.b), 'mini: dopo un ridimensionamento a mano valgono i limiti misurati');
    mini.set(true); mini.set(false);
    ok(eq(w.getBounds(), { x: 300, y: 200, width: 1100, height: 700 }), 'mini: e il giro successivo torna a quelli');
    // una finestra che arrotonda a modo suo: non si riesce a rimetterla esatta, ma non cresce e si salva il posto di prima
    const R = { x: 100, y: 80, width: 1286, height: 800 };
    const wr = fakeWindow(R, 0, true), mr = make(wr), seen = [];
    for (let i = 0; i < 25; i++) { mr.set(true); mr.set(false); seen.push(wr.getBounds().width); }
    ok(seen.every(x => x === 1288) && eq(mr.exact(wr.getBounds()), R), 'mini (R3-1): con un arrotondamento che non si può togliere la finestra resta ferma dopo il primo giro (1288 px) e si salva 1286');
  }

  // ---- R3-2: da ingrandita
  {
    const w = fakeWindow(START, 0), mini = make(w);
    w.maximize();
    mini.set(true);
    ok(!w.isMaximized() && eq(w.getBounds(), strip), 'mini (R3-2): da ingrandita la finestra esce dall\'ingrandimento e diventa la striscia');
    mini.set(false);
    ok(w.isMaximized() && eq(w.getBounds(), MAXED), 'mini (R3-2): uscendo torna ingrandita, com\'era prima');
    ok(eq(w.getNormalBounds(), START), 'mini (R3-2): sotto l\'ingrandimento restano posto e dimensioni normali di prima');
    w.unmaximize();
    ok(eq(w.getBounds(), START), 'mini (R3-2): togliendo poi l\'ingrandimento si torna alle dimensioni di prima');
    mini.set(true); mini.set(false);
    ok(!w.isMaximized() && eq(w.getBounds(), START), 'mini (R3-2): un giro da finestra normale non la ingrandisce');
    // il pulsante "ingrandisci" premuto nella mini: main.js esce senza ringrandire e poi fa il suo cambio
    w.maximize(); mini.set(true); mini.set(false, true);
    ok(!w.isMaximized() && !mini.isOn() && eq(w.getBounds(), START), 'mini: l\'uscita semplice (pulsante ingrandisci) torna alle dimensioni normali senza ringrandire');
    mini.set(true); mini.set(false);
    ok(!w.isMaximized(), 'mini: e l\'ingrandimento di prima non resta in memoria per il giro dopo');
  }
  // ---- schermo intero, Wayland, chiamate doppie
  {
    const w = fakeWindow(START, 0), mini = make(w);
    w.setFullScreen(true);
    mini.set(true);
    ok(!w.isFullScreen() && eq(w.getBounds(), strip), 'mini: dallo schermo intero la finestra diventa la striscia');
    mini.set(false);
    ok(w.isFullScreen() && eq(w.getNormalBounds(), START), 'mini: e uscendo torna a schermo intero, con le dimensioni normali sotto');
    const w2 = fakeWindow(START, 0), m2 = make(w2);
    m2.set(false);
    ok(!w2.calls.length, 'mini: uscire senza esserci non tocca la finestra');
    m2.set(true); const n = w2.calls.length; m2.set(true);
    ok(w2.calls.length === n, 'mini: entrare due volte non salva la striscia come posto a cui tornare');
    m2.set(false);
    ok(eq(w2.getBounds(), START), 'mini: dopo la doppia entrata si torna comunque al posto di prima');
    const w3 = fakeWindow(START, 0), m3 = make(w3, { wayland: true });
    m3.set(true);
    const inStrip = w3.getBounds().width === STRIP_W && w3.getBounds().x === START.x;
    m3.set(false);
    ok(inStrip && eq(w3.getBounds(), START) && !w3.calls.includes('setBounds'), 'mini: su Wayland cambia solo la dimensione (la posizione è del compositor)');
    ok(make(null) && (() => { try { createMini({ win: () => null }).set(true); return true; } catch { return false; } })(), 'mini: senza finestra non succede niente');
  }
  // ---- main.js la usa davvero, e non salva la striscia né la finestra ingrandita
  const main = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  ok(/const mini = createMini\(/.test(main) && !/normalBounds|widgetMode/.test(main), 'mini: main.js usa src/mini.js (niente più setBounds(getBounds()) in proprio)');
  ok(/if \(mini\.isOn\(\) \|\| win\.isMinimized\(\) \|\| win\.isMaximized\(\) \|\| win\.isFullScreen\(\)\) return;\s*const nb = toSave\(mini\.exact\(win\.getBounds\(\)\)\)/.test(main),
    'mini: in config.json non finiscono la striscia né la finestra ingrandita (chiudendo dalla mini resta il posto normale)');

  // ---- UI-BUG-8: al 125% la finestra nasce più grande di quanto chiesto; spostandola a ogni avvio non deve crescere
  {
    const { keepAsked } = require(path.join(ROOT, 'src', 'bounds.js'));
    // la finestra vera: creata con le dimensioni chieste, risulta più grande di un arrotondamento che cambia un po'
    const born = (asked, i) => ({ x: 100, y: 80, width: asked.width + [6, 4, 6][i % 3], height: asked.height + [4, 5, 3][i % 3] });
    let cfg = { x: 100, y: 80, width: 1284, height: 800 }, old = { ...cfg };
    const seen = [];
    for (let i = 0; i < 20; i++) { // 20 avvii, ognuno con uno spostamento e un giro in mini
      const asked = { width: cfg.width, height: cfg.height };
      const w = fakeWindow(born(asked, i), 0), mini = make(w);
      const toSave = keepAsked(asked, w.getBounds());
      w.b = { ...w.b, x: 100 + i, y: 80 + i }; // spostata
      cfg = toSave(mini.exact(w.getBounds()));
      mini.set(true); mini.set(false);
      cfg = toSave(mini.exact(w.getBounds()));
      seen.push(cfg.width + 'x' + cfg.height);
      const m = born(old, i); old = { x: 0, y: 0, width: m.width, height: m.height }; // com'era prima: si salvava il misurato
    }
    ok(seen.every(s => s === '1284x800') && cfg.x === 119 && cfg.y === 99,
      `finestra (UI-BUG-8): dopo 20 avvii con spostamento si salvano ancora 1284×800 e la posizione nuova (salvando il misurato: ${old.width}×${old.height})`);
    ok(old.width > 1284 + 80, 'finestra (UI-BUG-8): la prova non è vuota, senza la correzione la finestra finta cresce');
    const keep = keepAsked({ width: 1284, height: 800 }, { x: 0, y: 0, width: 1290, height: 804 });
    ok(eq(keep({ x: 5, y: 6, width: 1100, height: 700 }), { x: 5, y: 6, width: 1094, height: 696 }),
      'finestra (UI-BUG-8): dopo un ridimensionamento a mano si salva la misura che fa rinascere la finestra uguale');
    const same = keepAsked({ width: 980, height: 620 }, { x: 0, y: 0, width: 980, height: 620 });
    const far = keepAsked({ width: 3000, height: 620 }, { x: 0, y: 0, width: 2048, height: 620 });
    ok(eq(same({ x: 1, y: 2, width: 900, height: 600 }), { x: 1, y: 2, width: 900, height: 600 }) && far({ width: 2048, height: 620 }).width === 2048 && keepAsked(null, null)({ width: 7, height: 8 }).width === 7,
      'finestra (UI-BUG-8): senza differenza (100%) o con una differenza che non è un arrotondamento si salva il misurato');
    ok(/const toSave = keepAsked\(asked, win\.getBounds\(\)\)/.test(main) && /width: asked\.width,\s*height: asked\.height/.test(main), 'finestra (UI-BUG-8): main.js misura la differenza alla creazione');
  }
}

module.exports = { run };

if (require.main === module) {
  let failed = 0;
  run((cond, name) => { if (!cond) failed++; console.log((cond ? '  ok  ' : '  NO  ') + name); });
  process.exit(failed ? 1 : 0);
}
