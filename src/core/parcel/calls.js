'use strict';
// Il pacco (2.19, C1–C4): da un transcript di Claude Code (sessione o sottoagente) ricostruisce le chiamate a Claude,
// che cosa ha ricevuto ognuna e che cosa ha restituito, diviso per categorie, con l'etichetta di ogni numero:
//   measured   i token scritti dall'API nel transcript (usage) e le loro somme
//   derived    differenze tra numeri misurati (la parte fissa: prompt di sistema e strumenti)
//   estimated  la divisione di un totale misurato nei suoi blocchi, dalla loro lunghezza (tokens.js)
//
// Una chiamata = un message.id di un assistant (più righe, un blocco per riga, con lo stesso usage ripetuto).
// Che cosa ha ricevuto: la catena dei messaggi dalla chiamata indietro (parentUuid) fino all'inizio o all'ultima
// compattazione; così una conversazione riavvolta o ramificata conta solo il ramo che è partito davvero. Righe senza
// uuid: vale l'ordine del file.
//
// Le differenze: tra due chiamate di fila, input(k) − input(k−1) − output(k−1) = i blocchi nuovi tra le due (risultati
// degli strumenti, righe nuove). Un gruppo di un blocco solo ha così i suoi token quasi esatti; un gruppo di più blocchi
// si divide in proporzione alle stime. Gli stessi gruppi calibrano i rapporti caratteri/token della sessione.
// Il pensiero dei turni precedenti: si prova sui dati se viaggia ancora (sent) o se l'API lo toglie (stripped).
// Dalle sessioni vere (C0, docs/plans/transcript-anatomy.md): il pensiero ha il testo vuoto ma i suoi token sono in
// usage.output_tokens_details.thinking_tokens; un allegato che parte ha `rendered`; dopo una compattazione partono anche
// le righe tenute (preservedMessages); un fork comincia con fork-context-ref; un sottoagente in background risponde con
// una <task-notification>.
//
// Solo numeri e posizioni nel file: il testo di un blocco si rilegge dal file quando qualcuno lo chiede (textOf).

const path = require('path');
const { forEachLine, lineAt } = require('./reader');
const tk = require('./tokens');
const prices = require('./prices');
const wireReq = require('./wire'); // (in scan, `wire` è la forma della richiesta)

const INPUT_CATS = ['fixed', 'memory', 'your-prompt', 'history-text', 'history-thinking', 'tool-calls', 'tool-results', 'reminders', 'hook-context', 'platypus', 'agent-mail', 'summary'];
const OUT_CATS = ['thinking', 'text', 'tool-calls'];
const IMAGE_TOKENS = 1500;    // un'immagine: non si sa la misura, si stima (≈ 1100×1100 px / 750)
const BLOCK_OVERHEAD = 4;     // l'involucro di un blocco (tipo, id): pochi token, sempre
const MAX_CALLS = 5000;       // oltre, si tengono le ultime (una sessione enorme resta leggibile)
const MAX_BLOCKS = 400000;    // e un tetto ai blocchi in memoria per transcript
const PLATYPUS_SIG = /^\s*(?:<[^>]{1,40}>\s*)?(?:[A-Za-z ]{0,30}hook[^\n]{0,60}\n\s*)?Platypus\b/; // la firma del contesto di Platypus

// gli allegati che Claude Code manda al modello, per tipo. Dalle versioni con il campo `rendered` (C0, 2.1.3xx) la
// riga stessa dice se è partito e con quale testo: parte solo un allegato con `rendered`; senza, valgono queste liste
const ATTACH_CAT = {
  hook_additional_context: 'hook-context', hook_blocking_error: 'hook-context', hook_stopped_continuation: 'hook-context',
  nested_memory: 'memory', memory: 'memory', instructions: 'memory',
  queued_command: 'your-prompt',
  skill_listing: 'fixed', agent_listing_delta: 'fixed', deferred_tools_delta: 'fixed', mcp_instructions_delta: 'fixed',
};
// gli allegati che restano solo nel transcript (C0: mai con `rendered` nelle sessioni vere)
const ATTACH_SKIP = new Set(['hook_success', 'hook_non_blocking_error', 'hook_cancelled', 'hook_error_during_execution', 'hook_permission_decision', 'structured_output',
  'async_hook_response', 'deferred_tools_record', 'prompt_snapshot', 'thinking_drop', 'credential_org']);
// una lettera di ritorno di un sottoagente in background: <task-notification> … <tool-use-id>id</tool-use-id>
const NOTE_TOOL_ID = /<tool-use-id>\s*([^<\s]{1,100})\s*<\/tool-use-id>/;

// il nome dello strumento per il riepilogo: "Read", "Bash", "MCP github", "Agent"
function toolKey(name) {
  const n = String(name || '?');
  const m = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(n);
  if (m) return 'MCP ' + m[1].slice(0, 40);
  if (n === 'Task') return 'Agent';
  if (n === 'WebFetch' || n === 'WebSearch') return 'Web';
  return n.slice(0, 40);
}
// un'etichetta breve (solo per lo schermo, mai nello storico): lo strumento e il suo bersaglio
function toolLabel(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  const target = i.file_path || i.notebook_path || i.path || i.pattern || i.command || i.url || i.query || i.description || i.prompt || '';
  const t = String(target).replace(/\s+/g, ' ');
  const short = /[\\/]/.test(t) && !/\s/.test(t) ? path.basename(t) : t;
  return (toolKey(name) + (short ? ' ' + short.slice(0, 60) : '')).slice(0, 80);
}

function textOfContent(c) {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return c == null ? '' : JSON.stringify(c);
  let s = '';
  for (const b of c) if (b && b.type === 'text' && typeof b.text === 'string') s += (s ? '\n' : '') + b.text;
  return s;
}
// il testo che un allegato porta davvero al modello: `rendered` (C0)
function renderedText(r) { let s = ''; for (const x of r) { if (!x || typeof x !== 'object') continue; const c = x.content; s += (s ? '\n' : '') + (typeof c === 'string' ? c : textOfContent(c)); } return s; }
function imagesIn(c) { return Array.isArray(c) ? c.filter(b => b && (b.type === 'image' || b.type === 'document')).length : 0; }

