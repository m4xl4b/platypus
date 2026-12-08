// Avvio di un motore di prova che non cade per una porta occupata per caso (solo per le prove).
// In CI (Ubuntu) le porte 47910–48089 delle prove stanno dentro le porte effimere del sistema (32768–60999): una
// connessione delle prove di prima (anche chiusa, in TIME_WAIT) o un altro processo può tenerne una per qualche
// secondo, e listen() risponde EADDRINUSE (successo il 2026-12-07 sulla 47936). E un motore riavviato sulla stessa
// porta può arrivare prima che il sistema l'abbia lasciata. Qui: se la porta è occupata si ferma il motore mancato,
// si aspetta un poco e si riprova, sulla stessa porta o su quella che dice next(). Ogni altro errore passa com'è.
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
      port = next(port, i);
      console.log(`  (la porta ${was} è occupata: riprovo sulla ${port})`); // nel registro della CI si vede che è successo
    }
  }
}

module.exports = { startEngine };
