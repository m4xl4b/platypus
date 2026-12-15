#!/usr/bin/env node
'use strict';
// Prove dell'estrattore PROMPT dell'impronta (2.21, K1 di docs/plans/2.21-session-comparison.md), su sessioni finte
// (scripts/fixtures/compare/prompt/, generate da make.js con testo inventato). I valori attesi sono calcolati A MANO
// dai testi (TEXT di make.js): per esempio i caratteri sono la lunghezza del testo senza la riga del marcatore, i titoli
// le righe "# …" fuori dai blocchi di codice, le parole di vincolo quelle della lista contate nel testo a occhio.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'src', 'core', 'compare', 'common'));
const S = require(path.join(ROOT, 'src', 'core', 'compare', 'session'));
const P = require(path.join(ROOT, 'src', 'core', 'compare', 'prompt'));
const { TEXT } = require(path.join(ROOT, 'scripts', 'fixtures', 'compare', 'prompt', 'make'));

const SECRET = 'prova-segreto-impronta';
const BASE = path.join(ROOT, 'scripts', 'fixtures', 'compare', 'prompt');
const CASES = fs.readdirSync(BASE, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);

const run1 = (name, opts = {}) => {
  const dir = path.join(BASE, name);
  const f = fs.readdirSync(dir).find(x => x.endsWith('.jsonl'));
  const files = S.filesOf(path.join(dir, f), { source: name === 'cowork' ? 'cowork' : 'code' });
  return S.runOne(P, files, { secret: SECRET, ids: { prompt: P.IDS }, ...opts });
};
const norm = t => t.toLowerCase().replace(/\s+/g, ' ').trim();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// i testi di una fixture (prompt, risposte, risultati, allegati, riassunti): quello che non deve uscire
function texts(file, acc = []) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const m = o.message, add = t => { if (typeof t === 'string') acc.push(t.replace(/\[platypus-exp:[^\]]*\]/g, '').replace(/<\/?[a-z_-]+>/g, ' ')); };
    if (m) { if (typeof m.content === 'string') add(m.content); else if (Array.isArray(m.content)) for (const b of m.content) { add(b.text); if (b.type === 'tool_result') add(typeof b.content === 'string' ? b.content : (b.content || []).map(x => x.text).join('\n')); } }
    if (o.attachment) { add(o.attachment.prompt); add(typeof o.attachment.content === 'string' ? o.attachment.content : ''); }
    if (Array.isArray(o.rendered)) for (const r of o.rendered) add(r.content);
  }
  return acc;
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.jsonl')) out.push(p); }
  return out;
}