// la categoria di un testo dell'utente
function userTextCat(t) {
  const s = String(t || '').trimStart();
  if (PLATYPUS_SIG.test(s.replace(REMINDER_OPEN, ''))) return 'platypus';
  if (REMINDER_AT.test(s) || s.startsWith('[Request interrupted') || s.startsWith('<task-notification')) return 'reminders';
  if (/^Stop hook feedback|^[A-Za-z]+ hook (?:feedback|additional context)/i.test(s)) return 'hook-context';
  return 'your-prompt';
}
// un <system-reminder> anche con attributi (2.19.3: Claude Code scrive <system-reminder id="…"> in alcuni comandi in coda)
const REMINDER_OPEN = /^<system-reminder(?:\s[^>\n]{0,200})?>\s*/;
const REMINDER_AT = /^<system-reminder[\s>]/;
// il primo tag di un testo: all'inizio, o dentro un <system-reminder> (anche con attributi), anche dopo una sola riga
// che lo presenta ("Another Claude session sent a message:"). Un tag citato in mezzo a un testo non conta
const LEAD_TAG = /^(?:<system-reminder(?:\s[^>\n]{0,200})?>\s*)?(?:[^\n<]{0,160}\n\s*)?<([a-z][a-z_-]{1,40})\b/;
const leadTag = t => { const m = LEAD_TAG.exec(String(t || '').trimStart()); return m ? m[1] : ''; };
// i messaggi di altri agenti (2.19.2): un compagno di un team, un SendMessage, un'altra sessione. Arrivano come testo
// dell'utente (quelli dei compagni senza `origin`, con una riga "Another Claude session…" prima del tag), ma non sono
// parole di chi lavora: hanno una categoria loro
const AGENT_TAGS = new Set(['teammate-message', 'agent-message', 'cross-session-message']);
// gli avvisi dell'ambiente (2.19.3): la CI di una PR, le altre sessioni, l'app desktop, le lettere di ritorno. Arrivano
// come testo dell'utente o come comando in coda, ma nessuno li ha scritti: sono promemoria
const SYSTEM_TAGS = new Set(['ci-monitor-event', 'side-sessions-event', 'desktop-app-activity', 'task-notification']);
// il riassunto di una compattazione nell'app desktop arriva come comando in coda, aperto da questo tag (2.19.3)
const SUMMARY_TAGS = new Set(['tools-used-before-summary']);
const isAgentMail = t => AGENT_TAGS.has(leadTag(t));
// la categoria che dice il primo tag, o '' se non ne dice nessuna
function tagCat(t) {
  const g = leadTag(t);
  return !g ? '' : AGENT_TAGS.has(g) ? 'agent-mail' : SYSTEM_TAGS.has(g) ? 'reminders' : SUMMARY_TAGS.has(g) ? 'summary' : '';
}
// da dove viene una riga user, quando Claude Code lo scrive (2.1.3xx: origin.kind 'human', 'peer', 'task-notification'…)
const originOf = o => (o && o.origin && typeof o.origin === 'object' ? String(o.origin.kind || '') : '');
// la categoria del testo di una riga user: le righe meta sono promemoria; dove la riga dice da dove viene, solo
// `human` sono parole tue (un messaggio di un altro agente, `peer`, ha la sua categoria; il resto è un promemoria)
function lineTextCat(o, t) {
  const k = originOf(o);
  if (o.isMeta) return isAgentMail(t) ? 'agent-mail' : PLATYPUS_SIG.test(t || '') ? 'platypus' : 'reminders';
  if (k === 'human') return userTextCat(t);
  const tc = tagCat(t);
  if (tc) return tc;
  const cat = userTextCat(t);
  if (cat !== 'your-prompt' || !k) return cat;
  return k === 'peer' ? 'agent-mail' : 'reminders';
}
function lineImageCat(o) {
  const k = originOf(o);
  if (o.isMeta && k !== 'human') return 'reminders';
  return !k || k === 'human' ? 'your-prompt' : k === 'peer' ? 'agent-mail' : 'reminders';
}

