#!/usr/bin/env node
'use strict';
// Prove della timeline del report di sessione (2.20, P2 di docs/plans/2.20-session-report.md), sulla sessione finta
// con la verità nota (src/core/ledger-synth.js, scenario):
//   - chi ha approvato o rifiutato ogni azione, e come lo si sa (misurato, derivato);
//   - le risposte dell'ufficio appaiate all'azione (per impronta, o per strumento e momento), il tempo di risposta;
//   - la regola che copre un'azione, dalle regole in vigore in quel momento;
//   - le azioni rischiose e i messaggi di Platypus nella timeline; l'ordine;
//   - la conseguenza di ogni azione, in cinque classi (P3: consequenceOf ed effectOf in risk.js);
//   - dal transcript o, quando non c'è più, dal registro: la stessa risposta.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', ...p.split('/')));
const TL = req('core/timeline');
const R = req('core/risk');
const L = req('core/ledger');
const { scenario, SECRET, PROMPT } = req('core/ledger-synth');
const { openStore } = req('core/store');
const { declareCollections } = req('core/store/collections');

const write = (file, lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); return file; };

function rulesTests(ok) {
  console.log('timeline: le regole');
  const r = TL.parseRule;
  ok(JSON.stringify(r('user: Bash(npm test:*)')) === JSON.stringify({ where: 'user', tool: 'Bash', spec: 'npm test:*', line: 'user: Bash(npm test:*)' }) && r('project: Read').spec === null && r('nonsense') === null, 'una regola: dove, strumento, specifica');
  const cov = (rule, row) => TL.ruleCovers(r(rule), row);
  ok(cov('user: Bash(npm test:*)', { tool: 'Bash', cmd: 'npm test' }) === true && cov('user: Bash(npm:*)', { tool: 'Bash', cmd: 'npm test' }) === true && cov('user: Bash(npm test:*)', { tool: 'Bash', cmd: 'npm' }) === 'maybe' && cov('user: Bash(git push:*)', { tool: 'Bash', cmd: 'npm test' }) === false,
    'Bash: un prefisso copre la forma del comando; una forma più corta del prefisso è "forse"');
  ok(cov('user: Bash(git status)', { tool: 'Bash', cmd: 'git status' }) === 'maybe' && cov('user: Bash', { tool: 'Bash', cmd: 'x' }) === true, 'Bash: una regola esatta è "forse" (del comando resta solo la forma); senza specifica copre tutto');
  ok(cov('project: Read(./src/**)', { tool: 'Read', target: 'src/a/b.js' }) === true && cov('project: Read(./src/**)', { tool: 'Read', target: 'test/a.js' }) === false && cov('project: Edit(*.md)', { tool: 'Write', target: 'README.md' }) === true && cov('project: Read(./src/**)', { tool: 'Read', target: 'ext:abc/x.js' }) === 'maybe',
    'file: i glob sui percorsi relativi; Edit copre anche Write; un file fuori dal progetto è "forse"');
  ok(cov('user: mcp__gmail', { tool: 'mcp__gmail__send' }) === true && cov('user: mcp__gmail__send', { tool: 'mcp__gmail__send' }) === true && cov('user: mcp__gmail', { tool: 'mcp__slack__post' }) === false && cov('user: WebFetch(domain:example.com)', { tool: 'WebFetch', target: 'web:docs.example.com' }) === true,
    'MCP: un server intero o uno strumento; WebFetch: il dominio e i suoi sottodomini');
  const snaps = [{ t: 100, rules: { allow: ['user: Bash(npm:*)'], deny: [], ask: [] } }, { t: 200, rules: { allow: ['user: Bash(npm:*)', 'user: Bash(npm test:*)'], deny: [], ask: [] } }];
  const a = TL.ruleFor({ tool: 'Bash', cmd: 'npm test', t: 150, approvedBy: 'rule' }, snaps), b = TL.ruleFor({ tool: 'Bash', cmd: 'npm test', t: 250, approvedBy: 'rule' }, snaps), c = TL.ruleFor({ tool: 'Bash', cmd: 'npm test', t: 50, approvedBy: 'rule' }, snaps);
  ok(a.rule === 'user: Bash(npm:*)' && a.ruleSure === true && b.ruleNote === 'several' && b.ruleSure === false && c.ruleNote === 'seen-later' && c.ruleSure === false && TL.ruleFor({ tool: 'Bash', t: 1 }, []).ruleNote === 'not-recorded',
    'le regole in vigore in quel momento; più regole o regole viste solo dopo: probabile; nessuna fotografia: non registrate');
}

