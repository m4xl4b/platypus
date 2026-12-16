'use strict';
// Gli stati del giro di fotografie (scripts/tour.js, piano 2.17 V0), nell'ordine in cui si visitano.
// Ogni stato: name, group (sezione del foglio dei provini), what (descrizione), e i passi:
//   wait      ms da aspettare prima di cominciare
//   before    async (ctx) => …   (per esempio ricaricare la pagina con ?night=1)
//   js        espressione da eseguire nella pagina
//   until     espressione che diventa vera quando lo stato è visibile (timeout in ms)
//   settle    ms da aspettare prima delle foto (predefinito 1200)
//   afterResize espressione dopo ogni cambio di dimensione (es. riportare in vista un elemento)
//   size      dimensione fissa (la modalità mini); sizes: solo queste dimensioni
//   close / after  come uscire dallo stato
// L'ordine conta: il Nonno della demo arriva su isms-docs circa 9 s dopo l'avvio, e la cicatrice sul viso
// compare solo dopo uno o due minuti.

// aiuti messi nella pagina una volta sola (vedi PRELUDE in tour.js)
const PRELUDE = `
window.__T = {
  S: re => sessions().find(s => re.test(String(s.cwd || s.project))),
  P: (u, b) => apiFetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
  go: async sid => { for (let k = 0; k < 40 && transitioning; k++) await new Promise(r => setTimeout(r, 100)); goTo(sid); for (let k = 0; k < 40; k++) { await new Promise(r => setTimeout(r, 100)); if (!transitioning) break; } await new Promise(r => setTimeout(r, 300)); return true; },
  clean: () => { try { closeWorldMap(); } catch {} try { closeBottega(); } catch {} try { closeTeams(); } catch {} try { hideInfo(); } catch {}
    for (const id of ['settings', 'help', 'search']) { const e = document.getElementById(id); if (e) e.hidden = true; } try { setZoom(1); } catch {} },
  sub: (s, re) => s && (s.subs || []).find(x => re.test(String(x.description || ''))),
  center: el => { if (el) el.scrollIntoView({ block: 'center', inline: 'center' }); return !!el; },
};
true`;

const PROJ = { portale: '/portale-clienti/', mes: '/officina-web/', isms: '/isms-docs/' };
const GO = re => `__T.go(__T.S(${re}).id)`;
// un permesso finto (hook asincrono) per un sottoagente di isms-docs che la demo lascia fermo; il motore calcola il rischio
const CMD = { 0: 'npm test', 1: 'npm install lodash', 2: 'git reset --hard', 3: 'git push origin main' };
const AGENT_RE = '/Rimetti il branch|Put the branch back/';
// (gli hook arrivano al motore solo su TLS con la loro chiave, SEC-HOOK-1: la pagina prepara il contenuto, lo manda tour.js)
const permJs = lv => `(async () => { const s = __T.S(${PROJ.isms}); await __T.go(s.id); const a = __T.sub(s, ${AGENT_RE});
  return JSON.stringify({ session_id: s.id, hook_event_name: 'PermissionRequest', agent_id: a.id, agent_type: 'general-purpose', tool_name: 'Bash', tool_input: { command: ${JSON.stringify(CMD[lv])} }, _demo: true }); })()`;
const permUntil = lv => lv ? `__T.center(document.querySelector('.balloon.asking .risk.lv${lv}'))` : `__T.center(document.querySelector('.balloon.asking'))`;
const permClose = `(async () => { const s = __T.S(${PROJ.isms}); const a = __T.sub(s, ${AGENT_RE}); await __T.P('/api/approve', { demo: true, sid: s.id, agentId: a.id, decision: 'deny' }); await new Promise(r => setTimeout(r, 1200)); return true; })()`;

