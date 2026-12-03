'use strict';
// Transcript finti ma coerenti per il pacco (2.19): le prove (scripts/unit-parcel.js, le fixture di
// scripts/fixtures/parcel/) e la demo. Hanno la forma dei transcript di Claude Code (righe user / assistant /
// attachment / system, un blocco per riga dell'assistente con lo stesso message.id e lo stesso usage, uuid e
// parentUuid) e numeri veri per costruzione: ogni blocco ha un numero di token noto (un tokenizzatore finto, caratteri
// per token fissi per tipo di contenuto), e l'usage di ogni chiamata è la somma esatta di quello che ha ricevuto.
// Così le prove sanno quale dovrebbe essere la risposta (truth).
//
// La forma segue le sessioni vere (C0): con modern (il default, le versioni 2.1.3xx) il pensiero è vuoto ma misurato in
// usage.output_tokens_details.thinking_tokens, un allegato che parte ha `rendered`, ci sono righe che restano solo nel
// transcript (record), una compattazione tiene alcune righe (preservedMessages), un fork comincia con una riga
// fork-context-ref e una sola riga copiata, un sottoagente in background risponde con una <task-notification>.
// Senza modern (Cowork 2.1.2xx) niente di tutto questo.
//
// Nessun testo vero: parole ripetute, codice e JSON inventati.

const tk = require('./tokens');

const OVERHEAD = 4;
let uid = 0;
const newId = p => p + (++uid).toString(16).padStart(8, '0') + '-0000-4000-8000-' + (uid * 7919 % 1e12).toString(16).padStart(12, '0');

// testi finti di una lunghezza data, per tipo
const WORDS = {
  en: 'the build reads the config and then the tests check that every module loads with the right options before release',
  it: 'il motore legge la configurazione e poi le prove controllano che ogni modulo parta con le opzioni giuste prima del rilascio',
};
function fake(kind, n) {
  if (n <= 0) return '';
  let s;
  if (kind === 'code') s = 'function step(a, b) {\n  if (!a) return b[0];\n  const x = a.map(v => v * 2);\n  return x.filter(y => y > b.length);\n}\n';
  else if (kind === 'json') s = '{"name":"pkg","version":"1.2.3","resolved":"https://registry/x/-/x-1.2.3.tgz","integrity":"sha512-AAAA","dependencies":{"a":"^1.0.0"}},\n';
  else if (kind === 'b64') s = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk';
  else s = WORDS[kind === 'it' ? 'it' : 'en'] + '. ';
  let out = '';
  while (out.length < n) out += s;
  return out.slice(0, n);
}

class Synth {
  // opts: { truth: cpt per tipo, fixed: token della parte fissa, model, thinking: 'sent' | 'stripped', t0, sid,
  //         agentId (per un sottoagente), cwd, version, modern }
  constructor(opts = {}) {
    this.truth = { ...tk.DEFAULT_CPT, ...(opts.truth || {}) };
    this.fixed = opts.fixed ?? 14000;
    this.model = opts.model || 'claude-opus-5-5';
    this.thinking = opts.thinking || 'sent';
    this.t = opts.t0 || Date.parse('2026-11-20T09:00:00Z');
    this.sid = opts.sid || newId('');
    this.agentId = opts.agentId || null;
    this.cwd = opts.cwd || '/work/demo';
    this.version = opts.version || '2.9.0';
    this.entrypoint = opts.entrypoint || null; // 'local-agent' per una sessione Cowork locale
    this.modern = opts.modern ?? true;
    this.lines = [];
    this.chain = [];     // [{ uuid, tokens, thinking, prompt }] quello che parte nella prossima chiamata
    this.parent = null;
    this.prevTotal = 0;
    this.truthCalls = []; // per chiamata: { id, total, out, blocks: [token dei blocchi nuovi] }
    this.pendingHidden = 0;
    this.toolIds = [];
    this.subs = [];
  }
  tok(text) { return text ? Math.ceil(text.length / this.truth[tk.kindOf(text)]) + OVERHEAD : 0; }
  tick(ms = 1500) { this.t += ms; return new Date(this.t).toISOString(); }
  base(type, extra = {}) {
    const uuid = newId('');
    const o = { parentUuid: this.parent, isSidechain: !!this.agentId, userType: 'external', cwd: this.cwd, sessionId: this.sid, version: this.version, type, uuid, timestamp: this.tick(), ...extra };
    if (this.agentId) o.agentId = this.agentId;
    if (this.entrypoint) o.entrypoint = this.entrypoint;
    this.parent = uuid;
    return o;
  }
  push(o, tokens, meta = {}) { this.lines.push(o); this.chain.push({ uuid: o.uuid, tokens, ...meta }); return o; }

