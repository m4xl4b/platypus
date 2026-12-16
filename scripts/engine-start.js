// Avvio di un motore di prova che non cade per una porta occupata per caso (solo per le prove).
// In CI (Ubuntu) le porte 47910–48089 delle prove stanno dentro le porte effimere del sistema (32768–60999): una
// connessione delle prove di prima (anche chiusa, in TIME_WAIT) o un altro processo può tenerne una per qualche
// secondo, e listen() risponde EADDRINUSE (successo il 2026-12-07 sulla 47936). E un motore riavviato sulla stessa
// porta può arrivare prima che il sistema l'abbia lasciata. Qui: se la porta è occupata si ferma il motore mancato,
// si aspetta un poco e si riprova, sulla stessa porta o su quella che dice next() (per esempio freePort, qui sotto). Ogni altro errore passa com'è.
const net = require('net');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// make(port) crea il motore (startCore); risolve con il motore pronto. La porta vera: engine.server.address().port
async function startEngine(make, port, { next = p => p, tries = 8, delay = 250 } = {}) {
  for (let i = 1; ; i++) {
    const engine = make(port);
    try {
      await engine.ready;
      return engine;
    } catch (e) {
      try { engine.stop(); } catch {}
      if (!e || e.code !== 'EADDRINUSE' || i >= tries) throw e;
      await sleep(delay);
      const was = port;
      port = await next(port, i);
      console.log(`  (la porta ${was} è occupata: riprovo sulla ${port})`); // nel registro della CI si vede che è successo
    }
  }
}

// Per un motore che è un altro processo (standalone.js): il suo errore di avvio non arriva qui, quindi la porta si sceglie
// libera prima. Le porte da from a from + count - 1 si provano in ordine casuale, ascoltandole un attimo come farebbe il motore
const isFree = port => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', e => (e.code === 'EADDRINUSE' ? resolve(false) : reject(e)));
  s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});
async function freePort(from, count) {
  const ports = Array.from({ length: count }, (_, i) => from + i);
  while (ports.length) {
    const [port] = ports.splice(Math.floor(Math.random() * ports.length), 1);
    if (await isFree(port)) return port;
    console.log(`  (la porta ${port} è occupata: ne provo un'altra)`); // nel registro della CI si vede che è successo
  }
  throw new Error(`nessuna porta libera tra ${from} e ${from + count - 1}`);
}

module.exports = { startEngine, freePort };
