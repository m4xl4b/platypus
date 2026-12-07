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
  const CATS = ['fixed', 'memory', 'summary', 'history-text', 'history-thinking', 'tool-calls', 'tool-results', 'reminders', 'hook-context', 'platypus', 'agent-mail', 'your-prompt'];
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
    'agent-mail': { name: tr('messaggi di altri agenti'), col: C.green, help: tr('i messaggi dei compagni di un team, degli altri agenti e delle altre sessioni: non li hai scritti tu') },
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
    // 2.19.1 (K5–K6): il testo spedito davvero, letto dalla richiesta registrata nel transcript
    exact: { sign: '≡', name: tr('esatto: il testo spedito davvero; i token sono stimati dai caratteri e riportati al totale misurato'), cls: 'x' },
  };
  // perché una chiamata non ha la divisione esatta: i codici del motore (wire.js) non arrivano mai a chi legge
  const WHY = {
    'no-request': tr('la richiesta di questa chiamata non è nel transcript'),
    'missing-base': tr('una parte della richiesta sta in un file che non c\'è più'),
    'missing-messages': tr('alcuni messaggi di questa richiesta non sono in nessun file qui'),
    'missing-shape': tr('il prompt di sistema e gli strumenti di questa richiesta mancano'),
    'too-big': tr('i file da cercare sono troppo grandi per leggerli adesso'),
  };
  const whyText = code => WHY[code] || tr('la richiesta esatta di questa chiamata non si ricostruisce');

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
    fx: new Set(), // le parti aperte della parte fissa (2.19.6): 'fx', 'fx:sys', 'fx:sys:1', 'fx:tools', 'fx:g:<gruppo>', 'fx:list', 'fx:chg'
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
  const labelOf = (c, cat) => (c && c.labels && c.labels[cat]) || (cat === 'fixed' ? 'derived' : 'estimated');
  const sumIn = c => CATS.reduce((a, k) => a + ((c.input && c.input[k]) || 0), 0);
  const money = v => (window.aoMoney ? aoMoney(v, v > 0 && v < 0.1 ? 3 : 2) : String(v));
  const NF0 = new Intl.NumberFormat(LOCALE);
  const numT = (n, how) => num(n, how) + ' ' + esc(tr('token')); // un numero di token che dice la sua unità
  // la sessione passa da un giorno all'altro? (dalla prima chiamata, anche fuori pagina, all'ultima)
  const spansDays = d => { const a = d.start || (d.calls[0] && d.calls[0].t), b = d.calls.length && d.calls[d.calls.length - 1].t; return a > 0 && b > 0 && dayOf(a) !== dayOf(b); };
  // i nomi dei blocchi: le etichette del motore che sono chiavi (prompt, summary, nested_memory…) non arrivano mai a chi
  // legge; restano quelle scritte per le persone, come "Read session.ts"
  const ATTACH_NAME = {
    nested_memory: tr('CLAUDE.md di una cartella'), memory: tr('memoria'), instructions: tr('istruzioni'),
    hook_additional_context: tr('contesto di un hook'), hook_blocking_error: tr('errore di un hook'), hook_stopped_continuation: tr('stop di un hook'),
    queued_command: tr('prompt in coda'), skill_listing: tr('elenco delle skill'), agent_listing_delta: tr('elenco degli agenti'),
    deferred_tools_delta: tr('elenco degli strumenti'), mcp_instructions_delta: tr('istruzioni dei server MCP'),
    image: tr('immagine'), document: tr('documento'), attachment: tr('allegato'), prompt: tr('il tuo prompt'), text: tr('testo'), thinking: tr('ragionamento'),
  };
  function blockName(b) {
    const ct = CAT[b.cat] || REST, l = b.label == null ? '' : String(b.label);
    if (!l || l === b.cat || CAT[l]) return (CAT[l] || ct).name;
    if (ATTACH_NAME[l]) return ATTACH_NAME[l];
    if (/^[a-z]+(?:[_-][a-z]+)+$/.test(l)) return ct.name; // un'altra chiave del motore: il nome della categoria
    return l;
  }

  // ---------------------------------------------------------------- l'asse del tempo (K1 di docs/plans/2.19.1-parcel-clarity.md)
  // Funzioni pure, senza canvas: le prova scripts/unit-parcel-view.js (in una vm, da window.PlatypusParcel.axis).
  // Le barre stanno per indice (una larghezza per chiamata) e il tempo sta sotto, come etichette: le chiamate arrivano a
  // raffiche di secondi separate da pause di minuti o di ore, e su una scala vera del tempo le raffiche diventerebbero
  // un'unica striscia e le pause il grosso del grafico. Una pausa lunga diventa invece un'interruzione dell'asse, con la
  // sua durata scritta dentro.
  // La soglia è la durata solita della cache dei prompt: dopo una pausa più lunga la chiamata dopo riscrive la cache.
  const PAUSE_MS = 5 * 60000;
  const dayOf = t => new Date(t).toDateString();
  // un orario con la data quando serve: se non è di oggi, o se la sessione passa da un giorno all'altro (multi)
  function whenOf(t, multi, now = Date.now()) { return t > 0 ? fmtTime(t, multi || dayOf(t) !== dayOf(now)) : ''; }
  function fmtTime(t, withDate) {
    const d = new Date(t), hm = d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
    return withDate ? d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }) + ' ' + hm : hm;
  }
  // una durata leggibile: 42 min, 1 h 5 min, 2 g 3 h
  function dur(ms) {
    const m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return tr('{n} min', { n: m });
    if (m < 1440) return m % 60 ? tr('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 }) : tr('{h} h', { h: m / 60 });
    return tr('{d} g {h} h', { d: Math.floor(m / 1440), h: Math.floor((m % 1440) / 60) });
  }
  // le pause: { i: la chiamata dopo la pausa, ms } dove fra due chiamate con un orario passano almeno min ms
  function pausesOf(calls, min = PAUSE_MS) {
    const out = [];
    for (let i = 1; i < calls.length; i++) {
      const a = calls[i - 1].t, b = calls[i].t;
      if (a > 0 && b > 0 && b - a >= min) out.push({ i, ms: b - a });
    }
    return out;
  }
  // dove sta ogni barra, in px da sinistra (prima dello zoom): una larghezza uguale per chiamata, più uno spazio per pausa.
  // o.tail: il tempo dall'ultima chiamata a adesso (sessione in corso): se è una pausa, ha il suo spazio in fondo.
  // o.endW: posto per il segno di "adesso". Restituisce { x, bw, breaks: [{ i, ms, x0, x1 }], end }.
  function layout(calls, width, o = {}) {
    const n = calls.length, pauses = o.pauses || [], tail = o.tail >= (o.min || PAUSE_MS) ? o.tail : 0, endW = o.endW || 0;
    const nb = pauses.length + (tail ? 1 : 0);
    const gap = nb ? Math.max(0, Math.min(o.gap || 24, (width - endW) * 0.3 / nb)) : 0;
    const bw = Math.max(0.05, (width - endW - nb * gap) / Math.max(1, n));
    const x = new Array(n), breaks = [];
    let pos = 0, p = 0;
    for (let i = 0; i < n; i++) {
      if (p < pauses.length && pauses[p].i === i) { breaks.push({ i, ms: pauses[p].ms, x0: pos, x1: pos + gap }); pos += gap; p++; }
      x[i] = pos; pos += bw;
    }
    if (tail) { breaks.push({ i: n, ms: tail, x0: pos, x1: pos + gap }); pos += gap; }
    return { x, bw, breaks, end: pos };
  }
  // l'ultima barra che comincia prima di u (ricerca binaria su x crescenti); -1 se nessuna
  function idxAt(xs, u) {
    let lo = 0, hi = xs.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (xs[m] <= u) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }
  // etichette su una riga senza sovrapposizioni: prima le più importanti (pri), poi le altre dove c'è posto.
  // items: { x, w, pri, align: left|center|right, g? } (g: un gruppo, al più un'etichetta per gruppo). Restituisce le tenute, con l.
  function placeLabels(items, x0, x1, pad = 6) {
    const kept = [], groups = new Set();
    const order = items.map((it, k) => ({ ...it, k })).sort((a, b) => b.pri - a.pri || a.k - b.k);
    for (const it of order) {
      if (it.x < x0 - 0.5 || it.x > x1 + 0.5 || it.w > x1 - x0) continue;
      if (it.g != null && groups.has(it.g)) continue;
      const l0 = it.align === 'left' ? it.x : it.align === 'right' ? it.x - it.w : it.x - it.w / 2;
      const l = Math.max(x0, Math.min(x1 - it.w, l0));
      if (kept.some(o => l < o.l + o.w + pad && o.l < l + it.w + pad)) continue;
      it.l = l; kept.push(it);
      if (it.g != null) groups.add(it.g);
    }
    return kept.sort((a, b) => a.l - b.l);
  }
  // gli orari sotto le barre: l'inizio e la fine della sessione (o "adesso" quando è in corso), la prima chiamata dopo ogni
  // pausa e il primo orario di ogni giorno, poi tutti quelli che ci stanno, mai due volte lo stesso minuto.
  // xs: il centro di ogni barra sullo schermo; o: { x0, x1, pauses, live, nowX, first, last, w(s), fmt(t, conData), now }
  // la data compare anche sulla prima etichetta quando la sessione non è di oggi
  function timeTicks(calls, xs, o = {}) {
    const n = calls.length, after = new Set((o.pauses || []).map(p => p.i)), fmt = o.fmt || fmtTime, wOf = o.w || (s => s.length * 8);
    const timed = calls.filter(c => c.t > 0);
    const multi = timed.length > 1 && dayOf(timed[0].t) !== dayOf(timed[timed.length - 1].t);
    const x0 = o.x0 == null ? -Infinity : o.x0, x1 = o.x1 == null ? Infinity : o.x1;
    const items = [];
    let prevLab = '', prevDay = '';
    for (let i = 0; i < n; i++) {
      const t = calls[i].t;
      if (!(t > 0)) continue;
      const day = dayOf(t), newDay = multi && day !== prevDay;
      prevDay = day;
      const hm = fmt(t, (multi && (newDay || i === 0)) || (i === 0 && dayOf(t) !== dayOf(o.now || Date.now())));
      const same = hm === prevLab;
      prevLab = hm;
      if (xs[i] < x0 || xs[i] > x1) continue;
      let text = hm, pri = 1, kind = 'time', align = 'center';
      if (i === 0 && o.first !== false) { text = tr('inizio {t}', { t: hm }); pri = 5; kind = 'start'; align = 'left'; }
      else if (i === n - 1 && o.last !== false && !o.live) { text = tr('fine {t}', { t: hm }); pri = 5; kind = 'end'; align = 'right'; }
      else if (after.has(i) || newDay || i === n - 1) pri = 3;
      else if (same) continue;
      items.push({ x: xs[i], w: wOf(text), pri, align, i, t, text, kind });
    }
    if (o.live && o.nowX != null) { const text = tr('adesso'); items.push({ x: o.nowX, w: wOf(text), pri: 6, align: 'right', i: n, t: 0, text, kind: 'now' }); }
    return placeLabels(items, x0, x1);
  }
  // c'è un ritorno senza dettaglio (output misurato ma non diviso fra ragionamento, testo e strumenti)? Si disegna verde
  // pieno, e allora la legenda lo nomina (K8)
  const plainOut = c => (c.output || 0) > 0 && !OUTS.some(([k]) => ((c.out || {})[k] || 0) > 0);
  const hasPlainReturn = calls => calls.some(plainOut);
  // la sessione è in corso? lo dice worldmap.js quando lo sa; altrimenti: non è una registrazione e l'ultima chiamata è recente
  function isLive(d, w, now = Date.now()) {
    if (w && w.replay) return false;
    if (w && typeof w.live === 'boolean') return w.live;
    const pg = d.page || {}, last = d.calls[d.calls.length - 1];
    if (pg.total != null && pg.from + pg.count < pg.total) return false;
    return !!(last && last.t > 0 && now - last.t < 30 * 60000);
  }

  // ---------------------------------------------------------------- montaggio
  function mount(box, api) {
    P.box = box; P.api = api; esc = api.esc;
    P.drawSig = ''; P.openKey = ''; P.heavyKey = ''; P.hover = null;
    const keys = CATS.slice().reverse().map(k => `<span title="${esc(CAT[k].help)}"><i data-bg="${CAT[k].col}"></i>${esc(CAT[k].name)}</span>`).join('');
    box.innerHTML = `
      <div class="wm-ptl"><div class="wm-cap pk-cap">${esc(tr('IL PACCO DI OGNI CHIAMATA'))} <span class="dim pk-who"></span></div>
        <p class="pk-how" title="${esc(tr('Come si legge: ogni barra è una chiamata a Claude, sopra quanto parte e sotto quanto torna; cresce con la conversazione e cade a ogni compattazione. Clic su una barra per aprirla.'))}">${esc(tr('Come si legge: ogni barra è una chiamata a Claude, sopra quanto parte e sotto quanto torna; cresce con la conversazione e cade a ogni compattazione. Clic su una barra per aprirla.'))}</p>
        <canvas tabindex="0" aria-label="${esc(tr('Le chiamate a Claude, una barra ciascuna: frecce per scorrere, Fine per tornare all\'ultima'))}"></canvas><div class="wm-tip" hidden></div>
        <div class="pk-keys">${keys}<span title="${esc(REST.help)}"><i data-bg="${REST.col}"></i>${esc(REST.name)}</span><span class="pk-lim">${esc(tr('limite del contesto'))}</span><span class="pk-cmp">${esc(tr('compattazione'))}</span><span class="pk-pau">${esc(tr('pausa di oltre {n} min', { n: PAUSE_MS / 60000 }))}</span><span class="pk-chg">${esc(tr('parte fissa cambiata'))}</span><span class="pk-sel">${esc(tr('chiamata aperta'))}</span><span class="pk-out">${esc(tr('sotto, il ritorno: stessi colori, scala sua'))}</span><span class="pk-plain" hidden><i data-bg="${C.green}"></i>${esc(tr('ritorno senza dettaglio'))}</span></div></div>
      <div class="wm-pside">
        <div class="wm-popen"><div class="wm-cap">${esc(tr('PACCO APERTO'))} <span class="dim pk-which"></span></div><div class="pk-body"></div>
          <div class="pk-text" hidden><div class="pk-th"><span class="pk-tl"></span><button type="button" class="pk-tx">${esc(tr('CHIUDI'))}</button></div><pre></pre></div></div>
        <div class="wm-pheavy"><div class="wm-cap">${esc(tr('I PIÙ PESANTI'))} <span class="dim pk-hcap"></span></div><div class="pk-hbody"></div></div>
      </div>
      <p class="pk-legend"></p>`;
    applyDyn(box);
    const cv = box.querySelector('.wm-ptl canvas');
    cv.addEventListener('mousemove', ev => { const r = cv.getBoundingClientRect(); const x = ev.clientX - r.left, y = ev.clientY - r.top; const n = callAt(x); P.hover = { x, y, n, b: n == null ? breakAt(x) : null }; });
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
      const fx = ev.target.closest('[data-fx]');
      if (fx) { const k = fx.dataset.fx; if (P.fx.has(k)) P.fx.delete(k); else P.fx.add(k); P.seq++; return; }
      if (ev.target.closest('button.pk-live')) select(null);
    });
    box.querySelector('.pk-hbody').addEventListener('click', ev => {
      const r = ev.target.closest('[data-n]'); // solo le righe con una chiamata da aprire in questa pagina (open)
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
      const good = !!(d && d.ok);
      P.blocks = { key, list: good && Array.isArray(d.blocks) ? d.blocks.slice().sort((a, b) => (b.tokens || 0) - (a.tokens || 0)) : null, err: !good, loading: false,
        call: good && d.call && d.call.n === n ? d.call : null, exact: good ? d.exact || null : null, why: good ? d.exactWhy || null : null,
        fd: good ? d.fixedDetail || null : null };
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
    tl.textContent = (b ? blockName(b) + ' · ' : '') + tr('letto adesso dal transcript, non salvato');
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
  // la chiamata (o la pausa) sotto una x del grafico, secondo l'ultimo disegno
  function unitAt(x) { const g = P.bars; return g && x >= g.x0 && x <= g.x1 ? (x - g.z.x) / g.z.k - g.padL : null; }
  function callAt(x) {
    const g = P.bars, u = unitAt(x);
    if (u == null) return null;
    const i = idxAt(g.L.x, u);
    return i >= 0 && u < g.L.x[i] + Math.max(g.L.bw, 1 / g.z.k) ? g.calls[i].n : null;
  }
  function breakAt(x) {
    const g = P.bars, u = unitAt(x);
    if (u == null) return null;
    const k = g.L.breaks.findIndex(b => u >= b.x0 && u < b.x1);
    return k >= 0 ? k : null;
  }
  // un passo "tondo" per le righe orizzontali: al più cinque, e almeno 20 px fra una e l'altra
  function step(max, px) { for (const s of [1e3, 2e3, 5e3, 1e4, 2e4, 25e3, 5e4, 1e5, 2e5, 25e4, 5e5, 1e6]) if (max / s <= Math.min(5, px / 20)) return s; return 1e6; }
  const hoverSig = () => (P.hover ? (P.hover.n != null ? P.hover.n : 'b' + P.hover.b) + ',' + Math.round(P.hover.x) + ',' + Math.round(P.hover.y) : '-');

  function drawLine(d) {
    const cv = P.box.querySelector('.wm-ptl canvas');
    const z = P.api.zoomOf(), sel = shownN(), calls = d.calls, n = calls.length, last = calls[n - 1], pg = d.page || {};
    const live = isLive(d, where()), now = Date.now();
    // in diretta la pausa in fondo e "adesso" cambiano col tempo: un disegno al minuto basta
    const sig = [P.dataN, cv.clientWidth, cv.clientHeight, z.k, z.x, hoverSig(), sel, live ? Math.floor(now / 60000) : '-'].join('|');
    if (sig === P.drawSig) return;
    P.drawSig = sig;
    const { ctx, w, h } = P.api.fitCanvas(cv);
    ctx.fillStyle = PAL.tint.bg; ctx.fillRect(0, 0, w, h);
    ctx.font = '16px VT, monospace'; ctx.textBaseline = 'alphabetic';
    // dall'alto: la riga delle unità e delle compattazioni, le barre di quello che parte, l'asse del tempo, le barre di
    // quello che torna, la riga del ritorno
    const padL = 44, padR = 8, top = 18, axisH = 20, gap = 4, bottom = 16;
    const outH = Math.max(18, Math.round(h * 0.16));
    const inH = Math.max(20, h - top - axisH - gap - outH - bottom);
    const base = top + inH, outTop = base + axisH + gap, outBot = outTop + outH;
    const W = w - padL - padR;
    const lastPage = pg.total == null || pg.from + pg.count >= pg.total;
    let maxTot = 0, maxOut = 0;
    for (const c of calls) { maxTot = Math.max(maxTot, c.total || 0, sumIn(c)); maxOut = Math.max(maxOut, c.output || 0); }
    // il limite del contesto come la bolla (limitOf in worldmap.js): il modello dell'ultima chiamata e il massimo visto
    const model = d.model || (last && last.model);
    const lim = window.PlatypusModels ? PlatypusModels.contextLimit(model, maxTot) : (maxTot > 200000 ? 1000000 : 200000);
    // un limite molto più alto dei pacchi schiaccerebbe tutto in fondo: allora resta fuori scala, con una freccia
    const limIn = lim <= maxTot * 2.5;
    const yMax = Math.max(1, limIn ? Math.max(lim * 1.04, maxTot * 1.06) : maxTot * 1.12);
    const Y = v => base - v / yMax * inH;
    const pauses = pausesOf(calls);
    const L = layout(calls, W, { pauses, tail: live && last.t > 0 ? now - last.t : 0, endW: live ? 6 : 0 });
    const X = u => (padL + u) * z.k + z.x;
    const bwz = L.bw * z.k, wd = Math.max(1, bwz >= 4 ? bwz - 1 : bwz);
    P.bars = { calls, padL, L, z: { k: z.k, x: z.x }, x0: padL, x1: w - padR };
    const kp = P.box.querySelector('.pk-plain'), plain = hasPlainReturn(calls);
    if (kp && kp.hidden === plain) kp.hidden = !plain;
    // righe dei token
    const st = step(yMax, inH);
    ctx.strokeStyle = PAL.tint.raised; ctx.lineWidth = 1; ctx.fillStyle = C.lav; ctx.textAlign = 'right';
    for (let v = st; v < yMax; v += st) { const y = Math.round(Y(v)) + 0.5; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.fillText(tok(v), padL - 4, y + 4); }
    ctx.fillText('0', padL - 4, base + 4);
    ctx.save(); ctx.beginPath(); ctx.rect(padL, 0, W, h); ctx.clip();
    // le pause: l'asse si interrompe, con la durata scritta dentro (in verticale, se ci sta)
    for (const b of L.breaks) {
      const a = X(b.x0), e = X(b.x1);
      if (e < padL || a > w - padR || e - a < 1) continue;
      ctx.fillStyle = PAL.tint.panel; ctx.fillRect(Math.round(a), top, Math.max(1, Math.round(e - a)), outBot - top);
      const cx = Math.round((a + e) / 2);
      ctx.strokeStyle = C.lav; ctx.lineWidth = 1;
      for (const dx of [-3, 2]) { ctx.beginPath(); ctx.moveTo(cx + dx - 2, base + 6); ctx.lineTo(cx + dx + 2, base - 2); ctx.stroke(); }
      if (e - a >= 14) {
        const full = tr('pausa {d}', { d: dur(b.ms) }), short = dur(b.ms);
        const txt = ctx.measureText(full).width <= inH - 12 ? full : ctx.measureText(short).width <= inH - 12 ? short : '';
        if (txt) { ctx.save(); ctx.translate(cx + 5, base - 9); ctx.rotate(-Math.PI / 2); ctx.fillStyle = C.lgrey; ctx.textAlign = 'left'; ctx.fillText(txt, 0, 0); ctx.restore(); }
      }
    }
    // le barre: le categorie una sopra l'altra, in pixel interi (niente fessure fra una e l'altra)
    const i0 = Math.max(0, idxAt(L.x, -z.x / z.k - padL - L.bw)), i1 = Math.min(n - 1, idxAt(L.x, (w - z.x) / z.k - padL) + 1);
    for (let i = i0; i <= i1; i++) {
      const c = calls[i], x = Math.floor(X(L.x[i])), inp = c.input || {};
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
    // le compattazioni: il dente di sega che cade, con quanto pesava il pacco prima e quanto dopo
    ctx.setLineDash([3, 3]); ctx.strokeStyle = C.white; ctx.lineWidth = 1;
    const cmp = [];
    for (let i = i0; i <= i1; i++) {
      if (!calls[i].compact) continue;
      const x = Math.floor(X(L.x[i])) - 1.5;
      ctx.beginPath(); ctx.moveTo(x, top - 2); ctx.lineTo(x, base); ctx.stroke();
      const before = i > 0 ? calls[i - 1].total : 0, after = calls[i].total || 0;
      const full = before ? tr('compattazione {a} → {b}', { a: tok(before), b: tok(after) }) : tr('compattazione'), short = before ? tok(before) + '→' + tok(after) : '';
      cmp.push({ x: x + 3, w: ctx.measureText(full).width + 4, pri: 2, align: 'left', g: i, text: full });
      if (short) cmp.push({ x: x + 3, w: ctx.measureText(short).width + 4, pri: 1, align: 'left', g: i, text: short });
    }
    ctx.setLineDash([]);
    // la riga in alto: l'unità a sinistra (sempre), il limite fuori scala a destra, le compattazioni dove c'è posto
    const unitTxt = tr('↑ token che partono, per chiamata'), limTxt = tr('limite del contesto {n}', { n: tok(lim) });
    const row = [{ x: padL, w: ctx.measureText(unitTxt).width, pri: 9, align: 'left', text: unitTxt, col: C.lgrey }, ...cmp.map(c => ({ ...c, col: C.white }))];
    if (!limIn) row.push({ x: w - padR, w: ctx.measureText('↑ ' + limTxt).width + 4, pri: 8, align: 'right', text: '↑ ' + limTxt, col: C.red });
    ctx.textAlign = 'left';
    for (const it of placeLabels(row, padL, w - padR)) plate(ctx, it.text, it.l + 2, 13, it.col);
    // la parte fissa cambiata (un server MCP aggiunto, la memoria modificata): un segno sotto la barra
    const changed = new Set(((d.fixed && d.fixed.changes) || []).map(x => x.n));
    ctx.fillStyle = C.white;
    for (let i = i0; i <= i1; i++) if (changed.has(calls[i].n)) { const cx = Math.floor(X(L.x[i]) + wd / 2); ctx.beginPath(); ctx.moveTo(cx, base + 1); ctx.lineTo(cx + 4, base + 7); ctx.lineTo(cx - 4, base + 7); ctx.closePath(); ctx.fill(); }
    // l'asse del tempo: una tacca e un orario sotto le barre che ci stanno; l'inizio, la fine o "adesso"
    const xs = L.x.map(u => X(u) + wd / 2), endX = X(L.end);
    const ticks = timeTicks(calls, xs, { x0: padL, x1: w - padR, pauses, live, nowX: endX, first: !pg.from, last: lastPage, now, w: s => ctx.measureText(s).width });
    ctx.textAlign = 'left';
    for (const t of ticks) {
      const strong = t.kind === 'start' || t.kind === 'end' || t.kind === 'now';
      ctx.fillStyle = strong ? C.lgrey : C.lav;
      ctx.fillRect(Math.round(t.x), base, 1, strong ? 6 : 3);
      ctx.fillStyle = C.lgrey; ctx.fillText(t.text, Math.round(t.l), base + axisH - 3);
    }
    // l'inizio e la fine della sessione, in tutta l'altezza; "adesso" quando è in corso
    ctx.fillStyle = C.lgrey;
    if (!pg.from && xs.length) ctx.fillRect(Math.floor(X(L.x[0])) - 2, top, 1, outBot - top);
    if (live || lastPage) ctx.fillRect(Math.round(endX) + (live ? -1 : 1), top, 1, outBot - top);
    // la chiamata aperta e quella sotto il mouse
    const si = calls.findIndex(c => c.n === sel);
    if (si >= 0) { ctx.strokeStyle = C.white; ctx.lineWidth = 1; ctx.strokeRect(Math.floor(X(L.x[si])) - 1.5, top - 0.5, wd + 3, outBot - top + 1); }
    const hi = P.hover && P.hover.n != null ? calls.findIndex(c => c.n === P.hover.n) : -1;
    if (hi >= 0) { ctx.fillStyle = PAL.light.faint; ctx.fillRect(Math.floor(X(L.x[hi])) - 1, top, wd + 2, outBot - top); }
    ctx.restore();
    // il limite del contesto, come la bolla (fuori scala: in alto a destra, con la freccia)
    ctx.textAlign = 'left';
    if (limIn) {
      const y = Math.round(Y(lim)) + 0.5;
      ctx.strokeStyle = C.red; ctx.setLineDash([6, 3]); ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.setLineDash([]);
      plate(ctx, limTxt, padL + 4, y + 13, C.red); // sotto la linea: sopra c'è la riga delle unità
    }
    // la scala del ritorno
    ctx.fillStyle = C.green; ctx.textAlign = 'right';
    ctx.fillText(tok(maxOut), padL - 4, outTop + 10);
    ctx.textAlign = 'left'; ctx.fillStyle = C.lgrey;
    ctx.fillText(tr('↓ token che tornano, per chiamata (scala sua)'), padL, outBot + bottom - 2);
    // il numero dell'ultima chiamata visibile
    ctx.fillStyle = C.lav; ctx.textAlign = 'right';
    const lastVis = calls[Math.max(0, Math.min(n - 1, idxAt(L.x, (w - padR - z.x) / z.k - padL)))];
    if (lastVis) ctx.fillText('#' + lastVis.n, w - padR, outBot + bottom - 2);
    ctx.textAlign = 'left';
    tooltip(d, w, h, lim, L, pauses);
  }
  // una scritta su una targhetta scura: si legge anche sopra le barre e le compattazioni
  function plate(ctx, s, x, y, col) {
    const tw = ctx.measureText(s).width;
    ctx.fillStyle = PAL.tint.bg; ctx.fillRect(x - 2, y - 12, tw + 4, 15);
    ctx.fillStyle = col; ctx.fillText(s, x, y);
  }
  function tooltip(d, w, h, lim, L, pauses) {
    const tip = P.box.querySelector('.wm-ptl .wm-tip');
    const calls = d.calls, multi = spansDays(d), when = t => whenOf(t, multi);
    let html = '';
    if (P.hover && P.hover.n == null && P.hover.b != null && L.breaks[P.hover.b]) {
      // una pausa: quanto è durata, da quando a quando, e che cosa vuol dire per la cache
      const b = L.breaks[P.hover.b], a = calls[b.i - 1], e = calls[b.i];
      html = `<b>${esc(tr('pausa di {d}', { d: dur(b.ms) }))}</b> · ${esc(when(a && a.t))} → ${esc(e ? when(e.t) : tr('adesso'))}<br>` +
        esc(tr('La cache dei prompt dura di solito 5 minuti: dopo una pausa più lunga la chiamata successiva la scrive di nuovo, e scriverla costa più che leggerla.'));
    } else {
      const i = P.hover && P.hover.n != null ? calls.findIndex(x => x.n === P.hover.n) : -1, c = calls[i];
      if (!c) { tip.hidden = true; return; }
      const yp = (c.input && c.input['your-prompt']) || 0, pl = (c.input && c.input.platypus) || 0;
      const pz = pauses.find(p => p.i === i), before = i > 0 ? calls[i - 1].total : 0;
      html = `<b>${esc(tr('chiamata {n}', { n: c.n }))}</b>` + (c.t > 0 ? ' · ' + esc(tr('risposta: {t}', { t: when(c.t) })) : '') +
        (pz ? ' · ' + esc(tr('dopo una pausa di {d}', { d: dur(pz.ms) })) : '') +
        (c.compact ? ' · <span class="pk-c">' + esc(before ? tr('dopo una compattazione: {a} → {b}', { a: tok(before), b: tok(c.total) }) : tr('dopo una compattazione')) + '</span>' : '') + '<br>' +
        `${esc(tr('spedito'))} ${numT(c.total, 'measured')} · ${esc(pct(c.total, lim))} ${esc(tr('del limite'))}<br>` +
        `${esc(tr('il tuo prompt'))} ${num(yp, labelOf(c, 'your-prompt'))} (${esc(pct(yp, c.total))})` + (pl ? ` · ${esc(CAT.platypus.name)} ${num(pl, labelOf(c, 'platypus'))}` : '') + '<br>' +
        `${esc(tr('torna'))} ${numT(c.output, 'measured')}`;
    }
    if (tip._h !== html) { tip.innerHTML = html; tip._h = html; }
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(w - 240, P.hover.x + 12)) + 'px';
    tip.style.top = Math.max(0, Math.min(h - 90, P.hover.y + 12)) + 'px';
  }

  // ---------------------------------------------------------------- la parte fissa aperta (2.19.6)
  // Dalla chiamata aperta (fixedDetail): prompt di sistema per blocco e sezione, strumenti per gruppo e uno per uno (i
  // differiti a 0), elenchi spediti nei messaggi, e che cosa è cambiato rispetto alla chiamata prima. Titoli e nomi
  // arrivano dal motore solo qui, letti ora dalla forma della richiesta
  const kindName = k => (k === 'deferred_tools_delta' ? tr('nomi degli strumenti differiti') : k === 'listing' ? tr('elenco') : ATTACH_NAME[k] || k);
  const fxToggle = (key, open) => `<button type="button" class="pk-fxt" data-fx="${esc(key)}" aria-expanded="${open}">${open ? '▾' : '▸'}</button>`;
  const fxDelta = d => trn('{c} carattere', '{c} caratteri', Math.abs(d), { c: (d > 0 ? '+' : '−') + NF0.format(Math.abs(d)) });
  function fixedHtml(fd, tot) {
    const how = 'estimated';
    const row = (depth, label, v, { key = null, note = '', cls = '', title = '' } = {}) => {
      const open = key ? P.fx.has(key) : false;
      return `<div class="pk-r sub fx${depth}${cls ? ' ' + cls : ''}"${title ? ` title="${esc(title)}"` : ''}><i></i><span class="l">${key ? fxToggle(key, open) : ''}${esc(label)}${note ? ` <span class="dim">${esc(note)}</span>` : ''}</span><span class="v">${num(v, how)}</span><span class="p">${esc(pct(v, tot))}</span></div>`;
    };
    let h = '';
    // il prompt di sistema
    const sy = fd.system || { blocks: [] };
    h += row(1, tr('prompt di sistema'), sy.tokens, { key: 'fx:sys', note: trn('{n} blocco', '{n} blocchi', sy.blocks.length), title: tr('le istruzioni di Claude Code, in blocchi: viaggiano in ogni chiamata, quasi sempre lette dalla cache') });
    if (P.fx.has('fx:sys')) for (const b of sy.blocks) {
      const secs = b.sections || [], titled = secs.filter(x => x.title).length;
      const bk = 'fx:sys:' + b.i;
      h += row(2, tr('blocco {n}', { n: b.i + 1 }), b.tokens, { key: titled ? bk : null, note: titled ? trn('{n} sezione', '{n} sezioni', titled) : tr('senza titoli') });
      if (titled && P.fx.has(bk)) for (const x of secs) h += row(Math.min(5, 3 + Math.max(0, (x.level || 1) - 1)), x.title || tr('senza titolo'), x.tokens, { cls: x.title ? '' : 'off' });
    }
    // gli strumenti
    const tl = fd.tools || { groups: [] };
    const nT = tl.groups.reduce((s, g) => s + g.tools.length, 0);
    h += row(1, tr('strumenti'), tl.tokens, { key: 'fx:tools', note: trn('{n} strumento disponibile', '{n} strumenti disponibili', nT) + (tl.deferred ? ' · ' + trn('{n} differito', '{n} differiti', tl.deferred) : ''), title: tr('nome, descrizione e schema di ogni strumento: partono in ogni chiamata, prima di tutto il resto') });
    if (P.fx.has('fx:tools')) for (const g of tl.groups) {
      const gk = 'fx:g:' + g.key;
      h += row(2, g.server || tr('strumenti di Claude Code'), g.tokens, { key: gk, note: trn('{n} strumento disponibile', '{n} strumenti disponibili', g.tools.length) + (g.deferred ? ' · ' + trn('{n} differito', '{n} differiti', g.deferred) : '') });
      if (P.fx.has(gk)) for (const t of g.tools) h += row(3, t.name, t.tokens, { cls: t.deferred ? 'off' : '', note: t.deferred ? tr('differito: pesa solo quando si carica') : t.server ? tr('del server') : '' });
    }
    // gli elenchi, spediti come messaggi
    const ls = fd.listings || [];
    if (ls.length) {
      const lt = ls.reduce((s, l) => s + l.tokens, 0);
      h += row(1, tr('elenchi'), lt, { key: 'fx:list', note: trn('{n} tipo', '{n} tipi', ls.length), title: tr('skill, agenti, istruzioni dei server MCP, nomi degli strumenti differiti: partono come messaggi in testa alla conversazione') });
      if (P.fx.has('fx:list')) for (const l of ls) h += row(2, kindName(l.kind), l.tokens, { note: l.pieces > 1 ? trn('{n} pezzo', '{n} pezzi', l.pieces) : '' });
    }
    if (!fd.sectionsKnown) h += `<p class="dim">${esc(tr('Le sezioni del prompt di sistema non si leggono: la forma della richiesta non c\'è più.'))}</p>`;
    return h;
  }
  // il cambio della parte fissa rispetto alla chiamata prima, in parole
  function fixedChangeHtml(fd) {
    const ch = fd && fd.change;
    if (!ch) return '';
    const parts = [];
    const tname = t => (t.server ? t.server + ' · ' : '') + t.name;
    const c = ch.counts || {};
    const addD = (ch.added || []).filter(t => t.deferred).length, addN = (c.added || 0) - addD;
    if (addD) parts.push(trn('{n} strumento differito aggiunto', '{n} strumenti differiti aggiunti', addD));
    if (addN > 0) parts.push(trn('{n} strumento aggiunto', '{n} strumenti aggiunti', addN));
    if (c.removed) parts.push(trn('{n} strumento tolto', '{n} strumenti tolti', c.removed) + ((ch.removed || []).length ? ' (' + ch.removed.slice(0, 3).map(tname).join(', ') + (c.removed > 3 ? '…' : '') + ')' : ''));
    if (c.resized) parts.push(trn('{n} strumento cambiato', '{n} strumenti cambiati', c.resized));
    if ((ch.system || []).length) parts.push(trn('{n} blocco del prompt di sistema cambiato', '{n} blocchi del prompt di sistema cambiati', ch.system.length));
    const what = parts.length ? parts.join(', ') : tr('nessuna differenza visibile (ordine o testo della stessa lunghezza)');
    const ca = ch.cache || {};
    const eff = ca.effect === 'appended' ? tr('La cache della parte fissa è rimasta valida.')
      : ca.effect === 'rewritten' ? tr('La cache è stata riscritta: {w} token scritti.', { w: tok(ca.write) })
      : ca.effect === 'expired' ? tr('Più di un\'ora dalla chiamata prima: la cache era scaduta comunque.') : '';
    const open = P.fx.has('fx:chg');
    let h = `<p class="pk-f">${fxToggle('fx:chg', open)}${esc(tr('Rispetto alla chiamata prima: {what}.', { what }))}${eff ? ' ' + esc(eff) : ''}</p>`;
    if (open) {
      const li = (sgn, t, extra = '') => `<div class="pk-r sub fx2${t.deferred ? ' off' : ''}"><i></i><span class="l">${esc(sgn + ' ' + tname(t))}${extra ? ` <span class="dim">${esc(extra)}</span>` : ''}</span><span class="v">${t.tokens == null ? '' : num(t.tokens, 'estimated')}</span><span class="p"></span></div>`;
      for (const t of ch.added || []) h += li('+', t, t.deferred ? tr('differito') : '');
      for (const t of ch.removed || []) h += li('−', t);
      for (const t of ch.resized || []) h += li('±', { ...t, tokens: null }, fxDelta(t.delta));
      for (const b of ch.system || []) {
        h += li('±', { name: tr('blocco {n} del prompt di sistema', { n: b.i + 1 }), tokens: b.tokens }, fxDelta(b.delta));
        for (const x of b.sections || []) h += li(x.added ? '+' : x.removed ? '−' : '±', { name: x.title || tr('senza titolo'), tokens: null }, fxDelta(x.delta)).replace('fx2', 'fx3');
      }
    }
    return h;
  }

  // ---------------------------------------------------------------- il pacco aperto
  function drawOpen(d) {
    const body = P.box.querySelector('.pk-body'), which = P.box.querySelector('.pk-which');
    const n = shownN(), c0 = d.calls.find(x => x.n === n);
    if (!c0) return;
    wantBlocks(n);
    // aperta, la chiamata può avere la divisione esatta (K5): allora i numeri e i segni vengono da lì
    const c = P.blocks.call || c0;
    const key = JSON.stringify(c) + '|' + P.blocks.key + '|' + (P.blocks.list ? P.blocks.list.length : P.blocks.err ? 'e' : 'l') + '|' + P.focus + '|' + P.sel + '|' + JSON.stringify(d.prices || {}) + '|' + JSON.stringify(d.mcp || null) + '|' + JSON.stringify(P.blocks.call) + '|' + P.blocks.why + '|' + [...P.fx].join(',') + '|' + (P.blocks.fd ? P.blocks.fd.shapeHash : '');
    if (P.openKey === key) return;
    P.openKey = key;
    const wh = tr('chiamata {n}', { n: c.n }) + (c.t > 0 ? ' · ' + tr('risposta: {t}', { t: whenOf(c.t, spansDays(d)) }) : '') + (c.model ? ' · ' + c.model : '') + (P.sel == null ? ' · ' + tr('l\'ultima') : '');
    if (which.textContent !== wh) which.textContent = wh;
    const inp = c.input || {}, tot = c.total || 0, acc = sumIn(c), rest = Math.max(0, tot - acc);
    const rows = CATS.filter(k => inp[k] > 0).map(k => [k, CAT[k], inp[k], labelOf(c, k)]).sort((a, b) => b[2] - a[2]);
    if (rest > 0) rows.push(['rest', REST, rest, 'derived']);
    const seg = (v, col, t) => `<i data-w="${(v / Math.max(1, tot) * 100).toFixed(2)}%" data-bg="${col}" title="${esc(t)}"></i>`;
    let html = '';
    if (P.sel != null) html += `<button type="button" class="pk-live">${esc(tr('TORNA ALL\'ULTIMA'))}</button>`;
    if (P.blocks.exact) html += `<p class="pk-x">${sign('exact')} ${esc(trn('Esatta: il testo spedito davvero, {n} messaggio, letto dalla richiesta nel transcript.', 'Esatta: il testo spedito davvero, {n} messaggi, letti dalla richiesta nel transcript.', P.blocks.exact.messages || 0))}</p>`;
    else if (P.blocks.why) html += `<p class="dim">${sign('estimated')} ${esc(tr('Stimata come nella 2.19: {why}.', { why: whyText(P.blocks.why) }))}</p>`;
    if (c.compact) html += `<p class="pk-c">${esc(tr('Prima di questa chiamata il contesto è stato compattato: la storia è diventata un riassunto.'))}</p>`;
    const fx = ((d.fixed && d.fixed.changes) || []).find(x => x.n === c.n);
    const fxw = fixedChangeHtml(P.blocks.fd);
    if (fxw) html += fxw;
    else if (fx) html += `<p class="pk-f">${esc(tr('Qui la parte fissa è cambiata di {d} token (un server MCP, la memoria o le skill).', { d: (fx.delta > 0 ? '+' : '') + tok(fx.delta) }))}</p>`;
    // ingresso
    html += `<div class="gs"><div class="gt">${esc(tr('SPEDITO'))} ${numT(tot, 'measured')}</div><div class="pk-bar">${rows.map(([, ct, v]) => seg(v, ct.col, ct.name)).join('')}</div>`;
    html += rows.map(([k, ct, v, how]) => {
      const fxBtn = k === 'fixed' && P.blocks.fd ? `<button type="button" class="pk-fxt" data-fx="fx" aria-expanded="${P.fx.has('fx')}" title="${esc(tr('Apri la parte fissa: prompt di sistema, strumenti, elenchi'))}">${P.fx.has('fx') ? '▾' : '▸'}</button>` : '';
      let r = `<div class="pk-r${k === 'your-prompt' ? ' you' : ''}${fxBtn ? ' fx' : ''}" title="${esc(ct.help)}"><i data-bg="${ct.col}"></i><span class="l">${fxBtn}${esc(ct.name)}</span><span class="v">${num(v, how)}</span><span class="p">${esc(pct(v, tot))}</span></div>`;
      if (k === 'fixed' && P.blocks.fd && P.fx.has('fx')) r += fixedHtml(P.blocks.fd, tot);
      if (k === 'tool-results' && c.tools) r += Object.entries(c.tools).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).map(([tl, tv]) =>
        `<div class="pk-r sub"><i></i><span class="l">${esc(tl)}</span><span class="v">${num(tv, how)}</span><span class="p">${esc(pct(tv, tot))}</span></div>`).join('');
      return r;
    }).join('') + '</div>';
    // cache
    const ca = c.cache || {};
    // colori suoi, che nessuna categoria usa: sopra, nella barra di SPEDITO, il blu e il giallo vogliono dire altro
    const CR = C.green, CW = C.white, CF = C.red;
    html += `<div class="gs"><div class="gt">${esc(tr('CACHE'))} <span class="dim">${esc(tr('dei token spediti'))}</span></div><div class="pk-bar">${seg(ca.read || 0, CR, tr('letta dalla cache'))}${seg(ca.write || 0, CW, tr('scritta nella cache'))}${seg(ca.fresh || 0, CF, tr('nuova, senza cache'))}</div>` +
      `<div class="pk-3"><span title="${esc(tr('letta dalla cache'))}"><i data-bg="${CR}"></i>${esc(tr('letta'))} ${num(ca.read, 'measured')}</span><span title="${esc(tr('scritta nella cache'))}"><i data-bg="${CW}"></i>${esc(tr('scritta'))} ${num(ca.write, 'measured')}</span><span title="${esc(tr('nuova, senza cache'))}"><i data-bg="${CF}"></i>${esc(tr('nuova'))} ${num(ca.fresh, 'measured')}</span></div></div>`;
    // uscita
    const o = c.out || {};
    html += `<div class="gs"><div class="gt">${esc(tr('TORNA'))} ${numT(c.output, 'measured')}</div><div class="pk-3">${OUTS.map(([k, name, col]) => `<span><i data-bg="${col}"></i>${esc(name)} ${num(o[k] || 0, 'estimated')}</span>`).join('')}</div></div>`;
    // costo
    const pr = d.prices || {};
    if (c.cost != null) {
      html += `<div class="gs"><div class="gt">${esc(pr.subscription ? tr('COSTO EQUIVALENTE') : tr('COSTO INDICATIVO'))} <b class="pk-n">${esc(money(c.cost))}</b>${sign('derived')}</div>` +
        `<p class="dim">${[priceDate(pr.date), pr.subscription ? esc(tr('con l\'abbonamento non è denaro speso: è quanto costerebbe con l\'API')) : ''].filter(Boolean).join(' · ')}</p></div>`;
    }
    html += mcpHtml(d);
    // blocchi
    const bl = P.blocks;
    html += `<div class="gs"><div class="gt">${esc(tr('BLOCCHI'))} <span class="dim">${esc(tr('dal più grande'))}</span>${bl.list ? ' <span class="n">' + bl.list.length + '</span>' : ''}</div>`;
    if (bl.loading) html += `<div class="dim">${esc(tr('Carico i blocchi…'))}</div>`;
    else if (!bl.list) html += `<div class="dim">${esc(tr('Blocchi non disponibili per questa chiamata.'))}</div>`;
    else if (!bl.list.length) html += `<div class="dim">${esc(tr('nessun blocco'))}</div>`;
    else html += `<div class="pk-b pk-bh"><i></i><span class="l">${esc(tr('BLOCCO'))}</span><span class="v">${esc(tr('TOKEN'))}</span><span class="t">${esc(tr('CHIAMATE'))}</span><span></span></div>` + bl.list.map(b => {
      const ct = CAT[b.cat] || REST;
      const tip = ct.name + (b.tool ? ' · ' + b.tool : '') + ' · ' + trn('viaggia in {n} chiamata', 'viaggia in {n} chiamate', b.travelled || 1) + (b.chars ? ' · ' + trn('{c} carattere', '{c} caratteri', b.chars, { c: NF0.format(b.chars) }) : '');
      return `<div class="pk-b${b.i === P.focus ? ' on' : ''}" title="${esc(tip)}"><i data-bg="${ct.col}"></i><span class="l">${esc(blockName(b))}</span><span class="v">${num(b.tokens, b.how)}</span>` +
        `<span class="t">${esc(NF0.format(b.travelled || 1))}</span><button type="button" data-txt="${Number(b.i)}" title="${esc(tr('Leggi il testo di questo blocco, adesso, dal transcript'))}">${esc(tr('TESTO'))}</button></div>`;
    }).join('');
    html += '</div>';
    body.innerHTML = html;
    applyDyn(body);
    const f = body.querySelector('.pk-b.on');
    if (f) f.scrollIntoView({ block: 'nearest' });
  }

  // quanto costano i server MCP (K6): gli strumenti di ogni server viaggiano in ogni chiamata, letti o scritti in cache.
  // Dal riepilogo (summary.mcp): solo numeri e nomi dei server, mai le descrizioni degli strumenti
  function mcpHtml(d) {
    const m = d.mcp;
    let h = `<div class="gs"><div class="gt">${esc(tr('QUANTO COSTANO I TUOI SERVER MCP'))}</div>`;
    if (!m || !Array.isArray(m.groups) || !m.groups.length) return h + `<div class="dim">${esc(tr('Questo transcript non lo dice (Claude Code più vecchio, o la forma della richiesta sta in un altro file).'))}</div></div>`;
    const g = m.groups.slice().sort((a, b) => (a.server ? 0 : 1) - (b.server ? 0 : 1) || (b.perCall || 0) - (a.perCall || 0)); // gli strumenti nativi in fondo
    h += `<p class="dim">${esc(trn('Gli strumenti di ogni server partono in ogni chiamata: qui per chiamata e su {n} chiamata della sessione.', 'Gli strumenti di ogni server partono in ogni chiamata: qui per chiamata e su {n} chiamate della sessione.', m.calls || 0))}</p>`;
    h += `<table class="pk-heavy pk-mcp"><thead><tr><th>${esc(tr('SERVER'))}</th><th>${esc(tr('STRUMENTI'))}</th><th>${esc(tr('PER CHIAMATA'))}</th><th>${esc(tr('SESSIONE'))}</th><th>${esc(tr('DALLA CACHE'))}</th></tr></thead><tbody>`;
    h += g.map(x => {
      const ss = x.session || {}, name = x.server || tr('strumenti di Claude Code');
      const tip = tr('sulla sessione: {t} token, {r} letti dalla cache, {w} scritti nella cache, {f} nuovi', { t: tok(ss.tokens), r: tok(ss.read), w: tok(ss.write), f: tok(ss.fresh) });
      return `<tr class="${x.server ? '' : 'off'}" title="${esc(tip)}"><td class="l">${esc(name)}</td><td>${esc(NF0.format(x.tools || 0))}</td><td>${num(x.perCall, 'estimated')}</td><td>${num(ss.tokens, 'estimated')}</td><td>${num(ss.read, 'estimated')}</td></tr>`;
    }).join('') + '</tbody></table>';
    if (m.system && m.system.tokens) h += `<p class="dim">${esc(tr('Il prompt di sistema, a parte: {t} token per chiamata.', { t: tok(m.system.tokens) }))}${sign('estimated')}</p>`;
    return h + '</div>';
  }

  // ---------------------------------------------------------------- i più pesanti e di che cosa è fatto il pacco
  function drawHeavy(d) {
    const body = P.box.querySelector('.pk-hbody');
    const pg = d.page || {}, total = pg.total || d.calls.length;
    const key = JSON.stringify(d.heavy || []) + '|' + JSON.stringify(d.shares || {}) + '|' + P.sel + '|' + total;
    if (P.heavyKey === key) return;
    P.heavyKey = key;
    const cap = P.box.querySelector('.pk-hcap');
    cap.textContent = trn('su tutta la sessione ({n} chiamata), non solo sulle barre in vista', 'su tutta la sessione ({n} chiamate), non solo sulle barre in vista', total);
    const last = d.calls[d.calls.length - 1];
    const sh = Object.entries(d.shares || {}).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]);
    let html = '';
    if (sh.length) {
      html += `<div class="gs"><div class="gt">${esc(tr('DI CHE COSA È FATTO, IN MEDIA'))}</div><div class="pk-bar">${sh.map(([k, v]) => `<i data-w="${(v * 100).toFixed(2)}%" data-bg="${(CAT[k] || REST).col}" title="${esc((CAT[k] || REST).name)}"></i>`).join('')}</div>` +
        `<div class="pk-3">${sh.map(([k, v]) => `<span><i data-bg="${(CAT[k] || REST).col}"></i>${esc((CAT[k] || REST).name)} <b class="pk-n">${esc(pct(v, 1))}</b>${sign(labelOf(last, k))}</span>`).join('')}</div></div>`;
    }
    const hv = (d.heavy || []).slice(0, 10);
    html += `<div class="gs"><div class="gt">${esc(tr('L\'AFFITTO'))}</div><p class="dim">${esc(tr('Affitto = i token del blocco × le chiamate in cui è stato spedito di nuovo, fino alla compattazione. Sono token, non denaro; la parte letta dalla cache costa poco.'))}</p>`;
    if (!hv.length) html += `<div class="dim">${esc(tr('nessun blocco'))}</div>`;
    else html += `<table class="pk-heavy"><thead><tr><th>${esc(tr('BLOCCO'))}</th><th>${esc(tr('TOKEN'))}</th><th>${esc(tr('CHIAMATE'))}</th><th>${esc(tr('AFFITTO'))}</th><th>${esc(tr('DALLA CACHE'))}</th></tr></thead><tbody>` +
      hv.map(x => {
        const ct = CAT[x.cat] || REST, r = x.rent || {}, rent = r.total != null ? r.total : (r.read || 0) + (r.write || 0) + (r.fresh || 0);
        // open: la chiamata da aprire in questa pagina; null: il blocco viaggia solo in chiamate prima di queste (K4)
        const can = x.open != null;
        const tip = ct.name + (x.tool ? ' · ' + x.tool : '') + ' · ' + (!can ? tr('entra alla chiamata {n}, prima di queste: non si apre da qui', { n: x.n })
          : x.open === x.n ? tr('entra nella chiamata {n}: clic per aprirla', { n: x.n })
          : tr('entra alla chiamata {n}, prima di queste; clic per aprire la chiamata {o}, la prima qui in cui viaggia', { n: x.n, o: x.open }));
        return `<tr ${can ? `data-n="${Number(x.open)}" ` : ''}data-i="${Number(x.i)}" class="${can ? (x.open === P.sel ? 'on' : '') : 'off'}" title="${esc(tip)}">` +
          `<td class="l"><i data-bg="${ct.col}"></i>${esc(blockName(x))}</td><td>${num(x.tokens, x.how)}</td><td>${esc(NF0.format(x.travelled || 0))}</td><td>${num(rent, x.how)}</td><td>${num(r.read || 0, x.how)}</td></tr>`;
      }).join('') + '</tbody></table>';
    html += '</div>';
    body.innerHTML = html;
    applyDyn(body);
  }

  // quanto sbagliano le stime: l'errore medio dopo la calibrazione sulla sessione (error.after di calls.js), se c'è
  function errText(e) {
    const a = e && e.after;
    if (!a || !(a.n > 0) || !Number.isFinite(a.mean)) return '';
    return trn('Su questa sessione le stime sbagliano in media del {p}%, controllate su {n} chiamata misurata.', 'Su questa sessione le stime sbagliano in media del {p}%, controllate su {n} chiamate misurate.', a.n, { p: NF1.format(a.mean * 100) });
  }
  // la data dei prezzi nella lingua di chi legge; niente riga se non c'è
  function priceDate(dt) {
    const t = Date.parse(dt || '');
    return t ? esc(tr('prezzi indicativi del {date}', { date: new Date(t).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) })) : '';
  }
  // chi mostra la vista: la sessione, l'agente e la sua prima chiamata (K4: un sottoagente scelto non resta nascosto)
  function drawWho(d) {
    const el = P.box.querySelector('.pk-who'), w = where();
    const s = window.getSession ? getSession(w.sid) : null;
    const a = s ? (w.aid === 'main' ? s.main : (s.subs || []).find(x => x.id === w.aid)) : null;
    const name = a && window.agentName ? agentName(a) : w.aid;
    const title = s ? (s.title || (window.projName ? projName(s) : s.project) || '') : '';
    const ok = d && d.ok && d.calls && d.calls.length, pg = (ok && d.page) || {};
    const start = ok ? d.start || (!pg.from && d.calls[0].t) || 0 : 0;
    const txt = [title ? tr('sessione «{s}»', { s: title }) : '', tr('{a}, {r}', { a: name, r: w.aid === 'main' ? tr('agente principale') : tr('sottoagente') }),
      start ? tr('prima chiamata {t}', { t: whenOf(start, spansDays(d)) }) : ''].filter(Boolean).join(' · ');
    if (el.textContent !== txt) { el.textContent = txt; el.parentNode.title = txt; }
  }
  function drawLegend(d) {
    const p = P.box.querySelector('.pk-legend');
    const e = d.error || {};
    const txt = tr('= misurato: il numero che l\'API ha scritto nel transcript. Δ derivato: una differenza fra numeri misurati, come la parte fissa. ~ stimato: un totale misurato diviso fra i blocchi in base alla loro lunghezza.') +
      (d.wire && d.wire.ready ? ' ' + tr('≡ esatto: il testo spedito davvero, dalla richiesta che il transcript registra (si vede aprendo una chiamata).') : '') +
      (errText(e) ? ' ' + errText(e) : '') +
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
    if (o && o.aid !== 'all') drawWho(d); else P.box.querySelector('.pk-who').textContent = '';
    const cv = P.box.querySelector('.wm-ptl canvas');
    if (msg) {
      const s = 'msg|' + msg + '|' + cv.clientWidth + 'x' + cv.clientHeight;
      if (P.drawSig !== s) {
        P.drawSig = s; P.openKey = ''; P.heavyKey = ''; P.bars = null;
        const { ctx, w: cw, h: ch } = P.api.fitCanvas(cv);
        ctx.fillStyle = PAL.tint.bg; ctx.fillRect(0, 0, cw, ch);
        // il messaggio, a capo dove serve, e sotto il perché quando lo si sa (la frase di C8 resta nella legenda: qui
        // parlerebbe di claude.ai e del cloud a proposito di un agente che sta su questo computer)
        const wrap = (txt, y, lh) => {
          let line = '';
          for (const word of txt.split(' ')) {
            if (line && ctx.measureText(line + ' ' + word).width > cw - 24) { ctx.fillText(line, 12, y); y += lh; line = word; } else line = line ? line + ' ' + word : word;
          }
          if (line) ctx.fillText(line, 12, y);
          return y + lh;
        };
        ctx.textAlign = 'left';
        ctx.fillStyle = C.lgrey; ctx.font = '20px VT, monospace';
        const y = wrap(msg, 24, 22);
        const why = d && !d.ok ? tr('Su questo computer non c\'è il suo transcript, o non si riesce a leggerlo.') : '';
        if (why) { ctx.fillStyle = C.lgrey; ctx.font = '16px VT, monospace'; wrap(why, y + 4, 18); }
        P.box.querySelector('.pk-body').innerHTML = ''; P.box.querySelector('.pk-hbody').innerHTML = '';
        P.box.querySelector('.pk-which').textContent = ''; P.box.querySelector('.pk-hcap').textContent = '';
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
      (d.fixed ? ' · ' + tr('parte fissa {f} (derivata)', { f: tok(d.fixed.tokens) }) : '') + part);
  }
  // quello che cambia il disegno senza dati nuovi: il mouse, la chiamata aperta, i blocchi arrivati
  function sig() { return hoverSig() + '|' + P.sel + '|' + P.seq; }

  window.PlatypusParcel = { mount, draw, sig, axis: { PAUSE_MS, pausesOf, layout, idxAt, placeLabels, timeTicks, isLive, dur, whenOf, hasPlainReturn }, blockName, errText, whyText, mcpHtml, HOW };
})();
