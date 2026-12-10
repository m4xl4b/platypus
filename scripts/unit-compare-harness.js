#!/usr/bin/env node
'use strict';
// Prove dello strato HARNESS dell'impronta (2.21, K1): H1…H10 su sessioni e cartelle SINTETICHE generate da
// scripts/fixtures/compare/harness/make.js in una cartella temporanea (mai ~/.claude, mai ~/.platypus).
// I valori attesi sono CALCOLATI A MANO dalle fixture (i conti sono nei commenti), non letti dall'estrattore.
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'src', 'core', 'compare', 'common'));
const S = require(path.join(ROOT, 'src', 'core', 'compare', 'session'));
const H = require(path.join(ROOT, 'src', 'core', 'compare', 'harness'));
const make = require('./fixtures/compare/harness/make');

const SECRET = 'prova-segreto-harness';
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const hm = t => C.hmac(SECRET, t);
const j = v => JSON.stringify(v);

function run(ok) {
  console.log('impronta: lo strato harness');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-harness-'));
  try {
    const F = make.build(tmp);
    const FRESH = F.T0 + 3600 * 1000;          // un'ora dopo la sessione: le impostazioni contano come lette ora (measured)
    const STALE = F.T0 + 30 * 24 * 3600 * 1000; // un mese dopo: estimated
    const go = (sess, o = {}) => {
      const files = S.filesOf(F.sessions[sess], { cwd: o.cwd === undefined ? F.proj : o.cwd, home: o.home === undefined ? F.home : o.home, source: o.source || 'code' });
      return S.runOne(H, files, { secret: SECRET, platypus: o.platypus || null, now: () => o.now || FRESH });
    };
    const WATCHED = { feedback: { sessionLessons: 'on', fear: 'shadow', elder: 'weird', bogus: 'on' }, guard: 'auto' };
    const a = go('a', { platypus: WATCHED });

    ok(j(Object.keys(a)) === j(H.IDS) && H.LAYER === 'harness', 'harness: restituisce tutti gli id del catalogo H1…H10');

    // ---- H1. Chiamate (id di messaggio distinti, <synthetic> escluso, il fork non rifà quelle del capo):
    // capo: m1, m2, m5 opus = 3; m4 sonnet = 1 (m3 è <synthetic>, le due righe di m1 contano una volta). ag1 (verifier): m10 haiku = 1.
    // ag2 (subagent_type "my secret agent" non definito) = other: m11 haiku = 1. fk1 (fork, di serie): m12 sonnet = 1 (m1 copiata dal capo, saltata).
    // Effort: capo l'ultimo = medium (m4), verifier low.
    ok(j(a.H1.value) === j({
      models: { 'fork:claude-sonnet-4-6': 1, 'lead:claude-opus-4-8': 3, 'lead:claude-sonnet-4-6': 1, 'other:claude-haiku-4-5': 1, 'verifier:claude-haiku-4-5': 1 },
      effort: { lead: 'medium', verifier: 'low' },
    }) && a.H1.label === 'measured', 'H1: modelli con conteggi e effort per tipo di agente (un tipo non definito è other, il fork non rifà il capo)');

    // ---- H2: permissionMode delle righe utente principali: default, default, plan, auto, auto → ultimo auto, 2 cambi.
    // Default dalle impostazioni: home "default", progetto "acceptEdits" (l'ultimo vince).
    ok(j(a.H2.value) === j({ last: 'auto', changes: 2, default: 'acceptEdits' }) && a.H2.label === 'derived' && a.H2.labels.last === 'measured' && a.H2.labels.default === 'measured', 'H2: ultima modalità, cambi e default delle impostazioni');

    // ---- H3: due forme. La prima: github a, b(diff.), c(diff.); my_server_acme ping. La seconda (l'ultima): github a, b(diff.).
    // → github: 2 strumenti, 1 differito, hash di "a\nb"; my_server_acme (non più nell'ultima forma) resta con 1 strumento, hash di "ping".
    // Configurati: github, "my server@acme" (= my_server_acme), unused (.mcp.json) e docs (impostazioni) → mai caricati: unused e docs = 2.
    ok(j(a.H3.value) === j({ tools: { github: 2, my_server_acme: 1 }, deferred: { github: 1, my_server_acme: 0 }, hmac: { github: hm('a\nb'), my_server_acme: hm('ping') }, unloaded: 2 }) && a.H3.label === 'measured', 'H3: server MCP dall\'ultima forma (e dalle precedenti), differiti, hash, configurati mai caricati');

    // ---- H4: PreToolUse = comando del progetto + comando locale (quello di Platypus escluso), hash dei due ordinati;
    // Stop = 1 (il consiglio di Platypus escluso); WeirdEvent → other (1). Platypus c'è. A runtime: stop_hook_summary 2+1 = 3, più 4 allegati
    // (success, non_blocking, blocking → +1 ciascuno) = 6 eseguiti; errori: 1 + non_blocking + blocking = 3; fermati: 1 (prevented) + stopped_continuation = 2.
    ok(j(a.H4.value) === j({
      handlers: { PreToolUse: 2, Stop: 1, other: 1 },
      hmac: { PreToolUse: hm([make.SECRETS.hookCmd, make.SECRETS.hookCmd2].sort().join('\n')), Stop: hm(make.SECRETS.stopCmd), other: hm('foo') },
      ours: true, ran: 6, failed: 3, stopped: 2,
    }) && a.H4.labels.ran === 'measured' && a.H4.labels.handlers === 'measured', 'H4: hook per evento (numero e hash), di Platypus a parte, eseguiti, falliti, fermati');

    // ---- H5: agenti reviewer (utente) e verifier (progetto); skill deploy (progetto) e toolkit:lint (plugin); hash = hmac dello sha256 del file
    ok(j(a.H5.value) === j({
      agents: ['reviewer', 'verifier'], agentsMore: 0, skills: ['deploy', 'toolkit:lint'], skillsMore: 0,
      hmac: { 'agent:reviewer': hm(sha('agente inventato che rivede')), 'agent:verifier': hm(sha('agente inventato che verifica')), 'skill:deploy': hm(sha('skill inventata del progetto')), 'skill:toolkit:lint': hm(sha('skill inventata del plugin')) },
    }), 'H5: agenti e skill definiti con l\'hash di ogni file');

    // ---- H6: package.json con test, lint, lint:fix, typecheck, build, format, dev + pnpm-lock → tutte e cinque, runner pnpm.
    // Comandi di shell (capo e sottoagenti): "pnpm test" (capo) e "pnpm test" (ag1) e PowerShell "npm test" = test 3;
    // "pnpm run lint:fix" = lint 1; "npm run build" = build 1; "pnpm run format" = format 1; "pnpm typecheck" = typecheck 1; "pnpm run dev" e cat = niente.
    ok(j(a.H6.value) === j({ available: { test: true, lint: true, typecheck: true, build: true, format: true }, runner: 'pnpm', ran: { test: 3, lint: 1, typecheck: 1, build: 1, format: 1 } }) && a.H6.labels.ran === 'derived', 'H6: test e lint disponibili, runner, comandi eseguiti per classe');

    // ---- H7: funzioni note con modo; elder "weird" → other; bogus scartata; guard auto
    ok(j(a.H7.value) === j({ feedback: { elder: 'other', fear: 'shadow', sessionLessons: 'on' }, guard: 'auto' }) && a.H7.label === 'measured', 'H7: funzioni di Platypus e guardia');
    ok(go('a').H7.reason === 'not-watched' && go('a').H7.value === null, 'H7: una sessione mai vista da Platypus è not-watched');

    // ---- H8: la prima riga principale con version è la prima (2.1.335, non 2.1.999); entrypoint dalla prima che lo ha (cli)
    ok(j(a.H8.value) === j({ version: '2.1.335', entrypoint: 'cli' }), 'H8: versione ed entry point della prima riga che li ha');

    // ---- H9: Skill toolkit:lint → plugin toolkit (definito e abilitato); ghost:thing non è noto → other 1; "my secret agent" non ha i due punti.
    // enabledPlugins: toolkit@market true, off@market false → solo toolkit.
    ok(j(a.H9.value) === j({ used: ['toolkit'], defined: ['toolkit'], enabled: ['toolkit'], other: 1 }), 'H9: plugin usati (solo se noti), definiti e abilitati');

    // ---- H10: principale: config/rule, user_temporary/classifier, weird-source (→ other)/hook; sottoagente ag1: config/mode
    ok(j(a.H10.value) === j({ source: { config: 2, other: 1, user_temporary: 1 }, reason: { classifier: 1, hook: 1, mode: 1, rule: 1 }, subagents: 1 }) && a.H10.label === 'measured', 'H10: decisioni sui permessi per chi ha deciso e come, anche dei sottoagenti');

    // ---- l'età della sessione cambia l'etichetta di ciò che viene dai file, non di ciò che viene dal transcript
    const old = go('a', { now: STALE });
    ok(old.H2.labels.default === 'estimated' && old.H2.labels.last === 'measured' && old.H4.labels.handlers === 'estimated' && old.H4.labels.ran === 'measured' && old.H3.labels.unloaded === 'estimated' && old.H3.labels.tools === 'measured' && old.H6.labels.available === 'estimated' && old.H5.label === 'estimated', 'harness: per una sessione vecchia ciò che viene dai file è estimated, il transcript resta measured');
    ok(j(old.H1.value) === j(a.H1.value) && j(old.H4.value) === j(a.H4.value), 'harness: i valori non dipendono dall\'orologio, solo le etichette');

    // ---- una sessione ripresa: la storia due volte (stesso uuid) conta una volta: 1 chiamata opus, 1 decisione, nessun cambio
    const r = go('r');
    ok(j(r.H1.value.models) === j({ 'lead:claude-opus-4-8': 1 }) && r.H10.value.source.config === 1 && r.H2.value.changes === 0 && r.H2.value.last === 'default', 'harness: una sessione ripresa non conta due volte la storia');

    // ---- una sessione vecchia (2.1.217): niente permessi né decisioni, MCP solo dagli usi (limite inferiore)
    const o = go('o', { cwd: F.proj2, home: F.home3 });
    // usati: github con search e read = 2 strumenti, nessun differito; hash di "read\nsearch"; configurati: nessuno nel progetto nudo → 0
    ok(o.H10.reason === 'no-source' && o.H2.reason === 'no-source', 'harness: una versione vecchia senza permissionMode né permissionDecision dà no-source, non 0');
    ok(j(o.H3.value) === j({ tools: { github: 2 }, deferred: { github: 0 }, hmac: { github: hm('read\nsearch') }, unloaded: 0 }) && o.H3.labels.tools === 'estimated', 'H3: prima di 2.1.3xx i server vengono dagli strumenti usati (estimated, limite inferiore)');
    ok(j(o.H8.value) === j({ version: '2.1.217', entrypoint: 'cli' }) && j(o.H1.value.models) === j({ 'lead:claude-opus-4-1': 1 }) && j(o.H1.value.effort) === '{}', 'H1: senza effort sulla riga l\'effort manca (non è inventato)');

    // ---- Cowork: version 2.1.217, entrypoint local-agent, niente campi 2.1.3xx; l'effort del sottoagente dai metadati
    const cw = go('c', { cwd: '', home: F.home2, source: 'cowork' });
    ok(j(cw.H8.value) === j({ version: '2.1.217', entrypoint: 'local-agent' }) && j(cw.H1.value) === j({ models: { 'Explore:claude-haiku-4-5': 1, 'lead:claude-sonnet-4-5': 1 }, effort: { Explore: 'xhigh' } }), 'harness: Cowork, versione 2.1.217 con effort dai metadati del sottoagente');
    ok(cw.H6.reason === 'no-source' && cw.H3.reason === 'no-source' && cw.H10.reason === 'no-source' && cw.H2.reason === 'no-source', 'harness: Cowork senza cartella di progetto e senza campi 2.1.3xx dà no-source');
    const codeNoEffort = go('c', { cwd: '', home: F.home2, source: 'code' });
    ok(j(codeNoEffort.H1.value.effort) === '{}', 'H1: l\'effort dei metadati vale solo per Cowork');

    // ---- una sessione senza hook: progetto nudo e cartella di configurazione vuota → H4 no-source; con impostazioni senza hook → 0 gestori
    const n = go('n', { cwd: F.proj2, home: F.home3 });
    ok(n.H4.reason === 'no-source' && n.H9.reason === 'no-source' && n.H3.reason === 'no-source', 'harness: una sessione senza hook né impostazioni dà no-source per hook, plugin e MCP');
    ok(j(n.H6.value) === j({ available: { test: false, lint: false, typecheck: false, build: false, format: false }, runner: 'npm', ran: { test: 0, lint: 0, typecheck: 0, build: 0, format: 0 } }), 'H6: un progetto senza test né lint ha tutto a falso e runner npm');
    ok(j(n.H2.value) === j({ last: 'default', changes: 0 }) && j(n.H5.value.agents) === '[]', 'H2: senza impostazioni vale solo la modalità vista; H5: nessun agente definito');
    const n2 = go('n', { cwd: F.proj2, home: F.home2 });
    ok(j(n2.H4.value) === j({ handlers: {}, hmac: {}, ours: false, ran: 0, failed: 0, stopped: 0 }), 'H4: impostazioni senza hook danno zero gestori');

    // ---- un hook senza Platypus: ours false
    ok(a.H4.value.ours === true && n2.H4.value.ours === false, 'H4: si dice se ci sono gli hook di Platypus');

    // ---- stabilità: due calcoli danno lo stesso JSON (chiavi ordinate)
    ok(j(go('a', { platypus: WATCHED })) === j(a), 'harness: lo stesso harness dà lo stesso valore (canonico)');
    // con un altro segreto gli hash cambiano ma non i conteggi
    const other = S.runOne(H, S.filesOf(F.sessions.a, { cwd: F.proj, home: F.home }), { secret: 'altro', now: () => FRESH });
    ok(other.H3.value.hmac.github !== a.H3.value.hmac.github && j(other.H3.value.tools) === j(a.H3.value.tools), 'harness: gli hash dipendono dal segreto dell\'installazione');

    // ---- un nome di server strano diventa server-<hash>
    {
      const f = path.join(tmp, 'strano.jsonl');
      fs.writeFileSync(f, j({ type: 'api-request-shape', uuid: 's', shape: { tools: [{ name: 'mcp__ac me@x.com__go' }] } }) + '\n');
      const r2 = S.runOne(H, S.filesOf(f, { cwd: F.proj2, home: F.home3 }), { secret: SECRET });
      ok(Object.keys(r2.H3.value.tools).length === 1 && /^server-[0-9a-f]{8}$/.test(Object.keys(r2.H3.value.tools)[0]) && !j(r2).includes('acme') && !j(r2).includes('x.com'), 'H3: un server dal nome strano diventa server-<hash>, mai il nome');
    }

    // ---- una riga guasta non rompe lo strato (la fixture A ne ha una; qui anche valori di tipo sbagliato dati direttamente)
    ok(a.H1.value !== null, 'harness: la riga guasta della fixture A non ha rotto lo strato');
    {
      const x = H.create(S.open(S.filesOf(F.sessions.n, { cwd: F.proj2, home: F.home3 }), { secret: SECRET }));
      const at = { aid: 'main', meta: null };
      let threw = false;
      try {
        for (const l of [null, 5, 'x', [], {}, { type: 'assistant' }, { type: 'assistant', message: { model: 5, content: 'x' } }, { type: 'user', permissionMode: 7, permissionDecision: 'x' },
          { type: 'system', subtype: 'stop_hook_summary', hookCount: 'x', hookErrors: 3 }, { type: 'attachment', attachment: null }, { type: 'api-request-shape', shape: { tools: [null, 1, { name: 5 }] } },
          { type: 'assistant', message: { content: [null, { type: 'tool_use', name: 'Bash', input: null }, { type: 'tool_use', name: 'Agent', input: { subagent_type: 5 } }] } }]) x.line(l, at);
        x.line({ type: 'assistant', message: { content: [] } }, { aid: 'zz', meta: { agentType: 5 } });
        x.end();
      } catch { threw = true; }
      ok(!threw, 'harness: righe con tipi sbagliati non rompono lo strato');
    }

    // ---- PRIVACY: nessuna sottostringa di 12+ caratteri dei testi della fixture (prompt, risposte, risultati, comandi,
    // URL, argomenti, nomi inventati) compare nell'output di nessuna delle sessioni
    const texts = [...Object.values(make.SECRETS), 'k-secret-value', 'secret-env-value', 'https://docs.example/never', 'tool output with', 'C:/x/platypus-hook/pre', 'agente inventato che', 'skill inventata del', 'prompt di sistema inventato'];
    const outputs = [a, go('a', { now: STALE }), r, o, cw, n, n2].map(j).join('\n');
    let leak = null;
    for (const t of texts) for (let i = 0; i + 12 <= t.length && !leak; i++) { const piece = t.slice(i, i + 12); if (outputs.includes(piece)) leak = piece; }
    ok(!leak, 'harness: nessuna sottostringa di 12+ caratteri di testi, comandi o URL nell\'output' + (leak ? ' (trovato: ' + leak + ')' : ''));
    ok(!/https?:|@acme|\\\\|[A-Za-z]:[\\/]/.test(outputs), 'harness: niente URL né percorsi nell\'output');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { run };
if (require.main === module) {
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
