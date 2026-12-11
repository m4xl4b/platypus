// Libro della bottega: le lezioni di un progetto, dedotte dai fatti (esiti, ripetizioni, correzioni).
// Si apre con openBottega(sid, lessonId) dal tabellone del piano, dal Nonno, o con openBottega(null, null, {key})
// dalla scheda BOTTEGA dell'atrio.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const LOCALE = (window.AO_I18N && AO_I18N.locale) || 'it-IT';
  const day = t => new Date(t).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
  const when = t => new Date(t).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const LEVEL = { lesson: [tr('LEZIONE'), 'ok'], observation: [tr('OSSERVAZIONE'), ''] };

  const B = { open: false, q: null, focus: null, data: null, showObs: false, showIgnored: false, timer: null, sig: '', md: null, tab: 'lessons', fb: null, fbAt: 0, hist: null, histTable: false, find: { kind: 'file', q: '', err: false, res: null, busy: false } };
  // scheda FEEDBACK: i nomi brevi delle funzioni e dei modi (i messaggi partono dagli hook, vedi le opzioni)
  const FEATURE = {
    sessionLessons: tr('Lezioni a inizio sessione'), elder: tr('Il Nonno'), loop: tr('Giro in tondo'),
    stale: tr('File cambiato da un altro'), claims: tr('Affermazioni senza prove'), drift: tr('Ritorno al compito'), fear: tr('La paura'), guard: tr('L\'interruzione'),
    contextDiet: tr('Dieta del contesto'), // 2.19
  };
  // gli esiti (vedi src/core/outcomes.js): etichette oneste, sono indizi
  const OUTCOME = { helped: tr('PROBABILMENTE UTILE'), ignored: tr('IGNORATO'), unclear: tr('NON SI PUÒ DIRE') };
  // perché la sezione non si può scrivere nel CLAUDE.md (allora resta solo "Copia")
  const WHY_NOT = {
    demo: tr('È la demo: il progetto non esiste davvero.'), cowork: tr('Sessione Cowork: i suoi file non sono su questo computer.'),
    missing: tr('La cartella del progetto non si trova su questo computer.'), notdir: tr('La cartella del progetto non si trova su questo computer.'),
    readonly: tr('Il file o la cartella sono in sola lettura.'), symlink: tr('CLAUDE.md è un collegamento a un altro file: non lo tocco.'),
    notfile: tr('CLAUDE.md non è un file normale.'), empty: tr('Non ci sono ancora lezioni da passare.'),
    changed: tr('Le lezioni sono cambiate dopo l\'anteprima: riaprila e controlla.'),
  };
  // quello che la pulizia ha tolto dalla sezione (2.18, SEC-PI-2): caratteri che non si vedono e lezioni con un nome non sicuro
  const mdCleaned = md => [md.hidden > 0 ? trn('{n} carattere nascosto tolto', '{n} caratteri nascosti tolti', md.hidden) : '',
    md.skipped > 0 ? trn('{n} lezione lasciata fuori: il suo nome non è sicuro', '{n} lezioni lasciate fuori: il loro nome non è sicuro', md.skipped) : ''].filter(Boolean).join(' · ');
  // e i valori cambiati o lasciati fuori, uno per riga, con il perché (2.18, SEC-MD-2): prima di scrivere si vede che cosa è stato toccato
  function mdChange(c) {
    const text = String(c.text || '');
    if (c.what === 'name') return tr('Nel titolo il nome del progetto è scritto senza simboli (era «{text}»).', { text });
    if (c.what === 'cut') return tr('Accorciato: «{text}»', { text });
    if (c.what === 'long') return tr('Lasciata fuori «{text}»: la riga è troppo lunga', { text });
    const why = {
      hidden: tr('ha caratteri nascosti'), space: tr('ha un a capo o spazi insoliti'), backtick: tr('ha un accento grave'),
      import: tr('ha una «@» seguita da un percorso'), comment: tr('ha un commento HTML'), long: tr('è troppo lunga'),
    }[c.why] || tr('non è sicura');
    return tr('Lasciata fuori «{text}»: {why}', { text, why });
  }
  function el() { return $('#bottega'); }

  window.openBottega = function (sid, lessonId, opts = {}) {
    B.open = true; B.focus = lessonId || null; B.sig = ''; B.scrolled = false; B.md = null;
    B.tab = ['lessons', 'feedback', 'history', 'fear', 'experiments'].includes(opts.tab) ? opts.tab : 'lessons'; B.xp = null; B.fb = null; B.fbAt = 0; B.hist = null; B.histTable = false; B.find = { kind: 'file', q: '', err: false, res: null, busy: false };
    B.q = sid ? { sid } : opts.key ? { key: opts.key } : null;
    if (!B.q) return;
    el().hidden = false;
    el().innerHTML = `<p class="dim">${esc(tr('Carico il libro…'))}</p>`;
    load();
    clearInterval(B.timer);
    B.timer = setInterval(() => {
      if (!B.open) return;
      if (B.data && B.data.learning && B.data.learning.running) load();
      else if (B.tab === 'feedback' && Date.now() - B.fbAt > 5000) loadFeedback(); // il registro cresce mentre gli agenti lavorano
    }, 1500);
  };
  window.closeBottega = function () { B.open = false; clearInterval(B.timer); const e = el(); if (e) e.hidden = true; };
  window.bottegaOpen = () => B.open;

  async function load() {
    try {
      const d = await (await apiFetch('/api/bottega?' + new URLSearchParams(B.q))).json();
      if (d && d.ok) { B.data = d; render(); if (B.tab === 'feedback') loadFeedback(); if (B.tab === 'history' && !B.hist) loadHistory(); if (!B.xp) loadXp(); }
      else el().innerHTML = panelHead(`<h3>${esc(tr('LIBRO DELLA BOTTEGA'))}</h3>`) + `<p>${esc(tr('Nessun libro per questo progetto, per ora: nasce da solo quando l\'ufficio segue una sua sessione. Avvia claude in quella cartella e torna qui.'))}</p>`, bindClose();
    } catch {}
  }
  // il registro dei messaggi agli agenti di questo progetto, mandati e in ombra
  async function loadFeedback() {
    B.fbAt = Date.now();
    try {
      const d = await (await apiFetch('/api/feedback/log?' + new URLSearchParams(B.q))).json();
      B.fb = d && d.ok ? d.entries : [];
    } catch { B.fb = B.fb || []; }
    try { const x = await (await apiFetch('/api/feedback/experiment?' + new URLSearchParams(B.q))).json(); B.exp = x && x.ok ? x : null; } catch { B.exp = null; }
    if (B.open && B.data) render();
  }
  function feedbackHtml() {
    if (!B.fb) return `<p class="dim">${esc(tr('Carico il registro…'))}</p>`;
    if (!B.fb.length) return `<p class="dim">${esc(tr('Ancora nessun messaggio per questo progetto. Le funzioni di feedback si accendono dalle opzioni, una per una.'))}</p>`;
    return B.fb.map(e => {
      const late = e.outcome === 'late', sh = e.mode === 'shadow';
      const [lab, cls] = late ? [tr('IN RITARDO'), 'off'] : sh ? [tr('IN OMBRA'), ''] : [tr('MANDATO'), 'ok'];
      return `<div class="lesson fbrow${sh ? ' sh' : ''}">` +
        `<div class="lt"><b class="${cls}">${esc(lab)}</b> <span class="w">${esc(when(e.t))}</span> <span class="ag">${esc(e.name || (e.agent === 'main' ? 'CLAUDE' : e.agent))}</span> ${esc(FEATURE[e.feature] || e.feature)}</div>` +
        `<div class="ftx">${esc(e.text)}</div>` +
        (e.sent ? `<div class="ld" title="${esc(tr('Il testo arrivato all\'agente: i messaggi partono sempre in inglese.'))}">${esc(tr('In inglese: {text}', { text: e.sent }))}</div>` : '') +
        (late ? `<div class="ld">${esc(tr('La risposta è arrivata oltre il tempo massimo: non è stata mandata.'))}</div>`
          : `<div class="oc ${esc(e.outcome || 'wait')}"><b>${esc(OUTCOME[e.outcome] || tr('IN ATTESA'))}</b> ${esc(e.why || (e.outcome ? '' : tr('si decide dai prossimi passi dell\'agente')))}</div>`) +
        '</div>';
    }).join('');
  }
  // per ogni funzione: i mandati accanto a quelli in ombra, che sono il termine di paragone
  // l'esperimento (S11): i due gruppi a confronto, solo con numeri e solo quando ce ne sono abbastanza
  function experimentHtml(only) {
    const x = B.exp;
    if (!x || !x.all) return '';
    const pct = v => (v * 100).toFixed(0) + '%', num = v => (Math.round(v * 10) / 10).toFixed(1), sgn = (v, f) => (v > 0 ? '+' : v < 0 ? '−' : '') + f(Math.abs(v));
    const line = (r, scope) => {
      if (!r) return '';
      if (!r.enough) return tr('{scope}: dati insufficienti (n = {a} con i messaggi, {b} senza; ne servono almeno {min} per gruppo)', { scope, a: r.n.on, b: r.n.shadow, min: x.minN });
      const q = r.result;
      return r.kind === 'messages'
        ? tr('{scope}: probabilmente utili {a} con i messaggi (n = {na}) contro {b} senza (n = {nb}); differenza {d} (al 95% tra {lo} e {hi})',
          { scope, a: pct(q.p1), na: r.n.on, b: pct(q.p2), nb: r.n.shadow, d: sgn(q.diff * 100, v => v.toFixed(0)) + ' pt', lo: sgn(q.lo * 100, v => v.toFixed(0)), hi: sgn(q.hi * 100, v => v.toFixed(0)) })
        : tr('{scope}: errori ogni 100 azioni {a} con le lezioni (n = {na} sessioni) contro {b} senza (n = {nb}); differenza {d} (al 95% tra {lo} e {hi})',
          { scope, a: num(q.m1), na: r.n.on, b: num(q.m2), nb: r.n.shadow, d: sgn(q.diff, num), lo: sgn(q.lo, num), hi: sgn(q.hi, num) });
    };
    const rows = x.all.map((all, i) => {
      if (only && all.feature !== only) return '';
      const proj = x.project && x.project[i], on = x.modes && x.modes[all.feature] === 'experiment';
      const any = (r) => r && (r.n.on + r.n.shadow > 0);
      if (!on && !any(all)) return '';
      return `<div><b>${esc(FEATURE[all.feature] || all.feature)}</b>${on ? '' : ` <span class="dim">${esc(tr('(esperimento spento)'))}</span>`}` +
        (proj ? `<br>${esc(line(proj, tr('questo progetto')))}` : '') +
        // se tutti i casi vengono da questo progetto, la seconda riga ripeterebbe la prima
        (proj && JSON.stringify(proj.n) === JSON.stringify(all.n) ? '' : `<br>${esc(line(all, tr('tutti i progetti')))}`) + '</div>';
    }).filter(Boolean);
    if (!rows.length) return '';
    return `<div class="fbsum fbexp"><div><b>${esc(tr('ESPERIMENTO'))}</b>${x.demo ? ` <span class="dim">${esc(tr('(dati finti della demo)'))}</span>` : ''}</div>${rows.join('')}` +
      `<p class="dim">${esc(tr('Ogni sessione finisce a caso nel gruppo con i messaggi o in quello senza: i due gruppi lavorano negli stessi giorni e con gli stessi modelli. Una differenza il cui intervallo comprende lo zero non dice niente.'))}</p></div>`;
  }
  function feedbackSummary() {
    const by = new Map();
    for (const e of B.fb || []) {
      if (e.outcome === 'late') continue;
      const f = by.get(e.feature) || { on: [0, 0, 0], shadow: [0, 0, 0] }; // [in tutto, giudicati, probabilmente utili]
      const c = e.mode === 'on' ? f.on : f.shadow;
      c[0]++; if (e.outcome === 'helped' || e.outcome === 'ignored') { c[1]++; if (e.outcome === 'helped') c[2]++; }
      by.set(e.feature, f);
    }
    if (!by.size) return '';
    const part = (c, sent) => !c[0] ? '' : (sent ? trn('{n} mandato', '{n} mandati', c[0]) : trn('{n} in ombra', '{n} in ombra', c[0])) +
      (c[1] ? ' · ' + tr('probabilmente utili {h} su {j}', { h: c[2], j: c[1] }) : '');
    return `<div class="fbsum">${[...by].map(([f, x]) => `<div><b>${esc(FEATURE[f] || f)}</b> ${esc([part(x.on, true), part(x.shadow, false)].filter(Boolean).join('  |  '))}</div>`).join('')}` +
      `<p class="dim">${esc(tr('Esiti dedotti dai passi successivi dell\'agente: indizi, non prove. Quelli in ombra dicono che cosa fanno gli agenti quando nessuno li avvisa: è il termine di paragone.'))}</p></div>`;
  }
  async function post(path, body) {
    try { return await (await apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...B.q, ...body }) })).json(); } catch { return { ok: false }; }
  }
  function bindClose() { const x = el().querySelector('.x'); if (x) x.onclick = closeBottega; }

  function tabsHtml() {
    const tab = (k, label) => `<button data-tab="${k}" class="${B.tab === k ? 'on' : ''}">${esc(label)}</button>`;
    return `<div class="tabs">${tab('lessons', tr('LEZIONI'))}${tab('fear', tr('PAURE'))}${tab('feedback', tr('FEEDBACK'))}${tab('history', tr('STORIA'))}${tab('experiments', B.xp && B.xp.list ? tr('ESPERIMENTI · {n}', { n: B.xp.list.length }) : tr('ESPERIMENTI'))}</div>`;
  }
  function bindTabs() {
    for (const b of el().querySelectorAll('[data-tab]')) b.onclick = () => {
      if (B.tab === b.dataset.tab) return;
      B.tab = b.dataset.tab; B.md = null;
      render();
      if (B.tab === 'feedback') loadFeedback();
      if (B.tab === 'history') loadHistory();
      if (B.tab === 'fear') loadFear();
      if (B.tab === 'experiments') loadXp();
    };
  }

  // ---- scheda ESPERIMENTI (2.21, K8): gli esperimenti con corse in questo progetto, per data dell'ultima corsa (mai per
  // esito, regola 4.2 dello statistico). Qui si leggono; si creano e si cambiano da ESPERIMENTI nell'archivio. Lo stato di
  // ogni variante contro il controllo e la frase dell'esito principale vengono dal motore (K6), niente di nuovo
  async function loadXp() {
    const at = Date.now();
    let list = null, none = 0;
    try {
      const d = await (await apiFetch('/api/experiments')).json();
      if (d && d.ok) {
        const key = B.data && B.data.key;
        const mine = d.experiments.filter(x => d.runs.some(r => r.experiment === x.id && r.project === key));
        mine.sort((a, b) => (b.last || 0) - (a.last || 0) || (a.id < b.id ? -1 : 1));
        none = d.experiments.filter(x => !x.runs).length;
        const res = await Promise.all(mine.slice(0, 20).map(x => apiFetch('/api/experiments?id=' + encodeURIComponent(x.id)).then(r => r.json()).catch(() => null)));
        list = mine.slice(0, 20).map((x, i) => ({ x, r: res[i] && res[i].ok ? res[i].result : null }));
      }
    } catch {}
    B.xp = list ? { at, list, none } : { at, error: true };
    if (B.open && B.data) { B.sig = ''; render(); }
  }
  function xpCard({ x, r }) {
    const LN = { prompt: tr('PROMPT'), context: tr('CONTESTO'), harness: tr('HARNESS'), loop: tr('LOOP') };
    const vars = x.variants.map(v => v.name + ' ' + (v.control ? tr('controllo') : tr('cambia {layer}', { layer: LN[v.layer] || v.layer }))).join(', ');
    const runs = trn('{n} corsa', '{n} corse', x.runs, { n: x.runs }) + ' (' + x.variants.map(v => v.runs).join(' · ') + ')';
    const cmps = r ? r.comparisons : [];
    const badges = cmps.map(c => `<b class="xb" title="${esc(c.title)}">${esc(c.name)}: ${esc(c.badge ? c.badge.text : '')}</b>`).join(' ');
    const prim = cmps.map(c => { const p = c.rows.find(y => y.primary) || c.rows[0]; return p ? (cmps.length > 1 ? c.name + ': ' : '') + p.text : ''; }).filter(Boolean);
    const next = x.variants.find(v => v.id === x.next);
    const few = cmps.some(c => c.badge && c.badge.state === 'few') || !cmps.length;
    // il nome prima, gli stati delle varianti sotto (uno per riga se non stanno insieme): a 560 px il nome non si spezza tra le etichette
    return `<div class="lesson xp"><div class="lt">${esc(x.name)}</div>${badges ? `<div class="xbs">${badges}</div>` : ''}` +
      `<div class="ld">${esc(vars)} · ${esc(runs)}${x.last ? ' · ' + esc(tr('ultima corsa {d}', { d: day(x.last) })) : ''}</div>` +
      prim.map(t => `<div class="ftx">${esc(t)}</div>`).join('') +
      (few && next ? `<div class="ld">${esc(tr('Prossima corsa consigliata: {v}, con il marcatore', { v: next.name }))} <code>${esc(next.marker)}</code></div>` : '') +
      (!r ? `<div class="ld">${esc(tr('I risultati non si sono potuti leggere adesso.'))}</div>` : '') +
      `<div class="la"><button data-xshow="${esc(x.id)}">${esc(tr('APRI I RISULTATI'))}</button></div></div>`;
  }
  function renderXp() {
    const d = B.data, x = B.xp;
    const body = !x ? `<p class="dim">${esc(tr('Carico gli esperimenti…'))}</p>`
      : x.error ? `<p class="dim">${esc(tr('Gli esperimenti non si possono leggere adesso.'))}</p>`
      : x.list.length ? x.list.map(xpCard).join('')
      : `<p>${esc(tr('Nessun esperimento con corse in questo progetto. Un esperimento è lo stesso compito ripetuto con varianti che cambiano un livello solo. Crealo da ESPERIMENTI nell\'archivio; poi, a ogni corsa, scrivi da solo su una riga della prima richiesta il marcatore della variante, per esempio {example}, oppure usa ESPERIMENTO sulla bacheca della sessione.', { example: '[platypus-exp: mio-esperimento / B]' }))}</p><div class="la"><button data-xopen="1">${esc(tr('APRI ESPERIMENTI'))}</button></div>`;
    const none = x && x.none ? `<p class="dim">${esc(trn('{n} esperimento senza corse, per ora: lo trovi in ESPERIMENTI nell\'archivio.', '{n} esperimenti senza corse, per ora: li trovi in ESPERIMENTI nell\'archivio.', x.none, { n: x.none }))}</p>` : '';
    el().innerHTML = panelHead(`<h3>${esc(tr('LIBRO DELLA BOTTEGA'))} · ${esc(d.name)}</h3>`) + tabsHtml() +
      `<p class="honest">${esc(tr('Gli esperimenti con corse in questo progetto, dall\'ultima corsa. Qui si leggono; si creano e si cambiano da ESPERIMENTI nell\'archivio.'))}</p>` +
      `<div class="list xps">${body}${none}</div>`;
    bindClose(); bindTabs();
    for (const b of el().querySelectorAll('[data-xshow]')) b.onclick = () => { if (window.openExperiments) openExperiments({ show: b.dataset.xshow }); };
    for (const b of el().querySelectorAll('[data-xopen]')) b.onclick = () => { if (window.openExperiments) openExperiments(); };
  }

  // ---- scheda STORIA (S12): come vanno le sessioni del progetto, settimana per settimana
  const HIST = () => [
    ['loops', tr('Giri in tondo')], ['stuck', tr('Fasi bloccate')], ['surprises', tr('Sorprese')], ['flaky', tr('Comandi instabili')],
    ['claims', tr('Affermazioni senza prove')], ['stale', tr('Memorie non aggiornate')], ['lessons', tr('Lezioni del Libro mandate agli agenti')], ['cost', tr('Costo')],
    ['risky_actions', tr('Azioni rischiose')], ['missed_fears', tr('Paure mancate')], ['scars', tr('Cicatrici')], // la paura (2.14)
    // il pacco (2.19, C9): quote in percentuale dell'input delle chiamate, affitto in token, compattazioni per ora di lavoro
    ['fixed_share', tr('Parte fissa nel pacco')], ['tool_results_share', tr('Risultati degli strumenti nel pacco')], ['context_rent', tr('Affitto del contesto')],
    ['compactions_per_hour', tr('Compattazioni per ora di lavoro')], ['prompt_share', tr('Le tue parole nel pacco')],
  ];
  const PCT = new Set(['fixed_share', 'tool_results_share', 'prompt_share']);
  const fmt = (m, v) => (v == null ? '—' : m === 'cost' ? aoMoney(v, 2)
    : PCT.has(m) ? (v < 1 ? (Math.round(v * 100) / 100).toFixed(2) : (Math.round(v * 10) / 10).toFixed(1)) + '%' // le tue parole stanno spesso sotto l'1%
      : m === 'context_rent' ? (v >= 1e6 ? (v / 1e6).toFixed(1) + ' M' : v >= 1e3 ? Math.round(v / 1e3) + ' k' : String(Math.round(v)))
        : (Math.round(v * 10) / 10).toFixed(1));
  const nSes = n => trn('{n} sessione', '{n} sessioni', n); // «1 sessione», non «1 sessioni» (UI-I18N-3)
  async function loadHistory() {
    try { const x = await (await apiFetch('/api/history?metric=all&' + new URLSearchParams(B.q))).json(); B.hist = { ...x, at: Date.now() }; }
    catch { B.hist = { ok: false, at: Date.now() }; }
    if (B.open && B.data && B.tab === 'history') render();
  }
  // la lettura in una frase: le ultime 4 settimane contro le 4 prima, sempre con le sessioni dietro
  function reading(m, t) {
    if (!t) return '';
    const a = fmt(m, t.recent.perSession), b = fmt(m, t.before.perSession);
    if (t.verdict === 'not-enough') return tr('dati insufficienti: {a} nelle ultime 4 settimane, {b} nelle 4 prima (ne servono {min} per parte)', { a: nSes(t.recent.sessions), b: nSes(t.before.sessions), min: t.min });
    const base = { a, b, n: nSes(t.recent.sessions), m: nSes(t.before.sessions) };
    const s = t.verdict === 'fewer' ? tr('meno di un mese fa: {a} a sessione ({n}) contro {b} ({m})', base)
      : t.verdict === 'more' ? tr('più di un mese fa: {a} a sessione ({n}) contro {b} ({m})', base)
        : tr('più o meno come un mese fa: {a} a sessione ({n}) contro {b} ({m})', base);
    return s + (t.better === true ? ' · ' + tr('meglio') : t.better === false ? ' · ' + tr('peggio') : '');
  }
  // una linea per metrica: la media per sessione di ogni settimana; una settimana senza sessioni interrompe la linea
  const SW = 220, SH = 36, SP = 5;
  function spark(m, buckets) {
    const vals = buckets.map(b => b.perSession), max = Math.max(...vals.filter(v => v != null), 0) || 1;
    const step = (SW - 2 * SP) / Math.max(1, vals.length - 1), x = i => SP + i * step, y = v => SH - SP - (v / max) * (SH - 2 * SP);
    let d = '', pen = false, last = -1;
    vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; last = i; });
    // una settimana isolata tra due vuote è un punto, non una linea
    const dots = vals.map((v, i) => (v != null && (vals[i - 1] == null) && (vals[i + 1] == null) && i !== last ? `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.5" class="sp-dot"/>` : '')).join('');
    return `<svg class="spark" viewBox="0 0 ${SW} ${SH}" width="${SW}" height="${SH}" data-m="${m}" role="img" aria-label="${esc(tr('andamento settimanale'))}">` +
      `<line x1="${SP}" y1="${SH - SP}" x2="${SW - SP}" y2="${SH - SP}" class="sp-base"/>` +
      (d ? `<path d="${d}" class="sp-line"/>` : '') + dots +
      (last >= 0 ? `<circle cx="${x(last).toFixed(1)}" cy="${y(vals[last]).toFixed(1)}" r="4" class="sp-end"/>` : '') +
      `<line x1="0" y1="0" x2="0" y2="${SH}" class="sp-cross" visibility="hidden"/></svg>`;
  }
  function historyBody() {
    const h = B.hist;
    if (!h) return `<p class="dim">${esc(tr('Carico lo storico…'))}</p>`;
    if (h.demo && !h.metrics) return `<p class="dim">${esc(tr('Libro della demo: la demo non scrive niente nello storico.'))}</p>`;
    if (!h.ok) return `<p class="dim">${esc(tr('Non riesco a leggere lo storico.'))}</p>`;
    const M = h.metrics;
    // dalla prima settimana con sessioni (sempre almeno 8): un progetto giovane non resta schiacciato in fondo alla linea
    const first = M.loops.buckets.findIndex(b => b.sessions > 0);
    const from = first < 0 ? 0 : Math.max(0, Math.min(first, M.loops.buckets.length - 8));
    B.histFrom = from;
    const cut = m => M[m].buckets.slice(from), weeks = cut('loops');
    const total = weeks.reduce((a, b) => a + b.sessions, 0);
    if (!total) return `<p class="dim">${esc(tr('Ancora nessuna sessione di questo progetto nello storico. Si riempie da solo mentre l\'ufficio è aperto: lavora con claude in questa cartella e torna tra qualche sessione.'))}</p>`;
    if (B.histTable) {
      const cols = HIST();
      return `<table class="htable"><thead><tr><th>${esc(tr('Settimana'))}</th><th>${esc(tr('Sessioni'))}</th>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>` +
        weeks.map((w, i) => ({ w, i })).reverse().map(({ w, i }) => `<tr><td>${esc(day(w.start))}</td><td>${w.sessions}</td>${cols.map(([m]) => `<td>${esc(fmt(m, cut(m)[i].perSession))}</td>`).join('')}</tr>`).join('') +
        `</tbody></table>`;
    }
    const rows = HIST().map(([m, label]) => `<div class="hrow"><div><b>${esc(label)}</b><br><span class="dim">${esc(reading(m, M[m].trend))}</span></div>${spark(m, cut(m))}</div>`).join('');
    const f = M.feedback.buckets.reduce((a, b) => { for (const k of Object.keys(a)) a[k] += b[k]; return a; }, { on: 0, shadow: 0, judgedOn: 0, helpedOn: 0, judgedShadow: 0, helpedShadow: 0 });
    const fb = f.on + f.shadow ? `<p class="dim">${esc(tr('Messaggi agli agenti in queste settimane: {on} mandati (probabilmente utili {h1} su {j1}), {sh} in ombra ({h2} su {j2}). Il confronto vero è nell\'esperimento, scheda FEEDBACK.', { on: f.on, h1: f.helpedOn, j1: f.judgedOn, sh: f.shadow, h2: f.helpedShadow, j2: f.judgedShadow }))}</p>` : '';
    const demoNote = h.demo ? `<p class="dim">${esc(tr('Storico finto della demo: tre mesi inventati, non vengono da nessuna sessione vera.'))}</p>` : '';
    return demoNote + rows + fb;
  }
  // la ricerca nei passi salvati (S12b): un file, un comando o un errore, dal più recente
  const ACTION = () => ({ read: tr('legge'), edit: tr('modifica'), search: tr('cerca'), web: tr('web'), run: tr('lancia'), verify: tr('verifica'), look: tr('guarda'), delegate: tr('delega'), tool: tr('strumento'), other: tr('altro') });
  function findHtml() {
    const f = B.find, opt = (v, l) => `<option value="${v}" ${f.kind === v ? 'selected' : ''}>${esc(l)}</option>`;
    const r = f.res;
    let res = '';
    if (f.busy) res = `<p class="dim">${esc(tr('Cerco…'))}</p>`;
    else if (r && !r.ok) res = `<p class="dim">${esc(r.error || tr('Non riesco a cercare.'))}</p>`;
    else if (r) {
      const A = ACTION();
      res = `<p class="dim">${esc(r.results.length ? trn('{n} passo trovato', '{n} passi trovati', r.results.length) : tr('Nessun passo trovato.'))}` +
        (r.partial ? ' ' + esc(tr('Ricerca parziale: guardati i {n} passi più recenti.', { n: r.scanned })) : '') + '</p>' +
        r.results.map(x => `<div class="hfound"><span class="dim">${esc(when(x.t))}</span> · ${esc(x.agent === 'main' ? 'CLAUDE' : x.agent)} · ${esc(A[x.action] || x.action)} <b>${esc(String(x.target || '').replace(/^cmd:/, ''))}</b>` +
          (x.cmd ? ` <span class="dim">(${esc(x.cmd)})</span>` : '') + ` · <span class="${x.outcome === 'error' ? 'bad' : 'ok'}">${esc(x.outcome === 'error' ? tr('fallito') : tr('riuscito'))}</span>` +
          (x.err ? `<br><span class="dim">${esc(x.err)}</span>` : '') +
          ` <button data-replay="${esc(x.session)}" data-at="${x.t}">${esc(tr('REPLAY'))}</button></div>`).join('');
    }
    return `<div class="hfind"><select data-h="kind">${opt('file', tr('File'))}${opt('command', tr('Comando'))}${opt('error', tr('Errore'))}</select>` +
      `<input type="text" data-h="q" maxlength="200" value="${esc(f.q)}" placeholder="${esc(tr('es. login.ts, npm test, TypeError'))}">` +
      `<label class="chk"><input type="checkbox" data-h="err" ${f.err ? 'checked' : ''}> ${esc(tr('solo falliti'))}</label>` +
      `<button data-do="hfind">${esc(tr('CERCA'))}</button></div>` + (res ? `<div class="hres">${res}</div>` : '');
  }
  async function runFind() {
    const f = B.find;
    if (!f.q.trim()) return;
    f.busy = true; render();
    try {
      const qs = new URLSearchParams({ ...B.q, [f.kind]: f.q.trim(), limit: '50', ...(f.err ? { outcome: 'error' } : {}) });
      const r = await (await apiFetch('/api/history/search?' + qs)).json();
      f.res = { ...r, at: Date.now() };
    } catch { f.res = { ok: false, at: Date.now() }; }
    f.busy = false; render();
  }

  // ---- scheda PAURE (2.14, R9): le azioni rischiose del progetto negli ultimi 90 giorni, le cicatrici, il messaggio "fear"
  const LV = () => ({ 1: tr('ATTENZIONE'), 2: tr('PERICOLO'), 3: tr('IRREVERSIBILE') });
  async function loadFear() {
    try { const x = await (await apiFetch('/api/fear?' + new URLSearchParams(B.q))).json(); B.fear = x && x.ok ? { ...x, at: Date.now() } : { error: true, at: Date.now() }; } catch { B.fear = { error: true, at: Date.now() }; }
    if (!B.exp) { try { const x = await (await apiFetch('/api/feedback/experiment?' + new URLSearchParams(B.q))).json(); B.exp = x && x.ok ? x : null; } catch {} }
    if (B.open && B.data && B.tab === 'fear') { B.sig = ''; render(); }
  }
  // l'interruzione (la guardia, R8): per progetto, spenta / automatica / sempre
  const GUARD = () => ({
    off: [tr('SPENTA'), tr('Platypus avvisa soltanto: la paura nell\'ufficio e, se è accesa nelle opzioni, il messaggio all\'agente. Nessuna azione viene fermata.')],
    auto: [tr('AUTOMATICA'), tr('Platypus stima se c\'è qualcuno che può rispondere: una sessione interattiva (riga di comando, app, IDE, Cowork) con un tuo messaggio negli ultimi 30 minuti, e non un sottoagente in background. Se sì, prima di un\'azione irreversibile senza prudenza Claude Code ti chiede conferma; se no, lascia passare e avvisa soltanto, e nel registro resta che avrebbe chiesto. È una stima: può sbagliare in tutti e due i sensi.')],
    on: [tr('SEMPRE'), tr('Prima di ogni azione irreversibile senza prudenza Claude Code ti chiede conferma. Attenzione: in una sessione dove nessuno può rispondere (claude -p negli script, agenti in background) la domanda diventa un rifiuto automatico e l\'azione non parte.')],
  });
  function guardHtml(f) {
    const g = GUARD(), cur = f.guard || 'off';
    if (f.demo) return '';
    const hooks = f.hooks || {};
    const warn = cur === 'off' ? '' : !hooks.feedback ? tr('Gli hook di feedback non sono installati: senza, l\'interruzione non arriva a Claude Code. Si installano dalle opzioni (FEEDBACK AGLI AGENTI).')
      : hooks.outdated ? tr('Gli hook di feedback sono di una versione precedente, senza PreToolUse: l\'interruzione non arriva a Claude Code. Toglili e installali di nuovo dalle opzioni.') : '';
    return `<h4>${esc(tr('INTERRUZIONE'))}</h4>` +
      `<p>${esc(tr('Solo per le azioni irreversibili (livello 3) fatte senza abbastanza prudenza, e mai per le regole normali qui. Non risponde mai «no» al posto tuo e non cambia mai il comando: toglie l\'approvazione automatica e ti fa decidere.'))}</p>` +
      `<div class="seg">${['off', 'auto', 'on'].map(m => `<button data-guard="${m}" class="${cur === m ? 'on' : ''}">${esc(g[m][0])}</button>`).join('')}</div>` +
      `<p class="dim">${esc(g[cur][1])}</p>` + (warn ? `<p class="warn">${esc(warn)}</p>` : '');
  }
  function fearBody() {
    const f = B.fear, d = B.data, lv = LV();
    if (!f) return `<p class="dim">${esc(tr('Carico le azioni rischiose…'))}</p>`;
    if (f.error) return `<p class="dim">${esc(tr('Lo storico non risponde: le azioni rischiose non si possono leggere adesso.'))}</p>`;
    const scars = d.lessons.filter(l => l.kind === 'scar' && !l.ignored);
    const levels = [3, 2, 1].map(k => `<span class="lv lv${k}">${esc(lv[k])} <b>${f.levels[k] || 0}</b></span>`).join(' ');
    const acc = new Set((f.accepted || []).map(a => a.id));
    const accBtn = r => (r.level >= 2 ? `<button data-accept="${esc(r.id)}" class="${acc.has(r.id) ? 'on' : ''}" title="${esc(acc.has(r.id) ? tr('Torna a considerarla rischiosa in questo progetto') : tr('In questo progetto è normale: la guardia e il messaggio della paura tacciono per questa regola'))}">${esc(acc.has(r.id) ? tr('ANNULLA') : tr('NORMALE QUI'))}</button>` : '');
    const rules = f.rules.length ? `<table class="frules"><thead><tr><th>${esc(tr('REGOLA'))}</th><th>${esc(tr('VOLTE'))}</th><th>${esc(tr('SENZA PRUDENZA'))}</th><th>${esc(tr('DANNI'))}</th><th></th></tr></thead><tbody>` +
      f.rules.map(r => `<tr><td><span class="lv lv${r.level}">${esc(lv[r.level])}</span> ${esc(r.text)} <code>${esc(r.shape || '')}</code>${acc.has(r.id) ? ' <span class="dim">' + esc(tr('(normale qui)')) + '</span>' : ''}</td><td class="n">${r.count}</td><td class="n">${r.missed}</td><td class="n">${r.damage}</td><td>${accBtn(r)}</td></tr>`).join('') + '</tbody></table>'
      : `<p class="dim">${esc(tr('Nessuna azione rischiosa negli ultimi {n} giorni.', { n: f.days }))}</p>`;
    const scarList = scars.length ? scars.map(l => `<div class="lesson"><div class="lt"><b class="${l.level === 'lesson' ? 'ok' : ''}">${esc(l.level === 'lesson' ? tr('LEZIONE') : tr('OSSERVAZIONE'))}</b> ${esc(l.title)}</div><div class="ld">${esc(l.detail)}</div></div>`).join('')
      : `<p class="dim">${esc(tr('Nessuna cicatrice: nessun danno visto dopo un\'azione rischiosa.'))}</p>`;
    const recent = f.recent.length ? `<ul class="ev">${f.recent.map(r => `<li><span class="w">${esc(when(r.t))}</span> <span class="ag">${esc(r.name || (r.agent === 'main' ? 'Claude' : r.agent))}</span> <span class="lv lv${r.level}">${esc(lv[r.level])}</span> <code>${esc(r.shape || '')}</code>${r.target ? ' → ' + esc(r.target) : ''} · ${esc(r.missed ? tr('senza prudenza') : tr('con prudenza'))}${r.outcome === 'damage' ? ' · <b class="dmg">' + esc(tr('DANNO')) + '</b>' : ''}</li>`).join('')}</ul>` : '';
    return `<div class="fbsum"><div><b>${esc(tr('ULTIMI {n} GIORNI', { n: f.days }))}</b>${f.demo ? ` <span class="dim">${esc(tr('(dati finti della demo)'))}</span>` : ''}</div>` +
      `<div>${levels}</div><div>${esc(tr('{t} azioni rischiose, {m} senza abbastanza prudenza (paure mancate), {d} con un danno visto dopo.', { t: f.total, m: f.missed, d: f.damage }))}</div></div>` +
      guardHtml(f) +
      `<h4>${esc(tr('PER REGOLA'))}</h4>${rules}` +
      `<h4>${esc(tr('CICATRICI'))}</h4>${scarList}` +
      `<h4>${esc(tr('IL MESSAGGIO ALL\'AGENTE'))}</h4>${experimentHtml('fear') || `<p class="dim">${esc(tr('La paura detta all\'agente prima dell\'azione (opzioni, feedback agli agenti): nessun dato ancora. In ombra si registra senza dire niente; in esperimento i due gruppi si confrontano qui, con gli intervalli.'))}</p>`}` +
      `<h4>${esc(tr('REGOLE ACCETTATE'))}</h4>` + ((f.accepted || []).length ? `<ul class="ev">${f.accepted.map(a => `<li><span class="lv lv${a.level}">${esc(lv[a.level])}</span> ${esc(a.text)} <code>${esc(a.shape || '')}</code> <span class="w">${esc(when(a.t))}</span> <button data-accept="${esc(a.id)}" class="on">${esc(tr('ANNULLA'))}</button></li>`).join('')}</ul>`
        : `<p class="dim">${esc(tr('Nessuna: con «NORMALE QUI» nella tabella dici che in questo progetto una regola è normale (per esempio «qui terraform apply è normale»). La guardia e il messaggio della paura tacciono per lei; si annulla quando vuoi.'))}</p>`) +
      (recent ? `<h4>${esc(tr('LE ULTIME'))}</h4>${recent}` : '');
  }
  function renderFear() {
    const d = B.data;
    el().innerHTML = panelHead(`<h3>${esc(tr('LIBRO DELLA BOTTEGA'))} · ${esc(d.name)}</h3>`) + tabsHtml() +
      `<p class="honest">${esc(tr('Le azioni difficili da disfare che gli agenti di questo progetto hanno fatto, con o senza prudenza, e i danni visti dopo. Platypus non è una protezione: riconosce schemi noti e può non vedere quello che non conosce. Ogni giudizio è probabile.'))}</p>` +
      `<div class="list fear">${fearBody()}</div>`;
    bindClose(); bindTabs();
    const e = el();
    for (const b of e.querySelectorAll('[data-guard]')) b.onclick = async () => {
      const mode = b.dataset.guard;
      if (mode === 'on' && !confirm(tr('Interruzione SEMPRE: in una sessione dove nessuno può rispondere (script con claude -p, agenti in background) un\'azione irreversibile senza prudenza non partirà. Confermi?'))) return;
      const r = await post('/api/bottega', { action: 'guard', mode });
      if (r && r.ok) { B.fear = { ...B.fear, guard: r.guard }; B.sig = ''; render(); if (window.toast) toast(tr('Interruzione: {mode}', { mode: GUARD()[r.guard][0] }), true); }
      else if (window.toast) toast(tr('Non sono riuscito a cambiare l\'interruzione'), false);
    };
    for (const b of e.querySelectorAll('[data-accept]')) b.onclick = async () => {
      const on = !b.classList.contains('on');
      const r = await post('/api/bottega', { action: on ? 'accept' : 'unaccept', rule: b.dataset.accept });
      if (r && r.ok) loadFear(); else if (window.toast) toast(tr('Non sono riuscito a cambiare la regola'), false);
    };
    if (!B.fear || Date.now() - B.fear.at > 10000) loadFear();
  }
  function renderHistory() {
    const d = B.data;
    el().innerHTML = panelHead(`<h3>${esc(tr('LIBRO DELLA BOTTEGA'))} · ${esc(d.name)}</h3>`) + tabsHtml() +
      `<p class="honest">${esc(tr('Come vanno le sessioni di questo progetto nelle ultime 26 settimane: ogni linea è la media per sessione, settimana per settimana. La frase accanto confronta le ultime 4 settimane con le 4 prima.'))}</p>` +
      (B.hist && B.hist.ok && B.hist.metrics ? `<div class="bar"><button data-do="histtable">${esc(B.histTable ? tr('LINEE') : tr('NUMERI'))}</button></div>` : '') +
      `<div class="list hist">${B.hist && B.hist.ok && B.hist.metrics ? findHtml() : ''}${historyBody()}</div><div class="htip" hidden></div>`;
    bindClose(); bindTabs();
    const e = el(), tip = e.querySelector('.htip');
    // la ricerca: i campi restano come li hai lasciati; Invio cerca
    const fk = e.querySelector('[data-h=kind]'), fq = e.querySelector('[data-h=q]'), fe = e.querySelector('[data-h=err]'), fb = e.querySelector('[data-do=hfind]');
    if (fk) {
      fk.onchange = () => { B.find.kind = fk.value; };
      fq.oninput = () => { B.find.q = fq.value; };
      fq.onkeydown = ev => { if (ev.key === 'Enter') runFind(); };
      fe.onchange = () => { B.find.err = fe.checked; };
      fb.onclick = runFind;
    }
    for (const b of e.querySelectorAll('[data-replay]')) b.onclick = async () => {
      const r = await post('/api/replay', { action: 'start', key: b.dataset.replay, at: Number(b.dataset.at) });
      if (r && r.ok) { closeBottega(); if (window.goTo) goTo('replay'); }
      else if (window.toast) toast((r && r.error) || tr('Sessione non trovata'), false);
    };
    const tg = e.querySelector('[data-do=histtable]');
    if (tg) tg.onclick = () => { B.histTable = !B.histTable; B.sig = ''; render(); };
    // al passaggio del mouse: la settimana, il valore per sessione e quante sessioni
    for (const svg of e.querySelectorAll('svg.spark')) {
      const m = svg.dataset.m, bk = B.hist.metrics[m].buckets.slice(B.histFrom || 0), cross = svg.querySelector('.sp-cross');
      svg.onmousemove = ev => {
        const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * (SW / r.width);
        const i = Math.max(0, Math.min(bk.length - 1, Math.round((px - SP) / ((SW - 2 * SP) / Math.max(1, bk.length - 1)))));
        const b = bk[i], cx = SP + i * ((SW - 2 * SP) / Math.max(1, bk.length - 1));
        cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
        tip.textContent = b.sessions ? tr('settimana del {d}: {v} a sessione ({n})', { d: day(b.start), v: fmt(m, b.perSession), n: nSes(b.sessions) }) : tr('settimana del {d}: nessuna sessione', { d: day(b.start) });
        const er = e.getBoundingClientRect();
        tip.style.left = Math.min(er.width - 230, ev.clientX - er.left + 12) + 'px'; tip.style.top = (ev.clientY - er.top + 14) + 'px';
        tip.hidden = false;
      };
      svg.onmouseleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
    }
  }

  function render() {
    const d = B.data;
    const fbTab = B.tab === 'feedback';
    const sig = JSON.stringify([B.xp && B.xp.at, B.fear && B.fear.at, B.hist && B.hist.at, B.histTable, B.find.res && B.find.res.at, B.find.busy, d.lessons.map(l => [l.id, l.count, l.pinned, l.ignored, l.level]), d.learning, B.showObs, B.showIgnored, B.focus, B.md, d.mute, B.tab, B.fb && [B.fb.length, B.fb[0] && B.fb[0].id, B.fb.map(e => e.outcome).join()]]);
    if (sig === B.sig) return;
    B.sig = sig;
    if (B.tab === 'history') return renderHistory();
    if (B.tab === 'fear') return renderFear();
    if (B.tab === 'experiments') return renderXp();
    const live = window.sessions ? new Set(sessions().filter(s => !s.demo).map(s => s.id)) : new Set();
    const isDemo = window.sessions && sessions().some(s => s.demo && s.cwd === d.cwd);
    const lessons = d.lessons.filter(l => !l.ignored && l.level === 'lesson');
    const obs = d.lessons.filter(l => !l.ignored && l.level !== 'lesson');
    const ign = d.lessons.filter(l => l.ignored);
    const card = l => {
      const [lab, cls] = l.pinned ? [tr('FISSATA'), 'pin'] : l.ignored ? [tr('IGNORATA'), 'off'] : LEVEL[l.level] || LEVEL.observation;
      const period = l.first && l.last ? (day(l.first) === day(l.last) ? tr('il {a}', { a: day(l.first) }) : tr('dal {a} al {b}', { a: day(l.first), b: day(l.last) })) : '';
      const ev = l.evidence.map(e => `<li><span class="w">${esc(when(e.t))}</span> <span class="ag">${esc(e.agent || '')}</span> ${esc(e.excerpt || '')}` +
        (!isDemo && e.sid && !live.has(e.sid) ? ` <button data-replay="${esc(e.sid)}" data-at="${e.t}" title="${esc(tr('Rivedi la sessione da questo momento'))}">${esc(tr('REPLAY'))}</button>` : '') + '</li>').join('');
      return `<div class="lesson ${l.id === B.focus ? 'focus' : ''}" data-id="${esc(l.id)}">` +
        `<div class="lt"><b class="${cls}">${esc(lab)}</b> ${esc(l.title)}</div>` +
        `<div class="ld">${esc(l.detail)}${period ? ' · ' + esc(period) : ''}</div>` +
        (ev ? `<ul class="ev">${ev}</ul>` : '') +
        `<div class="la"><button data-act="pin">${esc(l.pinned ? tr('NON FISSARE') : tr('FISSA'))}</button>` +
        `<button data-act="${l.ignored ? 'unignore' : 'ignore'}">${esc(l.ignored ? tr('RIPRISTINA') : tr('IGNORA'))}</button>` +
        `<button data-act="forget" class="danger">${esc(tr('DIMENTICA'))}</button></div></div>`;
    };
    const lj = d.learning;
    const learn = lj && lj.running ? `<span class="prog">${esc(tr('Leggo l\'archivio: {a} di {b}…', { a: lj.done, b: lj.total }))}</span>`
      : `<button data-do="learn" title="${esc(tr('Rilegge le sessioni passate di questo progetto (non quelle aperte) e ne ricava le lezioni'))}">${esc(tr('IMPARA DALL\'ARCHIVIO'))}</button>` +
        (lj ? ` <span class="dim">${esc(lj.error ? tr('Finito, con un errore: {e}', { e: lj.error }) : trn('{n} caso nuovo', '{n} casi nuovi', lj.cases))}</span>` : '');
    el().innerHTML = panelHead(`<h3>${esc(tr('LIBRO DELLA BOTTEGA'))} · ${esc(d.name)}</h3>`) +
      tabsHtml() +
      (fbTab
        ? `<p class="honest">${esc(tr('Quello che Platypus ha detto agli agenti di questo progetto, o avrebbe detto («in ombra»). I messaggi partono in inglese: qui li leggi nella lingua dell\'ufficio.'))}</p>`
        : `<p class="honest">${esc(tr('Lezioni dedotte dai fatti (esiti, ripetizioni, correzioni) delle sessioni di questo progetto: indizi, non regole certe.'))}</p>`) +
      (fbTab ? '' : `<div class="bar">${isDemo ? `<span class="dim">${esc(tr('Libro della demo: lezioni finte.'))}</span>` : learn}<span class="dim">${esc(trn('{n} sessione letta dall\'archivio', '{n} sessioni lette dall\'archivio', d.learnedSessions || 0))}</span>` +
      `<button data-do="md" title="${esc(tr('Prepara una sezione per il CLAUDE.md del progetto con le lezioni fissate e le più forti'))}">${esc(tr('PROPONI PER CLAUDE.MD'))}</button></div>`) +
      (isDemo ? '' : `<label class="mute" title="${esc(tr('Vale per le funzioni di feedback delle opzioni: con questa spunta Platypus non manda né registra messaggi per gli agenti di questo progetto.'))}"><input type="checkbox" data-do="mute" ${d.mute ? 'checked' : ''}> ${esc(tr('Non parlare agli agenti di questo progetto'))}</label>` +
        `<button data-do="forgetproject" class="danger forgetproject" title="${esc(tr('Toglie dallo storico tutto quello che riguarda questo progetto. Chiede conferma.'))}">${esc(tr('DIMENTICA QUESTO PROGETTO…'))}</button>`) +
      (fbTab ? `<div class="list">${experimentHtml()}${feedbackSummary()}${feedbackHtml()}</div>` : '') +
      (fbTab ? '' : (B.md ? `<div class="md"><div class="mh">${esc(tr('ANTEPRIMA'))} <span class="dim">${esc(B.md.path)}</span></div>` +
        (B.md.markdown ? `<pre>${esc(B.md.markdown)}</pre>` : `<p class="dim">${esc(WHY_NOT.empty)}</p>`) +
        (mdCleaned(B.md) ? `<p class="dim">${esc(mdCleaned(B.md))}</p>` : '') +
        (Array.isArray(B.md.changes) ? B.md.changes.map(c => `<p class="dim">${esc(mdChange(c))}</p>`).join('') : '') +
        `<div class="la"><button data-do="copy" ${B.md.markdown ? '' : 'disabled'}>${esc(tr('COPIA'))}</button>` +
        `<button data-do="write" ${B.md.writable ? '' : 'disabled'} title="${esc(B.md.writable ? tr('Scrive la sezione tra i marcatori di Platypus, dopo aver salvato una copia del file') : (WHY_NOT[B.md.reason] || B.md.reason))}">${esc(tr('AGGIUNGI A CLAUDE.MD'))}</button>` +
        `<button data-do="mdclose">${esc(tr('CHIUDI'))}</button></div>` +
        (!B.md.writable && B.md.markdown ? `<p class="dim">${esc(tr('Solo «Copia»: {why}', { why: WHY_NOT[B.md.reason] || B.md.reason }))}</p>` : '') + '</div>' : '') +
      `<div class="list">` +
      (lessons.length ? lessons.map(card).join('') : `<p class="dim">${esc(tr('Ancora nessuna lezione: servono più casi, in più sessioni. Per non aspettare premi «IMPARA DALL\'ARCHIVIO» qui sopra: rilegge le sessioni passate del progetto.'))}</p>`) +
      (obs.length ? `<button class="tog" data-tog="obs">${esc((B.showObs ? '▾ ' : '▸ ') + trn('{n} osservazione (un caso solo o peso basso)', '{n} osservazioni (un caso solo o peso basso)', obs.length))}</button>` + (B.showObs ? obs.map(card).join('') : '') : '') +
      (ign.length ? `<button class="tog" data-tog="ign">${esc((B.showIgnored ? '▾ ' : '▸ ') + trn('{n} ignorata', '{n} ignorate', ign.length))}</button>` + (B.showIgnored ? ign.map(card).join('') : '') : '') +
      `</div>`);
    bindClose();
    const e = el();
    bindTabs();
    for (const b of e.querySelectorAll('[data-act]')) b.onclick = async () => {
      const id = b.closest('.lesson').dataset.id, action = b.dataset.act;
      if (action === 'forget' && !confirm(tr('Dimenticare questa lezione? Se i fatti si ripetono, il libro la imparerà di nuovo.'))) return;
      await post('/api/bottega', { action, id });
      load();
    };
    for (const b of e.querySelectorAll('[data-tog]')) b.onclick = () => { if (b.dataset.tog === 'obs') B.showObs = !B.showObs; else B.showIgnored = !B.showIgnored; render(); };
    for (const b of e.querySelectorAll('[data-replay]')) b.onclick = async () => {
      const r = await post('/api/replay', { action: 'start', key: b.dataset.replay, at: Number(b.dataset.at) });
      if (r && r.ok) { closeBottega(); if (window.goTo) goTo('replay'); }
      else if (window.toast) toast((r && r.error) || tr('Sessione non trovata'), false);
    };
    // tutto il progetto, dallo storico: con la stessa conferma della sezione ARCHIVIO delle opzioni
    const fp = e.querySelector('[data-do=forgetproject]');
    if (fp) fp.onclick = async () => {
      let info = null;
      try { info = await (await apiFetch('/api/store')).json(); } catch {}
      const ask = window.storeForgetConfirm ? storeForgetConfirm(d.name, info) : tr('Dimenticare il progetto «{name}»?', { name: d.name });
      if (!confirm(ask)) return;
      const r = await post('/api/store', { action: 'forget', confirm: true });
      if (window.toast) toast(r && r.ok ? tr('Progetto dimenticato: {n} documenti tolti', { n: r.documents }) : tr('Non sono riuscito a dimenticare il progetto'), !!(r && r.ok));
      if (r && r.ok) closeBottega(); else load(); // il Libro non c'è più
    };
    const mute = e.querySelector('[data-do=mute]');
    if (mute) mute.onchange = async () => { await post('/api/bottega', { action: mute.checked ? 'mute' : 'unmute' }); load(); };
    // CLAUDE.md: anteprima, copia, e scrittura solo dopo una conferma che mostra il percorso
    const mdBtn = e.querySelector('[data-do=md]');
    if (mdBtn) mdBtn.onclick = async () => {
      try { const r = await (await apiFetch('/api/bottega/claudemd?' + new URLSearchParams(B.q))).json(); if (r && r.ok) { B.md = r; render(); } } catch {}
    };
    const mc = e.querySelector('[data-do=mdclose]');
    if (mc) mc.onclick = () => { B.md = null; render(); };
    const cp = e.querySelector('[data-do=copy]');
    if (cp) cp.onclick = async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(B.md.markdown); ok = true; } catch {
        const ta = document.createElement('textarea'); ta.value = B.md.markdown; document.body.appendChild(ta); ta.select();
        try { ok = document.execCommand('copy'); } catch {} ta.remove();
      }
      if (window.toast) toast(ok ? tr('Sezione copiata negli appunti') : tr('Non riesco a copiare: selezionala a mano'), ok);
    };
    const wr = e.querySelector('[data-do=write]');
    if (wr) wr.onclick = async () => {
      if (!confirm(tr('Scrivere la sezione nel file {path}? Il resto del file resta com\'è e prima ne salvo una copia ({backup}).', { path: B.md.path, backup: 'CLAUDE.md.platypus-backup' }))) return;
      const r = await post('/api/bottega/claudemd', { confirm: true, sha256: B.md.sha256 }); // si scrive solo il testo visto qui
      if (window.toast) toast(r.ok ? (r.mode === 'replace' ? tr('Sezione aggiornata in {path}', { path: r.path }) : tr('Sezione aggiunta in {path}', { path: r.path })) : tr('Non ho scritto nulla: {why}', { why: WHY_NOT[r.reason || r.error] || r.reason || r.error || '?' }), !!r.ok);
      if (r.ok) { B.md = null; render(); }
    };
    const lb = e.querySelector('[data-do=learn]');
    if (lb) lb.onclick = async () => {
      const r = await post('/api/bottega/learn', {});
      if (!r.ok && window.toast) toast(r.reason || tr('Non riesco a leggere l\'archivio.'), false);
      load();
    };
    if (B.focus && !B.scrolled) { const f = e.querySelector('.lesson.focus'); if (f) { f.scrollIntoView({ block: 'center' }); B.scrolled = true; } }
  }
})();
