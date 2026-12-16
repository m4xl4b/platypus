'use strict';
// Avvia il "cuore" dell'ufficio: stato + fonti + server HTTP locale (solo 127.0.0.1).
//   GET  /                   la pagina dell'ufficio
//   GET  /events             stream SSE dello stato (evento "replay" per il seminterrato)
//   GET  /api/shell/events   stream SSE per le shell: solo contatori e notifiche (notify.js)
//   POST /platypus-hook      eventi dagli hook di Claude Code (anche il vecchio /agent-office-hook). Gli hook arrivano
//                            solo su TLS e con la chiave degli hook (SEC-HOOK-1, secret.js); la stessa porta serve tutto
//   POST /platypus-hook/feedback  hook sincrono: quello che Platypus dice all'agente (o 204), sempre entro un tempo massimo
//   GET  /api/feedback/hooks  gli hook di feedback: installati o no, e le righe che l'installazione scriverebbe
//   POST /api/feedback/hooks  {action: install|uninstall, confirm: true}  li scrive o li toglie da settings.json
//   GET  /api/feedback/log    {sid|cwd|key}  i messaggi agli agenti di un progetto, mandati e in ombra
//   GET  /api/feedback/counts quanti messaggi per funzione negli ultimi 7 giorni
//   POST /api/demo           {on}
//   POST /api/cowork         {on}
//   GET/POST /api/settings   soglie degli avvisi, budget, prezzo di stima
//   GET  /api/archive        sessioni passate
//   POST /api/replay         {action: start|play|pause|speed|seek|stop, key, value, at} (at: parti da quel momento, in pausa)
//   POST /api/focus          {sid}   porta in primo piano la finestra della sessione
//   POST /api/resume         {key}   riprende una sessione chiusa in un nuovo terminale
//   POST /api/open-folder    {sid|key}
//   GET  /api/bottega        {sid|cwd|key}  il Libro della bottega del progetto (lezioni dedotte dai fatti)
//   GET  /api/bottega/list   i progetti che hanno un libro
//   GET  /api/bottega/claudemd  {sid|cwd|key}  anteprima della sezione per il CLAUDE.md e se si può scrivere
//   POST /api/bottega/claudemd  {sid|cwd|key, confirm: true, sha256}  la scrive tra i marcatori (con copia di sicurezza), solo se è ancora il testo dell'anteprima
//   POST /api/bottega        {sid|cwd, action: pin|ignore|unignore|forget, id}
//   POST /api/bottega/learn  {sid|cwd}  impara dalle sessioni passate del progetto (in background)
//   GET  /api/bottega/hints  {sid}  cosa direbbe il Nonno adesso: azioni in corso che corrispondono a una lezione
//   GET  /api/embed          il motore del significato: fonte in uso, stato di ogni fonte, cache (vedi embed/)
//   GET  /api/grounding      {sid, aid, replay}  mappa contro territorio: ricordi scaduti, modifiche alla cieca, percorsi inventati, affermazioni, sorprese
//   GET  /api/parcel         {sid, aid, from, limit}  il pacco (2.19): le chiamate a Claude con i token per categoria, i più pesanti
//   GET  /api/parcel/call    {sid, aid, n, text}  i blocchi di una chiamata; il testo solo con text=1, riletto ora dal transcript
//   GET  /api/parcel/block   {sid, aid, i}  il testo di un blocco, riletto ora dal transcript
//   GET  /api/mail           {sid}  le lettere tra gli agenti: compito, consumo, risposta, rapporto di compressione
//   GET  /api/mail/letter    {sid, id, text}  una lettera; prompt e risposta solo con text=1
//   GET  /api/hello          {n}  il saluto: la prova che questo è il Platypus dell'utente, e un numero per chiedere la sessione
//   POST /api/session        {nonce, proof}  una sessione per chi conosce il gettone dell'installazione (secret.js)
//                            {ticket}  oppure per chi porta un biglietto: vale una volta, per 30 secondi
//   POST /api/ticket         un biglietto da mettere nell'indirizzo che si dà al sistema per aprire il browser
//   GET  /api/kinds          i tipi di lavoro (2.21, K3): chi sta in quale tipo, i nomi dati da Max; mai un risultato
//   POST /api/kinds          {op: create|assign|unassign|rename|merge|split, kind, kinds, sessions, name}
//   GET  /api/compare        {a, b, compute}  CONFRONTA due sessioni (2.21, K4): che cosa è cambiato per livello, gli esiti
//                            affiancati, una frase prudente; le impronte che mancano si calcolano (compute=0: solo lettura)
//                            {card, compute}  la carta d'identità di una sessione e il segno HARNESS CAMBIATO (K8);
//                            {signs}  le sessioni dell'archivio con il segno, solo dalle impronte già nello storico (K8)
//   GET  /api/patterns       {kind | project, rev, n, last}  gli SCHEMI (2.21, K5): elementi contro esiti in molte sessioni,
//                            con la correzione per molti confronti; niente si salva
//   GET  /api/experiments    {id}  gli ESPERIMENTI (2.21, K6): senza id le definizioni e le corse, con id i risultati
//   POST /api/experiments    {op: create|edit|tag|untag|resolve|delete, id, name, task, slug, variants, control, primary, delta, sid, variant, how, keep}
// Tutte le /api/* e i due stream vogliono una sessione (X-Platypus-Session, o ?s= per gli stream): SEC-HTTP-1.

const { dataDir } = require('../paths');
const http = require('http');
const https = require('https');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { OfficeState, DEFAULT_SETTINGS, displayName } = require('./state');
const worldmap = require('./worldmap');
const semantic = require('./semantic');
const { Embedder } = require('./embed');
const grounding = require('./grounding');
const statePatch = require('./state-patch');
const surprise = require('./surprise');
const { Bottega, digest, hints, sectionReport, projectKey, normDir } = require('./bottega');
const claudemd = require('./claudemd');
const { TranscriptWatcher, SessionRegistry, claudeDir, findCoworkBases } = require('./sources');
const { Weather } = require('./weather');
const { describeTool } = require('./describe');
const crypto = require('crypto');
const i18n = require('../i18n');
const { tr } = i18n;
const { Demo } = require('./demo');
const { listArchive, findSessionFile, Replay } = require('./archive');
const { Parcels } = require('./parcel');
const { ParcelHistory } = require('./parcel/history');
const { FingerprintHistory } = require('./compare/history');
const { Kinds, cleanNames: cleanKindNames, SID_RE: CMP_SID_RE } = require('./compare/kinds');
const { Experiments, cleanDefs: cleanExperimentDefs } = require('./compare/experiments');
const compareDiff = require('./compare/diff');
const comparePatterns = require('./compare/patterns');
const { Daily } = require('./compare/daily');
const { Cards } = require('./compare/card');
const { Ledger, inputSha } = require('./ledger');
const sessionReport = require('./session-report');
const { buildDemo: buildDemoParcels } = require('./parcel/demo');
const osint = require('./osint');
const { watchableDir, hookDir } = require('./localpath');
const wsl = require('./wsl');
const { Stats } = require('./stats');
const { History } = require('./history');
const { runRetention } = require('./retention');
const experiments = require('./experiments');
const fear = require('./fear');
const guard = require('./guard');
const historyQuery = require('./history-query');
const search = require('./search');
const { demoHistoryStore } = require('./demo-history');
const { buildCompareDemo, SID_PREFIX: DEMO_CMP_PREFIX } = require('./compare/demo');
const hooks = require('./hooks');
const feedback = require('./feedback');
const { FeedbackLog, MemoryFeedbackLog } = require('./feedbacklog');
const outcomes = require('./outcomes');
const { Notifier } = require('./notify');
const secret = require('./secret');
require('./feedback-rules'); // aggiunge le regole a feedback.RULES

const DEFAULT_PORT = Number(process.env.PLATYPUS_PORT) || 47800;
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
// pagine dell'ufficio: solo script e risorse del server locale (un'eventuale iniezione di HTML non potrebbe eseguire
// nulla), stili solo dai fogli del server (niente attributi style né <style>: i valori che cambiano li mette il codice
// con el.style.x = …, che la CSP non blocca; SEC-XSS-3), e mai dentro un iframe di un'altra pagina
// (nessuno può farti cliccare "SÌ" su un permesso nascondendo l'ufficio sotto la sua pagina)
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

const KINDS_BODY = 64 * 1024; // il corpo di POST /api/kinds: 200 sessioni e un nome ci stanno larghi
const EXPERIMENTS_BODY = 64 * 1024; // il corpo di POST /api/experiments: un esperimento con sei varianti ci sta largo
function defaultSettingsPath() { return path.join(dataDir(), 'settings.json'); }
function loadSettings(p) { try { return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(p, 'utf8')) }; } catch { return { ...DEFAULT_SETTINGS }; } }
function saveSettings(p, s) { try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(s, null, 2)); } catch {} }

// i sottoagenti di una sessione della demo per i suoi transcript finti (2.19.1, K4): tutti quelli partiti con una
// chiamata Agent, di ogni tipo (prima solo i general-purpose: la posta del motore ne perdeva), con chi li ha mandati;
// non quelli di un Workflow, che nessuna chiamata Agent fa partire
function demoParcelSubs(s, max = 12) {
  if (!s || !s.subs) return [];
  return [...s.subs.values()].filter(x => x && !x.workflow).slice(0, max)
    .map(x => ({ id: x.id, type: x.type || '', desc: x.desc || x.description || '', parent: x.parentId && x.parentId !== x.id ? x.parentId : 'main' }));
}