function run(ok) {
  console.log('impronta: il livello prompt');
  ok(P.LAYER === 'prompt' && P.IDS.join() === 'P1,P2,P3,P4,P5,P6,P7,P8,P9,P10', 'prompt: il livello e gli id del catalogo');
  ok(Object.isFrozen(P.CONSTRAINT_WORDS) && P.CONSTRAINT_WORDS.length >= 20 && P.CONSTRAINT_WORDS.includes('deve') && P.CONSTRAINT_WORDS.includes('must'), 'prompt: la lista delle parole di vincolo è un elenco fisso, italiano e inglese');
  ok(P.language('Hola, necesito que revises el formulario de registro y corrijas los errores de validación por favor.') === 'other' && P.language('Please review the sign-up form and fix the validation errors that the users have reported this week.') === 'en' && P.language('corto') === 'unknown', 'prompt: una lingua che non è né italiano né inglese è other, non en');

  // ---- marker: un prompt con marcatore, titolo, elenchi, blocco di codice, file citati (a mano: 1 titolo, 2 voci, 1 blocco, 2 file, 3 parole)
  {
    const r = run1('marker');
    ok(Object.keys(r).filter(k => k[0] === 'P').sort().join() === [...P.IDS].sort().join(), 'prompt: ogni id del catalogo è nell\'uscita');
    ok(same(r._marker, { experiment: 'e7f3a', variant: 'v2' }), 'prompt: il marcatore esce come _marker (e non come caratteristica)');
    ok(same(r.P1.value, { typed: 2, queued: 0 }) && r.P1.label === 'measured', 'prompt: P1 due prompt di una persona, misurati (turnOrigin)');
    ok(r.P2.value.chars === TEXT.markerBody.length && r.P2.labels.chars === 'measured' && r.P2.labels.tokens === 'estimated' && r.P2.label === 'estimated', 'prompt: P2 i caratteri sono quelli del testo senza marcatore');
    ok(Number.isInteger(r.P2.value.tokens) && r.P2.value.tokens >= 70 && r.P2.value.tokens <= 130, 'prompt: P2 i token dal pacco sono nell\'ordine giusto (288 caratteri ≈ 90)');
    ok(same(r.P3.value, { headings: 1, lists: 2, fences: 1, refs: 2 }) && r.P3.labels.headings === 'derived' && r.P3.labels.refs === 'estimated' && r.P3.label === 'estimated', 'prompt: P3 titoli, voci, blocchi e file (dentro il blocco di codice non si conta)');
    ok(same(r.P4.value, { count: 3, flag: true }) && r.P4.label === 'estimated', 'prompt: P4 must, tests, verify');
    ok(r.P5.value === 'en' && r.P5.label === 'estimated', 'prompt: P5 inglese');
    ok(r.P6.value === 0, 'prompt: P6 un prompt neutro dopo il primo non è una correzione');
    ok(same(r.P7.value, { asked: 0, answered: 0, exitPlan: 0 }) && r.P7.label === 'measured', 'prompt: P7 nessuna domanda è 0, non manca');
    ok(r.P8.value === 0, 'prompt: P8 nessuna interruzione');
    ok(r.P9.value === C.hmac(SECRET, norm(TEXT.markerBody)) && r.P9.label === 'derived', 'prompt: P9 l\'hash è del testo normalizzato senza marcatore');
    ok(same(r.P10.value, { human: 2, peer: 0, task_notification: 0, scheduled: 0, auto_continuation: 0, host_synthetic: 0, sdk: 0, other: 0 }), 'prompt: P10 due turni human');
  }

  // ---- runner: il prompt di claude -p (CMP-CLI-4). Il claude vero scrive la prima riga come quella di uno script; con il
  // marcatore vale come primo prompt, senza resta uno script. Righe scritte qui (forma di 2.1.336, testo inventato)
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-prompt-runner-'));
    const sid = '11111111-2222-4333-8444-555555555555';
    const sdk = (text, extra = {}) => ({ parentUuid: null, isSidechain: false, turnOrigin: 'sdk', promptSource: 'sdk', type: 'user', message: { role: 'user', content: text },
      uuid: require('crypto').randomUUID(), timestamp: '2026-12-15T10:00:00.000Z', userType: 'external', entrypoint: 'sdk-cli', cwd: '/work/x', sessionId: sid, version: '2.1.336', ...extra });
    const human = text => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text }, uuid: require('crypto').randomUUID(), timestamp: '2026-12-15T10:00:00.000Z', entrypoint: 'cli', cwd: '/work/x', sessionId: sid, version: '2.1.336' });
    const one = (name, lines) => {
      const file = path.join(dir, name + '.jsonl');
      fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
      return S.runOne(P, S.filesOf(file, { source: 'code' }), { secret: SECRET, ids: { prompt: P.IDS } });
    };
    const body = 'Read the rules file and the list, then say whether every line follows every rule, and name each line that breaks one.';
    try {
      const withMk = one('mk', [sdk(TEXT.markerLine + '\n' + body)]);
      ok(same(withMk._marker, { experiment: 'e7f3a', variant: 'v2' }) && same(withMk.P1.value, { typed: 1, queued: 0 }) && withMk.P1.label === 'measured' && withMk.P2.value.chars === body.length &&
        withMk.P9.value === C.hmac(SECRET, norm(body)),
        'prompt (CMP-CLI-4): il prompt di claude -p con il marcatore è il primo prompt; il marcatore esce, P1 lo conta, P2 e P9 sono del testo senza marcatore');
      const noMk = one('nomk', [sdk(body)]);
      ok(noMk._marker === null && noMk.P1.value.typed === 0 && noMk.P2.reason === 'not-applicable', 'prompt (CMP-CLI-4): il prompt di uno script senza marcatore resta uno script (nessun prompt della persona)');
      const later = one('later', [human(body), sdk(TEXT.markerLine + '\n' + body)]);
      ok(later._marker === null && later.P1.value.typed === 1, 'prompt (CMP-CLI-4): una riga di script con il marcatore dopo il primo prompt della persona non cambia niente');
      const sys = one('sys', [sdk(TEXT.markerLine + '\n' + body, { promptSource: 'system' })]);
      const notif = one('notif', [sdk(TEXT.markerLine + '\n' + body, { origin: { kind: 'task-notification' } })]);
      ok(sys._marker === null && notif._marker === null, 'prompt (CMP-CLI-4): una riga del sistema o con un origin che non è della persona non porta il marcatore');
      ok(C.runnerPrompt(sdk(TEXT.markerLine + '\n' + body)).how === 'marker' && C.runnerPrompt(sdk(body)) === null && C.runnerPrompt(human(TEXT.markerLine)) === null && C.runnerPrompt(sdk([{ type: 'tool_result', content: TEXT.markerLine }])) === null,
        'prompt (CMP-CLI-4): runnerPrompt solo per una riga di script (turnOrigin sdk) con un marcatore valido, mai per un risultato di uno strumento');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  // ---- resumed: le righe copiate dalla sessione vecchia (primo prompt con correzione, interruzione, ripartenza) non contano
  {
    const r = run1('resumed');
    ok(same(r.P1.value, { typed: 2, queued: 0 }), 'prompt: ripresa, P1 conta solo i prompt della sessione nuova');
    ok(r.P2.value.chars === TEXT.newFirst.length && r.P2.value.tokens > 0 && r.P2.value.tokens < 60, 'prompt: ripresa, il primo prompt è il primo della sessione nuova (e i suoi token non portano quelli copiati, ~2000 caratteri)');
    ok(r.P4.value.count === 0 && r.P6.value === 0 && r.P8.value === 0, 'prompt: ripresa, parole di vincolo, correzioni e interruzioni copiate non contano');
    ok(r.P9.value === C.hmac(SECRET, norm(TEXT.newFirst)) && same(r.P10.value, { human: 2, peer: 0, task_notification: 0, scheduled: 0, auto_continuation: 0, host_synthetic: 0, sdk: 0, other: 0 }), 'prompt: ripresa, hash e origini sono della sessione nuova');
  }

  // ---- old: Claude Code 2.0.x senza turnOrigin (si deduce dal testo: il blocco dell'IDE non è una persona), prompt in italiano
  {
    const r = run1('old');
    ok(same(r.P1.value, { typed: 2, queued: 0 }) && r.P1.label === 'estimated', 'prompt: versione vecchia, P1 per deduzione dal testo, stimato');
    ok(r.P2.value.chars === TEXT.itFirst.length, 'prompt: versione vecchia, il primo prompt salta il blocco dell\'IDE');
    ok(same(r.P4.value, { count: 3, flag: true }), 'prompt: P4 in italiano: verifica, test, non deve (una volta sola, non anche deve)');
    ok(r.P5.value === 'it', 'prompt: P5 italiano');
    ok(r.P10.value === null && r.P10.reason === 'no-source', 'prompt: P10 senza turnOrigin manca (no-source), non è 0');
    ok(r.P7.value.asked === 0 && r.P8.value === 0, 'prompt: versione vecchia, P7 e P8 si leggono lo stesso');
  }

  // ---- events: domande, interruzioni, correzioni, comandi in coda, origini, compattazione, sottoagente e fork
  {
    const r = run1('events');
    ok(same(r.P1.value, { typed: 5, queued: 1 }) && r.P1.label === 'measured', 'prompt: P1 cinque prompt e uno scritto mentre l\'agente lavorava; la notifica in coda e la posta non sono la persona');
    ok(same(r.P6.value, 2), 'prompt: P6 "no, …" e "Wrong file, I said …" sono correzioni; "No problem …" no; il primo prompt non conta');
    ok(r.P8.value === 2, 'prompt: P8 un\'interruzione e una riga con interruptedByShutdown, e non sono prompt');
    ok(same(r.P7.value, { asked: 4, answered: 2, exitPlan: 1 }), 'prompt: P7 4 domande (2 del principale, 1 del sottoagente, 1 del fork), 2 con risposta (una rifiutata, una senza risultato), ExitPlanMode a parte');
    ok(r.P4.value.count === 1 && r.P3.value.headings === 0, 'prompt: P4 "should" una volta; la compattazione non cambia il primo prompt');
    ok(same(r.P10.value, { human: 5, peer: 1, task_notification: 1, scheduled: 0, auto_continuation: 1, host_synthetic: 0, sdk: 0, other: 1 }), 'prompt: P10 conta per turnOrigin, il valore fuori elenco è other');
    ok(r.P9.value === C.hmac(SECRET, norm(TEXT.evFirst)) && r._marker === null, 'prompt: nessun marcatore, _marker è null');
  }

  // ---- cowork: 2.1.217, entrypoint local-agent, niente campi 2.1.3xx
  {
    const r = run1('cowork');
    ok(same(r.P1.value, { typed: 2, queued: 0 }) && r.P1.label === 'estimated' && r.P10.reason === 'no-source', 'prompt: Cowork, P1 stimato e P10 senza fonte');
    ok(r.P5.value === 'it' && r.P4.value.count === 1 && r.P6.value === 1 && r.P2.value.chars === TEXT.cwFirst.length, 'prompt: Cowork, lingua, vincoli ("devono"), correzione ("Sbagliato") e caratteri');
  }

  // ---- prompt corto e nessun prompt
  {
    const r = run1('short');
    ok(r.P9.value === null && r.P9.reason === 'too-short' && r.P5.value === 'unknown', 'prompt: un prompt corto non ha chiave (too-short) e la lingua è unknown');
    const n = run1('noprompt');
    ok(n.P2.reason === 'not-applicable' && n.P9.reason === 'not-applicable' && n._marker === null && same(n.P1.value, { typed: 0, queued: 0 }) && n.P10.value.task_notification === 1, 'prompt: senza prompt di una persona le caratteristiche del primo prompt non si applicano; P1 è 0');
  }

  // ---- un file con righe guaste: si saltano, e il segreto non esce
  {
    const r = run1('broken');
    ok(same(r.P1.value, { typed: 1, queued: 0 }) && !JSON.stringify(r).includes('SEGRETO'), 'prompt: righe guaste saltate, niente testo nell\'uscita');
    const v = P.create({ files: { main: '/x/y.jsonl' }, secret: SECRET });
    let threw = false;
    try { for (const o of [null, 'x', 5, {}, { type: 'user' }, { type: 'user', message: null }, { type: 'user', message: { content: 5 } }, { type: 'attachment', attachment: 7 }, { type: 'assistant', message: { content: [null, 3] } }]) v.line(o, { aid: 'main' }); v.line({ type: 'user' }, null); } catch { threw = true; }
    ok(!threw && v.end().P1.value.typed === 0, 'prompt: righe di forma strana non rompono il livello');
  }

  // ---- token senza fonte: un prompt senza uuid
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-prompt-'));
    try {
      const f = path.join(tmp, 'sess.jsonl');
      fs.writeFileSync(f, JSON.stringify({ type: 'user', turnOrigin: 'human', message: { role: 'user', content: 'x'.repeat(30) + ' una richiesta senza identificatore, abbastanza lunga da contare' } }) + '\n');
      const r = S.runOne(P, S.filesOf(f), { secret: SECRET });
      ok(r.P2.value.tokens === null && r.P2.reasons.tokens === 'no-source' && r.P2.value.chars > 60, 'prompt: P2 senza fonte per i token è null con il motivo, non 0');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  // ---- due prompt che differiscono solo per il marcatore hanno le stesse caratteristiche (CMP-PRIV-6)
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-prompt-'));
    try {
      const mk = (name, text) => {
        const f = path.join(tmp, name + '.jsonl');
        fs.writeFileSync(f, JSON.stringify({ type: 'user', uuid: 'u1', sessionId: name, turnOrigin: 'human', message: { role: 'user', content: text } }) + '\n');
        return S.runOne(P, S.filesOf(f), { secret: SECRET });
      };
      const a = mk('a', TEXT.markerBody), b = mk('b', TEXT.markerLine + '\r\n' + TEXT.markerBody), c = mk('c', 'vedi ' + TEXT.markerLine + ' nel testo');
      const { _marker: ma, ...ra } = a, { _marker: mb, ...rb } = b;
      ok(same(ra, rb) && ma === null && mb.variant === 'v2', 'prompt: il marcatore non cambia nessuna caratteristica');
      ok(c._marker === null, 'prompt: un marcatore non da solo su una riga non vale');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  // ---- CMP-REAL-1: l'app desktop (entrypoint claude-desktop su ogni riga) manda i prompt della persona con promptSource
  // sdk e turnOrigin sdk, con origin.kind human o senza origin; una riga promptSource system non è della persona
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-prompt-'));
    try {
      const first = 'Please tidy the invoice module and keep every public name exactly as it is today.';
      const mk = (name, entrypoint, rows) => {
        const f = path.join(tmp, name + '.jsonl');
        fs.writeFileSync(f, rows.map(([text, extra], i) => JSON.stringify({ type: 'user', uuid: 'u' + i, sessionId: name, entrypoint, version: '2.1.350', message: { role: 'user', content: text }, ...extra })).join('\n') + '\n');
        return S.runOne(P, S.filesOf(f), { secret: SECRET });
      };
      const both = [[first, { promptSource: 'sdk', turnOrigin: 'sdk', origin: { kind: 'human' } }], ['Now run the formatting script once please.', { promptSource: 'sdk', turnOrigin: 'sdk', origin: { kind: 'human' } }]];
      let r = mk('desk1', 'claude-desktop', both);
      ok(r.P1.value.typed === 2 && r.P1.label === 'measured' && typeof r.P9.value === 'string' && r.P2.value.chars === first.length,
        `prompt P1: nell'app desktop i prompt con origin.kind human e turnOrigin sdk sono della persona, misurati; la prima richiesta c'è (CMP-REAL-1: ${JSON.stringify(r.P1)}, P9 ${r.P9.reason || 'ok'})`);
      r = mk('desk2', 'claude-desktop', [[first, { promptSource: 'sdk', turnOrigin: 'sdk' }], ['<desktop-app-activity>window focused</desktop-app-activity>', { promptSource: 'system', turnOrigin: 'sdk' }], ['Now run the formatting script once please.', { promptSource: 'sdk', turnOrigin: 'sdk' }]]);
      ok(r.P1.value.typed === 2 && r.P1.label === 'derived' && typeof r.P9.value === 'string',
        `prompt P1: senza origin, turnOrigin sdk su una riga dell'app desktop è la persona (derivato dall'entrypoint); la riga promptSource system no (${JSON.stringify(r.P1)})`);
      // CMP-REAL-4, CMP-REAL-6 (M6): nella via dell'entrypoint non contano le lettere degli agenti, le notifiche, l'attività
      // dell'app, un promemoria da solo, né una riga con un origin che non è la persona
      const sdk = { promptSource: 'sdk', turnOrigin: 'sdk' }, bare = { turnOrigin: 'sdk' };
      const notPerson = [
        ['task-notification', ['<task-notification><task-id>t1</task-id><status>completed</status><summary>Agent finished the review</summary></task-notification>', sdk]],
        ['teammate', ['Another Claude session sent a message:\n<teammate-message teammate_id="reviewer">The review is done, two notes.</teammate-message>', sdk]],
        ['desktop-app-activity', ['<desktop-app-activity>window focused on the editor pane</desktop-app-activity>', bare]],
        ['system-reminder', ['<system-reminder>The date changed while the session was open.</system-reminder>', sdk]],
        ['origin task-notification', ['The background check of the build finished without errors.', { ...sdk, origin: { kind: 'task-notification' } }]],
        ['origin peer', ['Please look at the second file next, I took the first one.', { ...sdk, origin: { kind: 'peer' } }]],
        // una riga di testo semplice, senza tag, che il sistema ha scritto (promptSource system)
        ['promptSource system', ['Continue with the remaining steps of the plan you wrote before.', { promptSource: 'system', turnOrigin: 'sdk' }]],
      ];
      const counted = notPerson.filter(([, row]) => mk('np', 'claude-desktop', [row]).P1.value.typed !== 0).map(([w]) => w);
      r = mk('desk3', 'claude-desktop', [...notPerson.map(([, row]) => row), [first, sdk]]);
      ok(!counted.length && r.P1.value.typed === 1 && r.P2.value.chars === first.length,
        `prompt P1: nell'app desktop senza origin non sono della persona notifiche, lettere di agenti, attività dell'app, un promemoria da solo, né origin task-notification o peer (CMP-REAL-4: contati ${JSON.stringify(counted)}, ${JSON.stringify(r.P1)})`);
      r = mk('sdk1', 'sdk-ts', [[first, { promptSource: 'sdk', turnOrigin: 'sdk' }]]);
      ok(r.P1.value.typed === 0 && r.P9.reason === 'not-applicable', `prompt P1: turnOrigin sdk da uno script (sdk-ts) senza origin non è la persona (${JSON.stringify(r.P1)})`);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  // ---- privacy: nessun pezzo di 12+ caratteri dei testi delle fixture nell'uscita (il marcatore esce, come id opachi)
  {
    let leaks = 0, windows = 0;
    for (const file of walk(BASE)) {
      const dir = path.dirname(path.dirname(file)) === BASE || path.dirname(file) === path.join(BASE, path.basename(path.dirname(file))) ? path.basename(path.dirname(file)) : null;
      if (!dir || path.dirname(path.dirname(file)) !== BASE) continue; // solo i principali
      const out = JSON.stringify(run1(dir));
      for (const t of texts(file)) for (let i = 0; i + 12 <= t.length; i++) { windows++; if (out.includes(t.slice(i, i + 12))) leaks++; }
    }
    ok(windows > 2000 && leaks === 0, `prompt: nessun testo delle fixture nell'uscita (${windows} finestre di 12 caratteri, ${leaks} trovate)`);
    ok(CASES.every(c => { const j = JSON.stringify(run1(c)); return !/\/work\/demo|src\/report/.test(j); }), 'prompt: nessun percorso nell\'uscita');
  }
}

module.exports = { run };
if (require.main === module) {
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
