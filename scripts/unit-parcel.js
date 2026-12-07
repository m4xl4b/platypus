#!/usr/bin/env node
'use strict';
// Prove del pacco (2.19, docs/plans/2.19-the-parcel.md): su transcript finti con numeri veri per costruzione
// (src/core/parcel/synth.js) controlla il raggruppamento delle chiamate, le differenze, la regressione dei rapporti
// caratteri/token, la parte fissa, l'affitto, la compattazione, una conversazione riavvolta, il pensiero dei turni
// prima, sottoagenti e fork, il contesto di Platypus, le fixture di scripts/fixtures/parcel/ e la guardia della
// privacy sulla collezione `parcels`. Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = p => require(path.join(ROOT, 'src', 'core', 'parcel', p));
const { Synth, fake } = P('synth');
const C = P('calls');
const tk = P('tokens');
const { Parcels } = P('index');
const prices = P('prices');
const FIX = path.join(__dirname, 'fixtures', 'parcel');

const TRUTH = { en: 4, it: 3.3, code: 2.7, json: 2.3, b64: 1.5 };
const near = (a, b, rel) => Math.abs(a - b) <= Math.abs(b) * rel;

// una sessione tipo: prompt, un contesto di Platypus, un Read enorme che resta, un giro di comandi, un secondo
// prompt, una compattazione e un'ultima parte
function session(opts = {}) {
  const s = new Synth({ truth: TRUTH, fixed: 15000, ...opts });
  s.prompt('Fix the failing test in the parser please, it breaks on empty input.');
  s.attach('hook_additional_context', ['Platypus: npm test failed twice on the same assertion in the last run.']);
  let ids = s.call([{ thinking: 400 }, { text: 'I will read the parser first.' }, { tool: 'Read', input: { file_path: '/work/demo/src/parser.js' } }]);
  s.results([{ id: ids[0], text: fake('code', 9000) }]);
  ids = s.call([{ thinking: 200 }, { tool: 'Read', input: { file_path: '/work/demo/package-lock.json' } }]);
  s.results([{ id: ids[0], text: fake('json', 40000) }]);
  for (let i = 0; i < 12; i++) {
    ids = s.call([{ thinking: 150 }, { tool: 'Bash', input: { command: 'npm test' } }, { tool: 'Grep', input: { pattern: 'empty' } }]);
    s.results([{ id: ids[0], text: fake(i % 2 ? 'en' : 'code', 1500 + i * 300) }, { id: ids[1], text: fake('en', 700) }]);
  }
  s.call([{ thinking: 100 }, { text: 'Done: the parser now handles empty input.' }]);
  s.prompt('Grazie, ora controlla anche il modulo di esportazione per favore, e dimmi se ci sono problemi.');
  ids = s.call([{ thinking: 300 }, { tool: 'Read', input: { file_path: '/work/demo/src/export.js' } }]);
  s.results([{ id: ids[0], text: fake('code', 5000) }]);
  s.call([{ text: 'Il modulo di esportazione va bene.' }]);
  s.compact(fake('en', 3000));
  s.prompt('Next task: update the readme with the new options.');
  ids = s.call([{ thinking: 100 }, { tool: 'Read', input: { file_path: '/work/demo/README.md' } }]);
  s.results([{ id: ids[0], text: fake('en', 7000) }]);
  s.call([{ text: 'Updated.' }]);
  return s;
}
function write(dir, name, lines) { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, name); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); return f; }