// ---------------------------------------------------------------- prima passata: righe, blocchi, chiamate
// skipIds: i message.id da non contare (le chiamate del capo copiate in testa al transcript di un fork)
// main: il transcript principale; le risposte di un sottoagente scritte lì (isSidechain, il formato vecchio, prima di
// subagents/) non sono chiamate del capo (K4)
// own: l'id della sessione del file (il nome). Un transcript ripreso (K2, 2.19.1) comincia con le righe copiate da una
// sessione più vecchia, con il suo sessionId e i suoi orari: come le chiamate copiate in un fork non contano (sono
// della sessione vecchia, già pagate), ma i loro blocchi viaggiano. Solo se qualche chiamata porta own: un file con un
// nome diverso dal suo sessionId resta com'è
function scan(file, { maxCalls = MAX_CALLS, skipIds = null, main = false, own = '' } = {}) {
  const lines = [];        // { u, p, off, bytes, t, b: [indici dei blocchi], kind }
  const byUuid = new Map(); // uuid → indice in lines
  const blocks = [];       // { line, bi, cat, tool, label, chars, img, call, tokens, how }
  const calls = [];        // { id, n, t, model, u, total, first, last, lines: [indici] }
  const callById = new Map();
  const toolNames = new Map(); // tool_use id → { name, label }
  const uses = new Map();      // tool_use id → indice del blocco della chiamata
  const results = new Map();   // tool_use id → indice del blocco del risultato
  const agentOf = new Map();   // tool_use id → id del sottoagente (dal toolUseResult della risposta)
  const notes = new Map();     // tool_use id → indice del blocco della lettera di ritorno (sottoagente in background)
  const preserved = new Map(); // uuid dell'ancora (il riassunto) → uuid delle righe tenute dopo una compattazione
  const wire = { shapes: 0, sys: 0, tools: 0, requests: 0 }; // la forma della richiesta, se il transcript la registra (solo caratteri)
  // la richiesta sul filo (K5): nella stessa passata si raccolgono le posizioni delle righe api-request* (solo
  // posizioni e hash, niente testo); gli altri file si cercano solo quando la vista del pacco lo chiede (wire.js)
  const wcol = wireReq.collector(file);
  let rendered = false, drops = 0, forkRef = null;
  let prev = null, afterBoundary = false, truncated = false, skipped = 0;
  const addBlock = b => { if (blocks.length >= MAX_BLOCKS) { truncated = true; return -1; } blocks.push(b); return blocks.length - 1; };

  const res = forEachLine(file, (o, off, bytes) => {
    const type = o.type;
    if (type === 'api-request-blob' || type === 'api-request-shape' || type === 'api-request' || type === 'fork-context-ref') wcol.feed(o, off, bytes);
    if (type === 'api-request-shape' && o.shape && typeof o.shape === 'object') {
      // il prompt di sistema e gli strumenti esattamente come partono: la parte fissa, in caratteri (si tiene la prima)
      if (!wire.shapes++) {
        const sys = Array.isArray(o.shape.system) ? o.shape.system : [];
        for (const x of sys) if (x && typeof x.text === 'string') wire.sys += x.text.length;
        wire.tools = Array.isArray(o.shape.tools) ? safeLen(o.shape.tools) : 0;
      }
      return;
    }
    if (type === 'api-request') { wire.requests++; return; }
    if (type === 'fork-context-ref') { forkRef = { contextLength: num(o.contextLength) }; return; }
    if (type !== 'user' && type !== 'assistant' && type !== 'attachment' && type !== 'system') return;
    if (type === 'system' && o.subtype !== 'compact_boundary') {
      // le altre righe di sistema non partono, ma tengono la catena
      if (typeof o.uuid === 'string') { byUuid.set(o.uuid, lines.length); lines.push({ u: o.uuid, p: parentOf(o), off, bytes, t: 0, b: [], kind: 'sys' }); prev = o.uuid; }
      return;
    }
    const u = typeof o.uuid === 'string' && o.uuid ? o.uuid : '#' + off;
    const boundary = type === 'system';
    const rec = { u, p: boundary ? null : (afterBoundary ? null : parentOf(o)), off, bytes, t: Date.parse(o.timestamp) || 0, b: [], kind: boundary ? 'boundary' : type };
    afterBoundary = false;
    if (boundary) afterBoundary = !o.uuid; // senza uuid: la riga dopo non ha un genitore
    const li = lines.length;
    lines.push(rec); byUuid.set(u, li);
    prev = u;
    if (boundary) {
      const cm = o.compactMetadata && typeof o.compactMetadata === 'object' ? o.compactMetadata : {};
      rec.pre = Number(cm.preTokens) || 0;
      // le righe tenute (C0): partono dopo il riassunto (l'ancora), prima delle righe nuove
      const pm = cm.preservedMessages, ps = cm.preservedSegment;
      const anchor = (pm && typeof pm.anchorUuid === 'string' && pm.anchorUuid) || (ps && typeof ps.anchorUuid === 'string' && ps.anchorUuid) || '';
      if (anchor && pm && Array.isArray(pm.uuids)) preserved.set(anchor, pm.uuids.filter(x => typeof x === 'string').slice(0, 5000));
      return;
    }
    const msg = o.message && typeof o.message === 'object' ? o.message : null;

    if (type === 'assistant') {
      if (!msg || /synthetic/i.test(String(msg.model || '')) || o.isApiErrorMessage) return;
      if (main && o.isSidechain === true) return;
      wcol.feed(o, off, bytes);
      const id = msg.id || o.requestId || u;
      let c = callById.get(id);
      if (!c) {
        c = { id, t: rec.t, model: String(msg.model || ''), u: null, first: li, last: li, lines: [], out: { thinking: 0, text: 0, 'tool-calls': 0 }, outChars: {}, thinkingEmpty: true, side: !!o.isSidechain, sid: typeof o.sessionId === 'string' ? o.sessionId : '' };
        callById.set(id, c); calls.push(c);
      }
      c.last = li; c.lines.push(li);
      const us = msg.usage;
      if (us && typeof us === 'object') {
        const nu = {
          in: num(us.input_tokens), cw: num(us.cache_creation_input_tokens), cr: num(us.cache_read_input_tokens), out: num(us.output_tokens),
          cw1h: us.cache_creation && typeof us.cache_creation === 'object' ? num(us.cache_creation.ephemeral_1h_input_tokens) : 0,
          // il pensiero misurato (C0): output_tokens_details.thinking_tokens
          think: us.output_tokens_details && typeof us.output_tokens_details === 'object' && Number.isFinite(Number(us.output_tokens_details.thinking_tokens)) ? num(us.output_tokens_details.thinking_tokens) : null,
        };
        // le righe dello stesso messaggio ripetono l'input; l'output cresce: si tiene il più grande
        c.u = c.u ? { ...nu, out: Math.max(c.u.out, nu.out), in: Math.max(c.u.in, nu.in), cw: Math.max(c.u.cw, nu.cw), cr: Math.max(c.u.cr, nu.cr), think: nu.think != null ? Math.max(c.u.think || 0, nu.think) : c.u.think } : nu;
      }
      const content = Array.isArray(msg.content) ? msg.content : [];
      content.forEach((bl, bi) => {
        if (!bl || typeof bl !== 'object') return;
        let cat = null, len = 0, label = '';
        if (bl.type === 'thinking' || bl.type === 'redacted_thinking') {
          cat = 'thinking'; len = String(bl.thinking || bl.data || '').length;
          if (bl.type === 'thinking' && len) c.thinkingEmpty = false;
        } else if (bl.type === 'text') { cat = 'text'; len = String(bl.text || '').length; }
        else if (bl.type === 'tool_use' || bl.type === 'server_tool_use') {
          cat = 'tool-calls'; len = String(bl.name || '').length + safeLen(bl.input);
          label = toolLabel(bl.name, bl.input);
          if (bl.id) toolNames.set(bl.id, { name: bl.name, label });
        } else return;
        const chars = cat === 'thinking' ? { en: len } : cat === 'text' ? tk.charsOf(bl.text) : { json: len };
        const bix = addBlock({ line: li, bi, cat, tool: cat === 'tool-calls' ? toolKey(bl.name) : '', label, chars, img: 0, call: -1, tokens: 0, how: 'estimated', a: true });
        if (bix < 0) return;
        if (cat === 'tool-calls' && bl.id) uses.set(bl.id, bix);
        rec.b.push(bix);
        c.outChars[cat] = (c.outChars[cat] || 0) + len;
      });
      return;
    }

    if (type === 'attachment') {
      const at = o.attachment && typeof o.attachment === 'object' ? o.attachment : null;
      if (at && at.type === 'thinking_drop') drops++;
      const r = Array.isArray(o.rendered);
      if (r) rendered = true;
      if (!at || (!r && ATTACH_SKIP.has(at.type))) return;
      let cat = ATTACH_CAT[at.type] || 'reminders';
      let text;
      if (r) text = renderedText(o.rendered);
      else {
        const body = at.content != null ? at.content : at.prompt != null ? at.prompt : at;
        text = typeof body === 'string' ? body : Array.isArray(body) && body.every(x => typeof x === 'string') ? body.join('\n') : JSON.stringify(body);
      }
      if ((cat === 'hook-context' || cat === 'reminders') && PLATYPUS_SIG.test(text)) cat = 'platypus';
      // un comando in coda che è la lettera di ritorno di un sottoagente: non sono parole di chi lavora
      if (cat === 'your-prompt' && text.includes('<task-notification')) cat = 'reminders';
      // un comando in coda (o un promemoria) che è il messaggio di un altro agente
      // (più blocchi resi: il messaggio può non essere il primo; il comando in coda lo dice da solo)
      // e così un avviso dell'ambiente (promemoria) o il riassunto di una compattazione (2.19.3)
      if (cat === 'your-prompt' || cat === 'reminders') {
        const tc = [text, typeof at.prompt === 'string' ? at.prompt : '', ...(r ? o.rendered.map(x => (x && typeof x.content === 'string' ? x.content : textOfContent(x && x.content))) : [])].map(tagCat).find(Boolean);
        if (tc) cat = tc;
      }
      const bix = addBlock({ line: li, bi: -1, cat, tool: '', label: String(at.type || 'attachment').slice(0, 40), chars: tk.charsOf(text), img: 0, call: -1, tokens: 0, how: 'estimated', r });
      if (bix >= 0) { rec.b.push(bix); noteOf(text, bix); }
      return;
    }

    // user
    if (!msg) return;
    const content = msg.content;
    if (o.isCompactSummary) {
      const bix = addBlock({ line: li, bi: -1, cat: 'summary', tool: '', label: 'summary', chars: tk.charsOf(textOfContent(content)), img: 0, call: -1, tokens: 0, how: 'estimated' });
      if (bix >= 0) rec.b.push(bix);
      return;
    }
    if (typeof content === 'string') {
      const cat = lineTextCat(o, content);
      const bix = addBlock({ line: li, bi: -1, cat, tool: '', label: cat === 'your-prompt' ? 'prompt' : cat, chars: tk.charsOf(content), img: 0, call: -1, tokens: 0, how: 'estimated' });
      if (bix >= 0) { rec.b.push(bix); noteOf(content, bix); }
      return;
    }
    if (!Array.isArray(content)) return;
    content.forEach((bl, bi) => {
      if (!bl || typeof bl !== 'object') return;
      let cat, tool = '', label = '', chars = {}, img = 0;
      if (bl.type === 'tool_result') {
        const tn = toolNames.get(bl.tool_use_id) || { name: '?', label: '?' };
        cat = 'tool-results'; tool = toolKey(tn.name); label = tn.label;
        const txt = textOfContent(bl.content);
        chars = tk.charsOf(txt); img = imagesIn(bl.content);
      } else if (bl.type === 'text') {
        cat = lineTextCat(o, bl.text);
        label = cat === 'your-prompt' ? 'prompt' : cat; chars = tk.charsOf(bl.text);
      } else if (bl.type === 'image' || bl.type === 'document') {
        cat = lineImageCat(o); label = bl.type; img = 1;
      } else return;
      const bix = addBlock({ line: li, bi, cat, tool, label, chars, img, call: -1, tokens: 0, how: 'estimated' });
      if (bix < 0) return;
      rec.b.push(bix);
      if (bl.type === 'text') noteOf(bl.text, bix);
      if (bl.type === 'tool_result' && bl.tool_use_id) {
        results.set(bl.tool_use_id, bix);
        const tur = o.toolUseResult;
        if (tur && typeof tur === 'object' && typeof tur.agentId === 'string') agentOf.set(bl.tool_use_id, tur.agentId.slice(0, 80));
      }
    });
  });
  if (res) { truncated = truncated || res.truncated; skipped = res.skipped; }
  // dalle versioni con `rendered`, un allegato senza non è partito: fuori dal pacco
  if (rendered) for (const r of lines) if (r.kind === 'attachment' && r.b.length) r.b = r.b.filter(bix => blocks[bix].r);

  // le chiamate senza usage non si possono misurare: restano fuori
  // le chiamate copiate (fork, o le righe di una sessione più vecchia in un transcript ripreso): non contano, ma i loro
  // blocchi viaggiano con i loro token
  const resumed = !!own && calls.some(c => c.sid === own);
  const copied = c => (skipIds && skipIds.has(c.id)) || (resumed && !!c.sid && c.sid !== own);
  let list = calls.filter(c => c.u && !copied(c));
  const foreign = calls.filter(c => c.u && copied(c));
  const fromOlder = resumed ? calls.filter(c => c.u && c.sid && c.sid !== own).length : 0;
  for (const c of foreign) c.total = c.u.in + c.u.cw + c.u.cr;
  if (list.length > maxCalls) { list = list.slice(-maxCalls); truncated = true; }
  list.forEach((c, i) => { c.n = i + 1; c.total = c.u.in + c.u.cw + c.u.cr; });
  // il blocco di un assistant punta alla sua chiamata (per indice nella lista finale)
  const idx = new Map(list.map((c, i) => [c, i]));
  for (const c of calls) { const i = idx.has(c) ? idx.get(c) : -1; for (const li of c.lines) for (const bix of lines[li].b) blocks[bix].call = i; }
  const wix = wcol.done();
  // le righe delle chiamate copiate da una sessione più vecchia: le loro lettere (Agent) sono di quella sessione
  const olderLines = new Set(resumed ? calls.filter(c => c.sid && c.sid !== own).flatMap(c => c.lines) : []);
  return { lines, byUuid, blocks, calls: list, foreign, fromOlder, olderLines, uses, results, agentOf, notes, toolNames, preserved, wire, wireIx: wix.reqs.size ? wix : null, rendered, drops, forkRef, truncated, skipped: skipped || 0, size: res ? res.size : 0 };

  // una lettera di ritorno: <task-notification> con l'id della chiamata Agent che l'ha spedita
  function noteOf(text, bix) {
    if (typeof text !== 'string' || !text.includes('<task-notification')) return;
    const m = NOTE_TOOL_ID.exec(text);
    if (m && !notes.has(m[1])) notes.set(m[1], bix);
  }
  function parentOf(o) {
    if (typeof o.parentUuid === 'string' && o.parentUuid) return o.parentUuid;
    if (o.parentUuid === null) return null;
    return prev; // senza parentUuid: la riga prima nel file
  }
}
function num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
function safeLen(v) { try { return JSON.stringify(v ?? '').length; } catch { return 0; } }

