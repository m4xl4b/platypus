'use strict';
// Posizione della finestra salvata in config.json, controllata contro gli schermi di adesso:
// se stava su un monitor che non c'è più (portatile tolto dalla docking) si riapre al centro,
// invece di aprirsi fuori dallo schermo. Funzione pura: le aree di lavoro le passa main.js.

const MIN_VISIBLE_W = 120, MIN_VISIBLE_H = 40; // basta vedere un pezzo della barra in alto per prenderla

// bounds: {x, y, width, height} (x/y possono mancare) · areas: [{x, y, width, height}] (workArea degli schermi)
// → {x, y, width, height} con x/y tolti se la finestra non si vedrebbe, e dimensioni che stanno nello schermo
function fitBounds(bounds, areas) {
  // config.json si può scrivere a mano: si tengono solo numeri finiti, e misure positive (SEC-SHELL-5). Un valore
  // strano non arriva a new BrowserWindow: si torna alla misura o alla posizione di base
  const src = bounds && typeof bounds === 'object' && !Array.isArray(bounds) ? bounds : {};
  const b = {};
  for (const k of ['x', 'y']) if (Number.isFinite(src[k])) b[k] = Math.round(src[k]);
  for (const k of ['width', 'height']) if (Number.isFinite(src[k]) && src[k] > 0) b[k] = Math.round(src[k]);
  if (!Array.isArray(areas) || !areas.length) return b;
  const main = areas[0];
  if (b.width > main.width) b.width = main.width;
  if (b.height > main.height) b.height = main.height;
  if (typeof b.x !== 'number' || typeof b.y !== 'number') { delete b.x; delete b.y; return b; }
  const w = b.width || 980;
  // la parte alta della finestra (dove si trascina) deve cadere almeno un po' dentro uno schermo
  const visible = areas.some(a => {
    const ix = Math.min(b.x + w, a.x + a.width) - Math.max(b.x, a.x);
    const iy = Math.min(b.y + MIN_VISIBLE_H, a.y + a.height) - Math.max(b.y, a.y);
    return ix >= MIN_VISIBLE_W && iy >= MIN_VISIBLE_H;
  });
  if (!visible) { delete b.x; delete b.y; }
  return b;
}

// Con lo schermo al 125% una finestra senza cornice nasce un po' più grande di quanto chiesto (1284×800 chiesti →
// 1290×804 veri). Salvando i limiti misurati, a ogni avvio seguito da uno spostamento la finestra cresceva di qualche
// pixel (UI-BUG-8). Qui si misura la differenza alla creazione e la si toglie da quello che si salva: una finestra
// solo spostata salva di nuovo le dimensioni chieste, e al prossimo avvio rinasce uguale.
// asked: {width, height} chiesti alla creazione · got: i limiti misurati subito dopo
// → funzione che dai limiti misurati dà quelli da salvare (la posizione non si tocca)
const MAX_DRIFT = 16; // oltre non è un arrotondamento: il sistema ha stretto o allargato la finestra per conto suo
function keepAsked(asked, got) {
  const d = k => {
    const v = asked && got && Number.isFinite(asked[k]) && Number.isFinite(got[k]) ? got[k] - asked[k] : 0;
    return Math.abs(v) <= MAX_DRIFT ? v : 0;
  };
  const dw = d('width'), dh = d('height');
  return nb => ({ ...nb, width: nb.width - dw, height: nb.height - dh });
}

module.exports = { fitBounds, keepAsked };
