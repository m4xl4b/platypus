'use strict';
// Provider ONNX facoltativo di Platypus: un modello multilingue piccolo che gira sul computer, in un worker_thread.
// Lo stesso contratto dei provider del motore (src/core/embed): { id, dim, embed(texts, kind), ready() }.
//
// Si installa a parte con `npm run embed:onnx:install`, che chiede conferma, esegue npm in questa cartella e
// scarica il modello in <cartella dei dati>/models/ (l'unica chiamata di rete nuova, sempre esplicita).
// Durante l'uso non scarica mai niente: i modelli remoti sono spenti.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

// i modelli che il provider sa usare, ognuno con le sue impostazioni:
//   dtype    il file da scaricare (q8 = quantizzato), sizeMB quanto pesa, pooling come si fa un vettore da un testo,
//   prefix   che cosa va davanti al testo (la domanda e il documento si scrivono diversi per questi modelli)
const QWEN3_QUERY = 'Instruct: Given a task for a coding agent, retrieve the agent actions that work on it\nQuery: '; // come per Ollama
// Qwen3-Embedding 0.6B (Apache-2.0, 1024 dimensioni, multilingue): misurato il 2026-11-18 batte il TF-IDF
// (docs/plans/embedding-calibration.md) e ha preso il posto di Xenova/multilingual-e5-small, che non lo batteva
// SEC-SUPPLY-3 (2.18): il modello è fissato. "revision" è il commit del repository su huggingface.co da cui si scarica,
// "files" lo SHA-256 dei due file grandi (il modello e il tokenizer: gli altri sono piccoli file di configurazione, che
// hanno solo quel commit a fissarli). Un file diverso non si installa. Cambiare modello o revisione è una modifica
// al codice, qui: i valori si leggono da https://huggingface.co/api/models/<modello>?blobs=true (sha e lfs.sha256).
const MODELS = Object.freeze({
  'onnx-community/Qwen3-Embedding-0.6B-ONNX': Object.freeze({
    dtype: 'q8', sizeMB: 585, pooling: 'last_token', license: 'Apache-2.0', prefix: kind => (kind === 'query' ? QWEN3_QUERY : ''),
    revision: 'c25a394dd583836952667c12f008335071b3f43d',
    files: Object.freeze({
      'onnx/model_quantized.onnx': '87cd124e0ef1fd1f223ebc283efccbaeac386d0b08344701c46975d0657b591f',
      'tokenizer.json': 'def76fb086971c7867b829c23a26261e38d9d74e02139253b38aeb9df8b4b50a',
    }),
  }),
});
const MODEL = 'onnx-community/Qwen3-Embedding-0.6B-ONNX'; // il modello che si installa
// un modello che il provider non conosce (scelto per una prova): impostazioni neutre
const GENERIC = Object.freeze({ dtype: 'q8', sizeMB: 0, pooling: 'mean', license: '', prefix: () => '' });
const specOf = model => MODELS[model] || GENERIC;
const DTYPE = specOf(MODEL).dtype;
const SIZE_MB = specOf(MODEL).sizeMB;
const MARKER = '.platypus-ok';                // scritto dopo uno scaricamento riuscito
const LOAD_MS = 60000;                        // la prima richiesta carica il modello: ci può mettere un po'

// i pacchetti npm sono installati in questa cartella?
function installed(transformers) {
  try { require.resolve(transformers || '@huggingface/transformers', { paths: [__dirname] }); return true; } catch { return false; }
}
function markerOf(modelsDir, model = MODEL) { return path.join(modelsDir, ...model.split('/'), MARKER); }
// la revisione e gli SHA-256 fissati per un modello, o null per un modello che il provider non conosce (una prova)
function pinOf(model = MODEL) { const m = MODELS[model]; return m && m.revision ? { revision: m.revision, files: m.files } : null; }
function readMarker(modelsDir, model = MODEL) { try { return JSON.parse(fs.readFileSync(markerOf(modelsDir, model), 'utf8')); } catch { return null; } }
// il segno dice che i file sono quelli fissati? (lo scrive solo chi li ha controllati: download o adopt)
function markerPinned(marker, pin) {
  return !!marker && !!pin && marker.revision === pin.revision && !!marker.files && Object.entries(pin.files).every(([file, sha]) => marker.files[file] === sha);
}
// il testo del segno per un modello controllato
function markerText(model = MODEL, extra = {}) { const pin = pinOf(model); return JSON.stringify({ model, ...extra, ...(pin ? { revision: pin.revision, files: pin.files } : {}), at: new Date().toISOString() }) + '\n'; }
// scaricato e controllato? Per un modello fissato il segno deve portare la revisione e gli SHA-256 di adesso
function hasModel(modelsDir, model = MODEL) {
  try {
    if (!modelsDir || !fs.existsSync(markerOf(modelsDir, model))) return false;
    const pin = pinOf(model);
    return pin ? markerPinned(readMarker(modelsDir, model), pin) : true;
  } catch { return false; }
}
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = require('crypto').createHash('sha256');
    fs.createReadStream(file).on('data', c => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}