function startCore({ port = DEFAULT_PORT, base, includeCowork = true, settingsPath = defaultSettingsPath(), secretDir = path.dirname(settingsPath), fetch: fetchImpl, osLocale } = {}) {
  const initialSettings = loadSettings(settingsPath);
  // i nomi dei tipi di lavoro (2.21, K3, decisione 6): nelle opzioni ma fuori dallo stato, che va alla pagina a ogni
  // aggiornamento; li tiene compare/kinds.js e li dà solo GET /api/kinds
  const kindNames = cleanKindNames(initialSettings.kindNames);
  delete initialSettings.kindNames;
  // gli esperimenti (2.21, K6, CMP-PRIV-5): nomi, compito, slug e varianti, come i nomi dei tipi: nelle opzioni, fuori
  // dallo stato; li tiene compare/experiments.js e li dà solo GET /api/experiments
  const experimentDefs = cleanExperimentDefs(initialSettings.experiments);
  delete initialSettings.experiments;
  i18n.setLang(i18n.resolveLang(initialSettings.lang, osLocale));
  const state = new OfficeState({ settings: initialSettings });
  // lo storico (store): accanto alle opzioni, in platypus.db. Se non si apre si va avanti in memoria e l'ufficio lo dice
  const history = new History({ dir: path.dirname(settingsPath), settings: initialSettings });
  // ogni azione finita diventa un passo nello storico; i riassunti delle sessioni ogni minuto e alla chiusura
  state.on('step', (s, a, step) => { try { history.recordStep(s, a, step); } catch {} });
  state.on('risk', (s, a, step) => { try { history.recordRisk(s, a, step, displayName(a)); } catch {} }); // le azioni rischiose (2.14)
  // prima il pacco di ogni chiamata (2.19, C9: parcel/history.js), che dà i suoi numeri per sessione al riassunto
  let dailyLines = null; // le righe del report giornaliero su schemi ed esperimenti (2.21, K8): sotto, con gli SCHEMI
  const summaryTimer = setInterval(() => {
    try { parcelHistory.sweep(state); } catch {}
    try { ledger.sweep(state); } catch {}
    try { history.summarize(state, { counts: sessionCounts }); } catch {}
    try { fingerprints.sweep(state); } catch {} // dopo il riassunto: l'impronta legge la sessione dallo storico
    // dopo le impronte: un giro al più ogni 5 minuti, una vista alla volta, mai nel percorso degli eventi (K8)
    try { if (dailyLines) dailyLines.sweep().catch(() => {}); } catch {}
  }, 60000);
  summaryTimer.unref && summaryTimer.unref();
  const stats = new Stats(state, { store: history.store }); // nello storico, collezione daily
  // il Libro della bottega, nello storico. La cartella di un progetto (lo storico non la tiene) la cerca il motore
  const bottega = new Bottega({ store: history.store, keys: history.keys, cwdOf: projectFolder, isDemo: cwd => isDemoCwd(cwd) });
  // le notifiche (attese, avvisi, report): le decide il motore, le mostra la shell
  // (shellInfo: le voci del menu dei gusci esterni; si chiama solo più tardi, quando hook e demo esistono già)
  const notifier = new Notifier(state, {
    stats, memo: { get: k => history.store.getMeta(k), set: (k, v) => history.store.setMeta(k, String(v)) }, // nello storico, non in notify.json
    shellInfo: () => ({ hooks: hooksInstalled(), demo: demo.on, cowork: !!state.includeCowork, base: base || claudeDir() }),
  }).start();
  // il libro impara dalle sessioni aperte: gli stessi fatti della mappa, una volta al minuto
  // (i casi già visti non contano due volte; la demo ha il suo libro finto)
  // e, per ogni progetto aperto, rilegge da sé le sessioni passate (una volta ogni 6 ore: quelle già lette non si rileggono)
  const ARCHIVE_EVERY = 6 * 3600000, archived = new Map();
  function learnLive() {
    let n = 0;
    const learning = !!state.settings.bottegaLearn;
    for (const s of state.sessions.values()) {
      if (!s.cwd) continue;
      // le cicatrici (2.14): il danno visto dopo un'azione rischiosa va sul passo (anche nella demo, per l'ufficio)
      // e nel suo evento nello storico (la demo non scrive: recordRisk la salta). Vale anche se il Libro non impara
      try { const agents = agentsOf(s); for (const sc of fear.markScars(s, agents)) history.recordRisk(s, { id: sc.agent }, sc.step, sc.agentName); } catch {}
      if (s.demo || !learning) continue;
      try { const agents = agentsOf(s); if (agents.length) n += bottega.learn(s.cwd, digest(s, agents)); } catch {}
      const key = projectKey(s.cwd);
      if (Date.now() - (archived.get(key) || 0) < ARCHIVE_EVERY) continue;
      archived.set(key, Date.now());
      try { bottega.learnFromArchive(s.cwd, { base, settings: state.settings, liveIds: liveIds() }); } catch {}
    }
    return n;
  }
  const learnTimer = setInterval(learnLive, 60000);
  learnTimer.unref && learnTimer.unref();
  const learnSoon = setTimeout(learnLive, 15000); // le sessioni aperte all'avvio non aspettano il primo minuto
  learnSoon.unref && learnSoon.unref();
  state.includeCowork = !!includeCowork;
  const watcher = new TranscriptWatcher(state, { base });
  const registry = new SessionRegistry(state, watcher, { base });
  const demo = new Demo(state, { bottega, feedback: j => feedbackAnswer(j), dropFeedback: () => dropDemoFeedback() });
  const weather = new Weather(state, fetchImpl ? { fetch: fetchImpl } : {});
  const clients = new Set();
  let replay = null;

  // ---- sessioni Cowork dell'app desktop: cartelle trovate sotto %APPDATA%\Claude ecc.
  const coworkWatchers = new Map(); // base -> TranscriptWatcher
  const ACTIVE_MS = 36 * 3600 * 1000; // seguiamo solo le cartelle usate nelle ultime 36 ore
  function scanCowork() {
    let r;
    try { r = findCoworkBases(state.settings.coworkDirs, [base || claudeDir()]); } catch (e) { r = { roots: [], bases: [], error: e.message }; }
    const now = Date.now();
    for (const b of r.bases) {
      if (coworkWatchers.has(b.path) || now - (b.newest || 0) > ACTIVE_MS) continue;
      if (b.meta && b.meta.isArchived === true) continue; // archiviata nell'app: non la seguiamo
      const w = new TranscriptWatcher(state, { base: b.path, forceCowork: true });
      coworkWatchers.set(b.path, w);
      w.start();
    }
    // i titoli dell'app (arrivano dai metadati della sessione): subito, e di nuovo quando i transcript appena aperti hanno creato le sessioni
    const applyMeta = () => { for (const b of r.bases) if (b.meta) state.applyCoworkMeta(b.meta); };
    applyMeta();
    const t = setTimeout(applyMeta, 6000); if (t.unref) t.unref();
    state.coworkScan = {
      t: now,
      roots: r.roots,
      bases: r.bases.slice(0, 40).map(b => ({ path: b.path, files: b.files, newest: b.newest, watched: coworkWatchers.has(b.path) })),
      found: r.bases.length,
      watched: coworkWatchers.size,
    };
  }
  const coworkTimer = setInterval(scanCowork, 90 * 1000);

  // ---- altre installazioni di Claude Code sullo stesso computer: cartelle indicate nelle opzioni
  // o in PLATYPUS_CLAUDE_DIRS, e su Windows le distribuzioni WSL accese (\\wsl.localhost\<distro>\home\<utente>\.claude)
  const extraWatchers = new Map();
  // (src/core/wsl.js; SEC-DATA-6: di base solo l'utente predefinito di ogni distribuzione; PLATYPUS_NO_WSL=1 le salta tutte)
  const wslClaudeDirs = () => wsl.wslClaudeDirs({ allUsers: !!state.settings.wslAllUsers });
  async function scanExtraClaude() {
    const list = String(state.settings.claudeDirs || '') + ';' + (process.env.PLATYPUS_CLAUDE_DIRS || '');
    // SEC-DATA-3: anche i valori salvati da una versione precedente o messi nell'ambiente: mai una cartella di rete
    const dirs = list.split(/[;\n]/).map(x => x.trim().replace(/^"|"$/g, '')).filter(Boolean).filter(watchableDir).concat(await wslClaudeDirs().catch(() => []));
    const main = path.resolve(base || claudeDir()).toLowerCase();
    for (const d of new Set(dirs)) {
      const abs = path.resolve(d.replace(/^~(?=$|[\\/])/, os.homedir()));
      if (abs.toLowerCase() === main || extraWatchers.has(abs) || !fs.existsSync(path.join(abs, 'projects'))) continue;
      const w = new TranscriptWatcher(state, { base: abs });
      extraWatchers.set(abs, w);
      w.start();
    }
    state.extraClaude = [...extraWatchers.keys()];
  }
  const extraTimer = setInterval(() => scanExtraClaude().catch(() => {}), 120 * 1000);

  // ---- il pacco (2.19): che cosa parte verso Claude a ogni chiamata e che cosa torna, dai transcript (src/core/parcel)
  // Il transcript di una sessione: quello che un osservatore sta già leggendo, o quello con quel nome nella cartella
  // la demo (C10): i suoi transcript finti nascono alla prima domanda, nella cartella dei dati, e spariscono con lei
  const demoParcelDir = path.join(dataDir(), 'demo-parcel');
  let demoParcels = null;
  function demoParcel(sid) {
    if (!demo.on) {
      if (demoParcels) { for (const k of Object.keys(demoParcels)) parcels.forget(k); demoParcels = null; try { fs.rmSync(demoParcelDir, { recursive: true, force: true }); } catch {} }
      return null;
    }
    if (!demoParcels) {
      const sa = state.sessions.get(demo.ids.a), sd = state.sessions.get(demo.ids.d);
      try {
        fs.rmSync(demoParcelDir, { recursive: true, force: true });
        demoParcels = buildDemoParcels(demoParcelDir, { a: sa && { sid: sa.id, cwd: sa.cwd, subs: demoParcelSubs(sa) }, d: sd && { sid: sd.id, cwd: sd.cwd, subs: demoParcelSubs(sd) } });
      } catch { demoParcels = {}; }
      for (const [k, v] of Object.entries(demoParcels)) parcels.register(k, { ...v, source: (state.sessions.get(k) || {}).kind === 'cowork' ? 'cowork' : 'code' });
    }
    return demoParcels[sid] || null;
  }
  function locateSession(sid) {
    const s = state.sessions.get(sid) || (replay && replay.state && replay.state.sessions.get(sid));
    if (s && s.demo) return demoParcel(sid);
    demoParcel(''); // la demo è finita: si toglie quello che aveva lasciato
    const cwd = (s && s.cwd) || '';
    // C8: le sessioni Cowork locali passano dallo stesso parser; home è la loro cartella .claude (per la memoria)
    for (const w of [watcher, ...extraWatchers.values()]) {
      for (const [p, rec] of w.files) if (rec.sessionId === sid && !rec.agentId && !rec.journal && !rec.runId) return { main: p, cwd, home: w.base, source: 'code' };
    }
    for (const w of coworkWatchers.values()) {
      for (const [p, rec] of w.files) if (rec.sessionId === sid && !rec.agentId && !rec.journal && !rec.runId) return { main: p, cwd, home: w.base, source: 'cowork' };
    }
    const p = findSessionFile(base, sid);
    if (p) return { main: p, cwd, home: base || claudeDir(), source: 'code' };
    // una sessione Cowork locale non più seguita (più vecchia di 36 ore): nelle cartelle trovate dall'ultima ricerca
    for (const b of ((state.coworkScan && state.coworkScan.bases) || []).slice(0, 40)) {
      const q = findSessionFile(b.path, sid);
      if (q) return { main: q, cwd, home: b.path, source: 'cowork' };
    }
    return null;
  }
  const parcels = new Parcels({ locate: locateSession, claudeHome: base || claudeDir(), subscription: () => state.settings.parcelBilling !== 'api' });
  // il pacco nello storico (C9): le chiamate delle sessioni vere, solo numeri, e le letture pesanti per il Libro
  const parcelHistory = new ParcelHistory({
    history, parcels,
    learn: (cwd, cases) => (state.settings.bottegaLearn ? bottega.learn(cwd, cases) : 0),
    nameOf: (s, aid) => { const a = aid === 'main' ? s.main : s.subs.get(aid); return a ? displayName(a) : aid; },
    log: msg => console.error('[platypus] ' + msg),
  });
  // il registro delle sessioni (2.20, P1): chi ha approvato che cosa, in ordine; anche i transcript del passato
  const ledger = new Ledger({ history, parcels, base: base || claudeDir(), log: msg => console.error('[platypus] ' + msg) });
  // l'impronta di ogni sessione (2.21, K2): a fine sessione, a richiesta, e il passato poco alla volta. La chiave degli
  // hash (compare-key, secret.js) si legge la prima volta che serve
  let compareKey = null;
  const fingerprints = new FingerprintHistory({
    history, parcels,
    secret: () => compareKey || (compareKey = secret.loadCompareKey(secretDir)),
    settings: () => state.settings,
    guardOf: cwd => bottega.guardOf(cwd),
    log: msg => console.error('[platypus] ' + msg),
  });
  let cmpExperiments = null; // gli ESPERIMENTI (K6), sotto: i tipi li chiedono per sapere quali sessioni stanno in uno (experiments è già il modulo della S11)
  // i tipi di lavoro (2.21, K3): un tipo per sessione; i nomi stanno nelle opzioni, con le altre
  const kinds = new Kinds({
    history,
    secret: () => compareKey || (compareKey = secret.loadCompareKey(secretDir)),
    names: kindNames,
    saveNames: names => saveSettings(settingsPath, { ...state.settings, kindNames: names, experiments: cmpExperiments ? cmpExperiments.saved() : experimentDefs }),
    // il marcatore o l'ufficio di un esperimento vince sul tipo (K6, regola 5.1)
    experimentOf: sid => (cmpExperiments ? cmpExperiments.experimentOf(sid) : null),
    log: msg => console.error('[platypus] ' + msg),
  });
  // gli SCHEMI (2.21, K5): molte sessioni di un tipo o di un progetto, con la cache per ambito (compare/patterns.js)
  const patterns = new comparePatterns.Patterns({ history, kinds });
  // gli ESPERIMENTI (2.21, K6): le definizioni nelle opzioni, le corse nello storico (experiment_runs)
  cmpExperiments = new Experiments({
    history,
    secret: () => compareKey || (compareKey = secret.loadCompareKey(secretDir)),
    defs: experimentDefs,
    saveDefs: defs => saveSettings(settingsPath, { ...state.settings, kindNames: kinds.names(), experiments: defs }),
    fingerprintOf: sid => fingerprintOf(sid),
    liveOf: sid => { const s = state.sessions.get(sid); return !!(s && !s.ended); },
    officeOf: sid => { const s = state.sessions.get(sid); return s ? { project: s.demo ? null : history.keys.keyNow(s.cwd), t: s.createdAt || 0, demo: !!s.demo } : null; },
    onChange: () => { kinds.invalidate(); patterns.invalidate(); },
    log: msg => console.error('[platypus] ' + msg),
  });
  // le righe del REPORT GIORNALIERO su schemi ed esperimenti (2.21, K8): solo id, chiavi e numeri nello storico; i nomi
  // si leggono dalle opzioni quando il report si mostra
  dailyLines = new Daily({
    history, kinds, patterns, experiments: cmpExperiments,
    secret: () => compareKey || (compareKey = secret.loadCompareKey(secretDir)),
    log: msg => console.error('[platypus] ' + msg),
  });
  patterns.notedOf = (kindId, rev) => dailyLines.notedFor(kindId, rev); // "notata nel report del …" negli SCHEMI
  // i nomi per le righe del report: dalle opzioni e dai progetti, al momento
  function dailyNames() {
    let src = new Map();
    try { src = new Map(kinds.kinds().map(k => [k.id, k.source])); } catch {}
    return {
      kind: id => kinds.nameOf(id),
      kindSource: id => src.get(id) || null,
      project: key => { try { const p = history.store.collection('projects').get(key); return p && typeof p.name === 'string' ? p.name : null; } catch { return null; } },
      experiment: id => { const d = cmpExperiments.defs[id]; return d ? { name: d.name, variants: Object.fromEntries(d.variants.map(v => [v.id, v.name])) } : null; },
      changed: (id, rev) => kinds.changedSince(id, rev),
    };
  }
  // per le viste di K4: l'impronta di una sessione dallo storico, calcolata se manca o è vecchia (una Promise). Due
  // richieste per la stessa sessione mentre si calcola aspettano lo stesso calcolo
  const fpInflight = new Map();
  function fingerprintOf(sid, { compute = true } = {}) {
    if (!compute) return fingerprints.fingerprintOf(sid, { compute, state });
    if (fpInflight.has(sid)) return fpInflight.get(sid);
    const p = fingerprints.fingerprintOf(sid, { compute, state }).finally(() => fpInflight.delete(sid));
    fpInflight.set(sid, p);
    return p;
  }
  // la CARTA D'IDENTITÀ di una sessione e il segno HARNESS CAMBIATO (2.21, K8): GET /api/compare?card=<sid> e ?signs=1
  const cards = new Cards({
    history,
    // una sessione viva si calcola in memoria e non si scrive (regola 3.5 dello statistico K8: "finora")
    fingerprintOf: (sid, o) => (o.store === false ? fingerprints.fingerprintOf(sid, { compute: o.compute, state, store: false }) : fingerprintOf(sid, { compute: o.compute })),
    experimentOf: sid => (cmpExperiments ? cmpExperiments.experimentOf(sid) : null),
    liveOf: sid => { const s = state.sessions.get(sid); return !!(s && !s.ended && !s.demo); },
    projectOf: sid => { const s = state.sessions.get(sid); return s && s.cwd && !s.demo ? history.keys.keyNow(s.cwd) : null; },
  });
  // CONFRONTA due sessioni (2.21, K4): GET /api/compare?a=&b=&compute=0|1. Gli errori sono codici, mai l'ingresso;
  // in uscita solo quello che tengono le impronte (numeri, flag, nomi, etichette) e le parole di compare/diff.js
  // w: il mondo della demo (compare/demo.js) per le sue sessioni; senza, lo storico vero
  async function compareSessions(q, w = null) {
    const H = w ? w.history : history, K = w ? w.kinds : kinds, fpOf = w ? sid => w.fingerprintOf(sid) : fingerprintOf;
    const ids = [q.get('a') || '', q.get('b') || ''];
    if (!ids.every(s => CMP_SID_RE.test(s))) return { status: 400, body: { ok: false, reason: 'session' } };
    if (ids[0] === ids[1]) return { status: 400, body: { ok: false, reason: 'same' } };
    if (ids.some(s => { const live = state.sessions.get(s); return live && live.demo; })) return { status: 409, body: { ok: false, reason: 'demo' } };
    const compute = q.get('compute') !== '0';
    try { H.flush(); } catch {}
    const got = await Promise.all(ids.map(s => fpOf(s, { compute })));
    const missing = got.findIndex(g => g.status === 'missing' || g.status === 'invalid');
    if (compute && missing >= 0) return { status: 404, body: { ok: false, reason: 'missing', side: missing === 0 ? 'a' : 'b' } };
    const fresh = got.some(g => g.status === 'computed');
    const sides = ids.map((sid, i) => {
      const g = got[i], fp = g.fingerprint;
      let doc = null, projectName = null;
      try { doc = H.store.collection('fingerprints').get(sid); } catch {}
      // un'impronta non salvata (sessione che Platypus non conosce): l'istante e la chiave del progetto dal calcolo
      let t = (doc && Number(doc.t)) || (g.stored === false && Number(g.t)) || 0;
      if (!t) { try { const d = H.store.collection('sessions').get(sid); t = (d && Number(d.t)) || 0; } catch {} }
      try { const p = doc && doc.project ? H.store.collection('projects').get(doc.project) : null; if (p && typeof p.name === 'string') projectName = p.name; } catch {}
      let kind = { id: null, rev: 0, source: null };
      try { const k = K.kindOf(sid, { fresh }); kind = { id: k.id || null, rev: k.rev || 0, source: k.source || null }; } catch {}
      // stored false: calcolata in memoria, non nello storico (sessione che Platypus non conosce, CMP-COMPARE-1)
      return { sid, status: g.status, stored: g.stored !== false, t, project: projectName, projectKey: (doc && typeof doc.project === 'string' && doc.project) || (g.stored === false && typeof g.project === 'string' && g.project) || null, version: fp ? fp.version : null, source: (fp && fp.source) || null, skipped: (fp && fp.skipped) || null, old: !!(fp && fp.old), kind, fp };
    });
    // A è la più vecchia: le due sessioni "differiscono", e A viene prima nel tempo
    if (sides[0].t && sides[1].t && sides[1].t < sides[0].t) sides.reverse();
    let why = null;
    // compute=0: l'impronta non c'è, o è di una versione vecchia che il calcolo rifarebbe
    if (sides.some(s => !s.fp || (!compute && s.status === 'old'))) why = 'pending';
    else if (sides.some(s => s.skipped || !s.fp.prompt)) why = 'skipped';
    else if (sides[0].version !== sides[1].version) why = 'version';
    const relation = compareDiff.kindRelation(sides[0].kind, sides[1].kind);
    // il nome di un tipo: quello dato da Max, o una descrizione (stessa prima richiesta nel progetto, o senza nome)
    const nameOfKind = s => (s.kind.id ? K.nameOf(s.kind.id) || (s.kind.source === 'p9' ? tr('Stessa prima richiesta · {project}', { project: s.project || tr('progetto') }) : tr('Tipo senza nome · {tag}', { tag: s.kind.id.slice(0, 4) })) : null);
    const kindName = relation === 'same' ? nameOfKind(sides[0]) : null;
    // un tipo "stessa prima richiesta" senza nome: la frase dice solo quello, con il progetto (K10)
    const kindFirst = relation === 'same' && sides[0].kind.source === 'p9' && !K.nameOf(sides[0].kind.id) ? (sides[0].project || tr('progetto')) : null;
    const kindNames = relation === 'different' ? { a: nameOfKind(sides[0]), b: nameOfKind(sides[1]) } : null;
    const canon = k => { try { return H.keys && typeof H.keys.canonical === 'function' ? H.keys.canonical(k) : k; } catch { return k; } };
    const pk = sides.map(s => (s.projectKey ? canon(s.projectKey) : null));
    const projects = { a: sides[0].project, b: sides[1].project, same: pk[0] && pk[1] ? pk[0] === pk[1] : null };
    const body = { ok: true, a: null, b: null, relation, kindName, kindNames, projects, why, result: null };
    ['a', 'b'].forEach((k, i) => { const { fp, projectKey, ...rest } = sides[i]; body[k] = rest; });
    if (!why) body.result = compareDiff.describe(compareDiff.diff(sides[0].fp, sides[1].fp), { kind: relation, kindName, kindNames, projects, kindFirst });
    return { status: 200, body };
  }
  // il report di una sessione (2.20, P5): costruito a richiesta, dal transcript o dal registro; Cowork resta fuori
  function sessionReportOf(sid, options = {}) {
    if (typeof sid !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(sid)) return { error: 'session', status: 400 };
    const s = state.sessions.get(sid);
    let files = null;
    try { files = parcels.files(sid); } catch {}
    if ((files && files.source === 'cowork') || (s && s.kind === 'cowork')) return { error: 'cowork', status: 409 };
    try { history.flush(); } catch {}
    const report = sessionReport.make(sid, { files, store: history.store, base: base || claudeDir(), options, title: s && s.title ? String(s.title).slice(0, 200) : null, demo: !!(s && s.demo) });
    return report ? { report, files } : { error: 'session', status: 404 };
  }
  const cwdOf = sid => { const s = state.sessions.get(sid); return s && !s.demo ? s.cwd : ''; };
  let stopping = false;

  // ---- permessi approvabili dall'ufficio: l'hook PermissionRequest resta in attesa della tua risposta
  const approvals = new Map(); // id -> {id, sid, agentId, tool, text, suggestions, res, timer}
  state.approvals = approvals;
  const HOLD_SKIP = new Set(['AskUserQuestion']);
  // SEC-HTTP-4: un tetto a quello che resta aperto. Stream della pagina (finestre dell'ufficio, mini, schede del browser),
  // stream dei gusci, permessi tenuti in attesa: molto più di quanto serve, ma non senza fine
  const LIMITS = { streams: 32, shellStreams: 8, approvals: 50 };
  function holdPermission(j, req, res) {
    const wait = Math.max(5, Math.min(600, Number(state.settings.approveWaitSec) || 120));
    const id = crypto.randomBytes(6).toString('hex');
    const ap = {
      id, sid: j.session_id, agentId: j.agent_id || 'main', tool: j.tool_name || '',
      text: describeTool(j.tool_name, j.tool_input), suggestions: Array.isArray(j.permission_suggestions) ? j.permission_suggestions : null,
      res, t: Date.now(), sha: inputSha(j.tool_input),
    };
    ap.always = !!(ap.suggestions && ap.suggestions.length);
    // 2.14 (R6): il rischio l'ha appena calcolato state.applyHook sull'agente
    try { const s = state.sessions.get(ap.sid); const a = s && (ap.agentId === 'main' ? s.main : s.subs.get(ap.agentId)); ap.risk = (a && a.permRisk) || null; } catch { ap.risk = null; }
    ap.timer = setTimeout(() => finishApproval(id, null), wait * 1000);
    approvals.set(id, ap);
    // se rispondi nel terminale, Claude Code chiude l'hook: togliamo la richiesta
    res.on('close', () => { if (approvals.get(id) === ap) { clearTimeout(ap.timer); approvals.delete(id); try { ledger.office(ap, 'elsewhere', { cwd: cwdOf(ap.sid) }); } catch {} state.touch(); } });
    state.touch();
  }
  function finishApproval(id, decision) {
    const ap = approvals.get(id);
    if (!ap) return false;
    clearTimeout(ap.timer);
    approvals.delete(id);
    try { ledger.office(ap, decision || (stopping ? 'closed' : 'timeout'), { cwd: cwdOf(ap.sid) }); } catch {} // closed: Platypus si chiude
    let out = null;
    if (decision === 'allow' || decision === 'always') {
      out = { behavior: 'allow' };
      if (decision === 'always' && ap.always) out.updatedPermissions = ap.suggestions;
    } else if (decision === 'deny') {
      out = { behavior: 'deny', message: tr('L\'utente ha rifiutato questa richiesta dall\'ufficio (Platypus).') };
    }
    try {
      if (out) { ap.res.writeHead(200, { 'Content-Type': 'application/json' }); ap.res.end(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: out } })); }
      else { ap.res.writeHead(204); ap.res.end(); } // tempo scaduto: decide il terminale come sempre
    } catch {}
    if (!out) state.touch(); // la richiesta scaduta deve sparire anche dalla pagina: restava lì, e rispondere dava «non è più in attesa»
    if (out) {
      const s = state.sessions.get(ap.sid);
      const a = s && (ap.agentId === 'main' ? s.main : s.subs.get(ap.agentId));
      if (a) {
        state.setAgent(a, 'thinking', decision === 'deny' ? tr('Permesso negato dall\'ufficio') : tr('Permesso concesso dall\'ufficio'));
        state.addLog(s, decision === 'deny' ? tr('Hai rifiutato: {what}', { what: ap.text }) : tr('Hai approvato: {what}', { what: ap.text }), decision === 'deny' ? 'end' : 'release');
      }
    }
    state.touch();
    return true;
  }

  // ---- feedback agli agenti: risposta sincrona agli hook. Mai un errore, mai un'attesa: se non c'è niente di pronto, 204
  // e Claude Code prosegue come se Platypus non ci fosse.
  const FEEDBACK_MS = 300;
  const feedbackStats = { calls: 0, said: 0, shadow: 0, late: 0, errors: 0 };
  const feedbackLog = new FeedbackLog({ store: history.store, keys: history.keys }); // nello storico, collezione feedback
  const embedder = new Embedder({ settings: state.settings, dir: path.join(path.dirname(settingsPath), 'embed-cache'), deps: { modelsDir: path.join(path.dirname(settingsPath), 'models') } }); // significato neurale (embed/)
  const feedbackGate = new feedback.Gate(); // i limiti di frequenza, in memoria: ripartono con Platypus
  // la demo (C3): agenti finti, quindi ogni funzione nel modo più alto che ha nella 2.11, qualunque cosa dicano le
  // opzioni; un registro tutto suo, in memoria, che si svuota quando la demo finisce
  const demoFeedbackLog = new MemoryFeedbackLog();
  const DEMO_FEEDBACK = { fbSessionLessons: 'on', fbElder: 'on', fbLoop: 'on', fbStale: 'shadow', fbClaims: 'shadow', fbDrift: 'shadow', fbContextDiet: 'shadow' };
  const isDemoCwd = cwd => { const k = normDir(cwd); return [...state.sessions.values()].some(x => x.demo && normDir(x.cwd) === k); };
  // PLATYPUS_FEEDBACK_CHECK=1: solo per la prova su una sessione vera (docs/plans/2.11-real-check.md)
  const FEEDBACK_CHECK = process.env.PLATYPUS_FEEDBACK_CHECK === '1';
  function feedbackHook(j, res, req) {
    if (FEEDBACK_CHECK) {
      feedbackStats.calls++;
      let a = null;
      try { a = feedback.checkAnswer(j); } catch {}
      console.log('[feedback-check]', (j && j.hook_event_name) || '?', (j && j.tool_name) || '-', 'agent=' + ((j && j.agent_id) || 'main'), 'origin=' + ((req && req.headers.origin) || '-'), a ? '→ ' + (a.decision || 'context') : '→ 204');
      try { if (a) json(res, 200, a); else { res.writeHead(204); res.end(); } } catch {}
      return;
    }
    const out = feedbackAnswer(j);
    try {
      if (out) json(res, 200, out);
      else { res.writeHead(204); res.end(); }
    } catch {}
  }
  // la risposta per Claude Code (null = niente da dire), con tutto quello che ci gira intorno: registro, fumetti, esiti.
  // La chiamano l'hook vero e la demo, che recita i suoi scenari senza passare dalla rete.
  function feedbackAnswer(j) {
    const t0 = Date.now();
    let out = null, entry = null, asked = null, cwd = '', log = feedbackLog;
    feedbackStats.calls++;
    try {
      const ev = j && j.hook_event_name;
      // a fine turno le ultime righe del transcript possono non essere ancora lette: servono per giudicare il turno.
      // Solo i file della sessione dell'hook, in ogni cartella che seguiamo (altre installazioni e Cowork comprese):
      // leggere tutti i file seguiti costava decine di ms con centinaia di file (P4 riga 10 di docs/plans/2.16-performance.md)
      if (ev === 'Stop' || ev === 'SubagentStop') {
        for (const w of [watcher, ...extraWatchers.values(), ...coworkWatchers.values()]) { try { w.pollSession(j.session_id); } catch {} }
      }
      const s = (j && state.sessions.get(j.session_id)) || null;
      // la cartella del progetto è quella della sessione, se la conosciamo: quella dell'hook cambia quando l'agente fa cd
      cwd = (s && s.cwd) || (j && j.cwd) || '';
      if (s && s.demo) log = demoFeedbackLog; // la demo non lascia righe nel registro vero
      const r = feedback.respond(j, {
        now: Date.now, deadline: t0 + FEEDBACK_MS, session: s, cwd, settings: s && s.demo ? DEMO_FEEDBACK : state.settings,
        lessons: cwd => { try { return bottega.view(cwd).lessons; } catch { return []; } },
        muted: cwd => bottega.muted(cwd),
        accepted: cwd => bottega.acceptedOf(cwd), // le regole accettate come normali (2.14, R8)
        // i progetti della demo sono finti: anche se una cartella con quel nome esiste sul computer, non la guardiamo
        hasSection: cwd => (s && s.demo ? false : claudemd.sectionOf(cwd)),
        // i passi già visti dell'agente che ha mandato l'hook (il principale, o il sottoagente con quell'identificativo)
        agent: i => { const a = s && (i.agent_id ? s.subs.get(i.agent_id) : s.main); return a && a.world ? { id: a.id, steps: a.world.steps, nodes: a.world.nodes, goals: (a.mind && a.mind.goals) || [], mind: a.mind || null, corpus: s.corpus || null, space: a.mind && s.corpus ? semantic.pickSpace([a.mind], s.corpus, [embedder.space(1, { demo: !!s.demo })]) : null } : null; },
        waiting: i => { const a = s && (i.agent_id ? s.subs.get(i.agent_id) : s.main); return !!(a && state.userPending(s, a, i.agent_id || null)); },
        agentName: i => { const a = s && (i.agent_id ? s.subs.get(i.agent_id) : s.main); return a ? displayName(a) : ''; },
        // tutti gli agenti della sessione, con il nome che hanno in ufficio (serve a dire chi ha cambiato un file)
        team: () => (s ? [s.main, ...s.subs.values()].filter(a => a && a.world).map(a => ({ id: a.id, name: displayName(a), nodes: a.world.nodes })) : []),
        log,
      }, feedbackGate);
      out = r.out; entry = r.entry;
      if (entry && entry.mode === 'shadow') feedbackStats.shadow++;
      // la guardia (2.14, R8): al PreToolUse, per un'azione irreversibile senza prudenza, chiede a te invece di lasciar
      // partire l'azione. Per progetto (Libro, scheda PAURE): spenta, sempre, o automatica (stima se c'è qualcuno)
      // (non dipende da "Non parlare agli agenti": la guardia chiede a te, non all'agente)
      if (ev === 'PreToolUse' && s && !s.demo && cwd) {
        const a = j.agent_id ? s.subs.get(j.agent_id) : s.main;
        const g = guard.decide({ s, a, input: j, mode: bottega.guardOf(cwd), accepted: bottega.acceptedOf(cwd) });
        if (g) {
          const ctxText = out && out.hookSpecificOutput ? out.hookSpecificOutput.additionalContext : '';
          if (g.ask) out = guard.answer(g, ctxText);
          // nel registro dei messaggi: "on" se ha chiesto, "shadow" se in automatico ha stimato che nessuno può rispondere
          try {
            const row = log.append(cwd, { t: Date.now(), sid: j.session_id, agent: j.agent_id || 'main', name: a ? displayName(a) : '', feature: 'guard', mode: g.ask ? 'on' : 'shadow', event: 'PreToolUse',
              tag: g.risk.ruleIds[0] + '/' + g.mode, text: g.reason, local: g.estimate ? g.estimate.why : '', about: { kind: 'guard', cmd: g.risk.shape, pat: g.risk.ruleIds[0] },
              toolUseId: typeof j.tool_use_id === 'string' ? j.tool_use_id.slice(0, 80) : undefined });
            if (g.ask) asked = row.id;
          } catch {}
          if (g.ask) feedbackStats.guard = (feedbackStats.guard || 0) + 1;
        }
      }
      // in esperimento: il gruppo della sessione resta nello storico (mai per la demo)
      if (entry && entry.group && !(s && s.demo)) history.recordExperiment({ cwd, sid: entry.sid, feature: entry.feature, group: entry.group, t: entry.t });
    } catch { feedbackStats.errors++; out = null; }
    // calcolata tardi: non la mandiamo (la regola del tempo massimo vale anche per noi)
    if (out && Date.now() - t0 > FEEDBACK_MS) {
      feedbackStats.late++; out = null;
      try { if (entry && entry.id) log.setOutcome(cwd, entry.id, 'late'); } catch {} // nel registro risultava mandata: non lo è stata
      try { if (asked) { log.setOutcome(cwd, asked, 'late'); feedbackStats.guard--; } } catch {} // e la domanda della guardia non l'ha vista nessuno
      try { if (entry && entry.lessonId) feedbackGate.untell(j, entry.lessonId); } catch {}
    }
    if (out) feedbackStats.said++;
    // l'ufficio lo mostra sull'agente per un po': mandato davvero, oppure in ombra («avrebbe detto»)
    if (entry && (out || entry.mode === 'shadow')) {
      feedbackSaid.push({ id: entry.id || '', sid: entry.sid, agent: entry.agent, feature: entry.feature, mode: entry.mode, text: entry.local || entry.text, t: entry.t });
      if (feedbackSaid.length > 60) feedbackSaid.shift();
      try { state.touch(); } catch {}
      // e aspetta il suo esito (mandato o in ombra, mai quello arrivato tardi): lo decidono i passi dopo dell'agente
      if (entry.id && feedbackPending.size < 500) feedbackPending.set(entry.id, { entry, cwd, log });
    }
    return out;
  }
  // ---- C2 · esiti: i messaggi in attesa si giudicano con i passi successivi dell'agente (outcomes.js), ogni 15 secondi.
  // In memoria: se Platypus si chiude prima, quei messaggi restano senza esito nel registro.
  const feedbackPending = new Map(); // id -> { entry, cwd, log }
  function judgeFeedback(now = Date.now()) {
    let n = 0;
    for (const [id, { entry, cwd, log }] of feedbackPending) {
      let r = null;
      try {
        const s = state.sessions.get(entry.sid);
        const a = s && (entry.agent === 'main' ? s.main : s.subs.get(entry.agent));
        const ag = a && a.world ? { steps: a.world.steps, goals: (a.mind && a.mind.goals) || [], replies: a.world.replies || [] } : null;
        r = outcomes.judge(entry, ag, now);
      } catch { r = { outcome: 'unclear', why: '' }; }
      if (!r) continue;
      try { (log || feedbackLog).setOutcome(cwd, id, r.outcome, r.why); } catch {}
      feedbackPending.delete(id);
      n++;
    }
    return n;
  }
  // la demo finisce: il suo registro si svuota, e i suoi messaggi non aspettano più un esito
  // lo storico finto della demo (S14): in memoria, creato alla prima domanda mentre la demo è accesa, buttato quando finisce
  let demoStore = null;
  function demoHistory() {
    if (!demo.on) { demoStore = null; return null; }
    if (!demoStore) demoStore = demoHistoryStore();
    return demoStore;
  }
  // il confronto della demo (2.21, K10, compare/demo.js): sessioni, impronte, tipi, esperimenti e righe del report finti,
  // in uno store in memoria tutto suo, creato alla prima domanda mentre la demo è accesa e buttato quando finisce. Con la
  // demo accesa TIPI DI LAVORO, SCHEMI ed ESPERIMENTI mostrano i suoi (le modifiche restano in memoria e spariscono con
  // lei); CONFRONTA e la carta d'identità vanno lì per le sue sessioni; l'archivio e i segni aggiungono le sue. Una Promise
  let demoCmp = null;
  function demoCompare() {
    if (!demo.on) { demoCmp = null; return null; }
    if (!demoCmp) demoCmp = buildCompareDemo().catch(e => { console.error('[platypus] demo del confronto non costruita (' + (e && e.constructor ? e.constructor.name : 'Error') + ')'); return null; });
    return demoCmp;
  }
  const isDemoCmpSid = sid => demo.on && typeof sid === 'string' && sid.startsWith(DEMO_CMP_PREFIX);
  // su quale storico rispondere: quello vero, o quello della demo per un suo piano. null = progetto sconosciuto
  function historyScope(q) {
    if (!(q.sid || q.cwd || q.key)) return { store: history.store, projects: null, demo: false };
    const cwd = projectCwd(q);
    if (cwd && isDemoCwd(cwd)) { const ds = demoHistory(); return { store: ds, projects: [projectKey(cwd)], demo: true }; }
    if (cwd) return { store: history.store, projects: history.keys.allKeys(history.keys.keyIfKnown(cwd)), demo: false };
    if (q.key && /^[0-9a-f]{16}$/.test(q.key)) return { store: history.store, projects: history.keys.allKeys(q.key), demo: false };
    return null;
  }
  function dropDemoFeedback() {
    demoStore = null;
    demoCmp = null;
    demoFeedbackLog.clear();
    for (const [id, p] of feedbackPending) if (p.log === demoFeedbackLog) feedbackPending.delete(id);
    feedbackSaid = feedbackSaid.filter(x => !String(x.sid).startsWith('demo-'));
  }
  const judgeTimer = setInterval(() => judgeFeedback(), 15000);
  judgeTimer.unref && judgeTimer.unref();
  // i messaggi degli ultimi secondi, per i fumetti dell'ufficio (il registro completo sta nel Libro)
  const SAID_MS = 45000;
  let feedbackSaid = [];
  // una riga del registro come la mostrano l'ufficio e il Libro: nella lingua dell'ufficio, con l'inglese accanto se è diverso
  const feedbackRow = e => ({ id: e.id, t: e.t, sid: e.sid, agent: e.agent, name: e.name || '', feature: e.feature, mode: e.mode, event: e.event, tag: e.tag || '', text: e.local || e.text, sent: e.local ? e.text : '', outcome: e.outcome || '', why: e.why || '' });

  let hooksCache = { t: 0, v: false, f: false };
  function hooksInstalled() {
    if (Date.now() - hooksCache.t > 5000) hooksCache = { t: Date.now(), v: hooks.status({ base }), f: hooks.feedbackStatus({ base }), fo: hooks.feedbackOutdated({ base }) };
    return hooksCache.v;
  }
  function fullState() {
    const snap = state.snapshot();
    snap.hooks.installed = hooksInstalled();
    snap.hooks.feedback = hooksCache.f; // gli hook di feedback, installati a parte
    snap.hooks.feedbackOutdated = !!hooksCache.fo; // installati prima della 2.14, senza PreToolUse
    const nowMs = Date.now();
    feedbackSaid = feedbackSaid.filter(x => nowMs - x.t < SAID_MS);
    snap.feedback = feedbackSaid;
    snap.replay = replay ? { key: replay.key } : null;
    snap.history = history.info();
    return snap;
  }
  function broadcast(text) { for (const c of clients) c.write(text); sentAt = Date.now(); }
  // Lo stream /events: lo stato intero solo a chi si collega, poi a tutti soltanto le differenze (evento "patch",
  // src/core/state-patch.js, applicate dalla pagina). Lo stato intero è ~40 KB e cambia più volte al secondo, ma di solito
  // in pochi campi di pochi agenti: così lo stream passa da ~84 a ~9 KB/s. "now" da solo non fa partire niente (la pagina
  // guarda il suo orologio): viaggia insieme ai cambiamenti veri, come prima. Senza nessuno collegato non si prepara niente.
  let sent = null, sentAt = 0; // l'ultimo stato mandato a tutti, già passato per JSON: la base delle differenze
  function publish() {
    if (!clients.size) { sent = null; return; }
    const next = JSON.parse(JSON.stringify(fullState()));
    if (!sent) { sent = next; return broadcast('data: ' + JSON.stringify(next) + '\n\n'); }
    const d = statePatch.diff(sent, next);
    sent = next;
    if (!d || (!d.d && !d.r && Object.keys(d.s).every(k => k === 'now'))) return;
    broadcast('event: patch\ndata: ' + JSON.stringify(d) + '\n\n');
  }
  state.on('change', publish);
  const hb = setInterval(() => {
    publish();
    if (clients.size && Date.now() - sentAt > 15000) broadcast(': ping\n\n'); // la connessione resta viva anche se tutto è fermo
  }, 2000);
  function sendReplayFrame(fr) { broadcast('event: replay\ndata: ' + JSON.stringify({ key: replay && replay.key, title: replay && replay.title, ...fr }) + '\n\n'); }

  // mappa della realtà di un agente (o di tutta la sessione): territorio + traiettoria
  function agentMap(q) {
    const st = q.get('replay') ? (replay && replay.state) : state;
    const s = st && st.sessions.get(q.get('sid') || '');
    if (!s) return { ok: false };
    const aid = q.get('aid') || 'main';
    const list = aid === 'all' ? [s.main, ...s.subs.values()] : [aid === 'main' ? s.main : s.subs.get(aid)].filter(Boolean);
    const merged = new Map();
    const trajectories = [];
    for (const a of list) {
      if (!a.world) continue;
      const j = a.world.toJSON(a.id);
      for (const row of j.nodes) {
        const prev = merged.get(row[0]);
        if (!prev) { merged.set(row[0], row.slice(0, 7).concat([[a.id]])); continue; }
        const mn = (x, y) => (x && y ? Math.min(x, y) : x || y);
        prev[1] = mn(prev[1], row[1]); prev[2] = mn(prev[2], row[2]); prev[3] = mn(prev[3], row[3]);
        prev[4] = prev[4] || row[4]; prev[5] += row[5]; prev[6] = Math.max(prev[6], row[6]);
        if (prev[7].length < 6) prev[7].push(a.id);
      }
      if (trajectories.length < 40) trajectories.push({ id: a.id, name: displayName(a), type: a.type, steps: aid === 'all' ? j.steps.slice(-150) : j.steps });
    }
    const tree = s.demo ? { available: !!s.demoTree, files: s.demoTree || [] } : worldmap.scanTree(s.cwd);
    const nodes = worldmap.resolveAgainstTree([...merged.values()], tree);
    return { ok: true, sid: s.id, aid, cwd: s.cwd, now: st.now(), tree, nodes, trajectories, dims: worldmap.DIMS };
  }

  // contesto (bolla) e obiettivo (stella polare) di un agente o di tutta la sessione — sperimentale
  function agentMind(q) {
    const st = q.get('replay') ? (replay && replay.state) : state;
    const s = st && st.sessions.get(q.get('sid') || '');
    if (!s || !s.corpus) return { ok: false };
    const aid = q.get('aid') || 'main';
    const list = aid === 'all' ? [s.main, ...s.subs.values()] : [aid === 'main' ? s.main : s.subs.get(aid)].filter(Boolean);
    const minds = list.filter(a => a.mind && a.mind.pieces.length).slice(0, 40).map(a => ({ id: a.id, name: displayName(a), mind: a.mind, ctx: a.ctx || 0, model: a.model || '' }));
    if (!minds.length) return { ok: true, empty: true, sid: s.id, aid };
    try {
      const space = semantic.pickSpace(minds.map(m => m.mind), s.corpus, [embedder.space(0, { demo: !!s.demo })]);
      const v = semantic.snapshotMinds(minds, s.corpus, (q.get('replay') ? 'r:' : '') + s.id + ':' + aid, 0, space);
      const active = embedder.activeId(); // la fonte scelta: finché non ha tutti i vettori si mostra il TF-IDF e si "affina"
      return { ok: true, sid: s.id, aid, now: st.now(), active, refining: active !== 'tfidf' && !(active.startsWith('fake:') && !s.demo) && (v.src !== active || v.pending > 0), fallback: embedder.fallback, names: Object.fromEntries(minds.map(m => [m.id, m.name])), ctxNow: Object.fromEntries(minds.map(m => [m.id, m.ctx])), models: Object.fromEntries(minds.map(m => [m.id, m.model])), ...v };
    } catch (e) { return { ok: false, error: e.message }; }
  }

  // i conteggi di una sessione per lo storico (S12): gli stessi fatti che l'ufficio mostra, contati.
  //   surprises  i fallimenti inattesi (surprise.js)          loops  quelli in cui l'agente insiste con lo stesso comando
  //   stuck      le volte che un agente entra nella fase "bloccato"   flaky  i comandi di verifica instabili (come il Libro)
  //   claims     le affermazioni senza prove (grounding.js)    stale  le memorie non aggiornate e le modifiche alla cieca
  //   lessons    i messaggi del Libro mandati davvero agli agenti della sessione
  function sessionCounts(s) {
    const agents = agentsOf(s), now = Date.now();
    const sp = surprise.surprises(agents, { now }).surprises;
    const loops = new Set(sp.filter(x => x.reaction === 'insists').map(x => x.sig || x.target || x.t));
    let stuck = 0;
    for (const a of agents) { let prev = ''; for (const st of a.world.steps) { if (st.phase === 'stuck' && prev !== 'stuck') stuck++; prev = st.phase; } }
    const cases = digest(s, agents, now);
    const flaky = new Set(cases.filter(c => c.kind === 'flaky-command').map(c => c.key)).size;
    const g = grounding.checkStale(s, agents, s.cwd, { disk: false });
    const claims = grounding.checkClaims(s, agents, s.cwd).claims.filter(c => c.status === 'ungrounded').length;
    let lessons = 0;
    try { lessons = history.store.collection('feedback').count({ sid: s.id, mode: 'on', lessonId: { $exists: true } }); } catch {}
    // la paura (2.14, R9): azioni di livello 2 o più, paure mancate, danni (dai passi già segnati dal motore)
    let risky = 0, missedF = 0, scarsN = 0;
    for (const a of agents) for (const st of a.world.steps) { const r = st.risk; if (!r || r.level < 2) continue; risky++; if (r.missed) missedF++; if (r.outcome === 'damage') scarsN++; }
    return { surprises: sp.length, loops: loops.size, stuck, flaky, claims, stale: g.stale.length + g.blindEdits.length, lessons, risky_actions: risky, missed_fears: missedF, scars: scarsN };
  }

  // gli agenti di una sessione con la loro mappa, per grounding.js, surprise.js e bottega.js
  function agentsOf(s) {
    return [s.main, ...s.subs.values()].filter(a => a.world).map(a => ({ id: a.id, name: displayName(a), world: a.world, mind: a.mind }));
  }

  // mappa contro territorio di un agente (o di tutta la sessione): calcolata solo su richiesta
  function agentGrounding(q) {
    const isReplay = !!q.get('replay');
    const st = isReplay ? (replay && replay.state) : state;
    const s = st && st.sessions.get(q.get('sid') || '');
    if (!s) return { ok: false };
    const aid = q.get('aid') || 'main';
    const agents = agentsOf(s);
    const only = aid === 'all' ? null : new Set([aid]);
    try {
      const opts = { only, replay: isReplay };
      return { ok: true, sid: s.id, aid, now: st.now(), ...grounding.checkStale(s, agents, s.cwd, opts), ...grounding.findGhosts(s, agents, s.cwd, opts), ...grounding.checkClaims(s, agents, s.cwd, opts), ...surprise.surprises(agents, { ...opts, now: st.now() }) };
    } catch (e) { return { ok: false, error: e.message }; }
  }

  // la cartella di un progetto dalla sua chiave: tra le sessioni aperte, poi nell'archivio di Claude Code (rifatto al
  // massimo ogni 30 s). Lo storico non tiene percorsi assoluti, quindi un progetto senza sessioni né archivio non ha cartella
  let folders = { at: 0, map: new Map() };
  function projectFolder(key) {
    const keys = history.keys;
    // keyIfKnown: cercare una cartella non deve chiedere niente a git né registrare progetti (un progetto dimenticato non rinasce)
    for (const s of state.sessions.values()) if (!s.demo && s.cwd && (keys.keyIfKnown(s.cwd) === key || projectKey(s.cwd) === key)) return s.cwd;
    if (Date.now() - folders.at > 30000) {
      const map = new Map();
      try { for (const x of listArchive({ base, limit: 400 })) if (x.cwd) for (const k of [keys.keyIfKnown(x.cwd), projectKey(x.cwd)]) if (!map.has(k)) map.set(k, x.cwd); } catch {}
      folders = { at: Date.now(), map };
    }
    return folders.map.get(key) || '';
  }

  // la cartella del progetto: dalla sessione (anche in replay) o passata direttamente
  function projectCwd(q) {
    const sid = q.sid || '';
    const s = sid && (state.sessions.get(sid) || (replay && replay.state.sessions.get(sid)));
    if (s) return s.cwd;
    if (typeof q.key === 'string' && /^[0-9a-f]{16}$/.test(q.key)) return bottega.cwdOfKey(q.key);
    return typeof q.cwd === 'string' ? q.cwd.slice(0, 500) : '';
  }

  // la sezione per il CLAUDE.md del progetto: testo, percorso e se si può scrivere (mai Cowork, mai la demo)
  function claudeMdPlan(q) {
    const cwd = projectCwd(q);
    if (!cwd) return null;
    const v = bottega.view(cwd);
    const norm = x => String(x || '').replace(/\\/g, '/').toLowerCase();
    const same = [...state.sessions.values()].filter(s => norm(s.cwd) === norm(cwd));
    // il testo, la sua impronta (la scrittura la richiede: si scrive solo quello che l'anteprima ha mostrato) e
    // quanti caratteri nascosti e quante lezioni la pulizia ha lasciato fuori (2.18, SEC-PI-2)
    // changes: i valori che la pulizia ha cambiato o lasciato fuori, uno per uno (SEC-MD-2)
    const { markdown, sha256, hidden, skipped, changes } = sectionReport(v.lessons, v.name);
    let why = '';
    if (same.some(s => s.demo)) why = 'demo';
    else if (same.some(s => s.kind === 'cowork')) why = 'cowork';
    else { const cw = claudemd.canWrite(cwd); if (!cw.ok) why = cw.reason; }
    return { cwd, markdown, sha256, hidden, skipped, changes, path: require('path').join(cwd, 'CLAUDE.md'), writable: !why && !!markdown, reason: why || (markdown ? '' : 'empty') };
  }

  function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
  function liveIds() { return new Set([...state.sessions.values()].filter(s => !s.ended).map(s => s.id)); }

  async function handlePost(url, body, res, req) {
    let j = {};
    try { j = JSON.parse(body || '{}'); } catch {}
    // SEC-DATA-7: la cartella scritta in un hook vale solo se sta su questo computer (o in WSL); se no l'hook si accoglie
    // senza cartella, e il motore non va a guardare in rete
    if (j && typeof j === 'object' && 'cwd' in j && isHookPath(url.pathname) && !hookDir(j.cwd)) delete j.cwd;
    switch (url.pathname) {
      case hooks.MARK:
      case hooks.LEGACY:
        try {
          if (process.env.PLATYPUS_DEBUG) console.log('[hook]', j.hook_event_name, j.agent_type || '', j.tool_name || '', j.notification_type || '');
          state.applyHook(j);
        } catch {}
        res.writeHead(204); return res.end(); // nessun output: Claude Code non deve ricevere nulla
      case hooks.MARK + '/feedback':
        return feedbackHook(j, res, req);
      case hooks.MARK + '/permission':
      case hooks.LEGACY + '/permission': {
        // hook sincrono: se l'ufficio è aperto e lo vuoi, tieni la richiesta finché non rispondi
        try { state.applyHook(j); } catch {}
        const hold = j.hook_event_name === 'PermissionRequest' && state.settings.approveFromOffice !== false &&
          clients.size > 0 && j.session_id && !HOLD_SKIP.has(j.tool_name) && !replay;
        // oltre il tetto dei permessi in attesa (SEC-HTTP-4) decide il terminale, come con l'ufficio chiuso
        if (!hold || approvals.size >= LIMITS.approvals) { res.writeHead(204); return res.end(); }
        return holdPermission(j, req, res);
      }
      case '/api/session': { // l'unica /api/* in POST che non vuole una sessione: la dà
        const session = j && typeof j.ticket === 'string' ? redeemTicket(j.ticket) : redeemHello(j);
        return session ? json(res, 200, { session }) : json(res, 401, { error: 'session' });
      }
      case '/api/ticket': // per un guscio in un altro processo (Tauri): ha già una sessione, sta per aprire il browser
        return json(res, 200, { ticket: newTicket() });
      case '/api/approve': {
        if (j.demo) { // demo: nessun hook da sbloccare, aggiorniamo solo l'ufficio
          const ds = state.sessions.get(j.sid);
          const a = ds && ds.demo && (j.agentId === 'main' ? ds.main : ds.subs.get(j.agentId));
          if (!a) return json(res, 404, { ok: false });
          state.setAgent(a, j.decision === 'deny' ? 'thinking' : 'working', j.decision === 'deny' ? tr('Permesso negato dall\'ufficio') : tr('Permesso concesso dall\'ufficio'));
          state.addLog(ds, j.decision === 'deny' ? tr('Hai rifiutato dall\'ufficio') : tr('Hai approvato dall\'ufficio'), j.decision === 'deny' ? 'end' : 'release');
          state.touch();
          return json(res, 200, { ok: true });
        }
        const ok = finishApproval(String(j.id || ''), ['allow', 'deny', 'always'].includes(j.decision) ? j.decision : 'deny');
        return json(res, ok ? 200 : 404, { ok, reason: ok ? '' : tr('La richiesta non è più in attesa (forse hai già risposto nel terminale).') });
      }
      case '/api/cowork-scan':
        scanCowork();
        return json(res, 200, state.coworkScan);
      case '/api/cowork':
        state.setIncludeCowork(typeof j.on === 'boolean' ? j.on : !state.includeCowork);
        return json(res, 200, { includeCowork: state.includeCowork });
      case '/api/feedback/hooks': {
        // installa o toglie gli hook di feedback in settings.json di Claude Code: mai senza la conferma esplicita
        if (j.action !== 'install' && j.action !== 'uninstall') return json(res, 400, { ok: false, reason: 'action' });
        if (j.confirm !== true) return json(res, 400, { ok: false, reason: 'confirm' });
        try {
          const r = j.action === 'install' ? hooks.installFeedback({ port, base, dir: secretDir }) : hooks.uninstallFeedback({ base });
          hooksCache.t = 0;
          state.touch();
          return json(res, 200, { ok: true, installed: hooks.feedbackStatus({ base }), ...r });
        } catch (e) { return json(res, 200, { ok: false, reason: tr('Non sono riuscito a modificare le impostazioni di Claude Code: {error}', { error: e.message }) }); }
      }
      case '/api/bottega/claudemd': {
        const p = claudeMdPlan(j);
        if (!p) return json(res, 404, { ok: false });
        if (j.confirm !== true) return json(res, 400, { ok: false, reason: 'confirm' }); // mai in automatico
        if (!p.writable) return json(res, 409, { ok: false, reason: p.reason });
        return json(res, 200, { path: p.path, ...claudemd.upsertSection(p.path, p.markdown, { expect: typeof j.sha256 === 'string' ? j.sha256 : '' }) });
      }
      // il report di una sessione (2.20, P5): esportarlo in una cartella, con o senza testo; controllare una cartella
      case '/api/session-report/export':
      case '/api/session-report/verify': {
        const dir = typeof j.dir === 'string' && j.dir.trim() ? j.dir.trim().slice(0, 500) : '';
        if (dir && !path.isAbsolute(dir)) return json(res, 400, { ok: false, reason: tr('Serve un percorso completo per la cartella.') });
        if (dir && !osint.localPath(dir)) return json(res, 400, { ok: false, reason: tr('La cartella deve stare su questo computer, non in rete.') }); // SEC-HTTP-2
        if (url.pathname === '/api/session-report/verify') {
          if (!dir) return json(res, 400, { ok: false, reason: tr('Serve un percorso completo per la cartella.') });
          const known = head => { try { const d = history.store.collection('ledger').find({ kind: 'export', head }, { limit: 1 })[0]; return d ? { t: d.t, session: d.session } : null; } catch { return null; } };
          try { return json(res, 200, { ok: true, result: sessionReport.verify(dir, { known, base: base || claudeDir() }) }); }
          catch (e) { return json(res, 200, { ok: false, reason: tr('Non sono riuscito a controllare la cartella: {error}', { error: e.message }) }); }
        }
        if (j.confirm !== true) return json(res, 400, { ok: false, reason: 'confirm' }); // mai senza conferma
        const text = {};
        for (const k of sessionReport.TEXT_KINDS) if (j.text && j.text[k] === true) text[k] = true;
        const r = sessionReportOf(String(j.sid || ''), { text });
        if (!r.report) return json(res, r.status, { ok: false, error: r.error });
        let out;
        try { out = sessionReport.exportTo(r.report, { dir, files: r.files, base: base || claudeDir() }); }
        catch (e) { return json(res, 200, { ok: false, reason: tr('Non sono riuscito a esportare il report: {error}', { error: e.message }) }); }
        // Platypus tiene la testa, l'ora e quali testi c'erano: niente testo, niente cartella
        const sid = r.report.cover.session, now = Date.now();
        let project = null;
        try { project = (history.store.collection('ledger').find({ session: sid }, { limit: 1 })[0] || {}).project || null; } catch {}
        if (project && !r.report.cover.demo) { try { history.queue('ledger', { _id: `${sid}:main:x:${now}`, project, t: now, session: sid, agent: 'main', kind: 'export', head: out.head, kinds: r.report.cover.coverage.text }); history.flush(); } catch {} }
        return json(res, 200, { ok: true, ...out });
      }
      // lo storico: compatta, esporta, dimentica un progetto, applica subito la conservazione
      case '/api/store': {
        if (j.action === 'compact') return json(res, 200, { ok: true, size: history.compact() });
        if (j.action === 'retention') return json(res, 200, { ok: true, result: await retention() });
        if (j.action === 'export') {
          const dir = typeof j.dir === 'string' && j.dir.trim() ? j.dir.trim().slice(0, 500) : '';
          if (dir && !path.isAbsolute(dir)) return json(res, 400, { ok: false, reason: tr('Serve un percorso completo per la cartella di esportazione.') });
          // SEC-HTTP-2: mai in rete (\\host\share: basterebbe provarla per contattare quel computer)
          if (dir && !osint.localPath(dir)) return json(res, 400, { ok: false, reason: tr('La cartella di esportazione deve stare su questo computer, non in rete.') });
          try { return json(res, 200, { ok: true, ...history.exportAll(dir || undefined) }); }
          catch (e) { return json(res, 200, { ok: false, reason: tr('Non sono riuscito a esportare lo storico: {error}', { error: e.message }) }); }
        }
        if (j.action === 'forget') {
          // il progetto: dalla sua chiave, oppure dalla sessione o dalla cartella (dal Libro)
          let key = typeof j.key === 'string' && /^[0-9a-f]{16}$/.test(j.key) ? j.key : '';
          if (!key) {
            const cwd = projectCwd(j);
            if (cwd && isDemoCwd(cwd)) return json(res, 409, { ok: false, reason: tr('Il Libro della demo è finto e non sta nello storico.') });
            if (cwd) key = history.keys.keyIfKnown(cwd);
          }
          if (!key) return json(res, 404, { ok: false });
          if (j.confirm !== true) return json(res, 400, { ok: false, reason: 'confirm' }); // mai senza conferma
          const removed = forgetProject(key);
          await history.forgetting; // la cache dei vettori è vuota quando si risponde (SEC-DATA-5)
          return json(res, 200, { ok: true, ...removed });
        }
        return json(res, 400, { ok: false, reason: 'action' });
      }
      case '/api/bottega/learn': {
        const cwd = projectCwd(j);
        if (!cwd) return json(res, 404, { ok: false });
        if (!state.settings.bottegaLearn) return json(res, 409, { ok: false, reason: tr('L\'apprendimento del Libro della bottega è spento nelle opzioni.') });
        const job = bottega.learnFromArchive(cwd, { base, settings: state.settings, liveIds: liveIds() });
        return json(res, 200, { ok: true, learning: { running: job.running, total: job.total, done: job.done } });
      }
      case '/api/bottega': {
        const cwd = projectCwd(j);
        if (!cwd) return json(res, 404, { ok: false });
        // il progetto non vuole che Platypus parli ai suoi agenti (o lo vuole di nuovo)
        if (j.action === 'mute' || j.action === 'unmute') return json(res, 200, { ok: true, mute: bottega.setMute(cwd, j.action === 'mute') });
        // la guardia del progetto e le regole accettate (2.14, R8): solo dall'ufficio locale (il server rifiuta già Host e Origin non locali)
        if (j.action === 'guard') {
          if (!guard.MODES.includes(j.mode)) return json(res, 400, { ok: false });
          return json(res, 200, { ok: true, guard: bottega.setGuard(cwd, j.mode) });
        }
        if (j.action === 'accept' || j.action === 'unaccept') {
          if (!fear.RULE_IDS.includes(String(j.rule || ''))) return json(res, 400, { ok: false });
          return json(res, 200, { ok: true, accepted: bottega.accept(cwd, String(j.rule), j.action === 'accept') });
        }
        const ok = bottega.act(cwd, String(j.action || ''), String(j.id || ''));
        return json(res, ok ? 200 : 404, { ok });
      }
      case '/api/demo': {
        const on = typeof j.on === 'boolean' ? j.on : !demo.on;
        on ? demo.start() : demo.stop();
        return json(res, 200, { demo: demo.on });
      }
      case '/api/embed': { // il motore del significato: guarda le fonti (probe) o svuota la cache (clear)
        if (j.action === 'clear') { await embedder.clearCache(); return json(res, 200, embedder.status()); }
        if (j.action === 'probe') return json(res, 200, await embedder.probe());
        return json(res, 400, { ok: false });
      }
      case '/api/settings': {
        const before = { city: state.settings.weatherCity, dirs: state.settings.coworkDirs, lang: state.settings.lang };
        const s = state.setSettings(j);
        saveSettings(settingsPath, { ...s, kindNames: kinds.names(), experiments: cmpExperiments.saved() }); // i nomi dei tipi di lavoro e gli esperimenti restano nel file
        embedder.configure(s);
        if (before.lang !== s.lang) {
          i18n.setLang(i18n.resolveLang(s.lang, osLocale));
          if (demo.on) { demo.stop(); demo.start(); } // la demo ricomincia nella nuova lingua
          state.emit('lang', i18n.getLang());
        }
        if (before.city !== s.weatherCity) weather.refresh(true);
        if (before.dirs !== s.coworkDirs) scanCowork();
        scanExtraClaude().catch(() => {});
        return json(res, 200, s);
      }
      case '/api/replay': {
        if (j.action === 'start') {
          const file = findSessionFile(base, j.key);
          if (!file) return json(res, 404, { error: tr('Sessione non trovata') });
          if (replay) replay.stop();
          try {
            replay = new Replay({ file, base, settings: state.settings });
          } catch (e) { replay = null; return json(res, 400, { error: tr('Non riesco a preparare il replay: {error}', { error: e.message }) }); }
          replay.key = j.key;
          const info = listArchive({ base, limit: 300 }).find(x => x.key === j.key);
          replay.title = info ? (info.kind === 'cowork' ? info.title || info.project : info.project) : '';
          replay.on('frame', sendReplayFrame);
          if (j.speed) replay.control('speed', j.speed);
          // dal Libro della bottega: il replay parte poco prima del momento della prova, in pausa
          const at = Number(j.at);
          if (at > replay.start) { replay.seek(Math.max(0, (at - 5000 - replay.start) / Math.max(1, replay.end - replay.start))); replay.control('pause'); }
          publish();
          return json(res, 200, { ok: true, key: j.key });
        }
        if (!replay) return json(res, 409, { error: tr('Nessun replay in corso') });
        if (j.action === 'stop') { replay.stop(); replay = null; broadcast('event: replay\ndata: null\n\n'); publish(); return json(res, 200, { ok: true }); }
        replay.control(j.action, j.value);
        return json(res, 200, { ok: true });
      }
      case '/api/focus': {
        const s = state.sessions.get(j.sid);
        if (!s) return json(res, 404, { ok: false, reason: tr('Sessione non trovata') });
        return json(res, 200, await osint.focusSession({ pid: s.pid, kind: s.kind, cwd: s.cwd }));
      }
      case '/api/resume': {
        const info = listArchive({ base, limit: 300 }).find(x => x.key === j.key);
        if (!info) return json(res, 404, { ok: false, reason: tr('Sessione non trovata') });
        if (info.kind === 'cowork') return json(res, 400, { ok: false, reason: tr('Le sessioni Cowork si riprendono dall\'app Claude.') });
        if (liveIds().has(info.id)) return json(res, 409, { ok: false, reason: tr('La sessione è ancora aperta.') });
        return json(res, 200, await osint.resumeSession({ cwd: info.cwd, id: info.id }));
      }
      case '/api/open-folder': {
        let cwd = '';
        if (j.sid && state.sessions.get(j.sid)) cwd = state.sessions.get(j.sid).cwd;
        else if (j.key) { const info = listArchive({ base, limit: 300 }).find(x => x.key === j.key); cwd = info ? info.cwd : ''; }
        return json(res, 200, osint.openFolder(cwd));
      }
      // i tipi di lavoro (2.21, K3): ogni ingresso si controlla in compare/kinds.js; la risposta porta il listato nuovo
      case '/api/kinds': {
        if (body.length > KINDS_BODY) return json(res, 413, { ok: false, reason: 'size' });
        try { history.flush(); } catch {}
        const dc = demoCompare(); // con la demo accesa, sui tipi della sua demo del confronto, in memoria (K10)
        const w = dc ? await dc : null, K = w ? w.kinds : kinds;
        if (dc && !w) return json(res, 409, { ok: false, reason: 'demo' }); // mai sui tipi veri con la demo accesa
        const r = K.apply(j);
        if (!r.ok) return json(res, r.status || 400, { ok: false, reason: r.reason });
        return json(res, 200, { ...K.listing({ fresh: false }), ...(w ? { demo: true } : {}), result: { id: r.id, rev: r.rev } });
      }
      // gli ESPERIMENTI (2.21, K6): ogni ingresso si controlla in compare/experiments.js; gli errori sono codici, mai
      // l'ingresso; la risposta porta il listato nuovo
      case '/api/experiments': {
        if (body.length > EXPERIMENTS_BODY) return json(res, 413, { ok: false, reason: 'size' });
        try { history.flush(); } catch {}
        const dc = demoCompare(); // con la demo accesa, sugli esperimenti della sua demo del confronto, in memoria (K10)
        const w = dc ? await dc : null, X = w ? w.experiments : cmpExperiments;
        if (dc && !w) return json(res, 409, { ok: false, reason: 'demo' }); // mai sugli esperimenti veri con la demo accesa
        const r = X.apply(j);
        if (!r.ok) return json(res, r.status || 400, { ok: false, reason: r.reason });
        return json(res, 200, { ...X.listing(), ...(w ? { demo: true } : {}), result: { id: r.id } });
      }
      default:
        res.writeHead(404); return res.end();
    }
  }

  // ---- sessioni (SEC-HTTP-1): senza, l'API locale non risponde. Chi non manda Origin non è per forza l'utente: sulla
  // stessa macchina il loopback è di tutti gli utenti collegati. Una sessione è un numero a caso che vale solo per questo
  // avvio del motore: la finestra la riceve dal guscio (nell'indirizzo, dopo #), chi sta in un altro processo la chiede
  // dimostrando di conoscere il gettone dell'installazione (secret.js), che resta nella cartella dei dati e non viaggia.
  const MAX_SESSIONS = 64, MAX_HELLOS = 64, HELLO_MS = 30000;
  const token = secret.loadToken(secretDir);
  const sessions = new Set(); // in ordine di nascita: oltre il massimo cade la più vecchia
  function newSession() {
    const id = crypto.randomBytes(24).toString('hex');
    sessions.add(id);
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.values().next().value);
    return id;
  }
  const hellos = new Map(); // numero dato con il saluto -> quando scade; vale una volta sola
  // Le due prove contengono la porta su cui questo motore ascolta: chi chiede ci mette quella che ha chiamato. Così un
  // programma senza gettone, in ascolto su un'altra porta, non può girare il saluto a questo motore e tenersi la sessione
  const listenPort = () => { const a = server && server.address(); return (a && a.port) || port; };
  function hello(n) {
    // i numeri scaduti lasciano il posto; quelli ancora buoni no: se cadesse il più vecchio, chiunque con 64 richieste
    // farebbe fallire il saluto di un altro. Da pieno non si dà un numero (429) finché uno non scade o non viene usato
    const now = Date.now();
    for (const [k, until] of hellos) if (until < now) hellos.delete(k);
    if (hellos.size >= MAX_HELLOS) return null;
    const nonce = crypto.randomBytes(16).toString('hex');
    hellos.set(nonce, now + HELLO_MS);
    return { app: 'platypus', proof: secret.hmac(token, 'engine:' + listenPort() + ':' + n), nonce };
  }
  function redeemHello(j) {
    if (!j || typeof j.nonce !== 'string' || typeof j.proof !== 'string') return '';
    const until = hellos.get(j.nonce);
    if (!until) return '';
    hellos.delete(j.nonce); // anche se la prova è sbagliata: un numero, un tentativo
    if (Date.now() > until || !secret.sameHex(j.proof, secret.hmac(token, 'client:' + listenPort() + ':' + j.nonce))) return '';
    return newSession();
  }
  // ---- biglietti: l'indirizzo che si dà al sistema per aprire il browser ("Apri nel browser", il report, npm run web)
  // finisce tra gli argomenti di un processo, che su Linux e macOS gli altri utenti possono leggere. Lì non va la
  // sessione, che vale finché il motore resta acceso, ma un biglietto: vale una volta sola e per 30 secondi, e la pagina
  // lo cambia con una sessione appena si apre (renderer/session.js). Chi lo legge dopo trova un biglietto già usato;
  // se arriva prima, la scheda dell'utente resta chiusa a chiave, e si vede.
  const MAX_TICKETS = 64, TICKET_MS = 30000;
  const tickets = new Map(); // biglietto -> quando scade
  function newTicket() {
    const now = Date.now();
    for (const [k, until] of tickets) if (until < now) tickets.delete(k);
    while (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value); // li crea solo chi ha già una sessione
    const t = crypto.randomBytes(24).toString('hex');
    tickets.set(t, now + TICKET_MS);
    return t;
  }
  function redeemTicket(t) {
    const until = tickets.get(t);
    if (!until) return '';
    tickets.delete(t);
    return Date.now() > until ? '' : newSession();
  }
  // la sessione di una richiesta: nell'intestazione; nell'indirizzo solo per i due stream (EventSource non ha intestazioni)
  function hasSession(req, url, stream) {
    const h = req.headers['x-platypus-session'];
    const id = typeof h === 'string' && h ? h : stream ? url.searchParams.get('s') : '';
    return typeof id === 'string' && !!id && sessions.has(id);
  }

  const ownOrigin = o => { const m = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)$/.exec(o); return !!m && Number(m[1]) === server.address().port; };
  // gli hook (SEC-HOOK-1): la chiave che devono presentare, e il loro percorso
  const hookSec = secret.hookInfo(secretDir);
  const isHookPath = p => p === hooks.MARK || p.startsWith(hooks.MARK + '/') || p === hooks.LEGACY || p.startsWith(hooks.LEGACY + '/');
  // SEC-XSS-1: le intestazioni di ogni risposta, messe prima di tutto il resto (anche di un 400 o di un 403): il browser
  // non indovina il tipo e, se qualcuno apre una risposta come pagina, non esegue e non carica niente. Le pagine
  // dell'ufficio mettono al suo posto la loro politica (CSP), in fondo
  const safeHeaders = res => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  };
  const onRequest = (req, res) => {
    safeHeaders(res);
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { res.writeHead(400); return res.end(); } // es. "GET http://[ HTTP/1.1"
    // accetta solo richieste locali dirette (anche contro il DNS rebinding)
    const hostOk = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '');
    if (!hostOk) { res.writeHead(403); return res.end(); }
    // e dalle pagine dell'ufficio soltanto: un'altra pagina su localhost (un dev server, un notebook) ha un'altra porta
    // e non deve poter cambiare le opzioni, scrivere il CLAUDE.md o aprire terminali. Senza Origin: hook (curl) e programmi locali.
    if (req.headers.origin && !ownOrigin(req.headers.origin)) {
      res.writeHead(403); return res.end();
    }
    // Un hook vale solo se arriva su TLS (curl ha già controllato che la chiave pubblica sia la nostra) e porta la chiave
    // degli hook. Altrimenti niente: nessun testo in risposta (per Claude Code è come un ufficio chiuso) e lo stato non cambia.
    // Gli hook scritti dalle versioni precedenti, in chiaro, finiscono qui finché il motore non li riscrive (all'avvio).
    if (isHookPath(url.pathname) && !(req.socket.encrypted && secret.sameHex(String(req.headers['x-platypus-hook'] || ''), hookSec.key))) {
      req.resume(); res.writeHead(401); return res.end();
    }
    // il saluto (secret.js): non vuole una sessione, serve a chiederla
    if (url.pathname === '/api/hello' && req.method === 'GET') {
      const n = url.searchParams.get('n') || '';
      if (!/^[0-9a-f]{32}$/.test(n)) return json(res, 400, { error: 'n' });
      const h = hello(n);
      return h ? json(res, 200, h) : json(res, 429, { error: 'busy' });
    }
    // tutto il resto dell'API e i due stream: solo con una sessione (pagine, file e hook no: gli hook hanno la loro strada)
    {
      const stream = url.pathname === '/events' || url.pathname === '/api/shell/events';
      const open = url.pathname === '/api/session' && req.method === 'POST';
      if ((stream || url.pathname.startsWith('/api/')) && !open && !hasSession(req, url, stream)) { req.resume(); return json(res, 401, { error: 'session' }); }
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 2e6) req.destroy(); });
      req.on('end', () => { handlePost(url, body, res, req).catch(e => json(res, 500, { ok: false, reason: tr('Qualcosa è andato storto nel motore di Platypus: {error}', { error: e.message }) })); });
      return;
    }
    // troppi stream aperti (SEC-HTTP-4): il prossimo aspetta che se ne chiuda uno
    if ((url.pathname === '/events' && clients.size >= LIMITS.streams) || (url.pathname === '/api/shell/events' && notifier.shells.size >= LIMITS.shellStreams)) {
      return json(res, 503, { error: 'streams' });
    }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      // chi è già collegato si mette in pari, poi il nuovo riceve lo stato intero da cui partono le differenze
      publish();
      if (!sent) sent = JSON.parse(JSON.stringify(fullState()));
      clients.add(res);
      res.write('data: ' + JSON.stringify(sent) + '\n\n');
      if (replay) res.write('event: replay\ndata: ' + JSON.stringify({ key: replay.key, title: replay.title, ...replay.frame() }) + '\n\n');
      req.on('close', () => clients.delete(res));
      return;
    }
    if (url.pathname === '/api/shell/events') return notifier.attach(req, res);
    if (url.pathname === '/api/state') return json(res, 200, { ...state.snapshot(), history: history.info() });
    if (url.pathname === '/i18n.js') { // traduzioni per la pagina (la lingua scelta nelle opzioni)
      const lang = i18n.getLang();
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end('window.AO_I18N=' + JSON.stringify({ lang, locale: i18n.localeTag(lang), dict: i18n.dict(lang), langs: i18n.LANGS }) + ';');
    }
    if (url.pathname === '/models.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }); return res.end(fs.readFileSync(path.join(__dirname, 'models.js'))); } // nomi dei modelli, età e contesto: gli stessi del motore
    if (url.pathname === '/state-patch.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }); return res.end(fs.readFileSync(path.join(__dirname, 'state-patch.js'))); } // le differenze dello stream /events, le stesse del motore
    if (url.pathname === '/drift-rule.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }); return res.end(fs.readFileSync(path.join(__dirname, 'drift-rule.js'))); } // la regola della deriva, la stessa del motore
    if (url.pathname === '/api/settings') return json(res, 200, state.settings);
    if (url.pathname === '/api/store') return json(res, 200, storeInfo());
    if (url.pathname === '/api/cowork-scan') return json(res, 200, state.coworkScan || {});
    if (url.pathname === '/api/parcel' || url.pathname === '/api/parcel/call' || url.pathname === '/api/parcel/block' || url.pathname === '/api/mail' || url.pathname === '/api/mail/letter') {
      const q = url.searchParams, sid = q.get('sid') || '', aid = q.get('aid') || 'main', text = q.get('text') === '1';
      let out = null;
      try {
        if (url.pathname === '/api/parcel') out = parcels.summary(sid, aid, { from: q.get('from'), limit: q.get('limit') });
        else if (url.pathname === '/api/parcel/call') out = parcels.call(sid, aid, q.get('n'), { text });
        else if (url.pathname === '/api/parcel/block') out = parcels.block(sid, aid, Number(q.get('i')));
        else if (url.pathname === '/api/mail') out = parcels.mail(sid);
        else out = parcels.letter(sid, q.get('id') || '', { text });
      } catch (e) { return json(res, 500, { ok: false, error: String(e && e.message || e).slice(0, 200) }); }
      return out ? json(res, 200, out) : json(res, 404, { ok: false, error: 'session' });
    }
    if (url.pathname === '/api/session-report') { // senza testo: il testo va solo in un'esportazione
      let r;
      try { r = sessionReportOf(url.searchParams.get('sid') || ''); } catch (e) { return json(res, 500, { ok: false, error: String(e && e.message || e).slice(0, 200) }); }
      return r.report ? json(res, 200, { ok: true, report: r.report }) : json(res, r.status, { ok: false, error: r.error });
    }
    if (url.pathname === '/api/agentmap') return json(res, 200, agentMap(url.searchParams));
    if (url.pathname === '/api/agentmind') return json(res, 200, agentMind(url.searchParams));
    if (url.pathname === '/api/embed') return json(res, 200, embedder.status());
    if (url.pathname === '/api/grounding') return json(res, 200, agentGrounding(url.searchParams));
    if (url.pathname === '/api/bottega/list') return json(res, 200, { ok: true, books: bottega.list() });
    if (url.pathname === '/api/bottega/claudemd') { const p = claudeMdPlan(Object.fromEntries(url.searchParams)); return p ? json(res, 200, { ok: true, ...p }) : json(res, 404, { ok: false }); }
    // gli hook di feedback: se ci sono, e le righe esatte che l'installazione scriverebbe (da mostrare prima della conferma)
    if (url.pathname === '/api/feedback/hooks') {
      try { return json(res, 200, { ok: true, installed: hooks.feedbackStatus({ base }), ...hooks.feedbackPreview({ port, base, dir: secretDir }) }); }
      catch (e) { return json(res, 200, { ok: false, reason: tr('Non riesco a leggere le impostazioni di Claude Code: {error}', { error: e.message }) }); }
    }
    // il registro dei messaggi agli agenti di un progetto (scheda FEEDBACK del Libro), dal più recente
    if (url.pathname === '/api/feedback/log') {
      const cwd = projectCwd(Object.fromEntries(url.searchParams));
      if (!cwd) return json(res, 404, { ok: false });
      try { return json(res, 200, { ok: true, demo: isDemoCwd(cwd), entries: (isDemoCwd(cwd) ? demoFeedbackLog : feedbackLog).recent(cwd, 200).map(feedbackRow) }); } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    // la ricerca nell'archivio sui passi salvati (S12b): per il progetto (sid, cwd o key) o per tutti
    if (url.pathname === '/api/history/search') {
      try {
        history.flush();
        const q = Object.fromEntries(url.searchParams);
        const sc = historyScope(q);
        if (!sc) return json(res, 404, { ok: false });
        if (!sc.store) return json(res, 200, { ok: true, demo: true, results: [], scanned: 0, partial: false });
        const projects = sc.projects;
        const r = search.searchSteps(sc.store, {
          projects, file: (q.file || '').slice(0, 200), command: (q.command || '').slice(0, 200), error: (q.error || '').slice(0, 200), outcome: q.outcome,
          from: Number(q.from) || undefined, to: Number(q.to) || undefined, limit: Number(q.limit) || 50,
        });
        return json(res, 200, { ok: true, demo: sc.demo, ...r });
      } catch (e) { // il testo finisce sotto il campo di ricerca del Libro (renderer/bottega.js)
        return json(res, e.code === 'bad-query' ? 400 : 200, { ok: false, error: e.code === 'bad-query' ? tr('Per cercare serve almeno un file, un comando o un errore.') : tr('Non riesco a cercare nello storico: {error}', { error: e.message }) });
      }
    }
    // la scheda PAURE E CICATRICI del Libro (2.14, R9): livelli e regole degli ultimi 90 giorni, gli eventi recenti
    if (url.pathname === '/api/fear') {
      try {
        history.flush();
        const q = Object.fromEntries(url.searchParams);
        if (q.project && !q.key) q.key = q.project; // come /api/risks
        const sc = historyScope(q);
        if (!sc) return json(res, 404, { ok: false });
        if (!sc.store) return json(res, 200, { ok: true, demo: true, ...fear.summary(null, {}) });
        const fcwd = projectCwd(q);
        hooksInstalled(); // aggiorna hooksCache
        const extra = fcwd ? { guard: bottega.guardOf(fcwd), accepted: fear.acceptedView(bottega.acceptedOf(fcwd)), hooks: { feedback: !!hooksCache.f, outdated: !!hooksCache.fo } } : {};
        return json(res, 200, { ok: true, demo: sc.demo, ...fear.summary(sc.store, { projects: sc.projects, now: Date.now() }), ...extra });
      } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    // le azioni rischiose salvate (2.14): per il progetto (sid, cwd, key o project) o per tutti; session, from, to, missed=1
    if (url.pathname === '/api/risks') {
      try {
        history.flush();
        const q = Object.fromEntries(url.searchParams);
        if (q.project && !q.key) q.key = q.project;
        const sc = historyScope(q);
        if (!sc) return json(res, 404, { ok: false });
        if (!sc.store) return json(res, 200, { ok: true, demo: true, risks: [] });
        const risks = fear.queryRisks(sc.store, { projects: sc.projects, session: (q.session || '').slice(0, 200) || undefined, from: Number(q.from) || undefined, to: Number(q.to) || undefined, missed: q.missed === '1', limit: Number(q.limit) || 100 });
        return json(res, 200, { ok: true, demo: sc.demo, risks });
      } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    // lo storico nel tempo (S12): per il progetto (sid, cwd o key) o per tutti; metric=all dà tutte le metriche con la loro lettura
    if (url.pathname === '/api/history') {
      try {
        history.flush();
        const q = Object.fromEntries(url.searchParams);
        const sc = historyScope(q);
        if (!sc) return json(res, 404, { ok: false });
        if (!sc.store) return json(res, 200, { ok: true, demo: true });
        const projects = sc.projects, hstore = sc.store;
        // di base le ultime 26 settimane, compresa quella in corso, dall'inizio di una settimana
        const now = Date.now(), to = Number(q.to) || now + 1, from = Number(q.from) || historyQuery.addDays(historyQuery.bucketStart(now, 'week'), -7 * 25);
        const bucket = q.bucket || 'week', metric = q.metric || 'all';
        const one = m => { const r = historyQuery.query(hstore, { projects, metric: m, from, to, bucket }); return m === 'feedback' ? r : { ...r, trend: historyQuery.trend(r, now) }; };
        if (metric === 'all') {
          // le metriche delle sessioni in una lettura sola, più il feedback
          const all = historyQuery.queryAll(hstore, { projects, from, to, bucket });
          for (const m of Object.keys(all)) all[m].trend = historyQuery.trend(all[m], now);
          all.feedback = one('feedback');
          return json(res, 200, { ok: true, demo: sc.demo, from, to, bucket, metrics: all });
        }
        return json(res, 200, { ok: true, demo: sc.demo, ...one(metric) });
      } catch (e) { return json(res, e.code && /^bad-/.test(e.code) ? 400 : 200, { ok: false, error: e.message }); }
    }
    // l'esperimento sul feedback (S11): i due gruppi a confronto, per il progetto e per tutti i progetti
    if (url.pathname === '/api/feedback/experiment') {
      try {
        history.flush();
        const q = Object.fromEntries(url.searchParams);
        const sc = historyScope(q);
        if (!sc) return json(res, 404, { ok: false });
        if (!sc.store) return json(res, 200, { ok: true, demo: true });
        // nella demo il giro in tondo e le lezioni a inizio sessione sono in esperimento (dati finti, demo-history.js)
        const modes = sc.demo ? { sessionLessons: 'experiment', elder: 'on', loop: 'experiment', fear: 'experiment' } : Object.fromEntries(experiments.FEATURES.map(f => [f, feedback.modeOf(state.settings, f)]));
        return json(res, 200, { ok: true, demo: sc.demo, modes, minN: experiments.MIN_N, project: sc.projects ? experiments.results(sc.store, sc.projects) : null, all: experiments.results(sc.store) });
      } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    // quanti messaggi per funzione negli ultimi 7 giorni, in tutti i progetti (accanto agli interruttori delle opzioni)
    if (url.pathname === '/api/feedback/counts') {
      try { return json(res, 200, { ok: true, days: 7, counts: feedbackLog.counts(Date.now() - 7 * 86400000) }); } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    if (url.pathname === '/api/bottega/hints') {
      const s = state.sessions.get(url.searchParams.get('sid') || '');
      if (!s || !s.cwd) return json(res, 404, { ok: false });
      // told: quella lezione è arrivata anche all'agente (feedback acceso), non solo al fumetto
      try { return json(res, 200, { ok: true, hints: hints(s, agentsOf(s), bottega.view(s.cwd).lessons, state.now()).map(h => ({ ...h, told: feedbackGate.told(s.id, h.agent, h.lessonId) })) }); } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    if (url.pathname === '/api/bottega') {
      const cwd = projectCwd(Object.fromEntries(url.searchParams));
      return cwd ? json(res, 200, { ok: true, ...bottega.view(cwd) }) : json(res, 404, { ok: false });
    }
    if (url.pathname === '/api/stats/costs') return json(res, 200, stats.costHistory(Math.min(90, Number(url.searchParams.get('days')) || 14)));
    if (url.pathname === '/api/stats/honors') return json(res, 200, stats.honors());
    if (url.pathname === '/api/report') {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') || '') ? url.searchParams.get('day') : undefined;
      const r = stats.report(day);
      // la tendenza della settimana (S12), come stava alla fine di quel giorno (o adesso, per oggi)
      try {
        history.flush();
        const end = new Date(r.day + 'T00:00:00'); end.setDate(end.getDate() + 1);
        // con la demo accesa, la tendenza dei suoi tre mesi finti (come i costi della demo nel report)
        const ds = demoHistory();
        r.trend = historyQuery.reportTrend(ds || history.store, Math.min(Date.now(), end.getTime() - 1));
        if (ds) r.trend.demo = true;
        // la paura (2.14, R9): le paure mancate per agente e le cicatrici del giorno
        r.fear = fear.reportDay(ds || history.store, end.getTime() - 86400000, end.getTime());
        if (ds) r.fear.demo = true;
      } catch { r.trend = null; }
      // le righe su schemi ed esperimenti (2.21, K8), con i nomi di adesso; con la demo accesa quelle della sua demo del
      // confronto (K10), date dalla stessa regola rigiocando le sue sessioni, mai quelle vere
      const dc = demoCompare();
      if (dc) { dc.then(w => { try { r.lines = w ? w.daily.report(r.day, w.names()) : null; } catch { r.lines = null; } json(res, 200, r); }); return; }
      try { r.lines = dailyLines.report(r.day, dailyNames()); } catch { r.lines = null; }
      return json(res, 200, r);
    }
    if (url.pathname === '/api/compare') {
      // la carta d'identità di una sessione (K8); il segno per l'archivio, solo dalle impronte già nello storico (con la
      // demo accesa, anche quelli delle sessioni della sua demo del confronto, K10)
      if (url.searchParams.has('signs')) {
        try { history.flush(); } catch {}
        const dc = demoCompare();
        Promise.all([cards.signs(), dc ? dc.then(w => (w ? w.cards.signs() : null)) : null])
          .then(([b, d]) => json(res, 200, d && d.ok ? { ...b, signs: { ...b.signs, ...d.signs } } : b), () => json(res, 500, { ok: false, reason: 'store' }));
        return;
      }
      // una sessione della demo del confronto (K10): la carta e il confronto dal suo mondo
      const demoSide = ['card', 'a', 'b'].some(k => isDemoCmpSid(url.searchParams.get(k)));
      if (demoSide) {
        demoCompare().then(w => {
          if (!w) return json(res, 404, { ok: false, reason: 'missing' });
          if (url.searchParams.has('card')) return w.cards.card(url.searchParams.get('card') || '', { compute: false }).then(r => json(res, r.status, r.body));
          return compareSessions(url.searchParams, w).then(r => json(res, r.status, r.body));
        }).catch(() => json(res, 500, { ok: false, reason: 'store' }));
        return;
      }
      if (url.searchParams.has('card')) {
        const sid = url.searchParams.get('card') || '';
        const live = state.sessions.get(sid);
        if (live && live.demo) return json(res, 409, { ok: false, reason: 'demo' });
        try { history.flush(); } catch {}
        cards.card(sid, { compute: url.searchParams.get('compute') !== '0' }).then(r => json(res, r.status, r.body), () => json(res, 500, { ok: false, reason: 'store' }));
        return;
      }
      compareSessions(url.searchParams).then(r => json(res, r.status, r.body), () => json(res, 500, { ok: false, reason: 'store' }));
      return;
    }
    // gli SCHEMI (2.21, K5): gli ingressi si controllano in compare/patterns.js (validate); gli errori sono codici, mai l'ingresso
    if (url.pathname === '/api/patterns') {
      const v = comparePatterns.validate(url.searchParams);
      if (!v.ok) return json(res, 400, { ok: false, reason: v.reason });
      try { history.flush(); } catch {}
      const dc = demoCompare(); // con la demo accesa, gli SCHEMI della sua demo del confronto (K10)
      (dc ? dc.then(w => (w ? w.patterns : patterns)) : Promise.resolve(patterns)).then(P => P.view(v.q).then(r => (P === patterns || !r.body.ok ? r : { ...r, body: { ...r.body, demo: true } }))).then(r => json(res, r.status, r.body), () => json(res, 500, { ok: false, reason: 'store' }));
      return;
    }
    if (url.pathname === '/api/kinds') {
      const dc = demoCompare(); // con la demo accesa, i tipi della sua demo del confronto (K10), segnati demo: true (R22-DEMO-2)
      if (dc) { dc.then(w => json(res, 200, w ? { ...w.kinds.listing(), demo: true } : kinds.listing()), () => json(res, 500, { ok: false, reason: 'store' })); return; }
      try { history.flush(); return json(res, 200, kinds.listing()); } catch (e) { return json(res, 500, { ok: false, reason: 'store' }); }
    }
    // gli ESPERIMENTI (2.21, K6): senza id il listato (definizioni e corse), con id i risultati di uno. Con la demo accesa,
    // quelli della sua demo del confronto (K10)
    if (url.pathname === '/api/experiments') {
      try { history.flush(); } catch {}
      const id = url.searchParams.get('id');
      const dc = demoCompare();
      (dc ? dc.then(w => (w ? w.experiments : cmpExperiments)) : Promise.resolve(cmpExperiments)).then(X => {
        if (id === null) return json(res, 200, X === cmpExperiments ? X.listing() : { ...X.listing(), demo: true }); // R22-DEMO-2
        return X.results(id).then(r => (r.ok ? json(res, 200, r) : json(res, r.status || 400, { ok: false, reason: r.reason })));
      }).catch(() => json(res, 500, { ok: false, reason: 'store' }));
      return;
    }
    if (url.pathname === '/api/archive') {
      let list;
      try { list = listArchive({ base, liveIds: liveIds() }); } catch (e) { return json(res, 500, { error: e.message }); }
      // con la demo accesa, prima le sessioni della sua demo del confronto (K10), segnate demo: true
      const dc = demoCompare();
      if (dc) { dc.then(w => json(res, 200, w ? [...w.rows, ...list] : list), () => json(res, 200, list)); return; }
      return json(res, 200, list);
    }
    // file statici
    let rel;
    // un percorso con un "%" sbagliato (es. "/%") non deve far cadere il server
    try { rel = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname === '/report' ? '/report.html' : url.pathname); }
    catch { res.writeHead(400); return res.end(); }
    // un byte nullo farebbe lanciare fs.readFile (e cadere il server): basta un <img src=".../%00"> in una pagina web
    if (rel.includes('\0')) { res.writeHead(400); return res.end(); }
    const file = path.normalize(path.join(RENDERER, rel));
    // dentro renderer/ e basta: senza il separatore passerebbe anche una cartella sorella come renderer-old/
    if (!file.startsWith(RENDERER + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('404'); }
      const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
      if (path.extname(file) === '.html') Object.assign(headers, { 'Content-Security-Policy': CSP, 'X-Frame-Options': 'DENY' });
      res.writeHead(200, headers);
      res.end(data);
    });
  };
  // Una porta sola, due protocolli: la pagina e l'API in chiaro come sempre (solo 127.0.0.1), gli hook su TLS. Il primo
  // byte di una connessione dice quale: 0x16 apre TLS, tutto il resto è HTTP. Le due metà non ascoltano da sole:
  // ricevono le connessioni da qui.
  const plain = http.createServer(onRequest);
  const secure = https.createServer(secret.tlsOptions(secretDir), onRequest);
  secure.on('tlsClientError', () => {}); // una stretta di mano lasciata a metà (un'altra impronta) non è un errore del motore
  const socks = new Set(); // le connessioni aperte: alla chiusura del motore non devono restare servite da un motore fermo
  const server = net.createServer(sock => {
    sock.on('error', () => {});
    socks.add(sock);
    sock.once('close', () => socks.delete(sock));
    // chi si collega e non manda niente non resta appeso per sempre
    const idle = setTimeout(() => sock.destroy(), 60000);
    sock.once('close', () => clearTimeout(idle));
    sock.once('readable', () => {
      clearTimeout(idle);
      const first = sock.read(1);
      if (!first) return sock.destroy();
      sock.unshift(first);
      (first[0] === 0x16 ? secure : plain).emit('connection', sock);
    });
  });

  let historyReady = Promise.resolve(null);
  let retentionRun = null;
  function retention() {
    if (retentionRun) return retentionRun; // un giro alla volta
    bottega.save(); // quello che il Libro ha in memoria va nello storico prima di sfoltirlo
    retentionRun = runRetention({ store: history.store, bottega, kinds, settings: state.settings })
      .catch(e => { console.error('[platypus] store: conservazione non riuscita (' + (e && e.message || e) + ')'); return null; })
      .finally(() => { retentionRun = null; });
    return retentionRun;
  }
  const retentionTimer = setInterval(() => { retention(); }, 6 * 3600000);
  retentionTimer.unref && retentionTimer.unref();
  const ready = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      watcher.start();
      registry.start();
      weather.start();
      try { scanCowork(); } catch {}
      scanExtraClaude().catch(() => {});
      // hook di una versione precedente (senza approvazione dall'ufficio): aggiornali
      // (anche quelli scritti in chiaro per questa porta, o con un'altra impronta: SEC-HOOK-1)
      try { if (hooks.status({ base }) && hooks.outdated({ base, port, dir: secretDir })) hooks.install({ port, base, dir: secretDir }); } catch {}
      // quelli di feedback si riscrivono solo se c'erano già, e solo per gli eventi che avevano: mai installati da soli
      try { if (hooks.feedbackStale({ base, port, dir: secretDir })) hooks.installFeedback({ port, base, dir: secretDir, keep: true }); } catch {}
      // i dati della 2.12 entrano nello storico la prima volta, senza far aspettare l'ufficio
      historyReady = history.start().then(r => {
        // la prima volta i dati della 2.12 arrivano dopo che statistiche e Libri sono partiti: si rileggono
        if (r && r.done && r.imported) { stats.reload(); bottega.reloadFromStore(); }
        return r;
      }).catch(() => null);
      // conservazione e dimensione: subito dopo, e poi ogni 6 ore, a piccoli blocchi
      historyReady.then(() => retention()).catch(() => {});
      resolve({ port });
    });
  });

  function stop() {
    clearInterval(hb);
    watcher.stop();
    registry.stop();
    demo.stop();
    weather.stop();
    clearInterval(coworkTimer);
    clearInterval(extraTimer);
    for (const w of extraWatchers.values()) w.stop();
    for (const w of coworkWatchers.values()) w.stop();
    stopping = true;
    for (const id of [...approvals.keys()]) finishApproval(id, null);
    if (replay) replay.stop();
    stats.stop();
    notifier.stop();
    clearInterval(learnTimer); clearTimeout(learnSoon); clearInterval(judgeTimer);
    clearInterval(summaryTimer);
    // le sessioni appena finite: l'ultimo giro del pacco (C9), prima che il Libro salvi (le letture pesanti)
    try { parcelHistory.sweep(state); } catch {}
    try { ledger.stop(state); } catch {}
    bottega.stop();
    embedder.stop();
    state.stop();
    clearInterval(retentionTimer);
    try { history.summarize(state, { counts: sessionCounts, final: true }); } catch {}
    try { history.flush(); fingerprints.stop(state); } catch {} // le impronte delle sessioni appena finite, piccole
    history.stop(); // per ultimo: statistiche, Libro e registro hanno appena salvato
    for (const c of clients) try { c.end(); } catch {}
    server.close();
    try { plain.closeIdleConnections(); secure.closeIdleConnections(); } catch {}
    // quello che resta (una risposta appena scritta deve fare in tempo a partire) si chiude subito dopo
    const late = setTimeout(() => { for (const s of socks) s.destroy(); }, 250);
    late.unref && late.unref();
  }

  // "Dimentica questo progetto" con tutto quello che il motore ha in memoria
  // gli SCHEMI in memoria (K5) si buttano: un progetto dimenticato non resta nemmeno nei numeri
  function forgetProject(key) { patterns.invalidate(); const r = history.forgetProject(key, { state, bottega, stats, embedder, fingerprints, kinds, experiments: cmpExperiments, daily: dailyLines }); cards.invalidate(); patterns.invalidate(); return r; }

  // lo storico per la sezione ARCHIVIO delle opzioni: dove sta, quanto pesa, per quanto tiene, che cosa ha tolto
  // l'ultima volta, le copie di sicurezza accanto, i progetti che conosce (per "Dimentica")
  function storeInfo() {
    const st = history.store, info = st.info(), s = state.settings;
    let used = null, last = null, projects = [];
    try { used = st.driver && typeof st.driver.usedBytes === 'function' ? st.driver.usedBytes() : null; } catch {}
    try { last = JSON.parse(st.getMeta('retentionLast') || 'null'); } catch {}
    try {
      projects = st.collection('projects').find({}, { sort: { lastSeen: -1 }, limit: 300 })
        .map(p => ({ key: p._id, name: p.name || '', remote: p.remote || '', lastSeen: p.lastSeen || 0 }));
    } catch {}
    const backups = history.backups(); // "Dimentica" cancella anche queste
    return {
      ok: true, backend: info.backend, persistent: !!info.persistent, file: info.file || '', sizeBytes: info.sizeBytes || 0, usedBytes: used,
      notice: history.notice(), limitMB: s.storeMaxMB,
      retention: { steps: s.storeKeepSteps, sessions: s.storeKeepSessions, feedback: s.storeKeepFeedback, lessons: s.storeKeepLessons },
      collections: info.collections.map(c => ({ name: c.name, count: c.count })), last, backups, projects,
    };
  }

  return { limits: LIMITS, state, history, historyReady: () => historyReady, retention, forgetProject, sessionCounts, stats, notify: notifier, bottega, parcels, parcelHistory, ledger, fingerprints, fingerprintOf, kinds, patterns, compareExperiments: cmpExperiments, dailyLines, cards, embedder, learnLive, feedbackStats, feedbackLog, feedbackGate, feedbackSaid: () => feedbackSaid.slice(), judgeFeedback, feedbackPending, demo, server, ready, stop, port, newSession, newTicket, base: base || claudeDir(), hooks: {
    install: () => hooks.install({ port, base, dir: secretDir }),
    uninstall: () => hooks.uninstall({ base }),
    status: () => hooks.status({ base }),
    installFeedback: opts => hooks.installFeedback({ port, base, dir: secretDir, ...opts }),
    uninstallFeedback: () => hooks.uninstallFeedback({ base }),
    feedbackStatus: () => hooks.feedbackStatus({ base }),
  } };
}

module.exports = { startCore, DEFAULT_PORT, demoParcelSubs };
