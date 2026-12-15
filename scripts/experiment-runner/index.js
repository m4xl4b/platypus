'use strict';
// Il runner degli esperimenti (2.21, K9 di docs/plans/2.21-session-comparison.md): `npm run experiment -- <file>
// --claude <percorso> [--resume]` fa girare Claude Code in modalità print (`claude -p`) una volta per corsa prevista, una
// corsa alla volta, in un clone usa e getta del repository a un commit fisso, e lascia i transcript dove Claude Code li
// scrive: Platypus li vede come sessioni qualunque e K6 le mette nell'esperimento dal marcatore della prima riga.
//
// Il disegno: .review/2.21/lead-k9-design-2026-12-11.md ("Review round" vince sul resto), con CMP-RUN-1..12 e le regole
// 1–6 dello statistico. In breve:
//   - conferma: il piano, l'ordine e il seme, il caso peggiore, i tetti, claude e git con le versioni, il repository vero,
//     gli strumenti permessi e i server MCP di ogni variante, i limiti; Max scrive il tetto totale per partire; senza un
//     terminale si rifiuta; nessun --yes;
//   - l'ordine: i blocchi specchiati di K6 (`schedule`), con un seme stampato e scritto nel registro;
//   - una corsa la cui sessione è partita conta, comunque sia finita (tetto, turni, tempo, Ctrl+C): mai rifatta né tolta;
//     senza sessione non è una corsa, e quel posto si riprova al massimo due volte;
//   - il registro <base>/runs-<sha16(slug)>.jsonl: solo valori controllati; --resume continua lo stesso calendario, nella
//     stessa cartella di lavoro (il suo nome è nel registro: una chiave di progetto per tutto l'esperimento);
//   - un runner per esperimento alla volta: <base>/runs-<sha16(slug)>.lock, preso prima della conferma (CMP-RUN-14);
//   - dopo ogni corsa si chiude quello che resta dell'albero di claude; se qualcosa sopravvive ci si ferma (CMP-RUN-13).
// Tutto quello che il runner stampa sono righe sue: il testo dello stream e di claude non arriva mai al terminale.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const child_process = require('child_process');
const F = require('./file');
const P = require('./proc');
const W = require('./work');
const XP = require(path.join(__dirname, '..', '..', 'src', 'core', 'compare', 'experiments'));

const { RunnerError, refuse } = F;
const LOG_V = 1;
const MAX_ATTEMPTS = 3; // un posto senza sessione si riprova al massimo due volte (regola 4)
const RUN_STOPS = ['done', 'run-cap', 'turns', 'timeout', 'interrupted', 'no-session', 'no-result', 'spawn-error'];
const EXP_STOPS = ['complete', 'total-cap', 'interrupted', 'no-session', 'cleanup-failed', 'leftover', 'error'];
const POLL_MS = 5000; // ogni quanto si raccolgono i discendenti di claude mentre gira (Windows)
const sha16 = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const usd = n => '$' + (Math.round(n * 100) / 100).toFixed(2);

// ---------------------------------------------------------------- argomenti
function parseArgs(argv) {
  const out = { file: null, claude: null, resume: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--resume') out.resume = true;
    else if (a === '--claude') { out.claude = argv[++i] === undefined ? '' : argv[i]; }
    else if (a.startsWith('--claude=')) out.claude = a.slice(9);
    else if (a.startsWith('-')) refuse('args', `Opzione sconosciuta: ${/^--?[A-Za-z-]{1,30}$/.test(a) ? a : '?'} (nessun --yes: la conferma si scrive sempre).`);
    else if (out.file) refuse('args', 'Un solo file di esperimento.');
    else out.file = a;
  }
  if (!out.file) refuse('args', 'Uso: npm run experiment -- <file.json> --claude <percorso di claude> [--resume]');
  if (out.claude === null) refuse('claude', 'Serve --claude con il percorso assoluto di claude (claude.exe, o il cli.js del pacchetto npm): il runner non lo cerca da solo.');
  return out;
}

