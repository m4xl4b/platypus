'use strict';
// Il modello ONNX gira qui, in un worker_thread: l'ufficio non si blocca mai mentre calcola i vettori.
// Riceve {id, texts} e risponde {id, vecs} oppure {id, error}. Non va mai in rete: i modelli remoti sono spenti.

const { parentPort, workerData } = require('worker_threads');
const { loadTransformers, localDir } = require('./index');

let loading = null;
async function load() {
  const T = await loadTransformers(workerData.transformers);
  // la versione di transformers.js (che fissa quella di onnxruntime): per non mescolare nella cache vettori di motori diversi
  runtime = T.env && typeof T.env.version === 'string' ? 'transformers.js ' + T.env.version : '';
  T.env.allowRemoteModels = false;
  T.env.allowLocalModels = true;
  if (!workerData.modelsDir) return T.pipeline('feature-extraction', workerData.model, { dtype: workerData.dtype });
  T.env.cacheDir = workerData.modelsDir;
  T.env.localModelPath = workerData.modelsDir;
  // dalla cartella della revisione fissata con cui il modello è stato scaricato (index.js, SEC-SUPPLY-3): solo i suoi file
  return T.pipeline('feature-extraction', localDir(workerData.modelsDir, workerData.model, workerData.revision), { dtype: workerData.dtype });
}

let runtime = '';
parentPort.on('message', async ({ id, texts }) => {
  try {
    const pipe = await (loading || (loading = load()));
    const out = await pipe(texts, { pooling: workerData.pooling || 'mean', normalize: true });
    const dim = out.dims[out.dims.length - 1], data = out.data;
    const vecs = texts.map((_, i) => Array.from(data.subarray(i * dim, (i + 1) * dim)));
    parentPort.postMessage({ id, vecs, runtime });
  } catch (e) {
    if (loading && !(await loading.then(() => true, () => false))) loading = null; // il caricamento è fallito: si riprova la prossima volta
    parentPort.postMessage({ id, error: e && e.message ? e.message : String(e) });
  }
});
