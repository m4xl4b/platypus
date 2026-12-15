#!/usr/bin/env node
'use strict';
// Genera le fixture dell'estrattore PROMPT (2.21, K1): sessioni finte, con testo inventato, nella forma dei transcript
// di Claude Code (usa il Synth del pacco). Ogni caso è una cartella <caso>/<sessionId>.jsonl, più, se ci sono
// sottoagenti, <caso>/<sessionId>/subagents/agent-<id>.jsonl e .meta.json. Le prove (scripts/unit-compare-prompt.js)
// conoscono i testi da qui (TEXT) e ne calcolano a mano i valori attesi. Rilanciabile: riscrive gli stessi file.
//   node scripts/fixtures/compare/prompt/make.js

const fs = require('fs');
const path = require('path');
const { Synth, fake } = require(path.join(__dirname, '..', '..', '..', '..', 'src', 'core', 'parcel', 'synth'));

const OUT = __dirname;

// ---- i testi (tutti inventati). Chi li usa li legge da qui.
const TEXT = {
  // caso "marker": il primo prompt ha un marcatore di esperimento (da solo su una riga), un titolo, due voci di elenco,
  // un blocco di codice con dentro un finto titolo e una finta voce, due file citati, tre parole di vincolo
  markerLine: '[platypus-exp: e7f3a / v2]',
  markerBody: [
    '# Report page',
    'Build the report page for the plant dashboard. It must filter by date and project.',
    '- add a date filter',
    '- add a project filter',
    '```js',
    '# not a heading',
    '- not a list',
    '```',
    'See `src/report/page.js` and docs/plans/report.md for details. Write the tests first, then verify the output.',
  ].join('\n'),
  markerSecond: 'Now also add an export button to the page, please.',
  // caso "resumed"
  oldFirst: 'No, wrong: the old parser must handle tabs and the tests should pass. ' + 'Old task about tabs in the parser. '.repeat(40),
  oldSecond: 'No, that is not what I meant about the old parser.',
  newFirst: 'Resume the work on the exporter module and keep the header row as it is, thanks for the help today.',
  newSecond: 'Looks fine, go on with the next step now.',
  // caso "old" (Claude Code 2.0.x, senza turnOrigin): la prima riga è un blocco dell'IDE (comincia con "<")
  oldIde: '<ide_opened_file>The user opened the file a.js in the IDE.</ide_opened_file>',
  itFirst: 'Sistema il filtro per data nella pagina dei report e verifica che i test passino, non deve rompere niente.',
  itSecond: 'Grazie, ora aggiungi anche il filtro per progetto.',
  // caso "events"
  evFirst: 'Refactor the export module so that it should stream rows instead of loading them all, and explain what changes in the public API.',
  evQueued: 'also keep the csv header line please',
  evCorr1: 'no, that is not what I meant, keep the header',
  evCorr2: "Wrong file, I said the exporter and not the importer",
  evNeutral: 'No problem with that, looks good to me.',
  evAfterCompact: 'Check again which of the checks fail and tell me.',
  evNote: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<result>checked the exporter</result>\n</task-notification>',
  evMail: 'A message from the teammate about the exporter plan.',
  evResume: 'Continue from where you left off.',
  evBanana: 'A line with an origin that is not in the list.',
  // caso "cowork" (2.1.217)
  cwFirst: 'Prepara un riassunto delle email arrivate oggi e indica quelle che devono avere una risposta entro domani.',
  cwSecond: 'Sbagliato, intendevo solo quelle del cliente.',
  // caso "short"
  shFirst: 'sistema il bug',
};