// i file fissati sono sul disco con lo SHA-256 giusto? transformers.js li tiene in <modelli>/<modello>/ oppure, con una
// revisione, in <modelli>/<modello>/<revisione>/: si guarda in tutti e due i posti. → { ok, why }
async function verifyFiles(modelsDir, model = MODEL, pin = pinOf(model)) {
  if (!pin) return { ok: true, why: '' };
  const root = path.join(modelsDir, ...model.split('/'));
  for (const [file, sha] of Object.entries(pin.files)) {
    const found = [path.join(root, ...file.split('/')), path.join(root, pin.revision, ...file.split('/'))].find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });
    if (!found) return { ok: false, why: 'missing file: ' + file };
    const got = await sha256File(found);
    if (got !== sha) return { ok: false, why: 'SHA-256 mismatch: ' + file };
  }
  return { ok: true, why: '' };
}
// la cartella da cui il worker carica il modello, sul disco e senza rete: quella della revisione fissata, se c'è
// (<modelli>/<modello>/<revisione>/, dove transformers.js scarica con una revisione), se no <modelli>/<modello>/ (i modelli
// scaricati prima della 2.18, e quelli senza revisione). Si carica dalla cartella e non dal nome del modello perché
// transformers.js 4 decide quali file servono (config.json, il tokenizer) guardando la revisione "main" anche quando
// gli si dà una revisione: con i file nella cartella della revisione non trovava più config.json né il tokenizer
function localDir(modelsDir, model = MODEL, revision = (pinOf(model) || {}).revision) {
  const root = path.join(modelsDir, ...model.split('/'));
  if (revision && fs.existsSync(path.join(root, revision, 'config.json'))) return path.join(root, revision);
  return root;
}
// un modello scaricato prima della 2.18 ha un segno senza revisione: se i file sul disco sono proprio quelli fissati
// il segno si aggiorna (una volta sola, senza riscaricare niente); se no il modello conta come non installato
async function adopt(modelsDir, model = MODEL) {
  try {
    const pin = pinOf(model), old = readMarker(modelsDir, model);
    if (!pin || !old || markerPinned(old, pin)) return hasModel(modelsDir, model);
    if (!(await verifyFiles(modelsDir, model, pin)).ok) return false;
    fs.writeFileSync(markerOf(modelsDir, model), markerText(model, { dtype: old.dtype, dim: old.dim }));
    return true;
  } catch { return false; }
}
const prefix = (kind, model = MODEL) => specOf(model).prefix(kind);

// carica transformers.js (pacchetto ESM; per le prove un modulo finto indicato con un percorso)
async function loadTransformers(spec) {
  const m = await import(spec && path.isAbsolute(spec) ? pathToFileURL(spec).href : (spec || '@huggingface/transformers'));
  return m.pipeline ? m : m.default;
}