// ---------------------------------------------------------------- la catena di una chiamata
// gli indici delle righe che la chiamata ha ricevuto, dalla più vecchia; si ferma all'inizio o a una compattazione
function chainOf(S, c) {
  const out = [];
  const seen = new Set();
  let u = S.lines[c.first].p;
  while (u && !seen.has(u)) {
    seen.add(u);
    const li = S.byUuid.get(u);
    if (li === undefined) break;
    const r = S.lines[li];
    // il riassunto di una compattazione: dopo di lui partono le righe tenute (C0), nel loro ordine
    const kept = S.preserved && S.preserved.get(u);
    if (kept) for (let i = kept.length - 1; i >= 0; i--) { const pl = S.byUuid.get(kept[i]); if (pl !== undefined && !seen.has(kept[i])) { seen.add(kept[i]); out.push(pl); } }
    out.push(li);
    if (r.kind === 'boundary') break;
    u = r.p;
  }
  return out.reverse();
}

// ---------------------------------------------------------------- seconda passata: token, categorie, affitto
// opts.memoryChars: i caratteri dei file di memoria che Platypus conosce ({ en: n } …): la parte "probabile"
// della memoria, tolta da quella fissa. opts.thinking: 'auto' | 'sent' | 'stripped'.
// opts.parent: { fixed, memory } del capo, per un fork (C0): la parte fissa è la sua, il resto è contesto ereditato.
function analyse(S, opts = {}) {
  const { calls, blocks, lines } = S;
  const base = { ...tk.DEFAULT_CPT, ...(opts.cpt || {}) };

  // 1. le catene e i gruppi tra due chiamate di fila
  const chains = calls.map(c => chainOf(S, c));
  const groups = []; // per chiamata: { lines: [nuove righe], delta, prev, clean }
  for (let k = 0; k < calls.length; k++) {
    const ch = chains[k];
    if (k === 0) { groups.push({ lines: ch, clean: false }); continue; }
    const pc = calls[k - 1], prevCh = chains[k - 1];
    // la catena di k deve contenere quella di k−1 più le righe della chiamata k−1
    const prevSet = new Set(prevCh);
    const own = new Set(pc.lines);
    let j = 0;
    while (j < ch.length && prevSet.has(ch[j])) j++;
    const extends_ = j === prevCh.length && ch.slice(j).some(li => own.has(li));
    const fresh = ch.slice(j).filter(li => !own.has(li));
    const boundary = ch.length && lines[ch[0]].kind === 'boundary' && !(prevCh.length && prevCh[0] === ch[0]);
    groups.push({ lines: fresh, clean: extends_ && !boundary, boundary });
  }

  // 2. l'output di ogni chiamata diviso in pensiero, testo e chiamate (stima su un totale misurato)
  const splitOut = (c, cpt) => {
    const est = { text: tk.estimate(sumChars(c, 'text', blocks, lines), cpt), 'tool-calls': tk.estimate(sumChars(c, 'tool-calls', blocks, lines), cpt) };
    const out = c.u.out;
    // il pensiero misurato dall'API (C0): il resto si divide fra testo e chiamate
    if (c.u.think != null) {
      const thinking = Math.min(out, c.u.think), rest = out - thinking, vis = est.text + est['tool-calls'];
      return { thinking, text: vis > 0 ? rest * est.text / vis : 0, 'tool-calls': vis > 0 ? rest * est['tool-calls'] / vis : 0 };
    }
    const hasThinking = c.lines.some(li => lines[li].b.some(bix => blocks[bix].cat === 'thinking'));
    let text = est.text, calls_ = est['tool-calls'];
    let thinking = hasThinking ? Math.max(0, out - text - calls_) : 0;
    const visible = text + calls_;
    if (!hasThinking && visible > 0) { text = out * est.text / visible; calls_ = out * est['tool-calls'] / visible; }
    else if (hasThinking && visible > out) { const f = out / visible; text *= f; calls_ *= f; thinking = 0; }
    return { thinking, text, 'tool-calls': calls_ };
  };
  const foreign = new Set(S.foreign || []);
  const assignOut = cpt => {
    for (const c of calls.concat(S.foreign || [])) {
      c.split = splitOut(c, cpt);
      // una chiamata copiata (fork, C0): nel file c'è solo una sua riga; il blocco vale la sua lunghezza, non tutto l'output
      if (foreign.has(c)) { for (const li of c.lines) for (const bix of lines[li].b) { const b = blocks[bix]; b.tokens = tk.estimate(b.chars, cpt) + BLOCK_OVERHEAD; b.how = 'estimated'; } continue; }
      // ogni blocco dell'output prende la sua parte della sua categoria
      const byCat = {};
      for (const li of c.lines) for (const bix of lines[li].b) { const b = blocks[bix]; (byCat[b.cat] = byCat[b.cat] || []).push(b); }
      for (const cat of OUT_CATS) {
        const list = byCat[cat] || [];
        const tot = list.reduce((s, b) => s + charsTotal(b.chars), 0);
        for (const b of list) { b.tokens = list.length === 1 || !tot ? c.split[cat] / Math.max(1, list.length) : c.split[cat] * charsTotal(b.chars) / tot; b.how = cat === 'thinking' && c.u.think != null && list.length === 1 ? 'measured' : 'estimated'; }
      }
    }
  };
  assignOut(base);

  // 3. le differenze: con il pensiero che viaggia ancora o no. Dentro un giro di strumenti (nessun nuovo prompt)
  // il pensiero viaggia sempre; a un nuovo prompt dipende dal modello: si sceglie l'ipotesi che spiega meglio i dati
  const promptBetween = g => g.lines.some(li => lines[li].b.some(bix => blocks[bix].cat === 'your-prompt'));
  const deltaOf = (k, mode) => {
    const pc = calls[k - 1], c = calls[k];
    const g = groups[k];
    const strip = mode === 'stripped' && promptBetween(g);
    // un prompt nuovo: il pensiero dei turni prima non riparte (né quello della chiamata prima)
    const prevOut = strip ? pc.u.out - pc.split.thinking : pc.u.out;
    let d = c.total - pc.total - prevOut;
    if (strip) d += strippedBefore(k);
    return d;
  };
  // il pensiero dei turni precedenti già nella catena di k−1 e che con "stripped" non riparte in k
  const strippedBefore = k => {
    let s = 0;
    const ch = chains[k - 1];
    // nella catena di k−1 il pensiero del turno in corso c'era ancora; in k, dopo un nuovo prompt, sparisce tutto
    let lastPrompt = -1;
    ch.forEach((li, i) => { if (lines[li].b.some(bix => blocks[bix].cat === 'your-prompt')) lastPrompt = i; });
    for (let i = Math.max(0, lastPrompt); i < ch.length; i++) for (const bix of lines[ch[i]].b) if (blocks[bix].cat === 'thinking') s += blocks[bix].tokens;
    return s;
  };
  const groupChars = g => { const acc = {}; let img = 0, asst = 0; for (const li of g.lines) for (const bix of lines[li].b) { const b = blocks[bix]; if (b.a) { asst += b.tokens; continue; } tk.addChars(acc, b.chars); img += b.img; } return { chars: acc, img, asst }; };
  const samplesFor = (mode) => {
    const out = [];
    for (let k = 1; k < calls.length; k++) {
      const g = groups[k];
      if (!g.clean || !g.lines.length) continue;
      const gc = groupChars(g);
      if (gc.img || gc.asst) continue;
      const nb = g.lines.reduce((s, li) => s + lines[li].b.length, 0);
      out.push({ k, chars: gc.chars, tokens: deltaOf(k, mode), extra: nb * BLOCK_OVERHEAD, prompt: promptBetween(g) });
    }
    return out;
  };
  let thinkingMode = opts.thinking && opts.thinking !== 'auto' ? opts.thinking : 'sent';
  let thinkingEvidence = null;
  if (!opts.thinking || opts.thinking === 'auto') {
    // si confrontano le due ipotesi solo dove fanno differenza: un nuovo prompt dopo un turno con del pensiero
    const sent = samplesFor('sent').filter(s => s.prompt), stripped = samplesFor('stripped').filter(s => s.prompt);
    const relevant = sent.filter((s, i) => Math.abs(s.tokens - stripped[i].tokens) > 50);
    if (relevant.length >= 1) {
      const res = (list) => median(list.map(s => Math.abs(tk.estimate(s.chars, base) + s.extra - s.tokens)));
      const ks = new Set(relevant.map(s => s.k));
      const rs = res(sent.filter(s => ks.has(s.k))), rt = res(stripped.filter(s => ks.has(s.k)));
      thinkingMode = rt < rs ? 'stripped' : 'sent';
      thinkingEvidence = { cases: relevant.length, sent: Math.round(rs), stripped: Math.round(rt) };
    }
    // un thinking_drop (C0) dice che Claude Code ha tolto del pensiero che altrimenti sarebbe ripartito: prova diretta di "sent"
    if (S.drops) { thinkingEvidence = { ...(thinkingEvidence || { cases: 0 }), drops: S.drops }; if (!thinkingEvidence.cases) thinkingMode = 'sent'; }
  }

  // 4. la calibrazione sui gruppi esatti, poi di nuovo l'output con i rapporti della sessione
  // per calibrare servono gruppi esatti e non troppo piccoli: a un prompt nuovo con il pensiero tolto la differenza
  // dipende anche dalle stime del pensiero, e su poche decine di token l'arrotondamento pesa troppo
  const samples = samplesFor(thinkingMode).filter(s => s.tokens >= 100 && !(thinkingMode === 'stripped' && s.prompt));
  const cal = tk.calibrate(samples, base);
  const cpt = cal.cpt;
  assignOut(cpt);
  const error = { before: tk.errorOf(samples, base), after: tk.errorOf(samples, cpt, { loo: samples.length >= 4, base }), samples: samples.length };

  // 5. i token di ogni blocco non dell'assistente: misurati per differenza dove si può, stimati altrimenti
  for (const b of blocks) if (!b.a) { b.tokens = tk.estimate(b.chars, cpt) + b.img * IMAGE_TOKENS + BLOCK_OVERHEAD; b.how = 'estimated'; }
  for (let k = 1; k < calls.length; k++) {
    const g = groups[k];
    if (!g.clean || !g.lines.length) continue;
    const d = deltaOf(k, thinkingMode);
    const list = [];
    for (const li of g.lines) for (const bix of lines[li].b) if (!blocks[bix].a) list.push(blocks[bix]);
    if (!list.length || d <= 0) continue;
    const est = list.reduce((s, b) => s + b.tokens, 0);
    // una differenza molto lontana dalla stima vuol dire che è partito anche altro (promemoria che il transcript
    // non ha): si tiene la stima, e il resto finisce tra i promemoria non visti
    // (con i rapporti già calibrati sulla sessione, uno scarto oltre il 25% e oltre 150 token non è un errore di stima)
    if (est > 0 && Math.abs(d - est) > Math.max(150, est * 0.25)) continue;
    if (list.length === 1) { list[0].tokens = d; list[0].how = 'measured'; }
    else for (const b of list) { b.tokens = est ? d * b.tokens / est : d / list.length; b.how = 'estimated'; }
  }

  // 6. la parte fissa (derivata) e la memoria (probabile)
  const visibleOf = k => {
    const strip = thinkingMode === 'stripped';
    let s = 0;
    const ch = chains[k];
    let lastPrompt = -1;
    if (strip) ch.forEach((li, i) => { if (lines[li].b.some(bix => blocks[bix].cat === 'your-prompt')) lastPrompt = i; });
    ch.forEach((li, i) => { for (const bix of lines[li].b) { const b = blocks[bix]; if (strip && b.cat === 'thinking' && i < lastPrompt) continue; s += b.tokens; } });
    return s;
  };
  const memoryProbable = opts.memoryChars ? tk.estimate(opts.memoryChars, cpt) : 0;
  const fixedAt = [];
  for (let k = 0; k < calls.length; k++) if (k === 0 || groups[k].boundary) fixedAt.push({ n: calls[k].n, v: Math.max(0, calls[k].total - visibleOf(k)) });
  let fixed = fixedAt.length ? fixedAt[0].v : 0;
  // la parte fissa vera non può superare quello che resta in nessuna chiamata: si prende la più piccola delle prime
  for (let k = 0; k < Math.min(calls.length, 3); k++) fixed = Math.min(fixed, Math.max(0, calls[k].total - visibleOf(k)));
  const changes = [];
  for (let i = 1; i < fixedAt.length; i++) {
    const d = fixedAt[i].v - fixedAt[i - 1].v;
    if (Math.abs(d) > Math.max(500, fixedAt[i - 1].v * 0.02)) changes.push({ n: fixedAt[i].n, delta: Math.round(d) });
  }
  let memory = Math.min(fixed, memoryProbable);
  // la memoria che il transcript porta già (l'allegato instructions, C0) non è nella parte fissa
  if (blocks.some(b => b.cat === 'memory')) memory = 0;
  fixed -= memory;
  // un fork (C0): la parte fissa e la memoria sono quelle del capo; il resto della prima chiamata è il contesto ereditato,
  // che viaggia in tutte le sue chiamate (derivato)
  let inherited = 0;
  if (S.forkRef && opts.parent && calls.length) {
    const pf = Math.max(0, Number(opts.parent.fixed) || 0), pm = Math.max(0, Number(opts.parent.memory) || 0);
    inherited = Math.max(0, calls[0].total - visibleOf(0) - pf - pm);
    fixed = pf; memory = pm; changes.length = 0;
  }
  // i caratteri della parte fissa come parte davvero, se il transcript ne registra la forma (C0): solo un controllo
  // (i rapporti calibrati sulla conversazione non valgono per gli schemi degli strumenti)
  const fixedChars = S.wire && S.wire.shapes ? S.wire.sys + S.wire.tools : null;

  // 7. per chiamata: le categorie, gli strumenti, la cache, il costo, e l'affitto dei blocchi
  const rent = new Map(); // indice del blocco → { travelled, read, write, fresh }
  const tbl = prices.table();
  for (let k = 0; k < calls.length; k++) {
    const c = calls[k], ch = chains[k];
    const input = Object.fromEntries(INPUT_CATS.map(x => [x, 0]));
    const tools = {};
    input.fixed = fixed; input.memory = memory; input['history-text'] = inherited;
    const strip = thinkingMode === 'stripped';
    let lastPrompt = -1;
    if (strip) ch.forEach((li, i) => { if (lines[li].b.some(bix => blocks[bix].cat === 'your-prompt')) lastPrompt = i; });
    const order = [];
    ch.forEach((li, i) => {
      for (const bix of lines[li].b) {
        const b = blocks[bix];
        if (strip && b.cat === 'thinking' && i < lastPrompt) continue;
        const cat = b.a ? (b.cat === 'thinking' ? 'history-thinking' : b.cat === 'text' ? 'history-text' : 'tool-calls') : b.cat;
        input[cat] += b.tokens;
        if (cat === 'tool-results') tools[b.tool] = (tools[b.tool] || 0) + b.tokens;
        order.push(bix);
      }
    });
    // quello che il transcript non spiega: promemoria e contesto che non vi sono scritti (derivato); se la stima
    // supera il totale misurato, si riducono le parti stimate in proporzione
    const sum = INPUT_CATS.reduce((s, x) => s + input[x], 0);
    let unseen = c.total - sum;
    if (unseen < 0) {
      const estCats = INPUT_CATS.filter(x => x !== 'fixed');
      const estSum = estCats.reduce((s, x) => s + input[x], 0);
      const f = estSum > 0 ? Math.max(0, (c.total - input.fixed) / estSum) : 0;
      for (const x of estCats) input[x] *= f;
      for (const t in tools) tools[t] *= f;
      unseen = 0;
    }
    c.unseen = unseen;
    input.reminders += unseen;
    c.input = input; c.tools = tools;
    c.compact = !!groups[k].boundary;
    c.cost = prices.costOf(c.model, c.u, tbl);
    // il costo per categoria (2.21, K7): le categorie nell'ordine del prompt (parte fissa, memoria, contesto ereditato di
    // un fork, i blocchi, poi quello che il transcript non spiega) contro lettura, scrittura e ingresso nuovo della cache,
    // ai prezzi di costOf; più l'uscita. La somma è c.cost (la divisione è una stima, il totale no)
    const segs = [['fixed', fixed], ['memory', memory], ['history-text', inherited]];
    for (const bix of order) { const b = blocks[bix]; segs.push([inputCat(b), b.tokens]); }
    segs.push(['reminders', unseen]);
    c.costBy = costSplit(c, segs, tbl);
    // l'affitto: la posizione di ogni blocco nel prompt dice se è stato letto dalla cache, scritto o nuovo
    const total = c.total, rEnd = c.u.cr, wEnd = rEnd + c.u.cw;
    const scale = sum > 0 ? total / Math.max(sum + unseen, 1) : 1;
    let pos = (fixed + memory) * scale;
    for (const bix of order) {
      const len = blocks[bix].tokens * scale, a = pos, z = pos + len;
      pos = z;
      const read = overlap(a, z, 0, rEnd), write = overlap(a, z, rEnd, wEnd);
      let r = rent.get(bix);
      if (!r) { r = { travelled: 0, read: 0, write: 0, fresh: 0, first: c.n, last: c.n }; rent.set(bix, r); }
      r.travelled++; r.last = c.n; r.read += read; r.write += write; r.fresh += Math.max(0, len - read - write);
    }
    c.order = null; // la lista dei blocchi si ricalcola quando serve (blocksOf): non si tiene in memoria
  }

  return {
    calls, blocks, rent, chains: null, fixed, memory, changes, cpt, calibration: { n: cal.n, kinds: cal.used },
    error, thinking: { mode: thinkingMode, evidence: thinkingEvidence, measured: calls.some(c => c.u.think != null) },
    fork: !!S.forkRef, inherited, fixedChars,
  };
}

