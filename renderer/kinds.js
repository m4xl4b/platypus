// I tipi di lavoro (2.21, K3 di docs/plans/2.21-session-comparison.md): le sessioni si confrontano solo dentro lo
// stesso tipo. Si apre con openKinds() dall'archivio (il seminterrato, -1). Legge GET /api/kinds e manda le operazioni
// a POST /api/kinds (crea, metti, togli, rinomina, unisci, dividi).
// DI PROPOSITO qui non c'è nessun risultato (né esiti, né costi, né errori): i gruppi si decidono prima di guardare i
// numeri, altrimenti si fabbricano associazioni (regola 9 dello statistico, CMP-STAT-5). Solo nomi, origine, quante
// sessioni, date, titoli (quelli dell'archivio), lingua e lunghezza della prima richiesta a fasce. I risultati stanno negli
// SCHEMI (2.21, K5, renderer/patterns.js), una finestra a parte che si apre da ogni tipo o da un progetto.
// Ogni valore entra con textContent o come nodo di testo: mai HTML costruito con i dati (nomi, titoli).
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const LOCALE = (window.AO_I18N && AO_I18N.locale) || 'it-IT';
  const PAGE = 100; // righe per volta nell'elenco delle sessioni senza tipo
  const K = { open: false, data: null, titles: new Map(), error: null, loading: false, busy: false, msg: null,
    merge: new Set(), picked: new Map(), free: new Set(), open1: new Set(), renaming: null, shown: PAGE };
  const box = () => $('#kinds');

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
  const SOURCE = () => ({ label: tr('ETICHETTA'), p9: tr('STESSA PRIMA RICHIESTA'), experiment: tr('ESPERIMENTO') });
  const SOURCE_HELP = () => ({
    label: tr('Un tipo fatto da te: ci stanno le sessioni che hai scelto.'),
    p9: tr('Un tipo nato da solo: sessioni dello stesso progetto che cominciano con la stessa richiesta.'),
    experiment: tr('Le sessioni di un esperimento.'),
  });
  const LEN = () => ({ short: tr('richiesta corta'), medium: tr('richiesta media'), long: tr('richiesta lunga') });
  const LANG = () => ({ it: tr('italiano'), en: tr('inglese'), other: tr('altra lingua') });
  const REASON = () => ({
    session: tr('Una delle sessioni non è ancora nello storico di Platypus: riprova tra qualche minuto.'),
    merged: tr('Quel tipo è già stato unito a un altro: ricarica.'),
    automatic: tr('Questa sessione sta nel tipo per la sua prima richiesta: per toglierla dividi il tipo, oppure mettila in un altro tipo.'),
    experiment: tr('Questa sessione fa parte di un esperimento: il suo tipo lo decide l\'esperimento.'),
    'too-many': tr('Troppe sessioni o regole in un tipo solo.'),
    'not-member': tr('Alcune sessioni scelte non sono più in questo tipo: ricarica.'),
    all: tr('Per dividere scegli alcune sessioni del tipo, non tutte.'),
    'not-placed': tr('Questa sessione non sta in nessun tipo.'),
    store: tr('Lo storico non ha salvato il cambio: riprova.'),
  });
  function kindName(k) {
    const n = K.data && K.data.names && K.data.names[k.id];
    if (n) return n;
    const projs = (k.projects || []).map(p => (K.data.projects && K.data.projects[p]) || '').filter(Boolean);
    if (k.source === 'p9') return tr('Stessa prima richiesta · {project}', { project: projs[0] || tr('progetto') });
    return tr('Tipo senza nome · {tag}', { tag: k.id.slice(0, 4) });
  }
  function sessionLine(s) {
    const a = K.titles.get(s.sid);
    const title = a && a.title ? a.title : tr('sessione {id}', { id: s.sid.slice(0, 8) });
    const proj = (K.data.projects && K.data.projects[s.project]) || (a && a.project) || '';
    const bits = [proj, s.lang && LANG()[s.lang], s.len && LEN()[s.len]].filter(Boolean).join(' · ');
    return [h('span', { class: 'when', text: when(s.t) }), h('span', { class: 'ttl', text: title }), bits ? h('small', { text: bits }) : null];
  }

  // ---------------------------------------------------------------- aprire, chiudere, caricare
  // il resto della pagina non si raggiunge con Tab mentre il pannello è aperto; alla chiusura il focus torna dov'era
  // (CMP-KINDS-2)
  let before = null, inerted = [];
  function shut(on) {
    for (const e of inerted) e.inert = false;
    inerted = [];
    if (!on) return;
    for (let n = box(); n && n.parentElement; n = n.parentElement) {
      for (const sib of n.parentElement.children) if (sib !== n && !sib.inert && sib.tagName !== 'SCRIPT') { sib.inert = true; inerted.push(sib); }
    }
  }
  window.openKinds = function () {
    K.open = true; K.error = null; K.msg = null;
    before = document.activeElement;
    const el = box();
    el.hidden = false;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', tr('TIPI DI LAVORO'));
    el.tabIndex = -1;
    shut(true);
    el.focus();
    load();
  };
  window.closeKinds = function () {
    K.open = false;
    const e = box();
    if (e) e.hidden = true;
    shut(false);
    if (before && before.isConnected && typeof before.focus === 'function') before.focus();
    before = null;
  };
  window.kindsOpen = () => K.open;

  async function load() {
    K.loading = true; render();
    try {
      const [r, a] = await Promise.all([apiFetch('/api/kinds'), apiFetch('/api/archive').catch(() => null)]);
      const j = await r.json();
      if (j && j.ok) { K.data = j; K.error = null; } else K.error = tr('Non sono riuscito a leggere i tipi di lavoro.');
      if (a) { try { const list = await a.json(); if (Array.isArray(list)) K.titles = new Map(list.filter(x => x && x.id).map(x => [x.id, { title: x.kind === 'cowork' ? (x.title || x.project) : x.title, project: x.project }])); } catch {} }
    } catch { K.error = tr('Server non raggiungibile'); }
    K.loading = false;
    cleanPicks();
    if (K.open) render();
  }
  // le scelte che non valgono più (tipi spariti, sessioni spostate)
  function cleanPicks() {
    if (!K.data) return;
    const ids = new Set(K.data.kinds.map(k => k.id));
    for (const id of [...K.merge]) if (!ids.has(id)) K.merge.delete(id);
    for (const id of [...K.picked.keys()]) if (!ids.has(id)) K.picked.delete(id);
    for (const id of [...K.open1]) if (!ids.has(id)) K.open1.delete(id);
    const free = new Set(K.data.sessions.filter(s => !s.kind).map(s => s.sid));
    for (const sid of [...K.free]) if (!free.has(sid)) K.free.delete(sid);
  }
  async function send(body, done) {
    if (K.busy) return;
    K.busy = true; K.msg = null; render();
    let r;
    try { r = await api('/api/kinds', body); } catch { r = { ok: false }; }
    K.busy = false;
    if (r && r.ok && Array.isArray(r.kinds)) { K.data = r; cleanPicks(); if (done) done(r.result || {}); }
    else {
      // un codice del motore ha la sua frase; api() dà già la frase se il server non risponde
      const why = r && typeof r.reason === 'string' ? r.reason : '';
      K.msg = { bad: true, text: REASON()[why] || (/^[a-z-]{1,20}$/.test(why) || !why ? tr('Richiesta non valida.') : why) };
    }
    if (K.open) render();
  }

  // ---------------------------------------------------------------- il pannello
  function head() {
    const n = K.data ? K.data.kinds.length : 0;
    return h('header', { class: 'phead' },
      h('h3', { text: (K.data ? tr('TIPI DI LAVORO · {n}', { n }) : tr('TIPI DI LAVORO')) + (K.data && K.data.demo ? ' [DEMO]' : '') }), // dati inventati: lo dice il titolo (R22-DEMO-2)
      h('button', { type: 'button', class: 'rl', title: tr('Rilegge i tipi e le sessioni'), onclick: () => load() }, tr('RICARICA')),
      h('button', { type: 'button', class: 'x', 'aria-label': tr('Chiudi'), title: tr('Chiudi'), onclick: () => closeKinds() }, 'X'));
  }
  function render() {
    const el = box();
    if (!el) return;
    const list = el.querySelector('.list');
    const scroll = list ? list.scrollTop : 0;
    el.replaceChildren(head());
    if (K.loading && !K.data) { el.append(h('p', { class: 'dim', text: tr('Leggo i tipi di lavoro…') })); return; }
    if (K.error) { el.append(h('p', { class: 'bad', text: K.error })); return; }
    if (!K.data) return;
    el.append(h('p', { class: 'honest', text: tr('Le sessioni si confrontano solo dentro lo stesso tipo di lavoro. Un tipo nasce da solo quando due sessioni dello stesso progetto cominciano con la stessa richiesta; oppure lo fai tu, scegliendo le sessioni. Qui non si vedono risultati, di proposito: i gruppi si decidono prima di guardare i numeri.') }));
    // la strada per i risultati parte da qui (CMP-UX-13)
    if (window.openPatterns) el.append(h('p', { class: 'honest', text: tr('I risultati stanno negli SCHEMI: un bottone per ogni tipo e, in fondo, gli schemi per progetto.') }));
    el.append(h('p', { class: 'scope', text: tr('Un progetto da solo non è un tipo di lavoro: mescola lavori diversi, e una differenza potrebbe venire dal lavoro e non da come è stato fatto.') }));
    if (K.msg) el.append(h('p', { class: K.msg.bad ? 'warn' : 'dim', role: 'status', text: K.msg.text }));
    if (K.data.truncated) el.append(h('p', { class: 'warn', text: tr('Qui ci sono solo le {n} sessioni più recenti: le più vecchie non entrano nei tipi automatici, ma restano nei tipi dove le hai messe tu.', { n: K.data.maxScan || 5000 }) }));
    const body = h('div', { class: 'list' });
    body.append(...[kindsSection(), unplacedSection(), freeSection(), projectsSection()].filter(Boolean)); // una sezione vuota è null (CMP-KINDS-1)
    body.append(h('p', { class: 'dim foot', text: tr('Una sessione ripresa (claude --resume) di solito esce dal suo tipo automatico, perché la sua prima richiesta nuova è un «continua»: mettila tu nel tipo giusto. I nomi dei tipi restano solo nelle opzioni di Platypus, mai nello storico.') }));
    el.append(body);
    body.scrollTop = scroll;
  }
  function enoughHint(k) {
    const min = K.data.minPatterns || 20;
    return k.usable >= min
      ? trn('{n} sessione utilizzabile: abbastanza per guardare molte sessioni insieme', '{n} sessioni utilizzabili: abbastanza per guardare molte sessioni insieme', k.usable)
      : trn('{n} sessione utilizzabile: pochi dati per guardare molte sessioni insieme (ne servono {min}); il confronto tra due sessioni funziona comunque', '{n} sessioni utilizzabili: pochi dati per guardare molte sessioni insieme (ne servono {min}); il confronto tra due sessioni funziona comunque', k.usable, { min });
  }
  function kindsSection() {
    const sec = h('section', { class: 'kinds' });
    const kinds = K.data.kinds;
    sec.append(h('h4', null, tr('TIPI'), ' ', h('span', { class: 'dim', text: trn('{n} tipo', '{n} tipi', kinds.length) })));
    if (!kinds.length) { sec.append(h('p', { class: 'dim', text: tr('Ancora nessun tipo. Nascono da soli quando due sessioni di un progetto cominciano con la stessa richiesta; oppure scegli qui sotto alcune sessioni senza tipo e premi NUOVO TIPO.') })); return sec; }
    const canMerge = K.merge.size >= 2 && !K.busy;
    sec.append(h('div', { class: 'bar' },
      h('button', { type: 'button', disabled: !canMerge, title: tr('Unisce i tipi scelti in un tipo nuovo: i risultati fatti prima diranno che i gruppi sono cambiati'),
        onclick: () => send({ op: 'merge', kinds: [...K.merge] }, () => { K.merge.clear(); K.msg = { text: tr('Tipi uniti.') }; }) }, tr('UNISCI I TIPI SCELTI')),
      h('span', { class: 'dim', text: K.merge.size ? trn('{n} tipo scelto', '{n} tipi scelti', K.merge.size) : tr('Scegli due o più tipi per unirli.') })));
    const byId = new Map(K.data.sessions.map(s => [s.sid, s]));
    for (const k of kinds) sec.append(kindRow(k, byId));
    return sec;
  }
  function kindRow(k, byId) {
    const name = kindName(k);
    const open = K.open1.has(k.id);
    const picked = K.picked.get(k.id) || new Set();
    const row = h('div', { class: 'ktype' + (open ? ' open' : ''), 'data-id': k.id });
    const cb = h('input', { type: 'checkbox', 'aria-label': tr('Scegli il tipo {name} per unirlo', { name }), onchange: e => { if (e.target.checked) K.merge.add(k.id); else K.merge.delete(k.id); render(); } });
    cb.checked = K.merge.has(k.id);
    const top = h('div', { class: 'top' }, cb,
      K.renaming === k.id ? renameBox(k, name) : h('b', { class: 'name', text: name }),
      h('span', { class: 'src s-' + k.source, title: SOURCE_HELP()[k.source] || '', text: SOURCE()[k.source] || k.source }),
      h('span', { class: 'n', text: trn('{n} sessione', '{n} sessioni', k.n) }),
      h('span', { class: 'acts' },
        K.renaming === k.id ? null : h('button', { type: 'button', disabled: K.busy, onclick: () => { K.renaming = k.id; render(); } }, tr('RINOMINA')),
        window.openPatterns ? h('button', { type: 'button', 'aria-label': tr('SCHEMI · {name}', { name }), title: tr('Gli schemi di questo tipo: com\'erano fatte le sessioni contro come sono andate, in una finestra a parte'), onclick: () => openPatterns({ kind: k.id, name }) }, tr('SCHEMI')) : null,
        h('button', { type: 'button', 'aria-expanded': open ? 'true' : 'false', onclick: () => { if (open) K.open1.delete(k.id); else K.open1.add(k.id); render(); } }, open ? tr('CHIUDI') : tr('SESSIONI'))));
    row.append(top);
    row.append(h('p', { class: k.usable >= (K.data.minPatterns || 20) ? 'hint ok' : 'hint', text: enoughHint(k) }));
    if (k.split) row.append(h('p', { class: 'dim', text: tr('Diviso: le sessioni nuove con la stessa prima richiesta restano da sistemare, finché non le metti tu.') }));
    if (!open) return row;
    const ul = h('ul', { class: 'sess' });
    for (const sid of k.sessions) {
      const s = byId.get(sid);
      if (!s) continue;
      const c = h('input', { type: 'checkbox', 'aria-label': tr('Scegli la sessione'), onchange: e => { const p = K.picked.get(k.id) || new Set(); if (e.target.checked) p.add(sid); else p.delete(sid); K.picked.set(k.id, p); render(); } });
      c.checked = picked.has(sid);
      ul.append(h('li', null, c, ...sessionLine(s), h('i', { class: 'how', text: s.source === 'label' ? tr('messa da te') : s.source === 'p9' ? tr('stessa prima richiesta') : '' })));
    }
    row.append(ul);
    const sel = [...picked].filter(sid => k.sessions.includes(sid));
    const placedSel = sel.filter(sid => (byId.get(sid) || {}).source === 'label');
    row.append(h('div', { class: 'bar' },
      h('button', { type: 'button', disabled: K.busy || !sel.length || sel.length >= k.n, title: tr('Le sessioni scelte vanno in un tipo nuovo; le altre restano qui'),
        onclick: () => send({ op: 'split', kind: k.id, sessions: sel }, () => { K.picked.delete(k.id); K.msg = { text: tr('Tipo diviso: le sessioni scelte sono in un tipo nuovo.') }; }) }, tr('DIVIDI: LE SCELTE IN UN TIPO NUOVO')),
      h('button', { type: 'button', disabled: K.busy || !placedSel.length || placedSel.length !== sel.length, title: tr('Toglie dal tipo le sessioni che ci hai messo tu'),
        onclick: () => send({ op: 'unassign', sessions: placedSel }, () => { K.picked.delete(k.id); }) }, tr('TOGLI DAL TIPO')),
      h('span', { class: 'dim', text: sel.length ? trn('{n} sessione scelta', '{n} sessioni scelte', sel.length) : tr('Scegli le sessioni da spostare.') })));
    return row;
  }
  function renameBox(k, name) {
    const inp = h('input', { type: 'text', maxlength: '60', 'aria-label': tr('Nome del tipo'), placeholder: tr('Nome del tipo') });
    inp.value = (K.data.names && K.data.names[k.id]) || '';
    const save = () => send({ op: 'rename', kind: k.id, name: inp.value }, () => { K.renaming = null; });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { e.stopPropagation(); K.renaming = null; render(); } });
    // il fuoco va nel campo, con il nome già selezionato: si scrive sopra (anche quando è lungo 60 caratteri, il massimo)
    setTimeout(() => { if (inp.isConnected) { inp.focus(); inp.select(); } }, 0);
    return h('span', { class: 'rename' }, inp,
      h('button', { type: 'button', onclick: save }, tr('SALVA')),
      h('button', { type: 'button', onclick: () => { K.renaming = null; render(); } }, tr('ANNULLA')));
  }
  // un menu dei tipi, per mettere una o più sessioni in un tipo
  function kindSelect(label) {
    const s = h('select', { 'aria-label': label });
    s.append(h('option', { value: '', text: tr('metti in…') }));
    for (const k of K.data.kinds) s.append(h('option', { value: k.id, text: kindName(k) + ' (' + k.n + ')' }));
    return s;
  }
  function unplacedSection() {
    const list = K.data.sessions.filter(s => s.unplaced);
    if (!list.length) return null;
    const sec = h('section', { class: 'unplaced' });
    sec.append(h('h4', null, tr('DA SISTEMARE'), ' ', h('span', { class: 'dim', text: trn('{n} sessione', '{n} sessioni', list.length) })));
    sec.append(h('p', { class: 'dim', text: tr('Hanno la stessa prima richiesta di un tipo che hai diviso: Platypus non sa da che parte stanno. Mettile tu.') }));
    const names = new Map(K.data.kinds.map(k => [k.id, kindName(k)]));
    const ul = h('ul', { class: 'sess' });
    for (const s of list) {
      const sel = kindSelect(tr('Tipo per questa sessione'));
      const near = (s.near || []).map(id => names.get(id)).filter(Boolean).join(' / ');
      ul.append(h('li', null, ...sessionLine(s), near ? h('i', { class: 'how', text: tr('come {kinds}', { kinds: near }) }) : null, sel,
        h('button', { type: 'button', disabled: K.busy, onclick: () => { if (sel.value) send({ op: 'assign', kind: sel.value, sessions: [s.sid] }); } }, tr('METTI'))));
    }
    sec.append(ul);
    return sec;
  }
  // gli SCHEMI di un progetto intero (2.21, K5): un ambito, non un tipo (tipi di lavoro diversi mescolati)
  function projectsSection() {
    if (!window.openPatterns) return null;
    const by = new Map();
    for (const s of K.data.sessions) {
      if (!s.project) continue;
      const x = by.get(s.project) || { n: 0, usable: 0 };
      x.n++; if (s.usable) x.usable++;
      by.set(s.project, x);
    }
    if (!by.size) return null;
    const min = K.data.minPatterns || 20;
    const sec = h('section', { class: 'projects' });
    sec.append(h('h4', null, tr('SCHEMI PER PROGETTO'), ' ', h('span', { class: 'dim', text: trn('{n} progetto', '{n} progetti', by.size) })));
    sec.append(h('p', { class: 'dim', text: tr('Un progetto intero mescola tipi di lavoro diversi: gli schemi lo dicono in testa. Dentro un tipo il confronto è più pulito.') }));
    const ul = h('ul', { class: 'sess' });
    const names = K.data.projects || {};
    for (const [key, x] of [...by].sort((a, b) => b[1].usable - a[1].usable || (a[0] < b[0] ? -1 : 1))) {
      const name = names[key] || tr('progetto');
      ul.append(h('li', null, h('span', { class: 'ttl', text: name }),
        h('small', { text: x.usable >= min ? trn('{n} sessione utilizzabile', '{n} sessioni utilizzabili', x.usable) : trn('{n} sessione utilizzabile: pochi dati (ne servono {min})', '{n} sessioni utilizzabili: pochi dati (ne servono {min})', x.usable, { min }) }),
        h('button', { type: 'button', 'aria-label': tr('SCHEMI · {name}', { name }), title: tr('Gli schemi di tutto il progetto, in una finestra a parte'), onclick: () => openPatterns({ project: key, name }) }, tr('SCHEMI'))));
    }
    sec.append(ul);
    return sec;
  }
  function freeSection() {
    const list = K.data.sessions.filter(s => !s.kind && !s.unplaced);
    const sec = h('section', { class: 'free' });
    sec.append(h('h4', null, tr('SENZA TIPO'), ' ', h('span', { class: 'dim', text: trn('{n} sessione', '{n} sessioni', list.length) })));
    if (!list.length) { sec.append(h('p', { class: 'dim', text: tr('Ogni sessione con un\'impronta sta in un tipo.') })); return sec; }
    const sel = kindSelect(tr('Tipo per le sessioni scelte'));
    const picked = [...K.free];
    sec.append(h('div', { class: 'bar' },
      h('button', { type: 'button', disabled: K.busy || !picked.length, title: tr('Un tipo nuovo con le sessioni scelte'),
        onclick: () => send({ op: 'create', sessions: picked }, r => { K.free.clear(); if (r.id) { K.open1.add(r.id); K.renaming = r.id; } K.msg = { text: tr('Tipo nuovo: dagli un nome.') }; }) }, tr('NUOVO TIPO')),
      sel,
      h('button', { type: 'button', disabled: K.busy || !picked.length, onclick: () => { if (sel.value) send({ op: 'assign', kind: sel.value, sessions: picked }, () => K.free.clear()); } }, tr('METTI')),
      h('span', { class: 'dim', text: picked.length ? trn('{n} sessione scelta', '{n} sessioni scelte', picked.length) : tr('Scegli le sessioni.') })));
    const ul = h('ul', { class: 'sess' });
    for (const s of list.slice(0, K.shown)) {
      const c = h('input', { type: 'checkbox', 'aria-label': tr('Scegli la sessione'), onchange: e => { if (e.target.checked) K.free.add(s.sid); else K.free.delete(s.sid); render(); } });
      c.checked = K.free.has(s.sid);
      ul.append(h('li', null, c, ...sessionLine(s)));
    }
    sec.append(ul);
    if (list.length > K.shown) sec.append(h('button', { type: 'button', onclick: () => { K.shown += PAGE; render(); } }, tr('ALTRE {n}', { n: Math.min(PAGE, list.length - K.shown) })));
    return sec;
  }
})();
