#!/usr/bin/env node
'use strict';
// Prove dello strato CONTEXT dell'impronta (2.21, K1): C1–C10 di docs/plans/comparison-features.md, su fixture
// sintetiche (scripts/fixtures/compare/context/, rigenerabili con make.js) e su quelle del pacco (scripts/fixtures/parcel/,
// solo lette). I numeri attesi sono calcolati a mano dalle fixture: come, è scritto accanto a ogni prova.
// Si possono lanciare anche da sole: node scripts/unit-compare-context.js

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'src', 'core', 'compare', 'common'));
const S = require(path.join(ROOT, 'src', 'core', 'compare', 'session'));
const X = require(path.join(ROOT, 'src', 'core', 'compare', 'context'));
const H = require(path.join(ROOT, 'src', 'core', 'compare', 'harness'));
const prices = require(path.join(ROOT, 'src', 'core', 'parcel', 'prices'));
const { Parcels } = require(path.join(ROOT, 'src', 'core', 'parcel'));
const { Synth, fake } = require(path.join(ROOT, 'src', 'core', 'parcel', 'synth'));
const calls = require(path.join(ROOT, 'src', 'core', 'parcel', 'calls'));
const ws = require(path.join(ROOT, 'src', 'core', 'parcel', 'wire-synth'));

const FIX = path.join(__dirname, 'fixtures', 'compare', 'context');
const PFIX = path.join(__dirname, 'fixtures', 'parcel');
const SECRET = 'prova-segreto-contesto';
const COWORK_HOME = path.join(PFIX, 'cowork', 'local-agent-mode-sessions', 'a', 'b', 'local_1', '_claude');
const COWORK_MAIN = path.join(COWORK_HOME, 'projects', '-sessions-calm-test-curie', 'fixture-cowork.jsonl');

const fx = n => path.join(FIX, n + '.jsonl');
const feats = (main, opts = {}, secret = SECRET) => S.runOne(X, S.filesOf(main, opts), { secret });
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.abs(b);
const J = o => JSON.stringify(o);
const sorted = o => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
const lines = f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const write = (f, ls) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ls.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n'); };

// tutti i testi di una fixture (prompt, risposte, memoria senza intestazione, risultati degli strumenti, argomenti): quello che
// non deve mai uscire dall'estrattore
function textsOf(main) {
  const out = [];
  const files = [main];
  const sub = main.replace(/\.jsonl$/, '') + path.sep + 'subagents';
  try { for (const n of fs.readdirSync(sub)) if (/\.jsonl$/.test(n)) files.push(path.join(sub, n)); } catch {}
  for (const f of files) for (const o of lines(f)) {
    const m = o.message;
    if (m && typeof m.content === 'string') out.push(m.content);
    for (const b of (m && Array.isArray(m.content) ? m.content : [])) {
      if (b && typeof b.text === 'string') out.push(b.text);
      if (b && b.type === 'tool_result') out.push(typeof b.content === 'string' ? b.content : J(b.content));
      if (b && b.type === 'tool_use' && b.input && typeof b.input.args === 'string') out.push(b.input.args);
    }
    for (const r of Array.isArray(o.rendered) ? o.rendered : []) if (r && typeof r.content === 'string') out.push(r.content.replace(/^[ \t]*Contents of [^\n]*:[ \t]*$/gm, ''));
    const at = o.attachment;
    if (at && typeof at.content === 'string') out.push(at.content.replace(/^[ \t]*Contents of [^\n]*:[ \t]*$/gm, ''));
  }
  return out;
}
// una sottostringa di 12 caratteri o più di uno dei testi dentro l'output?
function leaks(output, texts) {
  const s = J(output);
  for (const t of texts) {
    const clean = t.replace(/\s+/g, ' ');
    for (let i = 0; i + 12 <= clean.length; i += 1) if (s.includes(clean.slice(i, i + 12))) return clean.slice(i, i + 12);
  }
  return null;
}

