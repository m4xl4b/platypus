#!/usr/bin/env node
'use strict';
// Prove dell'impronta intera (2.21, K1 di docs/plans/2.21-session-comparison.md): i cinque livelli insieme in una
// passata, gli hash dell'harness (stessa configurazione → stesso hash, anche se la sessione ha fatto altro; un hook in
// più cambia solo H4), O4 che somma outcomes e prompt una volta sola, il marcatore dell'esperimento, e una prova di
// privacy su tutte le fixture: nessuna stringa con spazi o @ esce dall'impronta. Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const req = p => require(path.join(ROOT, 'src', 'core', ...p.split('/')));
const F = req('compare/fingerprint');
const S = req('compare/session');
const make = require('./fixtures/compare/harness/make');

const SECRET = 'prova-segreto-impronta';
const FX = path.join(ROOT, 'scripts', 'fixtures', 'compare');
const j = v => JSON.stringify(v);

// tutti i transcript principali delle fixture (un .jsonl non dentro una cartella subagents)
function mains(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'subagents' && e.name !== 'generated') mains(p, out); }
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}
// ogni stringa dentro un valore (anche le chiavi degli oggetti)
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
}

function run(ok) {
  console.log('impronta: i cinque livelli insieme');
  const events = path.join(FX, 'prompt', 'events');
  const main = path.join(events, fs.readdirSync(events).find(n => n.endsWith('.jsonl')));
  const fp = F.fingerprint(S.filesOf(main, { cwd: '' }), { secret: SECRET });
  ok(fp.version === F.VERSION && fp.source === 'code' && j(fp.errors) === '{}', 'impronta: versione, fonte, nessun estrattore fallito');
  // CMP-REAL-6 (M16): la versione è 3 (CMP-REAL-1: le sessioni dell'app desktop si rifanno); un'altra va scritta qui apposta
  ok(F.VERSION === 3, `impronta: VERSION 3 (${F.VERSION})`);
  const layersOk = Object.entries(F.IDS).every(([layer, ids]) => ids.every(id => {
    const f = fp[layer] && fp[layer][id];
    return f && (f.value === null ? typeof f.reason === 'string' : typeof f.label === 'string');
  }));
  ok(layersOk && Object.keys(F.IDS).join() === 'prompt,context,harness,loop,outcomes', 'impronta: ogni id del catalogo c\'è, con etichetta o con il motivo per cui manca');
  ok(!('_marker' in fp.prompt) && fp.marker === null, 'impronta: il marcatore esce dal livello prompt (qui non c\'è)');
  // O4: outcomes ha 1 rifiuto della persona; prompt 2 correzioni, 2 risposte, 2 interruzioni (calcolati in unit-compare-prompt.js)
  const o4 = fp.outcomes.O4.value;
  ok(o4.userRejected === 1 && o4.corrections === 2 && o4.answers === 2 && o4.interruptions === 2 && o4.total === 7, `impronta: O4 somma permessi e rifiuti con correzioni, risposte e interruzioni, una volta sola (${j(o4)})`);
  ok(fp.outcomes.O4.labels.corrections === 'estimated' && fp.outcomes.O4.label === 'estimated', 'impronta: O4 prende l\'etichetta più debole (le correzioni sono stimate)');
  const again = F.fingerprint(S.filesOf(main, { cwd: '' }), { secret: SECRET });
  ok(j(again) === j(fp), 'impronta: la stessa sessione dà la stessa impronta');

  const marked = path.join(FX, 'prompt', 'marker');
  const mm = path.join(marked, fs.readdirSync(marked).find(n => n.endsWith('.jsonl')));
  const fm = F.fingerprint(S.filesOf(mm, { cwd: '' }), { secret: SECRET });
  ok(fm.marker && /^[A-Za-z0-9_.-]+$/.test(fm.marker.experiment) && /^[A-Za-z0-9_.-]+$/.test(fm.marker.variant), 'impronta: il marcatore dell\'esperimento esce in cima');

  // gli hash dell'harness: solo la configurazione
  const h1 = { H1: { value: { models: { 'lead:m-a': 3, 'verifier:m-b': 1 }, effort: { lead: 'high' } }, label: 'measured' }, H4: { value: { handlers: { Stop: 1 }, hmac: { Stop: 'aa' }, ours: true, ran: 2, failed: 0, stopped: 0 }, label: 'measured' }, H10: { value: { source: { config: 4 } }, label: 'measured' } };
  const h2 = { H1: { value: { models: { 'lead:m-a': 30, 'verifier:m-b': 7 }, effort: { lead: 'high' } }, label: 'measured' }, H4: { value: { handlers: { Stop: 1 }, hmac: { Stop: 'aa' }, ours: true, ran: 9, failed: 3, stopped: 1 }, label: 'estimated' }, H10: { value: { source: { config: 40 } }, label: 'measured' } };
  ok(F.harnessHash(SECRET, h1).hash === F.harnessHash(SECRET, h2).hash, 'impronta: quante chiamate, quanti hook partiti e le decisioni sui permessi non cambiano l\'hash dell\'harness');
  const h3 = { ...h1, H1: { value: { models: { 'lead:m-c': 3, 'verifier:m-b': 1 }, effort: { lead: 'high' } }, label: 'measured' } };
  ok(j(F.harnessDiff({ harnessHash: F.harnessHash(SECRET, h1) }, { harnessHash: F.harnessHash(SECRET, h3) })) === j(['H1']), 'impronta: un modello diverso cambia solo H1');
  // un sottoagente lanciato in più e il modo cambiato a metà sono comportamento, non harness (CMP-HARNESS-1)
  const h4 = { ...h1, H1: { value: { models: { 'lead:m-a': 3, 'verifier:m-b': 1, 'plug:reviewer:m-c': 2 }, effort: { lead: 'high', verifier: 'low' } }, label: 'measured' }, H2: { value: { last: 'plan', changes: 3, default: 'default' }, label: 'measured' } };
  const h5 = { ...h1, H2: { value: { last: 'acceptEdits', changes: 0, default: 'default' }, label: 'measured' } };
  ok(j(F.harnessDiff({ harnessHash: F.harnessHash(SECRET, h4) }, { harnessHash: F.harnessHash(SECRET, h5) })) === '[]', 'impronta: un sottoagente lanciato in più e il modo usato alla fine non cambiano l\'hash dell\'harness (CMP-HARNESS-1)');
  const h6 = { ...h5, H2: { value: { last: 'acceptEdits', changes: 0, default: 'plan' }, label: 'measured' } };
  ok(j(F.harnessDiff({ harnessHash: F.harnessHash(SECRET, h5) }, { harnessHash: F.harnessHash(SECRET, h6) })) === j(['H2']), 'impronta: il modo di partenza configurato cambia H2');
  ok(j(F.configOf('H1', h4.H1)) === j({ lead: ['m-a'], effort: 'high' }), 'impronta: di H1 entrano nell\'hash solo modelli ed effort del capo');

  // le sessioni riprese nel formato vero: tutti i livelli lasciano fuori le righe copiate dalla sessione vecchia (CMP-LOOP-1)
  for (const rel of [['context', 'resumed.jsonl'], ['prompt', 'resumed']]) {
    let m = path.join(FX, ...rel);
    if (fs.statSync(m).isDirectory()) m = path.join(m, fs.readdirSync(m).find(n => n.endsWith('.jsonl')));
    const fr = F.fingerprint(S.filesOf(m, { cwd: '' }), { secret: SECRET });
    ok(fr.prompt.P1.value.typed === 2 && fr.loop.L2.value.messages === 2 && fr.outcomes.O3.value.wallMs < 60000, `impronta: sessione ripresa (${rel.join('/')}): P1 e L2 contano gli stessi 2 messaggi, la durata è dei minuti nuovi (${j({ L2: fr.loop.L2.value, wall: fr.outcomes.O3.value.wallMs })})`);
    const own = path.basename(m, '.jsonl');
    const cx = S.open(S.filesOf(m, { cwd: '' }), { secret: SECRET });
    ok(cx.resumed === true && cx.own === own, 'impronta: la sessione ripresa è riconosciuta dal suo id');
  }
  {
    // un file senza nessuna riga propria non è ripreso: si tiene tutto; l'id come testo qualunque non basta
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-fp-'));
    try {
      const own = 'aaaaaaaa-0000-4000-8000-000000000001', f = path.join(t, own + '.jsonl');
      fs.writeFileSync(f, JSON.stringify({ type: 'user', sessionId: 'bbbbbbbb-0000-4000-8000-000000000002', uuid: own, message: { role: 'user', content: 'x' } }) + '\n');
      ok(S.hasOwnLine(f, own) === false && S.copied(S.open({ main: f }, { secret: SECRET }), { sessionId: 'zz' }) === false, 'impronta: senza righe proprie la sessione non è ripresa e niente è scartato');
      fs.appendFileSync(f, JSON.stringify({ type: 'user', sessionId: own, message: { role: 'user', content: 'y' } }) + '\n');
      ok(S.hasOwnLine(f, own) === true, 'impronta: con una riga propria la sessione è ripresa');
      // CMP-LOOP-3: l'id a cavallo di ogni confine tra due pezzi (pezzi piccoli, ogni spostamento) e un file sopra 1 MiB
      const body = fs.readFileSync(f, 'utf8');
      let cut = 0;
      for (let pad = 0; pad < 80; pad++) {
        const g = path.join(t, 'pad-' + pad, own + '.jsonl');
        fs.mkdirSync(path.dirname(g), { recursive: true });
        fs.writeFileSync(g, ' '.repeat(pad) + body);
        if (S.hasOwnLine(g, own, 64) !== true) cut++;
      }
      ok(cut === 0, `impronta: l'id della sessione si trova anche tagliato tra due pezzi (${cut} spostamenti su 80 mancati)`);
      const big = path.join(t, 'big', own + '.jsonl');
      fs.mkdirSync(path.dirname(big), { recursive: true });
      const copy = JSON.stringify({ type: 'user', sessionId: 'bbbbbbbb-0000-4000-8000-000000000002', message: { role: 'user', content: 'x'.repeat(1000) } }) + '\n';
      fs.writeFileSync(big, copy.repeat(3000) + JSON.stringify({ type: 'user', sessionId: own, message: { role: 'user', content: 'y' } }) + '\n');
      const cb = S.open({ main: big }, { secret: SECRET });
      ok(fs.statSync(big).size > 3 * 1024 * 1024 && cb.resumed === true && S.copied(cb, { sessionId: 'bbbbbbbb-0000-4000-8000-000000000002' }) === true, 'impronta: una sessione ripresa sopra 1 MiB è riconosciuta, le righe copiate scartate (CMP-LOOP-3)');
    } finally { fs.rmSync(t, { recursive: true, force: true }); }
  }
  ok(F.canonical({ b: 1, a: [2, { d: 1, c: 2 }] }) === '{"a":[2,{"c":2,"d":1}],"b":1}', 'impronta: JSON con le chiavi in ordine');

  // un hook in più nel progetto: cambia solo H4 (e l'hash d'insieme)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-fp-'));
  try {
    const B = make.build(tmp);
    const now = () => B.T0 + 3600 * 1000;
    const go = () => F.fingerprint(S.filesOf(B.sessions.a, { cwd: B.proj, home: B.home }), { secret: SECRET, now });
    const before = go();
    const sp = path.join(B.proj, '.claude', 'settings.json');
    const set = JSON.parse(fs.readFileSync(sp, 'utf8'));
    set.hooks = set.hooks || {};
    (set.hooks.PostToolUse = set.hooks.PostToolUse || []).push({ matcher: 'Edit', hooks: [{ type: 'command', command: 'node lint-inventato.js' }] });
    fs.writeFileSync(sp, JSON.stringify(set, null, 2));
    const after = go();
    ok(before.harnessHash.hash !== after.harnessHash.hash && j(F.harnessDiff(before, after)) === j(['H4']), `impronta: un hook in più cambia solo H4 (${j(F.harnessDiff(before, after))})`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  // dallo sguardo di sola struttura sui transcript reali (decisione 5, 2026-12-10), rifatto qui con righe inventate:
  //  - un rifiuto della persona scrive anche "[Request interrupted by user for tool use]": un atto solo in O4;
  //  - la risposta a AskUserQuestion porta permissionDecision user_temporary: la conta P7, non anche outcomes;
  //  - in una sessione ripresa le righe file-history senza sessionId sono copiate anche loro (messageId di una riga copiata)
  const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-fp-'));
  try {
    const OWN = 'cccccccc-0000-4000-8000-000000000003', OLD = 'dddddddd-0000-4000-8000-000000000004';
    const f = path.join(tmp3, 'p', OWN + '.jsonl');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    let n = 0;
    const T = () => new Date(Date.parse('2026-12-10T10:00:00Z') + (n++) * 1000).toISOString();
    const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const asst = (sid, id, content) => ({ type: 'assistant', uuid: 'as-' + id, timestamp: T(), sessionId: sid, message: { id, model: 'claude-opus-5-5', role: 'assistant', stop_reason: 'tool_use', content, usage } });
    const user = (sid, uuid, content, extra = {}) => ({ type: 'user', uuid, timestamp: T(), sessionId: sid, message: { role: 'user', content }, ...extra });
    const fh = (messageId, version) => ({ type: 'file-history-delta', messageId, snapshotMessageId: messageId, trackingPath: 'x', backup: { version }, timestamp: T() });
    const lines = [
      // la sessione vecchia, copiata all'inizio: una riga con sessionId vecchio e la sua storia dei file senza sessionId,
      // anche prima della riga a cui punta (sui transcript reali una su cinque)
      { type: 'file-history-snapshot', messageId: 'old-1', isSnapshotUpdate: false, snapshot: { trackedFileBackups: { b: { version: 11 } } } },
      user(OLD, 'old-1', 'Prompt inventato della sessione vecchia, abbastanza lungo da essere un compito vero e proprio', { turnOrigin: 'human' }),
      fh('old-1', 9),
      { type: 'file-history-snapshot', messageId: 'old-1', isSnapshotUpdate: false, snapshot: { trackedFileBackups: { a: { version: 8 } } } },
      // la sessione nuova
      user(OWN, 'u1', 'Prompt inventato della sessione nuova, anche questo abbastanza lungo da contare come compito', { turnOrigin: 'human' }),
      fh('u1', 2),
      asst(OWN, 'm1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]),
      user(OWN, 'r1', [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'The user doesn\'t want to proceed with this tool use.' }], { toolDenialKind: 'user-rejected', permissionDecision: { source: 'user_temporary', decision: 'reject' } }),
      user(OWN, 'i1', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
      asst(OWN, 'm2', [{ type: 'tool_use', id: 't2', name: 'AskUserQuestion', input: { questions: [] } }]),
      user(OWN, 'r2', [{ type: 'tool_result', tool_use_id: 't2', content: 'risposta inventata' }], { permissionDecision: { source: 'user_temporary', decision: 'accept' } }),
      asst(OWN, 'm3', [{ type: 'tool_use', id: 't3', name: 'Edit', input: { file_path: 'a.js', old_string: 'a', new_string: 'b' } }]),
      user(OWN, 'r3', [{ type: 'tool_result', tool_use_id: 't3', content: 'ok' }], { permissionDecision: { source: 'user_temporary', decision: 'accept' } }),
      user(OWN, 'i2', [{ type: 'text', text: '[Request interrupted by user]' }]),
      // due chiamate in parallelo: una rifiutata, l'altra riuscita in mezzo, poi l'interruzione del rifiuto
      asst(OWN, 'm4', [{ type: 'tool_use', id: 't4', name: 'Bash', input: { command: 'ls' } }, { type: 'tool_use', id: 't5', name: 'Read', input: { file_path: 'b.js' } }]),
      user(OWN, 'r4', [{ type: 'tool_result', tool_use_id: 't4', is_error: true, content: 'The user doesn\'t want to proceed with this tool use.' }], { toolDenialKind: 'user-rejected' }),
      user(OWN, 'r5', [{ type: 'tool_result', tool_use_id: 't5', content: 'ok' }], { permissionDecision: { source: 'config', decision: 'accept' } }),
      user(OWN, 'i3', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
      // il rifiuto e l'interruzione nella stessa riga
      asst(OWN, 'm5', [{ type: 'tool_use', id: 't6', name: 'Bash', input: { command: 'ls' } }]),
      user(OWN, 'r6', [{ type: 'tool_result', tool_use_id: 't6', is_error: true, content: 'The user doesn\'t want to proceed with this tool use.' }, { type: 'text', text: '[Request interrupted by user for tool use]' }], { toolDenialKind: 'user-rejected' }),
      // un rifiuto per regola seguito da un'interruzione vera: l'interruzione conta
      asst(OWN, 'm6', [{ type: 'tool_use', id: 't7', name: 'Bash', input: { command: 'ls' } }]),
      user(OWN, 'r7', [{ type: 'tool_result', tool_use_id: 't7', is_error: true, content: 'Permission for this action was denied.' }], { toolDenialKind: 'permission-rule', permissionDecision: { source: 'config', decision: 'reject' } }),
      user(OWN, 'i4', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
    ];
    fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    // un fork che copia le righe del capo, risultati compresi (CMP-OUTCOMES-2)
    const sub = path.join(tmp3, 'p', OWN, 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'agent-fk1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: '', isFork: true }));
    fs.writeFileSync(path.join(sub, 'agent-fk1.jsonl'), lines.slice(4, 13).map(l => JSON.stringify({ ...l, isSidechain: true })).join('\n') + '\n');
    const fr = F.fingerprint(S.filesOf(f, { cwd: '' }), { secret: SECRET });
    const o4 = fr.outcomes.O4.value;
    ok(o4.userRejected === 3 && o4.permissionRule === 1 && o4.interruptions === 2, `impronta: ogni rifiuto della persona conta una volta (anche con un risultato in parallelo in mezzo o l'interruzione nella stessa riga, e nel fork); l'interruzione vera (Esc) e quella dopo un rifiuto per regola contano (CMP-OUTCOMES-1, ${j(o4)})`);
    ok(o4.answered === 1 && o4.answers === 1, `impronta: la risposta alla domanda è in P7, il permesso dato a Edit in outcomes, il rifiuto in userRejected: ognuno una volta (CMP-OUTCOMES-1, ${j({ answered: o4.answered, answers: o4.answers })})`);
    ok(fr.outcomes.O9.value.maxVersion === 2 && fr.prompt.P1.value.typed === 1, `impronta: in una sessione ripresa la storia dei file copiata non conta (CMP-LOOP-4, ${j(fr.outcomes.O9.value)})`);
  } finally { fs.rmSync(tmp3, { recursive: true, force: true }); }

  // valori ostili (la revisione della privacy di K1): un file di memoria del progetto con un nome di persona, un modello
  // sconosciuto, versione e punto d'ingresso strani
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-fp-'));
  try {
    const proj = path.join(tmp2, 'proj'), main2 = path.join(tmp2, 'cfg', 'projects', 'p', 's1.jsonl');
    fs.mkdirSync(path.dirname(main2), { recursive: true });
    const memPath = path.join(proj, 'docs', 'Rossi salary notes@acme.md');
    const lines = [
      { type: 'user', uuid: 'u1', timestamp: '2026-12-10T10:00:00Z', sessionId: 's1', version: 'acme build@7', entrypoint: 'weird entry', turnOrigin: 'human', message: { role: 'user', content: 'Scrivi il riepilogo delle vendite inventate di questo trimestre per la riunione di domani mattina' } },
      { type: 'attachment', uuid: 'a1', parentUuid: 'u1', timestamp: '2026-12-10T10:00:01Z', sessionId: 's1', attachment: { type: 'instructions' }, rendered: [{ content: 'Contents of ' + memPath + ':\nnote inventate di prova' }], renderedRole: 'user' },
      { type: 'assistant', uuid: 'm1', parentUuid: 'a1', timestamp: '2026-12-10T10:00:05Z', sessionId: 's1', message: { id: 'msg1', model: 'claude-acme-secret-model-9', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'fatto' }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
    ];
    fs.writeFileSync(main2, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    const fh = F.fingerprint(S.filesOf(main2, { cwd: proj }), { secret: SECRET });
    const out = j(fh);
    ok(!/Rossi|salary|acme/i.test(out), 'impronta: un nome di file con spazi o @ non esce, né il modello o la versione sconosciuti (CMP-PRIV-10, -11)');
    const mem = fh.context.C2.value && (fh.context.C2.value.files || fh.context.C2.value)[0];
    ok(mem && mem.path === null && mem.role === 'project' && /^[0-9a-f]{16}$/.test(mem.pathHash), `impronta: quel file di memoria resta come ruolo e hash del percorso (${j(mem)})`);
    ok(j(Object.keys(fh.harness.H1.value.models)) === j(['lead:other']) && fh.harness.H8.value.entrypoint === 'other' && !('version' in fh.harness.H8.value), 'impronta: modello sconosciuto other, punto d\'ingresso other, versione strana scartata');
    // le varianti di un modello conosciuto (CMP-STORE-1): "[1m]" e la data di Vertex non sono nomi, ma il modello sì
    const call = (i, model) => ({ type: 'assistant', uuid: 'v' + i, timestamp: '2026-12-10T10:01:0' + i + 'Z', sessionId: 's1', message: { id: 'mv' + i, model, role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 1, output_tokens: 1 } } });
    fs.appendFileSync(main2, [call(1, 'claude-opus-5-5[1m]'), call(2, 'claude-sonnet-4-5@20250929')].map(l => JSON.stringify(l)).join('\n') + '\n');
    const fv = F.fingerprint(S.filesOf(main2, { cwd: proj }), { secret: SECRET });
    ok(j(Object.keys(fv.harness.H1.value.models).sort()) === j(['lead:claude-opus-5-5-1m', 'lead:claude-sonnet-4-5', 'lead:other']), `impronta: un modello con [1m] o con la data di Vertex resta, come nome (CMP-STORE-1, ${j(fv.harness.H1.value.models)})`);
    // H7: le modalità lette a sessione finita sono quelle di adesso, quindi stimate
    const H = require(path.join(ROOT, 'src', 'core', 'compare', 'harness'));
    const h7 = live => S.runOne(H, S.filesOf(main2, { cwd: proj }), { secret: SECRET, platypus: { feedback: {}, guard: 'on', live } }).H7.label;
    ok(h7(true) === 'measured' && h7(false) === 'estimated' && h7(undefined) === 'measured', 'impronta: H7 misurata in ufficio, stimata se letta dopo la fine');
  } finally { fs.rmSync(tmp2, { recursive: true, force: true }); }

  // privacy su tutte le fixture: nessuna stringa con spazi o @, nessuna più lunga di 200 caratteri
  const all = mains(FX);
  let bad = [];
  for (const m of all) {
    let fpx;
    try { fpx = F.fingerprint(S.filesOf(m, { cwd: '' }), { secret: SECRET }); } catch (e) { bad.push(path.relative(FX, m) + ': ' + e.constructor.name); continue; }
    for (const s of strings(fpx)) if (/[\s@]/.test(s) || s.length > 200) bad.push(path.relative(FX, m) + ': ' + s.slice(0, 20));
  }
  ok(all.length >= 30 && !bad.length, `impronta: su ${all.length} transcript di prova nessuna stringa con spazi, @ o troppo lunga${bad.length ? ' — ' + bad.slice(0, 3).join(' | ') : ''}`);

  // K7: il costo per gruppo (C11.costBy) somma al costo della sessione (O3) quando O3 viene dai prezzi; O11 porta le chiamate
  {
    let n = 0, off = [], o11 = [];
    for (const m of all) {
      let fpx;
      try { fpx = F.fingerprint(S.filesOf(m, { cwd: '' }), { secret: SECRET }); } catch { continue; }
      const c = fpx.context.C11, o3 = fpx.outcomes.O3, e = fpx.outcomes.O11;
      if (e && e.value !== null && !(typeof e.value === 'object' && ['per100', 'errors', 'calls'].every(k => Number.isFinite(e.value[k])) && e.value.errors <= e.value.calls)) o11.push(path.relative(FX, m));
      if (!c || c.value === null || !o3 || o3.value === null || o3.value.source !== 'prices' || !Number.isFinite(o3.value.costUSD)) continue;
      n++;
      const sum = Object.values(c.value.costBy).reduce((x, y) => x + y, 0);
      if (Math.abs(sum - o3.value.costUSD) > 0.0001 + 1e-6 * c.value.calls) off.push(path.relative(FX, m) + ' ' + sum.toFixed(6) + '/' + o3.value.costUSD);
    }
    ok(n >= 5 && !off.length && !o11.length, `C11 e O11 (K7): su ${n} transcript con il costo dai prezzi il costo per gruppo somma al costo della sessione; O11 ha per100, errori e chiamate${off.length || o11.length ? ' — ' + off.concat(o11).slice(0, 3).join(' | ') : ''}`);
  }
}

module.exports = { run };
if (require.main === module) {
  let fail = 0, pass = 0;
  run((c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } });
  console.log(`${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
}
