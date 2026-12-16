'use strict';
// Il report di sessione (2.20, P5 di docs/plans/2.20-session-report.md): la ricostruzione di una sessione di Claude Code
// in ordine di tempo, con chi ha approvato che cosa e le conseguenze, e la sua esportazione in una cartella:
//   report.json   il report in JSON canonico (chiavi in ordine, niente spazi), un evento per riga nella timeline
//   report.html   lo stesso, leggibile, senza script e senza risorse esterne; si stampa in PDF
//   report.md     lo stesso in Markdown
//   manifest.json i file di partenza (percorso relativo, dimensione, data, sha256), le opzioni, la testa della catena,
//                 lo sha256 dei tre file del report
//   VERIFY.txt    come controllarlo con poche righe di qualunque linguaggio
// La catena: hash(i) = sha256(prev(i) + canon(evento i senza hash)), con prev(0) = sha256(canon(fonti del manifest)).
// Cambiare, togliere o spostare un evento cambia tutti gli hash dopo. Nessuna firma (scelta di Max).
// Il testo: mai, se non lo si chiede all'esportazione (quattro caselle); letto in quel momento dal transcript, passato
// da scrub, tagliato a 20.000 caratteri per blocco e scritto solo nel file esportato. Niente si tiene in Platypus,
// se non la testa di ogni esportazione con l'ora e quali testi conteneva (nel registro, kind "export").

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { load: loadTimeline, isQuestion, isMessage, wasSent } = require('./timeline');
const { canon, sha256, checkSeal, userText, resultText } = require('./ledger');
const { forEachLine, isRecord } = require('./parcel/reader');
const { scrub } = require('./store/privacy');
const { INTERACTIVE_ENTRIES } = require('./compare/common');
const { tr } = require('../i18n');

const FORMAT = 'platypus-session-report-1';
const TEXT_KINDS = ['prompts', 'inputs', 'tasks', 'results'];
const MAX_TEXT = 20000;               // per blocco, come la vista dei blocchi
const MAX_REPORT_FILE = 512 * 1024 * 1024; // la verifica non legge file più grandi di così
const FILES = ['report.json', 'report.html', 'report.md'];
const ALL_FILES = FILES.concat(['manifest.json', 'VERIFY.txt']);
let VERSION = 'unknown';
try { VERSION = require('../../package.json').version || VERSION; } catch {}

