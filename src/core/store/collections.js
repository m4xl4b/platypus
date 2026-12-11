'use strict';
// Le collezioni dello storico di Platypus (S7 di docs/plans/2.13-storage.md): che cosa c'è in ognuna, con quali
// campi, quali indici e per quanto tempo. È l'unico posto dove si decide che cosa lo storico può contenere:
// la guardia (privacy.js) scarta tutto quello che non è scritto qui.
//
//   projects     i progetti: chiave, alias, remote senza credenziali, nome della cartella      per sempre (finché "dimentica")
//   lessons      le lezioni del Libro della bottega                                            180 giorni se di poco peso
//   steps        un fatto per ogni azione: quando, chi, che cosa, su che cosa, com'è finita    90 giorni
//   sessions     il riassunto di ogni sessione (con i numeri del pacco per sessione, 2.19)      365 giorni
//   feedback     i messaggi agli agenti (2.11) e che cosa è successo dopo                      365 giorni
//   experiments  il gruppo assegnato a ogni sessione per ogni funzione del feedback (S11)      365 giorni
//   risks        le azioni rischiose (2.14): regola, livello, prudenze, com'è finita            365 giorni
//   daily        le statistiche per giorno e per settimana (lo stats.json di prima)            per sempre (sono piccole)
//   parcels      il pacco di ogni chiamata a Claude (2.19): solo numeri, token per categoria   180 giorni
//   ledger       il registro di una sessione (2.20): chi ha approvato che cosa, in ordine       365 giorni
//   fingerprints l'impronta di ogni sessione (2.21): numeri, flag, nomi e hash per livello      365 giorni
//   kinds        i tipi di lavoro (2.21): id, versione, sessioni, regole come hash; mai i nomi   come le sessioni (sotto)
//   experiment_runs le corse degli esperimenti (2.21): id generati, preparazione come HMAC        365 giorni, come le sessioni
//   daily_lines  le righe del report giornaliero sugli schemi e sugli esperimenti (2.21, K8)   365 giorni, come le impronte
//
// Mai il testo: niente richieste, risposte, uscite dei comandi, contenuto dei file. Dove resta una riga
// ('excerpt') è perché l'ufficio la mostrava già (la prova di una lezione, la riga dell'errore, il titolo di un
// commit), e passa dal filtro dei segreti. 'note' è solo per le frasi che Platypus stesso ha scritto a un agente.

const { fail, isPlain } = require('./common');
const fingerprint = require('../compare/store');
const kinds = require('../compare/kinds');
const experiments = require('../compare/experiments');
const dailyLines = require('../compare/daily');

const DAY = 86400000;
const NUM = { '*': 'number' };