const MAP = view => ({
  name: `map-${view}`, group: 'map', what: `reality map, view "${view}"`,
  js: `(async () => { __T.clean(); const s = __T.S(${PROJ.portale}); await __T.go(s.id); const a = ${view === 'mind' ? `__T.sub(s, /Piano di migrazione|Migration plan/)` : 'null'}; openWorldMap(s.id, a ? a.id : 'main');
    for (let k = 0; k < 50 && !document.querySelector('#worldmap .wm-views button[data-v="${view}"]'); k++) await new Promise(r => setTimeout(r, 100));
    document.querySelector('#worldmap .wm-views button[data-v="${view}"]').click(); return true; })()`,
  until: view === 'map' ? "!document.querySelector('#worldmap').hidden && !/view-(mind|ground|surp|parcel)/.test(document.querySelector('#worldmap').className)" : `document.querySelector('#worldmap.view-${view}')`, settle: 3500, close: 'closeWorldMap()',
});
const BOOK = (tab, proj) => ({
  name: `book-${tab}`, group: 'book', what: `the Book, tab "${tab}"`,
  js: `(async () => { __T.clean(); const s = __T.S(${proj}); openBottega(s.id, null, { tab: '${tab}' }); return true; })()`,
  until: `document.querySelector('#bottega .tabs button.on[data-tab="${tab}"]') && !/Carico|Loading/.test(document.querySelector('#bottega').textContent.slice(0, 400))`,
  settle: 2500, close: 'closeBottega()',
});
const OPT = (i, label) => ({
  name: `options-${String(i + 1).padStart(2, '0')}-${label}`, group: 'options', what: `options, section ${i + 1} (${label})`,
  js: `(() => { if (document.getElementById('settings').hidden) toggleSettings(); const f = document.querySelectorAll('#settings fieldset, #settings .stat')[${i}]; if (f) f.scrollIntoView({ block: 'start' }); return !!f; })()`,
  afterResize: `(() => { const f = document.querySelectorAll('#settings fieldset, #settings .stat')[${i}]; if (f) f.scrollIntoView({ block: 'start' }); return true; })()`,
  settle: 600,
});
const RELOAD = (name, group, what, q, proj) => ({
  name, group, what,
  before: async ctx => { await ctx.navigate(q); await ctx.evalJs(PRELUDE); },
  js: proj ? `(async () => { __T.clean(); await ${GO(proj)}; return true; })()` : '(async () => { __T.clean(); await __T.go(null); return true; })()',
  settle: 3500,
});

