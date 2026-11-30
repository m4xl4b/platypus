'use strict';
// Modalità mini (widget) della finestra Electron: una striscia piccola, sempre in primo piano, nell'angolo in basso
// a destra. Uscendo la finestra torna com'era prima di diventare mini: stesso posto, stesse dimensioni, ingrandita
// (o a schermo intero) se lo era, e sotto l'ingrandimento le dimensioni normali di prima.
// Sta qui, senza require di Electron, perché le prove la usano con una finestra finta (scripts/unit-mini.js).
// Lo stesso comportamento, per Tauri, è in shells/tauri/src-tauri/src/office.rs (widget).

const STRIP_W = 380, STRIP_H = 150, MARGIN = 12;
const same = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

// o.win(): la BrowserWindow di adesso (o null) · o.workArea(bounds): area utile dello schermo dove cade bounds
// o.wayland: niente posizione né primo piano · o.pin(): il "sempre in primo piano" scelto dall'utente
function createMini(o) {
  let on = false;
  let saved = null; // { bounds, maximized, fullscreen }: com'era la finestra entrando nella mini
  // L'ultimo ritorno dalla mini: i limiti chiesti e quelli che la finestra ha poi detto di avere. Con lo schermo al
  // 125% setBounds(getBounds()) non è neutro: la finestra viene 2 px più larga di quanto chiesto, e a ogni giro
  // cresceva (R3-1). place() toglie la differenza; se non ci riesce, finché la finestra dice ancora "got" i suoi
  // limiti veri restano "asked".
  let last = null;

  // i limiti esatti: quelli misurati, a meno che siano ancora quelli lasciati dall'ultimo ritorno dalla mini
  function exact(b) { return last && same(b, last.got) ? { ...last.asked } : b; }

  // Mette la finestra in want e dice dove risulta poi. Se la finestra dice di essere un po' diversa (al 125% viene
  // 2 px più larga e 1 più alta di quanto chiesto) si riprova togliendo la differenza; se nemmeno così torna, resta
  // com'è venuta la prima volta: ci pensa "last" a non farla crescere al giro dopo.
  function place(win, want) {
    win.setBounds(want);
    const got = win.getBounds();
    if (same(got, want)) return got;
    const fix = {};
    for (const k of ['x', 'y', 'width', 'height']) fix[k] = 2 * want[k] - got[k];
    win.setBounds(fix);
    const again = win.getBounds();
    if (same(again, want)) return again;
    win.setBounds(want);
    return win.getBounds();
  }

  function enter(win) {
    on = true; // prima di toccare la finestra: chi ascolta moved/resized non deve salvare la striscia
    const maximized = win.isMaximized(), fullscreen = win.isFullScreen();
    const here = win.getBounds(); // per scegliere lo schermo: quello dove la finestra si vede adesso
    // ingrandita o a schermo intero: le dimensioni "normali" sono quelle che riavrebbe tornando indietro
    const bounds = maximized || fullscreen ? win.getNormalBounds() : exact(here);
    saved = { bounds, maximized, fullscreen };
    // una finestra ingrandita ignora setBounds e resterebbe a tutto schermo con il disegno della striscia (R3-2)
    if (fullscreen) win.setFullScreen(false);
    if (maximized) win.unmaximize();
    win.setMinimumSize(300, 120);
    // su Wayland niente angolo né primo piano: la striscia resta dove la mette il compositor
    if (o.wayland) win.setSize(STRIP_W, STRIP_H);
    else {
      const wa = o.workArea(here);
      place(win, { x: wa.x + wa.width - STRIP_W - MARGIN, y: wa.y + wa.height - STRIP_H - MARGIN, width: STRIP_W, height: STRIP_H });
    }
    win.setAlwaysOnTop(true, 'floating');
  }

  // plain: torna solo alle dimensioni normali, senza ringrandire (lo fa chi chiama: il pulsante "ingrandisci")
  function leave(win, plain) {
    on = false;
    const s = saved; saved = null;
    win.setMinimumSize(380, 260);
    if (s) {
      if (o.wayland) win.setSize(s.bounds.width, s.bounds.height);
      else last = { asked: { ...s.bounds }, got: place(win, s.bounds) };
      if (!plain && s.maximized) win.maximize();
      if (!plain && s.fullscreen) win.setFullScreen(true);
    }
    win.setAlwaysOnTop(!!o.pin(), 'floating');
  }

  function set(want, plain) {
    const win = o.win();
    want = !!want;
    if (!win || want === on) return;
    if (want) enter(win); else leave(win, !!plain);
  }

  return { set, exact, isOn: () => on };
}

module.exports = { createMini, STRIP_W, STRIP_H };
