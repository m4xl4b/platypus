// Il report di una sessione (2.20, P6 di docs/plans/2.20-session-report.md): chi ha approvato che cosa, in ordine,
// con le conseguenze stimate e quanto si possono disfare. Si apre con openSessionReport(sid) dalla bacheca del piano
// (REPORT) o da una riga dell'archivio. Legge /api/session-report (mai il testo); il testo va solo in un'esportazione,
// a richiesta, con le sue caselle. Ogni valore entra con textContent o come nodo di testo: mai HTML costruito con i dati della sessione.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const LOCALE = (window.AO_I18N && AO_I18N.locale) || 'it-IT';
  const PAGE = 300; // righe della timeline per volta
  const R = { open: false, sid: null, report: null, tab: 'summary', error: null, loading: false, shown: PAGE, filter: { agent: '', kind: '', who: '', cons: '' }, mark: null, exported: null, checked: null, busy: false };
  const box = () => $('#sreport');

  // ---------------------------------------------------------------- piccoli aiuti per il DOM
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
  const time = t => (t ? new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
  const when = t => (t ? new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const dur = ms => { if (!(ms > 0)) return '—'; const s = Math.round(ms / 1000); return s < 60 ? s + ' s' : s < 3600 ? Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s' : Math.floor(s / 3600) + ' h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + ' min'; };

  // ---------------------------------------------------------------- le parole del report
  const KIND = () => ({
    session: tr('SESSIONE'), prompt: tr('RICHIESTA'), mode: tr('MODALITÀ'), action: tr('AZIONE'), interruption: tr('INTERRUZIONE'),
    compaction: tr('COMPATTAZIONE'), checkpoint: tr('COPIA DI UN FILE'), denials: tr('RIFIUTI'), office: tr('UFFICIO'), platypus: tr('PLATYPUS'), reply: tr('RISPOSTA'),
  });
  const WHO = () => ({
    'human-once': tr('tu, una volta'), 'human-session': tr('tu, per la sessione'), 'human-always': tr('tu, per sempre'), human: tr('tu'),
    hook: tr('un hook'), rule: tr('una regola'), mode: tr('la modalità'), classifier: tr('il classificatore'), 'safety-check': tr('il controllo di sicurezza'),
    config: tr('la configurazione'), unknown: tr('non si sa'),
  });
  // ogni classe ha un segno oltre al colore
  const CONS = () => ({
    none: ['·', tr('nessuna')], reversible: ['↺', tr('reversibile')], 'reversible-with-effort': ['↺!', tr('reversibile con fatica')],
    irreversible: ['✗', tr('irreversibile')], unknown: ['?', tr('non si sa')],
  });
  const CONS_ORDER = ['irreversible', 'reversible-with-effort', 'reversible', 'unknown', 'none'];
  const WHY = () => ({
    'not-run': tr('non è partita'), 'read-only': tr('legge soltanto'), delegated: tr('affidata a un sottoagente: le sue azioni sono a parte'),
    checkpoint: tr('Claude Code ha una copia del file di prima'), failed: tr('non è riuscita'), 'no-checkpoint': tr('nessuna copia del file di prima'),
    'level-3': tr('un comando che Platypus conosce come irreversibile'), 'known-undo': tr('si disfa, con il comando giusto'), 'no-undo': tr('nessun modo noto per disfarla'),
    local: tr('cambia solo questo computer'), pushed: tr('è uscita dal computer (push): si disfa solo con un\'altra azione'), 'not-recognised': tr('un comando che Platypus non riconosce'),
    'external-effect': tr('un effetto fuori dal computer (un messaggio, un pagamento…)'), 'server-says-writes': tr('il server dice che scrive'),
    'read-verb': tr('il nome dice che legge'), 'mcp-unknown': tr('uno strumento MCP che Platypus non conosce'), 'no-outside-effect': tr('nessun effetto fuori da Claude Code'),
    'tool-unknown': tr('uno strumento che Platypus non conosce'),
  });
  const SEAL = () => ({
    unsealed: tr('non ancora sigillato'), intact: tr('sigillato, intatto'), grown: tr('sigillato, poi cresciuto (la sessione è andata avanti)'),
    changed: tr('sigillato, ma cambiato dopo il sigillo'),
  });
  const SIGN = { measured: '=', derived: 'Δ', estimated: '~' };
  const RESULT = () => ({ ok: tr('fatta'), error: tr('errore'), denied: tr('rifiutata'), interrupted: tr('interrotta') });
  const agentLabel = a => (a === 'main' ? tr('principale') : a || '—');
  const actorLabel = a => ({ human: tr('tu'), lead: tr('il capo squadra'), 'claude-code': 'Claude Code', platypus: 'Platypus' }[a] || agentLabel(a));
  function who(e) {
    const W = WHO();
    if (e.refusedBy) return { text: tr('rifiutata da {who}', { who: W[e.refusedBy] || e.refusedBy }), refused: true, by: e.refusedBy };
    if (e.approvedBy) return { text: W[e.approvedBy] || e.approvedBy, refused: false, by: e.approvedBy };
    return null;
  }
  function consBadge(c, why) {
    if (!c) return null;
    const [sign, label] = CONS()[c] || ['?', c];
    return h('span', { class: 'cons c-' + c, title: (why && WHY()[why]) || why || '' }, h('b', { text: sign }), ' ' + label);
  }
  function whoBadge(e) {
    const w = who(e);
    if (!w) return null;
    const src = e.source && e.source.approval;
    return h('span', { class: 'who' + (w.refused ? ' ref' : '') + (/^human/.test(w.by) ? ' hum' : ''), title: src ? (SIGN[src] || '') + ' ' + (HOW()[src] || src) : '' },
      src ? h('i', { text: SIGN[src] || '' }) : null, w.text, e.via === 'office' ? h('small', { text: ' · ' + tr('dall\'ufficio') }) : null);
  }
  const HOW = () => ({ measured: tr('misurato: Claude Code lo ha scritto'), derived: tr('dedotto dal risultato'), estimated: tr('stimato da Platypus') });

  // ---------------------------------------------------------------- aprire, chiudere, caricare
  window.openSessionReport = function (sid) {
    if (!sid) return;
    if (R.sid !== sid) { R.report = null; R.tab = 'summary'; R.filter = { agent: '', kind: '', who: '', cons: '' }; R.shown = PAGE; R.exported = null; R.checked = null; R.mark = null; }
    R.open = true; R.sid = sid; R.error = null;
    box().hidden = false;
    load();
  };
  window.closeSessionReport = function () { R.open = false; const e = box(); if (e) e.hidden = true; };
  window.sessionReportOpen = () => R.open;

  async function load() {
    R.loading = true; render();
    try {
      const r = await apiFetch('/api/session-report?sid=' + encodeURIComponent(R.sid));
      const j = await r.json();
      if (j && j.ok && j.report) { R.report = j.report; R.error = null; }
      else R.error = j && j.error === 'cowork' ? tr('Le sessioni di Cowork restano fuori dal report: Platypus non vede chi approva là.') : j && j.error === 'session' ? tr('Di questa sessione non c\'è né il transcript né il registro.') : tr('Non sono riuscito a fare il report.');
    } catch { R.error = tr('Server non raggiungibile'); }
    R.loading = false;
    if (R.open) render();
  }

  // ---------------------------------------------------------------- il pannello
  const TABS = () => [['summary', tr('RIEPILOGO')], ['oversight', tr('SUPERVISIONE')], ['consequences', tr('CONSEGUENZE')], ['timeline', tr('TIMELINE')], ['export', tr('ESPORTA')]];
  function head() {
    const c = R.report && R.report.cover;
    const title = c ? tr('REPORT DELLA SESSIONE · {name}', { name: c.project || '' }) : tr('REPORT DELLA SESSIONE');
    return h('header', { class: 'phead' }, h('h3', { text: title }),
      h('button', { type: 'button', class: 'rl', title: tr('Rifà il report: la sessione può essere andata avanti'), onclick: () => load() }, tr('RIFAI')),
      h('button', { type: 'button', class: 'x', 'aria-label': tr('Chiudi'), title: tr('Chiudi'), onclick: () => closeSessionReport() }, 'X'));
  }
  function render() {
    const el = box();
    if (!el) return;
    const list = el.querySelector('.list');
    const scroll = list ? list.scrollTop : 0;
    const keepScroll = R._lastTab === R.tab;
    R._lastTab = R.tab;
    el.replaceChildren(head());
    if (R.loading && !R.report) { el.append(h('p', { class: 'dim', text: tr('Ricostruisco la sessione…') })); return; }
    if (R.error) { el.append(h('p', { class: 'bad', text: R.error })); return; }
    if (!R.report) return;
    el.append(h('p', { class: 'honest', text: tr('Ricostruito dal transcript e dal registro di Platypus: chi ha approvato che cosa, in ordine. Le conseguenze sono stime: Platypus riconosce gli schemi che conosce e dice «non si sa» per il resto.') }));
    el.append(h('div', { class: 'tabs', role: 'tablist' }, TABS().map(([k, label]) =>
      h('button', { type: 'button', role: 'tab', 'data-tab': k, 'aria-selected': R.tab === k ? 'true' : 'false', class: R.tab === k ? 'on' : '', onclick: () => { R.tab = k; render(); } }, label))));
    const body = h('div', { class: 'list' });
    const draw = { summary, oversight, consequences, timeline, export: exportTab }[R.tab] || summary;
    draw(body, R.report);
    el.append(body);
    if (keepScroll) body.scrollTop = scroll;
    if (R.mark) { const row = body.querySelector('[data-id="' + CSS.escape(R.mark) + '"]'); if (row) { row.scrollIntoView({ block: 'center' }); } }
  }
  // dalle liste alla riga della timeline
  function goEvent(id) { R.tab = 'timeline'; R.filter = { agent: '', kind: '', who: '', cons: '' }; R.mark = id; const tl = R.report.timeline || []; const i = tl.findIndex(e => e.id === id); R.shown = Math.max(PAGE, i + 50); render(); }

  const sec = (title, n) => h('h4', null, title, n !== undefined ? h('span', { class: 'dim', text: ' ' + n }) : null);
  const none = text => h('p', { class: 'dim', text });
  function evList(items, extra) {
    if (!items || !items.length) return none(tr('Nessuna.'));
    return h('ul', { class: 'evs' }, items.map(e => h('li', null,
      h('button', { type: 'button', class: 'go', title: tr('Mostra nella timeline'), onclick: () => goEvent(e.id) }, time(e.t)), ' ',
      h('span', { class: 'ag', text: agentLabel(e.agent) }), ' ', h('code', { text: e.what || '' }), ' ',
      whoBadge(e), ' ', consBadge(e.consequence, e.why), extra ? extra(e) : null)));
  }
  function kv(rows) {
    return h('table', { class: 'kv' }, h('tbody', null, rows.filter(Boolean).map(([k, v, cls]) => h('tr', cls ? { class: cls } : null, h('th', { text: k }), h('td', null, v)))));
  }
  function counts(obj, label) {
    const ents = Object.entries(obj || {}).filter(([, n]) => n);
    if (!ents.length) return '—';
    return ents.sort((a, b) => b[1] - a[1]).map(([k, n]) => `${label(k)} ${n}`).join(' · ');
  }

  function summary(body, r) {
    const c = r.cover, s = r.summary, cov = c.coverage || {};
    if (c.demo) body.append(h('p', { class: 'warn', text: tr('Sessione della demo: dati finti.') }));
    body.append(sec(tr('LA SESSIONE')));
    body.append(kv([
      [tr('Sessione'), h('code', { text: c.session })],
      c.title ? [tr('Titolo'), c.title] : null,
      [tr('Progetto'), c.project || '—'],
      [tr('Da dove'), c.kind || '—'],
      [tr('Claude Code'), (c.claudeCode || []).join(', ') || '—'],
      [tr('Modalità'), (c.modes || []).join(', ') || '—'],
      (c.models || []).length ? [tr('Modelli'), c.models.join(', ')] : null,
      [tr('Inizio'), when(c.start)], [tr('Fine'), when(c.end)], [tr('Durata'), dur(c.duration)],
    ]));
    body.append(sec(tr('DA DOVE VIENE')));
    const sealCls = cov.sealed === 'changed' ? 'bad' : cov.sealed === 'intact' ? 'good' : '';
    body.append(kv([
      [tr('Fonte'), cov.from === 'transcript' ? tr('il transcript di Claude Code, più il registro di Platypus') : tr('solo il registro di Platypus: il transcript non c\'è più')],
      [tr('Ufficio'), cov.office ? tr('Platypus era aperto: sa che cosa hai risposto dall\'ufficio') : tr('Platypus non ha visto la sessione dal vivo')],
      [tr('Regole'), cov.rules ? tr('c\'è una fotografia delle regole dei permessi') : tr('nessuna fotografia delle regole')],
      [tr('Sigillo'), h('span', { class: sealCls }, (cov.sealed === 'changed' ? '✗ ' : cov.sealed === 'intact' ? '✓ ' : '') + (SEAL()[cov.sealed] || cov.sealed || '—'))],
      [tr('Fatto da'), 'Platypus ' + (c.platypus || '') + ' · ' + when(c.made)],
    ]));
    body.append(sec(tr('IN NUMERI')));
    const W = WHO(), C = CONS();
    body.append(h('div', { class: 'tiles' }, [
      [s.prompts, tr('richieste')], [s.actions, tr('azioni')], [s.errors, tr('errori')], [s.interruptions, tr('interruzioni')],
      [s.subagents, tr('sottoagenti')], [s.compactions, tr('compattazioni')],
      [s.irreversible, tr('irreversibili'), s.irreversible ? 'bad' : ''], [s.damage, tr('danni riconosciuti'), s.damage ? 'bad' : ''],
    ].map(([n, label, cls]) => h('div', { class: 'tile' + (cls ? ' ' + cls : '') }, h('b', { text: String(n || 0) }), h('span', { text: label })))));
    body.append(kv([
      [tr('Approvate da'), counts(s.approved, k => W[k] || k)],
      [tr('Rifiutate da'), counts(s.refused, k => W[k] || k)],
      [tr('Conseguenze'), counts(s.consequences, k => (C[k] || ['', k])[1])],
      [tr('Regole per sempre'), String(s.standingRules || 0)],
      [tr('Risposte dall\'ufficio in meno di un secondo'), String(s.fastOffice || 0)],
      [tr('Messaggi di Platypus agli agenti'), String(s.platypus || 0)],
      [tr('Domande dell\'interruzione a te'), String(s.questions || 0)],
    ]));
    body.append(sec(tr('CHE COSA NON SA')));
    body.append(h('ul', { class: 'lim' }, (r.limits || []).map(x => h('li', { text: x }))));
  }

  function oversight(body, r) {
    const o = r.oversight, W = WHO(), C = CONS();
    body.append(sec(tr('CHI È STATO CHIESTO'), (o.asked || []).length), h('p', { class: 'dim', text: tr('Le azioni per cui Claude Code ha chiesto il permesso a una persona, e la risposta.') }), evList(o.asked));
    body.append(sec(tr('REGOLE PER SEMPRE'), (o.standingRules || []).length), h('p', { class: 'dim', text: tr('Le volte in cui una risposta ha aggiunto una regola che vale anche dopo.') }), evList(o.standingRules));
    body.append(sec(tr('SENZA CHIEDERE')));
    const by = (o.withoutAsking && o.withoutAsking.byClass) || {};
    const rows = Object.keys(by);
    if (!rows.length) body.append(none(tr('Nessuna azione approvata senza chiedere.')));
    else body.append(h('table', { class: 'grid' },
      h('thead', null, h('tr', null, h('th', { text: tr('APPROVATA DA') }), CONS_ORDER.map(k => h('th', { class: 'c-' + k, title: C[k][1] }, h('b', { text: C[k][0] }), ' ' + C[k][1])))),
      h('tbody', null, rows.map(w => h('tr', null, h('th', { text: W[w] || w }), CONS_ORDER.map(k => h('td', { class: 'n' + (by[w][k] && k === 'irreversible' ? ' bad' : ''), text: by[w][k] ? String(by[w][k]) : '·' })))))));
    body.append(sec(tr('IRREVERSIBILI SENZA CHIEDERE'), (o.irreversibleWithoutAsking || []).length), evList(o.irreversibleWithoutAsking));
    body.append(sec(tr('FERMATE DALLA MACCHINA'), (o.refusedByMachine || []).length), h('p', { class: 'dim', text: tr('Rifiutate da una regola, dal classificatore o da un hook, senza chiedere a nessuno.') }),
      evList(o.refusedByMachine, e => (e.category ? h('small', { class: 'dim', text: ' · ' + e.category }) : null)));
    if (o.denials && o.denials.total) body.append(h('p', { text: tr('Rifiuti del classificatore contati da Claude Code: {n} (di fila: {c}).', { n: o.denials.total, c: o.denials.consecutive || 0 }) }));
    body.append(sec(tr('INTERRUZIONI'), (o.stops || []).length));
    if (!(o.stops || []).length) body.append(none(tr('Nessuna.')));
    else body.append(h('ul', { class: 'evs' }, o.stops.map(e => h('li', null, h('button', { type: 'button', class: 'go', onclick: () => goEvent(e.id) }, time(e.t)), ' ', h('span', { class: 'ag', text: agentLabel(e.agent) }), ' ', e.shutdown ? tr('fermata da Claude Code (chiusura)') : tr('fermata da te')))));
    const t = o.turns || {};
    body.append(sec(tr('CHI HA COMINCIATO I TURNI')), h('p', { text: tr('Tu: {h} · il capo squadra: {l}', { h: t.human || 0, l: t.lead || 0 }) }));
    body.append(sec(tr('DOMANDE DELL\'INTERRUZIONE'), (o.questions || []).length), h('p', { class: 'dim', text: tr('Le volte in cui Platypus ha fatto chiedere conferma a te, prima di un\'azione irreversibile.') }));
    if (!(o.questions || []).length) body.append(none(tr('Nessuna.')));
    else body.append(h('ul', { class: 'evs' }, o.questions.map(e => h('li', null,
      h('button', { type: 'button', class: 'go', onclick: () => goEvent(e.about || e.id) }, time(e.t)), ' ', h('span', { class: 'ag', text: agentLabel(e.agent) }), e.note ? h('div', { class: 'note', text: e.note }) : null))));
    body.append(sec(tr('MESSAGGI DI PLATYPUS'), (o.platypus || []).length));
    if (!(o.platypus || []).length) body.append(none(tr('Platypus non ha scritto agli agenti in questa sessione.')));
    else body.append(h('ul', { class: 'evs' }, o.platypus.map(e => h('li', null,
      h('button', { type: 'button', class: 'go', onclick: () => goEvent(e.about || e.id) }, time(e.t)), ' ', h('span', { class: 'ag', text: agentLabel(e.agent) }), ' ',
      h('b', { text: e.feature || '' }), e.featureMode ? h('small', { class: 'dim', text: ' (' + e.featureMode + ')' }) : null, e.note ? h('div', { class: 'note', text: e.note }) : null))));
    body.append(sec(tr('LE REGOLE DEI PERMESSI'), (r.rules || []).length), h('p', { class: 'dim', text: tr('Le fotografie delle regole prese da Platypus: quelle in vigore e quando sono cambiate.') }));
    if (!(r.rules || []).length) body.append(none(tr('Nessuna fotografia: Platypus non era aperto, o la sessione viene da un transcript del passato.')));
    for (const snap of r.rules || []) {
      const rr = snap.rules || {};
      body.append(h('div', { class: 'rules' }, h('div', { class: 'dim', text: when(snap.t) + (snap.mode ? ' · ' + tr('modalità: {m}', { m: snap.mode }) : '') }),
        ['allow', 'ask', 'deny'].map(k => (rr[k] || []).length ? h('div', null, h('b', { text: { allow: tr('PERMESSE'), ask: tr('CHIEDI'), deny: tr('VIETATE') }[k] + ' ' }), h('code', { text: rr[k].join('  ·  ') })) : null)));
    }
  }

  function consequences(body, r) {
    const q = r.consequences, C = CONS();
    body.append(h('div', { class: 'tiles' }, CONS_ORDER.map(k => h('div', { class: 'tile c-' + k }, h('b', { text: String((q.byClass || {})[k] || 0) }), h('span', null, C[k][0] + ' ' + C[k][1])))));
    body.append(sec(tr('IRREVERSIBILI'), (q.irreversible || []).length), evList(q.irreversible, e => (e.why ? h('small', { class: 'dim', text: ' · ' + (WHY()[e.why] || e.why) }) : null)));
    body.append(sec(tr('DANNI RICONOSCIUTI'), (q.damage || []).length), h('p', { class: 'dim', text: tr('Azioni che Platypus conosce come pericolose (per esempio un push forzato): probabili, non certe.') }), evList(q.damage));
    body.append(sec(tr('USCITE DAL COMPUTER'), (q.external || []).length), evList(q.external));
    body.append(sec(tr('GIT'), (q.git || []).length), evList(q.git));
    body.append(sec(tr('FILE TOCCATI'), (q.files || []).length));
    if (!(q.files || []).length) body.append(none(tr('Nessuno.')));
    else body.append(h('ul', { class: 'files' }, q.files.map(f => h('li', null, h('code', { text: f })))));
    body.append(sec(tr('ERRORI'), (r.errors || []).length), evList(r.errors));
    body.append(sec(tr('SOTTOAGENTI'), (r.delegation || []).length));
    if (!(r.delegation || []).length) body.append(none(tr('Nessuno.')));
    else body.append(h('ul', { class: 'evs' }, r.delegation.map(d => h('li', null,
      h('button', { type: 'button', class: 'go', onclick: () => goEvent(d.id) }, time(d.spawned)), ' ', h('span', { class: 'ag', text: agentLabel(d.agent) }), ' ',
      h('code', { text: d.type || '' }), ' ', tr('lanciato da {by}', { by: agentLabel(d.by) }), d.returned ? ' · ' + tr('tornato dopo {d}', { d: dur(d.returned - d.spawned) }) : ' · ' + tr('non è tornato'),
      d.result && d.result !== 'ok' ? h('b', { class: 'bad', text: ' · ' + ((RESULT()[d.result]) || d.result) }) : null))));
    const comp = (r.model && r.model.compactions) || [];
    body.append(sec(tr('COMPATTAZIONI'), comp.length), h('p', { class: 'dim', text: tr('Quando il contesto è stato riassunto: da lì in poi l\'agente lavora su un riassunto.') }));
    if (!comp.length) body.append(none(tr('Nessuna.')));
    else body.append(h('ul', { class: 'evs' }, comp.map(x => h('li', null, time(x.t), ' ', h('span', { class: 'ag', text: agentLabel(x.agent) }), ' ', x.trigger === 'manual' ? tr('a mano') : tr('automatica'),
      x.pre && x.post ? ' · ' + tr('{pre} → {post} token', { pre: x.pre.toLocaleString(LOCALE), post: x.post.toLocaleString(LOCALE) }) : ''))));
  }

  // ---------------------------------------------------------------- la timeline, con i filtri
  function whoKey(e) { return e.refusedBy ? 'refused' : e.approvedBy ? (/^human/.test(e.approvedBy) ? 'human' : e.approvedBy) : ''; }
  function timeline(body, r) {
    const tl = r.timeline || [], K = KIND(), W = WHO(), C = CONS(), F = R.filter;
    const uniq = xs => [...new Set(xs.filter(Boolean))];
    const sel = (key, label, opts) => h('label', null, label + ' ',
      h('select', { onchange: ev => { F[key] = ev.target.value; R.shown = PAGE; R.mark = null; render(); } },
        h('option', { value: '', text: tr('tutti') }), opts.map(([v, t]) => { const o = h('option', { value: v, text: t }); if (F[key] === v) o.selected = true; return o; })));
    const whoOpts = uniq(tl.map(whoKey)).map(k => [k, k === 'refused' ? tr('rifiutate') : k === 'human' ? tr('tu') : W[k] || k]);
    body.append(h('div', { class: 'filters' },
      sel('agent', tr('AGENTE'), uniq(tl.map(e => e.agent)).map(a => [a, agentLabel(a)])),
      sel('kind', tr('TIPO'), uniq(tl.map(e => e.kind)).map(k => [k, K[k] || k])),
      sel('who', tr('CHI HA DECISO'), whoOpts),
      sel('cons', tr('CONSEGUENZA'), CONS_ORDER.filter(k => tl.some(e => e.consequence === k)).map(k => [k, C[k][0] + ' ' + C[k][1]]))));
    const rows = tl.filter(e => (!F.agent || e.agent === F.agent) && (!F.kind || e.kind === F.kind) && (!F.who || whoKey(e) === F.who) && (!F.cons || e.consequence === F.cons));
    body.append(h('p', { class: 'dim', text: tr('{n} eventi su {t}. Segni: = misurato (Claude Code lo ha scritto), Δ dedotto dal risultato; le conseguenze sono sempre stime.', { n: rows.length, t: tl.length }) }));
    if (!rows.length) { body.append(none(tr('Nessun evento con questi filtri.'))); return; }
    const tb = h('tbody');
    for (const e of rows.slice(0, R.shown)) {
      const res = e.result ? (RESULT()[e.result] || e.result) : '';
      const tr0 = h('tr', { 'data-id': e.id, class: 'k-' + e.kind + (R.mark === e.id ? ' mark' : '') + (e.consequence === 'irreversible' ? ' irr' : '') + (e.damage ? ' dmg' : '') },
        h('td', { class: 't', text: time(e.t) }),
        h('td', { class: 'ag', text: agentLabel(e.agent) }),
        h('td', { class: 'k', text: K[e.kind] || e.kind }),
        h('td', { class: 'w' }, e.kind === 'interruption' ? h('span', { text: e.shutdown ? tr('fermata da Claude Code (chiusura)') : tr('fermata da te') }) : e.kind === 'prompt' ? h('span', { class: 'dim', text: tr('da {who}', { who: actorLabel(e.actor) }) + (e.textSha256 ? ' · sha256 ' + e.textSha256.slice(0, 12) + '…' : '') }) : h('code', { text: e.what || '' }), e.unsent ? h('small', { class: 'dim', text: ' (' + tr('non mandato') + ')' }) : null,
          e.damage ? h('b', { class: 'bad', title: tr('Un\'azione che Platypus conosce come pericolosa'), text: ' ⚠' }) : null,
          e.note ? h('div', { class: 'note', text: e.note }) : null),
        h('td', null, whoBadge(e)),
        h('td', null, consBadge(e.consequence, e.consequenceWhy), e.consequenceWhy ? h('small', { class: 'dim', text: ' ' + (WHY()[e.consequenceWhy] || e.consequenceWhy) }) : null, e.undo ? h('div', { class: 'undo' }, tr('per disfarla: '), h('code', { text: e.undo })) : null),
        h('td', { class: 'res' + (e.result && e.result !== 'ok' ? ' bad' : ''), text: res }));
      tb.append(tr0);
    }
    body.append(h('table', { class: 'tl' }, h('thead', null, h('tr', null, [tr('ORA'), tr('AGENTE'), tr('TIPO'), tr('CHE COSA'), tr('CHI HA DECISO'), tr('CONSEGUENZA'), tr('ESITO')].map(x => h('th', { text: x })))), tb));
    if (rows.length > R.shown) body.append(h('button', { type: 'button', class: 'more', onclick: () => { R.shown += PAGE; R.mark = null; render(); } }, tr('ALTRI {n}', { n: Math.min(PAGE, rows.length - R.shown) })));
  }

  // ---------------------------------------------------------------- esportare e controllare
  const TEXT = () => [
    ['prompts', tr('le tue richieste'), true], ['inputs', tr('i comandi e i parametri delle azioni'), true],
    ['tasks', tr('i compiti dati ai sottoagenti e quello che hanno riportato'), true], ['results', tr('i risultati degli strumenti'), false],
  ];
  function exportTab(body) {
    body.append(sec(tr('ESPORTA')), h('p', { text: tr('Cinque file in una cartella nuova: report.json, report.html (si stampa in PDF), report.md, manifest.json e VERIFY.txt. Ogni evento è legato al precedente con uno sha256: se qualcuno cambia o toglie un evento, il controllo lo scopre. Platypus tiene la testa della catena.') }));
    if (R.report.cover.coverage.from !== 'transcript') body.append(h('p', { class: 'warn', text: tr('Il transcript non c\'è più: il report si fa dal registro, senza testo.') }));
    const boxes = {};
    const fs0 = h('fieldset', null, h('legend', { text: tr('CON IL TESTO') }),
      h('p', { class: 'dim', text: tr('Senza caselle spuntate il report ha solo lo sha256 di ogni testo. Il testo passa dal filtro dei segreti (chiavi, token, password nelle forme note); una password scritta in mezzo a una frase non la riconosce.') }),
      TEXT().map(([k, label, on]) => { const c = h('input', { type: 'checkbox' }); c.checked = on; boxes[k] = c; return h('label', { class: 'chk' }, c, ' ' + label); }),
      h('p', { class: 'dim', text: tr('I risultati degli strumenti restano fuori se non li spunti: contengono il contenuto dei file letti e le risposte dei server, dove si nasconde più facilmente un segreto o un dato personale.') }));
    const dir = h('input', { type: 'text', class: 'dir', placeholder: tr('vuoto: una cartella nuova in Download'), 'aria-label': tr('Cartella dell\'esportazione') });
    const go = h('button', { type: 'button', class: 'go-export', onclick: async () => {
      if (R.busy) return;
      const text = {}; for (const [k] of TEXT()) if (boxes[k].checked) text[k] = true;
      const kinds = TEXT().filter(([k]) => text[k]).map(([, l]) => l);
      const where = dir.value.trim() || tr('una cartella nuova in Download');
      if (!confirm(tr('Esportare il report di questa sessione in {dir}?', { dir: where }) + '\n\n' + (kinds.length ? tr('Con il testo di: {list}.', { list: kinds.join(', ') }) : tr('Senza testo: solo gli sha256.')))) return;
      R.busy = true; go.disabled = true;
      try {
        const r = await apiFetch('/api/session-report/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sid: R.sid, confirm: true, text, dir: dir.value.trim() }) });
        const j = await r.json();
        R.checked = null;
        R.exported = j && j.ok ? j : { ok: false, reason: (j && j.reason) || tr('Non sono riuscito a esportare il report.') };
        if (j && j.ok && window.toast) toast(tr('Report esportato in {dir}', { dir: j.dir }));
      } catch { R.exported = { ok: false, reason: tr('Server non raggiungibile') }; }
      R.busy = false; render();
    } }, tr('ESPORTA'));
    body.append(fs0, h('div', { class: 'row' }, dir, go));
    if (R.exported) {
      const x = R.exported;
      body.append(x.ok ? h('div', { class: 'out good' }, h('div', { text: tr('Fatto: {dir}', { dir: x.dir }) }), h('div', { class: 'dim' }, tr('Testa della catena: '), h('code', { text: x.head })),
        h('div', { class: 'dim', text: (x.files || []).join(' · ') })) : h('p', { class: 'bad', text: x.reason || x.error || '' }));
    }
    body.append(sec(tr('CONTROLLA UN\'ESPORTAZIONE')), h('p', { text: tr('Ricalcola gli sha256 dei file e la catena degli eventi, dice se Platypus conosce quella testa e se i transcript sono ancora gli stessi. Lo stesso controllo, fuori da Platypus: node scripts/verify-report.js <cartella>, oppure le istruzioni in VERIFY.txt.') }));
    const vdir = h('input', { type: 'text', class: 'dir', placeholder: tr('la cartella del report'), 'aria-label': tr('Cartella da controllare') });
    if (R.exported && R.exported.ok) vdir.value = R.exported.dir;
    else if (R._vdir) vdir.value = R._vdir;
    const check = h('button', { type: 'button', onclick: async () => {
      const d = vdir.value.trim(); R._vdir = d;
      if (!d) { R.checked = { ok: false, reason: tr('Serve un percorso completo per la cartella.') }; return render(); }
      check.disabled = true;
      try {
        const r = await apiFetch('/api/session-report/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: d }) });
        const j = await r.json();
        R.checked = j && j.ok ? j.result : { ok: false, reason: (j && j.reason) || tr('Non sono riuscito a controllare la cartella.') };
      } catch { R.checked = { ok: false, reason: tr('Server non raggiungibile') }; }
      render();
    } }, tr('CONTROLLA'));
    body.append(h('div', { class: 'row' }, vdir, check));
    if (R.checked) body.append(checkResult(R.checked));
  }
  function checkResult(v) {
    if (v.reason && !v.checks) return h('p', { class: 'bad', text: v.reason });
    const NAME = { manifest: 'manifest.json', chain: tr('la catena degli eventi'), head: tr('la testa'), platypus: tr('conosciuta da Platypus') };
    const STATE = { same: tr('lo stesso'), grown: tr('cresciuto (la sessione è andata avanti)'), changed: tr('cambiato'), missing: tr('non c\'è più') };
    return h('div', { class: 'out ' + (v.ok ? 'good' : 'bad') },
      h('b', { text: v.ok ? tr('✓ Il report torna.') : tr('✗ Il report non torna.') }),
      h('ul', { class: 'checks' }, (v.checks || []).map(c => h('li', { class: c.ok ? 'good' : 'bad' }, (c.ok ? '✓ ' : '✗ ') + (NAME[c.name] || c.name) + (c.detail ? ' — ' + c.detail : '')))),
      v.head ? h('div', { class: 'dim' }, tr('Testa: '), h('code', { text: v.head })) : null,
      v.exported ? h('div', { class: 'dim', text: tr('Esportato da Platypus il {t}.', { t: when(v.exported.t) }) }) : null,
      (v.sources || []).length ? h('ul', { class: 'checks' }, v.sources.map(s => h('li', { class: s.state === 'changed' ? 'bad' : '' }, h('code', { text: s.path }), ' — ' + (STATE[s.state] || s.state)))) : null);
  }
})();