function run(ok) {
  console.log('impronta: lo strato del contesto');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-ctx-'));
  try {
    ok(X.LAYER === 'context' && J(X.IDS) === J(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11']), 'contesto: lo strato e i suoi undici id');

    // ---------------------------------------------------------------- il contratto, su tutte le fixture
    const all = [
      ['memory-posix', { cwd: '/work/demo', home: '/home/u/.claude' }], ['memory-win', { cwd: 'C:\\work\\demo', home: 'C:\\Users\\u\\.claude' }], ['skills', {}], ['shapes', {}],
      ['compactions', {}], ['fill-1m', {}], ['fill-big', {}], ['resumed', {}], ['cowork-217', { cwd: '/sessions/calm-test-curie', source: 'cowork' }],
    ].map(([n, o]) => [fx(n), o]);
    all.push([path.join(PFIX, 'tool-loop.jsonl'), {}], [path.join(PFIX, 'compaction.jsonl'), {}], [path.join(PFIX, 'team.jsonl'), {}], [path.join(PFIX, 'wire', 'proj', 'wire-a.jsonl'), {}], [COWORK_MAIN, { cwd: '/sessions/calm-test-curie', home: COWORK_HOME, source: 'cowork' }]);
    let shapeOk = true, why = '';
    const outs = new Map();
    for (const [f, o] of all) {
      const r = feats(f, o);
      outs.set(f, r);
      for (const id of X.IDS) {
        const v = r[id];
        const good = v && ((v.label && C.LABELS.includes(v.label) && v.value != null) || (v.label === null && v.value === null && C.REASONS.includes(v.reason)));
        if (!good) { shapeOk = false; why = path.basename(f) + ' ' + id; }
      }
      if (Object.keys(r).length !== X.IDS.length) { shapeOk = false; why = path.basename(f) + ' id in più'; }
    }
    ok(shapeOk, 'contesto: ogni fixture dà tutti gli id, ognuno con valore ed etichetta o con il motivo (' + why + ')');
    ok(J(feats(fx('memory-posix'), all[0][1])) === J(feats(fx('memory-posix'), all[0][1])), 'contesto: lo stesso segreto dà lo stesso risultato');

    // ---------------------------------------------------------------- C2: i file di memoria
    // Dalle fixture (make.js): il corpo di ogni file è un testo inventato, e i caratteri e le righe si contano sul corpo
    // senza intestazione, tagliato ai bordi. /work/demo/CLAUDE.md: "Keep queries parameterised." (27) + a capo + "Add an index
    // for every new filter." (34) = 62 caratteri, 2 righe, inviato due volte (instructions e poi nested_memory).
    const m = outs.get(fx('memory-posix')).C2;
    const by = {}; for (const e of m.value) by[e.path || e.role + ':' + e.chars] = e;
    ok(m.label === 'measured' && m.value.length === 11 && !m.more, `contesto C2: undici file distinti (${m.value.length}), misurati`);
    const claude = by['CLAUDE.md'];
    ok(claude && claude.role === 'project' && claude.chars === 62 && claude.lines === 2 && claude.sends === 2 && claude.pathHash === null, 'contesto C2: il file del progetto, relativo, 62 caratteri, 2 righe, inviato 2 volte');
    ok(claude.hash === C.hmac(SECRET, 'Keep queries parameterised.\nAdd an index for every new filter.'), 'contesto C2: l\'hash è quello del testo senza intestazione');
    ok(by['src/CLAUDE.md'].chars === 40 && by['CLAUDE.local.md'].role === 'project-local' && by['CLAUDE.local.md'].path === 'CLAUDE.local.md', 'contesto C2: un file annidato e CLAUDE.local.md dentro il progetto hanno il percorso relativo');
    ok(by['docs/CLAUDE.md'].chars === 34 && by['sub/CLAUDE.md'].chars === 17, 'contesto C2: due file in un testo solo (stile claudeMd) si separano, la chiusura del promemoria non entra');
    const user = m.value.find(e => e.role === 'user'), auto = m.value.filter(e => e.role === 'auto-memory'), other = m.value.find(e => e.role === 'other');
    ok(user && user.path === null && user.pathHash === C.hmac(SECRET, '/home/u/.claude/CLAUDE.md') && user.chars === 26, 'contesto C2: il file dell\'utente ha il ruolo user e l\'hash del percorso, senza percorso');
    ok(auto.length === 2 && auto.every(e => e.path === null && /^[0-9a-f]{16}$/.test(e.pathHash)) && auto.map(e => e.chars).sort().join() === '50,94', 'contesto C2: i due file della memoria automatica (94 e 50 caratteri) senza nome');
    ok(other && other.chars === 40 && other.path === null, 'contesto C2: un file fuori dal progetto e dalla cartella di configurazione è other');
    const loc = m.value.find(e => e.role === 'project-local' && e.path === null);
    ok(loc && loc.chars === 39 && loc.pathHash === C.hmac(SECRET, '/elsewhere/team/CLAUDE.local.md'), 'contesto C2: CLAUDE.local.md fuori dal progetto è project-local, con l\'hash del percorso');
    const noHead = m.value.find(e => e.role === 'unknown');
    ok(noHead && noHead.path === null && noHead.pathHash === null && noHead.chars === 48 && noHead.hash === C.hmac(SECRET, 'Plain rules that arrive without any header line.'), 'contesto C2: senza intestazione il percorso è null (hash del testo intero)');
    ok(!J(m).includes('alice') && !J(m).includes('elsewhere') && !J(m).includes('/opt') && !m.value.some(e => e.path && (e.path.startsWith('/') || /^[A-Za-z]:/.test(e.path))), 'contesto C2: mai il nome di un file fuori dal progetto, mai un percorso assoluto');
    ok(J(feats(fx('memory-posix'), all[0][1], 'altro-segreto').C2.value.map(e => [e.chars, e.lines, e.sends])) === J(m.value.map(e => [e.chars, e.lines, e.sends])) && feats(fx('memory-posix'), all[0][1], 'altro-segreto').C2.value[0].hash !== m.value[0].hash, 'contesto C2: i numeri non dipendono dal segreto, gli hash sì');

    // Windows: percorsi con la barra rovesciata, maiuscole diverse (c:\Work\Demo\docs\CLAUDE.md è dentro C:\work\demo)
    const w = outs.get(fx('memory-win')).C2.value;
    const wby = Object.fromEntries(w.map(e => [e.path || e.role, e]));
    ok(w.length === 5 && wby['CLAUDE.md'].chars === 23 && wby['docs/CLAUDE.md'].chars === 18 && wby.user.chars === 35 && wby['auto-memory'].chars === 25 && wby.other.chars === 27, 'contesto C2: percorsi Windows (maiuscole indifferenti): progetto, utente, memoria automatica, altro disco');
    ok(wby['auto-memory'].pathHash === C.hmac(SECRET, 'C:/Users/u/.claude/projects/C--work-demo/memory/carol-notes.md') && !J(w).includes('carol'), 'contesto C2: Windows, la memoria automatica senza nome (hash del percorso con barre diritte)');

    // il tetto di 100 file
    {
      const f = path.join(tmp, 'many', 'many.jsonl');
      write(f, Array.from({ length: 120 }, (_, i) => ({ type: 'attachment', sessionId: 'many', attachment: { type: 'memory' }, rendered: [{ content: 'Contents of /work/demo/m' + i + '/CLAUDE.md:\n\n' + 'x'.repeat(i + 1) }] })));
      const r = feats(f, { cwd: '/work/demo' }).C2;
      ok(r.value.length === 100 && r.more === 20 && r.value[0].chars === 120 && r.value[99].chars === 21, 'contesto C2: al massimo 100 file, i più grandi, e quanti sono rimasti fuori (20)');
    }

    // versioni vecchie: l'allegato ha content, non rendered; la sessione Cowork 2.1.217 dà il percorso dall'intestazione
    const cw = outs.get(fx('cowork-217'));
    ok(cw.C2.label === 'measured' && cw.C2.value.length === 1 && cw.C2.value[0].path === 'CLAUDE.md' && cw.C2.value[0].chars === 54 && cw.C2.value[0].lines === 1, 'contesto C2: Cowork 2.1.217 (attachment.content, senza rendered): il file dall\'intestazione, 54 caratteri');
    // senza allegati di memoria e senza rendered: i file su disco come ripiego, stimati; senza niente, no-source
    const disk = outs.get(COWORK_MAIN).C2;
    const diskText = fs.readFileSync(path.join(COWORK_HOME, 'CLAUDE.md'), 'utf8').trim();
    ok(disk.label === 'estimated' && disk.value.length === 1 && disk.value[0].role === 'user' && disk.value[0].path === null && disk.value[0].chars === diskText.length && disk.value[0].hash === C.hmac(SECRET, diskText) && !('sends' in disk.value[0]), 'contesto C2: senza allegati (Cowork 2.1.217) il CLAUDE.md della cartella .claude, come ripiego, stimato');
    ok(outs.get(fx('compactions')).C2.reason === 'no-source' && outs.get(fx('shapes')).C2.label === 'measured' && outs.get(fx('shapes')).C2.value.length === 0, 'contesto C2: una sessione vecchia senza memoria è no-source; una 2.1.3xx senza memoria è un elenco vuoto misurato');
    {
      // il ripiego sul disco: il progetto ha CLAUDE.md e CLAUDE.local.md
      const proj = path.join(tmp, 'proj'); fs.mkdirSync(proj, { recursive: true });
      fs.writeFileSync(path.join(proj, 'CLAUDE.md'), 'Regola uno.\nRegola due.\n'); fs.writeFileSync(path.join(proj, 'CLAUDE.local.md'), 'Solo mia.');
      const r = feats(fx('compactions'), { cwd: proj }).C2;
      ok(r.label === 'estimated' && r.value.map(e => e.path).sort().join() === 'CLAUDE.local.md,CLAUDE.md' && r.value.find(e => e.path === 'CLAUDE.md').lines === 2, 'contesto C2: il ripiego dal progetto (percorsi relativi, righe contate)');
    }

    // ---------------------------------------------------------------- C3: le chiamate Skill
    // skills.jsonl: dieci chiamate Skill nel capo e nel fork (deploy ×3 nel capo, +1 nell'ultima chiamata del capo, la cui
    // riga è copiata nel fork: si conta una volta sola; toolkit:lint ×1 nel capo e ×1 nel fork; acme-billing-q3 e
    // "do my taxes please" non sono ammessi; acme:ship è una plugin:skill riuscita, ma si tiene solo se il plugin acme è
    // installato (CMP-PRIV-12); acme:broken ha dato errore)
    {
      const proj = path.join(tmp, 'sk'), home = path.join(tmp, 'skhome');
      write(path.join(proj, '.claude', 'skills', 'deploy', 'SKILL.md'), ['Skill inventata.']);
      write(path.join(home, 'plugins', 'cache', 'market', 'toolkit', 'skills', 'lint', 'SKILL.md'), ['Skill inventata.']);
      const r = feats(fx('skills'), { cwd: proj, home }).C3;
      ok(r.label === 'measured' && J(sorted(r.value.by)) === J(sorted({ deploy: 4, 'toolkit:lint': 2, other: 4 })) && r.value.calls === 10 && r.value.listingChars === 4000, 'contesto C3: skill note per nome (deploy 4, toolkit:lint 2), acme:ship con il plugin non installato è other; elenco da 4000 caratteri');
      ok(!J(r).includes('acme-billing') && !J(r).includes('taxes') && !J(r).includes('broken') && !J(r).includes('hunter2'), 'contesto C3: i nomi non ammessi, quelli con errore e gli argomenti non escono');
      const r0 = feats(fx('skills'), {}).C3;
      ok(J(r0.value.by) === J({ other: 10 }), 'contesto C3: senza skill e plugin installati ogni nome è other');
      write(path.join(home, 'plugins', 'cache', 'market', 'acme', 'skills', 'release', 'SKILL.md'), ['Skill inventata.']);
      const r2 = feats(fx('skills'), { cwd: proj, home }).C3;
      ok(J(sorted(r2.value.by)) === J(sorted({ deploy: 4, 'toolkit:lint': 2, 'acme:ship': 1, other: 3 })), 'contesto C3: con il plugin acme installato, la sua skill riuscita acme:ship si tiene');
    }
    ok(J(outs.get(fx('memory-posix')).C3.value) === J({ calls: 0, by: {}, listingChars: 4000 }) && outs.get(fx('shapes')).C3.value.listingChars === undefined, 'contesto C3: nessuna Skill è 0 (non no-source); l\'elenco solo se c\'è');

    // ---------------------------------------------------------------- C6: le compattazioni
    // compactions.jsonl: una automatica (preTokens 150000) e una manuale (90000), sette chiamate a 10 minuti l'una
    // dall'altra: sette fette da 5 minuti = 35 minuti di lavoro; 2 compattazioni / (35/60 ore) = 3,43 all'ora
    ok(J(outs.get(fx('compactions')).C6.value) === J({ count: 2, auto: 1, manual: 1, meanPreTokens: 120000, perHour: 3.43 }) && outs.get(fx('compactions')).C6.label === 'derived' && outs.get(fx('compactions')).C6.labels.perHour === 'derived' && outs.get(fx('compactions')).C6.labels.count === 'measured', 'contesto C6: 2 compattazioni, 1 automatica e 1 manuale, media 120000, 3,43 all\'ora (il ritmo è derivato, CMP-CONTEXT-1)');
    ok(outs.get(fx('resumed')).C6.label === 'measured' && !outs.get(fx('resumed')).C6.labels, 'contesto C6: senza ritmo orario resta misurato');
    // resumed.jsonl: la compattazione automatica è della sessione vecchia (altro sessionId): conta solo la manuale (70000); poco lavoro: niente per ora
    ok(J(outs.get(fx('resumed')).C6.value) === J({ count: 1, auto: 0, manual: 1, meanPreTokens: 70000 }), 'contesto C6: in una sessione ripresa contano solo le compattazioni nuove, e sotto un quarto d\'ora niente tasso orario');
    ok(J(outs.get(fx('resumed')).C3.value.by) === J({ other: 1 }) && outs.get(fx('resumed')).C3.value.calls === 1, 'contesto C3: in una sessione ripresa contano solo le chiamate nuove (1, non 2)');
    // Cowork 2.1.217: il confine non ha trigger né preTokens: solo il conteggio, mai 0 inventato
    ok(J(outs.get(fx('cowork-217')).C6.value) === J({ count: 1 }), 'contesto C6: Cowork 2.1.217 senza trigger e preTokens dà solo il conteggio');
    ok(J(outs.get(fx('shapes')).C6.value) === J({ count: 0, auto: 0, manual: 0 }), 'contesto C6: nessuna compattazione è 0');

    // ---------------------------------------------------------------- C7: il riempimento della finestra
    // fill-1m: [1m] nel nome, limite 1000000 noto; totali 20015 e 42259 → massimo 0,042259 (0,0423); con 2 chiamate il 90° è il massimo
    ok(J(outs.get(fx('fill-1m')).C7) === J({ value: { max: 0.0423, p90: 0.0423, limit: 'known' }, label: 'derived' }), 'contesto C7: con [1m] nel nome il limite è noto: 42259 / 1000000, derivato');
    // fill-big: senza [1m] ma 232259 > 200000: il limite si deduce a 1M; 232259 / 1000000 = 0,2323
    ok(J(outs.get(fx('fill-big')).C7) === J({ value: { max: 0.2323, p90: 0.2323, limit: 'inferred' }, label: 'estimated' }), 'contesto C7: oltre 200k senza [1m] il limite è dedotto (1M), stimato');
    // compactions: totale massimo 14282 su 200000 = 0,0714 (il limite è dedotto: nessun [1m], mai oltre 200k)
    ok(J(outs.get(fx('compactions')).C7.value) === J({ max: 0.0714, p90: 0.0714, limit: 'inferred' }), 'contesto C7: sotto 200k il limite è 200000, dedotto');
    // skills: dieci chiamate del capo, il 90° percentile è la nona in ordine crescente: 13203 / 200000 = 0,066; massimo 13439 → 0,0672
    ok(J(outs.get(fx('skills')).C7.value) === J({ max: 0.0672, p90: 0.066, limit: 'inferred' }), 'contesto C7: massimo e 90° percentile (nearest rank) su dieci chiamate');

    // ---------------------------------------------------------------- C9: il pensiero
    // fill-1m: output 100 (pensiero 0) + 400 (pensiero 300): 300 / 500 = 0,6
    ok(J(outs.get(fx('fill-1m')).C9) === J({ value: 0.6, label: 'measured' }), 'contesto C9: il pensiero è 300 token su 500 di output, misurato');
    ok(outs.get(fx('cowork-217')).C9.reason === 'no-source' && outs.get(COWORK_MAIN).C9.reason === 'no-source', 'contesto C9: senza output_tokens_details (Cowork 2.1.217) è no-source, non 0');

    // ---------------------------------------------------------------- C10: la cache
    // shapes.jsonl: totali [12015,12593,13195,13773,14351,14929,15507], cache letta 0 / 12015 / 11992 / 13195 / 6348 / 14351 /
    // 14929 (dopo un cambio di forma, la 3ª e la 5ª chiamata scrivono 1200 e 8000): 72830 / 96363 = 0,7558; tre forme distinte;
    // cache scritta subito dopo un cambio: (1200 + 8000) / 2 = 4600; uno strumento differito caricato
    ok(J(outs.get(fx('shapes')).C10) === J({ value: { cacheReadRate: 0.7558, shapes: 3, cwAfterChange: 4600, deferredLoaded: 1 }, label: 'measured' }), 'contesto C10: tasso di cache letta 0,7558, 3 forme, 4600 token scritti dopo un cambio, 1 strumento differito');
    // fill-1m: 20015 / 62274 = 0,3214, nessuna riga di forma: solo il tasso (senza allegati rendered non si sa dei differiti)
    ok(J(outs.get(fx('fill-1m')).C10.value) === J({ cacheReadRate: 0.3214 }), 'contesto C10: senza righe di forma niente shapes né cwAfterChange');
    ok(J(outs.get(fx('cowork-217')).C10.value) === J({ cacheReadRate: 0 }), 'contesto C10: Cowork 2.1.217: solo il tasso (senza rendered non si sa dei differiti)');
    // memory-posix: tre nomi distinti nelle due deltas (due dal testo, due da addedNames, uno in comune)
    ok(outs.get(fx('memory-posix')).C10.value.deferredLoaded === 3 && outs.get(fx('memory-posix')).C10.value.shapes === undefined, 'contesto C10: gli strumenti differiti sono i nomi distinti (3), da testo e da addedNames');
    const wireA = outs.get(path.join(PFIX, 'wire', 'proj', 'wire-a.jsonl')).C10.value;
    ok(wireA.shapes >= 1 && wireA.cacheReadRate > 0 && wireA.cacheReadRate < 1, `contesto C10: la sessione con la richiesta sul filo del pacco (wire-a) ha ${wireA.shapes} forma/e`);

    // ---------------------------------------------------------------- C1, C4, C5, C8: le stesse cifre del pacco
    // le somme si rifanno qui con il servizio del pacco, riga per riga sul suo output (per un solo agente)
    const parcelOf = (f, o) => { const P = new Parcels({ locate: () => ({ main: f, cwd: o.cwd || '', home: o.home || null, source: o.source || 'code' }) }); return P; };
    for (const n of ['compactions', 'fill-1m', 'memory-posix', 'skills']) {
      const o = n === 'memory-posix' ? all[0][1] : {};
      const P = parcelOf(fx(n), o);
      const sum = P.summary('x', 'main');
      const mine = outs.get(fx(n));
      // C8: le dodici quote, quelle del riepilogo (stesse somme su tutte le chiamate); la skills ha un fork: solo il capo qui
      if (n !== 'skills') {
        ok(calls.INPUT_CATS.every(k => Math.abs(mine.C8.value[k] - sum.shares[k]) < 0.00011), `contesto C8: le quote per categoria sono quelle del pacco (${n})`);
        // C1: la parte fissa di ogni chiamata è la categoria fixed del pacco (la parte derivata più gli elenchi che partono, come skill_listing)
        const fl = P.analysisOf(P.fileOf('x', 'main')).A.calls.map(c => c.input.fixed);
        ok(mine.C1.value.mean === Math.round(fl.reduce((a, b) => a + b, 0) / fl.length) && mine.C1.value.max === Math.round(Math.max(...fl)), `contesto C1: la parte fissa per chiamata è la categoria fixed del pacco, media e massimo (${n})`);
        ok(Math.abs(mine.C4.value.share - sum.shares['tool-results']) < 0.00011, `contesto C4: la quota dei risultati degli strumenti è quella del pacco (${n})`);
      }
    }
    // le etichette: C1, C4, C5, C8 stimati (la parte fissa sola, in C8, derivata)
    const lc = outs.get(fx('compactions'));
    ok(lc.C1.label === 'estimated' && lc.C4.label === 'estimated' && lc.C5.label === 'estimated' && lc.C8.label === 'estimated' && lc.C8.labels.fixed === 'estimated' && lc.C8.labels['tool-results'] === 'estimated', 'contesto: C1, C4, C5, C8 stimati, anche la parte fissa di C8 come C1 (CMP-CONTEXT-1)');
    // la parte fissa vera di compactions e fill-1m è 12000 e 20000 token (per costruzione): il pacco la ritrova entro il 3%
    ok(near(lc.C1.value.mean, 12000, 0.03) && near(outs.get(fx('fill-1m')).C1.value.mean, 20000, 0.03), `contesto C1: la parte fissa è ~12000 e ~20000 token (${lc.C1.value.mean}, ${outs.get(fx('fill-1m')).C1.value.mean})`);
    ok(lc.C1.value.share > 0.9 && lc.C1.value.share < 1, 'contesto C1: la parte fissa è la gran parte dell\'input di una sessione piccola');
    // C5: l'affitto per cento chiamate e per blocco, dal pacco (A.rent: letta + scritta + nuova di ogni blocco)
    {
      const P = parcelOf(fx('compactions'), {});
      const an = P.analysisOf(P.fileOf('x', 'main'));
      let rent = 0, blocks = 0;
      for (const r of an.A.rent.values()) { rent += r.read + r.write + r.fresh; blocks++; }
      ok(lc.C5.value.per100Calls === Math.round(rent / an.A.calls.length * 100) && lc.C5.value.perBlock === Math.round(rent / blocks) && blocks > 5, `contesto C5: affitto ${lc.C5.value.per100Calls} per 100 chiamate, ${lc.C5.value.perBlock} per blocco (dal pacco)`);
    }

    // ---------------------------------------------------------------- C4: i gruppi di strumenti
    {
      const t = outs.get(fx('skills')).C4.value.tokens;
      ok(Object.keys(t).sort().join() === 'Agent,Skill', 'contesto C4: i gruppi sono gli strumenti usati (Skill e Agent, anche del fork)');
      const wa = outs.get(path.join(PFIX, 'wire', 'proj', 'wire-a.jsonl')).C4.value.tokens;
      ok(wa['mcp:github'] > 0 && Object.keys(wa).every(k => !/\s/.test(k)) && Object.keys(wa).some(k => k === 'Read'), 'contesto C4: un server MCP è mcp:<server> (la chiave del pacco con lo spazio è ricostruita)');
      // un server dal nome strano → mcp:server-<hash>, mai il nome
      const s = new Synth({ sid: 'weird', cwd: '/work/demo', t0: Date.parse('2026-12-01T09:00:00Z') });
      s.prompt('Look the customer up.');
      let ids = s.call([{ tool: 'mcp__acme corp@x__lookup', input: { q: 'a' } }]);
      s.results([{ id: ids[0], text: fake('json', 3000) }]);
      s.call([{ text: 'Found.' }]);
      const f = path.join(tmp, 'weird', 'weird.jsonl'); write(f, s.lines);
      const g = feats(f).C4.value.tokens;
      ok(Object.keys(g).length === 1 && /^mcp:server-[0-9a-f]{8}$/.test(Object.keys(g)[0]) && !J(g).includes('acme'), 'contesto C4: un server MCP con un nome strano diventa mcp:server-<hash>');
    }

    // ---------------------------------------------------------------- C11: il peso degli strati (K7, regola 1 dello statistico)
    {
      const allCalls = (f, o = {}) => {
        const P = parcelOf(f, o), files = P.files('x'), mainA = P.analysisOf(P.fileOf('x', 'main'));
        const list = mainA.A.calls.slice();
        for (const sb of files.subs) list.push(...P.subAnalysis(files, sb.path, mainA).A.calls);
        return { lead: mainA.A.calls, list };
      };
      const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
      // shapes: la forma A della prima chiamata è makeShape(12000): 36000 caratteri, 9000 di prompt di sistema, 27000 di
      // strumenti divisi per peso (7 di serie × 1, github 6 × 2, linear 3 × 2 = 25): uno strumento MCP 27000·2/25 = 2160
      // caratteri; github 6 × 2160 / 3 = 4320 token, linear 3 × 2160 / 3 = 2160 token. La forma C (wiki differito) viene dopo
      const sh = outs.get(fx('shapes')).C11, { lead, list } = allCalls(fx('shapes'));
      const v = sh.value;
      ok(v.calls === 7 && v.fixedChars0 === 36000 && J(v.servers0) === J({ github: 4320, linear: 2160 }) && sh.labels.fixedChars0 === 'measured' && sh.labels.servers0 === 'estimated' && sh.labels.calls === 'measured' && sh.labels.inputTotal === 'measured' && sh.label === 'estimated',
        `contesto C11: la prima forma del capo: 36000 caratteri misurati, github 4320 e linear 2160 token stimati (${J(v.servers0)})`);
      ok(v.fixed0 === Math.round(lead[0].input.fixed) && v.memory0 === Math.round(lead[0].input.memory) && v.fixedGrowth === Math.round(lead[lead.length - 1].input.fixed - lead[0].input.fixed) && ['fixed0', 'memory0', 'fixedGrowth', 'carried', 'produced', 'costBy'].every(k => sh.labels[k] === 'estimated'),
        `contesto C11: parte fissa e memoria della prima chiamata del capo, la crescita fino all'ultima (${v.fixed0}, ${v.memory0}, ${v.fixedGrowth})`);
      const tot = list.reduce((a, c) => a + c.total, 0), cost = list.reduce((a, c) => a + c.cost, 0);
      ok(v.inputTotal === tot && Math.abs(sum(v.carried) - tot) <= 5 && Math.abs(sum(v.costBy) - cost) < 5e-6,
        `contesto C11: i gruppi portati sommano all'ingresso (${sum(v.carried)} su ${tot}) e il costo per gruppo al costo del pacco (${sum(v.costBy).toFixed(6)} su ${cost.toFixed(6)})`);
      // team: un capo, un fork e due sottoagenti; le somme sono su tutti gli agenti, la prima chiamata è del capo
      const tm = outs.get(path.join(PFIX, 'team.jsonl')).C11.value, T = allCalls(path.join(PFIX, 'team.jsonl'));
      const tt = T.list.reduce((a, c) => a + c.total, 0), tc = T.list.reduce((a, c) => a + c.cost, 0);
      ok(tm.calls === 9 && tm.inputTotal === tt && Math.abs(sum(tm.carried) - tt) <= 5 && Math.abs(sum(tm.costBy) - tc) < 5e-6 && tm.fixed0 === Math.round(T.lead[0].input.fixed),
        `contesto C11: nel team le somme sono su tutti gli agenti (9 chiamate, costo ${sum(tm.costBy).toFixed(6)} su ${tc.toFixed(6)}), la prima chiamata è del capo`);
      ok(['toolResults', 'prompt'].every(k => tm.produced[k] > 0 && tm.produced[k] <= tm.carried[k]), 'contesto C11: ogni blocco prodotto è contato una volta, e portato almeno una');
      // senza la forma della richiesta (un Claude Code più vecchio): niente divisione per server, niente caratteri; il resto sì
      const cp = outs.get(fx('compactions')).C11;
      ok(J(cp.missing) === J({ servers0: 'no-source', fixedChars0: 'no-source' }) && cp.value.servers0 === undefined && cp.value.fixedChars0 === undefined && Number.isFinite(cp.value.fixed0),
        'contesto C11: senza righe di forma servers0 e fixedChars0 mancano (no-source), la parte fissa all\'inizio c\'è');
      // gli strumenti differiti alla prima chiamata non pesano (non sono nel prompt finché non si caricano); un server dal
      // nome strano non esce col suo nome
      const s2 = new Synth({ fixed: 12000, sid: 'c11-def', cwd: '/work/demo', t0: Date.parse('2026-12-01T09:00:00Z') });
      s2.prompt('Look the modules up.');
      for (let k = 0; k < 3; k++) { const ids = s2.call([{ tool: 'Read', input: { file_path: '/work/demo/m' + k + '.js' } }]); s2.results([{ id: ids[0], text: fake('code', 900) }]); }
      s2.call([{ text: 'Done.' }]);
      const D0 = ws.makeShape(12000, { servers: { github: 6, 'acme corp': 3 }, deferred: ['mcp__wiki__search', 'mcp__wiki__read'] });
      const f2 = path.join(tmp, 'c11', 'c11-def.jsonl'); write(f2, s2.wire({ shape: D0 }).lines);
      const d2 = feats(f2).C11.value;
      const keys = Object.keys(d2.servers0 || {});
      ok(d2.fixedChars0 === 36000 && keys.length === 2 && d2.servers0.github === 4320 && !keys.includes('wiki') && keys.some(k => /^server-[0-9a-f]{8}$/.test(k)) && !J(d2).includes('acme'),
        `contesto C11: i differiti fuori (36000 caratteri, niente wiki), un nome strano diventa server-<hash> (${J(keys)})`);

      // le verifiche di K7 (CMP-PARCEL-1, -2, -5) su sessioni costruite qui
      const T1 = Date.parse('2026-12-01T09:00:00Z');
      const sessionWithSub = (sid, withSub, { copies = false } = {}) => {
        const L = new Synth({ fixed: 12000, sid, cwd: '/work/demo', t0: T1 });
        L.prompt('Look at the parser and tell me what is wrong.');
        let ids = L.call([{ tool: 'Read', input: { file_path: '/work/demo/parser.js' } }]);
        L.results([{ id: ids[0], text: fake('code', 6000) }]);
        let sub = null;
        if (withSub) {
          const ag = L.call([{ tool: 'Agent', input: { description: 'check', prompt: fake('en', 600), subagent_type: 'general-purpose' } }]);
          sub = L.spawn(ag[0], { agentId: 'k7s', prompt: fake('en', 600), fixed: 7000 });
          // un sottoagente vecchio stile: il suo file comincia con le righe del capo copiate (stessi uuid)
          if (copies) { const cp = L.lines.filter(l => l.type === 'user' || l.type === 'assistant').slice(0, -1).map(l => ({ ...l, isSidechain: true, agentId: 'k7s' })); sub.lines[0].parentUuid = cp[cp.length - 1].uuid; sub.lines.unshift(...cp); }
          const t = sub.call([{ tool: 'Grep', input: { pattern: 'x' } }]);
          sub.results([{ id: t[0], text: fake('code', 1500) }]);
          sub.call([{ text: 'Found it.' }]);
          L.results([{ id: ag[0], text: 'Found it.', toolUseResult: { status: 'completed', agentId: 'k7s' } }]);
        }
        L.call([{ text: 'Done.' }]);
        const f = path.join(tmp, 'k7v', sid + '.jsonl');
        write(f, L.lines);
        if (sub) { const d = path.join(tmp, 'k7v', sid, 'subagents'); write(path.join(d, 'agent-k7s.jsonl'), sub.lines); fs.writeFileSync(path.join(d, 'agent-k7s.meta.json'), J(sub.meta) + '\n'); }
        return f;
      };
      // CMP-PARCEL-1: la stessa prima richiesta; B lancia un sottoagente: le parole della persona sono le stesse (il compito
      // del sottoagente va nel resto), anche portate: solo le chiamate del capo
      {
        const fa = sessionWithSub('k7-a', false), fb = sessionWithSub('k7-b', true);
        const a = feats(fa).C11.value, b = feats(fb).C11.value;
        const lb = parcelOf(fb, {}).analysisOf(parcelOf(fb, {}).fileOf('x', 'main')).A.calls;
        const leadPrompt = lb.reduce((x, c) => x + c.input['your-prompt'], 0);
        ok(a.produced.prompt === b.produced.prompt && b.carried.prompt === Math.round(leadPrompt) && b.carried.other > a.carried.other && b.calls > a.calls,
          `CMP-PARCEL-1: un sottoagente non cambia le parole della persona (prodotte ${a.produced.prompt} e ${b.produced.prompt}; portate ${b.carried.prompt}, solo il capo)`);
        // CMP-PARCEL-5: la parte fissa all'inizio è del capo (12000), non del sottoagente (7000)
        ok(near(b.fixed0, 12000, 0.03) && b.fixed0 === Math.round(lb[0].input.fixed), `CMP-PARCEL-5: fixed0 è la prima chiamata del capo anche con un sottoagente di parte fissa diversa (${b.fixed0})`);
        // CMP-PARCEL-5: le righe del capo copiate nel file del sottoagente (stessi uuid) non si contano due volte
        const fc = sessionWithSub('k7-c', true, { copies: true });
        const c = feats(fc).C11.value;
        ok(c.produced.toolResults === b.produced.toolResults && c.produced.prompt === b.produced.prompt,
          `CMP-PARCEL-5: un blocco prodotto conta una volta anche se è copiato nel file di un altro agente (${c.produced.toolResults} e ${b.produced.toolResults})`);
      }
      // CMP-PARCEL-5: una sessione ripresa senza compattazione: i blocchi della sessione vecchia viaggiano, ma non sono prodotti qui
      {
        const old = new Synth({ fixed: 12000, sid: 'k7-old', cwd: '/work/demo', t0: T1 - 86400000 });
        old.prompt('Start.'); let ids = old.call([{ tool: 'Read', input: { file_path: '/work/demo/a.js' } }]); old.results([{ id: ids[0], text: fake('code', 6000) }]); old.call([{ text: 'Ok.' }]);
        const nw = new Synth({ fixed: 12000, sid: 'k7-new', cwd: '/work/demo', t0: T1 }); nw.parent = old.parent; nw.chain = old.chain.slice();
        nw.prompt('Go on.'); ids = nw.call([{ tool: 'Read', input: { file_path: '/work/demo/b.js' } }]); nw.results([{ id: ids[0], text: fake('code', 3000) }]); nw.call([{ text: 'Done.' }]);
        const fr = path.join(tmp, 'k7v', 'k7-new.jsonl'); write(fr, old.lines.concat(nw.lines));
        const alone = new Synth({ fixed: 12000, sid: 'k7-alone', cwd: '/work/demo', t0: T1 });
        alone.prompt('Go on.'); ids = alone.call([{ tool: 'Read', input: { file_path: '/work/demo/b.js' } }]); alone.results([{ id: ids[0], text: fake('code', 3000) }]); alone.call([{ text: 'Done.' }]);
        const fl = path.join(tmp, 'k7v', 'k7-alone.jsonl'); write(fl, alone.lines);
        const r = feats(fr).C11.value, l = feats(fl).C11.value;
        ok(r.calls === 2 && r.produced.toolResults === l.produced.toolResults && r.produced.prompt === l.produced.prompt && r.carried.toolResults > l.carried.toolResults,
          `CMP-PARCEL-5: in una sessione ripresa i blocchi della sessione vecchia viaggiano (portati ${r.carried.toolResults}) ma non sono prodotti qui (${r.produced.toolResults} = ${l.produced.toolResults})`);
      }
      // CMP-PARCEL-5: quello che il transcript non spiega (5000 token in più nell'ingresso nuovo dell'ultima chiamata) resta in
      // fondo al prompt nella divisione del costo: costa come ingresso nuovo, a mano
      {
        const u5 = new Synth({ fixed: 12000, sid: 'k7-unseen', cwd: '/work/demo', t0: T1 });
        u5.prompt('Look.'); const ids = u5.call([{ tool: 'Read', input: { file_path: '/work/demo/a.js' } }]); u5.results([{ id: ids[0], text: fake('code', 3000) }]); u5.call([{ text: 'Done.' }]);
        const last = [...u5.lines].reverse().find(x => x.type === 'assistant');
        last.message.usage.input_tokens += 5000;
        const fu = path.join(tmp, 'k7v', 'k7-unseen.jsonl'); write(fu, u5.lines);
        const Pu = parcelOf(fu, {}), cs = Pu.analysisOf(Pu.fileOf('x', 'main')).A.calls, c = cs[cs.length - 1];
        const p = prices.priceOf(c.model, prices.table());
        const ov = (a, z, x, y) => Math.max(0, Math.min(z, y) - Math.max(a, x));
        const a0 = c.total - c.unseen, z0 = c.total, cr = c.u.cr, cw = c.u.cw, cw1h = Math.min(c.u.cw1h || 0, cw);
        const wr = cw > 0 ? ((cw - cw1h) * p.cacheWrite5m + cw1h * p.cacheWrite1h) / cw : 0;
        const read = ov(a0, z0, 0, cr), wrt = ov(a0, z0, cr, cr + cw), fresh = z0 - a0 - read - wrt;
        const want = (read * p.cacheRead + wrt * wr + fresh * p.input) / 1e6;
        ok(c.unseen > 3000 && Math.abs(c.costBy.reminders - want) < 1e-12 && Math.abs(fresh - c.unseen) < 1e-6,
          `CMP-PARCEL-5: i token non spiegati restano in fondo, ingresso nuovo (${c.costBy.reminders} $ contro ${want} $ a mano; non spiegati ${c.unseen}, nuovi ${fresh})`);
      }
      // CMP-PARCEL-2: un server con un nome lungo (74 caratteri, valido) ha lo stesso nome in C11 e in H3: server-<hash>
      {
        const long = 'srv_' + 'abcdefghij'.repeat(7);
        const s3 = new Synth({ fixed: 12000, sid: 'c11-long', cwd: '/work/demo', t0: T1 });
        s3.prompt('Look the modules up.');
        const ids = s3.call([{ tool: 'mcp__' + long + '__tool_0', input: { q: 'a' } }]); s3.results([{ id: ids[0], text: fake('json', 900) }]); s3.call([{ text: 'Done.' }]);
        const f3 = path.join(tmp, 'c11', 'c11-long.jsonl'); write(f3, s3.wire({ shape: ws.makeShape(12000, { servers: { github: 6, [long]: 3 } }) }).lines);
        const k11 = Object.keys(feats(f3).C11.value.servers0), k3 = Object.keys(S.runOne(H, S.filesOf(f3, {}), { secret: SECRET }).H3.value.tools);
        ok(long.length === 74 && J(k11.slice().sort()) === J(k3.slice().sort()) && k11.some(k => /^server-[0-9a-f]{8}$/.test(k)) && !J(k11).includes('abcdefghij'),
          `CMP-PARCEL-2: un nome di server lungo è lo stesso hash in C11 e in H3 (${J(k11)} / ${J(k3)})`);
      }
    }

    // ---------------------------------------------------------------- sottoagenti e fork (team del pacco)
    {
      const f = path.join(PFIX, 'team.jsonl');
      const P = parcelOf(f, {});
      const files = P.files('x');
      const mainA = P.analysisOf(P.fileOf('x', 'main'));
      let n = 0, fixed = 0, fixedMax = 0, total = 0;
      for (const c of mainA.A.calls) { n++; fixed += c.input.fixed; fixedMax = Math.max(fixedMax, c.input.fixed); total += c.total; }
      for (const s of files.subs) { const a = P.subAnalysis(files, s.path, mainA); for (const c of a.A.calls) { n++; fixed += c.input.fixed; fixedMax = Math.max(fixedMax, c.input.fixed); total += c.total; } }
      const r = outs.get(f);
      ok(files.subs.length === 3 && n === 9, `contesto: il team ha il capo (3 chiamate) e tre sottoagenti (2 + 2 + 2), senza la riga copiata nel fork (${n} chiamate)`);
      ok(r.C1.value.mean === Math.round(fixed / n) && r.C1.value.max === Math.round(fixedMax) && r.C1.value.share === Math.round(fixed / total * 10000) / 10000, 'contesto C1: la parte fissa è sommata su tutti gli agenti (il fork ha quella del capo)');
    }

    // ---------------------------------------------------------------- una sessione senza niente, e una riga guasta
    {
      const f = path.join(tmp, 'empty', 'empty.jsonl'); write(f, []);
      const r = feats(f);
      ok(['C1', 'C4', 'C5', 'C7', 'C8', 'C10'].every(id => r[id].reason === 'not-applicable') && r.C9.reason === 'no-source' && r.C2.reason === 'no-source' && J(r.C3.value) === J({ calls: 0, by: {} }) && J(r.C6.value) === J({ count: 0, auto: 0, manual: 0 }), 'contesto: una sessione senza chiamate dà not-applicable / no-source, e 0 dove contare è possibile');
      // una riga guasta, e righe valide ma strane, non rompono lo strato: stesso risultato della fixture pulita
      const clean = fs.readFileSync(fx('memory-posix'), 'utf8');
      const g = path.join(tmp, 'bad', 'bad.jsonl');
      write(g, [clean.trimEnd(), '{"type":"user","message":{"content":"sk-segreto-ABCDEFGHIJKLMNOP', '[1,2]', '"testo"', 'null', J({ type: 'attachment', attachment: 5, rendered: 'x' }), J({ type: 'attachment', attachment: { type: 'memory' }, rendered: [null, 3, { content: { a: 1 } }] }), J({ type: 'assistant', message: 'x' }),
        J({ type: 'assistant', message: { id: 7, content: [null, 5, { type: 'tool_use', name: 'Skill', id: 3, input: null }, { type: 'tool_use', name: 'Skill', id: 'zz', input: { skill: { a: 1 } } }] } }), J({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: {}, is_error: true }, 4] } }), J({ type: 'system', subtype: 'x' }), J({ type: 'api-request', shapeHash: 5 })]);
      const base = feats(fx('memory-posix'), all[0][1]);
      const ctx = S.open(S.filesOf(g, all[0][1]), { secret: SECRET });
      const res = S.scan(ctx, [X], { ids: { context: X.IDS } });
      const got = res.layers.context;
      const same = X.IDS.filter(id => id !== 'C3').every(id => J(got[id]) === J(base[id]));
      ok(!res.errors.context && same && got.C3.value.calls === 1 && J(got.C3.value.by) === J({ other: 1 }) && !J(got).includes('sk-segreto'), 'contesto: righe guaste o strane non rompono lo strato (stesso risultato; la sola Skill con id testo conta)');
    }

    // ---------------------------------------------------------------- la privacy: nessun testo delle fixture nell'output
    {
      let bad = null, n = 0;
      for (const [f, o] of all) {
        const found = leaks(outs.get(f), textsOf(f));
        n++;
        if (found && !bad) bad = path.basename(f) + ': ' + found;
      }
      // anche con le skill definite (i nomi vengono dai file, non dal testo) e con il segreto diverso
      const proj = path.join(tmp, 'sk');
      const withSkills = feats(fx('skills'), { cwd: proj, home: path.join(tmp, 'skhome') });
      if (!bad) { const f = leaks(withSkills, textsOf(fx('skills'))); if (f) bad = 'skills (con skill definite): ' + f; }
      ok(leaks({ x: 'Keep queries parameterised.' }, textsOf(fx('memory-posix'))) !== null && leaks({ x: 'Docs are written in plain English.' }, textsOf(fx('memory-posix'))) !== null, 'contesto: il controllo della privacy trova un testo di una memoria (anche senza intestazione) se esce');
      ok(!bad, `contesto: nessuna sottostringa di 12 caratteri dei prompt, risposte, memorie e risultati esce (${n} fixture)` + (bad ? ' — ' + bad : ''));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { run };
if (require.main === module) {
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