function approvalTests(ok) {
  console.log('timeline: chi ha deciso');
  const a = d => { const x = TL.approvalOf(d); return (x.approvedBy || '-') + '/' + (x.refusedBy || '-') + '/' + x.source; };
  ok(a({ decision: 'reject', by: 'user_reject' }) === '-/human/measured' && a({ decision: 'reject', by: 'user_abort' }) === '-/human/measured' && a({ decision: 'reject', by: 'user_reject', reason: 'other' }) === '-/human/measured' && a({ decision: 'reject', by: 'user_reject', reason: 'rule' }) === '-/rule/measured',
    'un No nel terminale o la domanda chiusa (user_reject, user_abort): di una persona, non della macchina (R22-PERM-2)');
  ok(a({ decision: 'reject', by: 'user_reject', reason: 'rule', denial: 'user-rejected' }) === '-/human/measured' && a({ decision: 'reject', by: 'user_reject', reason: 'subcommandResults', denial: 'permission-rule' }) === '-/rule/measured', 'se Claude Code scrive il tipo di rifiuto, decide quello (R22-PERM-9)');
  ok(a({ decision: 'reject', by: 'config', reason: 'rule' }) === '-/rule/measured' && a({ decision: 'reject', by: 'hook' }) === '-/hook/measured' && a({ decision: 'reject', by: 'nuovo' }) === '-/config/measured' && a({ decision: 'accept', by: 'user_reject' }) === 'config/-/measured',
    'un no di una regola, di un hook o di una fonte sconosciuta resta della macchina');
}

// una risposta dall'ufficio passa dal nostro hook: Claude Code la scrive con la fonte "hook" (R22-PERM-1)
function officeAnswerTests(ok) {
  console.log('timeline: le risposte dall\'ufficio');
  const T = 1700000000000;
  const act = (n, decision, extra) => ({ _id: `s:main:t${n}`, session: 's', agent: 'main', kind: 'action', t: T + n * 1000, at: T + n * 1000 + 900, seq: n, tool: 'Bash', act: 'run', cmd: 'rm', sha: 'h' + n, result: decision === 'reject' ? 'denied' : 'ok', decision, by: 'hook', ...extra });
  const off = (n, answer, extra) => ({ _id: `s:main:o:a${n}`, session: 's', agent: 'main', kind: 'office', t: T + n * 1000 + 100, at: T + n * 1000 + 800, tool: 'Bash', answer, latency: 700, sha: 'h' + n, ...extra });
  const B = TL.build({ sid: 's', events: [act(1, 'accept'), act(2, 'accept'), act(3, 'reject'), act(4, 'accept'), act(5, 'reject'), act(6, 'accept'), act(7, 'accept', { by: 'config', reason: 'rule' }), act(8, 'accept'), act(20, 'accept')],
    ledger: [off(1, 'allow'), off(2, 'always'), off(3, 'deny'), off(5, 'elsewhere'), off(6, 'deny'), off(7, 'allow'), off(8, 'allow', { sha: 'altra' }), off(20, 'always', { scope: 'session' })] });
  const who = n => { const r = B.rows.find(x => x.id === `s:main:t${n}`); return (r.approvedBy || '-') + '/' + (r.refusedBy || '-') + '/' + (r.via || '-'); };
  ok(who(1) === 'human-once/-/office' && who(2) === 'human-always/-/office' && who(3) === '-/human/office', `sì, sempre e no dall'ufficio: di una persona, via ufficio (${[1, 2, 3].map(who).join(' ')})`);
  ok(who(4) === 'hook/-/-' && who(5) === '-/hook/-' && who(6) === 'hook/-/office' && who(7) === 'rule/-/office', `un hook senza risposta dell'ufficio, risolto altrove o in disaccordo resta "hook"; un'altra fonte non cambia (${[4, 5, 6, 7].map(who).join(' ')})`);
  ok(who(20) === 'human-session/-/office', `SEMPRE per la sola sessione: non è una regola che resta (R22-PERM-6) (${who(20)})`);
  ok(who(8) === 'hook/-/office' && B.rows.find(x => x.id === 's:main:t8').source.office === 'derived', `una risposta con un'altra impronta, appaiata solo per strumento e momento: resta "hook" (R22-SEC-6) (${who(8)})`);
  ok(B.counts.approved['human-once'] === 1 && B.counts.approved['human-always'] === 1 && B.counts.refused.human === 1 && B.counts.standingRules === 1, 'i conteggi seguono');
}

