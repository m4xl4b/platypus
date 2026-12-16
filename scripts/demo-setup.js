#!/usr/bin/env node
'use strict';
// Prepara la dimostrazione: un progetto finto («negozio»), una configurazione di Claude Code e un Platypus a parte,
// tutto dentro una cartella sola. Il Platypus di tutti i giorni e la vera ~/.claude non c'entrano e non si toccano.
//   node scripts/demo-setup.js           crea tutto; si può rilanciare, ripara quello che manca
//   node scripts/demo-setup.js --hooks   installa gli hook, solo nella configurazione della demo
//   node scripts/demo-setup.js --check   controlla e non cambia niente; esce con 1 se manca qualcosa
//   node scripts/demo-setup.js --start   apre l'ufficio della demo (lo usa start-office.cmd)
//   node scripts/demo-setup.js --remove  cancella la cartella della demo, accesso compreso; chiede conferma
// Con tutti: --root <cartella> (di base <disco del repository>:\platypus-demo) e --port <numero> (di base 47810).
// Per tornare all'inizio tra una prova e l'altra: scripts/demo-reset.js. Le regole di sicurezza: scripts/demo/safe.js.

const path = require('path');
const stage = require('./demo/stage');
const office = require('./demo/office');
const { DemoError } = require('./demo/safe');

const say = line => console.log('[demo] ' + line);
// la conferma si scrive alla tastiera: una risposta preparata (una pipe, un file) non vale
function ask(question) {
  if (!process.stdin.isTTY) throw new DemoError('Per cancellare serve un terminale dove scrivere la conferma.');
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => { let a = ''; rl.on('close', () => resolve(a)); rl.question(question, x => { a = x.trim(); rl.close(); }); });
}

(async () => {
  const o = stage.parseArgs(process.argv.slice(2), ['--hooks', '--check', '--start', '--remove']);
  if (o.flag === '--check') {
    const checks = await stage.check(o);
    for (const c of checks) console.log(stage.showCheck(c));
    const bad = checks.filter(c => !c.ok).length;
    say(bad ? `mancano ${bad} cose su ${checks.length}` : 'tutto a posto');
    process.exitCode = bad ? 1 : 0;
  } else if (o.flag === '--hooks') {
    stage.installHooks({ ...o, say });
    say('gli hook valgono per le sessioni aperte da adesso con start-claude.cmd');
  } else if (o.flag === '--start') {
    const demo = stage.openDemo(o);
    if (await office.openSession(demo).then(() => true, () => false)) return say('l\'ufficio della demo è già aperto');
    if (!(await office.portFree(demo.port))) throw new DemoError(`La porta ${demo.port} è occupata da un altro programma.`);
    await office.startOffice(demo);
    say('ufficio aperto, guardia accesa. Puoi chiudere questa finestra.');
  } else if (o.flag === '--remove') {
    await stage.removeDemo({ ...o, ask, say });
  } else {
    const demo = stage.setup({ ...o, say });
    const at = f => path.join(demo.root, f);
    say(`pronta in ${demo.root}, porta ${demo.port}. La prima volta, in ordine:`);
    const where = process.argv.some(a => a.startsWith('--root')) ? ` --root "${demo.root}"` : '';
    for (const line of ['node scripts/demo-setup.js --hooks' + where, at('start-office.cmd') + '   (chiudi il giro guidato con SALTA)', at('start-claude.cmd') + '   (accedi dal browser, accetta la cartella)', 'node scripts/demo-setup.js --check' + where]) say('  ' + line);
  }
})().catch(e => { console.error(stage.red('[demo] ' + (e instanceof DemoError ? e.message : e.stack))); process.exitCode = 1; });
