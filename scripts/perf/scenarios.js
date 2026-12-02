'use strict';
// Scenari del harness di prestazioni (piano 2.16, P1).
// Ogni scenario: demo sì o no, una sessione finta (fixture), il passo iniziale nella pagina (setup), i secondi di
// riscaldamento e le fasi misurate. Una fase può fare un'azione all'inizio (JS nella pagina o sulla finestra);
// poi si aspettano `settle` secondi e si misura per `secs` secondi.

// il piano del progetto con il capo reparto e la sua squadra (agenti con sottoagenti)
const FLOOR = "(() => { const s = sessions().find(x => /portale-clienti/.test(String(x.cwd || x.project))) || sessions()[0]; if (s) goTo(s.id); return !!s; })()";
const FIRST = '(() => { const s = sessions()[0]; if (s) goTo(s.id); return !!s; })()';
const MAP = "(() => { const s = sessions().find(x => /portale-clienti/.test(String(x.cwd || x.project))) || sessions()[0]; if (s) openWorldMap(s.id, 'main'); return !!s; })()";
const VIEW = v => `(() => { const b = document.querySelector('#worldmap .wm-views button[data-v="${v}"]'); if (b) b.click(); return !!b; })()`;
const BOOK = "(() => { const s = sessions().find(x => /portale-clienti/.test(String(x.cwd || x.project))) || sessions()[0]; if (s) openBottega(s.id, null, { tab: 'history' }); return !!s; })()";
const MINI = "(() => { const b = document.getElementById('btn-mini'); if (b) b.click(); return !!b; })()";

const SCENARIOS = {
  idle: { what: '1 floor, nothing moving (one finished session, no demo)', demo: false, fixture: 'idle', setup: FIRST, warmup: 10, phases: [{ name: 'idle', secs: 60 }] },
  // risparmio energetico (piano 2.16, P5, docs/plans/2.16-energy-contract.md): le stesse messe in scena di idle e busy, con l'impostazione forzata su 'on'
  energy: { what: 'idle setup with energySaving on', demo: false, fixture: 'idle', setup: FIRST, warmup: 10, settings: { energySaving: 'on' }, phases: [{ name: 'energy', secs: 60 }] },
  busy: { what: 'demo, the floor of the team lead with subagents', demo: true, setup: FLOOR, warmup: 20, phases: [{ name: 'busy', secs: 120 }] },
  'energy-busy': { what: 'busy setup (demo, team floor) with energySaving on', demo: true, setup: FLOOR, warmup: 20, settings: { energySaving: 'on' }, phases: [{ name: 'energy-busy', secs: 120 }] },
  map: {
    what: 'demo, the reality map open on each view', demo: true, setup: FLOOR + ';' + MAP, warmup: 15,
    phases: [{ name: 'map', secs: 30 }, { name: 'map-mind', secs: 30, page: VIEW('mind') }, { name: 'map-ground', secs: 30, page: VIEW('ground') }, { name: 'map-surp', secs: 30, page: VIEW('surp') }],
  },
  mind: { what: 'demo, the reality map on the bubble and north star', demo: true, setup: FLOOR + ';' + MAP + ';' + VIEW('mind'), warmup: 15, phases: [{ name: 'mind', secs: 60 }] },
  book: { what: 'demo, the Book open on History', demo: true, setup: FLOOR + ';' + BOOK, warmup: 15, phases: [{ name: 'book', secs: 60 }] },
  hidden: { what: 'demo, the window minimised', demo: true, setup: FLOOR, warmup: 15, phases: [{ name: 'hidden', secs: 60, win: 'minimize' }] },
  widget: { what: 'demo, mini mode', demo: true, setup: FLOOR, warmup: 15, phases: [{ name: 'widget', secs: 60, page: MINI }] },
  soak: { what: 'demo, 30 minutes on the busy floor', demo: true, setup: FLOOR, warmup: 0, interval: 15, phases: [{ name: 'soak', secs: 1800, settle: 0 }] },
};

// solo il motore (CI): la demo per `secs` secondi, senza finestra
const ENGINE = { what: 'engine only, demo, no window', demo: true, warmup: 10, secs: 60 };

module.exports = { SCENARIOS, ENGINE };