function create(settings = {}, { modelsDir, transformers, timeoutMs = 5000, model = MODEL, dtype } = {}) {
  dtype = dtype || specOf(model).dtype;
  const pooling = specOf(model).pooling;
  const id = 'onnx:' + model;
  const p = { id, dim: 0, state: 'unknown', model, detail: '', hint: '', worker: null };
  const pending = new Map();
  let seq = 0, loaded = false;
  const fail = (state, detail, hint) => { Object.assign(p, { state, detail, hint: hint || '', dim: 0 }); return false; };
  p.timeoutFor = () => (loaded ? timeoutMs : LOAD_MS); // per la coda del motore: il primo uso carica il modello
  p.readyTimeoutMs = LOAD_MS + timeoutMs;

  function start() {
    if (p.worker) return;
    const { Worker } = require('worker_threads');
    p.worker = new Worker(path.join(__dirname, 'worker.js'), { workerData: { model, dtype, pooling, modelsDir, transformers: transformers || null, revision: (pinOf(model) || {}).revision || null } });
    p.worker.unref();
    // m.runtime: la versione di transformers.js del worker, per la cache su disco del motore (DiskCache, p.cacheTag)
    p.worker.on('message', m => { if (m.runtime) p.cacheTag = m.runtime; const w = pending.get(m.id); if (!w) return; pending.delete(m.id); m.error ? w.reject(new Error('onnx: ' + m.error)) : w.resolve(m.vecs.map(v => Float32Array.from(v))); });
    const down = e => { for (const w of pending.values()) w.reject(e); pending.clear(); p.worker = null; loaded = false; };
    p.worker.on('error', e => down(new Error('onnx: ' + e.message)));
    p.worker.on('exit', code => down(new Error('onnx: worker exited (' + code + ')')));
  }
  function ask(texts, ms) {
    start();
    return new Promise((resolve, reject) => {
      const n = ++seq;
      const timer = setTimeout(() => { pending.delete(n); reject(new Error('onnx: timeout ' + ms + ' ms')); }, ms);
      if (timer.unref) timer.unref();
      pending.set(n, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
      p.worker.postMessage({ id: n, texts });
    });
  }

  p.ready = async () => {
    if (!installed(transformers)) return fail('not-installed', 'the npm packages of optional/embed-onnx are not installed', 'npm run embed:onnx:install');
    if (!hasModel(modelsDir, model) && !(await adopt(modelsDir, model))) return fail('not-installed', 'model not downloaded, or not the pinned files: ' + model, 'npm run embed:onnx:install');
    if (p.state === 'ready' && p.worker && p.dim) return true;
    try {
      const [v] = await ask([prefix('query', model) + 'ping'], LOAD_MS);
      loaded = true;
      Object.assign(p, { dim: v.length, state: 'ready', detail: '', hint: '' });
      return true;
    } catch (e) { return fail('error', e.message); }
  };
  // per le opzioni: installato e con il modello? Senza avviare il worker
  p.check = async () => {
    if (!installed(transformers)) return fail('not-installed', 'the npm packages of optional/embed-onnx are not installed', 'npm run embed:onnx:install');
    if (!hasModel(modelsDir, model) && !(await adopt(modelsDir, model))) return fail('not-installed', 'model not downloaded, or not the pinned files: ' + model, 'npm run embed:onnx:install');
    if (p.state !== 'ready') Object.assign(p, { state: 'ready', detail: '', hint: '' });
    return true;
  };
  p.embed = async (texts, kind) => {
    if (p.state !== 'ready' || !p.worker) throw new Error('onnx: not ready');
    return ask(texts.map(t => prefix(kind, model) + t), loaded ? timeoutMs : LOAD_MS);
  };
  p.stop = () => { if (p.worker) { const w = p.worker; p.worker = null; w.terminate().catch(() => {}); } };
  return p;
}

// per lo script di installazione: scarica il modello (l'unica volta in cui si va in rete) e lascia il segno
async function download(modelsDir, { transformers, model = MODEL, dtype, log = console.log } = {}) {
  dtype = dtype || specOf(model).dtype;
  fs.mkdirSync(modelsDir, { recursive: true });
  const T = await loadTransformers(transformers);
  const pin = pinOf(model);
  T.env.allowRemoteModels = true;
  // si scarica tutto nella cache (<modelli>/<modello>/<revisione>/), senza leggere copie sul disco che non sono della revisione
  T.env.allowLocalModels = false;
  T.env.cacheDir = modelsDir;
  T.env.localModelPath = modelsDir;
  // transformers.js 4 chiede config.json e tokenizer_config.json anche alla revisione "main", prima di caricare quella
  // fissata: con il commit scritto nel percorso ogni richiesta va al commit fissato (SEC-SUPPLY-3)
  if (pin) T.env.remotePathTemplate = '{model}/resolve/' + pin.revision + '/';
  log('Downloading ' + model + ' (' + dtype + (pin ? ', revision ' + pin.revision.slice(0, 12) : '') + ') into ' + modelsDir + ' …');
  await T.pipeline('feature-extraction', model, pin ? { dtype, revision: pin.revision } : { dtype });
  // SEC-SUPPLY-3: i file scaricati devono essere quelli fissati; se no si tolgono e l'installazione fallisce
  const check = await verifyFiles(modelsDir, model, pin);
  if (!check.ok) {
    try { fs.rmSync(path.join(modelsDir, ...model.split('/')), { recursive: true, force: true }); } catch {}
    throw new Error('the downloaded files are not the pinned ones (' + check.why + '): nothing was installed');
  }
  // la prova si fa come la farà il worker: dalla cartella sul disco, con la rete spenta. Se non va, non si lascia il segno
  T.env.allowRemoteModels = false;
  T.env.allowLocalModels = true;
  const pipe = await T.pipeline('feature-extraction', localDir(modelsDir, model), { dtype });
  const out = await pipe([prefix('query', model) + 'prova', prefix('document', model) + 'test'], { pooling: specOf(model).pooling, normalize: true });
  const dim = out.dims[out.dims.length - 1];
  fs.mkdirSync(path.dirname(markerOf(modelsDir, model)), { recursive: true });
  fs.writeFileSync(markerOf(modelsDir, model), markerText(model, { dtype, dim }));
  return { model, dtype, dim, revision: pin ? pin.revision : '' };
}

module.exports = { create, download, installed, hasModel, markerOf, markerText, pinOf, verifyFiles, adopt, localDir, loadTransformers, prefix, specOf, MODELS, MODEL, DTYPE, SIZE_MB };
