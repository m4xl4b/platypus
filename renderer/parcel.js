// Platypus 2.19 · la vista PACCO della mappa della realtà (C6 di docs/plans/2.19-the-parcel.md).
// Che cosa parte verso Claude a ogni chiamata e che cosa torna: la linea dei pacchi (una barra per chiamata, con il dente
// di sega delle compattazioni), il pacco aperto di una chiamata con i suoi blocchi, e i blocchi più pesanti ("l'affitto").
// Ogni numero dice se è misurato, derivato o stimato.
// La vista vive dentro #worldmap: worldmap.js prepara il riquadro .wm-parcel, chiama mount() una volta per finestra e
// draw() quando la vista è in primo piano e qualcosa è cambiato (vedi panelSig e loop in worldmap.js). Nessun timer qui.
// I testi dei blocchi arrivano solo su richiesta (text=1), dal transcript; si mostrano sempre come testo semplice e non
// si tengono da nessuna parte: chiuso il riquadro, spariscono.
(function () {
  'use strict';
  const LOCALE = (window.AO_I18N && AO_I18N.locale) || 'it-IT';

  // le categorie dell'ingresso, dal basso verso l'alto della barra: in fondo quello che c'è sempre, in cima il tuo prompt
  // (giallo acceso: si vede quanto è sottile). Platypus ha il suo colore, separato dagli altri hook.
  const CATS = ['fixed', 'memory', 'summary', 'history-text', 'history-thinking', 'tool-calls', 'tool-results', 'reminders', 'hook-context', 'platypus', 'your-prompt'];
  const CAT = {
    fixed: { name: tr('parte fissa'), col: C.dgrey, help: tr('prompt di sistema, strumenti (anche MCP), elenchi di skill e agenti') },
    memory: { name: tr('memoria'), col: C.lav, help: tr('i file CLAUDE.md e le altre memorie: dimensione probabile') },
    summary: { name: tr('riassunto'), col: C.peach, help: tr('il riassunto lasciato dall\'ultima compattazione') },
    'history-text': { name: tr('risposte precedenti'), col: C.lgrey, help: tr('quello che l\'agente ha scritto nelle chiamate prima') },
    'history-thinking': { name: tr('ragionamenti precedenti'), col: C.plum, help: tr('i ragionamenti delle chiamate prima, quando vengono rimandati') },
    'tool-calls': { name: tr('chiamate agli strumenti'), col: C.dgreen, help: tr('le richieste dell\'agente agli strumenti') },
    'tool-results': { name: tr('risultati degli strumenti'), col: C.blue, help: tr('file letti, output dei comandi, ricerche, lettere dei sottoagenti') },
    reminders: { name: tr('promemoria di sistema'), col: C.brown, help: tr('promemoria e allegati aggiunti da Claude Code') },
    'hook-context': { name: tr('contesto degli hook'), col: C.orange, help: tr('testo aggiunto dagli hook, tranne quello di Platypus') },
    platypus: { name: tr('contesto di Platypus'), col: C.pink, help: tr('i messaggi che Platypus aggiunge con i suoi hook') },
    'your-prompt': { name: tr('il tuo prompt'), col: C.yellow, help: tr('le tue parole') },
  };
  const REST = { name: tr('non attribuito'), col: PAL.tint.raised, help: tr('la parte del totale misurato che non si sa a chi dare') };
  // l'uscita: gli stessi colori che quelle parti avranno nelle chiamate dopo, quando diventano storia
  const OUTS = [['thinking', tr('ragionamento'), C.plum], ['text', tr('testo'), C.lgrey], ['tool-calls', tr('chiamate agli strumenti'), C.dgreen]];
  // i tre segni dell'onestà: un simbolo e un colore, mai solo il colore
  const HOW = {
    measured: { sign: '=', name: tr('misurato'), cls: 'm' },
    derived: { sign: 'Δ', name: tr('derivato'), cls: 'd' },
    estimated: { sign: '~', name: tr('stimato'), cls: 'e' },
  };

  // C8: Claude Code e Cowork sul computer si leggono allo stesso modo (source: 'code' | 'cowork'); il resto non lascia file
  const UNSEEN = tr('La chat su claude.ai e le sessioni di Cowork nel cloud non lasciano file su questo computer: il loro pacco non si può vedere.');

  const P = {
    box: null, api: null, data: null, dataN: 0, key: '',
    sel: null, // la chiamata aperta (n); null = l'ultima, che segue la diretta
    hover: null, // { x, y, n } sul grafico
    focus: null, // il blocco evidenziato (dalla tabella dei più pesanti)
    blocks: { key: '', list: null, err: false, loading: false },
    text: { key: '', loading: false }, seq: 0,
    drawSig: '', openKey: '', heavyKey: '', bars: null,
  };

  // ---------------------------------------------------------------- numeri e segni
  const NF1 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }), NF2 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });
  function tok(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return NF2.format(n / 1e6) + 'M';
    if (n >= 1e4) return Math.round(n / 1e3) + 'k';
    if (n >= 1e3) return NF1.format(n / 1e3) + 'k';
    return String(Math.round(n));
  }
  const pct = (a, b) => (b > 0 ? (a / b * 100 < 1 && a > 0 ? NF1.format(a / b * 100) : Math.round(a / b * 100)) + '%' : '—');
  let esc = null; // lo stesso esc() di worldmap.js, che arriva con mount() (SEC-XSS-2: una copia sola in più non serve)
  const sign = how => { const h = HOW[how] || HOW.estimated; return `<span class="pk-h ${h.cls}" title="${esc(h.name)}">${esc(h.sign)}</span>`; };
  const num = (n, how) => `<b class="pk-n">${esc(tok(n))}</b>${sign(how)}`;
  const hhmm = t => (t ? new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : '');
  const labelOf = (c, cat) => (c && c.labels && c.labels[cat]) || (cat === 'fixed' ? 'derived' : 'estimated');
  const sumIn = c => CATS.reduce((a, k) => a + ((c.input && c.input[k]) || 0), 0);
  const money = v => (window.aoMoney ? aoMoney(v, v > 0 && v < 0.1 ? 3 : 2) : String(v));

  // ---------------------------------------------------------------- montaggio
  function mount(box, api) {
    P.box = box; P.api = api; esc = api.esc;
    P.drawSig = ''; P.openKey = ''; P.heavyKey = ''; P.hover = null;
    const keys = CATS.slice().reverse().map(k => `<span title="${esc(CAT[k].help)}"><i data-bg="${CAT[k].col}"></i>${esc(CAT[k].name)}</span>`).join('');
    box.innerHTML = `
      <div class="wm-ptl"><div class="wm-cap">${esc(tr('IL PACCO DI OGNI CHIAMATA'))} <span class="dim">${esc(tr('sopra quello che parte, sotto quello che torna; clic su una barra per aprirla'))}</span></div>
        <canvas tabindex="0" aria-label="${esc(tr('Le chiamate a Claude, una barra ciascuna: frecce per scorrere'))}"></canvas><div class="wm-tip" hidden></div>
        <div class="pk-keys">${keys}<span class="pk-lim">${esc(tr('limite del contesto'))}</span><span class="pk-cmp">${esc(tr('compattazione'))}</span></div></div>
      <div class="wm-pside">
        <div class="wm-popen"><div class="wm-cap">${esc(tr('PACCO APERTO'))} <span class="dim pk-which"></span></div><div class="pk-body"></div>
          <div class="pk-text" hidden><div class="pk-th"><span class="pk-tl"></span><button type="button" class="pk-tx">${esc(tr('CHIUDI'))}</button></div><pre></pre></div></div>
        <div class="wm-pheavy"><div class="wm-cap">${esc(tr('I PIÙ PESANTI'))} <span class="dim">${esc(tr('l\'affitto: un blocco viaggia di nuovo in ogni chiamata, fino alla compattazione'))}</span></div><div class="pk-hbody"></div></div>
      </div>
      <p class="pk-legend"></p>`;
    applyDyn(box);
    const cv = box.querySelector('.wm-ptl canvas');
    cv.addEventListener('mousemove', ev => { const r = cv.getBoundingClientRect(); const x = ev.clientX - r.left, y = ev.clientY - r.top; P.hover = { x, y, n: callAt(x) }; });
    cv.addEventListener('mouseleave', () => { P.hover = null; });
    cv.addEventListener('click', ev => {
      if (api.justPanned(cv)) return;
      const r = cv.getBoundingClientRect(), n = callAt(ev.clientX - r.left);
      if (n != null) select(n);
    });
    cv.addEventListener('keydown', ev => {
      const calls = P.data && P.data.calls;
      if (!calls || !calls.length || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight' && ev.key !== 'End')) return;
      ev.preventDefault();
      if (ev.key === 'End') { select(null); return; }
      const i = Math.max(0, calls.findIndex(c => c.n === shownN()));
      select(calls[Math.max(0, Math.min(calls.length - 1, i + (ev.key === 'ArrowRight' ? 1 : -1)))].n);
    });
    box.querySelector('.pk-body').addEventListener('click', ev => {
      const b = ev.target.closest('button[data-txt]');
      if (b) { openText(Number(b.dataset.txt)); return; }
      if (ev.target.closest('button.pk-live')) select(null);
    });
    box.querySelector('.pk-hbody').addEventListener('click', ev => {
      const r = ev.target.closest('[data-n]');
      if (!r) return;
      select(Number(r.dataset.n)); P.focus = Number(r.dataset.i); P.seq++;
    });
    box.querySelector('.pk-tx').onclick = closeText;
  }
  function select(n) {
    if (n === P.sel) return;
    P.sel = n; P.focus = null; closeText(); P.seq++;
  }
  function shownN() {
    const calls = P.data && P.data.calls;
    if (!calls || !calls.length) return null;
    if (P.sel != null && calls.some(c => c.n === P.sel)) return P.sel;
    return calls[calls.length - 1].n;
  }
  function where() { return P.api.where(); }
  function callQuery(n) {
    const w = where(), q = new URLSearchParams({ sid: w.sid, aid: w.aid, n: String(n) });
    if (w.replay) q.set('replay', '1');
    return '/api/parcel/call?' + q;
  }

  // i blocchi della chiamata aperta: si chiedono quando la si apre, una volta
  function wantBlocks(n) {
    const w = where(), key = w.sid + '|' + w.aid + '|' + n;
    if (P.blocks.key === key) return;
    P.blocks = { key, list: null, err: false, loading: true };
    apiFetch(callQuery(n)).then(r => r.json()).then(d => {
      if (P.blocks.key !== key) return;
      P.blocks = { key, list: d && d.ok && Array.isArray(d.blocks) ? d.blocks.slice().sort((a, b) => (b.tokens || 0) - (a.tokens || 0)) : null, err: !(d && d.ok), loading: false };
      P.seq++;
    }).catch(() => { if (P.blocks.key === key) { P.blocks = { key, list: null, err: true, loading: false }; P.seq++; } });
  }

  // il testo di un blocco: letto adesso dal transcript, mostrato come testo semplice (textContent), mai conservato
  function openText(i) {
    const n = shownN(), box = P.box.querySelector('.pk-text'), pre = box.querySelector('pre'), tl = box.querySelector('.pk-tl');
    const b = P.blocks.list && P.blocks.list.find(x => x.i === i);
    const key = where().sid + '|' + where().aid + '|' + n + '|' + i;
    P.text = { key, loading: true };
    box.hidden = false;
    tl.textContent = (b ? b.label + ' · ' : '') + tr('letto adesso dal transcript, non salvato');
    pre.textContent = tr('Leggo…');
    const row = P.box.querySelector(`.pk-b button[data-txt="${Number(i)}"]`);
    if (row) row.closest('.pk-b').scrollIntoView({ block: 'nearest' }); // il riquadro del testo stringe l'elenco: la riga resta in vista
    const w = where(), q = new URLSearchParams({ sid: w.sid, aid: w.aid, i: String(i) });
    if (w.replay) q.set('replay', '1');
    apiFetch('/api/parcel/block?' + q).then(r => r.json()).then(d => {
      if (P.text.key !== key) return;
      P.text.loading = false;
      pre.textContent = d && d.ok && typeof d.text === 'string' ? d.text : tr('Testo non disponibile: il transcript non c\'è più, o questo blocco non ha testo da mostrare.');
      pre.scrollTop = 0;
    }).catch(() => { if (P.text.key === key) { P.text.loading = false; pre.textContent = tr('Testo non disponibile: il transcript non c\'è più, o questo blocco non ha testo da mostrare.'); } });
  }
  function closeText() {
    P.text = { key: '', loading: false };
    if (!P.box) return;
    const box = P.box.querySelector('.pk-text');
    box.hidden = true; box.querySelector('pre').textContent = ''; box.querySelector('.pk-tl').textContent = '';
  }

  // ---------------------------------------------------------------- linea dei pacchi (canvas)
  // la chiamata sotto una x del grafico, secondo l'ultimo disegno
  function callAt(x) {
    const g = P.bars;
    if (!g || x < g.x0 || x > g.x1) return null;
    const i = Math.floor(((x - g.z.x) / g.z.k - g.padL) / g.bw);
    return i >= 0 && i < g.calls.length ? g.calls[i].n : null;
  }
  // un passo "tondo" per le righe orizzontali: al più cinque, e almeno 20 px fra una e l'altra
  function step(max, px) { for (const s of [1e3, 2e3, 5e3, 1e4, 2e4, 25e3, 5e4, 1e5, 2e5, 25e4, 5e5, 1e6]) if (max / s <= Math.min(5, px / 20)) return s; return 1e6; }

  function drawLine(d) {
    const cv = P.box.querySelector('.wm-ptl canvas');
    const z = P.api.zoomOf(), sel = shownN();
    const sig = [P.dataN, cv.clientWidth, cv.clientHeight, z.k, z.x, P.hover ? P.hover.n + ',' + Math.round(P.hover.x) + ',' + Math.round(P.hover.y) : '-', sel].join('|');
    if (sig === P.drawSig) return;
    P.drawSig = sig;
    const { ctx, w, h } = P.api.fitCanvas(cv);
    ctx.fillStyle = PAL.tint.bg; ctx.fillRect(0, 0, w, h);
    ctx.font = '16px VT, monospace'; ctx.textBaseline = 'alphabetic';
    const calls = d.calls;
    const padL = 44, padR = 8, top = 18, outH = Math.max(18, Math.round(h * 0.16)), gap = 6, bottom = 14;
    const inH = Math.max(20, h - top - outH - gap - bottom);
    const base = top + inH, outTop = base + gap;
    const n = calls.length, bw = (w - padL - padR) / n;
    let maxTot = 0, maxOut = 0;
    for (const c of calls) { maxTot = Math.max(maxTot, c.total || 0, sumIn(c)); maxOut = Math.max(maxOut, c.output || 0); }
    // il limite del contesto come la bolla (limitOf in worldmap.js): il modello dell'ultima chiamata e il massimo visto
    const model = d.model || (calls[n - 1] && calls[n - 1].model);
    const lim = window.PlatypusModels ? PlatypusModels.contextLimit(model, maxTot) : (maxTot > 200000 ? 1000000 : 200000);
    // un limite molto più alto dei pacchi schiaccerebbe tutto in fondo: allora resta fuori scala, con una freccia
    const limIn = lim <= maxTot * 2.5;
    const yMax = Math.max(1, limIn ? Math.max(lim * 1.04, maxTot * 1.06) : maxTot * 1.12);
    const Y = v => base - v / yMax * inH;
    const X = i => (padL + i * bw) * z.k + z.x;
    const bwz = bw * z.k, wd = Math.max(1, bwz >= 4 ? bwz - 1 : bwz);
    P.bars = { calls, padL, bw, z: { k: z.k, x: z.x }, x0: padL, x1: w - padR };
    // righe dei token
    const st = step(yMax, inH);
    ctx.strokeStyle = PAL.tint.raised; ctx.lineWidth = 1; ctx.fillStyle = C.lav; ctx.textAlign = 'right';
    for (let v = st; v < yMax; v += st) { const y = Math.round(Y(v)) + 0.5; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.fillText(tok(v), padL - 4, y + 4); }
    ctx.fillText('0', padL - 4, base + 4);
    ctx.save(); ctx.beginPath(); ctx.rect(padL, 0, w - padL - padR, h); ctx.clip();
    // le barre: le categorie una sopra l'altra, in pixel interi (niente fessure fra una e l'altra)
    const i0 = Math.max(0, Math.floor((-z.x / z.k - padL) / bw) - 1), i1 = Math.min(n - 1, Math.ceil(((w - z.x) / z.k - padL) / bw) + 1);
    for (let i = i0; i <= i1; i++) {
      const c = calls[i], x = Math.floor(X(i)), inp = c.input || {};
      let acc = 0, yPrev = base;
      for (const k of CATS) {
        const v = inp[k] || 0;
        if (v <= 0) continue;
        acc += v;
        let y = Math.round(Y(acc));
        if (k === 'your-prompt' && y >= yPrev) y = yPrev - 1; // il tuo prompt almeno un pixel: sottile, ma si vede che c'è
        if (y < yPrev) { ctx.fillStyle = CAT[k].col; ctx.fillRect(x, y, wd, yPrev - y); yPrev = y; }
      }
      const rest = (c.total || 0) - acc;
      if (rest > 0) { const y = Math.round(Y(acc + rest)); if (y < yPrev) { ctx.fillStyle = REST.col; ctx.fillRect(x, y, wd, yPrev - y); } }
      // il ritorno, sotto, con la sua scala: le parti stimate dell'uscita misurata
      const out = c.output || 0;
      if (out > 0 && maxOut > 0) {
        const o = c.out || {}, parts = OUTS.map(([k, , col]) => [o[k] || 0, col]), ps = parts.reduce((a, p) => a + p[0], 0);
        let oy = outTop;
        if (ps > 0) for (const [v, col] of parts) { const hh = v / ps * (out / maxOut) * outH; if (hh <= 0) continue; ctx.fillStyle = col; ctx.fillRect(x, oy, wd, Math.max(1, hh)); oy += hh; }
        else { ctx.fillStyle = C.green; ctx.fillRect(x, oy, wd, Math.max(1, out / maxOut * outH)); }
      }
    }
    // le compattazioni: il dente di sega che cade
    ctx.setLineDash([3, 3]); ctx.strokeStyle = C.white;
    let lastLab = -1e9;
    for (let i = i0; i <= i1; i++) {
      if (!calls[i].compact) continue;
      const x = Math.floor(X(i)) - 1.5;
      ctx.beginPath(); ctx.moveTo(x, top - 4); ctx.lineTo(x, base); ctx.stroke();
      const lab = tr('compattazione'), tw = ctx.measureText(lab).width;
      if (x - lastLab > tw + 12) { ctx.fillStyle = C.white; ctx.textAlign = 'left'; ctx.fillText(lab, Math.min(x + 3, w - padR - tw), top - 4); lastLab = x; }
    }
    ctx.setLineDash([]);
    // la parte fissa cambiata (un server MCP aggiunto, la memoria modificata): un segno sotto la barra
    const changed = new Set(((d.fixed && d.fixed.changes) || []).map(x => x.n));
    for (let i = i0; i <= i1; i++) if (changed.has(calls[i].n)) { ctx.fillStyle = C.lav; ctx.fillRect(Math.floor(X(i)) + wd / 2 - 2, base + 1, 4, 4); }
    // la chiamata aperta e quella sotto il mouse
    const si = calls.findIndex(c => c.n === sel);
    if (si >= 0) { ctx.strokeStyle = C.white; ctx.lineWidth = 1; ctx.strokeRect(Math.floor(X(si)) - 1.5, top - 0.5, wd + 3, outTop + outH - top + 1); }
    const hi = P.hover && P.hover.n != null ? calls.findIndex(c => c.n === P.hover.n) : -1;
    if (hi >= 0) { ctx.fillStyle = PAL.light.faint; ctx.fillRect(Math.floor(X(hi)) - 1, top, wd + 2, outTop + outH - top); }
    ctx.restore();
    // il limite del contesto, come la bolla
    // la scritta a sinistra: lì le barre sono ancora basse, e in alto a destra ci sono le compattazioni
    ctx.textAlign = 'left';
    const limTxt = tr('limite del contesto {n}', { n: tok(lim) });
    if (limIn) {
      const y = Math.round(Y(lim)) + 0.5;
      ctx.strokeStyle = C.red; ctx.setLineDash([6, 3]); ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.setLineDash([]);
      plate(ctx, limTxt, padL + 4, y - 3, C.red);
    } else plate(ctx, '↑ ' + limTxt, padL + 4, top - 4, C.red);
    // la scala del ritorno
    ctx.fillStyle = C.green; ctx.textAlign = 'right';
    ctx.fillText(tok(maxOut), padL - 4, outTop + 10);
    ctx.textAlign = 'left';
    ctx.fillText(tr('ritorno (scala sua)'), padL + 4, outTop + outH + bottom - 2);
    // il numero delle chiamate ai due capi della parte visibile
    ctx.fillStyle = C.lav; ctx.textAlign = 'right';
    const lastVis = calls[Math.min(n - 1, Math.max(0, Math.floor(((w - padR - z.x) / z.k - padL) / bw)))];
    if (lastVis) ctx.fillText('#' + lastVis.n, w - padR, outTop + outH + bottom - 2);
    ctx.textAlign = 'left';
    tooltip(d, w, h, lim);
  }
  // una scritta su una targhetta scura: si legge anche sopra le barre e le compattazioni
  function plate(ctx, s, x, y, col) {
    const tw = ctx.measureText(s).width;
    ctx.fillStyle = PAL.tint.bg; ctx.fillRect(x - 2, y - 12, tw + 4, 15);
    ctx.fillStyle = col; ctx.fillText(s, x, y);
  }
  function tooltip(d, w, h, lim) {
    const tip = P.box.querySelector('.wm-ptl .wm-tip');
    const c = P.hover && P.hover.n != null ? d.calls.find(x => x.n === P.hover.n) : null;
    if (!c) { tip.hidden = true; return; }
    const yp = (c.input && c.input['your-prompt']) || 0, pl = (c.input && c.input.platypus) || 0;
    const html = `<b>${esc(tr('chiamata {n}', { n: c.n }))}</b> · ${esc(hhmm(c.t))}${c.compact ? ' · <span class="pk-c">' + esc(tr('dopo una compattazione')) + '</span>' : ''}<br>` +
      `${esc(tr('parte'))} ${num(c.total, 'measured')} · ${esc(pct(c.total, lim))} ${esc(tr('del limite'))}<br>` +
      `${esc(tr('il tuo prompt'))} ${num(yp, labelOf(c, 'your-prompt'))} (${esc(pct(yp, c.total))})` + (pl ? ` · ${esc(CAT.platypus.name)} ${num(pl, labelOf(c, 'platypus'))}` : '') + '<br>' +
      `${esc(tr('torna'))} ${num(c.output, 'measured')}`;
    if (tip._h !== html) { tip.innerHTML = html; tip._h = html; }
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(w - 240, P.hover.x + 12)) + 'px';
    tip.style.top = Math.max(0, Math.min(h - 90, P.hover.y + 12)) + 'px';
  }

  // ---------------------------------------------------------------- il pacco aperto
  function drawOpen(d) {
    const body = P.box.querySelector('.pk-body'), which = P.box.querySelector('.pk-which');
    const n = shownN(), c = d.calls.find(x => x.n === n);
    if (!c) return;
    wantBlocks(n);
    const key = JSON.stringify(c) + '|' + P.blocks.key + '|' + (P.blocks.list ? P.blocks.list.length : P.blocks.err ? 'e' : 'l') + '|' + P.focus + '|' + P.sel + '|' + JSON.stringify(d.prices || {});
    if (P.openKey === key) return;
    P.openKey = key;
    const wh = tr('chiamata {n}', { n: c.n }) + (c.t ? ' · ' + hhmm(c.t) : '') + (c.model ? ' · ' + c.model : '') + (P.sel == null ? ' · ' + tr('l\'ultima') : '');
    if (which.textContent !== wh) which.textContent = wh;
    const inp = c.input || {}, tot = c.total || 0, acc = sumIn(c), rest = Math.max(0, tot - acc);
    const rows = CATS.filter(k => inp[k] > 0).map(k => [k, CAT[k], inp[k], labelOf(c, k)]).sort((a, b) => b[2] - a[2]);
    if (rest > 0) rows.push(['rest', REST, rest, 'derived']);
    const seg = (v, col, t) => `<i data-w="${(v / Math.max(1, tot) * 100).toFixed(2)}%" data-bg="${col}" title="${esc(t)}"></i>`;
    let html = '';
    if (P.sel != null) html += `<button type="button" class="pk-live">${esc(tr('TORNA ALL\'ULTIMA'))}</button>`;
    if (c.compact) html += `<p class="pk-c">${esc(tr('Prima di questa chiamata il contesto è stato compattato: la storia è diventata un riassunto.'))}</p>`;
    const fx = ((d.fixed && d.fixed.changes) || []).find(x => x.n === c.n);
    if (fx) html += `<p class="pk-f">${esc(tr('Qui la parte fissa è cambiata di {d} token (un server MCP, la memoria o le skill).', { d: (fx.delta > 0 ? '+' : '') + tok(fx.delta) }))}</p>`;
    // ingresso
    html += `<div class="gs"><div class="gt">${esc(tr('PARTE'))} ${num(tot, 'measured')}</div><div class="pk-bar">${rows.map(([, ct, v]) => seg(v, ct.col, ct.name)).join('')}</div>`;
    html += rows.map(([k, ct, v, how]) => {
      let r = `<div class="pk-r${k === 'your-prompt' ? ' you' : ''}" title="${esc(ct.help)}"><i data-bg="${ct.col}"></i><span class="l">${esc(ct.name)}</span><span class="v">${num(v, how)}</span><span class="p">${esc(pct(v, tot))}</span></div>`;
      if (k === 'tool-results' && c.tools) r += Object.entries(c.tools).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).map(([tl, tv]) =>
        `<div class="pk-r sub"><i></i><span class="l">${esc(tl)}</span><span class="v">${num(tv, how)}</span><span class="p">${esc(pct(tv, tot))}</span></div>`).join('');
      return r;
    }).join('') + '</div>';
    // cache
    const ca = c.cache || {};
    html += `<div class="gs"><div class="gt">${esc(tr('CACHE'))}</div><div class="pk-bar">${seg(ca.read || 0, C.blue, tr('letta dalla cache'))}${seg(ca.write || 0, C.orange, tr('scritta nella cache'))}${seg(ca.fresh || 0, C.yellow, tr('nuova, senza cache'))}</div>` +
      `<div class="pk-3"><span><i data-bg="${C.blue}"></i>${esc(tr('letta'))} ${num(ca.read, 'measured')}</span><span><i data-bg="${C.orange}"></i>${esc(tr('scritta'))} ${num(ca.write, 'measured')}</span><span><i data-bg="${C.yellow}"></i>${esc(tr('nuova'))} ${num(ca.fresh, 'measured')}</span></div></div>`;
    // uscita
    const o = c.out || {};
    html += `<div class="gs"><div class="gt">${esc(tr('TORNA'))} ${num(c.output, 'measured')}</div><div class="pk-3">${OUTS.map(([k, name, col]) => `<span><i data-bg="${col}"></i>${esc(name)} ${num(o[k] || 0, 'estimated')}</span>`).join('')}</div></div>`;
    // costo
    const pr = d.prices || {};
    if (c.cost != null) {
      html += `<div class="gs"><div class="gt">${esc(pr.subscription ? tr('COSTO EQUIVALENTE') : tr('COSTO INDICATIVO'))} <b class="pk-n">${esc(money(c.cost))}</b>${sign('derived')}</div>` +
        `<p class="dim">${esc(tr('prezzi indicativi del {date}', { date: pr.date || '?' }))}${pr.subscription ? ' · ' + esc(tr('con l\'abbonamento non è denaro speso: è quanto costerebbe con l\'API')) : ''}</p></div>`;
    }
    // blocchi
    const bl = P.blocks;
    html += `<div class="gs"><div class="gt">${esc(tr('BLOCCHI'))} <span class="dim">${esc(tr('dal più grande'))}</span>${bl.list ? ' <span class="n">' + bl.list.length + '</span>' : ''}</div>`;
    if (bl.loading) html += `<div class="dim">${esc(tr('Carico i blocchi…'))}</div>`;
    else if (!bl.list) html += `<div class="dim">${esc(tr('Blocchi non disponibili per questa chiamata.'))}</div>`;
    else if (!bl.list.length) html += `<div class="dim">${esc(tr('nessuno'))}</div>`;
    else html += bl.list.map(b => {
      const ct = CAT[b.cat] || REST;
      const tip = ct.name + (b.tool ? ' · ' + b.tool : '') + ' · ' + trn('viaggia in {n} chiamata', 'viaggia in {n} chiamate', b.travelled || 1) + (b.chars ? ' · ' + tr('{c} caratteri', { c: b.chars }) : '');
      return `<div class="pk-b${b.i === P.focus ? ' on' : ''}" title="${esc(tip)}"><i data-bg="${ct.col}"></i><span class="l">${esc(b.label || ct.name)}</span><span class="v">${num(b.tokens, b.how)}</span>` +
        `<span class="t">×${esc(String(b.travelled || 1))}</span><button type="button" data-txt="${Number(b.i)}" title="${esc(tr('Leggi il testo di questo blocco, adesso, dal transcript'))}">${esc(tr('TESTO'))}</button></div>`;
    }).join('');
    html += '</div>';
    body.innerHTML = html;
    applyDyn(body);
    const f = body.querySelector('.pk-b.on');
    if (f) f.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- i più pesanti e di che cosa è fatto il pacco
  function drawHeavy(d) {
    const body = P.box.querySelector('.pk-hbody');
    const key = JSON.stringify(d.heavy || []) + '|' + JSON.stringify(d.shares || {}) + '|' + P.sel;
    if (P.heavyKey === key) return;
    P.heavyKey = key;
    const last = d.calls[d.calls.length - 1];
    const sh = Object.entries(d.shares || {}).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]);
    let html = '';
    if (sh.length) {
      html += `<div class="gs"><div class="gt">${esc(tr('DI CHE COSA È FATTO, IN MEDIA'))}</div><div class="pk-bar">${sh.map(([k, v]) => `<i data-w="${(v * 100).toFixed(2)}%" data-bg="${(CAT[k] || REST).col}" title="${esc((CAT[k] || REST).name)}"></i>`).join('')}</div>` +
        `<div class="pk-3">${sh.map(([k, v]) => `<span><i data-bg="${(CAT[k] || REST).col}"></i>${esc((CAT[k] || REST).name)} <b class="pk-n">${esc(pct(v, 1))}</b>${sign(labelOf(last, k))}</span>`).join('')}</div></div>`;
    }
    const hv = (d.heavy || []).slice(0, 10);
    html += `<div class="gs"><div class="gt">${esc(tr('L\'AFFITTO'))} <span class="dim">${esc(tr('token × chiamate in cui ha viaggiato'))}</span></div>`;
    if (!hv.length) html += `<div class="dim">${esc(tr('nessuno'))}</div>`;
    else html += `<table class="pk-heavy"><thead><tr><th>${esc(tr('BLOCCO'))}</th><th>${esc(tr('TOKEN'))}</th><th>${esc(tr('VIAGGI'))}</th><th>${esc(tr('LETTO'))}</th><th>${esc(tr('NUOVO'))}</th></tr></thead><tbody>` +
      hv.map(x => {
        const ct = CAT[x.cat] || REST, r = x.rent || {};
        return `<tr data-n="${Number(x.n)}" data-i="${Number(x.i)}" class="${x.n === P.sel ? 'on' : ''}" title="${esc(ct.name + (x.tool ? ' · ' + x.tool : '') + ' · ' + tr('entra nella chiamata {n}: clic per aprirla', { n: x.n }))}">` +
          `<td class="l"><i data-bg="${ct.col}"></i>${esc(x.label || ct.name)}</td><td>${num(x.tokens, x.how)}</td><td>${esc(String(x.travelled || 0))}</td><td>${num(r.read || 0, x.how)}</td><td>${num(r.fresh || 0, x.how)}</td></tr>`;
      }).join('') + '</tbody></table>';
    html += '</div>';
    body.innerHTML = html;
    applyDyn(body);
  }

  function drawLegend(d) {
    const p = P.box.querySelector('.pk-legend');
    const e = d.error || {};
    const txt = tr('= misurato: il numero che l\'API ha scritto nel transcript. Δ derivato: una differenza fra numeri misurati, come la parte fissa. ~ stimato: un totale misurato diviso fra i blocchi in base alla loro lunghezza.') +
      (e.ratio != null ? ' ' + tr('Le stime sbagliano in media del {p}%, con {c} caratteri per token calibrati su questa sessione.', { p: NF1.format(e.ratio * 100), c: e.cpt != null ? NF1.format(e.cpt) : '?' }) : '') +
      ' ' + UNSEEN;
    if (p._t !== txt) { p.textContent = txt; p._t = txt; }
  }

  // ---------------------------------------------------------------- disegno
  // d: la risposta di /api/parcel (o null mentre arriva, o { ok: false } se non c'è); o.aid: l'agente scelto
  function draw(d, o) {
    if (!P.box) return;
    const w = where(), k = w.sid + '|' + w.aid;
    if (k !== P.key) { P.key = k; P.sel = null; P.focus = null; P.bars = null; closeText(); P.blocks = { key: '', list: null, err: false, loading: false }; }
    // ogni 2 s arriva una risposta nuova, quasi sempre uguale: la linea si ridisegna solo se i pacchi sono cambiati
    if (d !== P.data) {
      const last = d && d.calls && d.calls[d.calls.length - 1];
      const dk = d && d.ok ? [d.calls.length, last && last.n, last && last.total, last && last.output, d.calls[0] && d.calls[0].n, d.model, JSON.stringify(d.fixed && d.fixed.changes)].join('|') : String(d && d.ok);
      P.data = d;
      if (dk !== P.dataK) { P.dataK = dk; P.dataN++; }
    }
    const msg = !o || o.aid === 'all' ? tr('Scegli un singolo agente: ogni agente spedisce i suoi pacchi.')
      : !d ? tr('Carico i pacchi…')
      : !d.ok ? tr('I pacchi di questo agente non sono disponibili.')
      : !d.calls || !d.calls.length ? tr('Ancora nessuna chiamata a Claude per questo agente.') : '';
    P.box.classList.toggle('pk-empty', !!msg);
    const cv = P.box.querySelector('.wm-ptl canvas');
    if (msg) {
      const s = 'msg|' + msg + '|' + cv.clientWidth + 'x' + cv.clientHeight;
      if (P.drawSig !== s) {
        P.drawSig = s; P.openKey = ''; P.heavyKey = ''; P.bars = null;
        const { ctx, w: cw, h: ch } = P.api.fitCanvas(cv);
        ctx.fillStyle = PAL.tint.bg; ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = C.lgrey; ctx.font = '20px VT, monospace'; ctx.textAlign = 'left'; ctx.fillText(msg, 12, 24);
        // la frase di C8, a capo dove serve
        ctx.fillStyle = C.lav; ctx.font = '16px VT, monospace';
        let line = '', y = 48;
        for (const word of UNSEEN.split(' ')) {
          if (line && ctx.measureText(line + ' ' + word).width > cw - 24) { ctx.fillText(line, 12, y); y += 18; line = word; } else line = line ? line + ' ' + word : word;
        }
        if (line) ctx.fillText(line, 12, y);
        P.box.querySelector('.pk-body').innerHTML = ''; P.box.querySelector('.pk-hbody').innerHTML = '';
        P.box.querySelector('.pk-which').textContent = '';
        P.box.querySelector('.wm-ptl .wm-tip').hidden = true;
      }
      P.api.stats('');
      return;
    }
    drawLine(d);
    drawOpen(d);
    drawHeavy(d);
    drawLegend(d);
    const comp = d.calls.filter(c => c.compact).length, pg = d.page || {};
    const part = pg.total > d.calls.length ? ' · ' + tr('chiamate {a}–{b} di {t}', { a: d.calls[0].n, b: d.calls[d.calls.length - 1].n, t: pg.total }) : '';
    P.api.stats(trn('{n} chiamata', '{n} chiamate', d.calls.length) + ' · ' + trn('{n} compattazione', '{n} compattazioni', comp) +
      (d.fixed ? ' · ' + tr('parte fissa {f}', { f: tok(d.fixed.tokens) }) + ' Δ' : '') + part);
  }
  // quello che cambia il disegno senza dati nuovi: il mouse, la chiamata aperta, i blocchi arrivati
  function sig() { return (P.hover ? P.hover.n + ',' + Math.round(P.hover.x) + ',' + Math.round(P.hover.y) : '-') + '|' + P.sel + '|' + P.seq; }

  window.PlatypusParcel = { mount, draw, sig };
})();
