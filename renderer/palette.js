'use strict';
/* Platypus — la tavolozza del canvas, in un posto solo (2.17, V3).
   C è la tavolozza di base in stile PICO-8; PAL raccoglie, per disegno, tutti gli altri colori dei canvas.
   I pannelli HTML prendono i colori da tokens.css: i sedici colori di base hanno lo stesso valore qui e là
   (lo controlla scripts/unit-tokens.js, che vieta anche i colori scritti a mano fuori da questi due file).
   Script classico, caricato prima di game.js: C, PAL e applyDyn sono globali. */

const C = {
  black: '#000000', navy: '#1D2B53', plum: '#7E2553', dgreen: '#008751', brown: '#AB5236',
  dgrey: '#5F574F', lgrey: '#C2C3C7', white: '#FFF1E8', red: '#FF004D', orange: '#FFA300',
  yellow: '#FFEC27', green: '#00E436', blue: '#29ADFF', lav: '#83769C', pink: '#FF77A8', peach: '#FFCCAA',
};

// 2.17 (V4, direzione A): oltre ai sedici colori il canvas usa solo tre tinte scure, le tinte di pelle e capelli
// (esentate dalla regola) e pochi veli trasparenti fatti con i colori di base. Niente altre tinte: un colore nuovo
// si aggiunge qui con un nome che dice a che cosa serve.
const PAL = {
  tint: { bg: '#0B0A12', panel: '#1A1629', raised: '#2E2848' }, // le tre tinte scure, come --bg, --bg1 e --bg2 in tokens.css
  people: { // pelle e capelli (con C.peach, C.brown, C.yellow, C.lgrey, C.plum)
    skinTan: '#E8B48A', skinBrown: '#C68A5E', skinDark: '#8D5A3B', hairBlack: '#1a1a1a', hairBrown: '#5F3A1E', hairBlue: '#2b2b3a',
  },
  // Colori di sprite tenuti fuori dai sedici perché la tavolozza non ha un marrone scuro e ha un solo azzurro: senza di loro
  // il parquet del capo e il cielo alle finestre diventano una tinta piatta. Solo per questi disegni.
  floor: { wood: '#7a4a2a', woodDark: '#6a3f24', woodSeam: '#4f2d18', weave: '#352d48' }, // parquet; la seconda tinta della trama di moquette e piastrelle
  sky: { day: '#8fd8ff', dayHigh: '#b8e8ff' }, // il cielo di giorno, in due fasce
  shade: { soft: 'rgba(0,0,0,0.2)', mid: 'rgba(0,0,0,0.35)', hard: 'rgba(0,0,0,0.67)' }, // ombre: nero trasparente
  light: { faint: 'rgba(255,241,232,0.13)', soft: 'rgba(255,241,232,0.35)', mid: 'rgba(255,241,232,0.5)', strong: 'rgba(255,241,232,0.7)' }, // riflessi: C.white trasparente
  wash: { green: 'rgba(0,228,54,0.15)', greenStrong: 'rgba(0,228,54,0.35)', lav: 'rgba(131,118,156,0.35)', plum: 'rgba(126,37,83,0.75)' }, // veli di colore
  night: { dim: 'rgba(11,10,18,0.45)' }, // la notte: il buio sul piano
  // La luce delle scrivanie (2.17): C.peach trasparente per la pozza della lampada, a tre gradini che si sommano; il colore
  // dello stato trasparente per l'alone del monitor, a due gradini. Di giorno accennata, di notte tiene la scena.
  lamp: { day: 'rgba(255,204,170,0.05)', night: 'rgba(255,204,170,0.1)' },
  glow: { working: 'rgba(0,228,54,0.07)', writing: 'rgba(0,228,54,0.07)', thinking: 'rgba(255,163,0,0.07)', supervising: 'rgba(41,173,255,0.07)', waiting: 'rgba(255,0,77,0.1)', done: 'rgba(0,228,54,0.07)' },
  glowNight: { working: 'rgba(0,228,54,0.14)', writing: 'rgba(0,228,54,0.14)', thinking: 'rgba(255,163,0,0.14)', supervising: 'rgba(41,173,255,0.14)', waiting: 'rgba(255,0,77,0.2)', done: 'rgba(0,228,54,0.14)' },
};

// Il colore del testo su un fondo colorato scelto dai dati (la targhetta di una sala): nero, oppure chiaro sui fondi scuri
// (prugna, marrone, blu notte), dove il nero scendeva sotto 4,5:1.
function inkOn(hex) {
  const v = [1, 3, 5].map(i => parseInt(String(hex).slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] < 0.17 ? C.white : C.black;
}

// Colori e larghezze che cambiano con i dati non si scrivono nell'HTML come attributo style (la CSP li vieterà: SEC-XSS-3):
// l'HTML porta data-bg, data-fg e data-w, e questa funzione li applica subito dopo ogni innerHTML.
function applyDyn(root) {
  for (const el of root.querySelectorAll('[data-bg],[data-fg],[data-w]')) {
    const d = el.dataset;
    if (d.bg) el.style.backgroundColor = d.bg; // solo il colore: mai la forma breve, che accetterebbe anche url()
    if (d.fg) el.style.color = d.fg;
    if (d.w) el.style.width = d.w;
  }
}
