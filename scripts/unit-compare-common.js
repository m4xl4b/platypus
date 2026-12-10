#!/usr/bin/env node
'use strict';
// Prove delle parti comuni dell'impronta (2.21, K1 di docs/plans/2.21-session-comparison.md): etichette, nomi,
// hash con il segreto, la chiave "stesso compito", il marcatore degli esperimenti, chi ha scritto un prompt, la
// passata unica sui file con un estrattore che fallisce. Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'src', 'core', 'compare', 'common'));
const S = require(path.join(ROOT, 'src', 'core', 'compare', 'session'));

const SECRET = 'prova-segreto-impronta';

function run(ok) {
  console.log('impronta: le parti comuni');
  ok(C.feat(3, C.M).label === 'measured' && C.none('no-source').value === null, 'impronta: una caratteristica ha valore ed etichetta, una mancante il motivo');
  let threw = false; try { C.feat(1, 'guessed'); } catch { threw = true; }
  ok(threw, 'impronta: un\'etichetta sconosciuta è un errore');
  ok(C.weakest(C.M, C.E, C.D) === C.E && C.weakest(C.M, C.D) === C.D, 'impronta: l\'etichetta più debole vince');

  ok(C.isName('mcp:github') && !C.isName('fix the login') && !C.isName('a@b.com') && !C.isName('x'.repeat(61)), 'impronta: un nome non ha spazi né @ e sta in 60 caratteri');
  ok(/^server-[0-9a-f]{8}$/.test(C.nameOr(SECRET, 'my server@acme', 'server')) && C.nameOr(SECRET, 'github', 'server') === 'github', 'impronta: un nome strano diventa prefisso-hash');
  ok(C.closedName('verifier', new Set(['verifier'])) === 'verifier' && C.closedName('scrivi il report', new Set(['verifier'])) === 'other' && C.closedName('x', null) === 'other', 'impronta: un tipo di agente fuori dall\'insieme è other');
  const nl = C.nameList(['b', 'a', 'a', 'no spaces'], 1);
  ok(nl.names.join() === 'a' && nl.more === 1, 'impronta: elenco di nomi senza doppioni, ordinato e limitato');

  const h1 = C.hmac(SECRET, 'testo'), h2 = C.hmac('altro-segreto', 'testo');
  ok(/^[0-9a-f]{16}$/.test(h1) && h1 !== h2, 'impronta: l\'hash dipende dal segreto dell\'installazione');

  const long = 'Implementa la pagina dei report con i filtri per data e progetto, e scrivi i test prima del codice';
  const marked = '[platypus-exp: mes-dashboard / B]\r\n' + long;
  ok(JSON.stringify(C.parseMarker(marked)) === JSON.stringify({ experiment: 'mes-dashboard', variant: 'B' }), 'impronta: il marcatore dell\'esperimento si riconosce');
  ok(C.taskKey(SECRET, marked) === C.taskKey(SECRET, long) && C.personText(marked) === long, 'impronta: due prompt che differiscono solo per il marcatore hanno la stessa chiave e lo stesso testo');
  ok(C.parseMarker('vedi [platypus-exp: a / b] nel testo') === null, 'impronta: il marcatore vale solo su una riga da solo');
  ok(C.taskKey(SECRET, '  ' + long.toUpperCase() + '\n\n') === C.taskKey(SECRET, long), 'impronta: la chiave non dipende da maiuscole e spazi');
  ok(C.taskKey(SECRET, 'sistema il bug') === null, 'impronta: niente chiave per un prompt corto (si indovinerebbe)');
  ok(C.taskKey(SECRET, '<system-reminder>' + long + '</system-reminder>ok') === null, 'impronta: i promemoria di sistema non entrano nella chiave');

  const u = (extra, content) => ({ type: 'user', message: { role: 'user', content }, ...extra });
  ok(C.humanPrompt(u({ turnOrigin: 'human' }, 'ciao'))?.how === 'origin', 'impronta: turnOrigin human è una persona');
  ok(C.humanPrompt(u({ turnOrigin: 'task_notification' }, 'ciao')) === null, 'impronta: una notifica non è una persona');
  ok(C.humanPrompt(u({}, 'ciao'))?.how === 'guess' && C.humanPrompt(u({}, '<command-name>x</command-name>')) === null, 'impronta: senza turnOrigin si deduce dal testo');
  ok(C.humanPrompt(u({ turnOrigin: 'human' }, '[Request interrupted by user]')) === null && C.isInterruption('[Request interrupted by user]'), 'impronta: un\'interruzione non è un prompt');
  ok(C.humanPrompt(u({ isMeta: true }, 'ciao')) === null && C.humanPrompt(u({}, [{ type: 'tool_result', tool_use_id: 'x', content: 'r' }])) === null, 'impronta: righe meta e risultati degli strumenti non sono prompt');

  // la passata unica, su una sessione finta con un sottoagente
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-fp-'));
  try {
    const main = path.join(tmp, 'proj', 'sess.jsonl');
    fs.mkdirSync(path.join(tmp, 'proj', 'sess', 'subagents'), { recursive: true });
    fs.writeFileSync(main, [u({ turnOrigin: 'human' }, 'ciao'), { type: 'assistant', message: { id: 'm1', content: [] } }].map(l => JSON.stringify(l)).join('\n') + '\n');
    fs.writeFileSync(path.join(tmp, 'proj', 'sess', 'subagents', 'agent-a1.jsonl'), JSON.stringify({ type: 'assistant', message: { id: 'm2', content: [] } }) + '\nnon è json\n');
    fs.writeFileSync(path.join(tmp, 'proj', 'sess', 'subagents', 'agent-a1.meta.json'), JSON.stringify({ agentType: 'verifier' }));
    const files = S.filesOf(main, { cwd: tmp });
    ok(files && files.subs.length === 1 && files.subs[0].meta.agentType === 'verifier', 'impronta: i file della sessione con i sottoagenti e il loro meta');
    const counter = { LAYER: 'loop', create: () => { const seen = []; return { line: (o, at) => seen.push(at.aid + ':' + o.type), end: () => ({ L9: C.feat(seen.join(), C.M) }) }; } };
    const broken = { LAYER: 'prompt', create: () => ({ line: () => { throw new SyntaxError('segreto-nel-messaggio'); }, end: () => ({}) }) };
    const logs = [];
    const ctx = S.open(files, { secret: SECRET });
    const r = S.scan(ctx, [counter, broken], { ids: { prompt: ['P1', 'P2'] }, log: m => logs.push(m) });
    ok(r.layers.loop.L9.value === 'main:user,main:assistant,a1:assistant', 'impronta: una passata sola, prima il principale poi i sottoagenti (le righe guaste si saltano)');
    ok(r.layers.prompt.P1.reason === 'error' && r.layers.prompt.P2.reason === 'error' && r.errors.prompt === 'SyntaxError', 'impronta: un estrattore fallito dà le sue caratteristiche a null, l\'altro va avanti');
    ok(logs.length === 1 && !logs[0].includes('segreto-nel-messaggio'), 'impronta: nel log la classe dell\'errore, mai il messaggio');
    let noSecret = false; try { S.open(files, {}); } catch { noSecret = true; }
    ok(noSecret, 'impronta: senza segreto non si parte');

    // gli agenti e le skill definiti: progetto, utente, plugin
    const { defined } = require(path.join(ROOT, 'src', 'core', 'compare', 'defined'));
    const home = path.join(tmp, 'home');
    const mk = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
    mk(path.join(tmp, '.claude', 'agents', 'verifier.md'), 'ruolo inventato');
    mk(path.join(tmp, '.claude', 'agents', 'nome con spazi.md'), 'x');
    mk(path.join(tmp, '.claude', 'skills', 'deploy', 'SKILL.md'), 'skill inventata');
    mk(path.join(home, 'agents', 'reviewer.md'), 'y');
    mk(path.join(home, 'plugins', 'cache', 'market', 'toolkit', 'skills', 'lint', 'SKILL.md'), 'z');
    const d = defined({ cwd: tmp, home });
    ok(d.knownAgents.has('verifier') && d.knownAgents.has('reviewer') && d.knownAgents.has('general-purpose') && !d.knownAgents.has('nome con spazi'), 'impronta: agenti definiti (progetto, utente, di serie), solo con nomi validi');
    ok(d.knownSkills.has('deploy') && d.knownSkills.has('toolkit:lint') && d.plugins.has('toolkit') && d.agents.get('verifier').where === 'project', 'impronta: skill del progetto e dei plugin (plugin:nome)');
    ok(d.skills.get('deploy').size === 'skill inventata'.length && /^[0-9a-f]{64}$/.test(d.skills.get('deploy').sha), 'impronta: di un file solo dimensione e hash');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { run };
if (require.main === module) {
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