function run(ok) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-parcel-'));
  try { body(ok, tmp); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function body(ok, tmp) {
  // ---------------------------------------------------------------- tokens.js
  console.log('pacco: tipi di testo e regressione');
  ok(tk.kindOf(fake('code', 2000)) === 'code' && tk.kindOf(fake('json', 2000)) === 'json' && tk.kindOf(fake('b64', 2000)) === 'b64' && tk.kindOf(fake('it', 2000)) === 'it' && tk.kindOf(fake('en', 2000)) === 'en', 'tipi: codice, JSON, base64, prosa italiana e inglese');
  {
    const S = [];
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60; i++) {
      const ch = {};
      for (const k of tk.KINDS) if (rnd() < 0.5) ch[k] = Math.round(500 + rnd() * 20000);
      const t = tk.estimate(ch, TRUTH) * (1 + (rnd() - 0.5) * 0.04);
      if (t > 100) S.push({ chars: ch, tokens: t });
    }
    const c = tk.calibrate(S);
    const e0 = tk.errorOf(S), e1 = tk.errorOf(S, c.cpt, { loo: true });
    ok(tk.KINDS.every(k => near(c.cpt[k], TRUTH[k], 0.08)), 'regressione: i rapporti calibrati stanno entro l\'8% di quelli veri (' + tk.KINDS.map(k => k + ' ' + c.cpt[k].toFixed(2)).join(', ') + ')');
    ok(e1.mean < e0.mean && e1.mean < 0.03, `regressione: l'errore scende (da ${(e0.mean * 100).toFixed(1)}% a ${(e1.mean * 100).toFixed(1)}%, a un caso lasciato fuori)`);
    const few = tk.calibrate(S.slice(0, 1));
    ok(tk.KINDS.every(k => few.cpt[k] >= tk.DEFAULT_CPT[k] / 2 && few.cpt[k] <= tk.DEFAULT_CPT[k] * 2), 'regressione: con un caso solo i rapporti restano vicini a quelli di partenza (mai oltre metà o doppio)');
    ok(tk.calibrate([]).n === 0 && tk.errorOf([]) === null, 'regressione: senza casi, i valori di partenza e nessun errore');
  }

  // ---------------------------------------------------------------- prezzi
  console.log('pacco: prezzi indicativi');
  {
    const t = prices.table();
    ok(/^\d{4}-\d{2}-\d{2}$/.test(t.date) && Object.keys(t.models).length >= 10, 'prezzi: tabella datata con i modelli');
    ok(prices.priceOf('claude-opus-5-5[1m]').model === 'claude-opus-5-5' && prices.priceOf('claude-opus-5').model === 'claude-opus-5' && prices.priceOf('claude-sonnet-4-6-20260101').model === 'claude-sonnet-4-6', 'prezzi: il modello si riconosce senza [1m] e senza data, con il prefisso più lungo');
    ok(!prices.priceOf('claude-unknown-9').known, 'prezzi: un modello sconosciuto usa il ripiego, e lo dice');
    const c = prices.costOf('claude-opus-5-5', { in: 1e6, cw: 1e6, cw1h: 0, cr: 1e6, out: 1e6 });
    ok(Math.abs(c - (4 + 5 + 0.2 + 20)) < 1e-9, 'prezzi: il costo somma input, cache scritta, cache letta e output');
  }

  // ---------------------------------------------------------------- calls.js su una sessione
  console.log('pacco: chiamate, differenze, parte fissa, affitto');
  const s = session();
  const dir = path.join(tmp, 'claude', 'projects', '-work-demo');
  const main = write(dir, s.sid + '.jsonl', s.lines.concat([
    // una risposta d'errore finta dell'API: non è una chiamata
    { type: 'assistant', uuid: 'err-1', parentUuid: null, isApiErrorMessage: true, timestamp: new Date().toISOString(), message: { id: 'x', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'API Error' }], usage: { input_tokens: 0, output_tokens: 0 } } },
  ]));
  const S = C.scan(main), A = C.analyse(S);
  ok(A.calls.length === s.truthCalls.length, `chiamate: una per message.id, anche su più righe (${A.calls.length} di ${s.truthCalls.length}); la risposta d'errore finta non conta`);
  ok(A.calls.every((c, i) => c.total === s.truthCalls[i].total && c.u.out === s.truthCalls[i].out), 'chiamate: input e output misurati come li ha scritti l\'API');
  ok(near(A.fixed, 15000, 0.02), `parte fissa derivata: ${Math.round(A.fixed)} (vera 15000)`);
  ok(!A.changes.length, 'parte fissa: stabile, nessun cambio segnalato');
  const lock = S.blocks.findIndex(b => b.cat === 'tool-results' && b.label.includes('package-lock'));
  const lockTruth = s.tok(fake('json', 40000));
  ok(lock >= 0 && S.blocks[lock].how === 'measured' && Math.abs(S.blocks[lock].tokens - lockTruth) <= 2, `differenze: il Read da solo è misurato quasi esatto (${Math.round(S.blocks[lock].tokens)} contro ${lockTruth})`);
  const pair = S.blocks.filter(b => b.cat === 'tool-results' && b.label.startsWith('Grep'));
  ok(pair.length && pair.every(b => b.how === 'estimated'), 'differenze: due risultati nella stessa riga si dividono il totale misurato per stima');
  ok(A.error.after && A.error.after.mean < 0.05 && A.error.samples >= 10, `regressione sulla sessione: errore medio ${(A.error.after.mean * 100).toFixed(1)}% su ${A.error.samples} gruppi esatti`);
  const r = A.rent.get(lock);
  const compactAt = A.calls.findIndex(c => c.compact);
  ok(r && r.travelled === compactAt - 2 && r.read > r.write && near(r.read + r.write + r.fresh, lockTruth * r.travelled, 0.05), `affitto: il lockfile viaggia in ${r && r.travelled} chiamate fino alla compattazione, quasi tutto dalla cache`);
  ok(compactAt > 0 && A.calls[compactAt].total < A.calls[compactAt - 1].total / 2 && A.calls[compactAt].input.summary > 0 && A.calls[compactAt].input['tool-results'] === 0, 'compattazione: la chiamata dopo ha il riassunto e niente dei risultati di prima (il dente di sega cade)');
  const c0 = A.calls[0];
  ok(c0.input.platypus > 0 && c0.input['hook-context'] === 0, 'contesto di Platypus: riconosciuto dalla firma, separato da quello degli altri hook');
  ok(A.calls.every(c => Math.abs(C.INPUT_CATS.reduce((x, k) => x + c.input[k], 0) - c.total) < 2), 'categorie: la somma di ogni chiamata è il totale misurato');

  // ---------------------------------------------------------------- i messaggi di altri agenti (2.19.2)
  console.log('pacco: i messaggi di altri agenti non sono il tuo prompt');
  {
    const m = new Synth({ truth: TRUTH, fixed: 9000 });
    m.prompt('Start the team and follow the plan, please.').origin = { kind: 'human' };
    let ids = m.call([{ text: 'Starting.' }, { tool: 'Agent', input: { name: 'reader', prompt: 'Read the plan' } }]);
    m.results([{ id: ids[1], text: 'Spawned successfully.' }]);
    // un compagno del team: senza origin, una riga prima del tag (come lo scrive Claude Code 2.1.3xx)
    m.prompt('Another Claude session sent a message:\n<teammate-message teammate_id="reader">\n' + fake('en', 6000) + '\n</teammate-message>');
    // un messaggio di un altro agente: riga meta con origin peer
    const am = m.prompt('A message arrived:\n<agent-message from="worker">' + fake('en', 1500) + '</agent-message>');
    am.isMeta = true; am.origin = { kind: 'peer' };
    // un peer senza tag riconosciuto: conta per l'origin
    m.prompt('Hello from another session, here is the status: ' + fake('en', 400)).origin = { kind: 'peer' };
    // una notifica di sistema non meta, senza tag: è un promemoria
    m.prompt('Background command finished with exit code 0.').origin = { kind: 'task-notification' };
    // un messaggio arrivato mentre l'agente lavorava: un comando in coda
    m.attach('queued_command', 'Another Claude session sent a message:\n<teammate-message teammate_id="checker">' + fake('en', 800) + '</teammate-message>');
    m.call([{ text: 'Got the reports.' }]);
    const f = write(path.join(tmp, 'claude', 'projects', '-work-mail'), m.sid + '.jsonl', m.lines);
    const MS = C.scan(f), MA = C.analyse(MS);
    const cats = MS.blocks.filter(b => !b.a && b.cat !== 'tool-results').map(b => b.cat);
    ok(JSON.stringify(cats) === JSON.stringify(['your-prompt', 'agent-mail', 'agent-mail', 'agent-mail', 'reminders', 'agent-mail']), `messaggi di altri agenti: il compagno, l'agente, il peer e il comando in coda hanno la loro categoria; solo il messaggio human è il tuo prompt (${cats.join(', ')})`);
    const last = MA.calls[MA.calls.length - 1];
    ok(last.input['agent-mail'] > 10 * last.input['your-prompt'] && last.input['your-prompt'] > 0, `messaggi di altri agenti: nell'ultima chiamata ${Math.round(last.input['agent-mail'])} token di messaggi contro ${Math.round(last.input['your-prompt'])} del tuo prompt`);
    ok(C.isAgentMail('<system-reminder>\n<cross-session-message from="x">hi</cross-session-message>') && C.isAgentMail('<system-reminder id="a1b2c3">\nThe following message arrived while you were working:\n<agent-message from="w">x</agent-message>') &&!C.isAgentMail('Please look at <teammate-message> handling in the parser') && !C.isAgentMail('Fix this:\nsee below\n<teammate-message>'), 'messaggi di altri agenti: il tag all\'inizio o dopo una sola riga, non citato in mezzo a un testo');
    m.prompt('Another Claude session sent a message:\n<teammate-message teammate_id="x">pasted by me</teammate-message>').origin = { kind: 'human' };
    m.call([{ text: 'ok' }]);
    const HS = C.scan(write(path.join(tmp, 'claude', 'projects', '-work-mail'), m.sid + '-b.jsonl', m.lines));
    ok(HS.blocks.filter(b => !b.a && b.cat !== 'tool-results').pop().cat === 'your-prompt', 'messaggi di altri agenti: un messaggio con origin human resta il tuo prompt anche se contiene il tag');
  }

  // ---------------------------------------------------------------- gli avvisi dell'ambiente (2.19.3)
  console.log('pacco: gli avvisi dell\'ambiente e il riassunto dell\'app non sono il tuo prompt');
  {
    const m = new Synth({ truth: TRUTH, fixed: 9000 });
    m.prompt('Open the PR and watch the CI.').origin = { kind: 'human' };
    m.call([{ text: 'Opened.' }]);
    // un avviso della CI, come riga dell'utente senza origin (l'app desktop), e come comando in coda
    m.prompt('<ci-monitor-event pr="35" status="success">All 22 checks passed.</ci-monitor-event>');
    m.attach('queued_command', '<system-reminder>\nThe CI of the pull request reported:\n<ci-monitor-event pr="35">' + fake('en', 600) + '</ci-monitor-event>\n</system-reminder>');
    // il riassunto di una compattazione nell'app desktop: un comando in coda aperto da <tools-used-before-summary>
    m.attach('queued_command', '<system-reminder>\n<tools-used-before-summary>Agent, Bash</tools-used-before-summary>\n</system-reminder>\nSummary: ' + fake('en', 3000));
    // un promemoria con attributi in una riga dell'utente, e un tuo comando in coda che resta tuo
    m.prompt('<system-reminder id="a1b2c3">\nThe date has changed.\n</system-reminder>');
    m.attach('queued_command', '<system-reminder>\nThe user sent a new message while you were working:\nand check the docs too\n</system-reminder>');
    m.call([{ text: 'Done.' }]);
    const S2 = C.scan(write(path.join(tmp, 'claude', 'projects', '-work-env'), m.sid + '.jsonl', m.lines));
    const cats = S2.blocks.filter(b => !b.a && b.cat !== 'tool-results').map(b => b.cat);
    ok(JSON.stringify(cats) === JSON.stringify(['your-prompt', 'reminders', 'reminders', 'summary', 'reminders', 'your-prompt']), `avvisi: la CI (riga e comando in coda) e il promemoria con attributi sono promemoria, il riassunto dell'app è riassunto, il tuo comando in coda resta tuo (${cats.join(', ')})`);
    ok(C.tagCat('Please fix the <ci-monitor-event> parser') === '' && C.tagCat('<system-reminder id="x">\n<side-sessions-event>') === 'reminders', 'avvisi: il tag all\'inizio, anche in un promemoria con attributi; non citato in mezzo a un testo');
  }
  ok(A.calls.every(c => Math.abs(c.split.thinking + c.split.text + c.split['tool-calls'] - c.u.out) < 1), 'output: pensiero, testo e chiamate sommano l\'output misurato');
  const big = C.blocksOf(S, A, compactAt - 1).map(i => S.blocks[i]);
  ok(big.some(b => b === S.blocks[lock]) && !C.blocksOf(S, A, compactAt).some(i => i === lock), 'blocchi di una chiamata: il lockfile c\'è prima della compattazione e non dopo');
  ok(C.textOf(main, S, lock).length === 40000, 'testo di un blocco: riletto dal file solo quando serve, intero');

  // ---------------------------------------------------------------- il pensiero dei turni prima
  console.log('pacco: il pensiero dei turni precedenti');
  for (const mode of ['sent', 'stripped']) {
    const sm = session({ thinking: mode });
    const f = write(path.join(tmp, 'th'), mode + '.jsonl', sm.lines);
    const Am = C.analyse(C.scan(f));
    ok(Am.thinking.mode === mode, `pensiero: i dati dicono "${mode}" (${JSON.stringify(Am.thinking.evidence)})`);
  }

  // ---------------------------------------------------------------- riavvolgimento e promemoria non scritti
  console.log('pacco: ramo riavvolto e promemoria non scritti');
  {
    const sr = new Synth({ truth: TRUTH, fixed: 12000 });
    const p1 = sr.prompt('Write a migration for the users table.');
    let ids = sr.call([{ tool: 'Read', input: { file_path: '/work/demo/db/schema.sql' } }]);
    sr.results([{ id: ids[0], text: fake('code', 20000) }]);
    sr.call([{ text: 'Here is the migration.' }]);
    sr.rewind(p1.uuid);              // chi lavora torna indietro e chiede altro: il ramo del Read non parte più
    sr.prompt('Actually, just list the tables.');
    sr.hidden(800);                  // un promemoria che il transcript non registra
    ids = sr.call([{ tool: 'Bash', input: { command: 'ls db' } }]);
    sr.results([{ id: ids[0], text: fake('en', 300) }]);
    sr.call([{ text: 'Done.' }]);
    const f = write(path.join(tmp, 'rw'), 'rw.jsonl', sr.lines);
    const Sr = C.scan(f), Ar = C.analyse(Sr);
    const read = Sr.blocks.findIndex(b => b.label.startsWith('Read') && b.cat === 'tool-results');
    ok(Ar.calls.length === 4 && !C.blocksOf(Sr, Ar, 2).includes(read) && C.blocksOf(Sr, Ar, 1).includes(read), 'ramo riavvolto: la chiamata dopo non riceve il Read del ramo abbandonato');
    ok(Ar.calls[2].unseen >= 700 && Ar.calls[2].input.reminders >= 700, `promemoria non scritti: la parte che il transcript non spiega va tra i promemoria (${Math.round(Ar.calls[2].unseen)})`);
  }

  // ---------------------------------------------------------------- sottoagenti, fork e posta, dal servizio
  console.log('pacco: sottoagenti, fork e posta interna');
  {
    const lead = new Synth({ truth: TRUTH, fixed: 16000 });
    lead.prompt('Review the three modules in parallel.');
    const ids = lead.call([{ thinking: 200 }, { tool: 'Agent', input: { description: 'Review parser', prompt: fake('en', 1200), subagent_type: 'reviewer' } }, { tool: 'Agent', input: { description: 'Review export', prompt: fake('en', 900), subagent_type: 'reviewer' } }, { tool: 'Agent', input: { description: 'Fork: check tests', prompt: fake('en', 400) } }]);
    // il contesto che il fork eredita e che il suo transcript non ha (C0): la catena del capo tranne l'ultima riga copiata
    const inh = lead.chain.reduce((t, x) => t + x.tokens, 0) - lead.chain[lead.chain.length - 1].tokens;
    const subs = [
      lead.spawn(ids[0], { agentId: 'a1111', type: 'reviewer', description: 'Review parser', prompt: fake('en', 1200) }),
      lead.spawn(ids[1], { agentId: 'a2222', type: 'reviewer', description: 'Review export', prompt: fake('en', 900) }),
      lead.spawn(ids[2], { agentId: 'a3333', type: 'general-purpose', description: 'Fork: check tests', prompt: fake('en', 400), fork: true }),
    ];
    for (const sub of subs) {
      let t = sub.call([{ tool: 'Read', input: { file_path: '/work/demo/src/x.js' } }]);
      sub.results([{ id: t[0], text: fake('code', 30000) }]);
      t = sub.call([{ tool: 'Read', input: { file_path: '/work/demo/src/y.js' } }]);
      sub.results([{ id: t[0], text: fake('code', 12000) }]);
      sub.call([{ text: fake('en', 1500) }]);
    }
    lead.results(subs.map((sub, i) => ({ id: ids[i], text: fake('en', 1500), toolUseResult: { status: 'completed', agentId: sub.agentId } })));
    lead.call([{ text: 'All three reviews are in.' }]);
    const sdir = path.join(tmp, 'claude', 'projects', '-work-team');
    const mf = write(sdir, lead.sid + '.jsonl', lead.lines);
    for (const sub of subs) {
      const f = write(path.join(sdir, lead.sid, 'subagents'), 'agent-' + sub.agentId + '.jsonl', sub.lines);
      fs.writeFileSync(f.slice(0, -6) + '.meta.json', JSON.stringify(sub.meta));
    }
    const svc = new Parcels({ locate: sid => sid === lead.sid ? { main: mf, cwd: '' } : null });
    const sum = svc.summary(lead.sid, 'main');
    ok(sum && sum.ok && sum.calls.length === 2 && sum.page.total === 2 && sum.prices.subscription === true, 'servizio: il riepilogo del capo, con i prezzi come costo equivalente');
    const subSum = svc.summary(lead.sid, 'a1111');
    ok(subSum && subSum.calls.length === 3 && near(subSum.fixed.tokens, 9000, 0.03), `servizio: un sottoagente ha le sue chiamate e la sua parte fissa (${subSum && subSum.fixed.tokens})`);
    const mail = svc.mail(lead.sid);
    ok(mail && mail.letters.length === 3 && mail.letters.every(l => l.to && l.back && l.consumed > l.back.tokens * 10), 'posta: tre lettere, ognuna con il consumo del sottoagente molto più grande della risposta');
    const L = Object.fromEntries(mail.letters.map(l => [l.to, l]));
    ok(L.a1111.files === 2 && L.a1111.ratio > 20 && !L.a1111.fork && L.a1111.description === 'Review parser', `posta: file letti, rapporto di compressione (${L.a1111.ratio}), descrizione breve`);
    ok(L.a3333.fork && near(L.a3333.inherited, inh, 0.15) && !L.a1111.inherited, `posta: il fork eredita il contesto del capo (${L.a3333.inherited} token, veri ${inh})`);
    ok(!JSON.stringify(mail).includes(fake('en', 200)) && !JSON.stringify(sum).includes(fake('code', 100)), 'posta e riepilogo: nessun testo dei transcript senza text=1');
    const let1 = svc.letter(lead.sid, mail.letters[0].id, { text: true }), let0 = svc.letter(lead.sid, mail.letters[0].id);
    ok(let1.ok && let1.prompt.length === 1200 && let1.result.length === 1500 && let0.prompt === undefined, 'lettera: prompt e risposta solo con text, riletti dal file');
    const call = svc.call(lead.sid, 'a1111', 3, { text: true });
    ok(call && call.ok && call.blocks[0].tokens >= call.blocks[call.blocks.length - 1].tokens && call.blocks.some(b => b.text && b.text.length === 20002 && b.text.endsWith('…')) && call.blocks.every(b => b.text !== undefined), 'chiamata: blocchi in ordine di peso, con il testo solo se chiesto');
    ok(svc.summary('../../etc', 'main') === null && svc.summary(lead.sid, 'nobody') === null, 'servizio: un id di sessione o di agente sconosciuto non trova niente');
    // la cache: la stessa analisi finché il file non cambia
    const a1 = svc.analysis(mf, ''), a2 = svc.analysis(mf, '');
    ok(a1 === a2, 'servizio: l\'analisi si tiene finché il file non cambia');
  }

  // ---------------------------------------------------------------- fixture
  console.log('pacco: fixture sintetiche');
  if (fs.existsSync(FIX)) {
    for (const name of fs.readdirSync(FIX).filter(n => n.endsWith('.jsonl'))) {
      const f = path.join(FIX, name);
      const expectFile = f.replace(/\.jsonl$/, '.expect.json');
      if (!fs.existsSync(expectFile)) continue;
      const want = JSON.parse(fs.readFileSync(expectFile, 'utf8'));
      const Af = C.analyse(C.scan(f));
      ok(Af.calls.length === want.calls && (want.fixed == null || near(Af.fixed, want.fixed, 0.03)) && (!want.thinking || Af.thinking.mode === want.thinking), `fixture ${name}: ${Af.calls.length} chiamate, parte fissa ${Math.round(Af.fixed)}${want.thinking ? ', pensiero ' + Af.thinking.mode : ''}`);
      if (want.compactAt) ok(Af.calls[want.compactAt - 1] && Af.calls[want.compactAt - 1].compact, `fixture ${name}: la compattazione cade prima della chiamata ${want.compactAt}`);
      if (want.letters) {
        const svc = new Parcels({ locate: () => ({ main: f, cwd: '' }) });
        const m = svc.mail('fixture');
        ok(m && m.letters.length === want.letters && m.letters.every(l => l.back && l.ratio > 5) && m.letters.filter(l => l.fork).length === 1, `fixture ${name}: ${m && m.letters.length} lettere con risposta, un fork`);
        // C0: un sottoagente in background risponde con una <task-notification>, non con la ricevuta della chiamata Agent
        const bg = m && m.letters.find(l => l.async);
        ok(bg && bg.to === 'f2b' && bg.back.tokens > 100 && m.letters.filter(l => l.async).length === 1, `fixture ${name}: la lettera in background torna con la notifica (${bg && Math.round(bg.back.tokens)} token)`);
      }
    }
  }

  // ---------------------------------------------------------------- C0: la forma delle sessioni vere
  console.log('pacco: la forma delle sessioni vere (C0)');
  if (fs.existsSync(FIX)) {
    // righe che restano solo nel transcript: con rendered nel file, un allegato senza non parte
    const S1 = C.scan(path.join(FIX, 'tool-loop.jsonl'));
    const recordOnly = S1.lines.filter(r => r.kind === 'attachment' && !r.b.length).length;
    const sent = S1.lines.flatMap(r => r.b).map(bix => S1.blocks[bix].label);
    ok(S1.rendered && recordOnly === 3 && !sent.some(l => /prompt_snapshot|deferred_tools_record|async_hook_response/.test(l)) && sent.includes('hook_additional_context'), `C0: ${recordOnly} righe solo del transcript (prompt_snapshot, deferred_tools_record, async_hook_response) fuori dal pacco`);
    // un tipo nuovo senza rendered, in un file che lo usa, non parte nemmeno lui
    const tmpF = path.join(tmp, 'c0-unknown.jsonl');
    fs.writeFileSync(tmpF, fs.readFileSync(path.join(FIX, 'tool-loop.jsonl'), 'utf8').replace(/("attachment":{"type":)"prompt_snapshot"/, '$1"some_future_record"'));
    const S1b = C.scan(tmpF);
    ok(!S1b.lines.flatMap(r => r.b).some(bix => S1b.blocks[bix].label === 'some_future_record'), 'C0: un tipo di allegato sconosciuto senza rendered resta fuori');
    // il pensiero misurato dall'API: output_tokens_details.thinking_tokens
    const A1 = C.analyse(S1);
    const th = A1.blocks.filter(b => b.a && b.cat === 'thinking');
    ok(A1.thinking.measured && A1.calls[0].split.thinking === 300 && th.length && th.every(b => b.how === 'measured'), `C0: pensiero misurato (${A1.calls[0].split.thinking} token nella prima chiamata), non stimato per differenza`);
    // una compattazione che tiene delle righe: partono dopo il riassunto, e la parte fissa non cambia
    const S2 = C.scan(path.join(FIX, 'compaction.jsonl'));
    const A2 = C.analyse(S2);
    const ch8 = C.chainOf(S2, A2.calls[7]);
    const kept = [...S2.preserved.values()][0] || [];
    const pos = kept.map(u => ch8.indexOf(S2.byUuid.get(u)));
    ok(kept.length === 3 && pos.every((p, i) => p > 1 && (i === 0 || p === pos[i - 1] + 1)) && !A2.changes.length, `C0: ${kept.length} righe tenute dalla compattazione, dopo il riassunto e nel loro ordine; parte fissa senza salti`);
    // un fork come nelle sessioni vere: fork-context-ref, una riga copiata, isFork nel meta
    const S3 = C.scan(path.join(FIX, 'team', 'subagents', 'agent-f3c.jsonl'));
    const meta3 = JSON.parse(fs.readFileSync(path.join(FIX, 'team', 'subagents', 'agent-f3c.meta.json'), 'utf8'));
    ok(S3.forkRef && meta3.isFork === true && S3.lines.filter(r => r.kind === 'assistant').length >= 1, 'C0: il fork comincia con fork-context-ref e una sola riga copiata, isFork nel meta');
    // la Cowork della versione prima: niente rendered, niente pensiero misurato, la stessa analisi
    const S4 = C.scan(path.join(FIX, 'cowork', 'local-agent-mode-sessions', 'a', 'b', 'local_1', '_claude', 'projects', '-sessions-calm-test-curie', 'fixture-cowork.jsonl'));
    const A4 = C.analyse(S4);
    ok(!S4.rendered && !A4.thinking.measured && A4.calls.length === 3, 'C0: una sessione della versione prima (senza rendered né thinking_tokens) si legge come prima');
  }

  // ---------------------------------------------------------------- C8: una sessione Cowork locale, dallo stesso parser
  console.log('pacco: sessione Cowork locale');
  {
    const home = path.join(FIX, 'cowork', 'local-agent-mode-sessions', 'a', 'b', 'local_1', '_claude');
    const main = path.join(home, 'projects', '-sessions-calm-test-curie', 'fixture-cowork.jsonl');
    const want = JSON.parse(fs.readFileSync(path.join(FIX, 'cowork', 'expect.json'), 'utf8'));
    const withHome = new Parcels({ locate: () => ({ main, cwd: '/sessions/calm-test-curie', home, source: 'cowork' }), claudeHome: null });
    const noHome = new Parcels({ locate: () => ({ main, cwd: '/sessions/calm-test-curie' }), claudeHome: null });
    const r = withHome.summary('fixture-cowork', 'main');
    ok(r && r.ok && r.source === 'cowork' && r.calls.length === want.calls, `Cowork: ${r && r.calls.length} chiamate dallo stesso parser, sorgente ${r && r.source}`);
    const m1 = withHome.analysisOf(withHome.fileOf('fixture-cowork', 'main')).A.memory;
    const m0 = noHome.analysisOf(noHome.fileOf('fixture-cowork', 'main')).A.memory;
    ok(r && near(r.fixed.tokens + m1, want.fixed, 0.03), `Cowork: parte fissa ${r && Math.round(r.fixed.tokens)} più memoria ${Math.round(m1)} (vera ${want.fixed} in tutto)`);
    ok(m1 > 300 && !m0, `Cowork: la memoria si legge dalla cartella .claude della sessione (${Math.round(m1)} token), non da quella dell'utente`);
  }

  // ---------------------------------------------------------------- la guardia della privacy su `parcels`
  console.log('pacco: lo storico tiene solo numeri');
  {
    const { openStore } = require(path.join(ROOT, 'src', 'core', 'store'));
    const { declareCollections } = require(path.join(ROOT, 'src', 'core', 'store', 'collections'));
    const st = declareCollections(openStore({ backend: 'memory', guard: 'reject' }));
    const coll = st.collection('parcels');
    const good = { _id: 's1:main:1', project: 'p1', t: Date.now(), session: 's1', agent: 'main', model: 'claude-opus-5-5', n: 1, total: 20000, output: 300, cache: { read: 15000, write: 4000, fresh: 1000 }, input: { fixed: 15000, 'your-prompt': 20, 'tool-results': 4980 }, tools: { Read: 4980 }, out: { thinking: 200, text: 50, 'tool-calls': 50 }, cost: 0.03, subscription: true, compact: false, sidechain: false };
    let err = null;
    try { coll.put(good); } catch (e) { err = e; }
    ok(!err && coll.get('s1:main:1').input['tool-results'] === 4980, 'storico: un pacco di soli numeri entra');
    const refused = doc => { try { coll.put(doc); return !coll.get(doc._id) || false; } catch { return true; } };
    ok(refused({ ...good, _id: 's1:main:2', prompt: 'the user prompt' }), 'storico: un campo di testo (prompt) non entra');
    ok(refused({ ...good, _id: 's1:main:3', input: { ...good.input, text: 'x' } }), 'storico: una categoria non dichiarata non entra');
    ok(refused({ ...good, _id: 's1:main:4', tools: { Read: 'package-lock.json' } }), 'storico: il nome di un file al posto di un numero non entra');
    st.close && st.close();
  }
}

module.exports = { run, session };

if (require.main === module) {
  require('./test-guard').requireTempDataDir('unit-parcel');
  let failed = 0;
  run((cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failed++; });
  console.log(failed ? `\n${failed} controlli falliti` : '\nTutto a posto.');
  process.exit(failed ? 1 : 0);
}
