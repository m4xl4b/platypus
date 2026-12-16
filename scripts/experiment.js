#!/usr/bin/env node
'use strict';
// Il runner degli esperimenti (2.21, K9): fa girare Claude Code in modalità print, una corsa alla volta, in un clone usa
// e getta del repository, per le varianti di un esperimento del pannello ESPERIMENTI.
//   npm run experiment -- <esperimento.json> --claude <percorso assoluto di claude.exe o del cli.js> [--resume]
// Spende denaro e fa girare agenti senza nessuno davanti: prima di partire mostra il piano e i limiti, e parte solo se
// scrivi a mano il tetto totale in dollari. Ctrl+C ferma la corsa in corso (che conta), cancella il clone e lascia il
// calendario nel registro per --resume. Il formato del file e i limiti: docs/ARCHITETTURA.md, "Il runner degli esperimenti".

const readline = require('readline');
const { main } = require('./experiment-runner');

const ac = new AbortController();
let presses = 0;
const onInt = () => {
  presses++;
  if (presses === 1) { process.stdout.write('\n[experiment] Ctrl+C: fermo la corsa in corso e pulisco (premi ancora per uscire subito)…\n'); ac.abort(); }
  else process.exit(130);
};
process.on('SIGINT', onInt);

function ask(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let answered = false;
    rl.on('SIGINT', () => { rl.close(); onInt(); });
    rl.on('close', () => { if (!answered) resolve(''); });
    rl.question(question, a => { answered = true; rl.close(); resolve(a); });
  });
}

main(process.argv.slice(2), { env: process.env, isTTY: !!(process.stdin.isTTY && process.stdout.isTTY), ask, abort: ac.signal })
  .then(code => { process.exitCode = code; })
  .catch(() => { process.exitCode = 2; });
