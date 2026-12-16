'use strict';
// L'impronta di una sessione (2.21, K1 di docs/plans/2.21-session-comparison.md): { prompt, context, harness, loop,
// outcomes } con le caratteristiche del catalogo (docs/plans/comparison-features.md), ognuna con la sua etichetta
// (measured, derived, estimated), più gli hash dell'harness per dire in fretta "stesso harness" e "che cosa è cambiato".
//
// Una passata sola sui file della sessione (session.js), tutti gli estrattori insieme; uno che fallisce dà le sue
// caratteristiche a null (reason 'error') e gli altri vanno avanti. Solo lettura, niente rete, niente testo in uscita.
//
// Le cose che mettono insieme due livelli si fanno qui:
//   - O4 (interventi della persona): i permessi e i rifiuti di outcomes, più le correzioni (P6), le risposte alle
//     domande (P7) e le interruzioni (P8) di prompt, ciascuna contata una volta;
//   - il marcatore di un esperimento (K6), che l'estrattore prompt riconosce e toglie dalle sue caratteristiche.
//
// Gli hash dell'harness guardano solo la configurazione, non quello che è successo nella sessione: di H1 i modelli e
// l'effort per agente (non quante chiamate), di H4 gli hook configurati (non quanti sono partiti), di H6 che cosa c'è
// (non quante volte è stato lanciato), di H9 i plugin definiti e abilitati (non quelli usati); H10 (le decisioni sui
// permessi) è comportamento e non entra; di H3 i server per presenza (non quanti strumenti caricati, CMP-REAL-2). Così due
// sessioni con la stessa impalcatura hanno lo stesso hash.

const S = require('./session');
const { hmac, feat, none, weakest, isRecord } = require('./common');

// la versione degli estrattori: cambia quando cambia il catalogo o il modo di calcolare (K2 ricalcola o marca vecchie
// le impronte di una versione diversa). 2 (K7): C11 e O11 con il denominatore, insieme; le parti di preparazione degli
// esperimenti (experiments.js setupParts) non cambiano, quindi le corse già messe non risultano "ricalcolate" (CMP-STAT-30).
// 3 (CMP-REAL-1): le sessioni dell'app desktop (entrypoint claude-desktop, prompt con promptSource e turnOrigin 'sdk')
// sono interattive, non scripted (L1), e i loro prompt sono della persona (P1, la prima richiesta P2–P5 e P9, L2). Le
// impronte v2 di quelle sessioni erano sbagliate: si rifanno (history.js); la preparazione delle corse dell'app desktop
// già messe cambia (L1.kind, la prima richiesta) e risulta "ricalcolata", com'è giusto. Le altre sessioni non cambiano
// 4 (CMP-CLI-4): il prompt di una corsa del runner (claude -p, una riga di script con il marcatore) è la prima richiesta:
// le impronte v3 di quelle sessioni non avevano il marcatore né la prima richiesta, quindi non entravano nell'esperimento;
// si rifanno. Le altre sessioni non cambiano
const VERSION = 4;

const EXTRACTORS = ['prompt', 'context', 'harness', 'loop', 'outcomes'].map(l => require('./' + l));
const IDS = Object.fromEntries(EXTRACTORS.map(x => [x.LAYER, x.IDS]));
const HARNESS_IDS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9'];

