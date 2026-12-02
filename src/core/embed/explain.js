'use strict';
// Gli errori delle fonti dei vettori, detti nella lingua dell'ufficio (V-7, piano 2.17): i provider tengono in
// `detail` il messaggio tecnico in inglese (serve nei log e nelle prove); alle opzioni arriva una frase che dice che
// cosa fare, con il messaggio tecnico dopo, tra parentesi. Si traduce quando si risponde (status), non quando
// l'errore capita: così segue la lingua anche se cambia dopo.

const { tr } = require('../../i18n');

// source: 'ollama' | 'onnx' · detail: il messaggio tecnico del provider → la frase da mostrare ('' se non c'è niente)
function explain(source, detail) {
  const raw = String(detail || '').trim();
  if (!raw) return '';
  const after = msg => msg + ' (' + raw + ')';
  if (source === 'onnx') {
    if (/is missing|has no create|not installed/i.test(raw)) return after(tr('Il modello ONNX non è installato: è facoltativo, si aggiunge con il comando indicato.'));
    if (/timeout/i.test(raw)) return after(tr('Il modello ONNX ci mette troppo a rispondere: riprova tra poco.'));
    return tr('Errore del modello ONNX: {error}', { error: raw });
  }
  if (/not a loopback address/i.test(raw)) return after(tr('L\'indirizzo di Ollama deve essere di questo computer (127.0.0.1, ::1 o localhost): correggilo qui sopra.'));
  // i modelli prima della rete: "model … not found" di /api/embed non è un Ollama spento
  if (/no embedding model/i.test(raw)) return after(tr('Ollama risponde, ma non ha nessun modello di embedding: scaricane uno con il comando indicato.'));
  if (/model\b.*\bnot found/i.test(raw)) return after(tr('Ollama risponde, ma il modello manca: scaricalo con il comando indicato, o scegline un altro qui sopra.'));
  if (/timeout|ETIMEDOUT/i.test(raw)) return after(tr('Ollama non ha risposto in tempo: forse sta ancora caricando il modello. Aspetta un momento e riapri le opzioni.'));
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|socket hang up|is not answering/i.test(raw)) {
    return after(tr('Ollama non risponde: avvialo (apri l\'app Ollama, o lancia «ollama serve») e controlla l\'indirizzo qui sopra.'));
  }
  if (/\/api\/tags \d+/.test(raw)) return after(tr('A questo indirizzo risponde qualcosa che non sembra Ollama: controlla l\'indirizzo qui sopra.'));
  if (/^suspended$/i.test(raw)) return tr('Fonte sospesa per qualche minuto dopo tre errori di fila.');
  return tr('Errore di Ollama: {error}', { error: raw });
}

module.exports = { explain };
