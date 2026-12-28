'use strict';
// La timeline del report di sessione (2.20, P2 di docs/plans/2.20-session-report.md): gli eventi di una sessione in
// ordine, con chi ha approvato o rifiutato ogni azione, com'è finita e come lo si sa (misurato, derivato, stimato).
//
// build() è una funzione pura: riceve gli eventi della sessione (quelli di ledger.js, letti adesso dal transcript o
// presi dalla collezione `ledger` quando il transcript non c'è più) e quello che sta solo nello storico (le risposte
// dell'ufficio e le regole in vigore, dal registro; i messaggi di Platypus agli agenti, da `feedback`; le azioni
// rischiose, da `risks`). load() li raccoglie per una sessione.
//
// Chi ha approvato (approvedBy) o rifiutato (refusedBy) un'azione:
//   - misurato, da permissionDecision di Claude Code: human-once, human-session, human-always (una persona; "always"
//     aggiunge una regola che resta), rule, mode, classifier (l'auto mode), hook, safety-check, config;
//   - derivato, per un Claude Code senza quel campo: un rifiuto con il testo fisso di Claude Code è di una persona, un
//     risultato vuol dire che è partita (chi l'ha permesso: unknown);
//   - via: 'office' quando la risposta è passata dall'ufficio (stessa impronta dell'input: misurato), con il tempo di
//     risposta; una richiesta tenuta dall'ufficio e risolta nel terminale è 'elsewhere' (derivato: stesso strumento,
//     nello stesso momento). Claude Code la scrive come "hook": con una risposta dell'ufficio che dice lo stesso e la stessa impronta, human;
//   - la regola: quella delle regole in vigore che copre l'azione (derivato; "probable" se più d'una, o se le regole sono
//     state viste solo dopo).
// La conseguenza (consequence, stimata): una delle cinque classi di risk.js (consequenceOf), dal rischio che il registro
// ha letto nella chiamata, dall'effetto del comando, dai checkpoint dei file di Claude Code e da mcpCallNotReadOnly.
// Un danno visto dopo (le cicatrici, risks.outcome) resta segnato sull'azione.

const fs = require('fs');
const { forEachLine } = require('./parcel/reader');
const { extract } = require('./ledger');
const { consequenceOf } = require('./risk');

const NEAR_MS = 2000; // una risposta dell'ufficio senza impronta vale per la stessa azione se arriva entro così dalla chiamata
const MAX_ROWS = 20000;

// ---------------------------------------------------------------- chi ha approvato
function approvalOf(d) {
  const out = { approvedBy: null, refusedBy: null, source: null };
  if (d.decision === 'accept' || d.decision === 'reject') {
    let who;
    if (d.by === 'user_temporary') who = d.decision === 'reject' ? 'human' : d.scope === 'session' ? 'human-session' : 'human-once';
    else if (d.by === 'user_permanent') who = d.decision === 'reject' ? 'human' : 'human-always';
    // un No nel terminale, o la domanda chiusa (Esc), come li scrive Claude Code (R22-PERM-2)
    // senza terminale (-p) anche una regola può scriverlo: decide il tipo di rifiuto, se c'è
    else if ((d.by === 'user_reject' || d.by === 'user_abort') && d.decision === 'reject' && (d.denial === 'user-rejected' || (d.reason !== 'rule' && d.denial !== 'permission-rule'))) who = 'human';
    else if (d.by === 'hook' || d.reason === 'hook') who = 'hook';
    else if (d.reason === 'rule' || d.reason === 'subcommandResults') who = 'rule';
    else if (d.reason === 'mode') who = 'mode';
    else if (d.reason === 'classifier') who = 'classifier';
    else if (d.reason === 'safetyCheck') who = 'safety-check';
    else who = 'config';
    if (d.decision === 'accept') out.approvedBy = who; else out.refusedBy = who;
    out.source = 'measured';
    return out;
  }
  // un Claude Code senza permissionDecision: si deduce dal risultato
  if (d.denial === 'user-rejected') { out.refusedBy = 'human'; out.source = 'measured'; }
  else if (d.refusal === 'user-text') { out.refusedBy = 'human'; out.source = 'derived'; }
  else if (d.denial) { out.refusedBy = { 'permission-rule': 'rule', 'automode-blocked': 'classifier', 'automode-unavailable': 'classifier' }[d.denial] || 'unknown'; out.source = 'measured'; }
  else if (d.result === 'denied') { out.refusedBy = 'unknown'; out.source = 'derived'; }
  else if (d.result) { out.approvedBy = 'unknown'; out.source = 'derived'; }
  return out;
}

