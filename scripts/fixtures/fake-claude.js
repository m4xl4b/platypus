#!/usr/bin/env node
'use strict';
// Un Claude Code FINTO per le prove del runner degli esperimenti (2.21, K9): le prove lo passano al modulo del runner al
// posto di `claude` (mai attraverso una variabile d'ambiente). Non chiama nessuna API e non spende niente.
//   --version, --help        come claude (l'aiuto elenca --max-budget-usd)
//   -p …                     legge il prompt da stdin, registra argomenti, stdin, ambiente, cwd e lo stato del clone in
//                            <CLAUDE_CONFIG_DIR>/fake/rec-*.json, scrive un transcript minimo e una nota nella memoria
//                            automatica, ed emette lo stream-json (init, assistant, result) con le forme documentate
// Che cosa fare lo dicono righe del compito "fake:<ordine>[=<valore>]":
//   cost=<x>  turns=<n>       il costo e i turni del result (predefiniti 0.1 e 2)
//   overspend                 una risposta con un uso enorme (la stima passa il tetto), poi resta appeso
//   many-turns=<n>            n risposte, poi resta appeso
//   hang                      dopo init resta appeso;  hang-before-init: resta appeso prima di init
//   hang-once                 resta appeso dopo init solo la prima volta (contatore nella cartella fake)
//   no-init-times=<n>         le prime n volte esce con 1 senza init (contatore nella cartella fake)
//   grandchild                lancia un nipote (node che non finisce mai) e resta appeso
//   orphan                    lancia un nipote staccato che non finisce mai, poi finisce normalmente (con il result)
//   relay                     lancia un intermedio che lancia un nipote staccato ed esce dopo 1,5 s; il finto finisce dopo 3 s
//   push                      prova `git push origin` dal clone
//   junction=<cartella>       crea nel clone un collegamento (giunzione su Windows) a quella cartella
//   noisy                     scrive nello stream e su stderr testo con sequenze ANSI/OSC

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const args = process.argv.slice(2);
// dove girano --version e --help (CMP-RUN-18): una riga in <CLAUDE_CONFIG_DIR>/fake/info-*.json
if ((args[0] === '--version' || args[0] === '--help') && process.env.CLAUDE_CONFIG_DIR) {
  const d = path.join(process.env.CLAUDE_CONFIG_DIR, 'fake');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'info-' + Date.now() + '-' + process.pid + '.json'), JSON.stringify({ arg: args[0], cwd: process.cwd() }));
}
if (args[0] === '--version') { process.stdout.write('9.9.9 (Claude Code)\n'); process.exit(0); }
if (args[0] === '--help') {
  process.stdout.write('Usage: claude [options] [command] [prompt]\n\nOptions:\n  -p, --print\n  --output-format <format>\n  --max-turns <n>\n  --max-budget-usd <amount>\n  --settings <file-or-json>\n  --setting-sources <sources>\n  --strict-mcp-config\n');
  process.exit(0);
}

const cfg = process.env.CLAUDE_CONFIG_DIR;
const recDir = path.join(cfg, 'fake');
fs.mkdirSync(recDir, { recursive: true });
const emit = o => process.stdout.write(JSON.stringify(o) + '\n');
const ls = d => { try { return fs.readdirSync(d).sort(); } catch { return null; } };
const rd = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const forever = () => setInterval(() => {}, 1000);

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => main(input));

