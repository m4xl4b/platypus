// Gli SCHEMI: molte sessioni insieme (2.21, K5 di docs/plans/2.21-session-comparison.md). Si apre con
// openPatterns({ kind, name }) da una riga dei TIPI DI LAVORO, oppure openPatterns({ project, name }) per un progetto intero.
// Legge GET /api/patterns: le righe le scrive il motore (compare/patterns.js), con le parole dello statistico; qui si
// mettono in pagina. Per ogni esito: le righe che spiccano, quelle che potrebbero essere il caso, e le altre ripiegate.
// Gli interruttori dei livelli nascondono righe e basta: il conto dei confronti (la correzione) non cambia, lo fa il
// motore su tutta la vista. Nessun colore dice "meglio" o "peggio": i gradini sono parole.
// Se lo stesso tipo si riapre e i gruppi sono cambiati da allora (rev), lo si dice.
// Ogni valore entra con textContent o come nodo di testo: mai HTML costruito con i dati.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const LAYERS = ['prompt', 'context', 'harness', 'loop'];
  const P = { open: false, scope: null, data: null, error: null, loading: false, seq: 0, layers: { prompt: true, context: true, harness: true, loop: true }, seen: new Map() };
  const box = () => $('#patterns');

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

  // ---------------------------------------------------------------- le parole
  const LAYER_NAME = () => ({ prompt: tr('PROMPT'), context: tr('CONTESTO'), harness: tr('HARNESS'), loop: tr('LOOP') });
  const LABEL_HELP = () => ({ measured: tr('misurato: letto così com\'è'), derived: tr('derivato: calcolato esattamente da dati letti'), estimated: tr('stimato: una regola euristica, con il suo errore') });
  const REASON = () => ({
    scope: tr('Richiesta non valida.'),
    param: tr('Richiesta non valida.'),
    kind: tr('Questo tipo di lavoro non c\'è più.'),
    merged: tr('Questo tipo di lavoro è stato unito a un altro: i gruppi sono cambiati.'),
    project: tr('Questo progetto non è nello storico di Platypus.'),
    store: tr('Lo storico non ha risposto: riprova.'),
  });

  // ---------------------------------------------------------------- aprire, chiudere
  // il resto della pagina non si raggiunge con Tab; alla chiusura il focus torna dov'era. Aperti dai tipi di lavoro, che
  // hanno già reso inerte il resto (anche questo pannello): lo si sblocca qui e lo si rimette com'era alla chiusura
  let before = null, inerted = [], wasInert = false;
  function shut(on) {
    for (const e of inerted) e.inert = false;
    inerted = [];
    if (!on) return;
    for (let n = box(); n && n.parentElement; n = n.parentElement) {
      for (const sib of n.parentElement.children) if (sib !== n && !sib.inert && sib.tagName !== 'SCRIPT') { sib.inert = true; inerted.push(sib); }
    }
  }
  // scope: { kind, name } oppure { project, name }
  window.openPatterns = function (scope) {
    if (!scope || (!scope.kind && !scope.project)) return;
    if (!P.open) { before = document.activeElement; wasInert = !!box().inert; }
    P.open = true; P.scope = scope; P.data = null; P.error = null; P.seq++;
    const el = box();
    el.inert = false;
    el.hidden = false;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', tr('SCHEMI'));
    el.tabIndex = -1;
    shut(true);
    el.focus();
    load();
  };
  window.closePatterns = function () {
    P.open = false; P.seq++;
    const el = box();
    if (el) { el.hidden = true; el.inert = wasInert && !!(window.kindsOpen && kindsOpen()); }
    shut(false);
    if (before && before.isConnected && typeof before.focus === 'function') before.focus();
    before = null;
  };
  window.patternsOpen = () => P.open;

  const scopeKey = s => (s.kind ? 'k:' + s.kind : 'p:' + s.project);
  async function load() {
    const seq = ++P.seq;
    P.loading = true; P.error = null;
    render();
    const s = P.scope;
    const q = new URLSearchParams(s.kind ? { kind: s.kind } : { project: s.project });
    // quello che si è visto l'ultima volta per lo stesso ambito: il motore dice se i gruppi sono cambiati da allora
    const seen = P.seen.get(scopeKey(s));
    if (seen) { if (s.kind) q.set('rev', String(seen.rev || 0)); else { q.set('n', String(seen.n || 0)); q.set('last', String(seen.lastT || 0)); } }
    try {
      const r = await apiFetch('/api/patterns?' + q);
      let j = null;
      try { j = await r.json(); } catch {}
      if (seq !== P.seq) return;
      if (j && j.ok) { P.data = j; P.seen.set(scopeKey(s), { rev: j.scope.rev, n: j.scope.n, lastT: j.scope.lastT }); }
      else { P.data = null; P.error = (j && REASON()[j.reason]) || tr('Richiesta non valida.'); P.mergedInto = j && j.mergedInto ? j.mergedInto : null; }
    } catch { if (seq === P.seq) P.error = tr('Server non raggiungibile'); }
    if (seq !== P.seq) return;
    P.loading = false;
    if (P.open) render();
  }

  // ---------------------------------------------------------------- il pannello
  function head() {
    return h('header', { class: 'phead' },
      h('h3', { text: tr('SCHEMI') + (P.data && P.data.demo ? ' [DEMO]' : '') + (P.scope && P.scope.name ? ' · ' + P.scope.name : '') }), // dati inventati: lo dice il titolo (R22-DEMO-2)
      h('button', { type: 'button', class: 'rl', title: tr('Rilegge le impronte e rifà i conti'), onclick: () => load() }, tr('RICARICA')),
      h('button', { type: 'button', class: 'x', 'aria-label': tr('Chiudi'), title: tr('Chiudi'), onclick: () => closePatterns() }, 'X'));
  }
  function render() {
    const el = box();
    if (!el || !P.open) return;
    const list = el.querySelector('.list');
    const scroll = list ? list.scrollTop : 0;
    const act = document.activeElement;
    // chi aveva il fuoco: una casella di un livello per il suo livello (le quattro hanno lo stesso testo, vuoto), gli altri per
    // tag, classe e testo (CMP-PATTERNS-3: spuntare LOOP lascia il fuoco su LOOP, e Spazio cambia lo stesso livello)
    const ident = n => (n.dataset && n.dataset.layer ? 'layer|' + n.dataset.layer : n.tagName + '|' + n.className + '|' + n.textContent);
    const had = act && act !== el && el.contains(act) ? ident(act) : null;
    el.replaceChildren(head());
    const body = h('div', { class: 'list' });
    view(body);
    el.append(body);
    body.scrollTop = scroll;
    if (had !== null && !el.contains(document.activeElement)) {
      const same = [...el.querySelectorAll('button, input, summary')].find(n => ident(n) === had);
      (same || el.querySelector('.phead button') || el).focus();
    }
  }
  function view(body) {
    const s = P.scope;
    body.append(h('p', { class: 'honest' }, s.kind ? tr('Tipo di lavoro: ') : tr('Progetto: '), h('b', { text: s.name || (s.kind ? tr('tipo senza nome') : tr('progetto')) })));
    if (P.loading && !P.data) { body.append(h('p', { class: 'dim', role: 'status', text: tr('Leggo le impronte e faccio i conti… con molte sessioni può volerci qualche secondo.') })); return; }
    if (P.error) {
      body.append(h('p', { class: 'bad', role: 'alert', text: P.error }));
      if (P.mergedInto) body.append(h('button', { type: 'button', onclick: () => openPatterns({ kind: P.mergedInto, name: null }) }, tr('APRI IL TIPO UNITO')));
      return;
    }
    const d = P.data;
    if (!d) return;
    const r = d.result;
    if (d.changed) body.append(h('p', { class: 'warn', role: 'status', text: s.kind ? tr('I gruppi sono cambiati dall\'ultima volta che hai guardato questi schemi: i numeri qui sotto sono ricalcolati.') : tr('Ci sono sessioni nuove dall\'ultima volta che hai guardato questi schemi: i numeri qui sotto sono ricalcolati.') }));
    // la testa: l'ambito, quante sessioni e quanti confronti, la frase per il gradino vuoto, il limite di quello che si vede
    r.head.forEach((t, i) => body.append(h('p', { class: i === 0 && s.project ? 'scope' : 'reading', text: t })));
    if (!r.enough) return;
    // gli interruttori dei livelli: nascondono righe, non cambiano i conti
    const bar = h('div', { class: 'bar layers', role: 'group', 'aria-label': tr('Livelli da mostrare') });
    for (const l of LAYERS) {
      const cb = h('input', { type: 'checkbox', 'data-layer': l, onchange: e => { P.layers[l] = e.target.checked; render(); } });
      cb.checked = P.layers[l];
      bar.append(h('label', null, cb, ' ' + LAYER_NAME()[l]));
    }
    body.append(bar);
    body.append(h('p', { class: 'dim', text: tr('La lettera a sinistra dice com\'è stato ottenuto un valore: {legend}.', { legend: r.legend }) }));
    const vis = x => x.layers.some(l => P.layers[l]);
    let any = false;
    for (const o of r.outcomes) {
      const rows = o.rows.filter(vis), folded = o.folded.filter(vis);
      if (!rows.length && !folded.length) continue;
      any = true;
      const sec = h('section', { class: 'outcome' });
      sec.append(h('h4', { text: o.name, title: o.note || null }));
      if (o.note) sec.append(h('p', { class: 'dim', text: o.note }));
      if (rows.length) { const ul = h('ul', { class: 'rows' }); rows.forEach(x => ul.append(rowItem(x, r))); sec.append(ul); }
      if (folded.length) {
        const ul = h('ul', { class: 'rows folded' });
        folded.forEach(x => ul.append(rowItem(x, r)));
        sec.append(h('details', { class: 'none' }, h('summary', { text: folded.length === o.folded.length && !!rows.length === !!o.rows.length ? o.foldedText : rows.length ? trn('e {n} altro senza una differenza chiara', 'e altri {n} senza una differenza chiara', folded.length) : trn('{n} elemento senza una differenza chiara', '{n} elementi senza una differenza chiara', folded.length) }), ul));
      }
      body.append(sec);
    }
    if (!any) body.append(h('p', { class: 'dim', text: tr('Nessuna riga nei livelli scelti.') }));
    // un livello scelto senza righe: perché (CMP-UX-15)
    const has = new Set([...r.outcomes.flatMap(o => [...o.rows, ...o.folded]), ...r.times, ...r.versions].flatMap(x => x.layers));
    for (const l of LAYERS) {
      if (!P.layers[l] || has.has(l)) continue;
      body.append(h('p', { class: 'dim', text: l === 'prompt' && d.scope.hideFirst
        ? tr('{layer}: qui tutte le sessioni cominciano con la stessa richiesta, quindi il prompt non ha elementi da confrontare.', { layer: LAYER_NAME()[l] })
        : tr('{layer}: nessun elemento con abbastanza sessioni da tutte e due le parti.', { layer: LAYER_NAME()[l] }) }));
    }
    // cambiati una volta nel tempo: un prima e dopo, fuori dai gradini
    const times = r.times.filter(vis), versions = r.versions.filter(vis);
    if (times.length || versions.length) {
      const sec = h('section', { class: 'time' });
      sec.append(h('h4', null, tr('CAMBIATI UNA VOLTA NEL TEMPO'), ' ', h('span', { class: 'dim', text: tr('un prima e dopo, non un confronto') })));
      for (const x of [...times, ...versions]) {
        const li = h('div', { class: 'ba' });
        li.append(h('p', null, x.letter ? labelMark(x) : null, h('span', { text: x.text })));
        const ul = h('ul', { class: 'lines' });
        x.outcomes.forEach(t => ul.append(h('li', { text: t })));
        li.append(ul);
        if (x.near) li.append(h('p', { class: 'dim', text: x.near }));
        li.append(h('p', { class: 'dim', text: x.note }));
        sec.append(li);
      }
      body.append(sec);
    }
    const foot = h('div', { class: 'foot' });
    r.foot.forEach(t => foot.append(h('p', { class: 'dim', text: t })));
    body.append(foot);
  }
  function labelMark(o) {
    return h('i', { class: 'lab', title: LABEL_HELP()[o.label] || o.labelText || o.label, 'aria-label': o.labelText || o.label }, o.letter || '?');
  }
  function rowItem(x, r) {
    const li = h('li', { class: 'row t-' + x.tier });
    li.append(h('div', { class: 'el' }, labelMark(x), h('span', { class: 'name', text: x.element }),
      x.during ? h('small', { class: 'dur', title: tr('una scelta fatta durante la sessione, non prima'), text: tr('durante la sessione') }) : null));
    if (x.merged) li.append(h('p', { class: 'dim', text: x.merged }));
    li.append(h('p', { class: 'nums' }, h('span', { text: x.values }), ' · ', h('b', { text: x.diff }), ' · ', h('span', { class: 'dim', text: x.n })));
    // il gradino: l'etichetta corta, poi il resto della frase (le parole dello statistico e della revisione, intere)
    if (x.tier !== 'none') li.append(h('p', { class: 'tier' }, h('span', { class: 'tag', text: x.tierTag || x.tier }), x.tierRest ? ' ' + x.tierRest : null));
    for (const t of x.together || []) li.append(h('p', { class: 'dim tog', text: t }));
    // già annunciata nel report giornaliero (K8, una volta per riga, esito e revisione del tipo)
    if (x.noted) li.append(h('p', { class: 'dim noted', text: x.noted }));
    return li;
  }
})();