// il costo di una chiamata diviso per categoria: segs [[categoria, token]] nell'ordine del prompt, portati al totale
// misurato; la parte che cade in cache_read costa come lettura, in cache_creation come scrittura (5 minuti e un'ora nella
// proporzione della chiamata), il resto come ingresso nuovo. → { categoria: dollari, output: dollari }
function costSplit(c, segs, tbl) {
  const p = prices.priceOf(c.model, tbl);
  const out = {};
  if (!p || !c.u) return out;
  const raw = segs.reduce((s, x) => s + (x[1] > 0 ? x[1] : 0), 0);
  const scale = raw > 0 ? c.total / raw : 0;
  const cr = c.u.cr || 0, cw = c.u.cw || 0, cw1h = Math.min(c.u.cw1h || 0, cw);
  const wRate = cw > 0 ? ((cw - cw1h) * p.cacheWrite5m + cw1h * p.cacheWrite1h) / cw : 0;
  let pos = 0;
  for (const [cat, n] of segs) {
    if (!(n > 0)) continue;
    const len = n * scale, a = pos, z = pos + len;
    pos = z;
    const read = overlap(a, z, 0, cr), write = overlap(a, z, cr, cr + cw), fresh = Math.max(0, len - read - write);
    out[cat] = (out[cat] || 0) + (read * p.cacheRead + write * wRate + fresh * p.input) / 1e6;
  }
  out.output = (c.u.out || 0) * p.output / 1e6;
  return out;
}