const STATES = [
  // ---- il Nonno con il timbro PERICOLO: la demo lo manda su isms-docs ~9 s dopo l'avvio (si deve essere già sul piano)
  { name: 'nonno-stamp', group: 'characters', what: 'the Nonno and the PERICOLO stamp (isms-docs, demo +9 s)',
    js: `(async () => { await ${GO(PROJ.isms)}; return true; })()`,
    until: `__T.center([...document.querySelectorAll('.balloon.st-npc')].find(b => /PERICOLO|DANGER/.test(b.textContent)))`, timeout: 40000, settle: 400, resizeSettle: 450,
    afterResize: `__T.center([...document.querySelectorAll('.balloon.st-npc')].find(b => /PERICOLO|DANGER/.test(b.textContent)))` },
  { name: 'floor-isms-sweat', group: 'characters', what: 'isms-docs after the risky actions (sweat, prudence)', wait: 6000, js: `(async () => { await ${GO(PROJ.isms)}; return true; })()`, settle: 800 },

  // ---- atrio e tabellone
  { name: 'lobby', group: 'lobby', what: 'the lobby with the session board', js: '(async () => { __T.clean(); await __T.go(null); return true; })()', until: "!document.querySelector('#board').hidden", settle: 1500 },
  { name: 'lobby-costs', group: 'lobby', what: 'lobby board, COSTS tab', js: "(() => { document.querySelector('#board .tabs button[data-tab=costs]').click(); return true; })()", settle: 2000 },
  { name: 'lobby-honors', group: 'lobby', what: 'lobby board, HONOURS tab', js: "(() => { document.querySelector('#board .tabs button[data-tab=honors]').click(); return true; })()", settle: 2000 },
  { name: 'lobby-bottega', group: 'lobby', what: 'lobby board, BOOKS tab', js: "(() => { document.querySelector('#board .tabs button[data-tab=bottega]').click(); return true; })()", settle: 2000,
    close: "(() => { document.querySelector('#board .tabs button[data-tab=sessions]').click(); return true; })()" },

  // ---- confronto e schemi della demo (2.21): due sessioni dello stesso tipo di lavoro, poi gli schemi di quel tipo
  { name: 'compare', group: 'compare', what: 'COMPARE: two sessions of the same kind of task', js: `(async () => { __T.clean(); await __T.go(null); const l = await (await apiFetch('/api/archive')).json();
    const f = re => (l.find(x => /portale-clienti/.test(x.cwd || x.project || '') && re.test(x.title || '')) || {}).id; openCompare(f(/Logout da tutti|Log out of every/i), f(/Ricordami|Remember me/i)); return true; })()`,
    until: "compareOpen() && /PROMPT/.test(document.querySelector('#compare').textContent)", settle: 1500, close: 'closeCompare()' },
  { name: 'patterns', group: 'compare', what: 'PATTERNS of one kind of task', js: `(async () => { __T.clean(); await __T.go(null); const k = await (await apiFetch('/api/kinds')).json(); const l = (k.kinds || k.list || k);
    const x = l.find(y => /Login/.test((k.names || {})[y.id] || '')) || l[0]; openPatterns({ kind: x.id || x._id, name: (k.names || {})[x.id] }); return true; })()`,
    until: "patternsOpen() && document.querySelector('#patterns').textContent.length > 600", settle: 1500, close: 'closePatterns()' },

  { name: 'kinds', group: 'compare', what: 'KINDS OF WORK (demo data)', js: "(async () => { __T.clean(); await __T.go('archive'); openKinds(); return true; })()", until: "/DEMO/.test(document.querySelector('#kinds h3').textContent)", settle: 1500, close: 'closeKinds()' },
  { name: 'experiments', group: 'compare', what: 'EXPERIMENTS (demo data)', js: "(async () => { __T.clean(); await __T.go('archive'); openExperiments(); return true; })()", until: "/DEMO/.test(document.querySelector('#experiments h3').textContent)", settle: 1500, close: 'closeExperiments()' },

  // ---- piani
  { name: 'floor-busy', group: 'office', what: 'portale-clienti: the team lead with subagents', js: `(async () => { __T.clean(); await ${GO(PROJ.portale)}; return true; })()`, until: 'chars.size > 5', settle: 2500 },
  { name: 'floor-crowded', group: 'office', what: 'officina-web: 26 agents on one floor', js: `(async () => { __T.clean(); await ${GO(PROJ.mes)}; return true; })()`, until: 'chars.size > 10', settle: 2500 },
  { name: 'floor-crowded-bottom', group: 'office', what: 'officina-web scrolled to the bottom', js: '(() => { stage.scrollTop = stage.scrollHeight; return true; })()', afterResize: '(() => { stage.scrollTop = stage.scrollHeight; return true; })()', settle: 800 },
  { name: 'floor-cowork', group: 'office', what: 'the Cowork floor', js: "(async () => { __T.clean(); const s = sessions().find(x => x.wing === 'cowork'); await __T.go(s.id); return true; })()", settle: 2500 },
  { name: 'info-agent', group: 'office', what: 'the agent info panel (team lead of portale-clienti)', js: `(async () => { __T.clean(); const s = __T.S(${PROJ.portale}); await __T.go(s.id); showInfo(s.id, 'main'); return true; })()`, until: "!document.querySelector('#info').hidden", settle: 1200, close: 'hideInfo()' },
  { name: 'teams', group: 'office', what: 'the TEAMS panel (portale-clienti)', js: `(async () => { __T.clean(); const s = __T.S(${PROJ.portale}); openTeams(s.id); return true; })()`, settle: 1800, close: 'closeTeams()' },
  { name: 'zoom-in', group: 'office', what: 'portale-clienti at zoom 2.5', js: `(async () => { __T.clean(); await ${GO(PROJ.portale)}; setZoom(2.5); return true; })()`, settle: 1500, close: 'setZoom(1)' },

  // ---- permessi dai fumetti, uno per livello di rischio
  { name: 'perm-0-plain', group: 'permissions', what: 'permission balloon, no risk (npm test)', js: permJs(0), until: permUntil(0), afterResize: permUntil(0), settle: 900, close: permClose },
  { name: 'perm-1-attention', group: 'permissions', what: 'permission balloon, level 1 ATTENZIONE (npm install)', js: permJs(1), until: permUntil(1), afterResize: permUntil(1), settle: 900, close: permClose },
  { name: 'perm-2-danger', group: 'permissions', what: 'permission balloon, level 2 PERICOLO (git reset --hard)', js: permJs(2), until: permUntil(2), afterResize: permUntil(2), settle: 900, close: permClose },
  { name: 'perm-3-irreversible', group: 'permissions', what: 'permission balloon, level 3 IRREVERSIBILE (git push origin main)', js: permJs(3), until: permUntil(3), afterResize: permUntil(3), settle: 900, close: permClose },

  // ---- timbro IRREVERSIBILE: la demo non arriva al livello 3, si mette in coda una paura vera del Nonno
  { name: 'nonno-irreversible', group: 'characters', what: 'the Nonno with the IRREVERSIBILE stamp (queued level-3 fear)',
    js: `(async () => { __T.clean(); await ${GO(PROJ.portale)}; const c = [...chars.values()].find(c => !c.npc && c.phase === 'seated');
      fearState.queue.push({ sid: viewSid, agent: c.id, at: performance.now(), f: { id: 'tour', level: 3, shape: 'git push origin main', reasons: [tr('spinge sul branch principale')], advice: [] } }); return true; })()`,
    until: `__T.center([...document.querySelectorAll('.balloon.st-npc')].find(b => /IRREVERSIB/.test(b.textContent)))`, timeout: 75000, settle: 500, resizeSettle: 450,
    afterResize: `__T.center([...document.querySelectorAll('.balloon.st-npc')].find(b => /IRREVERSIB/.test(b.textContent)))` },

  // ---- mappa della realtà, le cinque viste (mind = bolla e stella polare; parcel = il pacco della 2.19)
  MAP('map'), MAP('mind'), MAP('ground'), MAP('surp'), MAP('parcel'),

  // ---- il Libro
  BOOK('lessons', PROJ.portale), BOOK('fear', PROJ.isms), BOOK('feedback', PROJ.portale), BOOK('history', PROJ.portale),

  // ---- la cicatrice sul viso: compare uno o due minuti dopo l'avvio (controllo ogni minuto)
  { name: 'scar-face', group: 'characters', what: 'the scar on the "clean up the old exports" agent (isms-docs, zoom 2.5)',
    js: `(async () => { __T.clean(); const s = __T.S(${PROJ.isms}); await __T.go(s.id); setZoom(2.5); await new Promise(r => setTimeout(r, 700)); const a = __T.sub(s, /Pulisci gli export|Clean up the old exports/); const c = a && (chars.get(a.id) || [...chars.values()].find(c => c.id === a.id)); if (c) stage.scrollTop = c.y * scale - stage.clientHeight / 2; return !!c; })()`,
    settle: 1200, close: 'setZoom(1)' },

  // ---- opzioni, sezione per sezione
  OPT(0, 'alerts'), OPT(1, 'permissions'), OPT(2, 'costs'), OPT(3, 'book'), OPT(4, 'fear'), OPT(5, 'office-life'), OPT(6, 'language'), OPT(7, 'meaning-engine'), OPT(8, 'feedback'), OPT(9, 'store'),
  { ...OPT(10, 'status'), close: "document.getElementById('settings').hidden = true" },

  // ---- altri pannelli
  { name: 'help', group: 'panels', what: 'the help overlay (?)', js: '(() => { __T.clean(); toggleHelp(); return true; })()', settle: 800, close: "document.getElementById('help').hidden = true" },
  { name: 'search', group: 'panels', what: 'search, "test"', js: "(() => { __T.clean(); toggleSearch(); const i = document.querySelector('#search input'); i.value = 'test'; i.dispatchEvent(new Event('input')); return true; })()", settle: 1500, close: "document.getElementById('search').hidden = true" },
  { name: 'relax', group: 'panels', what: 'the relax room', js: "(async () => { __T.clean(); await __T.go('relax'); return true; })()", settle: 2500 },
  { name: 'archive', group: 'panels', what: 'the archive (basement), one fixture session', js: "(async () => { __T.clean(); await __T.go('archive'); return true; })()", until: "document.querySelector('#archive table, #archive .none')", settle: 1500 },
  { name: 'replay', group: 'panels', what: 'the replay of the archived fixture session',
    js: "(async () => { const k = (archiveData || []).find(x => !x.live && !x.demo); if (!k) return false; const r = await (await __T.P('/api/replay', { action: 'start', key: k.key, speed: 30 })).json(); if (r.ok) await __T.go('replay'); return !!r.ok; })()",
    until: "!document.querySelector('#vcr').hidden && typeof replayFrame !== 'undefined' && replayFrame", timeout: 20000, settle: 4000,
    close: "(async () => { await __T.P('/api/replay', { action: 'stop' }); await new Promise(r => setTimeout(r, 800)); await __T.go(null); return true; })()" },
  { name: 'widget', group: 'panels', what: 'mini mode (widget strip)', js: '(() => { __T.clean(); toggleWidget(true); return true; })()', until: "document.body.classList.contains('widget')",
    size: { w: 380, h: 150 }, sizes: ['mid', 'hidpi'], settle: 1500, close: '(() => { toggleWidget(false); return true; })()' },

  // ---- notte, meteo, feste (la pagina si ricarica con i parametri di prova)
  RELOAD('night-rain', 'night & weather', 'night with rain (?night=1&meteo=rain)', '?night=1&meteo=rain', PROJ.portale),
  RELOAD('day-snow', 'night & weather', 'day with snow (?night=0&meteo=snow)', '?night=0&meteo=snow', PROJ.portale),
  RELOAD('day-hot', 'night & weather', 'hot day (?night=0&meteo=hot)', '?night=0&meteo=hot', PROJ.portale),
  RELOAD('night-lobby', 'night & weather', 'the lobby at night (?night=1)', '?night=1', null),
  RELOAD('holiday-natale', 'holidays', 'Christmas outfits (?festa=natale)', '?night=0&festa=natale', PROJ.portale),
  RELOAD('holiday-halloween', 'holidays', 'Halloween outfits (?festa=halloween)', '?night=1&festa=halloween', PROJ.portale),
  RELOAD('holiday-carnevale', 'holidays', 'Carnival outfits (?festa=carnevale)', '?night=0&festa=carnevale', PROJ.portale),

  // ---- il report del giorno (pagina a parte)
  { name: 'report', group: 'panels', what: 'the daily report (/report)', before: async ctx => { await ctx.cdp.send('Page.navigate', { url: ctx.base + 'report' }); await ctx.sleep(1500); },
    until: "document.querySelector('#out .tiles')", timeout: 20000, settle: 1500,
    after: async ctx => { await ctx.navigate(''); await ctx.evalJs(PRELUDE); } },

  // ---- stati vuoti: la demo spenta (nessuna sessione), poi di nuovo accesa
  { name: 'empty-lobby', group: 'empty states', what: 'the lobby with no sessions (demo off)',
    js: "(async () => { __T.clean(); await __T.P('/api/demo', { on: false }); await new Promise(r => setTimeout(r, 2500)); await __T.go(null); return true; })()",
    until: 'sessions().length === 0', timeout: 20000, settle: 1500 },
  { name: 'empty-archive', group: 'empty states', what: 'the archive with the demo off', js: "(async () => { __T.clean(); await __T.go('archive'); return true; })()", settle: 1500,
    close: "(async () => { await __T.P('/api/demo', { on: true }); await __T.go(null); return true; })()" },
];

module.exports = { STATES, PRELUDE };