  // un prompt di chi lavora (o, in un sottoagente, il compito ricevuto)
  prompt(text) { return this.push(this.base('user', { message: { role: 'user', content: text } }), this.tok(text), { prompt: true }); }
  // un allegato che parte con il prompt (contesto di un hook, promemoria, memoria annidata, comando in coda)
  attach(type, content) {
    const at = { type };
    if (type === 'queued_command') at.prompt = content; else at.content = content;
    if (type === 'hook_additional_context') at.hookName = 'UserPromptSubmit';
    const text = typeof content === 'string' ? content : Array.isArray(content) && content.every(x => typeof x === 'string') ? content.join('\n') : JSON.stringify(content);
    const extra = { attachment: at };
    // quello che parte davvero (C0): il testo e il ruolo con cui l'allegato arriva al modello
    if (this.modern) { extra.rendered = [{ content: text }]; extra.renderedRole = type === 'instructions' ? 'user' : 'system'; }
    return this.push(this.base('attachment', extra), this.tok(text), { prompt: type === 'queued_command' && !/<task-notification/.test(text) });
  }
  // una riga che resta solo nel transcript (un allegato senza rendered: la risposta di un hook asincrono, un'istantanea)
  record(type, fields = {}) { return this.push(this.base('attachment', { attachment: { type, ...fields } }), 0); }
  // la lettera di ritorno di un sottoagente in background: arriva come comando in coda (C0)
  notify(toolId, agentId, text) {
    const body = '<task-notification>\n<task-id>' + agentId + '</task-id>\n<tool-use-id>' + toolId + '</tool-use-id>\n<status>completed</status>\n<result>' + text + '</result>\n</task-notification>';
    return this.attach('queued_command', body);
  }
  // contesto che parte ma il transcript non registra (promemoria del sistema)
  hidden(tokens) { this.pendingHidden += tokens; }