// JSON con le chiavi in ordine (lo stesso valore dà sempre lo stesso testo)
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (isRecord(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}

const pick = (v, keys) => (isRecord(v) ? Object.fromEntries(keys.filter(k => k in v).map(k => [k, v[k]])) : v);
// la parte di configurazione di un elemento dell'harness (vedi in testa)
function configOf(id, f) {
  if (!f || f.value == null) return { none: f ? f.reason || null : null };
  const v = f.value;
  switch (id) {
    case 'H1': {
      const models = {};
      for (const k of Object.keys((v && v.models) || {})) {
        const i = k.lastIndexOf(':'); // l'agente può essere plugin:agente; il modello non ha ':'
        const agent = i > 0 ? k.slice(0, i) : k, model = i > 0 ? k.slice(i + 1) : '';
        (models[agent] = models[agent] || []).push(model);
      }
      // solo il capo: un sottoagente lanciato è comportamento (L3), e il suo modello sta già nel file dell'agente (H5)
      // (CMP-HARNESS-1)
      const effort = (v && v.effort) || {};
      return { lead: (models.lead || []).sort(), effort: effort.lead || null };
    }
    case 'H2': return pick(v, ['default']); // il modo usato alla fine è comportamento (CMP-HARNESS-1)
    // i server MCP per presenza: quanti strumenti e quali seguono gli strumenti differiti caricati (CMP-REAL-2)
    case 'H3': return { servers: Object.keys((v && v.tools) || {}).sort(), more: (v && v.more) || 0, unloaded: v && Number.isFinite(v.unloaded) ? v.unloaded : null };
    case 'H4': return pick(v, ['handlers', 'hmac', 'ours']);
    case 'H6': return pick(v, ['available', 'runner']);
    case 'H9': return pick(v, ['defined', 'enabled']);
    default: return v;
  }
}

// { hash, elements: { H1: hash, … } }
function harnessHash(secret, harness) {
  const elements = {};
  for (const id of HARNESS_IDS) elements[id] = hmac(secret, id + '\n' + canonical(configOf(id, harness && harness[id])));
  return { hash: hmac(secret, HARNESS_IDS.map(id => elements[id]).join('\n')), elements };
}

// gli elementi dell'harness che cambiano tra due impronte (solo gli id)
function harnessDiff(a, b) {
  const ea = (a && a.harnessHash && a.harnessHash.elements) || {}, eb = (b && b.harnessHash && b.harnessHash.elements) || {};
  return HARNESS_IDS.filter(id => ea[id] !== eb[id]);
}

// O4 completo: i conteggi di outcomes più P6, P7 (risposte) e P8 di prompt
function interventions(o4, prompt) {
  const parts = {}, labels = {};
  if (o4 && o4.value != null) {
    for (const [k, n] of Object.entries(o4.value)) { parts[k] = n; labels[k] = (o4.labels && o4.labels[k]) || o4.label; }
  }
  const add = (k, f, get) => { if (f && f.value != null) { const n = get(f.value); if (Number.isFinite(n)) { parts[k] = n; labels[k] = (f.labels && f.labels[k]) || f.label; } } };
  add('corrections', prompt && prompt.P6, v => v);
  add('answers', prompt && prompt.P7, v => v.answered);
  add('interruptions', prompt && prompt.P8, v => v);
  if (!Object.keys(parts).length) return o4 || none('no-source');
  const total = Object.values(parts).reduce((s, n) => s + (Number.isFinite(n) ? n : 0), 0);
  return feat({ ...parts, total }, weakest(...Object.values(labels)), { labels: { ...labels, total: weakest(...Object.values(labels)) } });
}

// l'impronta di una sessione. files: come Parcels.files (o S.filesOf); opts: { secret, platypus, now, log }
function fingerprint(files, { secret, platypus = null, now = () => Date.now(), log = null } = {}) {
  const ctx = S.open(files, { secret, platypus, now });
  const { layers, errors } = S.scan(ctx, EXTRACTORS, { ids: IDS, log });
  const prompt = layers.prompt || {};
  const marker = prompt._marker || null;
  delete prompt._marker;
  if (layers.outcomes) layers.outcomes.O4 = interventions(layers.outcomes.O4, prompt);
  return {
    version: VERSION,
    source: ctx.source,
    ...layers,
    harnessHash: harnessHash(secret, layers.harness),
    marker,
    errors,
  };
}

module.exports = { fingerprint, harnessHash, harnessDiff, canonical, configOf, VERSION, IDS, HARNESS_IDS };