const write = (kind, s) => {
  const dir = path.join(OUT, kind);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const w = (f, lines) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); };
  w(path.join(dir, s.sid + '.jsonl'), s.lines);
  for (const sub of s.subs) {
    const base = path.join(dir, s.sid, 'subagents', 'agent-' + sub.agentId);
    w(base + '.jsonl', sub.lines);
    fs.writeFileSync(base + '.meta.json', JSON.stringify(sub.meta || {}));
  }
};
// un prompt della persona, con la sua origine (come le versioni 2.1.3xx)
const human = (s, text, extra = {}) => { const o = s.prompt(text); o.turnOrigin = 'human'; Object.assign(o, extra); return o; };
// una riga utente di altro genere (notifica, posta di un collega, ripartenza), con la sua origine
const userLine = (s, text, origin, extra = {}) => s.push(s.base('user', { message: { role: 'user', content: text }, turnOrigin: origin, ...extra }), s.tok(text));
const work = s => { const ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/a.js' } }]); s.results([{ id: ids[0], text: fake('code', 300) }]); };
const finish = (s, t) => s.call([{ text: t || 'done with this step' }]);

function marker() {
  const s = new Synth({ sid: 'f1000000-0000-4000-8000-000000000001', version: '2.1.340' });
  human(s, TEXT.markerLine + '\n' + TEXT.markerBody);
  work(s); finish(s);
  human(s, TEXT.markerSecond);
  finish(s);
  write('marker', s);
}

function resumed() {
  const OLD = 'f2000000-0000-4000-8000-0000000000aa', NEW = 'f2000000-0000-4000-8000-0000000000bb';
  const s = new Synth({ sid: OLD, version: '2.1.340' });
  human(s, TEXT.oldFirst); work(s); finish(s);
  human(s, TEXT.oldSecond);
  s.lines.push({ ...s.base('user', { message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }) });
  userLine(s, TEXT.evResume, 'auto_continuation', { interruptedByShutdown: true });
  finish(s);
  // da qui in poi sono righe della sessione nuova (nome del file)
  s.sid = NEW; s.t += 3 * 86400000;
  human(s, TEXT.newFirst); work(s); finish(s);
  human(s, TEXT.newSecond); finish(s);
  s.sid = NEW;
  write('resumed', s);
}

function old() {
  const s = new Synth({ sid: 'f3000000-0000-4000-8000-000000000003', version: '2.0.60', modern: false });
  s.prompt(TEXT.oldIde);          // blocco dell'IDE: non è una persona (si deduce dal "<")
  s.prompt(TEXT.itFirst);
  work(s); finish(s);
  s.prompt(TEXT.itSecond);
  finish(s);
  write('old', s);
}

function events() {
  const s = new Synth({ sid: 'f4000000-0000-4000-8000-000000000004', version: '2.1.340' });
  human(s, TEXT.evFirst);
  // due domande: la prima ha risposta, la seconda è rifiutata; poi l'uscita dal piano
  let ids = s.call([{ tool: 'AskUserQuestion', input: { questions: [{ question: 'Which format?' }] } }]);
  s.results([{ id: ids[0], text: 'answered', toolUseResult: { questions: [{ question: 'Which format?' }], answers: { 'Which format?': 'csv' } } }]);
  ids = s.call([{ tool: 'AskUserQuestion', input: { questions: [{ question: 'Which folder?' }] } }]);
  const r = s.results([{ id: ids[0], text: "The user doesn't want to proceed with this tool use.", error: true }]);
  r.toolDenialKind = 'user-rejected';
  ids = s.call([{ tool: 'ExitPlanMode', input: { plan: 'step one then step two' } }]);
  s.results([{ id: ids[0], text: 'plan accepted' }]);
  // un prompt scritto mentre l'agente lavorava (comando in coda), e una notifica in coda (non è la persona)
  s.attach('queued_command', TEXT.evQueued);
  s.attach('queued_command', TEXT.evNote);
  // sottoagente (verifier) che fa una domanda con risposta; sottoagente fork che ne fa una senza risposta
  ids = s.call([{ tool: 'Agent', input: { description: 'check', prompt: 'Check the exporter.', subagent_type: 'verifier' } }, { tool: 'Agent', input: { description: 'fork', prompt: 'Try the other way.', subagent_type: 'fork' } }]);
  const sub = s.spawn(ids[0], { agentId: 'a1', type: 'verifier', description: 'check', prompt: 'Check the exporter.' });
  const q = sub.call([{ tool: 'AskUserQuestion', input: { questions: [{ question: 'Sub question?' }] } }]);
  sub.results([{ id: q[0], text: 'yes' }]);
  sub.call([{ text: 'checked' }]);
  const fk = s.spawn(ids[1], { agentId: 'a2', type: 'fork', description: 'fork', prompt: 'Try the other way.', fork: true });
  fk.call([{ tool: 'AskUserQuestion', input: { questions: [{ question: 'Fork question?' }] } }]);
  s.results([{ id: ids[0], text: 'started' }]);
  finish(s);
  userLine(s, TEXT.evNote, 'task_notification');
  userLine(s, TEXT.evMail, 'peer');
  human(s, TEXT.evCorr1);
  s.lines.push({ ...s.base('user', { message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }) });
  human(s, TEXT.evCorr2);
  userLine(s, TEXT.evResume, 'auto_continuation', { interruptedByShutdown: true });
  userLine(s, TEXT.evBanana, 'banana');
  human(s, TEXT.evNeutral);
  s.compact('A summary of the work so far, invented for the test.', 40000);
  human(s, TEXT.evAfterCompact);
  finish(s);
  write('events', s);
}

function cowork() {
  const s = new Synth({ sid: 'f5000000-0000-4000-8000-000000000005', version: '2.1.217', entrypoint: 'local-agent', modern: false });
  s.prompt(TEXT.cwFirst); work(s); finish(s);
  s.prompt(TEXT.cwSecond); finish(s);
  write('cowork', s);
}

function short() {
  const s = new Synth({ sid: 'f6000000-0000-4000-8000-000000000006', version: '2.1.340' });
  human(s, TEXT.shFirst); finish(s);
  write('short', s);
}

// nessun prompt di una persona: solo una notifica e il lavoro dell'agente
function noprompt() {
  const s = new Synth({ sid: 'f7000000-0000-4000-8000-000000000007', version: '2.1.340' });
  userLine(s, TEXT.evNote, 'task_notification');
  finish(s);
  write('noprompt', s);
}

// un file con righe guaste (una porta una stringa che sembra un segreto)
function broken() {
  const s = new Synth({ sid: 'f8000000-0000-4000-8000-000000000008', version: '2.1.340' });
  human(s, TEXT.evFirst); finish(s);
  write('broken', s);
  const f = path.join(OUT, 'broken', s.sid + '.jsonl');
  fs.appendFileSync(f, '{"type":"user","message":{"content":"sk-live-SEGRETO-0123456789abcdef  \n{rotta\n');
}

if (require.main === module) {
  marker(); resumed(); old(); events(); cowork(); short(); noprompt(); broken();
  console.log('fixture scritte in ' + OUT);
}
module.exports = { TEXT };