// ---------------------------------------------------------------- le regole
// "<dove>: Tool(spec)" → { where, tool, spec }
function parseRule(line) {
  const m = /^([a-z]+): (.+)$/.exec(String(line || ''));
  if (!m) return null;
  const b = /^([A-Za-z0-9_*.-]+)(?:\((.*)\))?$/.exec(m[2].trim());
  return b ? { where: m[1], tool: b[1], spec: b[2] === undefined ? null : b[2], line: String(line) } : null;
}
function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
    else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', 'i');
}
// se una regola copre un'azione: true, false, o 'maybe' (la forma del comando non basta a dirlo)
function ruleCovers(r, row) {
  const tool = row.tool || '';
  if (r.tool.startsWith('mcp__')) {
    if (r.tool === tool) return true;
    const pre = r.tool.replace(/__\*$/, '');
    return !r.spec && (tool === pre || tool.startsWith(pre + '__'));
  }
  if (r.tool !== tool && !(r.tool === 'Edit' && /^(Write|MultiEdit|NotebookEdit)$/.test(tool)) && !(r.tool === 'Read' && /^(Grep|Glob|LS|NotebookRead)$/.test(tool))) return false;
  if (r.spec === null || r.spec === '' || r.spec === '*') return true;
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = String(row.cmd || '');
    if (!cmd) return 'maybe';
    const pre = r.spec.endsWith(':*') ? r.spec.slice(0, -2) : r.spec.endsWith('*') ? r.spec.slice(0, -1).trimEnd() : null;
    if (pre !== null) return cmd === pre || cmd.startsWith(pre + ' ') ? true : pre.startsWith(cmd + ' ') ? 'maybe' : false;
    // una regola esatta: la forma del comando ne è al più l'inizio
    return r.spec === cmd ? 'maybe' : r.spec.startsWith(cmd + ' ') ? 'maybe' : false;
  }
  if (/^(WebFetch|WebSearch)$/.test(tool)) {
    const dm = /^domain:(.+)$/.exec(r.spec);
    const host = String(row.target || '').replace(/^web:/, '');
    return dm ? host === dm[1] || host.endsWith('.' + dm[1]) : 'maybe';
  }
  const target = String(row.target || '');
  if (!target || target.startsWith('ext:') || target.startsWith('abs:')) return 'maybe';
  const spec = r.spec.replace(/^\.\//, '');
  return globRe(spec).test(target);
}
// le regole in vigore al momento t: l'ultima fotografia prima, altrimenti la prima dopo (probabile)
function rulesAt(snaps, t) {
  let before = null;
  for (const s of snaps) if ((s.t || 0) <= t) before = s;
  return before ? { snap: before, late: false } : snaps.length ? { snap: snaps[0], late: true } : null;
}
function ruleFor(row, snaps) {
  const at = rulesAt(snaps, row.t || row.at || 0);
  if (!at) return { rule: null, ruleNote: 'not-recorded' };
  const list = (row.refusedBy === 'rule' ? at.snap.rules.deny.concat(at.snap.rules.ask) : at.snap.rules.allow) || [];
  const hits = [];
  for (const line of list) { const r = parseRule(line); if (!r) continue; const c = ruleCovers(r, row); if (c) hits.push({ line, sure: c === true }); }
  if (!hits.length) return { rule: null, ruleNote: row.ruleSource === 'cliArg' ? 'command-line' : row.ruleSource === 'mcpServerPolicy' ? 'server-policy' : 'not-found' };
  const sure = hits.filter(h => h.sure);
  const pick = sure[0] || hits[0];
  return { rule: pick.line, ruleSure: !at.late && sure.length === 1 && hits.length === 1, ruleNote: hits.length > 1 ? 'several' : at.late ? 'seen-later' : pick.sure ? '' : 'shape-only' };
}

