#!/usr/bin/env node
'use strict';
// Guardia dei token di disegno (2.17, V3 di docs/plans/2.17-visual-review.md) e di SEC-XSS-3:
//  1. in renderer/ i colori stanno solo in tokens.css (pannelli HTML) e in palette.js (canvas): altrove nessun
//     colore scritto a mano (#rgb, #rrggbb, rgb(), rgba(), hsl(), hsla());
//  2. in renderer/ nessun attributo style dentro l'HTML (nemmeno nelle stringhe dei file .js), nessun
//     setAttribute('style', …) e nessun elemento <style>: la CSP potrà togliere 'unsafe-inline' dagli stili.
//     I valori che cambiano con i dati si mettono con el.style.x = … (vedi applyDyn in palette.js).
// Le richiama smoke-test.js; si possono lanciare anche da sole.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'renderer');

// i due file che sono la sorgente dei colori
const SOURCES = ['tokens.css', 'palette.js'];
// Eccezioni alla regola dei colori: { file, text, why }. "text" è il pezzo di riga da non contare.
// Vuota di proposito: prima di aggiungerne una, chiedersi se il colore non meriti un nome in tokens.css o palette.js.
const COLOR_EXCEPTIONS = [];
// proprietà CSS che non stanno in tokens.css perché le imposta il codice (game.js: la punta del fumetto)
const SET_BY_CODE = ['tail'];

// un colore scritto a mano; "&#8230;" è un carattere HTML, non un colore
const COLOR = /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?)\s*\(/g;
// un attributo style nell'HTML (anche dentro una stringa): "el.style = …" è CSSOM e non conta
const STYLE_ATTR = /(?<![.\w-])style\s*=\s*(?:\\?["'`]|\$\{)/gi;
// setAttribute('style', …) e createElement('style'), anche nelle forme NS
const STYLE_SET = /(?:setAttribute(?:NS)?\(\s*(?:null\s*,\s*)?|createElement(?:NS)?\(\s*(?:[^,()]+,\s*)?)["'`]style["'`]/gi;
const STYLE_TAG = /<style[\s>]/gi;

function findColors(text, file) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    let l = line;
    for (const e of COLOR_EXCEPTIONS) if (e.file === file) l = l.split(e.text).join('');
    for (const m of l.matchAll(COLOR)) out.push(`${file}:${i + 1} ${m[0]}`);
  });
  return out;
}
function findInlineStyles(text, file) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    for (const re of [STYLE_ATTR, STYLE_SET, STYLE_TAG]) for (const m of line.matchAll(re)) out.push(`${file}:${i + 1} ${m[0]}`);
  });
  return out;
}
const hex6 = c => { let h = String(c).trim().toLowerCase().replace('#', ''); if (h.length === 3) h = [...h].map(x => x + x).join(''); return h; };

// I caratteri che un font .woff2 sa disegnare (la sua tabella cmap), senza dipendenze: la cmap non è tra le tabelle
// che il woff2 trasforma, quindi basta leggere l'elenco delle tabelle e decomprimere (brotli, in Node c'è già).
function fontChars(file) {
  const buf = fs.readFileSync(file), n = buf.readUInt16BE(12), tables = [];
  let p = 48;
  const b128 = () => { let v = 0; for (let i = 0; i < 5; i++) { const b = buf[p++]; v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) break; } return v >>> 0; };
  for (let i = 0; i < n; i++) {
    const flags = buf[p++], idx = flags & 0x3f, ver = flags >> 6;
    let tag = idx; if (idx === 63) { tag = buf.toString('latin1', p, p + 4); p += 4; } // 0 = cmap, 10 = glyf, 11 = loca
    let len = b128();
    if (idx === 10 || idx === 11 ? ver === 0 : ver !== 0) len = b128(); // tabella trasformata: conta la lunghezza nuova
    tables.push({ tag, len });
  }
  const data = require('zlib').brotliDecompressSync(buf.subarray(p, p + buf.readUInt32BE(20)));
  let off = 0, cmap = null;
  for (const t of tables) { if (t.tag === 0 || t.tag === 'cmap') cmap = data.subarray(off, off + t.len); off += t.len; }
  const set = new Set();
  for (let i = 0; cmap && i < cmap.readUInt16BE(2); i++) {
    const o = cmap.readUInt32BE(8 + i * 8), fmt = cmap.readUInt16BE(o);
    if (fmt === 4) {
      const sx2 = cmap.readUInt16BE(o + 6), endO = o + 14, startO = endO + sx2 + 2, deltaO = startO + sx2, rangeO = deltaO + sx2;
      for (let s = 0; s < sx2 / 2; s++) {
        const end = cmap.readUInt16BE(endO + s * 2), start = cmap.readUInt16BE(startO + s * 2), delta = cmap.readInt16BE(deltaO + s * 2), ro = cmap.readUInt16BE(rangeO + s * 2);
        for (let c = start; c <= end && c < 0xffff; c++) {
          let g = ro === 0 ? (c + delta) & 0xffff : cmap.readUInt16BE(rangeO + s * 2 + ro + (c - start) * 2);
          if (ro !== 0 && g) g = (g + delta) & 0xffff;
          if (g) set.add(c);
        }
      }
    } else if (fmt === 12) {
      for (let g = 0, ng = cmap.readUInt32BE(o + 12); g < ng; g++) for (let c = cmap.readUInt32BE(o + 16 + g * 12); c <= cmap.readUInt32BE(o + 20 + g * 12); c++) set.add(c);
    }
  }
  return set;
}

