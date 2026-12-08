#!/usr/bin/env node
'use strict';
// Controlla una cartella esportata dal report di sessione di Platypus (2.20, P5): lo sha256 dei tre file del report
// contro manifest.json, la catena degli eventi, la testa. Non apre lo storico di Platypus e non va in rete: dice se la
// cartella è coerente con se stessa. Per sapere se Platypus ha fatto quell'esportazione, si controlla dall'app.
//   node scripts/verify-report.js <cartella> [--claude <cartella di Claude Code>]
// Con --claude confronta anche i transcript, se ci sono ancora. Esce con 0 se tutto torna, 1 se no, 2 se manca la cartella.

const path = require('path');
const { verify } = require(path.join(__dirname, '..', 'src', 'core', 'session-report'));

const args = process.argv.slice(2);
const dir = args.find(a => !a.startsWith('--'));
const ci = args.indexOf('--claude');
const base = ci >= 0 ? args[ci + 1] || '' : '';
if (!dir) { console.error('usage: node scripts/verify-report.js <folder> [--claude <Claude Code folder>]'); process.exit(2); }

const r = verify(path.resolve(dir), { base: base ? path.resolve(base) : '' });
for (const c of r.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ': ' + c.detail : ''}`);
for (const s of r.sources || []) console.log(`     source ${s.path}: ${s.state}`);
if (r.head) console.log(`head ${r.head}`);
console.log(r.ok ? 'the report is consistent' : 'the report does not check out');
process.exit(r.ok ? 0 : 1);