// la domanda dell'interruzione è per la persona: non si conta tra i messaggi agli agenti (R22-BOOK-1)
function questionTests(ok) {
  const f = (n, feature, mode, extra) => ({ _id: 'f' + n, sid: 's', agent: 'main', t: 1700000000000 + n, feature, mode, event: 'PreToolUse', toolUseId: 't' + n, text: 'x', ...extra });
  const c = TL.build({ sid: 's', feedback: [f(1, 'guard', 'on'), f(2, 'guard', 'shadow'), f(3, 'fear', 'on')] }).counts;
  const late = TL.build({ sid: 's', feedback: [f(1, 'guard', 'on', { outcome: 'late' }), f(2, 'fear', 'shadow'), f(3, 'fear', 'on', { outcome: 'late' }), f(4, 'elder', 'on')] });
  ok(late.counts.platypus === 1 && late.counts.questions === 0 && late.rows.length === 4, `in ombra o in ritardo non è arrivato a nessuno: non si conta, resta nella timeline (R22-BOOK-2) (${late.counts.platypus}, ${late.counts.questions})`);
  ok(c.platypus === 1 && c.questions === 1, `una domanda dell'interruzione, una solo stimata (non fatta) e un messaggio: 1 domanda e 1 messaggio (${c.questions}, ${c.platypus})`);
}