function sumChars(c, cat, blocks, lines) { const acc = {}; for (const li of c.lines) for (const bix of lines[li].b) if (blocks[bix].cat === cat) tk.addChars(acc, blocks[bix].chars); return acc; }
function charsTotal(ch) { let s = 0; for (const k in ch) s += ch[k]; return s; }
function overlap(a, z, lo, hi) { return Math.max(0, Math.min(z, hi) - Math.max(a, lo)); }
function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }

// i blocchi che una chiamata ha ricevuto, nell'ordine del prompt (per /api/parcel/call)
function blocksOf(S, A, k) {
  const c = A.calls[k];
  if (!c) return [];
  const ch = chainOf(S, c);
  const strip = A.thinking.mode === 'stripped';
  let lastPrompt = -1;
  if (strip) ch.forEach((li, i) => { if (S.lines[li].b.some(bix => S.blocks[bix].cat === 'your-prompt')) lastPrompt = i; });
  const out = [];
  ch.forEach((li, i) => {
    for (const bix of S.lines[li].b) {
      const b = S.blocks[bix];
      if (strip && b.cat === 'thinking' && i < lastPrompt) continue;
      out.push(bix);
    }
  });
  return out;
}
function inputCat(b) { return b.a ? (b.cat === 'thinking' ? 'history-thinking' : b.cat === 'text' ? 'history-text' : 'tool-calls') : b.cat; }