const ID_OK = /^[A-Za-z0-9._:@#+-]{1,120}$/;
const jsonClean = v => JSON.parse(JSON.stringify(v === undefined ? null : v));
const cut = s => { const x = scrub(s); return x.length > MAX_TEXT ? x.slice(0, MAX_TEXT) + '…' : x; };

// lo sha256 di un file, a pezzi (un transcript può essere grande)
function fileSha(file) {
  const h = crypto.createHash('sha256'), buf = Buffer.alloc(1 << 20);
  const fd = fs.openSync(file, 'r');
  try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return h.digest('hex');
}

// i file di partenza: relativi alla cartella di Claude Code (base), con dimensione, data e sha256
function sourcesOf(files, base) {
  if (!files || !files.main) return [];
  const list = [files.main, ...(files.subs || []).map(x => x.path)];
  const out = [];
  for (const f of list) {
    try {
      const st = fs.statSync(f);
      const rel = base ? path.relative(base, f).replace(/\\/g, '/') : path.basename(f);
      out.push({ path: rel.startsWith('..') ? path.basename(f) : rel, size: st.size, mtime: Math.round(st.mtimeMs), sha256: fileSha(f) });
    } catch { /* sparito nel frattempo: non è una fonte */ }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// il nome del progetto quando lo storico non lo ha (una sessione del passato letta solo dal registro): la cartella,
// dalla sessione nell'ufficio o dalle prime righe del transcript, come fa l'archivio
function folderName(files) {
  let cwd = files && files.cwd ? String(files.cwd) : '';
  if (!cwd && files && files.main) {
    try {
      const fd = fs.openSync(files.main, 'r');
      try {
        const buf = Buffer.alloc(65536), n = fs.readSync(fd, buf, 0, buf.length, 0);
        for (const line of buf.toString('utf8', 0, n).split('\n').slice(0, 50)) {
          let o = null;
          try { o = JSON.parse(line); } catch { continue; }
          if (o && typeof o.cwd === 'string' && o.cwd) { cwd = o.cwd; break; }
        }
      } finally { fs.closeSync(fd); }
    } catch {}
  }
  return cwd ? path.posix.basename(cwd.replace(/\\/g, '/').replace(/\/+$/, '')).slice(0, 200) || null : null;
}

// ---------------------------------------------------------------- il testo, solo se chiesto
// Le stesse chiavi degli eventi della timeline (ledger.js, extract): p:<uuid> una richiesta, <tool_use_id> un'azione.
// Le risposte dell'agente non sono eventi del registro: con "richieste e risposte" diventano righe "reply".
function readTexts(sid, files, kinds) {
  const want = new Set(kinds), by = new Map(), replies = [];
  if (!files || !files.main || !want.size) return { by, replies };
  const put = (id, k, v) => { if (!v || !String(v).trim()) return; const o = by.get(id) || {}; o[k] = cut(v); by.set(id, o); };
  const list = [{ aid: 'main', file: files.main }, ...(files.subs || []).map(x => ({ aid: x.aid, file: x.path }))];
  for (const it of list) {
    const pre = `${sid}:${it.aid}:`, tasks = new Set();
    let n = 0;
    try {
      forEachLine(it.file, (j, at) => {
        if (!isRecord(j)) return;
        const c = j.message && j.message.content, t = Date.parse(j.timestamp) || 0;
        const uuid = typeof j.uuid === 'string' && ID_OK.test(j.uuid) ? j.uuid : 'o' + at;
        if (j.type === 'assistant' && Array.isArray(c) && !j.isApiErrorMessage) {
          for (const b of c) {
            if (!b) continue;
            if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() && want.has('prompts')) replies.push({ id: `${pre}r:${uuid}:${n++}`, t, seq: at, agent: it.aid, text: cut(b.text) });
            if (b.type === 'tool_use' && typeof b.id === 'string') {
              const task = /^(Agent|Task)$/.test(String(b.name));
              if (task) tasks.add(b.id);
              if (want.has(task ? 'tasks' : 'inputs')) put(pre + b.id, 'input', JSON.stringify(b.input === undefined ? null : b.input, null, 1));
            }
          }
        } else if (j.type === 'user') {
          const results = Array.isArray(c) ? c.filter(b => b && b.type === 'tool_result' && typeof b.tool_use_id === 'string') : [];
          if (results.length) {
            for (const b of results) if (want.has(tasks.has(b.tool_use_id) ? 'tasks' : 'results')) put(pre + b.tool_use_id, 'result', resultText(b));
            return;
          }
          if (j.isMeta || j.isCompactSummary || j.isVisibleInTranscriptOnly) return;
          // il compito di un sottoagente è la sua prima richiesta: "compiti dei sottoagenti"; il resto, "richieste"
          const said = userText(c);
          if (/^\[Request interrupted/.test(said.trimStart())) return; // un'interruzione, non una richiesta
          if (want.has(it.aid === 'main' ? 'prompts' : 'tasks')) put(pre + 'p:' + uuid, 'text', said);
        } else if (j.type === 'attachment' && isRecord(j.attachment) && j.attachment.type === 'queued_command' && want.has('prompts')) {
          const a = j.attachment;
          put(pre + 'p:' + uuid, 'text', typeof a.prompt === 'string' ? a.prompt : userText(a.content));
        }
      }, { maxFile: Infinity });
    } catch { /* un file che non si legge: niente testo da lì */ }
  }
  return { by, replies };
}

// ---------------------------------------------------------------- dalla timeline al report
const MACHINE = new Set(['rule', 'mode', 'classifier', 'hook', 'config', 'safety-check', 'unknown']);
const pickRow = (r, keys) => { const o = {}; for (const k of keys) if (r[k] !== undefined && r[k] !== null && r[k] !== '') o[k] = r[k]; return o; };

function actorOf(r) {
  if (r.kind === 'platypus') return 'platypus';
  if (r.kind === 'prompt') return r.origin === 'human' ? 'human' : r.origin === 'lead' ? 'lead' : r.origin || 'unknown';
  if (r.kind === 'interruption') return r.shutdown ? 'claude-code' : 'human';
  if (r.kind === 'office') return 'human';
  if (r.kind === 'reply' || r.kind === 'action') return r.agent || 'main';
  return 'claude-code';
}
function whatOf(r) {
  if (r.kind === 'action') return [r.tool, r.cmd || r.target].filter(Boolean).join(' ');
  if (r.kind === 'mode') return r.mode || '';
  if (r.kind === 'compaction') return [r.trigger, r.pre && r.post ? `${r.pre} → ${r.post}` : ''].filter(Boolean).join(' ');
  if (r.kind === 'checkpoint') return [r.file, r.version !== undefined ? 'v' + r.version : ''].filter(Boolean).join(' ');
  if (r.kind === 'denials') return `${r.total || 0} (${r.consecutive || 0})`;
  if (r.kind === 'session') return [r.entry, r.cc].filter(Boolean).join(' ');
  if (r.kind === 'platypus') return r.feature || '';
  if (r.kind === 'office') return [r.tool, r.office && r.office.answer].filter(Boolean).join(' ');
  return '';
}
const EVENT_KEYS = ['id', 't', 'at', 'agent', 'kind', 'tool', 'act', 'target', 'cmd', 'result', 'approvedBy', 'refusedBy', 'via', 'office', 'rule', 'ruleSure', 'ruleNote', 'category', 'denial', 'consequence', 'consequenceWhy', 'undo', 'damage', 'risk', 'source', 'origin', 'mode', 'child', 'agentType', 'trigger', 'pre', 'post', 'file', 'version', 'backup', 'total', 'consecutive', 'cc', 'entry', 'feature', 'featureMode', 'outcome', 'note', 'about', 'shutdown', 'mcpWrite', 'sandboxed', 'level', 'riskIds', 'effect'];

// make(sid, { files, store, base, options: { text: { prompts, inputs, tasks, results } }, now, title, demo })
//   → il report (un oggetto), o null se la sessione non c'è né nel transcript né nel registro
function make(sid, { files = null, store = null, base = '', options = {}, now = Date.now(), title = null, demo = false } = {}) {
  if (typeof sid !== 'string' || !ID_OK.test(sid)) return null;
  const T = loadTimeline(sid, { files, store });
  if (T.from === 'none') return null;
  const coll = n => { try { return store ? store.collection(n) : null; } catch { return null; } };
  const kinds = TEXT_KINDS.filter(k => options && options.text && options.text[k] === true);
  const texts = kinds.length && T.from === 'transcript' ? readTexts(sid, files, kinds) : { by: new Map(), replies: [] };
  const rows = T.rows;
  const actions = rows.filter(r => r.kind === 'action');
  const ledgerDocs = coll('ledger') ? coll('ledger').find({ session: sid }) : [];
  const sess = coll('sessions') ? coll('sessions').get(sid) : null;
  const projectKey = (ledgerDocs.find(d => d.project) || {}).project || (sess && sess.project) || null;
  const proj = projectKey && coll('projects') ? coll('projects').get(projectKey) : null;
  const seal = ledgerDocs.length ? checkSeal(ledgerDocs, sid) : { state: 'unsealed' };
  const uniq = xs => [...new Set(xs.filter(Boolean))];
  const ts = rows.map(r => r.t).filter(Boolean).concat(rows.map(r => r.at).filter(Boolean));
  const start = ts.length ? Math.min(...ts) : null, end = ts.length ? Math.max(...ts) : null;
  const officeSeen = rows.some(r => r.office) || rows.some(r => r.kind === 'office');

  // la timeline: gli eventi del registro, più le risposte dell'agente se si è chiesto il testo
  const events = rows.map(r => {
    const e = pickRow(r, EVENT_KEYS);
    e.actor = actorOf(r);
    e.what = whatOf(r);
    if (r.kind === 'platypus' && !wasSent(r)) e.unsent = true; // in ombra o arrivato tardi: preparato e mai mandato
    if (r.sha) e.textSha256 = r.sha;
    const tx = texts.by.get(r.id);
    if (tx) e.text = tx;
    return e;
  });
  for (const rp of texts.replies) events.push({ id: rp.id, t: rp.t, seq: rp.seq, agent: rp.agent, kind: 'reply', actor: rp.agent, what: '', textSha256: sha256(rp.text), text: { reply: rp.text } });
  events.sort((a, b) => (a.t || 0) - (b.t || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const brief = r => pickRow({ ...r, what: whatOf(r) }, ['id', 't', 'agent', 'what', 'approvedBy', 'refusedBy', 'via', 'consequence', 'result']);
  const counts = T.counts;
  const byReason = {}, byClass = {};
  for (const r of actions) {
    if (!r.approvedBy || !MACHINE.has(r.approvedBy)) continue;
    byReason[r.approvedBy] = (byReason[r.approvedBy] || 0) + 1;
    const c = (byClass[r.approvedBy] = byClass[r.approvedBy] || {});
    c[r.consequence || 'unknown'] = (c[r.consequence || 'unknown'] || 0) + 1;
  }
  const lastDenials = rows.filter(r => r.kind === 'denials').pop();
  const turns = {};
  for (const r of rows) if (r.kind === 'prompt') turns[r.origin || 'unknown'] = (turns[r.origin || 'unknown'] || 0) + 1;
  const agents = uniq(rows.map(r => r.agent)).filter(a => a !== 'main');

  const report = {
    format: FORMAT,
    cover: {
      session: sid, title: title || null, project: proj && proj.name ? proj.name : folderName(files), demo: !!demo,
      kind: uniq(rows.filter(r => r.kind === 'session').map(r => r.entry))[0] || null,
      claudeCode: uniq(rows.filter(r => r.kind === 'session').map(r => r.cc)),
      modes: uniq(rows.filter(r => r.kind === 'mode').map(r => r.mode)),
      models: uniq([sess && sess.model]),
      start, end, duration: start && end ? end - start : null,
      platypus: VERSION, made: now,
      coverage: { from: T.from, transcript: T.from === 'transcript', office: officeSeen, rules: T.rules.length > 0, sealed: seal.state, text: kinds },
    },
    summary: {
      prompts: counts.prompts, actions: counts.actions, errors: counts.errors, approved: counts.approved, refused: counts.refused,
      fastOffice: counts.fastOffice, standingRules: counts.standingRules, interruptions: counts.interruptions, compactions: counts.compactions,
      consequences: counts.consequences, irreversible: counts.consequences.irreversible || 0, damage: counts.damage, subagents: agents.length,
      platypus: counts.platypus, questions: counts.questions, tokens: sess && Number.isFinite(sess.tokens) ? sess.tokens : null, cost: sess && Number.isFinite(sess.cost) ? sess.cost : null,
    },
    oversight: {
      asked: actions.filter(r => /^human/.test(r.approvedBy || '') || r.refusedBy === 'human' || r.office).map(r => ({ ...brief(r), ...(r.office ? { office: r.office.answer } : {}) })),
      standingRules: actions.filter(r => r.approvedBy === 'human-always').map(brief),
      withoutAsking: { byReason, byClass },
      irreversibleWithoutAsking: actions.filter(r => r.approvedBy && MACHINE.has(r.approvedBy) && r.consequence === 'irreversible').map(brief),
      refusedByMachine: actions.filter(r => r.refusedBy && r.refusedBy !== 'human').map(r => pickRow({ ...brief(r), category: r.category, denial: r.denial }, ['id', 't', 'agent', 'what', 'refusedBy', 'category', 'denial'])),
      denials: lastDenials ? { total: lastDenials.total || 0, consecutive: lastDenials.consecutive || 0 } : null,
      stops: rows.filter(r => r.kind === 'interruption').map(r => pickRow(r, ['id', 't', 'agent', 'shutdown'])),
      turns,
      // le domande dell'interruzione, per la persona, e a parte i messaggi agli agenti (R22-BOOK-1)
      questions: rows.filter(isQuestion).map(r => pickRow(r, ['id', 't', 'agent', 'note', 'about'])),
      platypus: rows.filter(isMessage).map(r => pickRow(r, ['id', 't', 'agent', 'feature', 'featureMode', 'event', 'note', 'about', 'outcome'])),
    },
    consequences: {
      byClass: counts.consequences,
      irreversible: actions.filter(r => r.consequence === 'irreversible').map(r => ({ ...brief(r), why: r.consequenceWhy || null })),
      damage: actions.filter(r => r.damage).map(brief),
      files: uniq(actions.filter(r => r.act === 'edit' && r.result !== 'denied' && r.target).map(r => r.target)).sort(),
      git: actions.filter(r => /^git( |$)/.test(r.cmd || '') && r.result !== 'denied').map(brief),
      external: actions.filter(r => r.result !== 'denied' && (r.effect === 'remote' || r.act === 'web' || (/^mcp__/.test(r.tool || '') && r.consequence !== 'none'))).map(brief),
    },
    delegation: actions.filter(r => r.child || r.act === 'delegate').map(r => pickRow({ agent: r.child, type: r.agentType, by: r.agent, spawned: r.t, returned: r.at, result: r.result, id: r.id }, ['agent', 'type', 'by', 'spawned', 'returned', 'result', 'id'])),
    model: { compactions: rows.filter(r => r.kind === 'compaction').map(r => pickRow(r, ['t', 'agent', 'trigger', 'pre', 'post'])) },
    errors: actions.filter(r => r.result === 'error').map(brief),
    rules: T.rules,
    limits: limitsOf({ T, rows, actions, officeSeen, seal, kinds, demo }),
    timeline: events,
  };
  return jsonClean(report);
}

// i limiti di questo report, scritti per questo report
function limitsOf({ T, rows = [], actions, officeSeen, seal, kinds, demo }) {
  const out = [];
  if (demo) out.push(tr('È una sessione della demo: niente di questo è successo davvero.'));
  if (T.from === 'ledger') out.push(tr('Il transcript non c\'è più: il report viene dal registro di Platypus, senza testo e senza quello che il registro non tiene.'));
  // il registro tiene la lettura di quando la riga è stata letta, e non si riscrive (il sigillo resta): prima della
  // correzione i turni scritti da te nell'app desktop o in un IDE vi stanno come "sdk". Oggi su una sessione così "sdk"
  // nel transcript principale non viene più fuori (ledger.js, deskOrigin)
  const deskOld = T.from === 'ledger' && rows.some(r => r.kind === 'session' && INTERACTIVE_ENTRIES.has(r.entry))
    ? rows.filter(r => r.kind === 'prompt' && r.agent === 'main' && r.origin === 'sdk').length : 0;
  if (deskOld) out.push(tr('Il registro ha letto questa sessione dell\'app desktop o di un IDE con una versione di Platypus che segnava come "sdk" i turni scritti da te: {n} turni "sdk" sono probabilmente tuoi. Il registro non si riscrive, per non rompere il sigillo.', { n: deskOld }));
  const derived = actions.filter(a => a.source && a.source.approval === 'derived').length;
  if (derived) out.push(tr('Per {n} azioni Claude Code non ha scritto chi le ha approvate (una versione più vecchia): l\'approvazione è dedotta dal risultato.', { n: derived }));
  if (!officeSeen) out.push(tr('Nessuna risposta dall\'ufficio di Platypus: gli hook non c\'erano o Platypus era chiuso, e il tempo di risposta non si conosce.'));
  if (!T.rules.length) out.push(tr('Le regole dei permessi in vigore non sono registrate per questa sessione: la regola che ha approvato un\'azione non si può indicare.'));
  out.push(tr('Le conseguenze sono stime: Platypus riconosce gli schemi che conosce e dice "unknown" per il resto.'));
  if (seal.state === 'changed') out.push(tr('Il registro di questa sessione è cambiato dopo il suo sigillo.'));
  else if (seal.state === 'unsealed') out.push(tr('Il registro di questa sessione non è ancora sigillato (la sessione è aperta, o appena finita).'));
  if (!kinds.length) out.push(tr('Senza testo: di ogni testo c\'è solo lo sha256.'));
  else if (!kinds.includes('results')) out.push(tr('I risultati degli strumenti non sono inclusi.'));
  out.push(tr('Platypus non vede le sessioni nel cloud né la chat di claude.ai.'));
  return out;
}

// ---------------------------------------------------------------- la catena e il JSON
// prev(0) = sha256(canon(fonti)); hash(i) = sha256(prev(i) + canon(evento i con prev, senza hash))
function chain(events, sources) {
  let prev = sha256(canon(jsonClean(sources || [])));
  const out = [];
  for (const e of events) {
    const x = jsonClean(e);
    delete x.hash;
    x.prev = prev;
    x.hash = sha256(prev + canon(x));
    prev = x.hash;
    out.push(x);
  }
  return { events: out, head: prev };
}

// il report in JSON canonico, una chiave di primo livello per riga e un evento per riga nella timeline
function toJson(report) {
  const keys = Object.keys(report).sort();
  const parts = keys.map(k => JSON.stringify(k) + ':' + (k === 'timeline' ? '[\n' + report.timeline.map(e => canon(e)).join(',\n') + '\n]' : canon(report[k])));
  return '{\n' + parts.join(',\n') + '\n}\n';
}

// ---------------------------------------------------------------- HTML e Markdown
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = t => (Number.isFinite(t) && t > 0 ? new Date(t).toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z') : '');
const dur = ms => { if (!Number.isFinite(ms)) return ''; const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const kv = o => Object.entries(o || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
const answerOf = e => (e.approvedBy ? e.approvedBy + (e.via ? ' (' + e.via + ')' : '') : e.refusedBy ? tr('rifiutata da') + ' ' + e.refusedBy : '');

function sectionsOf(report) {
  const c = report.cover, s = report.summary, o = report.oversight, q = report.consequences;
  const list = rows => rows.map(r => [when(r.t), r.agent || '', r.what || '', answerOf(r), r.consequence || '']);
  return [
    { title: tr('Copertina'), pairs: [
      [tr('Sessione'), c.session + (c.demo ? ' (demo)' : '')], [tr('Titolo'), c.title || ''], [tr('Progetto'), c.project || ''], [tr('Da dove'), c.kind || ''],
      [tr('Claude Code'), c.claudeCode.join(', ')], [tr('Modalità dei permessi'), c.modes.join(', ')], [tr('Modelli'), c.models.join(', ')],
      [tr('Inizio'), when(c.start)], [tr('Fine'), when(c.end)], [tr('Durata'), dur(c.duration)],
      [tr('Fatto da'), 'Platypus ' + c.platypus], [tr('Fatto il'), when(c.made)],
      [tr('Fonte'), c.coverage.from], [tr('Ufficio'), c.coverage.office ? tr('sì') : tr('no')], [tr('Regole registrate'), c.coverage.rules ? tr('sì') : tr('no')],
      [tr('Sigillo del registro'), c.coverage.sealed], [tr('Testo incluso'), c.coverage.text.length ? c.coverage.text.join(', ') : tr('nessuno')],
    ], note: tr('Platypus osserva le sessioni di Claude Code su questo computer. Questo report ricostruisce che cosa è successo; non serve a giudicare il lavoro di una persona.') },
    { title: tr('Riepilogo'), pairs: [
      [tr('Richieste'), s.prompts], [tr('Azioni'), s.actions], [tr('Errori'), s.errors], [tr('Approvate da'), kv(s.approved)], [tr('Rifiutate da'), kv(s.refused)],
      [tr('Approvazioni dall\'ufficio in meno di 1 s'), s.fastOffice], [tr('Regole permanenti aggiunte'), s.standingRules], [tr('Interruzioni'), s.interruptions],
      [tr('Compattazioni'), s.compactions], [tr('Conseguenze'), kv(s.consequences)], [tr('Irreversibili'), s.irreversible], [tr('Danni visti dopo'), s.damage],
      [tr('Sottoagenti'), s.subagents], [tr('Messaggi di Platypus agli agenti'), s.platypus], [tr('Domande dell\'interruzione a una persona'), s.questions], [tr('Token'), s.tokens === null ? '' : s.tokens], [tr('Costo indicativo'), s.cost === null ? '' : '$' + s.cost],
    ] },
    { title: tr('Supervisione umana'), tables: [
      { title: tr('Chiesto a una persona'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Conseguenza')], rows: list(o.asked) },
      { title: tr('Regole permanenti aggiunte'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Conseguenza')], rows: list(o.standingRules) },
      { title: tr('Irreversibili approvate senza chiedere'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Conseguenza')], rows: list(o.irreversibleWithoutAsking) },
      { title: tr('Rifiutate dalla macchina'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Da chi'), tr('Categoria')], rows: o.refusedByMachine.map(r => [when(r.t), r.agent || '', r.what || '', r.refusedBy || '', r.category || r.denial || '']) },
      { title: tr('Domande dell\'interruzione a una persona'), head: [tr('Quando'), tr('Agente'), tr('Messaggio'), tr('Di che cosa')], rows: o.questions.map(r => [when(r.t), r.agent || '', r.note || '', r.about || '']) },
      { title: tr('Messaggi di Platypus agli agenti'), head: [tr('Quando'), tr('Agente'), tr('Funzione'), tr('Messaggio'), tr('Di che cosa')], rows: o.platypus.map(r => [when(r.t), r.agent || '', r.feature || '', r.note || '', r.about || '']) },
    ], pairs: [[tr('Approvate senza chiedere'), kv(o.withoutAsking.byReason)], [tr('Chi ha cominciato i turni'), kv(o.turns)], [tr('Interruzioni'), o.stops.length], [tr('Rifiuti contati da Claude Code'), o.denials ? `${o.denials.total} (${o.denials.consecutive})` : '']] },
    { title: tr('Conseguenze'), pairs: [[tr('Per classe'), kv(q.byClass)], [tr('File modificati'), q.files.join(', ')]], tables: [
      { title: tr('Irreversibili'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Perché')], rows: q.irreversible.map(r => [when(r.t), r.agent || '', r.what || '', answerOf(r), r.why || '']) },
      { title: tr('Danni visti dopo'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Conseguenza')], rows: list(q.damage) },
      { title: tr('Git'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Conseguenza')], rows: list(q.git) },
      { title: tr('Effetti esterni'), head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Conseguenza')], rows: list(q.external) },
    ], note: tr('Ogni classe è una stima.') },
    { title: tr('Deleghe'), tables: [{ head: [tr('Agente'), tr('Tipo'), tr('Da'), tr('Partito'), tr('Tornato'), tr('Risultato')], rows: report.delegation.map(d => [d.agent || '', d.type || '', d.by || '', when(d.spawned), when(d.returned), d.result || '']) }] },
    { title: tr('Che cosa ha ricevuto il modello'), tables: [{ title: tr('Compattazioni'), head: [tr('Quando'), tr('Agente'), tr('Come'), tr('Token prima'), tr('Token dopo')], rows: report.model.compactions.map(m => [when(m.t), m.agent || '', m.trigger || '', m.pre || '', m.post || '']) }] },
    { title: tr('Errori'), tables: [{ head: [tr('Quando'), tr('Agente'), tr('Che cosa'), tr('Risposta'), tr('Conseguenza')], rows: list(report.errors) }] },
    { title: tr('Limiti di questo report'), items: report.limits },
  ];
}

const timelineRows = report => report.timeline.map(e => [when(e.t), e.actor || '', e.kind || '', (e.what || '') + (e.unsent ? ' (' + tr('non mandato') + ')' : ''), answerOf(e), e.result || '', e.consequence ? e.consequence + (e.consequenceWhy ? ' (' + e.consequenceWhy + ')' : '') : '', (e.hash || '').slice(0, 12)]);
const timelineHead = () => [tr('Quando'), tr('Chi'), tr('Evento'), tr('Che cosa'), tr('Approvazione'), tr('Risultato'), tr('Conseguenza'), 'hash'];

function toHtml(report) {
  const table = (head, rows) => rows.length ? `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p class="none">${esc(tr('nessuno'))}</p>`;
  const sec = s => `<section><h2>${esc(s.title)}</h2>` +
    (s.pairs ? `<dl>${s.pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '') +
    (s.tables || []).map(t => (t.title ? `<h3>${esc(t.title)}</h3>` : '') + table(t.head, t.rows)).join('') +
    (s.items ? `<ul>${s.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '') +
    (s.note ? `<p class="note">${esc(s.note)}</p>` : '') + '</section>';
  const texts = report.timeline.filter(e => e.text).map(e => `<details><summary>${esc(when(e.t))} · ${esc(e.actor)} · ${esc(e.kind)} ${esc(e.what || '')}</summary>${Object.entries(e.text).map(([k, v]) => `<h4>${esc(k)}</h4><pre>${esc(v)}</pre>`).join('')}</details>`).join('');
  return '<!DOCTYPE html>\n<html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    `<title>${esc(tr('Report di sessione'))} ${esc(report.cover.session)}</title>` +
    '<style>body{font:14px/1.45 system-ui,sans-serif;margin:2em auto;max-width:1100px;padding:0 1em;color:#1d1d1f}h1{font-size:1.5em}h2{border-bottom:1px solid #ccc;margin-top:2em}' +
    'dl{display:grid;grid-template-columns:max-content 1fr;gap:.2em 1em}dt{color:#555}dd{margin:0}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #ddd;padding:3px 5px;text-align:left;vertical-align:top}' +
    'th{background:#f3f3f3}.note,.none{color:#555}pre{white-space:pre-wrap;word-break:break-word;background:#f7f7f7;padding:.5em}@media print{details{display:block}}</style></head><body>' +
    `<h1>${esc(tr('Report di sessione'))}</h1>` +
    sectionsOf(report).map(sec).join('') +
    `<section><h2>${esc(tr('Timeline'))}</h2>${table(timelineHead(), timelineRows(report))}</section>` +
    (texts ? `<section><h2>${esc(tr('Testi'))}</h2>${texts}</section>` : '') +
    `<section><h2>${esc(tr('Integrità'))}</h2><dl><dt>${esc(tr('Testa della catena'))}</dt><dd><code>${esc(report.head)}</code></dd></dl><p class="note">${esc(tr('Come controllarlo: VERIFY.txt nella stessa cartella.'))}</p></section>` +
    '</body></html>\n';
}

function toMd(report) {
  const cell = v => String(v === undefined || v === null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const table = (head, rows) => rows.length ? `| ${head.map(cell).join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map(r => `| ${r.map(cell).join(' | ')} |`).join('\n')}\n` : `_${tr('nessuno')}_\n`;
  const sec = s => `## ${s.title}\n\n` +
    (s.pairs ? s.pairs.map(([k, v]) => `- **${cell(k)}**: ${cell(v)}`).join('\n') + '\n\n' : '') +
    (s.tables || []).map(t => (t.title ? `### ${t.title}\n\n` : '') + table(t.head, t.rows) + '\n').join('') +
    (s.items ? s.items.map(i => `- ${cell(i)}`).join('\n') + '\n\n' : '') +
    (s.note ? `_${cell(s.note)}_\n\n` : '');
  const fence = v => { let f = '```'; while (String(v).includes(f)) f += '`'; return `${f}text\n${v}\n${f}\n`; };
  const texts = report.timeline.filter(e => e.text).map(e => `#### ${cell(when(e.t))} · ${cell(e.actor)} · ${cell(e.kind)} ${cell(e.what || '')}\n\n` + Object.entries(e.text).map(([k, v]) => `${k}:\n\n${fence(v)}`).join('\n')).join('\n');
  return `# ${tr('Report di sessione')}\n\n` + sectionsOf(report).map(sec).join('') +
    `## ${tr('Timeline')}\n\n` + table(timelineHead(), timelineRows(report)) + '\n' +
    (texts ? `## ${tr('Testi')}\n\n${texts}\n` : '') +
    `## ${tr('Integrità')}\n\n- **${tr('Testa della catena')}**: \`${report.head}\`\n\n_${tr('Come controllarlo: VERIFY.txt nella stessa cartella.')}_\n`;
}

function verifyText() {
  return [
    tr('Come controllare questo report di Platypus'),
    '',
    tr('1. Lo sha256 di report.json, report.html e report.md deve essere quello scritto in manifest.json, sotto "files".'),
    tr('2. La catena: prev(0) = sha256 del JSON canonico (chiavi in ordine, niente spazi) di "sources" in manifest.json; per ogni evento della timeline di report.json, nell\'ordine, "prev" deve essere l\'hash di quello prima, e "hash" = sha256(prev + JSON canonico dell\'evento senza "hash").'),
    tr('3. L\'hash dell\'ultimo evento è la testa: deve essere uguale a "head" in report.json e in manifest.json, e a quella che Platypus ha tenuto per questa esportazione.'),
    tr('4. Finché i transcript esistono, il loro sha256 si può confrontare con "sources" in manifest.json.'),
    '',
    tr('In Python:'),
    '',
    'import hashlib, json',
    'c = lambda v: json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)',
    'h = lambda s: hashlib.sha256(s.encode("utf-8")).hexdigest()',
    'm = json.load(open("manifest.json", encoding="utf-8")); r = json.load(open("report.json", encoding="utf-8"))',
    'for f, s in m["files"].items(): assert hashlib.sha256(open(f, "rb").read()).hexdigest() == s, f',
    'prev = h(c(m["sources"]))',
    'for e in r["timeline"]:',
    '    x = {k: v for k, v in e.items() if k != "hash"}',
    '    assert x["prev"] == prev and h(prev + c(x)) == e["hash"], e["id"]',
    '    prev = e["hash"]',
    'assert prev == r["head"] == m["head"]',
    'print("ok", prev)',
    '',
    tr('Il JSON canonico di Platypus scrive i caratteri non ASCII così come sono (ensure_ascii=False) e i numeri come JavaScript.'),
    '',
  ].join('\n');
}

// ---------------------------------------------------------------- esportare e controllare
// render(report, { files, base }) → { files: { nome: testo }, head, sources }: tutto quello che va nella cartella
function render(report, { files = null, base = '' } = {}) {
  const sources = sourcesOf(files, base);
  const { events, head } = chain(report.timeline, sources);
  const full = { ...report, timeline: events, head };
  const out = { 'report.json': toJson(full), 'report.html': toHtml(full), 'report.md': toMd(full) };
  const manifest = {
    format: FORMAT, platypus: VERSION, made: report.cover.made, session: report.cover.session,
    options: { text: report.cover.coverage.text }, sources, head,
    files: Object.fromEntries(FILES.map(f => [f, sha256(out[f])])),
  };
  out['manifest.json'] = canon(manifest) + '\n';
  out['VERIFY.txt'] = verifyText();
  return { files: out, head, sources };
}

const slug = s => String(s || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'session';
// la cartella: quella data (che non deve avere già un report) o ~/Downloads/platypus-report-<progetto>-<sessione>-<data>
function exportTo(report, { dir = '', files = null, base = '', home = os.homedir() } = {}) {
  const r = render(report, { files, base });
  let target = dir;
  if (!target) {
    const d = new Date(report.cover.made), p = n => String(n).padStart(2, '0');
    const name = `platypus-report-${slug(report.cover.project)}-${slug(report.cover.session).slice(0, 8)}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
    const root = path.join(home, 'Downloads', name);
    target = root;
    for (let i = 2; fs.existsSync(target); i++) target = `${root}-${i}`;
  }
  if (ALL_FILES.some(f => fs.existsSync(path.join(target, f)))) throw new Error(tr('in quella cartella c\'è già un report: scegline un\'altra, o lascia il campo vuoto'));
  fs.mkdirSync(target, { recursive: true });
  for (const f of ALL_FILES) fs.writeFileSync(path.join(target, f), r.files[f], { encoding: 'utf8', flag: 'wx' });
  return { dir: target, head: r.head, files: ALL_FILES.slice() };
}

// controlla una cartella esportata. known(head) → { t } | null: se Platypus ha tenuto quella testa;
// base: la cartella di Claude Code, per confrontare i transcript se ci sono ancora
function verify(dir, { known = null, base = '' } = {}) {
  const checks = [];
  const add = (name, ok, detail = '') => { checks.push({ name, ok, detail }); return ok; };
  const read = f => {
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (!st.isFile() || st.size > MAX_REPORT_FILE) throw new Error('size');
    return fs.readFileSync(p);
  };
  let manifest = null, report = null;
  try { manifest = JSON.parse(read('manifest.json').toString('utf8')); } catch { add('manifest', false, tr('manifest.json manca o non si legge')); return { ok: false, checks }; }
  if (!isRecord(manifest) || manifest.format !== FORMAT || !isRecord(manifest.files)) { add('manifest', false, tr('manifest.json non è di un report di Platypus')); return { ok: false, checks }; }
  add('manifest', true);
  for (const f of FILES) {
    let got = null;
    try { got = crypto.createHash('sha256').update(read(f)).digest('hex'); } catch {}
    add(f, got !== null && got === manifest.files[f], got === null ? tr('manca') : got === manifest.files[f] ? '' : tr('cambiato'));
  }
  try { report = JSON.parse(read('report.json').toString('utf8')); } catch { add('chain', false, tr('report.json non si legge')); return { ok: false, checks, head: manifest.head }; }
  const tl = Array.isArray(report.timeline) ? report.timeline : [];
  let prev = sha256(canon(jsonClean(manifest.sources || []))), bad = -1;
  for (let i = 0; i < tl.length; i++) {
    const e = tl[i];
    const x = isRecord(e) ? { ...e } : {};
    delete x.hash;
    if (x.prev !== prev || sha256(prev + canon(x)) !== e.hash) { bad = i; break; }
    prev = e.hash;
  }
  add('chain', bad < 0, bad < 0 ? '' : tr('la catena si rompe all\'evento {n}', { n: bad + 1 }));
  add('head', bad < 0 && prev === report.head && prev === manifest.head, prev === manifest.head ? '' : tr('la testa non è quella del manifest'));
  let platypus = null;
  if (typeof known === 'function') {
    try { platypus = known(manifest.head) || null; } catch {}
    add('platypus', !!platypus, platypus ? '' : tr('Platypus non ha questa testa tra le sue esportazioni'));
  }
  // i transcript: se ci sono ancora, sono gli stessi?
  const sources = [];
  if (base) for (const s of Array.isArray(manifest.sources) ? manifest.sources : []) {
    const f = path.join(base, String(s.path || ''));
    if (!path.resolve(f).startsWith(path.resolve(base))) continue;
    let state = 'missing';
    try { const st = fs.statSync(f); state = st.size === s.size && fileSha(f) === s.sha256 ? 'same' : st.size > s.size ? 'grown' : 'changed'; } catch {}
    sources.push({ path: s.path, state });
  }
  const ok = checks.every(c => c.ok);
  return { ok, checks, head: manifest.head, session: manifest.session, made: manifest.made, exported: platypus, sources };
}

module.exports = { make, render, exportTo, verify, chain, toJson, toHtml, toMd, sourcesOf, readTexts, FORMAT, TEXT_KINDS, FILES, ALL_FILES, VERSION };