// ---------------------------------------------------------------- l'ordine (regola 1 dello statistico)
// i blocchi specchiati di K6 (una permutazione per coppia di blocchi e la sua rovescia); con un numero dispari di corse
// per variante l'ultima metà rovescia si toglie, così ogni variante ha esattamente n corse
function buildOrder(seed, k, n) {
  let o = XP.schedule(seed, k, Math.ceil(n / 2));
  if (n % 2) o = o.slice(0, o.length - k);
  return o;
}

// ---------------------------------------------------------------- il registro delle corse
const logPath = (base, slug) => path.join(base, 'runs-' + sha16(slug) + '.jsonl');
const lockPath = (base, slug) => path.join(base, 'runs-' + sha16(slug) + '.lock');
// il lucchetto: creato in esclusiva con il PID; se c'è già, un altro runner gira (o è morto senza toglierlo)
function takeLock(file) {
  try {
    const fd = fs.openSync(file, 'wx', 0o600);
    try { fs.writeSync(fd, String(process.pid) + '\n'); } finally { fs.closeSync(fd); }
  } catch (e) {
    if (e && e.code !== 'EEXIST') refuse('lock', 'Il lucchetto dell\'esperimento non si crea.');
    let pid = '?';
    try { const m = /^(\d{1,10})\s*$/.exec(fs.readFileSync(file, 'utf8')); if (m) pid = m[1]; } catch {}
    refuse('locked', `Un altro runner sta facendo girare questo esperimento (PID ${pid}); se non è così, cancella ${file}.`);
  }
  return () => { try { fs.unlinkSync(file); } catch {} };
}
function readLog(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const lines = text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const head = lines[0];
  if (!head || head.kind !== 'plan' || head.v !== LOG_V || !Array.isArray(head.order) || typeof head.work !== 'string') refuse('log', 'Il registro delle corse non è leggibile: non riprendo.');
  return { head, runs: lines.filter(l => l.kind === 'run'), stops: lines.filter(l => l.kind === 'stop') };
}
const append = (file, obj) => fs.appendFileSync(file, JSON.stringify(obj) + '\n');
const fin = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null);