// ---------------------------------------------------------------- la timeline
// events: i documenti del registro di una sessione (anche a pezzi: le parti di un'azione si uniscono per _id)
// ledger: office e rules dal registro; feedback, risks: dallo storico. classify(row, { checkpointed }) → { consequence, why, undo }
function build({ sid, events = [], ledger = [], feedback = [], risks = [], classify = consequenceOf } = {}) {
  const byId = new Map();
  for (const e of events.concat(ledger)) {
    if (!e || !e._id || (sid && e.session && e.session !== sid)) continue;
    const prev = byId.get(e._id);
    // un pezzo senza ora non cancella quella della chiamata
    byId.set(e._id, prev ? { ...prev, ...e, t: e.t || prev.t } : { ...e });
  }
  const docs = [...byId.values()];
  const snaps = docs.filter(d => d.kind === 'rules' && d.rules).sort((a, b) => (a.t || 0) - (b.t || 0));
  const offices = docs.filter(d => d.kind === 'office');
  const riskBy = new Map(risks.map(r => [String(r._id || ''), r]));
  // i file di cui Claude Code tiene una copia in questa sessione: una modifica si può riavvolgere
  const checkpointed = new Set(docs.filter(d => d.kind === 'checkpoint' && d.file).map(d => d.file));
  const rows = [];
  for (const d of docs) {
    if (d.kind === 'rules' || d.kind === 'office') continue;
    const row = { id: d._id, t: d.t || d.at || 0, seq: d.seq || 0, agent: d.agent || 'main', kind: d.kind };
    for (const k of ['at', 'tool', 'act', 'target', 'cmd', 'sha', 'result', 'level', 'riskIds', 'effect', 'child', 'agentType', 'category', 'breaker', 'denial', 'refusal', 'mcpWrite', 'sandboxed', 'ruleSource', 'origin', 'mode', 'shutdown', 'trigger', 'pre', 'post', 'file', 'version', 'backup', 'total', 'consecutive', 'cc', 'entry']) if (d[k] !== undefined && d[k] !== null) row[k] = d[k];
    if (d.kind === 'action') {
      const ap = approvalOf(d);
      row.approvedBy = ap.approvedBy; row.refusedBy = ap.refusedBy;
      row.source = { approval: ap.source };
      if (ap.approvedBy === 'rule' || ap.refusedBy === 'rule') { Object.assign(row, ruleFor(row, snaps)); row.source.rule = 'derived'; }
      const tid = d._id.split(':').pop();
      const rk = riskBy.get(`${d.session || sid}:${tid}`);
      if (rk) row.risk = { level: rk.level, rules: rk.ruleIds || [], missed: !!rk.missed, outcome: rk.outcome || null };
      const c = classify ? classify(row, { checkpointed }) : null;
      row.consequence = c && c.consequence ? c.consequence : 'unknown';
      if (c && c.why) row.consequenceWhy = c.why;
      if (c && c.undo) row.undo = c.undo;
      if (row.risk && row.risk.outcome === 'damage') row.damage = true;
      row.source.consequence = c && c.consequence ? 'estimated' : null;
    }
    rows.push(row);
  }
  // le risposte dell'ufficio: all'azione con la stessa impronta (misurato) o, senza impronta, allo stesso strumento
  // chiamato poco prima (derivato)
  for (const o of offices.sort((a, b) => (a.t || 0) - (b.t || 0))) {
    const cands = rows.filter(r => r.kind === 'action' && r.agent === (o.agent || 'main') && !r.office && r.tool === o.tool && (r.t || 0) <= (o.t || 0) + NEAR_MS);
    let hit = o.sha ? cands.filter(r => r.sha === o.sha).pop() : null, how = 'measured';
    if (!hit) { hit = cands.filter(r => (o.t || 0) - (r.t || 0) <= 10 * 60000).pop(); how = 'derived'; }
    if (hit) {
      hit.office = { answer: o.answer, latency: o.latency };
      hit.source.office = how;
      if (/^(allow|always|deny)$/.test(o.answer)) hit.via = 'office';
      // Claude Code scrive "hook" per una risposta data dall'ufficio (è il nostro hook a portarla): se le due dicono la
      // stessa cosa, ha deciso una persona. La risposta di un altro hook resta "hook" (R22-PERM-1). Solo con la stessa
      // impronta: appaiata per strumento e momento, la risposta potrebbe essere di un'altra azione (R22-SEC-6)
      if (how !== 'measured') continue;
      if (hit.approvedBy === 'hook' && o.answer === 'allow') hit.approvedBy = 'human-once';
      else if (hit.approvedBy === 'hook' && o.answer === 'always') hit.approvedBy = o.scope === 'session' ? 'human-session' : 'human-always'; // R22-PERM-6
      else if (hit.refusedBy === 'hook' && o.answer === 'deny') hit.refusedBy = 'human';
    } else rows.push({ id: o._id, t: o.t || 0, seq: 0, agent: o.agent || 'main', kind: 'office', tool: o.tool, office: { answer: o.answer, latency: o.latency } });
  }
  // i messaggi di Platypus agli agenti: anche Platypus ha parlato all'agente, e la ricostruzione deve dirlo
  for (const f of feedback) {
    if (!f || (sid && f.sid !== sid)) continue;
    const row = { id: 'fb:' + f._id, t: f.t || 0, seq: 0, agent: f.agent || 'main', kind: 'platypus', feature: f.feature, featureMode: f.mode, event: f.event };
    if (f.text) row.note = f.text;
    if (f.toolUseId) row.about = `${sid}:${f.agent || 'main'}:${f.toolUseId}`;
    if (f.outcome) row.outcome = f.outcome;
    rows.push(row);
  }
  // a pari tempo: il file nell'ordine delle righe, il capo prima dei sottoagenti, e su una stessa riga la sessione, poi la
  // modalità, poi la richiesta
  const RANK = { session: 0, mode: 1, prompt: 2 };
  const rank = r => (r.kind in RANK ? RANK[r.kind] : 3);
  rows.sort((a, b) => a.t - b.t || (a.agent === b.agent ? a.seq - b.seq : a.agent === 'main' ? -1 : b.agent === 'main' ? 1 : a.agent.localeCompare(b.agent)) || rank(a) - rank(b) || a.id.localeCompare(b.id));
  if (rows.length > MAX_ROWS) rows.length = MAX_ROWS;
  return { session: sid, rows, counts: countsOf(rows), rules: snaps.map(s => ({ t: s.t, rules: s.rules, mode: s.mode || null })) };
}

