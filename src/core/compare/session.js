'use strict';
// L'impronta di una sessione (2.21, K1): come gli estrattori leggono una sessione. Una sola passata sui file (il
// transcript principale, poi i sottoagenti), e ogni estrattore riceve ogni riga.
//
// Un estrattore (src/core/compare/<layer>.js) esporta:
//   LAYER                      'prompt' | 'context' | 'harness' | 'loop' | 'outcomes'
//   create(ctx) → visitor      con visitor.line(o, at) per ogni riga e visitor.end() → { <id>: caratteristica }
// at: { aid: 'main' o l'id del sottoagente, meta: il .meta.json del sottoagente (o null), runId, file }.
// Le caratteristiche sono quelle di common.feat / common.none, con gli id del catalogo (P1…, C1…, H1…, L1…, O1…).
//
// ctx (da open): {
//   files:    { main, cwd, home, source, subs: [{ aid, path, meta, runId }] }, come Parcels.files
//   cwd:      la cartella del progetto ('' se non si sa); home: la cartella di configurazione di Claude Code (o null);
//   source:   'code' | 'cowork';
//   secret:   il segreto dell'installazione per gli hash (obbligatorio);
//   platypus: quello che Platypus sa della sessione perché l'ha vista, o null (sessione mai vista): {
//               session: il documento di `sessions`, feedback: { <funzione>: modo }, guard: 'off'|'on'|'auto',
//               risks: [documenti di `risks`], subscription: true se si paga un abbonamento (il costo è allora teorico, non pagato),
//               live: false se feedback e guardia sono letti dopo la fine (le modalità di adesso, non quelle di allora) }
//   now:      l'orologio
//   own:      il sessionId del file (il suo nome); resumed: true se la sessione è ripresa (le righe copiate non arrivano)
// }
// Solo lettura: gli estrattori non scrivono niente e non toccano la rete. Pigro: si calcola a fine sessione o quando
// qualcuno apre la vista, mai sul percorso degli eventi.

const fs = require('fs');
const path = require('path');
const { forEachLine } = require('../parcel/reader');
const { Parcels } = require('../parcel');
const { none, errClass } = require('./common');

// i file di una sessione dal suo transcript principale (sottoagenti e Workflow compresi), come li trova il pacco
function filesOf(main, { cwd = '', home = null, source = 'code' } = {}) {
  const p = new Parcels({ locate: () => ({ main, cwd, home, source }) });
  return p.files('session');
}

// Una sessione ripresa (come il pacco, parcel/calls.js scan(..., { own })): il transcript principale comincia con le
// righe copiate dalla sessione vecchia, con il loro sessionId; se almeno una riga porta il sessionId del file (il suo
// nome), ogni riga del principale con un sessionId diverso è copiata e nessun estrattore la vede (CMP-LOOP-1). Un file
// senza nessuna riga propria non è ripreso: si tiene tutto. Si cerca il testo dell'id (un UUID) a pezzi, senza leggere
// il JSON due volte.
const CHUNK = 1 << 20;
function hasOwnLine(file, own, chunk = CHUNK) {
  if (!own) return false;
  const needle = Buffer.from('"' + own + '"');
  const tail = needle.length + 20; // quanto si tiene del pezzo prima: l'id tagliato a metà e il "sessionId": davanti
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return false; } // il file non c'è o non si legge
  try {
    const buf = Buffer.alloc(chunk + tail); // CMP-LOOP-3: c'è posto per il pezzo nuovo dopo la coda del vecchio
    if (!fs.fstatSync(fd).isFile()) return false;
    let pos = 0, keep = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, keep, chunk, pos);
      if (n <= 0) return false;
      const view = buf.subarray(0, keep + n);
      // basta l'id tra virgolette: il valore di sessionId (lo stesso id come uuid di riga non capita)
      for (let i = view.indexOf(needle); i >= 0; i = view.indexOf(needle, i + 1)) {
        if (/"sessionId"\s*:\s*$/.test(view.subarray(Math.max(0, i - 20), i).toString('latin1'))) return true;
      }
      pos += n;
      keep = Math.min(tail, view.length);
      view.copy(buf, 0, view.length - keep, view.length);
    }
  } catch { return false; } finally { try { fs.closeSync(fd); } catch { /* già chiuso */ } }
}

