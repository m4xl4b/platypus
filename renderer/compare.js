// CONFRONTA due sessioni (2.21, K4 di docs/plans/2.21-session-comparison.md). Si apre con openCompare(sid) dall'archivio
// (CONFRONTA su una riga) o dalla bacheca del piano: prima sessione scelta, poi si sceglie la seconda in un elenco
// ("Confronta con…"). Con openCompare(a, b) si apre direttamente il confronto. Legge GET /api/compare: prima senza
// calcolare (compute=0), poi, se un'impronta manca, chiedendo il calcolo e mostrando che si sta aspettando.
// Che cosa si vede: per livello (prompt, contesto, harness, loop) due gruppi, scritti dal motore (compare/diff.js): quello
// che era preparato prima (decide se il livello è diverso) e quello che è andato diversamente durante la sessione; ogni
// riga con la lettera dell'etichetta (M misurato, D derivato, S stimato); le uguali raccolte in una riga; le non misurate
// a parte, mai come differenza. Gli esiti uno accanto all'altro con la differenza B − A, senza colori che dicano meglio o
// peggio. Una frase di lettura prudente. I collegamenti al report e al pacco di ognuna. Nell'elenco della scelta: il tipo
// di lavoro (da GET /api/kinds), l'origine e se l'impronta non si è potuta calcolare.
// Il titolo di una sessione viene dall'archivio (come nei tipi di lavoro), mai dall'API del confronto.
// Ogni valore entra con textContent o come nodo di testo: mai HTML costruito con i dati.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const LOCALE = (window.AO_I18N && AO_I18N.locale) || 'it-IT';
  const PAGE = 50; // sessioni per volta nell'elenco della scelta
  const LAYERS = ['prompt', 'context', 'harness', 'loop'];
  const X = { card: null, open: false, suspended: false, a: null, b: null, archive: null, kinds: null, data: null, error: null, loading: false, waiting: null, filter: '', shown: PAGE, seq: 0, gone: null };
  const box = () => $('#compare');

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return e;
  }
  const when = t => (t ? new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

  // ---------------------------------------------------------------- le parole
  const LAYER_NAME = () => ({ prompt: tr('PROMPT'), context: tr('CONTESTO'), harness: tr('HARNESS'), loop: tr('LOOP') });
  const LAYER_HELP = () => ({
    prompt: tr('le istruzioni della persona'),
    context: tr('quello che il modello ha visto'),
    harness: tr('l\'impalcatura intorno al modello'),
    loop: tr('la forma del lavoro'),
  });
  const LABEL_HELP = () => ({ measured: tr('misurato: letto così com\'è'), derived: tr('derivato: calcolato esattamente da dati letti'), estimated: tr('stimato: una regola euristica, con il suo errore') });
  const REASON = () => ({
    session: tr('Questa sessione non si riconosce.'),
    same: tr('Scegli due sessioni diverse.'),
    demo: tr('Le sessioni della demo non hanno un\'impronta: non si confrontano.'),
    missing: tr('Di una delle due sessioni non c\'è più il transcript, né un\'impronta nello storico.'),
    store: tr('Lo storico non ha risposto: riprova.'),
  });
  const SKIP_WHY = () => ({ 'too-big': tr('il transcript è troppo grande'), error: tr('il calcolo non è riuscito'), timeout: tr('il calcolo è andato oltre il tempo massimo') });
  // perché il confronto non si fa, con il lato (A o B) quando si sa
  function whyText(d) {
    if (d.why === 'skipped') {
      const k = d.b && d.b.skipped ? 'b' : d.a && d.a.skipped ? 'a' : null;
      if (k) {
        const why = SKIP_WHY()[d[k].skipped] || SKIP_WHY().error;
        return k === 'a' ? tr('L\'impronta di A non è stata calcolata: {why}. Puoi confrontare B con un\'altra sessione.', { why }) : tr('L\'impronta di B non è stata calcolata: {why}. Puoi confrontare A con un\'altra sessione.', { why });
      }
    }
    return WHY()[d.why] || WHY().pending;
  }
  const WHY = () => ({
    skipped: tr('L\'impronta di una delle due sessioni non è stata calcolata: il transcript è troppo grande, il calcolo non è riuscito o è andato oltre il tempo massimo. Si riprova con la prossima versione di Platypus.'),
    version: tr('Le due impronte sono state calcolate da versioni diverse di Platypus, e il transcript della più vecchia non c\'è più: non si possono confrontare caratteristica per caratteristica.'),
    pending: tr('Un\'impronta manca ancora.'),
  });

  // ---------------------------------------------------------------- aprire, chiudere
  // il resto della pagina non si raggiunge con Tab mentre il confronto è aperto; alla chiusura il focus torna dov'era
  let before = null, inerted = [];
  function shut(on) {
    for (const e of inerted) e.inert = false;
    inerted = [];
    if (!on) return;
    for (let n = box(); n && n.parentElement; n = n.parentElement) {
      for (const sib of n.parentElement.children) if (sib !== n && !sib.inert && sib.tagName !== 'SCRIPT') { sib.inert = true; inerted.push(sib); }
    }
  }
  function show() {
    const el = box();
    el.hidden = false;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', tr('CONFRONTA'));
    el.tabIndex = -1;
    shut(true);
    el.focus();
  }
  // a: la prima sessione; b: la seconda (senza, si sceglie in un elenco)
  window.openCompare = function (a, b) {
    if (!a) return;
    if (!X.open) before = document.activeElement;
    X.seq++; stopWaiting();
    X.open = true; X.suspended = false; X.a = a; X.b = b && b !== a ? b : null; X.data = null; X.error = null; X.filter = ''; X.shown = PAGE;
    show();
    loadArchive();
    if (X.b) load(); else { loadCard(a); render(); }
  };
  window.closeCompare = function () {
    X.open = false; X.suspended = false; X.seq++;
    stopWaiting();
    const e = box();
    if (e) e.hidden = true;
    shut(false);
    if (before && before.isConnected && typeof before.focus === 'function') before.focus();
    before = null;
  };
  // aperto e in primo piano (sospeso mentre si guarda un report o un pacco aperto da qui)
  window.compareOpen = () => X.open && !X.suspended;

  // un report o un pacco aperto da qui: il confronto si mette da parte e torna quando quel pannello si chiude
  function suspendFor(sel, openIt) {
    const target = $(sel);
    if (!target) return;
    X.suspended = true;
    box().hidden = true;
    shut(false);
    openIt();
    const mo = new MutationObserver(() => {
      if (!target.hidden) return;
      mo.disconnect();
      if (!X.open || !X.suspended) return;
      X.suspended = false;
      show();
      render();
    });
    mo.observe(target, { attributes: true, attributeFilter: ['hidden'] });
  }

  // ---------------------------------------------------------------- caricare
  async function loadArchive() {
    const kindsP = apiFetch('/api/kinds').then(r => r.json()).catch(() => null);
    try { const r = await apiFetch('/api/archive'); const list = await r.json(); X.archive = Array.isArray(list) ? list.filter(x => x && x.id) : []; }
    catch { X.archive = X.archive || []; }
    // i tipi di lavoro e lo stato delle impronte, per l'elenco della scelta (senza, l'elenco resta com'è)
    const k = await kindsP;
    if (k && k.ok) {
      const kinds = new Map((k.kinds || []).map(x => [x.id, x]));
      X.kinds = { sessions: new Map((k.sessions || []).map(x => [x.sid, x])), kinds, names: k.names || {}, projects: k.projects || {} };
    }
    if (X.open && !X.suspended) render();
  }
  // il tipo di lavoro di una sessione: { id, name } o null
  function kindOfSid(sid) {
    const K = X.kinds, s = K && K.sessions.get(sid);
    if (!s || !s.kind) return null;
    const k = K.kinds.get(s.kind);
    const name = K.names[s.kind] || (k && k.source === 'p9' ? tr('Stessa prima richiesta · {project}', { project: K.projects[s.project] || tr('progetto') }) : tr('Tipo senza nome · {tag}', { tag: s.kind.slice(0, 4) }));
    return { id: s.kind, name };
  }
  const fpOf = sid => (X.kinds ? X.kinds.sessions.get(sid) || null : null);
  const info = sid => (X.archive || []).find(x => x.id === sid) || null;
  function titleOf(sid) {
    const a = info(sid);
    if (a) return (a.kind === 'cowork' ? a.title || a.project : a.title) || tr('sessione {id}', { id: sid.slice(0, 8) });
    const s = window.getSession ? getSession(sid) : null;
    return (s && s.title) || tr('sessione {id}', { id: sid.slice(0, 8) });
  }
  function stopWaiting() { if (X.waiting) { clearInterval(X.waiting.timer); X.waiting = null; } }
  async function ask(compute) {
    const q = new URLSearchParams({ a: X.a, b: X.b, compute: compute ? '1' : '0' });
    const r = await apiFetch('/api/compare?' + q);
    let j = null;
    try { j = await r.json(); } catch {}
    return j || { ok: false, reason: 'store' };
  }
  async function load() {
    const seq = ++X.seq;
    X.loading = true; X.error = null; X.data = null; X.gone = null;
    render();
    try {
      let j = await ask(false);
      if (seq !== X.seq) return;
      if (j.ok && j.why === 'pending') {
        // un'impronta manca: si calcola adesso (un transcript grande va in un worker e può volerci un minuto)
        const need = ['a', 'b'].filter(k => j[k] && (j[k].status === 'missing' || j[k].status === 'old'));
        X.waiting = { from: Date.now(), need, timer: setInterval(() => { if (X.open && !X.suspended) renderWait(); }, 1000) };
        X.data = j;
        render();
        j = await ask(true);
        if (seq !== X.seq) return;
        stopWaiting();
      }
      if (j.ok) X.data = j;
      else { X.error = REASON()[j.reason] || tr('Richiesta non valida.'); X.gone = j.reason === 'missing' ? (j.side === 'a' ? X.a : X.b) : null; }
    } catch { if (seq === X.seq) { stopWaiting(); X.error = tr('Server non raggiungibile'); } }
    if (seq !== X.seq) return;
    X.loading = false;
    if (X.open && !X.suspended) render();
  }

  // ---------------------------------------------------------------- il pannello
  function head() {
    return h('header', { class: 'phead' },
      h('h3', { text: tr('CONFRONTA') + ((info(X.a) || {}).demo ? ' [DEMO]' : '') }), // dati inventati: lo dice il titolo (R22-DEMO-2)
      X.b ? h('button', { type: 'button', class: 'rl', title: tr('Scegli un\'altra seconda sessione'), onclick: () => { X.b = null; X.data = null; X.error = null; X.seq++; stopWaiting(); loadCard(X.a); render(); } }, tr('CAMBIA LA SECONDA')) : null,
      h('button', { type: 'button', class: 'x', 'aria-label': tr('Chiudi'), title: tr('Chiudi'), onclick: () => closeCompare() }, 'X'));
  }
  function render() {
    const el = box();
    if (!el || !X.open || X.suspended) return;
    const list = el.querySelector('.list');
    const scroll = list ? list.scrollTop : 0;
    // il fuoco su un elemento che il disegno toglie (SCEGLI, CAMBIA LA SECONDA, …) resta nella finestra: sullo stesso
    // controllo se c'è ancora, altrimenti su CAMBIA LA SECONDA (il risultato) o sul filtro (la scelta) (CMP-COMPARE-4)
    const act = document.activeElement;
    const had = act && act !== el && el.contains(act) ? act.tagName + '|' + act.className + '|' + act.textContent : null;
    el.replaceChildren(head());
    const body = h('div', { class: 'list' });
    if (!X.b) pickView(body);
    else resultView(body);
    el.append(body);
    body.scrollTop = scroll;
    if (had !== null && !el.contains(document.activeElement)) {
      const same = [...el.querySelectorAll('button, input')].find(n => n.tagName + '|' + n.className + '|' + n.textContent === had && !n.disabled);
      (same || el.querySelector(X.b ? '.phead button' : '.filter') || el).focus();
    }
  }
  function renderWait() {
    const p = box() && box().querySelector('.wait');
    if (p) p.textContent = waitText();
  }
  function waitText() {
    const s = Math.round((Date.now() - X.waiting.from) / 1000);
    const who = X.waiting.need.map(k => k.toUpperCase()).join(' + ') || 'A + B';
    return tr('Calcolo l\'impronta di {who}: leggo il transcript, senza toccarlo. Un transcript grande può richiedere un minuto. {s} s', { who, s });
  }

  // ---- la carta d'identità della prima sessione e il segno HARNESS CAMBIATO (2.21, K8): in cima alla scelta. Solo la
  // preparazione, numeri e nomi; il segno dalla sessione precedente del progetto, con le parti non controllate
  async function loadCard(sid) {
    if (X.card && X.card.sid === sid && (X.card.data || X.card.loading)) return;
    const c = X.card = { sid, loading: true, data: null, error: null };
    let j = null;
    try { j = await (await apiFetch('/api/compare?' + new URLSearchParams({ card: sid, compute: '1' }))).json(); } catch {}
    if (X.card !== c) return;
    c.loading = false;
    if (j && j.ok) c.data = j; else c.error = j && j.reason === 'demo' ? 'demo' : 'error';
    if (X.open && !X.suspended && !X.b) render();
  }
  function cardSection() {
    const c = X.card;
    if (!c || c.sid !== X.a) return null;
    if (c.error === 'demo') return null; // la demo: nessuna carta
    const sec = h('section', { class: 'layer card' });
    if (c.loading) { sec.append(h('p', { class: 'wait', role: 'status', text: tr('Leggo la carta d\'identità della sessione: se l\'impronta manca la calcolo dal transcript, senza toccarlo.') })); return sec; }
    if (c.error || !c.data) { sec.append(h('p', { class: 'dim', text: tr('La carta d\'identità non si può leggere adesso.') })); return sec; }
    const d = c.data;
    if (d.why) { sec.append(h('p', { class: 'dim', text: d.why === 'skipped' ? tr('Carta d\'identità: l\'impronta di questa sessione non è stata calcolata.') : d.why === 'cowork' ? tr('Carta d\'identità: non per le sessioni Cowork.') : tr('Carta d\'identità: l\'impronta non c\'è ancora.') })); return sec; }
    sec.append(h('h4', { text: d.card.head }));
    if (d.card.live) sec.append(h('p', { class: 'dim', text: d.card.live }));
    for (const L of d.card.layers) {
      const p = h('p', { class: 'cl' }, h('b', { text: L.name }), ' ');
      if (!L.items.length) p.append(h('span', { class: 'dim', text: L.empty }));
      L.items.forEach((it, i) => { if (i) p.append(' · '); p.append(it.text); if (it.letter) p.append(' ', labelMark(it)); }); // la lettera con la sua parola, come in CONFRONTA (CMP-OFFICE-6)
      sec.append(p);
    }
    sec.append(h('p', { class: 'dim', text: d.card.legend }));
    const sg = d.sign;
    if (sg && sg.text) {
      const t = sg.text;
      if (t.none) sec.append(h('p', { class: 'dim', text: t.none }));
      else {
        const box2 = h('div', { class: sg.changed ? 'wait sign' : 'sign' });
        if (t.head) box2.append(h('p', { text: t.head }));
        if (t.lines && t.lines.length) { const ul = h('ul', { class: 'lines' }); for (const l of t.lines) ul.append(h('li', { text: l })); box2.append(ul); }
        for (const x of [t.more, t.version, t.notChecked, t.fallback]) if (x) box2.append(h('p', { class: 'dim', text: x }));
        if (d.prev) box2.append(h('div', { class: 'bar' }, h('button', { type: 'button', onclick: () => openCompare(d.prev.sid, d.sid) }, tr('CONFRONTA CON LA PRECEDENTE'))));
        sec.append(box2);
      }
    }
    return sec;
  }
  // ---- la scelta della seconda sessione
  function pickView(body) {
    const cs = cardSection();
    if (cs) body.append(cs);
    const first = info(X.a);
    const k0 = kindOfSid(X.a);
    body.append(h('p', { class: 'honest' }, tr('Prima sessione: '), h('b', { text: titleOf(X.a) }),
      ' · ' + [when(first && first.start), first && first.project, k0 && k0.name].filter(Boolean).join(' · ')));
    body.append(h('p', { class: 'dim', text: tr('Scegli la seconda sessione. In cima quelle dello stesso tipo di lavoro, poi dello stesso progetto: il confronto ha più senso tra lavori simili.') }));
    if (!X.archive) { body.append(h('p', { class: 'dim', text: tr('Leggo l\'archivio…') })); return; }
    const proj = first ? first.project : (window.getSession && getSession(X.a) || {}).cwd || '';
    const q = X.filter.trim().toLowerCase();
    const sameKind = x => { const k = kindOfSid(x.id); return !!(k && k0 && k.id === k0.id); };
    const all = X.archive.filter(x => x.id !== X.a)
      .filter(x => !q || String(x.title || '').toLowerCase().includes(q) || String(x.project || '').toLowerCase().includes(q))
      .sort((x, y) => (sameKind(y) - sameKind(x)) || ((y.project === proj) - (x.project === proj)) || (y.start - x.start));
    const inp = h('input', { type: 'search', class: 'filter', placeholder: tr('Cerca per titolo o progetto'), 'aria-label': tr('Cerca per titolo o progetto') });
    inp.value = X.filter;
    inp.addEventListener('input', () => { X.filter = inp.value; X.shown = PAGE; render(); const f = box().querySelector('.filter'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } });
    body.append(h('div', { class: 'bar' }, inp, h('span', { class: 'dim', text: trn('{n} sessione', '{n} sessioni', all.length) })));
    if (!all.length) { body.append(h('p', { class: 'dim', text: tr('Nessun\'altra sessione nell\'archivio.') })); return; }
    const ul = h('ul', { class: 'sess' });
    const SKIP = SKIP_WHY();
    for (const x of all.slice(0, X.shown)) {
      const title = (x.kind === 'cowork' ? x.title || x.project : x.title) || tr('sessione {id}', { id: x.id.slice(0, 8) });
      const k = kindOfSid(x.id), fp = fpOf(x.id);
      // un'impronta saltata (troppo grande, errore, tempo) non si confronta: la riga resta, il bottone no
      const skipped = fp && fp.skipped ? tr('impronta non calcolata: {why}', { why: SKIP[fp.skipped] || SKIP.error }) : null;
      const marks = [
        x.kind === 'cowork' ? tr('Cowork') : tr('Claude Code'),
        x.project + (x.project === proj ? ' · ' + tr('stesso progetto') : ''),
        k ? (k0 && k.id === k0.id ? tr('stesso tipo di lavoro: {name}', { name: k.name }) : tr('tipo: {name}', { name: k.name })) : null,
        !skipped && X.kinds && !fp ? tr('impronta da calcolare') : null,
      ].filter(Boolean).join(' · ');
      ul.append(h('li', { class: skipped ? 'off' : null },
        h('span', { class: 'when', text: when(x.start) }),
        h('span', { class: 'ttl', text: title }),
        h('small', { text: marks }),
        skipped ? h('small', { class: 'st', text: skipped }) : null,
        h('button', { type: 'button', disabled: !!skipped, title: skipped || null, 'aria-label': skipped ? title + ' · ' + skipped : tr('Confronta con {title}', { title }), onclick: () => { X.b = x.id; load(); } }, tr('SCEGLI'))));
    }
    body.append(ul);
    if (all.length > X.shown) body.append(h('button', { type: 'button', onclick: () => { X.shown += PAGE; render(); } }, tr('ALTRE {n}', { n: Math.min(PAGE, all.length - X.shown) })));
  }

  // ---- il confronto
  function sideCard(k, s) {
    const sid = s ? s.sid : (k === 'a' ? X.a : X.b);
    // la sessione che il motore non trova più: niente bottoni che non porterebbero a niente
    if (X.gone === sid) return h('div', { class: 'side' }, h('div', { class: 'top' }, h('b', { class: 'tag', text: k.toUpperCase() }), h('span', { class: 'ttl', text: titleOf(sid) })), h('small', { class: 'st', text: tr('Sessione non trovata') }));
    const a = info(sid);
    const live = window.getSession ? getSession(sid) : null;
    const cowork = (s && s.source === 'cowork') || (a && a.kind === 'cowork');
    const status = s ? ({ stored: null, computed: s.stored === false ? tr('impronta calcolata adesso, non salvata') : tr('impronta calcolata adesso'), old: tr('impronta di una versione vecchia (il transcript non c\'è più)'), skipped: tr('impronta non calcolata') }[s.status] || null) : null;
    // una sessione della demo del confronto (K10) non ha transcript: niente report né pacco
    const links = (a && a.demo) ? null : h('span', { class: 'acts' },
      !cowork && window.openSessionReport ? h('button', { type: 'button', title: tr('Il report della sessione: chi ha approvato che cosa, in ordine, e quanto si può disfare'), onclick: () => suspendFor('#sreport', () => openSessionReport(sid)) }, tr('REPORT')) : null,
      window.openWorldMap ? h('button', { type: 'button', title: tr('Il pacco: che cosa parte verso Claude a ogni chiamata e che cosa torna'), onclick: () => openParcel(sid, a, live) }, tr('PACCO')) : null);
    return h('div', { class: 'side' },
      h('div', { class: 'top' }, h('b', { class: 'tag', text: k.toUpperCase() }), h('span', { class: 'ttl', text: titleOf(sid) }), links),
      h('small', { text: [when((s && s.t) || (a && a.start)), (s && s.project) || (a && a.project) || ''].filter(Boolean).join(' · ') }),
      status ? h('small', { class: 'st', text: status }) : null);
  }
  // il pacco: una sessione in ufficio si apre subito; una dell'archivio passa dal replay, in pausa verso la fine
  async function openParcel(sid, a, live) {
    if (live && !live.demo) return suspendFor('#worldmap', () => openWorldMap(sid, 'main', !!live._replay, 'parcel'));
    if (!a || !a.key) { if (window.toast) toast(tr('Sessione non trovata'), false); return; }
    const r = await api('/api/replay', { action: 'start', key: a.key, at: a.end });
    if (!r || !r.ok) { if (window.toast) toast((r && r.error) || tr('Replay non disponibile'), false); return; }
    if (window.goTo) goTo('replay');
    // il primo fotogramma del replay porta la sessione: la mappa la vuole per l'elenco degli agenti
    for (let i = 0; i < 20 && !(window.getSession && getSession(sid)); i++) await new Promise(res => setTimeout(res, 150));
    suspendFor('#worldmap', () => openWorldMap(sid, 'main', true, 'parcel'));
  }
  function resultView(body) {
    const d = X.data;
    body.append(h('div', { class: 'sides' }, sideCard('a', d && d.a), sideCard('b', d && d.b)));
    if (X.waiting) { body.append(h('p', { class: 'wait', role: 'status', text: waitText() })); return; }
    if (X.loading && !d) { body.append(h('p', { class: 'dim', role: 'status', text: tr('Leggo le due impronte…') })); return; }
    if (X.error) { body.append(h('p', { class: 'bad', role: 'alert', text: X.error })); return; }
    if (!d) return;
    if (d.why) { body.append(h('p', { class: 'warn', text: whyText(d) })); return; }
    const r = d.result;
    // la lettura: prima i tipi di lavoro, poi i livelli cambiati, poi il limite di due sessioni
    body.append(h('div', { class: 'reading' + (d.relation === 'different' ? ' diff' : '') }, ...r.reading.sentences.map(s => h('p', { text: s }))));
    body.append(h('p', { class: 'dim', text: tr('A è la sessione più vecchia ({a}), B la più nuova ({b}). Le righe dicono in che cosa le due sessioni differiscono, dalle impronte salvate (il riassunto in numeri di ogni sessione, senza testo): numeri, nomi, sì e no.', { a: when(d.a && d.a.t), b: when(d.b && d.b.t) }) }));
    body.append(h('p', { class: 'dim', text: tr('La lettera a sinistra dice com\'è stato ottenuto un valore: {legend}. Passa sopra una riga per una spiegazione.', { legend: r.legend }) }));
    for (const layer of LAYERS) body.append(layerSection(layer, r.layers[layer]));
    body.append(outcomesSection(r));
  }
  function labelMark(o) {
    if (!o || !o.label) return h('i', { class: 'lab', 'aria-hidden': 'true' }, ' ');
    return h('i', { class: 'lab l-' + o.label, title: LABEL_HELP()[o.label] || o.labelText || o.label, 'aria-label': o.labelText || o.label }, o.letter || '?');
  }
  function lineList(lines, cls) {
    const ul = h('ul', { class: 'lines' + (cls ? ' ' + cls : '') });
    for (const l of lines) ul.append(h('li', { title: l.help || null }, labelMark(l), h('span', { text: l.text }), l.help ? h('i', { class: 'gl', 'aria-label': l.help }, '?') : null));
    return ul;
  }
  function layerSection(layer, L) {
    const sec = h('section', { class: 'layer' });
    const head = L.total ? trn('{k} su {n} caratteristica di preparazione confrontata', '{k} su {n} caratteristiche di preparazione confrontate', L.total, { k: L.compared, n: L.total }) : '';
    sec.append(h('h4', null, LAYER_NAME()[layer], ' ', h('span', { class: 'dim', text: LAYER_HELP()[layer] + (head ? ' — ' + head : '') })));
    // preparato prima: decide se il livello è diverso
    const lines = L.setupLines.length;
    const st = {
      changed: trn('{n} caratteristica diversa', '{n} caratteristiche diverse', L.changed) + ' ' + trn('({n} riga)', '({n} righe)', lines),
      same: tr('nessuna differenza in quello che Platypus misura'),
      thin: tr('troppo pochi dati per confrontare'),
      unmeasured: tr('nessun dato da confrontare'),
    }[L.status] || '';
    sec.append(h('p', { class: 'grp' }, h('b', { text: tr('Preparato prima') }), ' — ' + st));
    if (lines) sec.append(lineList(L.setupLines));
    if (L.same) sec.append(h('details', { class: 'same' }, h('summary', { text: trn('{n} caratteristica uguale', '{n} caratteristiche uguali', L.same) }), h('p', { class: 'dim', text: L.sameNames.join(' · ') })));
    // andato diversamente durante la sessione: non entra nella frase
    if (L.behaviourLines.length) {
      sec.append(h('p', { class: 'grp' }, h('b', { text: tr('È andato diversamente durante la sessione') }), ' — ' + trn('{n} riga', '{n} righe', L.behaviourLines.length)));
      sec.append(lineList(L.behaviourLines, 'beh'));
    }
    if (L.notMeasured.length) {
      const ul = h('ul', { class: 'lines none' });
      for (const n of L.notMeasured) ul.append(h('li', null, labelMark(null), h('span', { text: n.text })));
      sec.append(ul);
    }
    if (L.neither) sec.append(h('p', { class: 'dim', text: trn('{n} caratteristica non misurata in nessuna delle due: {names}', '{n} caratteristiche non misurate in nessuna delle due: {names}', L.neither, { names: L.neitherNames.join(' · ') }) }));
    return sec;
  }
  function outcomesSection(r) {
    const sec = h('section', { class: 'outcomes' });
    sec.append(h('h4', null, tr('ESITI'), ' ', h('span', { class: 'dim', text: tr('uno accanto all\'altro, con la differenza B − A; nessun verdetto') })));
    sec.append(h('p', { class: 'dim', text: tr('Una sessione per parte: nessun intervallo. Una differenza di questa grandezza può essere il caso.') }));
    const t = h('table', { class: 'grid' });
    t.append(h('thead', null, h('tr', null, h('th', { text: tr('esito') }), h('th', { class: 'num', text: 'A' }), h('th', { class: 'num', text: 'B' }), h('th', { class: 'num', text: tr('B − A') }))));
    const tb = h('tbody');
    for (const o of r.outcomes) {
      tb.append(h('tr', null,
        h('td', null, labelMark(o), h('span', { text: o.name }), o.note ? h('small', { text: o.note }) : null, o.per100 ? h('small', { text: o.per100.text }) : null),
        h('td', { class: 'num', text: o.a }), h('td', { class: 'num', text: o.b }), h('td', { class: 'num d', text: o.diff === null ? '—' : o.diff })));
    }
    t.append(tb);
    sec.append(t);
    if (r.neither && r.neither.length) sec.append(h('p', { class: 'dim', text: trn('{n} esito non misurato in nessuna delle due: {names}', '{n} esiti non misurati in nessuna delle due: {names}', r.neither.length, { names: r.neither.join(' · ') }) }));
    sec.append(h('p', { class: 'dim', text: tr('«Ogni 100 azioni» mette alla pari una sessione lunga e una corta; un valore ogni 100 si dà da circa {min} azioni per parte, con meno un solo evento lo sposta troppo.', { min: r.rateMin || 30 }) }));
    return sec;
  }
})();
