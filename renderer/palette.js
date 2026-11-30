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

// i nomi dicono la tinta e il tono (Deep, Dark, Light, Pale; A38 = opacità 38%); _2, _3 distinguono tinte vicine nello stesso disegno
const PAL = {
  shared: { // colori usati da più disegni
    orangeLight: '#E8B48A', orangeLight_2: '#C68A5E', brownDark: '#5F3A1E', blueDark: '#2b2b3a', purple: '#4a4266', grey: '#6d6878',
    brown: '#7a6a20', orange: '#c27c4e', brown_2: '#8a4a2a', greyLight: '#a3a2b0', purpleDeep: '#120c22', magentaDark: '#5a2a44',
    orangeLight_3: '#e0a070', brown_3: '#a35a32', purpleDeep_2: '#1a1426', orange_2: '#c46a40', greyDeep: '#111', brownDark_2: '#5a3a10',
    orangePale: '#e8e0d0', pureWhiteA53: '#ffffff88', yellow: '#c9b800', purpleDeep_3: '#1a1626', greyPale: '#F2F2F2',
    greenA18: 'rgba(0, 228, 54, 0.18)', pureWhiteA33: '#ffffff55', bluePale: '#8fd8ff', blackA20: '#00000033', brown_4: '#c76e00',
    red: '#b13e53',
  },
  people: { // pelle e capelli
    brown: '#8D5A3B', greyDeep: '#1a1a1a',
  },
  themes: { // i due reparti: Claude Code e Cowork
    codeStripe: '#22325f', codeTrim: '#3a4a7a', codeCarpetA: '#2f2840', codeCarpetB: '#352d48', codeCorridor: '#3b3350',
    coworkWall: '#3b1f4a', coworkStripe: '#47275a', coworkTrim: '#6a3d80', coworkCarpetA: '#1f2f36', coworkCarpetB: '#25373f',
    coworkCorridor: '#2c4049',
  },
  chart: { // grafico dell'ultima ora
    purple: '#5f5a78',
  },
  basement: {
    greyDark: '#3a3a44', greyDark_2: '#34343e', greyDark_3: '#2a2a33', greyDark_4: '#24242c', orangeLight: '#d9a066',
  },
  lobby: {
    purple: '#4a4560', purple_2: '#544e6c', purple_3: '#5e587a', magenta: '#9a3366',
  },
  portrait: {
    orange: '#c8a040', brown: '#8a6a20', brownDeep: '#3a2a10',
  },
  plant: {
    blueDeep: '#0b1430',
  },
  door: {
    orangeLight: '#ffd27a', brownDark: '#5a3a2a',
  },
  cabinet: {
    brownDark: '#7a4a00',
  },
  kitchen: {
    orangeLight: '#c2a36b', orangeLight_2: '#d9b87a', tealLight: '#9fd3c7', greyPale: '#d9d9d9', brownDark: '#6a3a20',
    greenDark: '#1a3a1a', brownDark_2: '#6b3a1a', greyDeep: '#222',
  },
  table: {
    orangePale: '#e0d6c4', orangeLight: '#a89a80',
  },
  relax: {
    teal: '#3e5a5e', teal_2: '#47676b', brown: '#7a3b2e', brownDark: '#6c3328',
  },
  uniform: { // divise
    teal: '#00B5A5', purpleLight: '#B13EDB', green: '#6ABE30', blueLight: '#4DD2FF', brownDark: '#3a2a1a',
  },
  creative: {
    magentaPale: '#ff9fc4', magenta: '#c4527e',
  },
  whiteboard: { // lavagne
    orangePale: '#e8e2d6', greyLight: '#b8b2a6', orangePale_2: '#fbf8f0', greyLight_2: '#8b8a9a',
  },
  npc: {
    brown: '#d4a017', orangePale: '#F2C6A0', brownDeep: '#2B1B17', brown_2: '#8B5A2B', green: '#2c6e49', greenDark: '#1f3d2b',
  },
  cat: {
    brown: '#c97a00',
  },
  night: { // la notte
    purpleDeepA38: 'rgba(6, 4, 28, 0.38)', orangeLightA13: 'rgba(255, 220, 120, 0.13)',
  },
  elevator: {
    purpleDark: '#2a2238', purpleDark_2: '#3a3350',
  },
  office: {
    brown: '#7a4a2a', brownDark: '#6a3f24', brownDark_2: '#4f2d18',
  },
  glass: {
    bluePale: '#e8f8ff',
  },
  desk: {
    magenta: '#a8337a', blue: '#2c3f74', brown: '#7a3f22', brownDeep: '#3a1e10', yellowPale: '#d8d2c0', greyLight: '#a39d8a',
    grey: '#8b8574', blueDeep: '#0b0b14', greenDeep: '#002b16', brownDeep_2: '#2b1d00', greenDeep_2: '#003b1f', blueDeep_2: '#10183a',
  },
  window: {
    blueDeep: '#0d0b25', purpleDeep: '#151236', blueDark: '#24224a', blueLight: '#9fb2c6', bluePale: '#b7c4d2', bluePale_2: '#b8e8ff',
    bluePale_3: '#dfe5ec', bluePale_4: '#d3dbe4', blue: '#6d7a99', blue_2: '#5b6785', bluePale_5: '#a9c8e8',
  },
  weather: { // pioggia, neve, nebbia
    blueLight: '#7f8fc0', bluePale: '#e8f4ff', pureWhiteA70: 'rgba(255,255,255,0.7)', blueA35: 'rgba(120,120,150,0.35)',
    pureWhiteA45: 'rgba(255,255,255,0.45)',
  },
  poster: {
    blueDark: '#0b2a4a',
  },
  clock: {
    orangePale: '#f7efe0',
  },
  age: {
    greyLight: '#9a9a9a', greyLight_2: '#A8A8A8',
  },
  outfit: { // vestiti delle feste
    greenDark: '#009246', red: '#ce2b37', brown: '#8a5a2b',
  },
  xmas: {
    brownDark: '#6b3e1e', greenDark: '#0b7a3b', green: '#0f8f45',
  },
  char: { // personaggi
    pureWhiteA13: '#ffffff22', brown: '#8a6a3a', brown_2: '#b08a4a', brownDark: '#5a3a1a', blackA67: '#000000aa', greenDark: '#00873a',
    tealPale: '#bdf0ff', tealLight: '#5fcde4',
  },
  map: { // mappa della realtà (worldmap.js)
    purpleDeep: '#07060c', blue: '#1f5f9e', bluePale: '#9fd8ff', purpleDark: '#2a2440', purpleA35: 'rgba(131,118,156,0.35)',
    magentaA75: 'rgba(126,37,83,0.75)', purpleDark_2: '#3a2f4f', purpleDeep_2: '#100e1a', purpleDeep_3: '#1b1828', greenDeep: '#020803',
    greenA12: 'rgba(0,228,54,0.12)', greenA35: 'rgba(0,228,54,0.35)', blue_2: '#1D7FD0', purplePale: '#B8A6E0', pureWhite: '#FFFFFF',
    purpleDeep_4: '#04030a',
  },
  arcade: { // cabinet arcade (arcade.js)
    orangePaleA35: 'rgba(255,241,232,.35)', pureWhiteA40: 'rgba(255,255,255,.4)', blackA35: 'rgba(0,0,0,.35)', purpleDeep: '#0b0a12',
    greyDark: '#3a3640',
  },
};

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