function open(files, { secret, platypus = null, now = () => Date.now() } = {}) {
  if (!files || !files.main) throw new Error('manca il transcript principale');
  if (!secret) throw new Error('manca il segreto dell\'installazione');
  const own = path.basename(files.main).replace(/\.jsonl$/i, '');
  const resumed = hasOwnLine(files.main, own);
  return { files, cwd: files.cwd || '', home: files.home || null, source: files.source || 'code', secret, platypus, now, own, resumed };
}

// una riga del principale copiata da una sessione più vecchia. Le righe senza sessionId (file-history-snapshot,
// file-history-delta) vengono copiate anche loro (CMP-LOOP-4). Sui transcript reali (sola struttura, 2026-12-10) erano
// tutte prima della prima riga propria, e una su cinque prima della riga copiata a cui punta: si scarta quindi ogni riga
// senza sessionId prima della prima riga propria, e dopo quelle il cui messageId è l'uuid di una riga copiata.
// st: { own: vista una riga propria, uuids: gli uuid copiati finora } (una passata sola, in ordine)
function copied(ctx, o, st = null) {
  if (!ctx.resumed) return false;
  if (typeof o.sessionId === 'string' && o.sessionId) {
    if (o.sessionId === ctx.own) { if (st) st.own = true; return false; }
    if (st && typeof o.uuid === 'string') st.uuids.add(o.uuid);
    return true;
  }
  if (!st) return false;
  return !st.own || (typeof o.messageId === 'string' && st.uuids.has(o.messageId));
}

// una passata sui file, con tutti gli estrattori insieme. Restituisce { <layer>: { <id>: caratteristica } } e, per
// gli estrattori falliti, la classe dell'errore in errors (mai il messaggio). ids: gli id attesi per layer, così uno
// fallito restituisce le sue caratteristiche a null con reason 'error'
function scan(ctx, extractors, { ids = {}, log = null } = {}) {
  const live = extractors.map(x => ({ x, v: null, failed: null }));
  for (const l of live) {
    try { l.v = l.x.create(ctx); } catch (e) { l.failed = errClass(e); }
  }
  const copiedState = { own: false, uuids: new Set() };
  const visit = (file, at) => {
    forEachLine(file, o => {
      if (at.aid === 'main' && o && typeof o === 'object' && copied(ctx, o, copiedState)) return;
      for (const l of live) {
        if (l.failed) continue;
        try { l.v.line(o, at); } catch (e) { l.failed = errClass(e); }
      }
    });
  };
  visit(ctx.files.main, { aid: 'main', meta: null, runId: null, file: ctx.files.main });
  for (const s of ctx.files.subs || []) visit(s.path, { aid: s.aid, meta: s.meta || {}, runId: s.runId || null, file: s.path });
  const out = {}, errors = {};
  for (const l of live) {
    let got = null;
    if (!l.failed) { try { got = l.v.end(); } catch (e) { l.failed = errClass(e); } }
    if (l.failed) {
      errors[l.x.LAYER] = l.failed;
      if (log) log(`impronta: l'estrattore ${l.x.LAYER} non ha funzionato (${l.failed})`);
      got = Object.fromEntries((ids[l.x.LAYER] || []).map(id => [id, none('error')]));
    }
    out[l.x.LAYER] = got;
  }
  return { layers: out, errors };
}

// un estrattore da solo (per le sue prove)
function runOne(extractor, files, opts = {}) {
  const ctx = open(files, opts);
  const { layers, errors } = scan(ctx, [extractor], opts);
  if (errors[extractor.LAYER]) throw new Error('estrattore fallito: ' + errors[extractor.LAYER]);
  return layers[extractor.LAYER];
}

module.exports = { filesOf, open, scan, runOne, copied, hasOwnLine };