function main(text) {
  const order = {};
  for (const line of text.split(/\r?\n/)) { const m = /^fake:([a-z-]+)(?:=(.*))?$/.exec(line.trim()); if (m) order[m[1]] = m[2] === undefined ? true : m[2]; }
  const cwd = process.cwd();
  const proj = path.join(cfg, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  const memDir = path.join(proj, 'memory');
  const at = args.indexOf('--settings');
  const rec = {
    pid: process.pid, args, stdin: text, env: { ...process.env }, cwd,
    files: { claudeMd: rd(path.join(cwd, 'CLAUDE.md')), claudeLocal: fs.existsSync(path.join(cwd, 'CLAUDE.local.md')), mcpJson: fs.existsSync(path.join(cwd, '.mcp.json')),
      settings: fs.existsSync(path.join(cwd, '.claude', 'settings.json')), settingsLocal: fs.existsSync(path.join(cwd, '.claude', 'settings.local.json')),
      skills: ls(path.join(cwd, '.claude', 'skills')), agents: ls(path.join(cwd, '.claude', 'agents')) },
    memoryAtStart: ls(memDir), settingsFile: at >= 0 ? rd(args[at + 1]) : null, mcpFile: args.includes('--mcp-config') ? rd(args[args.indexOf('--mcp-config') + 1]) : null,
    remotes: (spawnSync('git', ['remote'], { cwd, encoding: 'utf8' }).stdout || '').trim(),
    gitconfig: process.env.GIT_CONFIG_GLOBAL ? rd(process.env.GIT_CONFIG_GLOBAL) : null, // la config git che il runner gli dà
  };
  // un file solo per processo, scritto subito e riscritto a ogni save: su POSIX la scrittura su una pipe è sincrona, e il
  // runner può chiudere il gruppo prima che il finto arrivi al save dopo le risposte (CMP-RUNNER-4)
  const recFile = path.join(recDir, 'rec-' + Date.now() + '-' + process.pid + '.json');
  const save = () => fs.writeFileSync(recFile, JSON.stringify(rec));
  save();
  // una corsa che scrive un CLAUDE.md nella cartella sopra il clone: la corsa dopo non deve partire (CMP-CLI-1)
  if (order['write-parent']) { try { fs.writeFileSync(path.join(cwd, '..', 'CLAUDE.md'), 'scritto da una corsa\n'); } catch {} }
  if (order['no-init-times']) {
    const cf = path.join(recDir, 'no-init-count');
    const n = Number(rd(cf) || 0) + 1;
    fs.writeFileSync(cf, String(n));
    if (n <= Number(order['no-init-times'])) { rec.noInit = true; save(); process.exitCode = 1; return; }
  }
  if (order['hang-before-init']) { save(); forever(); return; }
  const sid = crypto.randomUUID();
  emit({ type: 'system', subtype: 'init', session_id: sid, claude_code_version: '9.9.9', model: 'claude-opus-4-8', cwd, tools: ['Read'], mcp_servers: [], permissionMode: 'default' });
  fs.mkdirSync(memDir, { recursive: true });
  // la prima riga come la scrive il claude vero con -p (2.1.336, CMP-CLI-4): il prompt di uno script (turnOrigin, entrypoint e
  // promptSource 'sdk'), senza origin; prima era una riga senza questi campi, che sembrava di una persona
  fs.writeFileSync(path.join(proj, sid + '.jsonl'), JSON.stringify({ parentUuid: null, isSidechain: false, promptId: crypto.randomUUID(), turnOrigin: 'sdk', turnPosition: 'first', promptSource: 'sdk', type: 'user',
    message: { role: 'user', content: text }, uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), userType: 'external', entrypoint: 'sdk-cli', cwd, sessionId: sid, version: '9.9.9', gitBranch: 'HEAD' }) + '\n');
  fs.writeFileSync(path.join(memDir, 'note-' + sid.slice(0, 8) + '.md'), 'nota della corsa\n');
  if (order.push) {
    const r = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/evil'], { cwd, encoding: 'utf8' });
    rec.push = r.status;
  }
  if (order.junction) {
    const target = String(order.junction);
    fs.symlinkSync(target, path.join(cwd, 'giunzione'), process.platform === 'win32' ? 'junction' : 'dir');
    rec.junction = fs.lstatSync(path.join(cwd, 'giunzione')).isSymbolicLink();
  }
  if (order.noisy) {
    process.stderr.write('\u001b]0;titolo rubato\u0007\u001b[2J errore rumoroso\n');
    emit({ type: 'assistant', message: { id: 'msg_noisy', model: 'claude-opus-4-8', role: 'assistant', content: [{ type: 'text', text: '\u001b]0;titolo rubato\u0007 TESTO-DELLO-STREAM' }], usage: { input_tokens: 5, output_tokens: 5 } }, parent_tool_use_id: null, session_id: sid });
  }
  const usage = n => ({ input_tokens: n, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  const answer = (i, n = 10) => emit({ type: 'assistant', message: { id: 'msg_' + i, model: 'claude-opus-4-8', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: usage(n) }, parent_tool_use_id: null, session_id: sid });
  if (order.overspend) { rec.hung = true; save(); answer('big', 100000000); forever(); return; } // il segno prima delle risposte (CMP-RUNNER-4)
  if (order['many-turns']) { rec.hung = true; save(); for (let i = 0; i < Number(order['many-turns']); i++) answer(i); forever(); return; }
  if (order.grandchild) {
    // su Windows staccato dal job object di libuv (che lo chiuderebbe con il padre da solo): così solo la chiusura dell'albero
    // per padre (taskkill /T) lo raggiunge; su POSIX nello stesso gruppo del padre
    const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: process.platform === 'win32' });
    rec.grandchild = g.pid; rec.hung = true; save(); forever(); return;
  }
  if (order.orphan) {
    // staccato su Windows (fuori dal job object di libuv); su POSIX nello stesso gruppo, che il runner chiude dopo la corsa
    const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: process.platform === 'win32' });
    g.unref();
    rec.grandchild = g.pid;
  }
  if (order.relay) {
    // quanto vive l'intermedio (ms): la prova lo misura in raccolte del runner su quella macchina (CMP-RUNNER-6)
    const life = Math.max(500, Math.min(120000, Number(order.relay) || 1500));
    const code = "const { spawn } = require('child_process'); const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: process.platform === 'win32' }); g.unref(); process.stdout.write(String(g.pid)); setTimeout(() => process.exit(0), " + life + ");";
    const mid = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'], detached: process.platform === 'win32' });
    let out = '';
    mid.stdout.on('data', d => { out += d; });
    mid.on('exit', () => { rec.grandchild = Number(out) || null; rec.midExited = true; });
    setTimeout(() => finish(order, rec, sid, save), life + 1500);
    return;
  }
  if (order['hang-once']) {
    const hf = path.join(recDir, 'hang-once');
    if (!fs.existsSync(hf)) { fs.writeFileSync(hf, '1'); rec.hung = true; save(); forever(); return; }
  }
  if (order.hang) { rec.hung = true; save(); forever(); return; }
  finish(order, rec, sid, save);
}
function finish(order, rec, sid, save) {
  const turns = Number(order.turns || 2);
  for (let i = 0; i < turns; i++) emit({ type: 'assistant', message: { id: 'msg_' + i, model: 'claude-opus-4-8', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }, parent_tool_use_id: null, session_id: sid });
  save();
  emit({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: Number(order.cost === undefined ? 0.1 : order.cost), num_turns: turns, session_id: sid, duration_ms: 12 });
  process.exitCode = 0;
}