const COLLECTIONS = {
  projects: {
    projectField: '_id', // qui la chiave del progetto è l'_id
    fields: {
      name: 'string', remote: 'string', aliases: NUM, firstSeen: 'number', lastSeen: 'number',
      // del Libro: le lezioni dimenticate (id → quando) e le sessioni d'archivio già lette (id → fine)
      forgotten: NUM, learned: NUM, mute: 'boolean', // mute: "non parlare agli agenti di questo progetto" (2.11)
      guard: 'string', accepted: NUM, // la guardia (2.14, R8): off | on | auto, e le regole accettate come normali (id → quando)
    },
    indexes: [],
    retention: null,
  },
  lessons: {
    // _id: "<chiave del progetto>:<id della lezione>"; t: l'ultimo caso
    fields: {
      lesson: 'id', kind: 'string', key: 'excerpt', count: 'number', sessions: ['id'], first: 'number', last: 'number',
      evidence: [{ sid: 'id', t: 'number', agent: 'string', excerpt: 'excerpt' }], // i casi: rimandi ai passi, con la riga che l'ufficio mostra
      seen: ['string'], pinned: 'boolean', ignored: 'boolean',
    },
    indexes: [['project', 'kind']],
    retention: { days: 180, onlyIf: 'low-weight' }, // S10: solo sotto la soglia di peso e mai se fissate
  },
  steps: {
    // t: quando è cominciata l'azione
    fields: {
      session: 'id', agent: 'string', action: 'string', tool: 'string', target: 'path', outcome: 'string',
      err: 'excerpt',  // la firma normalizzata dell'errore (senza numeri, percorsi, testi tra virgolette)
      fail: 'string',  // che tipo di fallimento (test, build, comando…)
      cmd: 'excerpt',  // la forma del comando ("npm run test:e2e", mai gli argomenti dopo un flag: search.js), per la ricerca (S12b)
      phase: 'string', dur: 'number',
    },
    indexes: [['project', 't'], ['session', 't']], // la ricerca (S12b) scorre i passi del progetto dal più recente: le basta il primo
    retention: { days: 90 },
  },
  sessions: {
    // _id: l'id della sessione; t: l'inizio
    fields: {
      end: 'number', kind: 'string', model: 'string', effort: 'string', agents: 'number',
      actions: 'number', errors: 'number', surprises: 'number', claims: 'number', loops: 'number', stale: 'number', lessons: 'number',
      stuck: 'number', flaky: 'number', // fasi bloccate e comandi instabili (S12)
      risky_actions: 'number', missed_fears: 'number', scars: 'number', // la paura (2.14, R9): azioni di livello 2+, paure mancate, danni
      cost: 'number', tokens: 'number',
      // il pacco (2.19, C9): i numeri per sessione, dalle chiamate scritte in `parcels` (parcel/history.js). Quote in
      // percentuale dell'input di tutte le chiamate; l'affitto in token; le compattazioni per ora di lavoro
      fixed_share: 'number', tool_results_share: 'number', context_rent: 'number', compactions_per_hour: 'number', prompt_share: 'number',
    },
    indexes: [['project', 't']],
    retention: { days: 365 },
  },
  feedback: {
    // _id: l'id del messaggio; t: quando è stato mandato (o sarebbe stato mandato, in ombra)
    fields: {
      sid: 'id', agent: 'string', name: 'string', feature: 'string', mode: 'string', event: 'string', lessonId: 'id', tag: 'string', toolUseId: 'id',
      text: 'note', local: 'note', // la frase di Platypus all'agente, in inglese e nella lingua dell'ufficio
      about: { kind: 'string', cmd: 'excerpt', pat: 'excerpt', file: 'path' },
      group: 'string',             // con l'esperimento (S11): il gruppo della sessione
      outcome: 'string', at: 'number', why: 'excerpt',
    },
    indexes: [['project', 't'], ['feature', 't'], 'sid'],
    retention: { days: 365 },
  },
  experiments: {
    // _id: "<sessione>:<funzione>"; t: quando è stato assegnato
    fields: { sid: 'id', feature: 'string', group: 'string' },
    indexes: [['feature', 't']],
    retention: { days: 365 },
  },
  risks: {
    // _id: "<sessione>:<id dell'azione>", come i passi; t: quando l'azione è cominciata (2.14, fear.js)
    // Del comando resta la forma fissa della regola ("git reset --hard <ref>"), mai gli argomenti; target è relativo al progetto
    fields: {
      session: 'id', agent: 'string', name: 'string', tool: 'string', ruleIds: ['string'], level: 'number', // name: come l'agente si chiama in ufficio (R9)
      prudence: 'number', present: ['string'], missing: ['string'], missed: 'boolean', // missed: paura mancata (livello 2+ senza abbastanza prudenza)
      shape: 'excerpt', target: 'path',
      outcome: 'string', evidence: ['id'], at: 'number', // com'è finita: lo scrive chi guarda dopo (le cicatrici, R4)
      feedbackGroup: 'string',                            // il gruppo dell'esperimento sul messaggio "fear" (R7)
    },
    indexes: [['project', 't'], ['session', 't']],
    retention: { days: 365 },
  },
  parcels: {
    // _id: "<sessione>:<agente>:<n>" (n: il numero della chiamata per quell'agente); t: quando è arrivata la risposta.
    // Solo numeri (2.19, docs/plans/2.19-the-parcel.md C9): mai il testo dei blocchi, mai nomi di file. Le chiavi
    // di 'input', 'output' e 'cache' sono fisse; quelle di 'tools' sono i nomi degli strumenti ("Read", "mcp:github")
    fields: {
      session: 'id', agent: 'id', model: 'string', n: 'number',
      total: 'number', output: 'number',             // misurati: l'input intero (nuovo + cache) e l'output
      cache: { read: 'number', write: 'number', fresh: 'number' },
      input: {
        fixed: 'number', memory: 'number', 'your-prompt': 'number', 'history-text': 'number', 'history-thinking': 'number',
        'tool-calls': 'number', 'tool-results': 'number', reminders: 'number', 'hook-context': 'number', platypus: 'number', 'agent-mail': 'number', summary: 'number',
      },
      tools: NUM,                                     // i risultati degli strumenti per strumento
      out: { thinking: 'number', text: 'number', 'tool-calls': 'number' },
      cost: 'number', subscription: 'boolean', compact: 'boolean', sidechain: 'boolean',
    },
    indexes: [['project', 't'], ['session', 't']],
    retention: { days: 180 },
  },
  ledger: {
    // _id: "<sessione>:<agente>:…" (ledger.js); t: quando è successo. Il registro del report di sessione (2.20,
    // docs/plans/2.20-session-report.md P1): un documento per evento che conta per la ricostruzione, mai il testo.
    // Del testo resta solo lo sha256 (sha); di un comando la forma (cmd); dei file il percorso relativo. Le regole dei
    // permessi sono l'unica configurazione scritta: una riga ciascuna, dal filtro dei segreti.
    fields: {
      session: 'id', agent: 'id', kind: 'string', seq: 'number', at: 'number',
      // un'azione: lo strumento, su che cosa, la forma del comando, l'impronta dell'input, com'è finita
      tool: 'string', act: 'string', target: 'path', cmd: 'excerpt', sha: 'id', result: 'string', child: 'id', agentType: 'string',
      // chi l'ha approvata o rifiutata: i campi di permissionDecision e toolDenialKind di Claude Code (misurati)
      decision: 'string', by: 'string', reason: 'string', ruleSource: 'string', scope: 'string', category: 'string', breaker: 'string', denial: 'string',
      refusal: 'string', // senza permissionDecision (un Claude Code più vecchio): il testo fisso del rifiuto, user-text o permission-text
      level: 'number', riskIds: ['string'], effect: 'string', // il rischio dalla chiamata (risk.js): il livello, le regole, l'effetto di un comando (read, local, remote)
      mcpWrite: 'string', sandboxed: 'boolean',
      // un turno: chi l'ha cominciato; la modalità dei permessi; un'interruzione (anche da spegnimento)
      origin: 'string', mode: 'string', shutdown: 'boolean',
      // una risposta dall'ufficio: quale e dopo quanti millisecondi
      answer: 'string', latency: 'number',
      // una compattazione; un checkpoint dei file di Claude Code; il contatore dei rifiuti
      trigger: 'string', pre: 'number', post: 'number', file: 'path', version: 'number', backup: 'boolean', consecutive: 'number', total: 'number',
      // la sessione: versione di Claude Code e da dove è partita
      cc: 'string', entry: 'string',
      // le regole dei permessi in vigore ("<dove>: <regola>"), con l'impronta dell'elenco
      rules: { allow: ['excerpt'], deny: ['excerpt'], ask: ['excerpt'] }, hash: 'id',
      // il sigillo a fine sessione (P4): la testa della catena sui documenti della sessione, quanti, il primo e l'ultimo istante
      head: 'id', count: 'number', first: 'number', last: 'number',
      // un'esportazione del report (P5): la testa della sua catena e quali testi conteneva; mai il testo, mai la cartella
      kinds: ['string'],
    },
    indexes: [['project', 't'], ['session', 't']],
    retention: { days: 365 },
  },
  fingerprints: {
    // _id: l'id della sessione; t: il suo inizio. L'impronta della sessione (2.21, K2 di docs/plans/2.21-session-comparison.md):
    // i cinque livelli (prompt, context, harness, loop, outcomes) con le caratteristiche del catalogo, gli hash
    // dell'harness, la versione degli estrattori. I campi, uno per uno, sono in compare/store.js (FIELDS), con i soli tipi
    // stretti: number, boolean, name, hash, relpath, enum. Le mappe con chiavi libere sono elenchi di coppie { k, v }
    fields: fingerprint.FIELDS,
    // mk: l'HMAC del marcatore di un esperimento (K6), che gli esperimenti cercano per riconoscere le loro corse
    indexes: [['project', 't'], 'mk', 't'], // t da solo: il segno per l'archivio legge le impronte più recenti di tutti i progetti (K8, CMP-OFFICE-1)
    retention: { days: 365 },
  },
  kinds: {
    // _id: l'id del tipo (16 cifre esadecimali); t: quando è nato. I tipi di lavoro (2.21, K3): chi sta in quale tipo,
    // le regole automatiche (progetto, prima richiesta) come hash, la versione dei gruppi. I nomi scritti da Max non
    // stanno qui: sono nelle opzioni (decisione 6). I campi sono in compare/kinds.js (FIELDS). project: solo se il tipo
    // tocca un progetto solo; "Dimentica" passa comunque da compare/kinds.js, che guarda anche `projects`
    fields: kinds.FIELDS,
    indexes: [],
    // nessuna conservazione per data del tipo: le sue sessioni scadono come le sessioni, e un tipo vuoto se ne va
    // (compare/kinds.js prune, chiamato da retention.js)
    retention: null,
  },
  experiment_runs: {
    // _id: "<sessione>|office" o "<sessione>|marker"; t: l'inizio della sessione. Le corse degli esperimenti (2.21, K6):
    // gli id generati dell'esperimento e della variante, la versione degli estrattori, i quattro HMAC della preparazione
    // (uno per livello), quando e come è stata messa. Il nome, il compito, lo slug e i nomi delle varianti stanno nelle
    // opzioni (decisione 6), il marcatore non si salva mai (CMP-PRIV-13). I campi sono in compare/experiments.js (FIELDS).
    // La conservazione segue le sessioni, come le impronte (regola 6.3: almeno quanto le impronte)
    fields: experiments.FIELDS,
    indexes: ['experiment', 'sid'],
    retention: { days: 365 },
  },
  daily_lines: {
    // _id: "p:<tipo>:<rev>:<HMAC della riga e dell'esito>" o "e:<esperimento>"; t: quando è stata scritta. Le righe del
    // REPORT GIORNALIERO (2.21, K8): l'id del tipo (o dell'esperimento e delle varianti), la rev, l'esito, gli elementi
    // come nomi già ammessi nelle impronte (modelli, server MCP, skill, percorsi relativi, valori di elenchi chiusi) e i
    // numeri. Mai il nome di un tipo o di un esperimento scritto da Max: si legge dalle opzioni quando il report si mostra
    // (CMP-UX-21, CMP-PRIV-5). I campi sono in compare/daily.js (FIELDS). project: il primo dei progetti; "Dimentica"
    // passa comunque da compare/daily.js, che guarda anche `projects`. La conservazione segue le impronte
    fields: dailyLines.FIELDS,
    indexes: ['day', 'kind'],
    retention: { days: 365 },
  },
  daily: {
    // _id: "day:2026-11-19", "week:2026-W47", "last:<sessione>"; kind dice quale dei tre
    fields: {
      kind: 'string', day: 'string', week: 'string',
      // per giorno: i progetti per nome (come nel report) e i rilasci
      projects: { '*': { cost: 'number', tokens: 'number', completed: 'number', commits: 'number', prs: 'number', tests: 'number', sessions: ['id'], wing: 'string' } },
      releases: [{ t: 'number', kind: 'string', text: 'excerpt', url: 'excerpt', agent: 'string', project: 'string' }],
      alerts: 'number',
      // per settimana: i premi per tipo di agente
      types: { '*': { completed: 'number', errors: 'number', tools: 'number', cost: 'number' } },
      // per sessione: l'ultimo stato visto, per sommare solo le differenze
      last: { cost: 'number', tok: 'number', completed: 'number', cbt: NUM, err: NUM, tools: NUM, costType: NUM, rel: 'string', alerts: ['string'], name: 'string' },
    },
    indexes: ['kind'],
    retention: null,
  },
};
const NAMES = Object.keys(COLLECTIONS);

