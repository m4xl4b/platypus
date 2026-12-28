// Gli ESPERIMENTI (2.21, K6 di docs/plans/2.21-session-comparison.md): un compito, più varianti, più corse per variante;
// ogni variante cambia un livello solo rispetto al controllo. Si apre con openExperiments() dall'archivio (accanto ai
// TIPI DI LAVORO) oppure openExperiments({ tag: sid }) da una sessione, per metterla come corsa di un esperimento, oppure
// openExperiments({ show: id }) dal Libro (K8), con i risultati di quell'esperimento già aperti.
// Legge GET /api/experiments (le definizioni e le corse), GET /api/experiments?id= (i risultati, con le parole del
// motore: compare/experiments.js) e manda le operazioni a POST /api/experiments.
// I nomi, il compito, lo slug e i nomi delle varianti stanno solo nelle opzioni di Platypus (CMP-PRIV-5): qui arrivano
// dal listato e basta. Nessun colore dice "meglio" o "peggio": i gradini e lo stato della pulizia sono parole.
// Ogni valore entra con textContent o come nodo di testo: mai HTML costruito con i dati.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const LOCALE = (window.AO_I18N && AO_I18N.locale) || 'it-IT';
  const E = { open: false, data: null, titles: new Map(), error: null, loading: false, busy: false, msg: null,
    tag: null, form: null, results: new Map(), shown: new Set(), runsOpen: new Set(), seq: 0 };
  const box = () => $('#experiments');
  // l'ordine a blocchi come lo scrive il motore (compare/experiments.js orderText): i blocchi separati da " · " (CMP-CLI-5)
  const orderText = (names, k) => { const out = []; for (let i = 0; i < names.length; i += Math.max(1, k)) out.push(names.slice(i, i + Math.max(1, k)).join(' ')); return out.join(' · '); };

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
  const HOW = () => ({ office: tr('dall\'ufficio'), marker: tr('con il marcatore') });
  // sofar (K8, CMP-STAT-34): una differenza prima delle corse previste, nessuna parola di verdetto
  const TIER = () => ({ supports: tr('SOSTIENE UNA DIFFERENZA'), sofar: tr('FINORA'), confirm: tr('DA CONFERMARE'), none: tr('NESSUNA DIFFERENZA CHIARA'), few: tr('DATI INSUFFICIENTI'), chance: tr('DA CONFERMARE'), unreadable: '' });
  const REASON = () => ({
    op: tr('Richiesta non valida.'),
    name: tr('Dai un nome all\'esperimento.'),
    task: tr('Il compito non è valido.'),
    slug: tr('Lo slug del marcatore serve, è fatto di lettere, cifre, punti e trattini, e nessun altro esperimento lo usa.'),
    variants: tr('Servono da 2 a 6 varianti, con nomi corti diversi (lettere, cifre, punti e trattini).'),
    layer: tr('Ogni variante che non è il controllo dichiara il livello che cambia.'),
    control: tr('Il controllo non è valido.'),
    primary: tr('L\'esito principale non è valido.'),
    delta: tr('Una delle differenze che contano non è valida.'),
    planned: tr('Le corse previste per variante sono un numero intero, almeno 10; vuoto se non le dichiari.'),
    locked: tr('L\'esperimento ha già delle corse: si possono cambiare solo il nome, il compito e l\'esito principale.'),
    experiment: tr('Questo esperimento non c\'è più: ricarica.'),
    variant: tr('Questa variante non c\'è più: ricarica.'),
    session: tr('Questa sessione non è ancora nello storico di Platypus: riprova tra qualche minuto.'),
    demo: tr('Le sessioni della demo non entrano negli esperimenti.'),
    'not-tagged': tr('Questa sessione non è messa in un esperimento in quel modo.'),
    'not-twice': tr('Questa sessione non è più messa due volte: ricarica.'),
    'too-many': tr('Troppi esperimenti.'),
    store: tr('Lo storico non ha salvato il cambio: riprova.'),
    size: tr('Richiesta troppo grande.'),
  });

  // ---------------------------------------------------------------- aprire, chiudere, caricare
  let before = null, inerted = [];
  function shut(on) {
    for (const e of inerted) e.inert = false;
    inerted = [];
    if (!on) return;
    for (let n = box(); n && n.parentElement; n = n.parentElement) {
      for (const sib of n.parentElement.children) if (sib !== n && !sib.inert && sib.tagName !== 'SCRIPT') { sib.inert = true; inerted.push(sib); }
    }
  }
  // opts: { tag: sid } per mettere una sessione in un esperimento; { show: id } per aprire i risultati di uno (dal Libro, K8)
  window.openExperiments = function (opts) {
    if (!E.open) before = document.activeElement;
    E.open = true; E.error = null; E.msg = null; E.form = null;
    E.tag = opts && typeof opts.tag === 'string' && opts.tag ? { sid: opts.tag, exp: '', variant: '' } : null;
    E.toTop = true; // si apre dall'inizio: con una sessione da mettere, la sua sezione è la prima (CMP-EXP-3)
    E.showId = opts && typeof opts.show === 'string' && /^[0-9a-f]{16}$/.test(opts.show) ? opts.show : null;
    if (E.showId) E.shown.add(E.showId);
    const el = box();
    el.hidden = false;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', tr('ESPERIMENTI'));
    el.tabIndex = -1;
    shut(true);
    el.focus();
    load();
  };
  window.closeExperiments = function () {
    E.open = false;
    const e = box();
    if (e) e.hidden = true;
    shut(false);
    if (before && before.isConnected && typeof before.focus === 'function') before.focus();
    before = null;
  };
  window.experimentsOpen = () => E.open;

  async function load() {
    E.loading = true; render();
    try {
      const [r, a] = await Promise.all([apiFetch('/api/experiments'), apiFetch('/api/archive').catch(() => null)]);
      const j = await r.json();
      if (j && j.ok) { E.data = j; E.error = null; } else E.error = tr('Non sono riuscito a leggere gli esperimenti.');
      if (a) { try { const list = await a.json(); if (Array.isArray(list)) E.titles = new Map(list.filter(x => x && x.id).map(x => [x.id, { title: x.kind === 'cowork' ? (x.title || x.project) : x.title, project: x.project, start: x.start }])); } catch {} }
    } catch { E.error = tr('Server non raggiungibile'); }
    E.loading = false;
    for (const id of [...E.shown]) if (!E.data || !E.data.experiments.some(x => x.id === id)) { E.shown.delete(id); E.results.delete(id); }
    for (const id of E.shown) loadResults(id);
    if (E.open) render();
  }
  async function loadResults(id) {
    const seq = ++E.seq;
    E.results.set(id, { loading: true });
    if (E.open) render();
    let r = null;
    try { r = await (await apiFetch('/api/experiments?id=' + encodeURIComponent(id))).json(); } catch { r = { ok: false }; }
    if (seq !== E.seq && E.results.get(id) && !E.results.get(id).loading) return;
    E.results.set(id, r && r.ok ? { data: r } : { error: (r && REASON()[r.reason]) || tr('Non sono riuscito a leggere i risultati.') });
    if (E.open) render();
  }
  async function send(body, done) {
    if (E.busy) return;
    E.busy = true; E.msg = null; render();
    let r;
    try { r = await api('/api/experiments', body); } catch { r = { ok: false }; }
    E.busy = false;
    if (r && r.ok && Array.isArray(r.experiments)) {
      E.data = r;
      if (done) done(r.result || {});
      for (const id of E.shown) loadResults(id);
    } else {
      const why = r && typeof r.reason === 'string' ? r.reason : '';
      E.msg = { bad: true, text: REASON()[why] || (/^[a-z-]{1,20}$/.test(why) || !why ? tr('Richiesta non valida.') : why) };
    }
    if (E.open) render();
  }

  // ---------------------------------------------------------------- il pannello
  function head() {
    const n = E.data ? E.data.experiments.length : 0;
    return h('header', { class: 'phead' },
      h('h3', { text: (E.data ? tr('ESPERIMENTI · {n}', { n }) : tr('ESPERIMENTI')) + (E.data && E.data.demo ? ' [DEMO]' : '') }), // dati inventati: lo dice il titolo (R22-DEMO-2)
      h('button', { type: 'button', class: 'rl', title: tr('Rilegge gli esperimenti e le corse'), onclick: () => load() }, tr('RICARICA')),
      h('button', { type: 'button', class: 'x', 'aria-label': tr('Chiudi'), title: tr('Chiudi'), onclick: () => closeExperiments() }, 'X'));
  }
  function render() {
    const el = box();
    if (!el) return;
    const list = el.querySelector('.list');
    const scroll = list ? list.scrollTop : 0;
    el.replaceChildren(head());
    if (E.loading && !E.data) { el.append(h('p', { class: 'dim', text: tr('Leggo gli esperimenti…') })); return; }
    if (E.error) { el.append(h('p', { class: 'bad', text: E.error })); return; }
    if (!E.data) return;
    el.append(h('p', { class: 'honest', text: tr('Un esperimento: un compito, due o più varianti, più corse per variante. Ogni variante cambia un livello solo (prompt, contesto, harness o loop) rispetto al controllo. Metti le corse dall\'ufficio, oppure scrivi il marcatore della variante da solo su una riga della prima richiesta.') }));
    if (E.msg) el.append(h('p', { class: E.msg.bad ? 'warn' : 'dim', role: 'status', text: E.msg.text }));
    const body = h('div', { class: 'list' });
    if (E.tag) body.append(tagSection());
    body.append(E.form ? formSection() : h('div', { class: 'bar' }, h('button', { type: 'button', disabled: E.busy, onclick: () => { E.form = newForm(); render(); } }, tr('NUOVO ESPERIMENTO'))));
    for (const x of E.data.experiments) body.append(expSection(x));
    if (!E.data.experiments.length && !E.form) body.append(h('p', { class: 'dim', text: tr('Nessun esperimento, per ora.') }));
    body.append(h('p', { class: 'dim foot', text: tr('Il nome, il compito, lo slug e i nomi delle varianti restano solo nelle opzioni di Platypus, mai nello storico; il marcatore non si salva mai. Le sessioni di un esperimento escono dal loro tipo di lavoro e dagli schemi per progetto.') }));
    el.append(body);
    body.scrollTop = E.toTop ? 0 : scroll;
    E.toTop = false;
    // aperto dal Libro su un esperimento: la sua sezione in vista, una volta
    if (E.showId) { const sec = body.querySelector('[data-exp="' + E.showId + '"]'); if (sec) { sec.scrollIntoView({ block: 'start' }); E.showId = null; } }
  }
  const expById = id => (E.data ? E.data.experiments.find(x => x.id === id) : null);
  const runOf = sid => (E.data ? E.data.runs.find(r => r.sid === sid) : null);
  function sessionTitle(sid) {
    const a = E.titles.get(sid);
    return a && a.title ? a.title : tr('sessione {id}', { id: sid.slice(0, 8) });
  }

  // i due lati di una corsa messa due volte: la variante dall'ufficio e quella del marcatore (con l'esperimento se è un altro)
  function twiceNames(r, x) {
    const ox = expById(r.office && r.office.experiment), mx = expById(r.marker && r.marker.experiment);
    const side = (ex, s) => (ex ? (x && ex.id === x.id ? '' : ex.name + ' ') : '') + ((((ex || x) || { variants: [] }).variants.find(v => v.id === (s && s.variant)) || {}).name || '?');
    return { on: side(ox, r.office), mn: side(mx, r.marker) };
  }

  // mettere una sessione come corsa
  function tagSection() {
    const sid = E.tag.sid;
    const sec = h('section', { class: 'tag' });
    sec.append(h('h4', { text: tr('METTI COME CORSA DI UN ESPERIMENTO') }));
    sec.append(h('p', null, h('span', { class: 'ttl', text: sessionTitle(sid) })));
    const r = runOf(sid);
    if (r) {
      const x = expById(r.experiment);
      const v = x && x.variants.find(y => y.id === r.variant);
      if (r.twice) { const t = twiceNames(r, x); sec.append(h('p', { class: 'warn', text: tr('Adesso è messa due volte: {a} dall\'ufficio, {b} nella prima richiesta. Non conta finché non scegli, nella lista delle corse.', { a: t.on, b: t.mn }) })); }
      else sec.append(h('p', { class: 'dim', text: tr('Adesso è una corsa di {exp}, variante {v} ({how}).', { exp: x ? x.name : '?', v: v ? v.name : '?', how: HOW()[r.how] }) }));
    }
    if (!E.data.experiments.length) { sec.append(h('p', { class: 'dim', text: tr('Prima crea un esperimento.') })); return sec; }
    const se = h('select', { 'aria-label': tr('Esperimento'), onchange: e => { E.tag.exp = e.target.value; E.tag.variant = ''; render(); } },
      h('option', { value: '', text: tr('Esperimento…') }), ...E.data.experiments.map(x => h('option', { value: x.id, text: x.name })));
    se.value = E.tag.exp;
    const x = expById(E.tag.exp);
    const sv = h('select', { 'aria-label': tr('Variante'), disabled: !x, onchange: e => { E.tag.variant = e.target.value; render(); } },
      h('option', { value: '', text: tr('Variante…') }), ...(x ? x.variants.map(v => h('option', { value: v.id, text: v.name + (v.control ? ' · ' + tr('controllo') : ' · ' + LAYER_NAME()[v.layer]) })) : []));
    sv.value = E.tag.variant;
    sec.append(h('div', { class: 'bar' }, se, sv,
      h('button', { type: 'button', disabled: E.busy || !E.tag.exp || !E.tag.variant,
        onclick: () => send({ op: 'tag', id: E.tag.exp, variant: E.tag.variant, sid }, () => { E.msg = { text: tr('Corsa messa.') }; E.shown.add(E.tag.exp); E.tag = null; }) }, tr('ASSEGNA'))));
    if (x) {
      const next = x.variants.find(v => v.id === x.next);
      if (next) sec.append(h('p', { class: 'dim', text: tr('Prossima corsa consigliata dall\'ordine bilanciato: {v}.', { v: next.name }) }));
    }
    return sec;
  }

  // il modulo per creare o cambiare un esperimento
  function newForm() {
    return { id: null, locked: false, name: '', task: '', slug: '', primary: 'O2', delta: {}, control: 0, planned: '',
      variants: [{ name: 'A', layer: '' }, { name: 'B', layer: 'harness' }] };
  }
  function editForm(x) {
    return { id: x.id, locked: !!x.locked, name: x.name, task: x.task || '', slug: x.slug, primary: x.primary, delta: { ...x.delta },
      planned: x.planned && x.plannedFrom === 'declared' ? String(x.planned) : '',
      control: Math.max(0, x.variants.findIndex(v => v.control)), variants: x.variants.map(v => ({ name: v.name, layer: v.layer || '' })) };
  }
  function formSection() {
    const f = E.form;
    const sec = h('section', { class: 'form' });
    sec.append(h('h4', { text: f.id ? tr('CAMBIA L\'ESPERIMENTO') : tr('NUOVO ESPERIMENTO') }));
    if (f.locked) sec.append(h('p', { class: 'scope', text: tr('L\'esperimento ha già delle corse: le varianti, il controllo, lo slug e le differenze che contano non si cambiano più. Cambiare l\'esito principale adesso fa contare tutti gli esiti come secondari.') }));
    const input = (label, key, attrs) => {
      const i = h('input', { type: 'text', ...attrs, oninput: e => { f[key] = e.target.value; } });
      i.value = f[key] || '';
      return h('label', { class: 'fld' }, h('span', { text: label }), i);
    };
    sec.append(input(tr('Nome'), 'name', { maxlength: (E.data && E.data.maxName) || 60 }));
    { const t = h('textarea', { rows: 2, maxlength: (E.data && E.data.maxTask) || 500, oninput: e => { f.task = e.target.value; } }); t.value = f.task; sec.append(h('label', { class: 'fld' }, h('span', { text: tr('Compito (la stessa richiesta per ogni corsa)') }), t)); }
    if (!f.locked) sec.append(input(tr('Slug del marcatore (facoltativo: lo faccio dal nome)'), 'slug', { maxlength: 40, placeholder: 'mio-esperimento' }));
    if (!f.locked) {
      const ul = h('ul', { class: 'vars' });
      f.variants.forEach((v, i) => {
        const r = h('input', { type: 'radio', name: 'exp-control', 'aria-label': tr('Controllo'), onchange: () => { f.control = i; render(); } });
        r.checked = f.control === i;
        const n = h('input', { type: 'text', maxlength: 20, 'aria-label': tr('Nome corto della variante'), oninput: e => { v.name = e.target.value; } });
        n.value = v.name;
        const ly = h('select', { 'aria-label': tr('Livello che cambia'), disabled: f.control === i, onchange: e => { v.layer = e.target.value; } },
          h('option', { value: '', text: f.control === i ? tr('controllo') : tr('Livello…') }), ...['prompt', 'context', 'harness', 'loop'].map(l => h('option', { value: l, text: LAYER_NAME()[l] })));
        ly.value = f.control === i ? '' : v.layer;
        ul.append(h('li', null, h('label', { class: 'ctl' }, r, tr('controllo')), n, ly,
          f.variants.length > 2 ? h('button', { type: 'button', 'aria-label': tr('Togli la variante'), onclick: () => { f.variants.splice(i, 1); if (f.control >= f.variants.length) f.control = 0; render(); } }, tr('TOGLI')) : null));
      });
      sec.append(h('p', { class: 'dim', text: tr('Varianti: un nome corto ciascuna (va nel marcatore). Il controllo è la preparazione di sempre; ogni altra variante cambia un livello solo.') }), ul);
      if (f.variants.length < ((E.data && E.data.maxVariants) || 6)) sec.append(h('button', { type: 'button', onclick: () => { f.variants.push({ name: String.fromCharCode(65 + f.variants.length), layer: '' }); render(); } }, tr('AGGIUNGI UNA VARIANTE')));
    }
    const outs = (E.data && E.data.outcomes) || [];
    const sp = h('select', { 'aria-label': tr('Esito principale'), onchange: e => { f.primary = e.target.value; } }, ...outs.map(o => h('option', { value: o.id, text: o.name })));
    sp.value = f.primary;
    sec.append(h('label', { class: 'fld' }, h('span', { text: tr('Esito principale (si sceglie prima delle corse)') }), sp));
    // le corse previste per variante (K9, regola 2 dello statistico K9): dichiarate prima, bloccate alla prima corsa
    if (!f.locked) {
      const pi = h('input', { type: 'number', min: String((E.data && E.data.minN) || 10), step: '1', oninput: e => { f.planned = e.target.value; } });
      pi.value = f.planned || '';
      sec.append(h('label', { class: 'fld' }, h('span', { text: tr('Corse previste per variante (facoltativo; si dichiarano prima delle corse)') }), pi));
      sec.append(h('p', { class: 'dim', text: tr('Il verdetto si legge solo quando ogni variante ha queste corse. Vuoto: Platypus fissa il numero consigliato dopo le prime corse. Con il runner (npm run experiment) scrivi qui lo stesso numero di runsPerVariant.') }));
    }
    if (!f.locked) {
      const det = h('details', null, h('summary', { text: tr('Differenze che contano (facoltative)') }));
      det.append(h('p', { class: 'dim', text: tr('Per il numero di corse consigliato. Vuoto: 20 punti per le quote, 15 per la quota dei token, il 30% della media del controllo per i tassi, un rapporto di 0,8 per tempo e costo.') }));
      for (const o of outs) {
        const unit = o.type === 'prop' || o.type === 'share' ? tr('punti') : o.type === 'rate' ? tr('ogni 100 azioni') : tr('rapporto (es. 0,8)');
        const i = h('input', { type: 'number', step: 'any', min: '0', 'aria-label': o.name, oninput: e => { const t = e.target.value.trim().replace(',', '.'); if (t === '') delete f.delta[o.id]; else f.delta[o.id] = Number(t); } });
        if (f.delta[o.id] !== undefined) i.value = f.delta[o.id];
        det.append(h('label', { class: 'fld dl' }, h('span', { text: o.name }), i, h('small', { text: unit })));
      }
      sec.append(det);
    }
    const body = () => {
      const b = { name: f.name, task: f.task, primary: f.primary };
      if (!f.locked) {
        b.variants = f.variants.map((v, i) => ({ name: v.name.trim(), layer: i === f.control ? null : v.layer || null }));
        b.control = f.control;
        b.delta = { ...f.delta };
        if (f.slug.trim()) b.slug = f.slug.trim();
        const pt = String(f.planned || '').trim();
        b.planned = pt === '' ? null : /^\d+$/.test(pt) ? Number(pt) : pt;
      }
      return f.id ? { op: 'edit', id: f.id, ...b } : { op: 'create', ...b };
    };
    sec.append(h('div', { class: 'bar' },
      h('button', { type: 'button', disabled: E.busy, onclick: () => send(body(), r => { E.form = null; E.msg = { text: f.id ? tr('Esperimento cambiato.') : tr('Esperimento creato: copia il marcatore delle varianti, se vuoi usarlo.') }; if (r.id) E.shown.add(r.id); }) }, f.id ? tr('SALVA') : tr('CREA')),
      h('button', { type: 'button', onclick: () => { E.form = null; render(); } }, tr('ANNULLA'))));
    return sec;
  }

  // un esperimento: le varianti con il marcatore, le corse, i risultati
  function expSection(x) {
    const sec = h('section', { class: 'exp' + (E.shown.has(x.id) ? ' open' : ''), 'data-exp': x.id });
    const outName = id => { const o = ((E.data && E.data.outcomes) || []).find(y => y.id === id); return o ? o.name : id; };
    sec.append(h('div', { class: 'top' },
      h('span', { class: 'name', text: x.name }),
      h('span', { class: 'n', text: trn('{n} corsa', '{n} corse', x.runs) }),
      x.twice ? h('span', { class: 'src', text: trn('{n} messa due volte', '{n} messe due volte', x.twice) }) : null,
      h('span', { class: 'acts' },
        h('button', { type: 'button', 'aria-expanded': E.shown.has(x.id) ? 'true' : 'false', onclick: () => { if (E.shown.has(x.id)) { E.shown.delete(x.id); render(); } else { E.shown.add(x.id); loadResults(x.id); } } }, E.shown.has(x.id) ? tr('CHIUDI') : tr('RISULTATI')),
        h('button', { type: 'button', disabled: E.busy, onclick: () => { E.form = editForm(x); render(); } }, tr('CAMBIA')),
        h('button', { type: 'button', disabled: E.busy, onclick: () => { if (confirm(tr('Cancellare l\'esperimento «{name}»? Le sessioni restano; tornano nei loro tipi di lavoro. Non si può annullare.', { name: x.name }))) send({ op: 'delete', id: x.id }, () => { E.shown.delete(x.id); E.results.delete(x.id); E.msg = { text: tr('Esperimento cancellato.') }; }); } }, tr('CANCELLA')))));
    if (x.task) sec.append(h('p', { class: 'dim', text: x.task }));
    sec.append(h('p', { class: 'dim', text: (x.primaryChanged ? tr('Esito principale cambiato dopo le prime corse: tutti gli esiti contano come secondari.') : tr('Esito principale: {o}.', { o: outName(x.primary) })) + (x.locked ? ' ' + tr('Bloccato dal {d}.', { d: when(x.locked) }) : '') }));
    if (x.planned) sec.append(h('p', { class: 'dim', text: x.plannedFrom === 'declared' ? tr('Corse previste per variante: {n}, dichiarate.', { n: x.planned }) : tr('Corse previste per variante: {n}, fissate da Platypus.', { n: x.planned }) }));
    const ul = h('ul', { class: 'vars' });
    for (const v of x.variants) {
      ul.append(h('li', null, h('b', { text: v.name }), h('span', { class: 'dim', text: v.control ? tr('controllo') : tr('cambia {layer}', { layer: LAYER_NAME()[v.layer] }) }),
        h('code', { title: tr('Il marcatore: da solo su una riga della prima richiesta'), text: v.marker }),
        h('span', { class: 'dim', text: trn('{n} corsa', '{n} corse', v.runs) })));
    }
    sec.append(ul);
    const next = x.variants.find(v => v.id === x.next);
    if (next) sec.append(h('p', { class: 'dim', text: tr('Prossima corsa consigliata: {v}. Ordine bilanciato suggerito: {order} …', { v: next.name, order: orderText(x.order, x.variants.length) }) }));
    if (E.shown.has(x.id)) { sec.append(runsList(x)); sec.append(resultsView(x)); }
    return sec;
  }
  function runsList(x) {
    const runs = E.data.runs.filter(r => r.experiment === x.id);
    // le corse stanno ripiegate (si aprono da sole se ce n'è una messa due volte, che aspetta una scelta)
    const wrap = h('details', { class: 'runs', open: runs.some(r => r.twice) || E.runsOpen.has(x.id), ontoggle: e => { if (e.target.open) E.runsOpen.add(x.id); else E.runsOpen.delete(x.id); } },
      h('summary', null, h('h4', null, tr('CORSE'), ' ', h('span', { class: 'dim', text: trn('{n} corsa', '{n} corse', runs.length) }))));
    if (!runs.length) { wrap.append(h('p', { class: 'dim', text: tr('Ancora nessuna corsa: mettile da una sessione (bottone ESPERIMENTO) o con il marcatore.') })); return wrap; }
    const ul = h('ul', { class: 'sess' });
    const vname = id => (x.variants.find(v => v.id === id) || {}).name || '?';
    for (const r of runs) {
      const li = h('li', null, h('span', { class: 'when', text: when(r.t) }), h('span', { class: 'ttl', text: sessionTitle(r.sid) }),
        h('b', { text: vname(r.variant) }), h('small', { text: HOW()[r.how] }));
      if (r.twice) {
        const { on, mn } = twiceNames(r, x);
        li.append(h('span', { class: 'twice', text: tr('messa due volte: {a} dall\'ufficio, {b} nella prima richiesta. Non conta finché non scegli.', { a: on, b: mn }) }),
          h('button', { type: 'button', disabled: E.busy, onclick: () => send({ op: 'resolve', sid: r.sid, keep: 'office' }) }, tr('TIENI L\'UFFICIO')),
          h('button', { type: 'button', disabled: E.busy, onclick: () => send({ op: 'resolve', sid: r.sid, keep: 'marker' }) }, tr('TIENI IL MARCATORE')));
      }
      li.append(h('button', { type: 'button', disabled: E.busy, 'aria-label': tr('Togli la corsa'), onclick: () => send({ op: 'untag', sid: r.sid }) }, tr('TOGLI')));
      ul.append(li);
    }
    wrap.append(ul);
    return wrap;
  }
  function resultsView(x) {
    const st = E.results.get(x.id);
    const wrap = h('div', { class: 'res' }, h('h4', { text: tr('RISULTATI') }));
    if (!st || st.loading) { wrap.append(h('p', { class: 'dim', text: tr('Controllo le corse e calcolo…') })); return wrap; }
    if (st.error) { wrap.append(h('p', { class: 'bad', text: st.error })); return wrap; }
    const R = st.data.result;
    for (const t of R.head) wrap.append(h('p', { class: 'honest', text: t }));
    for (const w of R.warnings) wrap.append(h('p', { class: 'warn', text: w.text }));
    const vs = h('ul', { class: 'rvars' });
    for (const v of R.variants) {
      const li = h('li', null, h('b', { text: v.name }), ' ', h('span', { class: 'dim', text: v.layerText + ' · ' + v.runs + (v.dates ? ' · ' + v.dates : '') }));
      if (v.ref) li.append(h('p', { class: 'dim', text: v.ref }));
      if (v.versions) li.append(h('p', { class: 'dim', text: v.versions }));
      for (const d of v.deviating) li.append(h('p', { class: 'note', text: d }));
      vs.append(li);
    }
    wrap.append(vs);
    for (const t of R.leftOut) wrap.append(h('p', { class: 'note', text: t }));
    for (const t of R.late) wrap.append(h('p', { class: 'dim', text: t }));
    const TW = TIER();
    for (const c of R.comparisons) {
      const cs = h('div', { class: 'cmp' }, h('h5', { text: c.title }));
      for (const s of c.status) cs.append(h('p', { class: 'st st-' + s.kind, text: s.text }));
      const ul = h('ul', { class: 'rows' });
      for (const r of c.rows) {
        const li = h('li', { class: 'row' + (r.primary ? ' prim' : '') },
          h('div', { class: 'el' }, h('span', { class: 'on', text: (r.primary ? tr('PRINCIPALE') + ' · ' : '') + r.name }), TW[r.tier] ? h('span', { class: 'tier' + (r.tier === 'supports' ? ' yes' : ''), text: TW[r.tier] }) : null, r.unclean && r.tier !== 'few' && r.tier !== 'unreadable' ? h('span', { class: 'tier', text: tr('ESPERIMENTO NON PULITO O CONTROLLATO IN PARTE') }) : null));
        if (r.values) li.append(h('p', { text: r.values + ' · ' + r.diff + ' · ' + r.n }));
        li.append(h('p', { class: r.tier === 'supports' ? 'verdict' : 'dim', text: r.text }));
        if (r.note) li.append(h('p', { class: 'dim', text: r.note }));
        if (r.advised) {
          li.append(h('p', { class: 'dim', text: r.advised.text + (r.advised.basis ? ' (' + r.advised.basis + ')' : '') }));
          if (r.advised.mdd) li.append(h('p', { class: 'dim', text: r.advised.mdd }));
        }
        ul.append(li);
      }
      cs.append(ul);
      // il peso degli strati (K7): descrittivo, sotto un titolo suo, senza gradini
      if (c.weights) {
        const w = c.weights;
        cs.append(h('h5', { text: w.title }), h('p', { class: 'dim', text: w.note }));
        if (w.sentence) cs.append(h('p', { class: 'note', text: w.sentence }));
        for (const t of w.setup) cs.append(h('p', { text: t }));
        if (w.cpc) cs.append(h('p', { text: w.cpc }));
        const wl = h('ul', { class: 'rows' });
        for (const r of w.rows) {
          const li = h('li', { class: 'row' }, h('div', { class: 'el' }, h('span', { class: 'on', text: r.name })));
          li.append(h('p', { class: r.values ? '' : 'dim', text: r.values ? r.values + ' · ' + r.diff + ' · ' + r.n : r.text }));
          if (r.note) li.append(h('p', { class: 'dim', text: r.note }));
          wl.append(li);
        }
        cs.append(wl);
      }
      wrap.append(cs);
    }
    wrap.append(h('p', { class: 'dim', text: R.next.text }));
    for (const t of R.foot) wrap.append(h('p', { class: 'dim', text: t }));
    wrap.append(h('p', { class: 'scope', text: R.tail }));
    return wrap;
  }
})();
