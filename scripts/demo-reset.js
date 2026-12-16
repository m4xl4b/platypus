#!/usr/bin/env node
'use strict';
// Riporta la dimostrazione all'inizio, tra una prova e l'altra: chiude l'ufficio della demo, riscrive il progetto e il
// comando sqlite3, toglie le sessioni e lo storico, riapre l'ufficio con la guardia accesa e controlla tutto.
//   node scripts/demo-reset.js [--root <cartella>] [--port <numero>]
// Restano l'accesso a Claude Code, gli hook, le chiavi, le opzioni e la posizione della finestra. Prima va chiuso
// Claude Code (/exit). Se si ferma a metà si può rilanciare. La cartella la prepara scripts/demo-setup.js.

const stage = require('./demo/stage');
const { DemoError } = require('./demo/safe');

(async () => {
  const o = stage.parseArgs(process.argv.slice(2), []);
  const r = await stage.reset({ ...o, say: line => console.log('[demo] ' + line) });
  for (const c of r.checks) if (!c.ok) console.log(stage.showCheck(c));
  console.log(r.ok ? `[demo] pronto, in ${r.seconds.toFixed(1)} secondi` : stage.red(`[demo] NON pronto: guarda le righe qui sopra (${r.seconds.toFixed(1)} secondi)`));
  process.exitCode = r.ok ? 0 : 1;
})().catch(e => { console.error(stage.red('[demo] ' + (e instanceof DemoError ? e.message : e.stack))); process.exitCode = 1; });