// i giorni di conservazione di ogni collezione: quelli scritti qui, o quelli scelti nelle opzioni
// ({ steps: 30, sessions: 0, … }: 0 o null = per sempre). Un valore che non ha senso è un errore.
function retentionOf(name, overrides) {
  const base = COLLECTIONS[name].retention;
  if (!overrides || !(name in overrides)) return base ? { ...base } : null;
  const v = overrides[name];
  if (v === null || v === 0) return null;
  if (!Number.isInteger(v) || v < 1 || v > 3650) fail('invalid-argument', `conservazione di ${name}: un numero intero di giorni tra 1 e 3650, oppure 0 per sempre (ricevuto ${JSON.stringify(v)})`);
  return { ...(base || {}), days: v };
}

// dichiara tutte le collezioni nello store. options.retention: i giorni scelti nelle opzioni, per collezione
function declareCollections(store, options = {}) {
  const overrides = options.retention;
  if (overrides !== undefined && overrides !== null) {
    if (!isPlain(overrides)) fail('invalid-argument', 'retention deve essere un oggetto { collezione: giorni }');
    for (const k of Object.keys(overrides)) if (!COLLECTIONS[k]) fail('invalid-argument', `conservazione: collezione sconosciuta ${JSON.stringify(k)}`);
  }
  for (const name of NAMES) {
    const c = COLLECTIONS[name];
    store.declare(name, { fields: c.fields, indexes: c.indexes, retention: retentionOf(name, overrides), projectField: c.projectField || 'project' });
  }
  return store;
}
// per le opzioni (S10): { nome: giorni di partenza, o 0 se per sempre }
function defaultRetention() {
  return Object.fromEntries(NAMES.map(n => [n, COLLECTIONS[n].retention ? COLLECTIONS[n].retention.days : 0]));
}

module.exports = { COLLECTIONS, NAMES, DAY, declareCollections, retentionOf, defaultRetention };
