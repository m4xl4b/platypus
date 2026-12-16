#!/usr/bin/env node
'use strict';
// Prove dello strato "loop" dell'impronta (2.21, K1): L1…L7 sulle sessioni inventate di
// scripts/fixtures/compare/loop/ (le genera make.js). I valori attesi sono calcolati a mano, contando le righe di
// make.js (messaggi, azioni, id di messaggio con end_turn, sovrapposizioni dei sottoagenti, caselle del piano).
// Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'src', 'core', 'compare', 'loop'));
const C = require(path.join(ROOT, 'src', 'core', 'compare', 'common'));
const S = require(path.join(ROOT, 'src', 'core', 'compare', 'session'));
const FX = path.join(ROOT, 'scripts', 'fixtures', 'compare', 'loop');
const SECRET = 'prova-segreto-impronta';
const CWD = '/work/demo';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function run(ok) {
  console.log('impronta: lo strato loop');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-loop-'));
  try {
    // una cartella di configurazione con due agenti definiti, per i nomi dei tipi (L3)
    const home = path.join(tmp, 'home');
    fs.mkdirSync(path.join(home, 'agents'), { recursive: true });
    for (const n of ['verifier', 'reviewer']) fs.writeFileSync(path.join(home, 'agents', n + '.md'), 'ruolo inventato');
    const fp = (name, o = {}) => {
      const files = S.filesOf(path.join(FX, name + '.jsonl'), { cwd: CWD, home, ...o });
      return S.runOne(L, files, { secret: SECRET, ids: { loop: L.IDS } });
    };
    const val = (r, id) => r[id].value;

    // ogni id c'è, in ogni sessione, come caratteristica o come none con un motivo
    for (const f of fs.readdirSync(FX).filter(x => x.endsWith('.jsonl'))) {
      const r = fp(f.replace(/\.jsonl$/, ''));
      ok(L.IDS.every(id => r[id] && ('value' in r[id]) && (r[id].value !== null || C.REASONS.includes(r[id].reason))), 'loop: ' + f + ' ha tutti gli id L1…L7');
    }
    ok(L.LAYER === 'loop' && L.IDS.join() === 'L1,L2,L3,L4,L5,L6,L7', 'loop: LAYER e IDS');

    // ---- L1 il tipo
    let r = fp('interactive');
    ok(same(val(r, 'L1'), { kind: 'interactive', certainty: 'high' }) && r.L1.label === 'derived', 'loop L1: interattiva (entrypoint cli), derivata');
    r = fp('scripted');
    ok(same(val(r, 'L1'), { kind: 'scripted', certainty: 'high' }) && r.L1.label === 'measured', 'loop L1: sdk-ts è scripted, misurata');
    r = fp('scheduled');
    ok(same(val(r, 'L1'), { kind: 'scheduled', certainty: 'medium' }) && r.L1.label === 'measured', 'loop L1: turnOrigin scheduled, certezza media');
    r = fp('loop');
    ok(same(val(r, 'L1'), { kind: 'loop', certainty: 'low' }) && r.L1.label === 'estimated', 'loop L1: ScheduleWakeup e auto_continuation sono /loop, stimata e di certezza bassa');
    r = fp('cowork');
    ok(same(val(r, 'L1'), { kind: 'cowork', certainty: 'certain' }) && r.L1.label === 'measured', 'loop L1: entrypoint local-agent è Cowork');
    r = fp('interactive', { source: 'cowork' });
    ok(val(r, 'L1').kind === 'cowork', 'loop L1: la sorgente cowork vince su tutto');
    r = fp('scripted', { source: 'cowork' });
    ok(val(r, 'L1').kind === 'cowork', 'loop L1: cowork vince anche su sdk');
    ok(val(fp('old'), 'L1').kind === 'interactive' && val(fp('old'), 'L1').certainty === 'low' && fp('old').L1.label === 'estimated', 'loop L1: senza entrypoint (versione vecchia) interattiva ma di certezza bassa, quindi stimata (CMP-LOOP-2)');
    ok(val(fp('board'), 'L1').kind === 'interactive', 'loop L1: una bacheca di compiti non è un loop');

    // CMP-REAL-1: l'app desktop scrive entrypoint claude-desktop su ogni riga e manda i prompt della persona con
    // promptSource sdk (qualche riga anche system); turnOrigin sdk o human, origin.kind human o niente. Testo inventato.
    {
      const desk = (name, entrypoint) => {
        const T = Date.parse('2026-12-01T09:00:00.000Z');
        let n = 0;
        const c = () => ({ parentUuid: null, isSidechain: false, cwd: CWD, sessionId: 'fx-' + name, version: '2.1.350', entrypoint, timestamp: new Date(T + (++n) * 2000).toISOString() });
        const u = (content, extra) => ({ ...c(), type: 'user', uuid: 'u' + n + '-' + name, message: { role: 'user', content }, ...extra });
        const a = (block, stop) => ({ ...c(), type: 'assistant', uuid: 'a' + n + '-' + name, message: { id: 'msg_' + n, role: 'assistant', model: 'claude-opus-5-5', content: [block], stop_reason: stop } });
        const lines = [
          u('Please tidy the invoice module and keep every public name as it is today.', { promptSource: 'sdk', turnOrigin: 'sdk', origin: { kind: 'human' } }),
          a({ type: 'tool_use', id: 'dk1', name: 'Read', input: { file_path: CWD + '/src/invoice.js' } }, 'tool_use'),
          u([{ type: 'tool_result', tool_use_id: 'dk1', content: 'function totalOfInvoice() { return 1; }' }], {}),
          a({ type: 'text', text: 'The invoice module is tidy now.' }, 'end_turn'),
          u('<desktop-app-activity>window focused</desktop-app-activity>', { promptSource: 'system', turnOrigin: 'host_synthetic' }),
          u('Now run the formatting script once please.', { promptSource: 'sdk', turnOrigin: 'sdk' }),
          a({ type: 'tool_use', id: 'dk2', name: 'Bash', input: { command: 'node scripts/format.js' } }, 'tool_use'),
          u([{ type: 'tool_result', tool_use_id: 'dk2', content: 'formatted 3 files' }], {}),
          u('And add a line to the changelog too.', { promptSource: 'sdk', turnOrigin: 'human', origin: { kind: 'human' } }),
          a({ type: 'text', text: 'Changelog line added.' }, 'end_turn'),
        ];
        const f = path.join(tmp, name + '.jsonl');
        fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
        return S.runOne(L, S.filesOf(f, { cwd: CWD, home }), { secret: SECRET, ids: { loop: L.IDS } });
      };
      r = desk('desktop', 'claude-desktop');
      ok(same(val(r, 'L1'), { kind: 'interactive', certainty: 'high' }) && r.L1.label === 'derived', `loop L1: l'app desktop con promptSource sdk è interattiva, certezza alta, derivata (CMP-REAL-1: ${JSON.stringify(r.L1)})`);
      ok(same(val(r, 'L2'), { messages: 3, actions: 2, perMessage: 0.67 }), `loop L2: nell'app desktop i tre prompt della persona contano (turnOrigin sdk con origin.kind human o senza origin, turnOrigin human), la riga system no (${JSON.stringify(val(r, 'L2'))})`);
      r = desk('vscode', 'claude-vscode');
      ok(same(val(r, 'L1'), { kind: 'interactive', certainty: 'high' }), 'loop L1: anche l\'estensione per VS Code con promptSource sdk è interattiva');
      r = desk('sdkpy', 'sdk-py');
      ok(same(val(r, 'L1'), { kind: 'scripted', certainty: 'high' }) && r.L1.label === 'measured' && val(r, 'L2').messages === 2, `loop L1: lo stesso transcript da sdk-py resta scripted, e turnOrigin sdk senza origin non è la persona (${JSON.stringify(val(r, 'L2'))})`);
    }

    // ---- L2 autonomia
    r = fp('interactive');
    ok(same(val(r, 'L2'), { messages: 2, actions: 3, perMessage: 1.5 }) && r.L2.label === 'derived', 'loop L2: 2 messaggi, 3 azioni, 1.5 per messaggio');
    ok(val(fp('scheduled'), 'L2').messages === 0 && val(fp('scheduled'), 'L2').perMessage === null && val(fp('scheduled'), 'L2').actions === 1, 'loop L2: un turno pianificato non è un messaggio; senza messaggi null, non 0');
    ok(same(val(fp('scripted'), 'L2'), { messages: 1, actions: 0, perMessage: 0 }), 'loop L2: zero azioni su un messaggio dà 0');
    ok(same(val(fp('fixcycle'), 'L2'), { messages: 2, actions: 8, perMessage: 4 }), 'loop L2: 8 azioni su 2 messaggi');
    ok(val(fp('loop'), 'L2').messages === 1, 'loop L2: un turno auto_continuation non è un messaggio');

    // ---- L3 sottoagenti
    r = fp('team');
    const l3 = val(r, 'L3');
    ok(l3.count === 5 && l3.forks === 1 && l3.teams === 2, 'loop L3: 5 sottoagenti, 1 fork (isFork e fork-context-ref), 2 team (solo il conto)');
    ok(l3.parallel === 3, 'loop L3: al massimo 3 insieme (a1 12-40, b2 22-50, d4 32-36)');
    ok(same(l3.roles, { verifier: 1, review: 1, implement: 0, explore: 1, other: 2 }), 'loop L3: ruoli dal nome del tipo');
    ok(same(l3.types, ['Explore', 'general-purpose', 'other', 'reviewer', 'verifier']) && l3.typesMore === 0, 'loop L3: tipi dall\'insieme chiuso, "secret agent x" diventa other');
    ok(r.L3.label === 'estimated' && r.L3.labels.count === 'measured' && r.L3.labels.parallel === 'derived', 'loop L3: etichetta la più debole, con quelle delle parti');
    ok(!JSON.stringify(r).includes('alpha-team') && !JSON.stringify(r).includes('beta-team'), 'loop L3: il nome di un team non esce');
    ok(same(val(r, 'L2'), { messages: 1, actions: 8, perMessage: 8 }), 'loop L2: le azioni dei sottoagenti contano (2 + 6)');
    ok(val(r, 'L5').turnsEnded === 1, 'loop L5: le fini di turno dei sottoagenti non contano');
    const noKnown = fp('team', { home: path.join(tmp, 'vuota') });
    ok(same(val(noKnown, 'L3').types, ['Explore', 'general-purpose', 'other']), 'loop L3: senza agenti definiti, verifier e reviewer sono other');
    ok(same(val(fp('interactive'), 'L3'), { count: 0, parallel: 0, forks: 0, teams: 0, roles: { verifier: 0, review: 0, implement: 0, explore: 0, other: 0 }, types: [], typesMore: 0 }), 'loop L3: senza sottoagenti tutto 0 (si sa che non ce ne sono)');
    ok(L.roleOf('code-verify') === 'verifier' && L.roleOf('Implementer') === 'implement' && L.roleOf('web-scout') === 'explore' && L.roleOf('code-search') === 'explore' && L.roleOf('x') === 'other', 'loop L3: lo schema dei ruoli');

    // ---- L4 il piano a caselle
    r = fp('plan');
    ok(same(val(r, 'L4'), { plan: true, read: true, edited: true, ticked: 2, open: 1, pathHash: C.hmac(SECRET, 'docs/plan.md'), board: true }), 'loop L4: piano docs/plan.md (4 caselle, 2 spuntate con Edit e MultiEdit, 1 aperta), con bacheca');
    ok(r.L4.label === 'estimated' && r.L4.labels.ticked === 'derived', 'loop L4: "è un piano" è stimato, i conteggi derivati');
    ok(same(val(fp('board'), 'L4'), { plan: false, read: false, edited: false, ticked: 0, open: null, pathHash: null, board: true }), 'loop L4: solo la bacheca (TaskCreate), nessun piano');
    ok(val(fp('interactive'), 'L4').plan === false && val(fp('interactive'), 'L4').board === false, 'loop L4: un file .js non è un piano');
    ok(val(fp('cowork'), 'L4').plan === false, 'loop L4: un file di testo senza caselle non è un piano');
    ok(L.boxes('- [ ] a\n* [x] b\n  1. [X] c\n     4\t- [ ] d\nnon [ ] una casella').open === 2, 'loop L4: le caselle si riconoscono anche con il numero di riga di Read');

    // ---- L5 iterazioni
    r = fp('fixcycle');
    ok(same(val(r, 'L5'), { turnsEnded: 2, fixCycles: 2 }) && r.L5.label === 'derived' && r.L5.labels.turnsEnded === 'measured', 'loop L5: 2 fini di turno e 2 cicli (npm test: rotto, modifica, di nuovo; lint: ritento senza modifica non conta, poi modifica e di nuovo)');
    ok(val(fp('interactive'), 'L5').turnsEnded === 2 && val(fp('interactive'), 'L5').fixCycles === 0, 'loop L5: una modifica e un comando che non è un controllo non sono un ciclo');
    ok(val(fp('end-api-error'), 'L5').turnsEnded === 0, 'loop L5: un errore dell\'API non è una fine di turno');
    ok(val(fp('old'), 'L5').turnsEnded === null && val(fp('old'), 'L5').fixCycles === 0, 'loop L5: senza stop_reason le fini di turno sono null, non 0');
    ok(L.checkKind('npm test') === 'test' && L.checkKind('npx tsc --noEmit') === 'build' && L.checkKind('npm run lint') === 'lint' && L.checkKind('ls') === null, 'loop L5: che cos\'è un controllo');

    // ---- L6 come finisce
    const end = n => fp(n).L6;
    ok(end('end-finished').value === 'finished' && end('end-finished').label === 'derived', 'loop L6: finished');
    ok(end('end-api-error').value === 'api-error', 'loop L6: api-error');
    ok(end('end-interrupted').value === 'interrupted', 'loop L6: interrupted');
    ok(end('end-hook').value === 'stopped-by-hook', 'loop L6: stopped-by-hook (il riassunto che ferma viene dopo la fine del turno)');
    ok(end('end-open').value === 'open' && end('end-open').label === 'estimated', 'loop L6: open (l\'ultima riga è un risultato), stimato');
    ok(end('interactive').value === 'finished' && end('plan').value === 'finished', 'loop L6: altre sessioni finite');

    // ---- L7 chi ferma l'agente
    ok(val(fp('end-hook'), 'L7') === 2 && fp('end-hook').L7.label === 'measured', 'loop L7: un riassunto che ferma e un allegato hook_stopped_continuation (uno che non ferma non conta)');
    ok(val(fp('interactive'), 'L7') === 0, 'loop L7: versione 2.1.3xx senza hook che fermano: 0');
    ok(fp('old').L7.reason === 'no-source' && fp('cowork').L7.reason === 'no-source', 'loop L7: versione vecchia o Cowork 2.1.217 senza questi campi: no-source, non 0');

    // ---- casi limite di K1
    r = fp('resumed');
    ok(same(val(r, 'L2'), { messages: 1, actions: 1, perMessage: 1 }) && val(r, 'L5').turnsEnded === 1, 'loop: una ripresa con righe ripetute e un riassunto di compattazione conta una volta sola');
    r = fp('cowork');
    ok(r.L1.value.kind === 'cowork' && val(r, 'L2').messages === 1 && r.L6.value === 'finished', 'loop: Cowork 2.1.217 senza turnOrigin: il messaggio si deduce dal testo');
    r = fp('malformed');
    ok(val(r, 'L2').messages === 1 && r.L6.value === 'finished' && !JSON.stringify(r).includes('SECRET'), 'loop: una riga guasta non rompe lo strato né esce');
    // una riga che non è un oggetto o con campi del tipo sbagliato non rompe
    {
      const ex = L.create(S.open({ main: 'x', cwd: CWD, source: 'code', subs: [] }, { secret: SECRET }));
      let boom = false;
      try { for (const l of [null, 3, 'x', [], { type: 'assistant', message: 7 }, { type: 'user', message: { content: [null, 5, { type: 'tool_result' }] } }, { type: 'system', subtype: 'stop_hook_summary' }]) ex.line(l, { aid: 'main' }); ex.end(); } catch { boom = true; }
      ok(!boom, 'loop: righe di forma strana non rompono lo strato');
      const e0 = L.create(S.open({ main: 'x', cwd: CWD, source: 'code', subs: [] }, { secret: SECRET })).end();
      ok(e0.L6.reason === 'not-applicable' && e0.L7.reason === 'no-source' && e0.L2.value.perMessage === null, 'loop: una sessione vuota: L6 non si applica, L7 senza fonte, L2 senza messaggi');
    }

    // ---- privacy: nessun pezzo di 12+ caratteri di testo delle sessioni nell'uscita
    const texts = [];
    const take = v => { if (typeof v === 'string' && v.length >= 12) texts.push(v); };
    const walk = v => { if (typeof v === 'string') take(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (['text', 'content', 'command', 'old_string', 'new_string', 'prompt', 'description', 'reason', 'thinking', 'subject', 'stopReason'].includes(k)) walk(x); else if (typeof x === 'object') walk(x); } };
    const jsonl = [];
    const collect = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) collect(p); else if (e.name.endsWith('.jsonl')) jsonl.push(p); } };
    collect(FX);
    for (const f of jsonl) for (const ln of fs.readFileSync(f, 'utf8').split('\n')) { try { const o = JSON.parse(ln); if (o.message) walk(o.message.content); if (o.attachment) walk(o.attachment); if (o.stopReason) take(o.stopReason); } catch { if (ln.includes('SECRET-TOKEN')) texts.push(ln); } }
    let leak = null;
    const outs = fs.readdirSync(FX).filter(x => x.endsWith('.jsonl')).map(x => JSON.stringify(fp(x.replace(/\.jsonl$/, ''))));
    for (const o of outs) for (const t of texts) for (let i = 0; i + 12 <= t.length && !leak; i++) { const w = t.slice(i, i + 12); if (o.includes(w)) leak = w; }
    ok(texts.length > 30 && !leak, 'loop: nessun pezzo di 12 caratteri di prompt, risposte o risultati nell\'uscita (' + texts.length + ' testi controllati)');
    ok(outs.every(o => !o.includes(CWD) && !o.includes('src/invoice')), 'loop: nessun percorso nell\'uscita (solo l\'hash di quello del piano)');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { run };
if (require.main === module) {
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