function scenarioTests(ok) {
  console.log('timeline: la sessione finta');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-timeline-'));
  try {
    const cwd = path.join(tmp, 'work', 'app').replace(/\\/g, '/');
    const S = scenario({ cwd });
    const { sid, truth } = S;
    const main = write(path.join(tmp, 'claude', 'projects', 'p', sid + '.jsonl'), S.main);
    const sub = write(path.join(tmp, 'claude', 'projects', 'p', sid, 'subagents', 'agent-sub1.jsonl'), S.subs.sub1);
    const store = declareCollections(openStore({ backend: 'memory', guard: 'reject', requireFields: true }));
    const P = 'proj-1';
    for (const d of S.ledger) store.collection('ledger').put({ ...d, project: P });
    for (const d of S.feedback) store.collection('feedback').put({ ...d, project: P });
    for (const d of S.risks) store.collection('risks').put({ ...d, project: P });
    const files = { main, cwd, source: 'code', subs: [{ aid: 'sub1', path: sub }] };
    const T = TL.load(sid, { files, store });
    ok(T.from === 'transcript' && T.rows.length > 20, `dal transcript: ${T.rows.length} righe`);
    const row = id => T.rows.find(r => r.id === id);
    const bad = [];
    for (const [id, want] of Object.entries(truth)) {
      const r = row(id);
      if (!r) { bad.push(id + ': manca'); continue; }
      const got = { approvedBy: r.approvedBy || undefined, refusedBy: r.refusedBy || undefined, source: r.source && r.source.approval };
      for (const k of ['approvedBy', 'refusedBy', 'source']) if (want[k] !== undefined && got[k] !== want[k]) bad.push(`${id} ${k}: ${got[k]} invece di ${want[k]}`);
      if (want.via && r.via !== want.via) bad.push(`${id} via: ${r.via}`);
      if (want.latency !== undefined && !(r.office && r.office.latency === want.latency)) bad.push(`${id} latency`);
      if (want.category && r.category !== want.category) bad.push(`${id} category`);
      if (want.risk && !(r.risk && r.risk.level === want.risk)) bad.push(`${id} risk`);
      if (want.office && !(r.office && r.office.answer === want.office)) bad.push(`${id} office`);
      if ('rule' in want && (r.rule || null) !== want.rule) bad.push(`${id} rule: ${r.rule}`);
      if ('ruleSure' in want && !!r.ruleSure !== want.ruleSure) bad.push(`${id} ruleSure`);
      if (want.consequence && (r.consequence !== want.consequence || r.consequenceWhy !== want.why || r.source.consequence !== 'estimated')) bad.push(`${id} consequence: ${r.consequence}/${r.consequenceWhy}`);
      if (!!want.damage !== !!r.damage) bad.push(`${id} damage`);
    }
    ok(!bad.length, `chi ha approvato o rifiutato ognuna delle ${Object.keys(truth).length} azioni, come lo si sa, e la sua conseguenza${bad.length ? ' — ' + bad.join('; ') : ''}`);
    const r1 = row(`${sid}:main:toolu_1`), r7 = row(`${sid}:main:toolu_7`), r3 = row(`${sid}:main:toolu_3`);
    ok(r1.source.office === 'measured' && r7.source.office === 'derived' && !r7.via && r3.ruleNote === 'command-line', 'l\'ufficio: per impronta (misurato) o per strumento e momento (derivato); una regola da riga di comando non è nelle impostazioni');
    const r8 = row(`${sid}:main:toolu_8`);
    ok(r8.cmd === 'git push' && r8.riskIds.includes('git-push-force-feature') && typeof r8.undo === 'string' && r8.undo.length > 0, 'il force push: della forma resta "git push", ma il rischio letto nella chiamata dice --force, con il modo di tornare indietro');
    const ts = T.rows.map(r => r.t);
    ok(ts.every((t, i) => !i || ts[i - 1] <= t) && T.rows[0].kind === 'session', 'in ordine di tempo, la sessione per prima');
    const fb = T.rows.find(r => r.kind === 'platypus'), i2 = T.rows.findIndex(r => r.id === `${sid}:main:toolu_2`);
    ok(fb && fb.feature === 'fear' && fb.about === `${sid}:main:toolu_2` && T.rows.indexOf(fb) < i2, 'il messaggio di Platypus all\'agente, prima dell\'azione di cui parla');
    const sp = T.rows.find(r => r.agent === 'sub1' && r.kind === 'prompt');
    ok(sp && sp.origin === 'lead' && row(`${sid}:main:toolu_4`).child === 'sub1', 'il sottoagente: il compito dal capo, legato all\'azione che l\'ha lanciato');
    const c = T.counts;
    ok(c.prompts === 4 && c.actions === 13 && c.approved['human-once'] === 1 && c.approved.rule === 2 && c.approved.mode === 6 && c.approved.unknown === 1 && c.refused.classifier === 1 && c.refused.human === 1 && c.refused.rule === 1 && c.fastOffice === 1 && c.office.elsewhere === 1 && c.interruptions === 1 && c.compactions === 1 && c.platypus === 1 && c.errors === 1 && c.damage === 1
      && c.consequences.none === 7 && c.consequences.reversible === 2 && c.consequences['reversible-with-effort'] === 1 && c.consequences.irreversible === 1 && c.consequences.unknown === 2,
      `i conteggi del riepilogo (${JSON.stringify(c)})`);
    const text = JSON.stringify(T);
    ok(!text.includes('hunter2') && !text.includes(SECRET) && !text.includes(PROMPT) && !text.includes('drop table'), 'mai il testo della sessione (solo la frase di Platypus, che è di Platypus)');
    // quando il transcript non c'è più: dal registro, la stessa risposta
    const h = { store, keys: { keyNow: () => P }, queue: (coll, doc, { merge = false } = {}) => { const cl = store.collection(coll); const old = merge ? cl.get(doc._id) : null; cl.put(old ? { ...old, ...doc } : doc); }, flush: () => 0 };
    new L.Ledger({ history: h, parcels: { files: () => null }, base: path.join(tmp, 'claude'), readSettings: () => null }).sweep({ sessions: new Map() });
    fs.rmSync(path.join(tmp, 'claude', 'projects'), { recursive: true, force: true });
    const T2 = TL.load(sid, { files: null, store });
    const pick = x => x.rows.map(r => [r.id, r.kind, r.approvedBy || '', r.refusedBy || '', (r.source && r.source.approval) || '', r.rule || '', r.office ? r.office.answer : '', r.via || '', r.consequence || ''].join('|'));
    const a = pick(T), b = pick(T2);
    const diff = a.filter(x => !b.includes(x)).concat(b.filter(x => !a.includes(x)));
    ok(T2.from === 'ledger' && !diff.length && JSON.stringify(T2.counts) === JSON.stringify(T.counts), `senza transcript, dal registro: le stesse righe e gli stessi conteggi${diff.length ? ' — ' + diff.slice(0, 4).join(' / ') : ''}`);
    const T3 = TL.load('altra', { files: null, store });
    ok(T3.from === 'none' && T3.rows.length === 0, 'una sessione che non c\'è: nessuna riga');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function consequenceTests(ok) {
  console.log('timeline: le conseguenze');
  const e = (c, d) => R.effectOf(c, d);
  ok(e('git status') === 'read' && e('git log --oneline | head -5') === 'read' && e('cd src; rg foo && cat a.txt') === 'read' && e('git -C sub diff') === 'read' && e('git branch') === 'read' && e('gh pr view 3') === 'read' && e('node --version') === 'read' && e('Get-ChildItem | Select-Object Name', 'ps') === 'read',
    'un comando che legge soltanto');
  ok(e('git add -A && git commit -m x') === 'local' && e('mkdir -p a/b') === 'local' && e('git branch new') === 'local' && e('git push origin feat') === 'remote' && e('git status && git push') === 'remote',
    'un comando che cambia poco in locale; una spinta di git; una riga vale quanto il più pesante dei suoi comandi');
  ok(e('echo hi > out.txt') === null && e('npm test') === null && e('find . -name x -delete') === null && e('sed -i s/a/b/ f') === null && e('cat $(rm -rf x)') === null && e('gh api -X POST x') === null && e('Set-Content a.txt x', 'ps') === null && e('echo x 2>/dev/null') === 'read',
    'non si sa: una redirezione in un file, uno script, find -delete, sed -i, un comando dentro $(…), una scrittura di gh api');
  const c = (row, ctx) => { const x = R.consequenceOf(row, ctx); return x.consequence + '/' + x.why; };
  const cp = { checkpointed: new Set(['src/a.js']) };
  ok(c({ act: 'edit', tool: 'Edit', target: 'src/a.js' }, cp) === 'reversible/checkpoint' && c({ act: 'edit', tool: 'Write', target: 'src/b.js' }, cp) === 'unknown/no-checkpoint' && c({ act: 'edit', tool: 'Edit', target: 'src/a.js', result: 'error' }, cp) === 'none/failed',
    'una modifica: si riavvolge con il checkpoint di Claude Code; senza, non si sa; fallita, niente');
  ok(c({ act: 'run', tool: 'Bash', riskIds: ['git-push-main'] }) === 'irreversible/level-3' && c({ act: 'run', tool: 'Bash', riskIds: ['git-clean'] }) === 'irreversible/no-undo' && c({ act: 'run', tool: 'Bash', riskIds: ['git-reset-hard'] }) === 'reversible-with-effort/known-undo' && c({ act: 'run', tool: 'Bash', effect: 'read', risk: { level: 3, rules: ['sql-drop'] } }) === 'irreversible/level-3',
    'un comando: il livello 3 è irreversibile, una regola senza rimedio anche, una con il rimedio si annulla con fatica; vale anche il rischio dell\'aggancio');
  ok(c({ act: 'tool', tool: 'mcp__slack__post_message', riskIds: ['mcp-external'] }) === 'irreversible/external-effect' && c({ act: 'tool', tool: 'mcp__x__update_page', mcpWrite: 'declared' }) === 'unknown/server-says-writes' && c({ act: 'tool', tool: 'mcp__x__get_page', mcpWrite: 'no_hint' }) === 'none/read-verb' && c({ act: 'tool', tool: 'mcp__x__frobnicate' }) === 'unknown/mcp-unknown',
    'MCP: un verbo che manda è irreversibile; il server che dice "scrive" senza un verbo noto: non si sa; un verbo che legge: niente');
  ok(c({ act: 'run', tool: 'Bash', result: 'denied', riskIds: ['git-push-main'] }) === 'none/not-run' && c({ tool: 'TodoWrite', act: 'other' }) === 'none/no-outside-effect' && c({ tool: 'Frobnicate', act: 'other' }) === 'unknown/tool-unknown',
    'un\'azione rifiutata non ha conseguenze; gli strumenti interni nemmeno; uno strumento sconosciuto: non si sa');
}

function run(ok) {
  rulesTests(ok);
  consequenceTests(ok);
  approvalTests(ok);
  officeAnswerTests(ok);
  questionTests(ok);
  scenarioTests(ok);
}

module.exports = { run };

if (require.main === module) {
  let fails = 0;
  run((cond, msg) => { if (cond) console.log('  ✓ ' + msg); else { fails++; console.log('  ✗ ' + msg); } });
  if (fails) { console.log(`\n${fails} prove fallite`); process.exit(1); }
  console.log('\ntutte le prove passate');
}
