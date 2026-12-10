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
const { Parcels } = require(path.join(ROOT, 'src', 'core', 'parcel'));
const { Synth, fake } = require(path.join(ROOT, 'src', 'core', 'parcel', 'synth'));
const calls = require(path.join(ROOT, 'src', 'core', 'parcel', 'calls'));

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
    ok(X.LAYER === 'context' && J(X.IDS) === J(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10']), 'contesto: lo strato e i suoi dieci id');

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