// ---------------------------------------------------------------- la conferma
const FILE_TOOLS = ['Read', 'Edit', 'Write', 'MultiEdit', 'Glob', 'Grep', 'NotebookEdit'];
const broad = tools => tools.some(t => /^Bash(\(|$)/.test(t) || FILE_TOOLS.includes(t) || /^mcp__/.test(t));
const LIMITS = [
  'LIMITI (leggi prima di partire):',
  '- Con Bash, con Read/Edit/Write senza un percorso o con un server MCP l\'agente agisce come te: può leggere e cambiare le tue altre cartelle, leggere le credenziali e usare la rete. Su Windows non c\'è una sandbox: le regole deny riducono solo gli incidenti.',
  '- I tetti si controllano tra una chiamata e l\'altra: una corsa può superarli delle chiamate già partite. Il vero limite è quello del tuo account.',
  '- I processi che si staccano (start, setsid, nohup, attività pianificate) possono sopravvivere alla chiusura dell\'albero.',
  '- Il CLAUDE.md, il codice e gli script di prova di un repository ostile girano dentro l\'agente.',
  '- Le impostazioni gestite (aziendali) valgono comunque, e i limiti d\'uso dell\'account sono gli stessi del tuo lavoro.',
  '- Claude Code legge i CLAUDE.md delle cartelle sopra il clone anche con --setting-sources project: il runner si ferma se ne trova uno. Se legga la memoria utente (~/.claude/CLAUDE.md) non è provato.',
  '- I plugin gestiti (aziendali) si caricano comunque, con le loro skill, i loro agenti e i loro hook.',
];
function confirmText(c) {
  const { plan, claude, claudeInfo, gitPath, gitVer, order, seed, remaining, spent, base, env, resume, workDir, platform } = c;
  const k = plan.variants.length, n = plan.runsPerVariant;
  const cp = plan.caps;
  const worst = remaining * cp.perRunUSD;
  const L = [];
  L.push(`Esperimento «${plan.slug}» · ${k} varianti · ${n} corse per variante · ${k * n} corse in tutto` + (resume ? ` · ne restano ${remaining}` : ''));
  L.push(`Dichiara ${n} corse previste per variante nel pannello ESPERIMENTI prima della prima corsa (se Platypus ha già fissato un numero, runsPerVariant deve essere quello).`);
  L.push(`Repository (solo letto, clonato): ${plan.repoReal} @ ${plan.commit}`);
  L.push(`Cartella di lavoro: ${workDir || base + path.sep + 'w-…'} (la stessa per tutte le corse, anche dopo --resume; cancellata quando l'esperimento è finito)`);
  L.push(`claude: ${claude.shown} · versione ${claudeInfo.version}` + (claudeInfo.budgetFlag ? ' · con --max-budget-usd' : ' · senza --max-budget-usd'));
  L.push(`  (claude --version e claude --help sono già stati eseguiti, dalla cartella ${base})`);
  L.push(`git: ${gitPath} · versione ${gitVer}`);
  for (const [key, v] of P.shownEnv(env, platform)) L.push(`${key} = ${v}`);
  L.push('');
  L.push('Varianti:');
  for (const v of plan.variants) {
    L.push(`  ${v.name}` + (v.changes.length ? ` (livello ${v.layer}: ${v.changes.join(', ')})` : ' (nessun cambio)'));
    L.push(`    strumenti permessi: ${v.allowedTools.join(' · ')}`);
    L.push(`    modo dei permessi: ${v.permissionMode || 'default'}` + (v.model ? ` · modello ${v.model}` : ''));
    if (v.mcp) for (const s of v.mcp.servers) L.push(`    MCP ${s.name}: ` + (s.command ? [s.command, ...s.args].join(' ') : `${s.type} ${s.url}`));
    if (v.memory) L.push(`    memoria: ${path.relative(plan.expDir, v.memory)} → CLAUDE.md`);
    if (v.loop) L.push(`    loop: ${path.relative(plan.expDir, v.loopPath)} (--append-system-prompt)`);
    if (v.taskPath !== plan.variants[0].taskPath || v.changes.includes('prompt')) L.push(`    compito: ${path.relative(plan.expDir, v.taskPath)}`);
  }
  const wide = plan.variants.filter(v => broad(v.allowedTools) || v.mcp).map(v => v.name);
  if (wide.length) L.push(`Attenzione: ${wide.join(', ')} permette Bash, strumenti di file senza percorso o server MCP: l'agente può leggere e cambiare qualunque cosa il tuo utente può, e usare la rete.`);
  L.push('');
  L.push(`Ordine (blocchi specchiati, seme ${seed}): ` + order.map(i => plan.variants[i].name).reduce((acc, x, i) => acc + (i && i % k === 0 ? ' ' : '') + x, ''));
  L.push(`Tetti: ${usd(cp.perRunUSD)} per corsa · ${usd(cp.totalUSD)} in tutto · ${cp.maxTurns} turni · ${cp.timeoutMin} minuti per corsa`);
  L.push(`Caso peggiore: ${remaining} × ${usd(cp.perRunUSD)} = ${usd(worst)}` + (spent ? ` (già spesi ${usd(spent)})` : ''));
  if (spent + worst > cp.totalUSD) L.push(`Il caso peggiore supera il tetto totale: l'esperimento può fermarsi prima della fine e restare senza verdetto.`);
  L.push('Una corsa fermata da un tetto, dai turni, dal tempo o da Ctrl+C conta lo stesso (se la sessione è partita), e vale almeno il tetto per corsa.');
  L.push('');
  L.push(...LIMITS);
  return L.join('\n') + '\n';
}
function confirmed(answer, total) {
  const t = String(answer || '').trim().replace(/^\$/, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) && Math.abs(Number(t) - total) < 1e-9;
}

// ---------------------------------------------------------------- gli argomenti di claude
// mai --dangerously-skip-permissions, mai bypassPermissions, mai --no-session-persistence (i transcript servono)
function claudeArgs({ plan, v, cfg, budgetFlag }) {
  const a = ['-p', '--output-format', 'stream-json', '--verbose', '--setting-sources', 'project', '--settings', cfg.settings, '--strict-mcp-config',
    '--max-turns', String(plan.caps.maxTurns)];
  if (budgetFlag) a.push('--max-budget-usd', String(plan.caps.perRunUSD));
  if (cfg.mcp) a.push('--mcp-config', cfg.mcp);
  if (v.model) a.push('--model', v.model);
  if (v.permissionMode) a.push('--permission-mode', v.permissionMode);
  if (v.loop) a.push('--append-system-prompt', v.loop);
  // le regole deny anche sulla riga di comando: se Claude Code ignorasse il file delle impostazioni, valgono lo stesso (CMP-RUN-16)
  if (cfg.deny && cfg.deny.length) a.push('--disallowedTools', ...cfg.deny);
  a.push('--allowedTools', ...v.allowedTools);
  return a;
}
const markerLine = (slug, name) => `[platypus-exp: ${slug} / ${name}]`;

// ---------------------------------------------------------------- una corsa
async function runOnce(ctx, slot, attempt) {
  const { plan, work, io, claude, claudeInfo, env, gitPath, childEnvBase } = ctx;
  const v = plan.variants[ctx.order[slot]];
  W.removeRepo(work, { rm: io.rm });
  W.cloneAt(gitPath, work, plan, childEnvBase);
  W.cleanClone(work);
  W.applyVariant(work, v);
  const cfgDir = W.configDir(env);
  const cfg = W.writeConfig(work, plan, v, cfgDir);
  W.emptyMemory(W.memoryDir(cfgDir, work.repo));
  // prima di ogni corsa: anche uno scritto dopo la conferma, magari dall'agente di una corsa prima nella cartella di lavoro
  W.refuseParentMemory(work.w, true);
  const args = claudeArgs({ plan, v, cfg, budgetFlag: claudeInfo.budgetFlag });
  const start = io.now();
  const watch = new P.StreamWatch();
  let stop = null, killed = false, spawnError = false;
  const spawn = io.spawn || child_process.spawn;
  let child;
  const sinceMs = Date.now() - 2000; // i discendenti nati da qui in poi sono di questa corsa (un po' di margine sull'orologio)
  const tree = ctx.tree;
  const known = new Map();
  let leftover = [];
  try {
    child = spawn(claude.cmd, [...claude.pre, ...args], { cwd: work.repo, env: { ...childEnvBase, ...P.ADDED(work.gitconfig) }, shell: false, windowsHide: true,
      detached: io.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch { child = null; spawnError = true; }
  if (child) {
    ctx.child = child;
    const exited = new Promise(r => { child.once('exit', (code, sig) => r({ code, sig })); child.once('error', () => { spawnError = true; r({ code: null, sig: null }); }); });
    const kill = reason => { if (!stop) stop = reason; if (killed) return; killed = true; P.killTree(child, { platform: io.platform, env: io.env, grace: io.grace }); };
    ctx.kill = kill;
    if (ctx.interrupted) kill('interrupted');
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      watch.feed(d);
      if (watch.session && watch.estimate > plan.caps.perRunUSD) kill('run-cap');
      else if (watch.turns > plan.caps.maxTurns) kill('turns');
    });
    child.stderr.on('data', () => {}); // letto e buttato: mai nel registro né sul terminale
    child.stdin.on('error', () => {});
    child.stdin.end(markerLine(plan.slug, v.name) + '\n' + v.task);
    const timer = setTimeout(() => kill('timeout'), plan.caps.timeoutMin * 60000);
    // Windows: mentre claude gira, ogni POLL_MS si annotano i suoi discendenti (dopo l'uscita i nipoti non si trovano più dal padre)
    let polling = null;
    // la prima subito, non dopo il primo intervallo: un intermedio che esce presto si vede solo se una raccolta lo trova vivo
    // (una raccolta costa l'avvio di PowerShell: meno di un secondo su un desktop, qualche secondo su una macchina carica) (CMP-RUNNER-6)
    const pollOnce = () => {
      if (polling) return;
      polling = tree.scan([child.pid, ...[...known.values()].map(k => k.pid)], sinceMs, []).then(r => { if (r) for (const k of r.found) known.set(k.pid + ':' + k.ft, k); }).catch(() => {}).then(() => { polling = null; });
    };
    const poller = tree && tree.scan ? setInterval(pollOnce, io.pollMs || POLL_MS) : null;
    if (poller) pollOnce();
    const ended = new Promise(r => child.stdout.once('end', r));
    const ex = await exited;
    clearTimeout(timer);
    if (poller) clearInterval(poller);
    if (polling) await polling;
    // dopo l'uscita, sempre: quello che resta dell'albero si chiude (CMP-RUN-13)
    leftover = await P.sweepTree(child, { platform: io.platform, tree, known: [...known.values()], sinceMs });
    // all'uscita lo stream può avere ancora righe in viaggio (il result): si aspetta la sua fine, al massimo 2 secondi
    await Promise.race([ended, new Promise(r => setTimeout(r, 2000).unref())]);
    watch.feed('\n');
    ctx.child = null; ctx.kill = null;
    ctx.lastExit = ex;
  }
  const end = io.now();
  const session = watch.session;
  const r = watch.result;
  if (!stop) {
    if (spawnError && !session) stop = 'spawn-error';
    else if (!session) stop = 'no-session';
    else if (!r) stop = 'no-result';
    else if (r.cost !== null && r.cost > plan.caps.perRunUSD) stop = 'run-cap';
    else if (r.subtype === 'error_max_turns') stop = 'turns';
    else if (r.subtype && /budget/.test(r.subtype)) stop = 'run-cap';
    else stop = 'done';
  } else if (stop !== 'interrupted' && r && r.cost !== null && r.cost > plan.caps.perRunUSD) stop = 'run-cap';
  // quanto conta per il tetto totale (CMP-RUN-6): il costo del result se c'è; una corsa partita e fermata prima vale almeno
  // il tetto per corsa; un tentativo senza sessione vale la stima (di solito 0)
  const cost = r && r.cost !== null ? r.cost : null;
  const charged = cost !== null ? cost : session ? Math.max(plan.caps.perRunUSD, watch.estimate) : watch.estimate;
  const exit = ctx.lastExit && Number.isInteger(ctx.lastExit.code) ? ctx.lastExit.code : null;
  const rec = { kind: 'run', slot, variant: v.name, attempt, session: session || null, counted: !!session, start, end,
    cost: fin(cost), charged: fin(charged), turns: r && r.turns !== null ? r.turns : session ? watch.turns : null, exit, stop: RUN_STOPS.includes(stop) ? stop : 'no-result',
    version: watch.version || claudeInfo.version };
  ctx.lastExit = null;
  return { rec, leftover };
}

// ---------------------------------------------------------------- tutto
// io: { env, isTTY, out(text), ask(question) → Promise<string>, abort (AbortSignal), spawn, base, seed, platform, now, rm, grace }
async function main(argv, ioIn = {}) {
  const io = { env: process.env, isTTY: false, out: s => process.stdout.write(s), ask: null, abort: null, spawn: null, base: null, seed: null,
    platform: process.platform, now: Date.now, rm: undefined, grace: 5000, ...ioIn };
  const say = s => io.out(s + '\n');
  try {
    const a = parseArgs(argv);
    if (!io.isTTY || typeof io.ask !== 'function') refuse('tty', 'Serve un terminale: la conferma si scrive a mano, e senza un terminale il runner non parte.');
    const plan = F.loadExperiment(a.file, { platform: io.platform });
    const claude = P.resolveClaude(a.claude, io.platform);
    const childEnvBase = P.childEnv(io.env, {}, io.platform);
    const gitPath = P.findGit(io.env, io.platform);
    const gitVer = P.gitVersion(gitPath, childEnvBase);
    const base = W.prepareBase(io.base || path.join(os.tmpdir(), 'platypus-exp'), io.platform);
    if (W.insideEither(base, plan.repoReal, io.platform)) refuse('work', 'La cartella di lavoro e il repository si contengono: scegli un repository fuori dalla cartella temporanea.');
    W.refuseParentMemory(base, false); // prima della conferma: un CLAUDE.md sopra la cartella di lavoro (CMP-CLI-1)
    const claudeInfo = P.readClaude(claude, { ...childEnvBase, DISABLE_AUTOUPDATER: '1' }, base);
    const lp = logPath(base, plan.slug);
    const unlock = takeLock(lockPath(base, plan.slug));
    try {
      return await afterLock({ a, io, say, plan, claude, childEnvBase, gitPath, gitVer, claudeInfo, base, lp });
    } finally { unlock(); }
  } catch (e) {
    if (e instanceof RunnerError) { say('Non parto: ' + e.message); return 2; }
    say('Non parto: errore inatteso (' + (e && e.code ? String(e.code).slice(0, 30) : e && e.name ? e.name : '?') + ').');
    return 2;
  }
}
async function afterLock({ a, io, say, plan, claude, childEnvBase, gitPath, gitVer, claudeInfo, base, lp }) {
    const log = fs.existsSync(lp) ? readLog(lp) : null;
    const k = plan.variants.length, n = plan.runsPerVariant;
    let seed, order, resumeWork = null;
    if (log && !a.resume) refuse('log-exists', 'Questo esperimento ha già un registro delle corse: per continuarlo usa --resume (tutte le corse di un esperimento vengono dal runner).');
    if (!log && a.resume) refuse('no-log', 'Niente da riprendere: questo esperimento non ha un registro delle corse.');
    if (log) {
      const h = log.head;
      if (h.slug !== plan.slug || h.fp !== plan.fp || h.k !== k || h.runsPerVariant !== n || JSON.stringify(h.names) !== JSON.stringify(plan.variants.map(v => v.name)) || h.order.length !== k * n)
        refuse('resume-mismatch', 'Il file dell\'esperimento è cambiato dal registro (varianti, compito, repository o commit): non riprendo. Solo i tetti possono cambiare.');
      seed = h.seed; order = h.order;
    } else {
      seed = io.seed || crypto.randomBytes(8).toString('hex');
      order = buildOrder(seed, k, n);
    }
    const done = new Set((log ? log.runs : []).filter(r => r.counted).map(r => r.slot));
    let spent = (log ? log.runs : []).reduce((s, r) => s + (Number.isFinite(r.charged) ? r.charged : 0), 0);
    const todo = order.map((_, i) => i).filter(i => !done.has(i));
    if (!todo.length) { say('Tutte le corse previste sono già fatte: niente da fare.'); return 0; }
    if (log) resumeWork = W.openWork(base, log.head.work); // la stessa cartella (una chiave di progetto), dopo i controlli (CMP-RUNNER-2)
    io.out(confirmText({ plan, claude, claudeInfo, gitPath, gitVer, order, seed, remaining: todo.length, spent, base, env: io.env, resume: !!log, workDir: resumeWork && resumeWork.w, platform: io.platform }));
    const answer = await io.ask(`Per partire scrivi il tetto totale in dollari (${plan.caps.totalUSD}); qualunque altra cosa annulla: `);
    if ((io.abort && io.abort.aborted) || !confirmed(answer, plan.caps.totalUSD)) { say('Annullato: non è partito niente.'); return 1; }
    const work = resumeWork || W.makeWork(base);
    // la prima riga del registro, in esclusiva (CMP-RUN-14): con il nome della cartella di lavoro
    if (!log) {
      try { fs.writeFileSync(lp, JSON.stringify({ kind: 'plan', v: LOG_V, slug: plan.slug, seed, k, names: plan.variants.map(v => v.name), runsPerVariant: n, order, commit: plan.commit, fp: plan.fp, work: path.basename(work.w), created: io.now() }) + '\n', { flag: 'wx' }); }
      catch { try { W.removeWork(work, { rm: io.rm }); } catch {} refuse('locked', 'Il registro di questo esperimento è appena stato creato da un altro runner: non parto.'); }
    }
    const tree = io.tree || P.treeOps({ platform: io.platform, env: P.scanEnv(io.env, childEnvBase) });
    const ctx = { plan, work, io, claude, claudeInfo, env: io.env, gitPath, childEnvBase, order, child: null, kill: null, interrupted: false, tree };
    const onAbort = () => { ctx.interrupted = true; if (ctx.kill) ctx.kill('interrupted'); };
    if (io.abort) { if (io.abort.aborted) onAbort(); else io.abort.addEventListener('abort', onAbort, { once: true }); }
    let why = 'complete';
    const capped = {};
    try {
      for (const slot of todo) {
        if (ctx.interrupted) { why = 'interrupted'; break; }
        if (spent + plan.caps.perRunUSD > plan.caps.totalUSD + 1e-9) { why = 'total-cap'; break; }
        let ok = false;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS && !ok; attempt++) {
          const { rec, leftover } = await runOnce(ctx, slot, attempt);
          append(lp, rec);
          spent += rec.charged || 0;
          const name = rec.variant;
          if (rec.counted && ['run-cap', 'turns', 'timeout'].includes(rec.stop)) capped[name] = (capped[name] || 0) + 1;
          say(`[${done.size + 1}/${order.length}] ${name} · ${rec.counted ? 'sessione partita' : 'nessuna sessione'} · ${rec.cost !== null ? usd(rec.cost) : 'costo non riportato, contato ' + usd(rec.charged)} · ${rec.turns === null ? '-' : rec.turns} turni · ${rec.stop}` + (rec.counted ? '' : ` (tentativo ${attempt} di ${MAX_ATTEMPTS})`));
          if (rec.counted) { ok = true; done.add(slot); }
          // prima di toccare il clone: un processo rimasto lo terrebbe, e il motivo vero del fermo è lui
          if (leftover.length) { say(`Restano processi lanciati dalla corsa che non si chiudono (PID ${leftover.map(x => (Number.isInteger(x) ? x : '?')).join(', ')}): chiudili tu.`); ctx.leftover = true; break; }
          W.removeRepo(work, { rm: io.rm });
          if (ctx.interrupted) break;
        }
        if (ctx.leftover) { why = 'leftover'; break; }
        if (ctx.interrupted) { why = 'interrupted'; break; }
        if (!ok) { why = 'no-session'; break; }
      }
    } catch (e) {
      why = e instanceof RunnerError && e.code === 'cleanup-failed' ? 'cleanup-failed' : 'error';
      say('Fermato: ' + (e instanceof RunnerError ? e.message : 'errore inatteso (' + (e && e.code ? String(e.code).slice(0, 30) : e && e.name ? e.name : '?') + ').'));
    } finally {
      if (ctx.kill) ctx.kill('interrupted');
      if (io.abort) io.abort.removeEventListener('abort', onAbort);
      // finito: via tutta la cartella; fermato: resta (senza il clone) per --resume, con la stessa chiave di progetto
      if (why === 'complete') { try { W.removeWork(work, { rm: io.rm }); } catch (e) { why = 'cleanup-failed'; say('Attenzione: ' + (e.message || 'la cartella di lavoro non si cancella.') + ' ' + work.w); } }
      else { try { W.removeRepo(work, { rm: io.rm }); } catch (e) { say('Attenzione: ' + (e.message || 'il clone non si cancella.') + ' ' + work.repo); } }
      try { W.emptyMemory(W.memoryDir(W.configDir(io.env), work.repo)); } catch {}
      append(lp, { kind: 'stop', reason: EXP_STOPS.includes(why) ? why : 'error', at: io.now(), done: done.size, spent: fin(spent) });
    }
    say('');
    say(`Corse fatte: ${done.size} di ${order.length} · spesi (contati) ${usd(spent)}.`);
    const cappedList = Object.entries(capped).map(([v, c]) => `${v} ${c}`);
    if (cappedList.length) say(`Corse fermate da un tetto (contano lo stesso): ${cappedList.join(', ')}.`);
    if (why === 'complete') { say('Esperimento finito. I transcript sono dove Claude Code li scrive; Platypus li mette nell\'esperimento dal marcatore.'); return 0; }
    const WHY = { 'total-cap': 'il tetto totale non basta per un\'altra corsa', interrupted: 'interrotto (Ctrl+C)', 'no-session': 'tre tentativi senza una sessione (login? rete?)', 'cleanup-failed': 'la cartella di lavoro non si cancella', leftover: 'processi della corsa ancora vivi', error: 'un errore' };
    say(`Fermato: ${WHY[why] || why}. Il calendario resta nel registro e la cartella di lavoro ${work.w} resta per riprendere: npm run experiment -- <file> --claude <percorso> --resume per continuare.`);
    return why === 'interrupted' ? 130 : 3;
}

module.exports = { main, parseArgs, buildOrder, claudeArgs, confirmText, confirmed, markerLine, logPath, lockPath, takeLock, readLog, LIMITS, RUN_STOPS, EXP_STOPS, MAX_ATTEMPTS, sha16, F, P, W };
