#!/usr/bin/env node
'use strict';
// Prove della richiesta sul filo (2.19.1, K5–K6, src/core/parcel/wire.js): su transcript sintetici con le righe
// api-request-shape / api-request / api-request-blob (scripts/fixtures/parcel/wire-make.js) controlla che base + keep +
// tail ricostruiscano i messaggi di ogni chiamata, il collegamento richiesta → chiamata, gli hash che mancano cercati
// nel capo (fork), nei fratelli, nelle sessioni di prima (ripresa), i blob persi (null: resta la 2.19), i punti di
// cache, la divisione esatta contro i numeri veri, il costo per server MCP, i tetti e che nessun testo resti in memoria.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = p => require(path.join(ROOT, 'src', 'core', 'parcel', p));
const W = P('wire');
const C = P('calls');
const { forEachLine, lineAt } = P('reader');
const { Synth, fake } = P('synth');
const WM = require('./fixtures/parcel/wire-make');
const FIX = path.join(__dirname, 'fixtures', 'parcel');
const PROJ = path.join(FIX, 'wire', 'proj');
const TRUTH = WM.TRUTH;

function run(ok) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-wire-'));
  try { body(ok, tmp); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const readLines = f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const writeLines = (f, lines) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); return f; };

function body(ok, tmp) {
  console.log('filo: le fixture (base + keep + tail, hash che mancano)');
  const expect = JSON.parse(fs.readFileSync(path.join(FIX, 'wire', 'expect.json'), 'utf8'));
  const wires = {};
  for (const [rel, ex] of Object.entries(expect.files)) {
    const f = path.join(PROJ, rel);
    const w = W.open(f);
    wires[rel] = w;
    if (!w) { ok(false, `filo ${rel}: non si apre`); continue; }
    ok(!!w && w.requests === ex.requests, `filo ${rel}: ${ex.requests} richieste lette`);
    let same = 0;
    for (const [callId, d] of Object.entries(ex.digests)) {
      const link = w.own.byCall.get(callId);
      const res = link && w.resolve(link.req);
      if (res && res.hashes && res.hashes.length === d.n && WM.digest(res.hashes) === d.d) same++;
    }
    ok(same === ex.requests, `filo ${rel}: base + keep + tail danno i messaggi giusti di ogni chiamata (${same}/${ex.requests})`);
    const L = w.locate();
    ok(L.exact === ex.exact, `filo ${rel}: ${ex.exact} chiamate esatte (${L.exact})`);
  }
  const la = wires['wire-a.jsonl'].locate();
  const elsewhere = L => L.tail.byKind.parent + L.tail.byKind.sibling + L.tail.byKind.child + L.tail.byKind.session;
  ok(la.tail.missing === 0 && la.tail.byKind['own-lines'] > la.tail.byKind.own && elsewhere(la) === 0 && la.sources.indexed === 1, `filo: come nelle sessioni vere, quasi tutti i messaggi sono righe del transcript (${la.tail.byKind['own-lines']}), pochi blob (${la.tail.byKind.own}); nessun altro file letto`);
  const lk = wires['wire-a/subagents/agent-wk1.jsonl'].locate();
  ok(lk.tail.byKind.parent === expect.files['wire-a/subagents/agent-wk1.jsonl'].inParent && lk.tail.missing === 0, `filo: fork, i messaggi del capo stanno nel file del capo (${lk.tail.byKind.parent})`);
  ok(lk.shape.byKind.parent === 1, 'filo: fork, la forma sta nel file del capo');
  ok(lk.linked === 2 && lk.calls === 3, 'filo: fork, la riga copiata del capo non ha una richiesta');
  // un messaggio che sta solo nel file di un fratello: wn3 senza la sua prima riga (lo stesso compito di wn2)
  {
    const sib = path.join(tmp, 'sib');
    fs.cpSync(PROJ, sib, { recursive: true });
    const f3 = path.join(sib, 'wire-a', 'subagents', 'agent-wn3.jsonl');
    const ls = readLines(f3);
    const iu = ls.findIndex(l => l.type === 'user');
    ls.splice(iu, 1);
    writeLines(f3, ls);
    const l3 = W.open(f3).locate();
    ok(l3.tail.byKind.sibling === 1 && l3.exact === 2, 'filo: un messaggio che sta solo nel file di un fratello si trova lì');
  }
  const lb = wires['wire-b.jsonl'].locate();
  ok(lb.base.byKind.session === 1 && lb.exact === 2, 'filo: ripresa, la prima base è una richiesta della sessione di prima');
  const lc = wires['wire-c.jsonl'].locate();
  ok(lc.tail.missing === expect.files['wire-c.jsonl'].dropped && lc.links.order === 7 && lc.links.id === 0, 'filo: messaggi persi contati; le richieste si collegano per ordine (id: un uuid)');
  const wc = wires['wire-c.jsonl'];
  const callsC = wc.own.calls;
  const nulls = callsC.map(c => wc.split(c, { cpt: TRUTH }) === null);
  ok(JSON.stringify(nulls) === JSON.stringify([false, true, true, true, true, false, false]), 'filo: senza un blob la chiamata non è esatta (null) fino alla compattazione che lo toglie');
  ok(wc.status(callsC[1]).reason === 'missing-messages' && wc.status(callsC[1]).missing > 0, 'filo: status dice che mancano i blob, senza leggere i messaggi');
  ok(W.open(path.join(FIX, 'tool-loop.jsonl')) === null, 'filo: un transcript senza api-request → null (vale la 2.19)');
  {
    // la memoria (allegato con ruolo user) parte dentro il primo messaggio e la divisione esatta la riconosce; il contesto
    // di Platypus (allegato con ruolo system) non è nei messaggi della richiesta
    const wa = wires['wire-a.jsonl'];
    const s0 = wa.split(wa.own.calls[0], { cpt: TRUTH });
    ok(!!s0 && s0.input.memory > 0 && s0.input.platypus === 0 && s0.input['your-prompt'] > 0, 'filo: la memoria dentro un blob ha la sua categoria; gli allegati di sistema non partono');
  }

  // ---------------------------------------------------------------- la divisione esatta contro i numeri veri
  console.log('filo: la divisione esatta');
  {
    // una sessione senza pensiero: la somma della divisione esatta (rapporti veri) è il totale misurato
    const s = new Synth({ truth: TRUTH, fixed: 11000, sid: 'wire-t1' });
    s.prompt('Check the three config files and tell me which one is stale.');
    s.attach('hook_additional_context', ['Platypus: this repository has two config folders.']);
    let ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/a.json' } }, { tool: 'mcp__github__tool_1', input: { q: 'config' } }]);
    s.results([{ id: ids[0], text: fake('json', 4000) }, { id: ids[1], text: fake('en', 2000) }]);
    ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/b.js' } }]);
    s.results([{ id: ids[0], text: fake('code', 5000) }]);
    s.call([{ text: 'b.js is stale.' }]);
    const wr = WM.addWire(s.lines, { shape: WM.makeShape(s.fixed), written: new Set() });
    const f = writeLines(path.join(tmp, 'p1', 'wire-t1.jsonl'), wr.lines);
    const w = W.open(f);
    const S = C.scan(f);
    let worst = 0, all = true;
    for (const c of S.calls) {
      const sp = w.split(c.id, { cpt: TRUTH });
      if (!sp) { all = false; continue; }
      worst = Math.max(worst, Math.abs(sp.rest) / sp.total);
    }
    ok(all && worst < 0.01, `filo: senza pensiero, la somma esatta è il totale misurato (scarto massimo ${(worst * 100).toFixed(2)}%)`);
    const last = S.calls[S.calls.length - 1];
    const sp = w.split(last.id, { cpt: TRUTH, blocks: true });
    // gli allegati (qui il contesto di Platypus) non sono nei messaggi della richiesta: nelle sessioni vere i messaggi user
    // sono solo le righe user. Dove partono resta da capire: nella divisione esatta non ci sono
    ok(!!sp && sp.input.platypus === 0 && sp.input['your-prompt'] > 0 && sp.input['tool-results'] > 0 && sp.input['tool-calls'] > 0 && sp.input['history-text'] === 0, 'filo: le categorie (prompt, chiamate, risultati; gli allegati fuori dai messaggi)');
    ok(!!sp && sp.tools.Read > 0 && sp.tools['MCP github'] > 0, 'filo: i risultati per strumento, anche MCP');
    const truthRes = s.tok(fake('json', 4000)) + s.tok(fake('code', 5000));
    ok(!!sp && Math.abs(sp.tools.Read - truthRes) / truthRes < 0.01, 'filo: i token dei risultati di Read come quelli veri');
    ok(!!sp && sp.blocks.some(b => b.cat === 'tool-results' && /^toolu_/.test(b.id || '')) && sp.blocks.every(b => typeof b.chars === 'number'), 'filo: i blocchi con l\'id per collegarli a quelli della 2.19, solo numeri');
    ok(!!sp && Math.abs(sp.fixed.system + sp.fixed.tools - 11000) < 2, 'filo: la parte fissa dalla forma (prompt di sistema e strumenti)');
    ok(!!sp && sp.cacheKnown && sp.cache.length === 3 && sp.cache[0].at === 'system' && sp.cache[0].ttl === '1h' && sp.cache[2].at === 'messages' && sp.cache[2].index === sp.messages - 1 && sp.cache[2].block != null && sp.cache[2].ttl === null, 'filo: i punti di cache (system.N, messages.N.content.N)');
    ok(!!sp && Math.abs(sp.cache[2].upTo - (sp.total - sp.rest)) < 1, 'filo: l\'ultimo punto di cache copre tutto il prompt');
    // il pensiero dei turni prima: i token non sono nel testo (vuoto), restano in rest
    const wa = wires['wire-a.jsonl'];
    const s2 = wa.split(wa.own.calls[1], { cpt: TRUTH });
    ok(!!s2 && s2.thinkingBlocks === 1 && s2.rest > 150 && s2.rest < 260, `filo: il pensiero (testo vuoto) finisce in rest (${s2 ? Math.round(s2.rest) : 'null'} ≈ 200)`);

    // privacy: nessun testo nei riassunti né nella divisione
    const probe = ['Check the three config files', 'this repository has two config', 'the build reads the config', 'function step(a, b)', '"version":"1.2.3"'];
    const dump = JSON.stringify([...w.sums.values()]) + JSON.stringify(sp) + JSON.stringify(w.mcp()) + JSON.stringify(w.locate());
    ok(!probe.some(p => dump.includes(p)), 'filo: in memoria e nelle risposte solo numeri, nessun testo');
    // locate da riga di comando (per la conferma sulla struttura vera): niente valori, percorsi, hash, id o testo
    {
      const fk = path.join(PROJ, 'wire-a', 'subagents', 'agent-wk1.jsonl');
      const out = require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'src', 'core', 'parcel', 'wire.js'), f, fk], { encoding: 'utf8' });
      const ix = W.indexFile(fk), ixa = W.indexFile(f);
      const secrets = [...ix.blobs.keys(), ...ix.reqs.keys(), ...ix.shapes.keys(), ...ixa.blobs.keys(), ...ixa.reqs.keys(), 'wire-', 'proj', 'fixtures', tmp, 'claude-opus', 'toolu_', 'msg_', 'mcp__', 'github', '5m'];
      const rows = out.trim().split('\n').map(l => JSON.parse(l));
      ok(rows.length === 2 && rows[1].wire.tail.byKind.parent > 0 && rows[1].wire.types.cacheControl[0] === 'array<object{path,value}>' && !secrets.some(s => out.includes(s)) && !probe.some(p => out.includes(p)), 'filo: locate da riga di comando, solo tipi, forme, lunghezze e conteggi');
    }

    // tetti: un solo riassunto in memoria dà la stessa divisione
    const w1 = W.open(f, { maxSummaries: 1 });
    const sp1 = w1.split(last.id, { cpt: TRUTH });
    ok(!!sp1 && !!sp && w1.sums.size <= 1 && Math.abs(sp1.rest - sp.rest) < 1e-6, 'filo: con un tetto di un riassunto il risultato non cambia');
    const every = W.open(f).splitAll({ cpt: TRUTH });
    ok(!!sp && every.size === S.calls.length && [...every.values()].every(Boolean) && Math.abs(every.get(last.id).rest - sp.rest) < 1e-6, 'filo: splitAll (i blob letti in una passata) = split chiamata per chiamata');

    // senza la forma: non esatta, e niente costo MCP
    const nf = writeLines(path.join(tmp, 'p2', 'noshape.jsonl'), wr.lines.filter(l => l.type !== 'api-request-shape'));
    const wn = W.open(nf);
    ok(wn.split(last.id) === null && wn.status(last.id).reason === 'missing-shape' && wn.mcp() === null, 'filo: senza api-request-shape niente esatto e niente costo MCP');

    // un nuovo tentativo: due richieste prima della stessa chiamata, vale l'ultima
    const lines = wr.lines.slice();
    const r2 = wr.requests[1].id;
    const i = lines.findIndex(l => l.type === 'api-request' && l.id === r2);
    lines.splice(i, 0, { type: 'api-request', id: 'retry-1', base: wr.requests[0].id, keep: 1, tail: [], shapeHash: lines[i].shapeHash });
    const rf = writeLines(path.join(tmp, 'p3', 'retry.jsonl'), lines);
    const wrr = W.open(rf);
    const S2 = C.scan(rf);
    ok((wrr.own.byCall.get(S2.calls[1].id) || {}).req === r2 && ![...wrr.own.byCall.values()].some(l => l.req === 'retry-1'), 'filo: un nuovo tentativo, la richiesta scritta per ultima');
    // un id uguale al requestId della chiamata vale più dell'ordine (le sessioni vere non lo fanno: id è un uuid)
    const lines2 = wr.lines.slice();
    const j = lines2.findIndex(l => l.type === 'api-request' && l.id === r2);
    const call2 = lines2.slice(j).find(l => l.type === 'assistant');
    lines2.splice(j, 1, { ...lines2[j], id: call2.requestId }, { type: 'api-request', id: 'later-1', base: wr.requests[0].id, keep: 1, tail: [], shapeHash: lines2[j].shapeHash });
    const wid = W.open(writeLines(path.join(tmp, 'p3', 'byid.jsonl'), lines2));
    const lk2 = wid.own.byCall.get(call2.message.id) || {};
    ok(lk2.req === call2.requestId && lk2.link === 'id', 'filo: un id uguale al requestId vale più della richiesta scritta per ultima');

    // il collettore nutrito da un'altra passata dà lo stesso indice
    const col = W.collector(f);
    forEachLine(f, (o, off, bytes) => col.feed(o, off, bytes));
    const ix = col.done();
    const ix2 = W.indexFile(f);
    ok(ix.reqs.size === ix2.reqs.size && ix.blobs.size === ix2.blobs.size && JSON.stringify([...ix.byCall]) === JSON.stringify([...ix2.byCall]) && JSON.stringify([...ix.blobs]) === JSON.stringify([...ix2.blobs]), 'filo: collector (una passata con calls.scan) = indexFile');
    const ix3 = C.scan(f).wireIx;
    ok(!!ix3 && JSON.stringify([...ix3.byCall]) === JSON.stringify([...ix2.byCall]) && JSON.stringify([...ix3.blobs]) === JSON.stringify([...ix2.blobs]) && C.scan(path.join(FIX, 'tool-loop.jsonl')).wireIx === null, 'filo: calls.scan raccoglie il filo nella sua passata (null senza)');
  }

  // ---------------------------------------------------------------- keep minore della base: una conversazione riavvolta
  console.log('filo: keep (una conversazione riavvolta)');
  {
    const s = new Synth({ truth: TRUTH, fixed: 9000, sid: 'wire-rw' });
    s.prompt('Write a migration for the users table.');
    const ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/db/schema.sql' } }]);
    const res = s.results([{ id: ids[0], text: fake('code', 4000) }]);
    s.call([{ text: 'Here is the migration.' }]);
    s.rewind(res.uuid);
    s.prompt('Actually, only add the email column.');
    s.call([{ text: 'Added.' }]);
    const wr = WM.addWire(s.lines, { shape: WM.makeShape(s.fixed), written: new Set() });
    const f = writeLines(path.join(tmp, 'p4', 'wire-rw.jsonl'), wr.lines);
    const w = W.open(f);
    const r3 = wr.requests[2];
    ok(r3.base && r3.keep > 0 && r3.keep < wr.requests[1].hashes.length, `filo: il caso ha keep (${r3.keep}) minore dei messaggi della base (${wr.requests[1].hashes.length})`);
    const lk3 = w.own.byCall.get(r3.callId);
    const got = lk3 ? w.resolve(lk3.req).hashes || [] : [];
    ok(WM.digest(got) === WM.digest(r3.hashes), 'filo: keep taglia la base prima del tail');
    ok(!!w.split(r3.callId, { cpt: TRUTH }), 'filo: la chiamata dopo il riavvolgimento è esatta');
  }

  // ---------------------------------------------------------------- il servizio del pacco (index.js) con il filo
  console.log('filo: il pacco con la richiesta sul filo');
  {
    const { Parcels } = P('index');
    const { ParcelHistory } = P('history');
    const main = path.join(PROJ, 'wire-a.jsonl');
    const svc = new Parcels({ locate: sid => sid === 'wire-a' ? { main, cwd: '' } : sid === 'old' ? { main: path.join(FIX, 'tool-loop.jsonl'), cwd: '' } : null });
    const others = () => [...svc.wireSrc.map.keys()].filter(k => !k.startsWith('own-lines|')).length; // altri file (non le righe del proprio)
    // il giro dello storico: analisi e righe senza il filo, nessun altro file letto, niente exact nei documenti
    const loc = svc.fileOf('wire-a', 'wk1');
    const an = svc.analysisOf(loc);
    const ph = new ParcelHistory({ parcels: svc });
    const docs = an.A.calls.map(c => ph.docOf('wire-a', 'wk1', 'p', c, true, 0));
    ok(an.W === undefined && an.WL === undefined && others() === 0 && !JSON.stringify(docs).includes('exact') && docs.every(d => !('labels' in d) && !('scale' in d) && !('exactReady' in d)), 'filo: lo storico non apre il filo, non cerca altri file e non scrive exact');
    // il riepilogo (ogni 2 s): solo il file proprio, nessuna divisione calcolata, le barre restano della 2.19
    const sum = svc.summary('wire-a', 'main');
    ok(sum.wire && sum.wire.requests === 6 && sum.wire.ready === 6 && sum.calls.every(r => r.exactReady && !r.exact && r.labels['tool-results'] === 'estimated'), 'filo: il riepilogo dice quali chiamate saranno esatte, senza cambiare le barre');
    const anMain = svc.analysisOf(svc.fileOf('wire-a', 'main'));
    ok(anMain.WL && anMain.WL.sums.size === 0 && anMain.W === undefined, 'filo: il riepilogo non legge i messaggi (nessuna divisione)');
    ok(sum.mcp && sum.mcp.groups.some(g => g.server === 'github' && g.tools === 6 && g.perCall > 0 && g.session.calls === 6) && sum.mcp.groups[sum.mcp.groups.length - 1].key === 'built-in', 'filo: il riepilogo ha il costo dei server MCP (dalla forma del file proprio)');
    ok(sum.start === anMain.A.calls[0].t && svc.summary('wire-a', 'main', { from: '3', limit: 2 }).start === sum.start, 'filo: start è la prima chiamata dell\'agente, su tutte le pagine');
    // un riepilogo legge al massimo LOCAL_BYTES delle righe del file proprio (poi continua al riepilogo dopo)
    {
      const big = path.join(tmp, 'bigown', 'wire-a.jsonl');
      fs.mkdirSync(path.dirname(big), { recursive: true });
      const filler = Array.from({ length: 220 }, (_, i) => JSON.stringify({ type: 'user', uuid: 'F' + i, message: { role: 'user', content: 'f'.repeat(50000) + i } }));
      fs.writeFileSync(big, filler.join('\n') + '\n' + fs.readFileSync(main, 'utf8'));
      const sb = new Parcels({ locate: () => ({ main: big, cwd: '' }) });
      const endOf = () => { const e = sb.wireSrc.map.get('own-lines|' + path.resolve(big)) || sb.wireSrc.map.get('own-lines|' + big); return e ? e.end : -1; };
      sb.summary('big', 'main');
      const e1 = endOf();
      sb.summary('big', 'main');
      const e2 = endOf();
      ok(fs.statSync(big).size > 2 * W.LIMITS.LOCAL_BYTES && e1 > 0 && e1 <= W.LIMITS.LOCAL_BYTES && e2 > e1 && e2 <= 2 * W.LIMITS.LOCAL_BYTES, `filo: un riepilogo legge al massimo LOCAL_BYTES delle righe proprie (${e1}, poi ${e2})`);
    }
    const sub = svc.summary('wire-a', 'wk1');
    ok(sub.wire && sub.wire.ready === 0 && others() === 0, 'filo: un fork nel riepilogo non cerca nel file del capo');
    ok(sub.mcp === null, 'filo: un fork, la forma sta nel file del capo: il riepilogo non la cerca (mcp null)');
    const fone = svc.call('wire-a', 'wk1', 1);
    ok(fone.exact && fone.exactWhy === null && others() >= 1, 'filo: aperta, la chiamata del fork trova i messaggi nel file del capo');
    const one = svc.call('wire-a', 'main', 2);
    ok(one.exact && one.exact.messages === 3 && one.blocks.some(b => b.how === 'exact' && b.cat === 'tool-results') && one.call.exact && one.call.labels['tool-results'] === 'exact' && one.call.labels['history-thinking'] !== 'exact', 'filo: la chiamata aperta ha la divisione esatta (il pensiero no) e i blocchi esatti per id');
    ok(Math.abs(Object.values(one.call.input).reduce((s, v) => s + v, 0) - one.call.total) <= C.INPUT_CATS.length, 'filo: la riga esatta somma al totale misurato');
    const old = svc.summary('old', 'main');
    const oc = svc.call('old', 'main', 1);
    ok(old && old.wire === null && old.mcp === null && old.calls.every(r => !r.exactReady && r.labels.fixed === 'derived') && oc.exact === null && oc.exactWhy === null, 'filo: un transcript senza filo resta quello della 2.19');
    const svc2 = new Parcels({ locate: () => ({ main: path.join(PROJ, 'wire-c.jsonl'), cwd: '' }) });
    const sc = svc2.summary('wire-c', 'main');
    const c2 = svc2.call('wire-c', 'main', 2);
    ok(sc.wire.ready === 3 && c2.exact === null && c2.exactWhy === 'missing-messages' && c2.call.labels['tool-results'] === 'estimated', 'filo: senza tutti i messaggi la chiamata resta stimata, con il perché come codice');
    const codes = ['no-request', 'missing-base', 'missing-messages', 'missing-shape', 'too-big', 'elsewhere'];
    ok(codes.includes(W.open(path.join(PROJ, 'wire-a', 'subagents', 'agent-wk1.jsonl'), { local: true }).status(an.A.calls[0].id).reason), 'filo: i motivi sono codici da tradurre');
  }

  // ---------------------------------------------------------------- la demo (K8): il filo, tre server MCP, alcune chiamate non esatte
  console.log('filo: la demo');
  {
    const { buildDemo, DEMO_MCP, DEMO_LOST } = P('demo');
    const { Parcels } = P('index');
    const out = buildDemo(path.join(tmp, 'demo'), { a: { sid: 'demo-wire-a', cwd: '/work/demo' } });
    const svc = new Parcels();
    for (const [k, v] of Object.entries(out)) svc.register(k, v);
    const s = svc.summary('demo-wire-a', 'main', { limit: 2000 });
    // i server che pesano (wiki ha solo strumenti differiti: c'è, ma a 0)
    const servers = s.mcp ? s.mcp.groups.filter(g => g.server && g.perCall > 0).map(g => g.server).sort() : [];
    const wiki = s.mcp && s.mcp.groups.find(g => g.server === 'wiki');
    ok(JSON.stringify(servers) === JSON.stringify(Object.keys(DEMO_MCP).sort()) && s.mcp.groups.some(g => g.key === 'built-in') && wiki && wiki.perCall === 0 && wiki.deferred === 2, 'filo: nella demo il costo di tre server MCP finti e degli strumenti nativi; un server differito a 0');
    // la parte fissa aperta nella demo (2.19.6): gli elenchi, le sezioni, il differito caricato in coda
    const fo = svc.call('demo-wire-a', 'main', 2), fl = svc.call('demo-wire-a', 'main', 13);
    ok(fo.fixedDetail && fo.fixedDetail.listings.some(l => l.kind === 'skill_listing') && fo.fixedDetail.system.blocks[2].sections.some(x => x.title === 'Environment'), 'filo: nella demo la parte fissa aperta, con elenchi e sezioni');
    ok(fl.fixedDetail && fl.fixedDetail.change && fl.fixedDetail.change.added.some(t => t.name === 'read' && t.server === 'wiki') && fl.fixedDetail.change.cache.effect === 'appended', 'filo: nella demo uno strumento differito caricato, in coda');
    const notReady = s.calls.filter(c => !c.exactReady).map(c => c.n);
    ok(s.wire && notReady.length >= 2 && notReady[0] === DEMO_LOST + 1 && s.calls.length - notReady.length > 30, `filo: nella demo alcune chiamate restano stimate (${notReady.join(', ')}), le altre esatte`);
    const ce = svc.call('demo-wire-a', 'main', 10), cn = svc.call('demo-wire-a', 'main', notReady[0]);
    ok(ce.exact && ce.call.labels['tool-results'] === 'exact' && !cn.exact && cn.exactWhy === 'missing-messages', 'filo: nella demo una chiamata esatta e una stimata, aperte');
    ok(fs.readdirSync(path.join(tmp, 'demo', 'a')).length === 1, 'filo: la demo non lascia file di lavoro');
  }

  // ---------------------------------------------------------------- tetti sugli altri file
  console.log('filo: tetti e candidati');
  {
    const fk = path.join(PROJ, 'wire-a', 'subagents', 'agent-wk1.jsonl');
    const parentSize = fs.statSync(path.join(PROJ, 'wire-a.jsonl')).size;
    const w0 = W.open(fk, { maxSourceBytes: 0 });
    const L0 = w0.locate();
    ok(L0.exact === 0 && L0.sources.capped && L0.sources.indexed === 0, 'filo: senza budget per gli altri file non si legge niente e niente è esatto');
    const firstCall = w0.own.calls.find(c => w0.own.byCall.has(c));
    ok(w0.begin().status(firstCall).reason === 'too-big', 'filo: oltre il tetto il motivo è too-big');
    const wl = W.open(fk, { local: true });
    ok(wl.status(firstCall).reason === 'elsewhere' && [...wl.srcCache.map.keys()].every(k => k.startsWith('own-lines|')), 'filo: solo il file proprio: elsewhere, nessun altro file aperto');
    // il tetto conta i byte letti: il capo entra, il resto no; alla richiesta dopo, l'indice del capo non costa niente
    const forkSize = fs.statSync(fk).size;
    const w1 = W.open(fk, { maxSourceBytes: parentSize + forkSize + 10 });
    ok(w1.status(firstCall).exact && w1.bytes === parentSize + forkSize && w1.indexed === 2, 'filo: il tetto di byte conta le righe del file proprio e il file del capo letti');
    ok(w1.begin().status(firstCall).exact && w1.bytes === 0, 'filo: alla richiesta dopo l\'indice del capo si riusa (0 byte letti)');
    const w3 = W.open(path.join(PROJ, 'wire-a', 'subagents', 'agent-wn3.jsonl'), { maxSourceBytes: fs.statSync(path.join(PROJ, 'wire-a', 'subagents', 'agent-wn3.jsonl')).size + parentSize + 10 });
    const c3 = w3.own.calls[0];
    ok(!w3.status(c3).exact && w3.capped && w3.status(c3).reason === 'too-big', 'filo: il fratello oltre il tetto non si legge (too-big)');
    const src = W.sourcesFor(fk).map(s => [path.relative(PROJ, s.file).replace(/\\/g, '/'), s.kind]);
    ok(src[0][0] === 'wire-a.jsonl' && src[0][1] === 'parent' && src.some(s => s[1] === 'sibling') && src.findIndex(s => s[1] === 'session') > src.findIndex(s => s[1] === 'sibling') && !src.some(s => s[0].endsWith('agent-wk1.jsonl')), 'filo: candidati in ordine (capo, fratelli, sessioni), non il file stesso');
    const sb = W.sourcesFor(path.join(PROJ, 'wire-b.jsonl')).map(s => path.basename(s.file));
    ok(sb.includes('wire-a.jsonl') && sb.includes('wire-c.jsonl') && !sb.includes('wire-b.jsonl'), 'filo: per una sessione, le altre sessioni del progetto');
    // tante sessioni nel progetto: al massimo 8 candidati
    const many = path.join(tmp, 'many');
    fs.mkdirSync(many, { recursive: true });
    for (let i = 0; i < 14; i++) fs.writeFileSync(path.join(many, 's' + i + '.jsonl'), '{}\n');
    ok(W.sourcesFor(path.join(many, 's0.jsonl')).length === 8, 'filo: al massimo 8 altri file');
    ok(W.LIMITS.LOCAL_BYTES === 4 * 1024 * 1024 && W.LIMITS.MAX_SOURCES === 8 && W.LIMITS.MAX_SOURCE_BYTES === 128 * 1024 * 1024 && W.LIMITS.IMAGE_TOKENS === C.IMAGE_TOKENS, 'filo: i tetti (8 file, 128 MB per richiesta) e i token per immagine come in calls.js');
    // un fork fuori da subagents/: il capo si trova da parentSessionId (fork-context-ref)
    const pf = path.join(tmp, 'pf');
    fs.mkdirSync(pf, { recursive: true });
    fs.copyFileSync(path.join(PROJ, 'wire-a.jsonl'), path.join(pf, 'wire-a.jsonl'));
    fs.copyFileSync(fk, path.join(pf, 'zz-fork.jsonl'));
    const wpf = W.open(path.join(pf, 'zz-fork.jsonl'));
    const lpf = wpf.locate();
    ok(lpf.tail.byKind.parent === 5 && lpf.exact === 2 && W.sourcesFor(path.join(pf, 'zz-fork.jsonl'), { forkParent: 'wire-a' })[0].kind === 'parent', 'filo: fork, il capo da parentSessionId');
    // un giro di basi: nessun messaggio, nessun blocco
    const cyc = writeLines(path.join(tmp, 'cyc', 'cyc.jsonl'), [
      { type: 'api-request', id: 'ra', base: 'rb', keep: 1, tail: ['h1'], shapeHash: 's' },
      { type: 'api-request', id: 'rb', base: 'ra', keep: 1, tail: ['h2'], shapeHash: 's' },
      { type: 'assistant', uuid: 'u1', message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 10, output_tokens: 1 } } },
    ]);
    const wc = W.open(cyc);
    const rc = wc.resolve('rb');
    ok(rc.hashes === null && rc.cycle && rc.depth === 2 && wc.status('m1').reason === 'missing-base' && wc.split('m1') === null, 'filo: un giro di basi si ferma: non esatta');
  }

  // ---------------------------------------------------------------- MCP: l'ordine della cache, immagini, testa delle righe
  console.log('filo: ordine della cache, immagini, testa delle righe, indici che crescono');
  {
    // una chiamata sola con 100 token letti dalla cache: sono quelli dei primi strumenti (i nativi, primi nella forma)
    const s = new Synth({ truth: TRUTH, fixed: 9000, sid: 'wire-cache' });
    s.prompt('Look at this screenshot.');
    const ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/shot.png' } }]);
    s.results([{ id: ids[0], text: 'see image', images: 1 }]);
    s.call([{ text: 'Done.' }]);
    const wr = WM.addWire(s.lines, { shape: WM.makeShape(s.fixed), written: new Set() });
    const lines = wr.lines.map(l => (l.type === 'assistant' && l.message.usage ? { ...l, message: { ...l.message, usage: { ...l.message.usage, cache_read_input_tokens: 100, cache_creation_input_tokens: l.message.usage.cache_creation_input_tokens + l.message.usage.cache_read_input_tokens - 100 } } } : l));
    const f = writeLines(path.join(tmp, 'mc', 'wire-cache.jsonl'), lines);
    const w = W.open(f);
    const m = w.mcp();
    const g = Object.fromEntries(m.groups.map(x => [x.key, x]));
    ok(g['built-in'].session.read === 200 && g['mcp:github'].session.read === 0 && g['mcp:github'].session.write === g['mcp:github'].session.tokens, 'filo: la cache letta copre i primi strumenti, poi scrittura (ordine del prompt)');
    const S = C.scan(f);
    const sp = w.split(S.calls[1].id, { cpt: TRUTH, blocks: true });
    const img = sp && sp.blocks.find(b => b.cat === 'tool-results');
    ok(!!img && img.images === 1 && Math.abs(img.tokens - (s.tok('see image') + 1500)) < 3, 'filo: un\'immagine nel risultato vale 1500 token');
    // la testa delle righe
    const H = W.headOf;
    const blob = Buffer.from(JSON.stringify({ type: 'api-request-blob', hash: 'abc123', message: { role: 'user', content: '"hash":"evil"' } }));
    const late = Buffer.from(JSON.stringify({ type: 'api-request-blob', message: { role: 'user', content: [{ type: 'tool_use', input: { hash: 'evil' } }] }, hash: 'abc123' }));
    const shape = Buffer.from(JSON.stringify({ type: 'api-request-shape', shapeHash: 'sh1', shape: { tools: [] } }));
    ok(H(blob).hash === 'abc123' && H(late) === null && H(shape).shapeHash === 'sh1' && H(Buffer.from('{"type":"user"}')) === null, 'filo: tipo e hash dalla testa della riga; se l\'hash viene dopo il messaggio, parse intero');
    // un file che cresce: si legge solo la parte nuova; uno riscritto si rifà; una riga a metà si riprende
    const sc = new W.SourceCache();
    const gf = path.join(tmp, 'grow.jsonl');
    const bl = h => JSON.stringify({ type: 'api-request-blob', hash: h, message: { role: 'user', content: 'x' } }) + '\n';
    fs.writeFileSync(gf, bl('g1') + bl('g2'));
    const r1 = sc.index(gf, 'session');
    const n1 = r1.ix.blobs.size;
    const half = bl('g3');
    fs.appendFileSync(gf, half.slice(0, 20));
    const r2 = sc.index(gf, 'session');
    const n2 = r2.ix.blobs.size;
    fs.appendFileSync(gf, half.slice(20) + bl('g4'));
    const r3 = sc.index(gf, 'session');
    const r4 = sc.index(gf, 'session');
    ok(n1 === 2 && n2 === 2 && r3.ix.blobs.has('g3') && r3.ix.blobs.has('g4') && r3.read < fs.statSync(gf).size && r4.read === 0, 'filo: un file che cresce si legge dal punto in cui ci si era fermati (anche una riga a metà)');
    const pos = r3.ix.blobs.get('g4');
    ok(lineAt(gf, pos[0], pos[1]).hash === 'g4', 'filo: le posizioni della parte nuova rileggono la riga giusta');
    fs.writeFileSync(gf, bl('n1') + bl('n2') + bl('n3') + bl('n4') + bl('n5'));
    const r5 = sc.index(gf, 'session');
    ok(r5.ix.blobs.has('n1') && !r5.ix.blobs.has('g1'), 'filo: un file riscritto si indicizza da capo');
    // un file grande si legge a pezzi, uno per richiesta, entro il tetto; alla fine c'è tutto, nelle posizioni giuste
    const bigf = path.join(tmp, 'big.jsonl');
    const pad = 'y'.repeat(3000);
    const bfd = fs.openSync(bigf, 'w');
    for (let i = 0; i < 3500; i++) fs.writeSync(bfd, JSON.stringify({ type: 'api-request-blob', hash: 'b' + i, message: { role: 'user', content: pad } }) + '\n');
    fs.closeSync(bfd);
    const bc = new W.SourceCache();
    const steps = [];
    let rb;
    do { rb = bc.index(bigf, 'session', { maxBytes: 1024 * 1024 }); steps.push(rb.read); } while (rb.partial && steps.length < 20);
    const lastPos = rb.ix.blobs.get('b3499');
    ok(steps.length >= 3 && steps.slice(0, -1).every(n => n <= 5 * 1024 * 1024) && rb.ix.blobs.size === 3500 && lineAt(bigf, lastPos[0], lastPos[1]).hash === 'b3499', `filo: un file grande si indicizza a pezzi (${steps.length} richieste), alla fine completo`);
    // un hash perso: cercato una volta in tutti i file; alla richiesta dopo, se nessun file è cambiato, non si cerca
    // più (negative cache); un file che cresce con quel blob lo fa trovare, leggendo solo la parte nuova
    {
      const np = path.join(tmp, 'neg');
      fs.mkdirSync(np, { recursive: true });
      const cf = path.join(np, 'wire-c.jsonl');
      fs.copyFileSync(path.join(PROJ, 'wire-c.jsonl'), cf);
      const other = path.join(np, 'other.jsonl');
      fs.writeFileSync(other, JSON.stringify({ type: 'user', message: { role: 'user', content: 'x'.repeat(200000) } }) + '\n');
      const sc = new W.SourceCache(), neg = new Map(), own = W.indexFile(cf);
      const lostCall = own.calls[1];
      const wa = new W.Wire(own, { srcCache: sc, neg }).begin();
      const s1 = wa.status(lostCall);
      const wb = new W.Wire(own, { srcCache: sc, neg }).begin();
      const s2 = wb.status(lostCall);
      ok(!s1.exact && s1.reason === 'missing-messages' && neg.size > 0 && wb.bytes === 0 && wb.indexed === 0 && !wb.searched && wa.searched > 0 && !s2.exact, 'filo: un hash perso non si cerca di nuovo finché i file non cambiano');
      // il blob perso arriva in un altro file (che cresce): la richiesta dopo lo trova, leggendo solo la parte aggiunta
      const lostHash = [...new Set(wa.resolve(own.byCall.get(lostCall).req).hashes)].find(h => !own.blobs.has(h));
      const before = fs.statSync(other).size;
      fs.appendFileSync(other, JSON.stringify({ type: 'api-request-blob', hash: lostHash, message: { role: 'user', content: [{ type: 'text', text: 'late' }] } }) + '\n');
      const wc = new W.Wire(own, { srcCache: sc, neg }).begin();
      wc.status(lostCall);
      ok(wc.bytes > 0 && wc.bytes < before && wc.find('blobs', lostHash) && wc.find('blobs', lostHash).kind === 'session', 'filo: un file cresciuto si rilegge solo nella parte nuova e il blob si trova');
    }
  }

  // ---------------------------------------------------------------- MCP (K6)
  console.log('filo: il costo dei server MCP');
  {
    const m = wires['wire-a.jsonl'].mcp() || { groups: [{ key: '?' }] };
    const none = { tools: -1, chars: -1, perCall: -2, session: { calls: -1, tokens: -1e9, read: 0, write: 0, fresh: 0 } };
    const by = Object.assign({ 'built-in': none, 'mcp:github': none, 'mcp:linear': none }, Object.fromEntries(m.groups.map(g => [g.key, g])));
    ok(m.calls === 6 && by['built-in'].tools === 7 && by['mcp:github'].tools === 6 && by['mcp:linear'].tools === 3, 'filo: gli strumenti per server, i nativi a parte');
    ok(m.groups[m.groups.length - 1].key === 'built-in' && by['mcp:github'].perCall === Math.round(by['mcp:github'].chars / W.FIXED_CPT), 'filo: i token per chiamata dai caratteri (nativi in fondo)');
    ok(by['mcp:github'].session.calls === 6 && Math.abs(by['mcp:github'].session.tokens - 6 * by['mcp:github'].chars / W.FIXED_CPT) < 2, 'filo: sulla sessione, per il numero di chiamate');
    ok(by['mcp:github'].session.read > 0 && by['mcp:github'].session.write > 0 && Math.abs(by['mcp:github'].session.read + by['mcp:github'].session.write + by['mcp:github'].session.fresh - by['mcp:github'].session.tokens) < 3, 'filo: quanto letto dalla cache e quanto scritto');
    const g = W.groupTools([{ name: 'mcp__claude_ai_Gmail__send_message', chars: 300 }, { name: 'mcp__claude_ai_Gmail__get_thread', chars: 300 }, { name: 'mcp__plugin_x_y__do__it', chars: 90 }, { name: 'Bash', chars: 30 }]);
    ok(g.groups[0].server === 'claude_ai_Gmail' && g.groups[0].tools === 2 && g.groups.some(x => x.server === 'plugin_x_y') && g.groups[g.groups.length - 1].key === 'built-in' && g.chars === 720, 'filo: i nomi dei server con trattini bassi');
  }

  // ---------------------------------------------------------------- forme e categorie
  console.log('filo: forme di cacheControl e categorie del testo');
  {
    const B = W.breakpointsOf;
    ok(B(null).known && B(null).list.length === 0, 'filo: nessun cacheControl = nessun punto');
    ok(B([3, 7]).list.map(b => b.index).join() === '3,7', 'filo: cacheControl come array di indici');
    ok(B({ ttl: '1h', breakpoints: [{ at: 'system' }, { messageIndex: 2, blockIndex: 0 }] }).list[1].block === 0 && B({ ttl: '1h', breakpoints: [{ at: 'system' }] }).list[0].ttl === '1h', 'filo: cacheControl come oggetto con breakpoints e ttl');
    ok(B({ system: true, messages: [4] }).list.length === 2, 'filo: cacheControl come { system, messages }');
    ok(B([{ hash: 'h2' }], ['h1', 'h2', 'h3']).list[0].index === 1, 'filo: un punto dato per hash');
    ok(!B('weird').known && !B([{ foo: 1 }]).known && !B({}).known, 'filo: una forma sconosciuta = non so');
    // la forma vera di cacheControl (2.19.1): [{ path, value }]
    const real = B([{ path: 'system.0', value: { type: 'ephemeral', ttl: '1h' } }, { path: 'system.1', value: { type: 'ephemeral', ttl: '1h', scope: 'global' } }, { path: 'messages.7.content.2', value: { type: 'ephemeral' } }]);
    ok(real.known && real.list.length === 3 && real.list[0].at === 'system' && real.list[0].ttl === '1h' && real.list[2].at === 'messages' && real.list[2].index === 7 && real.list[2].block === 2 && real.list[2].ttl === null, 'filo: cacheControl come [{ path, value }] (system.N, messages.N.content.N)');
    const arr = B([{ path: ['system', 0], value: { type: 'ephemeral', ttl: '1h' } }, { path: ['system', '1'], value: { type: 'ephemeral' } }, { path: ['messages', 3, 'content', 0], value: { type: 'ephemeral' } }, { path: ['messages', 4, 'content', 1, 'cache_control'], value: { type: 'ephemeral' } }]);
    ok(arr.known && arr.list.map(b => b.at + b.index + ':' + b.block).join() === 'system0:null,system1:null,messages3:0,messages4:1' && arr.list[0].ttl === '1h', 'filo: cacheControl con il path come array (numeri o stringhe, cache_control in fondo)');
    ok(!B([{ path: 'other.1', value: {} }]).known && !B([{ path: ['messages', 'x'], value: {} }]).known && !B([{ path: { a: 1 }, value: {} }]).known, 'filo: un path sconosciuto = non so');
    // l'hash di un messaggio: sha256 del JSON a chiavi ordinate di { role, content }, un testo come blocco (un vettore
    // fatto a mano, indipendente dal codice)
    const crypto = require('crypto');
    const vec = crypto.createHash('sha256').update('{"content":[{"text":"hi","type":"text"}],"role":"user"}').digest('hex');
    ok(W.msgHash('user', [{ type: 'text', text: 'hi' }]) === vec && W.msgHash('user', [{ text: 'hi', type: 'text' }]) === vec, 'filo: l\'hash di un messaggio come quello di Claude Code (chiavi ordinate)');
    // le righe del transcript come messaggi: un assistant su più righe (stesso message.id), anche se il file cresce a metà
    {
      const lf = path.join(tmp, 'lines.jsonl');
      const a1 = { type: 'assistant', uuid: 'x1', message: { id: 'm9', role: 'assistant', content: [{ type: 'text', text: 'one' }] } };
      const a2 = { type: 'assistant', uuid: 'x2', message: { id: 'm9', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a' } }] } };
      const u1 = { type: 'user', uuid: 'x3', message: { role: 'user', content: 'plain text' } };
      fs.writeFileSync(lf, JSON.stringify(u1) + '\n' + JSON.stringify(a1) + '\n');
      const lc = new W.SourceCache();
      lc.index(lf, 'own-lines');
      fs.appendFileSync(lf, JSON.stringify(a2) + '\n');
      const ixl = lc.index(lf, 'own-lines').ix;
      const merged = W.msgHash('assistant', [...a1.message.content, ...a2.message.content]);
      ok(ixl.msgs.has(W.msgHash('user', [{ type: 'text', text: 'plain text' }])) && ixl.msgs.has(merged) && ixl.msgs.get(merged).parts.length === 2, 'filo: le righe come messaggi (user con testo; assistant unito per message.id anche se il file cresce a metà)');
      ok(!JSON.stringify([...ixl.msgs.values()]).includes('plain text'), 'filo: dell\'indice delle righe restano solo hash e posizioni');
      // le righe user di fila fra due assistant: un messaggio solo, senza gli allegati in mezzo (regola delle sessioni vere)
      const rf2 = path.join(tmp, 'runs.jsonl');
      const r1 = { type: 'user', uuid: 'y1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'result' }] } };
      const at1 = { type: 'attachment', uuid: 'y2', attachment: { type: 'date' }, rendered: [{ content: 'a reminder' }], renderedRole: 'system' };
      const r2m = { type: 'user', uuid: 'y3', isMeta: true, message: { role: 'user', content: 'meta note' } };
      const r3 = { type: 'user', uuid: 'y4', message: { role: 'user', content: 'and a prompt' } };
      const as2 = { type: 'assistant', uuid: 'y5', message: { id: 'm10', role: 'assistant', content: [{ type: 'text', text: 'ok' }] } };
      const r4 = { type: 'user', uuid: 'y6', message: { role: 'user', content: 'after' } };
      fs.writeFileSync(rf2, [r1, at1, r2m, as2, r4].map(o => JSON.stringify(o)).join('\n') + '\n');
      const rc = new W.SourceCache();
      rc.index(rf2, 'own-lines');
      // il file cresce: una riga user arriva dopo, ma prima c'era già un assistant (non si unisce a r1)
      fs.appendFileSync(rf2, JSON.stringify(r3) + '\n');
      const rix = rc.index(rf2, 'own-lines').ix;
      const run2 = W.msgHash('user', [...r1.message.content, { type: 'text', text: 'meta note' }]);
      const withAtt = W.msgHash('user', [...r1.message.content, { type: 'text', text: 'a reminder' }, { type: 'text', text: 'meta note' }]);
      const across = W.msgHash('user', [{ type: 'text', text: 'after' }, { type: 'text', text: 'and a prompt' }]);
      ok(rix.msgs.has(run2) && rix.msgs.get(run2).parts.length === 2 && !rix.msgs.has(withAtt), 'filo: righe user di fila (anche meta) unite in un messaggio, gli allegati fuori');
      ok(rix.msgs.has(across), 'filo: una riga user che arriva con il file che cresce si unisce a quelle di prima (dopo l\'ultimo assistant)');
      // la categoria dei blocchi inviati dalle impronte del transcript: un allegato dentro un blocco (intero, avvolto in
      // <system-reminder>, o con altro testo prima), una riga meta, il riassunto; il resto come prima
      const memText = 'Project rules: keep queries parameterised and add an index for every new filter you introduce in the code.';
      const af = path.join(tmp, 'fp.jsonl');
      fs.writeFileSync(af, [
        { type: 'attachment', uuid: 'z1', attachment: { type: 'instructions' }, rendered: [{ content: memText }], renderedRole: 'user' },
        { type: 'user', uuid: 'z2', isMeta: true, message: { role: 'user', content: 'Caveat: the messages below were generated by the user while running local commands.' } },
        { type: 'user', uuid: 'z3', isCompactSummary: true, message: { role: 'user', content: 'Summary of the earlier part of the conversation, long enough to fingerprint.' } },
      ].map(o => JSON.stringify(o)).join('\n') + '\n');
      const fc = new W.SourceCache();
      const cats = fc.index(af, 'own-lines').ix.cats;
      const catOf = x => cats.get(x) || null;
      const sm = W.summarise({ role: 'user', content: [
        { type: 'text', text: memText },
        { type: 'text', text: '<system-reminder>\n' + memText + '\n</system-reminder>' },
        { type: 'text', text: 'As you answer, use this context:\n' + memText },
        { type: 'text', text: 'Caveat: the messages below were generated by the user while running local commands.' },
        { type: 'text', text: 'Summary of the earlier part of the conversation, long enough to fingerprint.' },
        { type: 'text', text: 'Please fix the slow query.' },
      ] }, catOf);
      ok(sm.blocks.map(b => b.cat).join() === 'memory,memory,memory,reminders,summary,your-prompt' && sm.blocks[2].by === 'tail' && sm.blocks[0].by === 'full', 'filo: i blocchi inviati prendono la categoria del transcript (allegato intero, avvolto o con un prefisso; meta; riassunto)');
      ok(![...cats.keys()].some(k => memText.includes(k)) && JSON.stringify(sm).indexOf('Project rules') < 0, 'filo: delle impronte restano solo hash');
      // una corsa lunghissima di righe user: un hash per prefisso fino a MAX_RUN righe, con un solo sha256 che cresce
      // (uguale a msgHash), poi basta
      const lr = path.join(tmp, 'longrun.jsonl');
      const MR = W.LIMITS.MAX_RUN;
      const ul = i => ({ type: 'user', uuid: 'L' + i, message: { role: 'user', content: i % 2 ? 'line ' + i : [{ type: 'tool_result', tool_use_id: 't' + i, content: [{ type: 'text', text: 'r' + i }] }] } });
      fs.writeFileSync(lr, Array.from({ length: MR + 20 }, (_, i) => JSON.stringify(ul(i))).join('\n') + '\n');
      const lix = new W.SourceCache().index(lr, 'own-lines').ix;
      const pre = k => W.msgHash('user', Array.from({ length: k }, (_, i) => ul(i).message.content).flatMap(c => (typeof c === 'string' ? [{ type: 'text', text: c }] : c)));
      ok(MR === 200 && lix.msgs.has(pre(2)) && lix.msgs.has(pre(MR)) && !lix.msgs.has(pre(MR + 1)) && lix.msgs.size === (MR + 20) + (MR - 1), 'filo: una corsa di righe user: un hash per prefisso fino a 200 righe (incrementale, uguale a msgHash), poi basta');
    }
    const T = W.wireTextCat;
    ok(T(W.SUMMARY_PREFIX.source.slice(1) + ' x') === 'summary' || T('This session is being continued from a previous conversation that ran out of context.') === 'summary', 'filo: il riassunto');
    ok(T('<system-reminder>\nUserPromptSubmit hook additional context:\nPlatypus: x</system-reminder>') === 'platypus', 'filo: il contesto di Platypus');
    ok(T('<system-reminder>\nUserPromptSubmit hook additional context: run the linter</system-reminder>') === 'hook-context', 'filo: il contesto di un hook');
    ok(T('<system-reminder>\nContents of /work/demo/CLAUDE.md:\n# rules</system-reminder>') === 'memory', 'filo: la memoria (CLAUDE.md)');
    ok(T('<system-reminder>\nThe date is today.</system-reminder>') === 'reminders' && T('Please fix it') === 'your-prompt', 'filo: promemoria e prompt');
    ok(T('<system-reminder>\nThe following skills are available for use</system-reminder>') === 'fixed', 'filo: gli elenchi (skill, strumenti differiti) nella parte fissa');
    ok(T('Another Claude session sent a message:\n<teammate-message teammate_id="reader">\nDone.</teammate-message>') === 'agent-mail' && T('<system-reminder>\n<agent-message from="w">x</agent-message></system-reminder>') === 'agent-mail' && T('Please check how <teammate-message> is parsed') === 'your-prompt', 'filo: i messaggi di altri agenti (2.19.2), non un tag citato nel tuo prompt');
    ok(T('<ci-monitor-event pr="35">ok</ci-monitor-event>') === 'reminders' && T('<system-reminder id="ab12">\nThe date is today.</system-reminder>') === 'reminders' && T('<system-reminder>\n<tools-used-before-summary>Bash</tools-used-before-summary>\nSummary: x') === 'summary' && T('<system-reminder id="ab12">\nContents of /w/CLAUDE.md:\n# rules') === 'memory', 'filo: gli avvisi dell\'ambiente, i promemoria con attributi, il riassunto dell\'app (2.19.3)');
  }

  // ---------------------------------------------------------------- la parte fissa aperta (2.19.6)
  console.log('filo: la parte fissa aperta');
  fixedPartTests(ok, tmp);

  // ---------------------------------------------------------------- lettura grezza
  console.log('filo: lettura grezza');
  {
    const f = path.join(tmp, 'raw.jsonl');
    const a = JSON.stringify({ type: 'api-request', id: 'r1', base: null, tail: ['h1'] });
    const b = JSON.stringify({ type: 'api-request-blob', hash: 'h1', message: { role: 'user', content: 'è già qui' } });
    const c = JSON.stringify({ type: 'user', message: { role: 'user', content: 'not wanted' } });
    fs.writeFileSync(f, a + '\r\n' + '{"type":"api-request", broken\n' + c + '\n' + b); // CRLF, una riga guasta, l'ultima senza a capo
    const got = [];
    W.scanRaw(f, ['"api-request'], (o, off, bytes) => got.push({ t: o.type, o: lineAt(f, off, bytes) }));
    ok(got.length === 2 && got[0].o && got[0].o.id === 'r1' && got[1].o && got[1].o.message.content === 'è già qui', 'filo: CRLF, righe guaste, UTF-8 e ultima riga senza a capo; le posizioni rileggono la riga giusta');
  }
}

// 2.19.6 (docs/plans/2.19.6-fixed-part.md): il messaggio di sistema che raggruppa gli allegati, gli strumenti differiti,
// le sezioni del prompt di sistema, la parte fissa di una chiamata pezzo per pezzo e il cambio di forma con la cache
function fixedPartTests(ok, tmp) {
  const env = 'Working directory: /work/demo\nPlatform: linux\nShell: bash, the default for this synthetic session';
  const skills = 'The following skills are available for use with the Skill tool:\n\n- review: ' + fake('en', 900) + '\n\n- deploy: ' + fake('en', 600);
  const agents = 'Available agent types for the Agent tool:\n- explorer: ' + fake('en', 500);
  const mcp = '# MCP Server Instructions\n\nThe following MCP servers have provided instructions:\n\n## github\n' + fake('en', 700);
  const deferredNames = 'The following deferred tools are now available via ToolSearch:\nmcp__jira__search\nmcp__jira__get';
  const date = 'Today is 2026-12-07.';

  // splitBundle da solo: un'impronta per allegato, il testo unito da righe vuote
  {
    const cats = new Map(), kinds = new Map();
    const put = (text, cat, kind) => { for (const [, f] of W.fpsOf(text)) { cats.set(f, cat); kinds.set(f, kind); } };
    put(env, 'reminders', 'environment'); put(skills, 'fixed', 'skill_listing'); put(agents, 'fixed', 'agent_listing_delta'); put(date, 'reminders', 'date');
    const text = [env, skills, agents, date].join('\n\n');
    const parts = W.splitBundle(text, f => cats.get(f) || null, f => kinds.get(f) || null);
    const sum = parts ? parts.reduce((s, p) => s + Object.values(p.chars).reduce((a, b) => a + b, 0), 0) : 0;
    ok(!!parts && parts.length === 4 && parts.map(p => p.kind).join(',') === 'environment,skill_listing,agent_listing_delta,date' && parts.map(p => p.cat).join(',') === 'reminders,fixed,fixed,reminders', 'parte fissa: il messaggio di sistema si divide per allegato, con categoria e tipo (le righe vuote dentro le skill non tagliano)');
    ok(sum === text.length, 'parte fissa: i pezzi sommano ai caratteri del testo');
    ok(W.splitBundle(env + '\n\nsomething nobody knows about, long enough to be a piece of its own', f => cats.get(f) || null) === null && W.splitBundle('short', () => 'fixed') === null, 'parte fissa: senza un secondo allegato noto il testo resta intero');
    const sm = W.summarise({ role: 'system', content: [{ type: 'text', text }] }, f => cats.get(f) || null, f => kinds.get(f) || null);
    ok(sm && sm.blocks.length === 4 && sm.blocks[1].kind === 'skill_listing' && sm.blocks[1].by === 'split', 'parte fissa: summarise usa la divisione');
  }

  // le sezioni del prompt di sistema
  {
    const t = 'intro line\n# Harness\nrules\n## Starting other sessions\nmore\n```\n# not a title\n```\n# /etc/passwd\n# Environment\nend';
    const s = W.sectionsOf(t);
    ok(s.map(x => x.title).join('|') === '|Harness|Starting other sessions|Environment' && s[2].level === 2, 'parte fissa: i titoli markdown fanno le sezioni; non dentro il codice, non un percorso');
    ok(s.reduce((a, x) => a + x.chars, 0) === t.length, 'parte fissa: le sezioni sommano ai caratteri del blocco');
  }

  // una sessione sintetica: allegati di sistema, strumenti differiti, uno strumento del server, due cambi di forma
  {
    const s = new Synth({ truth: TRUTH, fixed: 12000, sid: 'wire-fx' });
    s.attach('environment', [env]); s.attach('skill_listing', [skills]); s.attach('agent_listing_delta', [agents]);
    s.attach('mcp_instructions_delta', [mcp]); s.attach('deferred_tools_delta', [deferredNames]); s.attach('date', [date]);
    s.prompt('Look at the open issues and fix the first one.');
    let ids = s.call([{ tool: 'Read', input: { file_path: '/work/demo/a.js' } }]);
    s.results([{ id: ids[0], text: fake('code', 3000) }]);
    ids = s.call([{ tool: 'ToolSearch', input: { query: 'jira' } }]);
    s.results([{ id: ids[0], text: fake('en', 300) }]);
    ids = s.call([{ tool: 'mcp__jira__get', input: { q: 'X-1' } }]);
    s.results([{ id: ids[0], text: fake('json', 2000) }]);
    s.call([{ text: 'Fixed.' }]);
    const base = { titled: true, serverTool: { name: 'advisor', type: 'advisor_20260301' } };
    const A = WM.makeShape(s.fixed, { ...base, deferred: ['mcp__jira__search'] });
    const B = WM.makeShape(s.fixed, { ...base, deferred: ['mcp__jira__search', 'mcp__jira__get'] }); // un differito caricato: in coda
    const D = WM.makeShape(s.fixed, { ...base, deferred: ['mcp__jira__search', 'mcp__jira__get'], drop: ['Agent'] }); // uno vero tolto
    const wr = WM.addWire(s.lines, { shape: A, written: new Set(), systemBundle: true, shapeAt: k => (k < 2 ? A : k === 2 ? B : D) });
    // la chiamata dopo il taglio di Agent riscrive la cache: poca letta, il resto scritto
    const S0 = C.scan(writeLines(path.join(tmp, 'fx0', 'wire-fx.jsonl'), wr.lines));
    const c3 = S0.calls[3];
    for (const l of wr.lines) if (l.type === 'assistant' && l.message && l.message.id === c3.id) { const u = l.message.usage, tot = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens; u.cache_read_input_tokens = 500; u.cache_creation_input_tokens = tot - 500 - u.input_tokens; }
    const f = writeLines(path.join(tmp, 'fx', 'wire-fx.jsonl'), wr.lines);
    const w = W.open(f), S = C.scan(f), An = C.analyse(S, {});
    const detail = k => {
      const c = An.calls[k], p = An.calls[k - 1];
      const sp = w.split(c.id, { cpt: TRUTH, blocks: true });
      return { sp, fd: sp ? w.fixedDetail(c.id, sp, { prevId: p ? p.id : null, scale: 1, u: c.u, gapMs: p ? c.t - p.t : null }) : null };
    };
    const { sp, fd } = detail(0);
    const fixedKinds = sp ? [...new Set(sp.blocks.filter(b => b.cat === 'fixed').map(b => b.kind))].sort().join(',') : '';
    ok(fixedKinds === 'agent_listing_delta,deferred_tools_delta,mcp_instructions_delta,skill_listing', `parte fissa: gli elenchi del messaggio di sistema vanno nella parte fissa (${fixedKinds})`);
    ok(!!sp && sp.blocks.some(b => b.kind === 'environment' && b.cat === 'reminders') && sp.blocks.some(b => b.kind === 'date' && b.cat === 'reminders'), 'parte fissa: ambiente e data restano promemoria');
    const allTools = A.shape.tools.filter(t => !t.defer_loading).reduce((n, t) => n + JSON.stringify({ name: t.name, description: t.description, input_schema: t.input_schema }).length, 0);
    ok(!!sp && sp.fixed.toolChars === allTools && sp.fixed.deferredChars > 0, 'parte fissa: gli strumenti differiti non contano nei caratteri della parte fissa');
    ok(!!fd && fd.system.blocks.length === 3 && fd.system.blocks[2].sections.map(x => x.title).join('|') === 'Session-specific guidance|Environment|Starting other sessions' && fd.sectionsKnown, 'parte fissa: tre blocchi di sistema, le sezioni con i titoli');
    const g = fd && fd.tools.groups.find(x => x.server === 'jira');
    ok(!!g && g.tokens === 0 && g.deferred === 1 && g.tools[0].deferred && g.tools[0].tokens === 0, 'parte fissa: un server con soli strumenti differiti pesa 0');
    ok(!!fd && fd.tools.groups.some(x => !x.server && x.tools.some(t => t.name === 'advisor' && t.server)), 'parte fissa: lo strumento del server, fra quelli nativi');
    const listT = fd ? fd.listings.reduce((a, l) => a + l.tokens, 0) : -1;
    ok(!!fd && Math.abs(fd.tokens - sp.input.fixed) < 1e-6 && Math.abs(fd.system.tokens + fd.tools.tokens + listT - fd.tokens) < 1e-6, 'parte fissa: sistema + strumenti + elenchi = la parte fissa della chiamata');
    ok(!!fd && fd.change === null && detail(1).fd.sameShape && detail(1).fd.change === null, 'parte fissa: stessa forma, nessun cambio');
    const d2 = detail(2).fd;
    ok(!!d2 && d2.change && d2.change.counts.added === 1 && d2.change.added[0].name === 'get' && d2.change.added[0].server === 'jira' && d2.change.added[0].deferred && d2.change.tokens === 0 && d2.change.cache.effect === 'appended', 'parte fissa: un differito caricato si aggiunge in coda, la cache resta');
    const d3 = detail(3).fd;
    ok(!!d3 && d3.change && d3.change.counts.removed === 1 && d3.change.removed[0].name === 'Agent' && d3.change.tokens < 0 && d3.change.cache.effect === 'rewritten', 'parte fissa: uno strumento vero tolto riscrive la cache');
    const c3b = An.calls[3], sp3 = w.split(c3b.id, { cpt: TRUTH, blocks: true });
    const late = w.fixedDetail(c3b.id, sp3, { prevId: An.calls[2].id, scale: 1, u: c3b.u, gapMs: 2 * 3600 * 1000 });
    ok(late.change.cache.effect === 'expired', 'parte fissa: dopo più di un\'ora la cache era scaduta comunque');
    // nessun testo, titolo o nome resta nei riassunti tenuti in memoria (le forme hanno solo nomi e numeri)
    const kept = JSON.stringify([...w.shapeSums.values()]);
    ok(!/Session-specific|Harness/.test(kept) && !/review:|explorer:/.test(JSON.stringify([...w.sums.values()])), 'parte fissa: i titoli e i testi non restano in memoria');
    const mm = w.mcp();
    const jg = mm && mm.groups.find(x => x.server === 'jira');
    ok(!!jg && jg.perCall === 0 && jg.deferred === 2 && jg.session.tokens === 0, 'parte fissa: il costo per server MCP non conta i differiti');
    // 2.19.7: la forma già riassunta ma non più trovabile negli indici (un altro file uscito dalla cache, o letto a
    // pezzi): le sezioni si rileggono da dove la forma era, senza cercarla di nuovo
    {
      const c0 = An.calls[0], sp0 = w.split(c0.id, { cpt: TRUTH, blocks: true });
      const h = w.own.reqs.get(w.own.byCall.get(c0.id).req).shapeHash;
      const w2 = new W.Wire({ ...w.own, shapes: new Map() }, { shapeSums: w.shapeSums, sums: w.sums });
      const gone = !w2.find('shapes', h);
      const fd2 = w2.fixedDetail(c0.id, sp0, { scale: 1, u: c0.u });
      ok(gone && !!fd2 && fd2.sectionsKnown && fd2.system.blocks[2].sections.some(x => x.title === 'Environment'), 'parte fissa: le sezioni si leggono anche quando la forma non si ritrova negli indici (riassunto già fatto)');
    }
  }
}

module.exports = { run };

if (require.main === module) {
  require('./test-guard').requireTempDataDir('unit-parcel-wire');
  let failed = 0;
  run((cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failed++; });
  console.log(failed ? `\n${failed} controlli falliti` : '\nTutto a posto.');
  process.exit(failed ? 1 : 0);
}