  // una chiamata: blocks [{ thinking: token } | { text } | { tool: nome, input }] → le righe dell'assistente
  call(blocks, { stop } = {}) {
    // che cosa parte: la parte fissa e la catena (senza il pensiero dei turni prima, se l'API lo toglie)
    let lastPrompt = -1;
    this.chain.forEach((b, i) => { if (b.prompt) lastPrompt = i; });
    const visible = this.chain.reduce((s, b, i) => s + (this.thinking === 'stripped' && b.thinking && i < lastPrompt ? 0 : b.tokens), 0);
    const total = this.fixed + visible + this.pendingHidden;
    this.pendingHidden = 0;
    const cr = Math.min(this.prevTotal, total), fresh = Math.min(3, total - cr), cw = total - cr - fresh;
    const id = 'msg_' + newId('').replace(/-/g, '').slice(0, 24);
    const requestId = 'req_' + newId('').replace(/-/g, '').slice(0, 24);
    let out = 0, think = 0;
    const content = blocks.map(b => {
      if (b.thinking != null) { out += b.thinking; think += b.thinking; return { type: 'thinking', thinking: '', signature: fake('b64', 80) }; }
      if (b.text != null) { out += this.tok(b.text) - OVERHEAD; return { type: 'text', text: b.text }; }
      const tid = 'toolu_' + newId('').replace(/-/g, '').slice(0, 24);
      this.toolIds.push({ id: tid, name: b.tool });
      const input = b.input || {};
      out += Math.ceil((b.tool.length + JSON.stringify(input).length) / this.truth.json);
      return { type: 'tool_use', id: tid, name: b.tool, input };
    });
    const usage = { input_tokens: fresh, cache_creation_input_tokens: cw, cache_read_input_tokens: cr, output_tokens: out, service_tier: 'standard' };
    if (this.modern) usage.output_tokens_details = { thinking_tokens: think };
    const stopReason = stop || (content.some(c => c.type === 'tool_use') ? 'tool_use' : 'end_turn');
    const ids = [];
    content.forEach((c, i) => {
      const o = this.base('assistant', { requestId, message: { id, type: 'message', role: 'assistant', model: this.model, content: [c], stop_reason: i === content.length - 1 ? stopReason : null, stop_sequence: null, usage } });
      // i token che il blocco porta nelle chiamate dopo: quelli che ha prodotto
      const bt = blocks[i].thinking != null ? blocks[i].thinking : blocks[i].text != null ? this.tok(blocks[i].text) - OVERHEAD : Math.ceil((blocks[i].tool.length + JSON.stringify(blocks[i].input || {}).length) / this.truth.json);
      this.push(o, bt, { thinking: blocks[i].thinking != null });
      if (c.type === 'tool_use') ids.push(c.id);
    });
    this.prevTotal = total;
    this.truthCalls.push({ id, total, out, fixed: this.fixed });
    return ids;
  }
  // i risultati degli strumenti: [{ id, text, images, toolUseResult }] in una riga sola (come le chiamate parallele)
  results(list) {
    const content = list.map(r => {
      const c = { type: 'tool_result', tool_use_id: r.id, content: r.images ? [{ type: 'text', text: r.text || '' }, ...Array.from({ length: r.images }, () => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: fake('b64', 400) } }))] : r.text };
      if (r.error) c.is_error = true;
      return c;
    });
    const extra = { message: { role: 'user', content } };
    if (list.length === 1 && list[0].toolUseResult) extra.toolUseResult = list[0].toolUseResult;
    const tokens = list.reduce((s, r) => s + this.tok(r.text || '') + (r.images || 0) * 1500, 0) + (list.length > 1 ? 0 : 0);
    const o = this.push(this.base('user', extra), tokens);
    this.truthCalls.length && (this.truthCalls[this.truthCalls.length - 1].next = list.map(r => this.tok(r.text || '') + (r.images || 0) * 1500));
    return o;
  }
  // una compattazione: la riga di confine e il riassunto; dopo, la catena riparte da lì. keep: le ultime righe tenute
  // (C0), che partono dopo il riassunto e restano dove sono nel file
  compact(summaryText, pre, { keep = 0 } = {}) {
    const kept = keep > 0 ? this.chain.slice(-keep).map(b => ({ ...b, prompt: false })) : [];
    this.parent = null;
    const cm = { trigger: 'auto', preTokens: pre || this.prevTotal };
    const b = this.base('system', { subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info', compactMetadata: cm });
    this.lines.push(b);
    this.chain = [{ uuid: b.uuid, tokens: 0 }];
    this.prevTotal = 0;
    const sum = this.push(this.base('user', { isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: summaryText } }), this.tok(summaryText), { prompt: true });
    if (kept.length) {
      const uuids = kept.map(x => x.uuid);
      cm.preservedSegment = { headUuid: uuids[0], anchorUuid: sum.uuid, tailUuid: uuids[uuids.length - 1] };
      cm.preservedMessages = { anchorUuid: sum.uuid, uuids, allUuids: uuids };
      this.chain.push(...kept);
    }
    return sum;
  }
  // torna indietro: la prossima riga riparte dopo quella data (una conversazione riavvolta)
  rewind(uuid) {
    const i = this.chain.findIndex(b => b.uuid === uuid);
    if (i < 0) return;
    this.chain = this.chain.slice(0, i + 1);
    this.parent = uuid;
    this.prevTotal = 0; // la cache del ramo nuovo riparte da zero (per semplicità)
  }

  // le righe della richiesta sul filo (2.19.1, K5: api-request-shape / api-request / api-request-blob), inserite prima
  // di ogni chiamata: restituisce { lines, requests, dropped } (le righe di questo transcript non cambiano).
  // opts come wire-synth.addWire; senza shape, una forma lunga quanto la parte fissa (servers: i server MCP finti)
  wire(opts = {}) {
    const ws = require('./wire-synth'); // pigro: wire-synth usa synth.js
    const shape = opts.shape || ws.makeShape(this.fixed, opts.servers ? { servers: opts.servers } : {});
    return ws.addWire(this.lines, { ...opts, shape });
  }

  // un sottoagente: il compito parte dalla chiamata Agent del capo; restituisce il Synth del sottoagente.
  // fork: eredita il contesto del capo. Come nelle sessioni vere (C0) il suo transcript non lo copia: una riga
  // fork-context-ref che punta all'ultima riga del capo, una sola riga copiata (l'ultima dell'assistente), poi il compito
  spawn(toolId, { agentId, type = 'general-purpose', description = '', prompt = '', fork = false, fixed = 9000 } = {}) {
    const sub = new Synth({ truth: this.truth, fixed: fork ? this.fixed : fixed, model: this.model, thinking: this.thinking, t0: this.t, sid: this.sid, agentId, cwd: this.cwd, version: this.version, modern: this.modern });
    if (fork) {
      sub.lines.push({ type: 'fork-context-ref', agentId, parentSessionId: this.sid, parentLastUuid: this.parent, contextLength: this.chain.length });
      const last = [...this.lines].reverse().find(l => l.type === 'assistant');
      if (last) { const c = { ...last, uuid: newId(''), parentUuid: null, isSidechain: true, agentId }; sub.lines.push(c); sub.parent = c.uuid; }
      sub.chain = this.chain.slice();
    }
    sub.prompt(prompt);
    sub.meta = { agentType: type, description, toolUseId: toolId, ...(fork ? { isFork: true } : {}) };
    sub.toolId = toolId; sub.forked = fork;
    this.subs.push(sub);
    return sub;
  }
}

module.exports = { Synth, fake, OVERHEAD };