function run(ok) {
  console.log('token di disegno e stili in linea (renderer/)');
  const files = fs.readdirSync(DIR).filter(f => /\.(js|css|html)$/.test(f));
  const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');

  // la guardia vede davvero quello che deve vedere
  const seen = findColors("a { color: #fff; b: #1D2B53; c: rgba(0,0,0,.5); d: hsl(1,2%,3%) } x.fillStyle = '#00000033';", 't').length;
  const notSeen = findColors("$('#board'); $('#feedback'); '&#8230;'; MAZE[y][x] === '#'; var(--red)", 't').length;
  ok(seen === 5 && notSeen === 0, `la guardia riconosce i colori scritti a mano e non scambia per colori i selettori (${seen} su 5, ${notSeen} falsi)`);
  const st = findInlineStyles('`<i style="width:1%">` + "<b style=\'x\'>" + `<i style=${x}>`; el.setAttribute(\'style\', s); "<style>"', 't').length;
  const stNo = findInlineStyles("el.style = 'x'; el.style.width = w; b.style.display = ''; const fillStyle = 'a'; .hist { font-style: normal }", 't').length;
  ok(st === 5 && stNo === 0, `la guardia riconosce gli stili in linea e lascia passare el.style.x = … (${st} su 5, ${stNo} falsi)`);

  // 1. colori solo nelle due sorgenti
  const colors = files.filter(f => !SOURCES.includes(f)).flatMap(f => findColors(read(f), f));
  ok(colors.length === 0, `nessun colore scritto a mano fuori da tokens.css e palette.js (${colors.length}${colors.length ? ': ' + colors.slice(0, 8).join(', ') : ''})`);
  ok(COLOR_EXCEPTIONS.every(e => e.file && e.text && e.why && read(e.file).includes(e.text)), `le eccezioni dei colori hanno un motivo ed esistono ancora (${COLOR_EXCEPTIONS.length})`);

  // 2. niente stili in linea (SEC-XSS-3)
  const inline = files.flatMap(f => findInlineStyles(read(f), f));
  ok(inline.length === 0, `nessun attributo style, setAttribute('style') o <style> in renderer/ (${inline.length}${inline.length ? ': ' + inline.slice(0, 8).join(', ') : ''})`);

  // 3. le due sorgenti dicono la stessa cosa sui sedici colori di base
  const tokens = {};
  for (const m of read('tokens.css').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[m[1]] = m[2].trim();
  const box = {};
  vm.runInNewContext(read('palette.js') + '\nthis.C = C; this.PAL = PAL; this.applyDyn = applyDyn;', box);
  const SAME = { black: 'black', navy: 'navy', plum: 'plum', dgreen: 'dgreen', dgrey: 'dgrey', lgrey: 'lgrey', white: 'ink', red: 'red', orange: 'orange', yellow: 'yellow', green: 'green', blue: 'blue', lav: 'lav', pink: 'pink', brown: 'brown', peach: 'peach' };
  const off = Object.entries(SAME).filter(([c, t]) => !box.C[c] || !tokens[t] || hex6(box.C[c]) !== hex6(tokens[t])).map(([c, t]) => `C.${c}/--${t}`);
  ok(off.length === 0, `i colori di base sono gli stessi in palette.js e in tokens.css (${off.length ? off.join(', ') : Object.keys(SAME).length + ' controllati'})`);
  // le tre tinte scure sono le stesse nei pannelli e nei canvas
  const TINTS = { bg: 'bg', panel: 'bg1', raised: 'bg2' };
  const offT = Object.entries(TINTS).filter(([p, k]) => !box.PAL.tint || !tokens[k] || hex6(box.PAL.tint[p]) !== hex6(tokens[k])).map(([p, k]) => `PAL.tint.${p}/--${k}`);
  ok(offT.length === 0, `le tre tinte scure sono le stesse in palette.js e in tokens.css (${offT.length ? offT.join(', ') : '3 controllate'})`);
  const palN = Object.values(box.PAL).reduce((n, g) => n + Object.keys(g).length, 0);
  ok(Object.keys(box.C).length === 16 && palN > 0 && typeof box.applyDyn === 'function', `palette.js espone C (16 colori), PAL (${palN} colori in ${Object.keys(box.PAL).length} gruppi) e applyDyn`);

  // 4. ogni var(--…) dei fogli di stile esiste in tokens.css (un nome sbagliato non dà errori: toglie solo il colore)
  const missing = new Set();
  for (const f of files.filter(f => f.endsWith('.css'))) for (const m of read(f).matchAll(/var\(\s*--([\w-]+)/g)) if (!(m[1] in tokens) && !SET_BY_CODE.includes(m[1])) missing.add(`${f}: --${m[1]}`);
  ok(missing.size === 0, `ogni var(--…) usata nei fogli di stile è definita in tokens.css (${missing.size ? [...missing].slice(0, 8).join(', ') : Object.keys(tokens).length + ' token'})`);

  // 5. le pagine caricano le sorgenti prima di chi le usa
  const index = read('index.html'), report = read('report.html');
  const before = (html, a, b) => html.indexOf(a) >= 0 && html.indexOf(a) < html.indexOf(b);
  ok(before(index, 'href="tokens.css"', 'href="style.css"') && before(index, 'src="palette.js"', 'src="game.js"') && before(report, 'href="tokens.css"', 'href="report.css"'),
    'index.html e report.html caricano tokens.css prima dei fogli di stile, e palette.js prima di game.js');

  // 6. UI-BUG-11: i due font hanno le lettere accentate dell'italiano, maiuscole comprese. In Press Start 2P a 8 px
  // «À» è una A più bassa con l'accento dentro la casella (si vede poco, ma c'è: non è un carattere mancante e non
  // serve un font di riserva).
  const ACCENTS = 'ÀÈÉÌÒÙàèéìòù';
  const lack = ['PressStart2P.woff2', 'VT323.woff2'].map(f => {
    let has; try { has = fontChars(path.join(DIR, 'fonts', f)); } catch (e) { return f + ': ' + e.message; }
    const no = [...ACCENTS + 'Aa09'].filter(ch => !has.has(ch.codePointAt(0)));
    return no.length || has.size < 100 ? `${f}: ${no.join('') || 'cmap non letta'}` : '';
  }).filter(Boolean);
  ok(lack.length === 0, `i font dei pannelli hanno le lettere accentate dell'italiano, maiuscole comprese (${lack.length ? 'mancano in ' + lack.join('; ') : ACCENTS})`);

  // 7. UI-LOOK-F1: VT323 ha le legature «fi» e «ff» («finito» si leggeva «fnito»): le due pagine le spengono per
  // ogni elemento (i pulsanti e i campi non ereditano le varianti del carattere), e il font le ha davvero (GSUB)
  const noLiga = f => /(^|\n)\*, ::before, ::after \{[^}]*font-variant-ligatures: none;[^}]*font-feature-settings: "liga" 0, "clig" 0;[^}]*\}/.test(read(f));
  ok(noLiga('style.css') && noLiga('report.css'), 'le legature di VT323 sono spente in tutta la pagina, nell\'ufficio e nel report (UI-LOOK-F1)');

  // 8. VF-1: il fuoco entra nei pannelli, e nella mappa c'è un menu a tendina. Da un menu i tasti dell'ufficio non
  // passano, tranne Esc e il tasto che chiude il pannello aperto; e il fuoco va per primo sul pulsante di chiusura.
  const game = read('game.js'), guide = read('guide.js');
  // da un campo di testo non passa niente; da una casella da spuntare passa Esc (2.21, CMP-UX-12)
  ok(/const field = e\.target\.closest && e\.target\.closest\('input,textarea'\);\s*if \(field && !\(e\.key === 'Escape' && field\.matches\('input\[type=checkbox\], input\[type=radio\]'\)\)\) return;/.test(game) && /closest\('select'\) && k !== 'escape' && !\(over && k === over\)\) return;/.test(game),
    'tasti: da un menu a tendina passano Esc e il tasto che chiude il pannello aperto (VF-1); da una casella da spuntare solo Esc (CMP-UX-12)');
  ok(/const firstIn = el => \[\.\.\.el\.querySelectorAll\('\.x'\)\]\.find\(shown\) \|\|/.test(guide), 'fuoco: un pannello che si apre lo dà per primo al pulsante di chiusura, non a un menu (VF-1)');
  // VF-2: nella striscia mini le richieste vere hanno un ordine stabile e la riga porta l'id della sua richiesta
  ok(/const rank = it => \(it\.ap \? \(it\.ap\.demo \? 1 : 0\)/.test(game) && /data-ap="\$\{esc\(it\.ap \? it\.ap\.id : ''\)\}"/.test(game) && /if \(renderWidget\.hold\) \{ renderWidget\.late = true; return; \}/.test(game),
    'mini: ordine stabile delle richieste, id sulla riga, niente ridisegno con il puntatore premuto (VF-2)');
}

module.exports = { run, findColors, findInlineStyles, fontChars };
if (require.main === module) { let bad = 0; run((c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }); process.exit(bad ? 1 : 0); }