// il testo di un blocco, riletto dal file (mai tenuto in memoria né salvato)
function textOf(file, S, bix) {
  const b = S.blocks[bix];
  if (!b) return null;
  const r = S.lines[b.line];
  const o = lineAt(file, r.off, r.bytes);
  if (!o) return null;
  if (o.type === 'attachment') { const at = o.attachment || {}; const body = at.content != null ? at.content : at.prompt != null ? at.prompt : at; return typeof body === 'string' ? body : JSON.stringify(body, null, 1); }
  const content = o.message && o.message.content;
  if (b.bi < 0) return typeof content === 'string' ? content : textOfContent(content);
  const bl = Array.isArray(content) ? content[b.bi] : null;
  if (!bl) return null;
  if (bl.type === 'thinking') return bl.thinking || '';
  if (bl.type === 'redacted_thinking') return '';
  if (bl.type === 'text') return bl.text || '';
  if (bl.type === 'tool_use' || bl.type === 'server_tool_use') return (bl.name || '') + ' ' + JSON.stringify(bl.input ?? {}, null, 1);
  if (bl.type === 'tool_result') return textOfContent(bl.content) + (imagesIn(bl.content) ? '\n[' + imagesIn(bl.content) + ' image]' : '');
  if (bl.type === 'image' || bl.type === 'document') return '[' + bl.type + ']';
  return null;
}

module.exports = { scan, analyse, chainOf, blocksOf, inputCat, textOf, toolKey, toolLabel, INPUT_CATS, OUT_CATS, PLATYPUS_SIG, IMAGE_TOKENS, ATTACH_CAT, isAgentMail, tagCat, REMINDER_OPEN, REMINDER_AT };