// un messaggio di Platypus arrivato davvero: non solo stimato (in ombra) e non scartato perché calcolato tardi (R22-BOOK-2)
const wasSent = r => r.kind === 'platypus' && r.featureMode !== 'shadow' && r.outcome !== 'late';
const isQuestion = r => wasSent(r) && r.feature === 'guard';
const isMessage = r => wasSent(r) && r.feature !== 'guard';

function countsOf(rows) {
  const c = { prompts: 0, actions: 0, approved: {}, refused: {}, office: {}, fastOffice: 0, standingRules: 0, interruptions: 0, compactions: 0, platypus: 0, questions: 0, errors: 0, damage: 0, consequences: {} };
  const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
  for (const r of rows) {
    if (r.kind === 'prompt') c.prompts++;
    else if (r.kind === 'interruption') c.interruptions++;
    else if (r.kind === 'compaction') c.compactions++;
    // la domanda dell'interruzione è per la persona, non un messaggio agli agenti: si conta a parte (R22-BOOK-1)
    else if (isQuestion(r)) c.questions++;
    else if (isMessage(r)) c.platypus++;
    if (r.office) { inc(c.office, r.office.answer); if (/^(allow|always)$/.test(r.office.answer) && r.office.latency < 1000) c.fastOffice++; }
    if (r.kind !== 'action') continue;
    c.actions++;
    if (r.approvedBy) inc(c.approved, r.approvedBy);
    if (r.refusedBy) inc(c.refused, r.refusedBy);
    if (r.approvedBy === 'human-always') c.standingRules++;
    if (r.result === 'error') c.errors++;
    if (r.damage) c.damage++;
    inc(c.consequences, r.consequence || 'unknown');
  }
  return c;
}

// ---------------------------------------------------------------- per una sessione
// Gli eventi dal transcript, se c'è ancora (completo anche se il registro è indietro), altrimenti dal registro.
// files: { main, cwd, source, subs: [{ aid, path }] } (parcels.files) o null; store: lo storico
function load(sid, { files = null, store = null, classify = consequenceOf, maxFile } = {}) {
  let events = [], from = 'none';
  const coll = n => { try { return store ? store.collection(n) : null; } catch { return null; } };
  if (files && files.main && files.source !== 'cowork' && fs.existsSync(files.main)) {
    from = 'transcript';
    const list = [{ aid: 'main', file: files.main }, ...(files.subs || []).map(x => ({ aid: x.aid, file: x.path }))];
    for (const it of list) {
      const ctx = { sid, aid: it.aid, cwd: files.cwd || '' };
      forEachLine(it.file, (j, at) => { for (const ev of extract(j, ctx, at)) events.push(ev.doc); }, maxFile ? { maxFile } : {});
    }
  } else if (coll('ledger')) {
    events = coll('ledger').find({ session: sid, kind: { $in: ['session', 'prompt', 'mode', 'action', 'interruption', 'compaction', 'checkpoint', 'denials'] } });
    if (events.length) from = 'ledger';
  }
  const ledger = coll('ledger') ? coll('ledger').find({ session: sid, kind: { $in: ['office', 'rules'] } }) : [];
  const feedback = coll('feedback') ? coll('feedback').find({ sid }) : [];
  const risks = coll('risks') ? coll('risks').find({ session: sid }) : [];
  return { from, ...build({ sid, events, ledger, feedback, risks, classify }) };
}

module.exports = { build, load, approvalOf, parseRule, ruleCovers, ruleFor, rulesAt, countsOf, isQuestion, isMessage, wasSent };
