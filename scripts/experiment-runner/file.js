'use strict';
// Il file dell'esperimento del runner (2.21, K9): lettura e controllo, prima che giri qualunque cosa.
// Il disegno è .review/2.21/lead-k9-design-2026-12-11.md (la parte "Review round" vince sulle altre), con le revisioni
// .review/2.21/security-k9-2026-12-11.md (CMP-RUN-1..12) e .review/2.21/statistician-k9-2026-12-11.md (regole 1–6).
// Ogni rifiuto è un codice (RunnerError.code) e una frase in italiano; un valore del file non finisce mai in un percorso
// costruito a mano, in una riga di comando senza essere controllato, né nel registro delle corse.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const { localPath } = require(path.join(ROOT, 'src', 'core', 'localpath'));
const C = require(path.join(ROOT, 'src', 'core', 'compare', 'common'));
const { MIN_N } = require(path.join(ROOT, 'src', 'core', 'experiments'));
const { MAX_VARIANTS, LAYERS } = require(path.join(ROOT, 'src', 'core', 'compare', 'experiments'));

class RunnerError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const refuse = (code, message) => { throw new RunnerError(code, message); };

const TOP = ['experiment', 'repo', 'commit', 'task', 'allowedTools', 'runsPerVariant', 'caps', 'variants'];
const CAPS = ['perRunUSD', 'totalUSD', 'maxTurns', 'timeoutMin'];
// i campi che una variante può cambiare, con il livello a cui appartengono (tabella del disegno)
const VARIANT_FIELDS = {
  memory: 'context', model: 'harness', mcp: 'harness', permissionMode: 'harness', allowedTools: 'harness', loop: 'loop', prompt: 'prompt',
};
// i campi della tabella del disegno che il runner non offre ancora (gate K9, CMP-RUNNER-1 e CMP-RUN-16): skill e agenti
// K6 li legge dal disco quando calcola l'impronta, a clone già cancellato, quindi non può controllarli; effort andrebbe
// in una chiave delle impostazioni non verificata sul claude vero
const NOT_YET = {
  skills: 'skills: non ancora; Platypus non può controllarle dopo (legge le skill dal disco, e il clone non c\'è più).',
  agents: 'agents: non ancora; Platypus non può controllarli dopo (legge gli agenti dal disco, e il clone non c\'è più).',
  effort: 'effort: non ancora; l\'impostazione per effort non è verificata sul claude vero.',
};
const PERMISSION_MODES = ['default', 'acceptEdits', 'plan']; // mai bypassPermissions (né altri modi che non chiedono)
const MAX_RUNS_PER_VARIANT = 1000;
const MAX_FILE = 256 * 1024, MAX_LOOP = 16 * 1024, MAX_MCP = 64 * 1024;
const SHA_RE = /^[0-9a-f]{40}$/;
// una regola di --allowedTools: un nome di strumento (anche mcp__server__tool) e, se c'è, la sua parte tra parentesi
const TOOL_RE = /^[A-Za-z][A-Za-z0-9_-]{0,120}(?:\([^()\u0000-\u001f\u007f]{1,200}\))?$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,79}$/;
const SERVER_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SERVER_KEYS = ['type', 'command', 'args', 'env', 'url', 'headers'];
const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

// un percorso relativo del file dell'esperimento: dentro la sua cartella, anche dopo realpath (CMP-RUN-11)
function inside(expDir, rel, kind, what) {
  if (typeof rel !== 'string' || !rel.length || rel.length > 300 || /[\u0000-\u001f]/.test(rel)) refuse('path', `${what}: serve un percorso relativo alla cartella del file.`);
  if (path.win32.isAbsolute(rel) || path.posix.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) refuse('path', `${what}: niente percorsi assoluti, solo relativi alla cartella del file.`);
  if (rel.split(/[\\/]/).some(s => s === '..')) refuse('path', `${what}: niente ".." nel percorso.`);
  let real;
  try { real = fs.realpathSync(path.resolve(expDir, rel)); } catch { refuse('missing', `${what}: non trovato (${rel}).`); }
  const r = path.relative(expDir, real);
  if (!r || r.split(/[\\/]/)[0] === '..' || path.isAbsolute(r)) refuse('path', `${what}: dopo i collegamenti esce dalla cartella del file.`);
  const st = fs.statSync(real);
  if (kind === 'file' && !st.isFile()) refuse('path', `${what}: deve essere un file.`);
  if (kind === 'dir' && !st.isDirectory()) refuse('path', `${what}: deve essere una cartella.`);
  return real;
}
function readText(file, max, what) {
  const st = fs.statSync(file);
  if (st.size > max) refuse('size', `${what}: troppo grande (al massimo ${Math.round(max / 1024)} KB).`);
  const t = fs.readFileSync(file, 'utf8');
  if (t.includes('\u0000')) refuse('size', `${what}: non è un testo.`);
  return t;
}
function toolList(v, what) {
  if (!Array.isArray(v) || !v.length || v.length > 60) refuse('tools', `${what}: un elenco di regole da 1 a 60.`);
  for (const t of v) if (typeof t !== 'string' || !TOOL_RE.test(t)) refuse('tools', `${what}: una regola non valida (serve Nome o Nome(regola)).`);
  return v.slice();
}
// il file MCP di una variante: solo mcpServers, comandi assoluti (CMP-RUN-9); il contenuto controllato è quello usato
function readMcp(file) {
  let j;
  try { j = JSON.parse(readText(file, MAX_MCP, 'mcp')); } catch (e) { if (e instanceof RunnerError) throw e; refuse('mcp', 'mcp: JSON non valido.'); }
  if (!isRecord(j) || Object.keys(j).some(k => k !== 'mcpServers') || !isRecord(j.mcpServers)) refuse('mcp', 'mcp: serve { "mcpServers": { … } } e nient\'altro.');
  const servers = [];
  const names = Object.keys(j.mcpServers);
  if (!names.length || names.length > 20) refuse('mcp', 'mcp: da 1 a 20 server.');
  for (const name of names) {
    const s = j.mcpServers[name];
    if (!SERVER_RE.test(name) || !isRecord(s) || Object.keys(s).some(k => !SERVER_KEYS.includes(k))) refuse('mcp', `mcp: il server ${SERVER_RE.test(name) ? name : '?'} non è valido.`);
    if (s.command !== undefined) {
      if (typeof s.command !== 'string' || !localPath(s.command)) refuse('mcp', `mcp: il comando del server ${name} deve essere un percorso assoluto su questo computer.`);
      if (s.args !== undefined && (!Array.isArray(s.args) || s.args.length > 50 || s.args.some(a => typeof a !== 'string' || a.length > 500 || /[\u0000-\u001f]/.test(a)))) refuse('mcp', `mcp: gli argomenti del server ${name} non sono validi.`);
      if (s.url !== undefined) refuse('mcp', `mcp: il server ${name} ha sia un comando sia un indirizzo.`);
      servers.push({ name, command: s.command, args: (s.args || []).slice(), env: isRecord(s.env) ? Object.keys(s.env) : [] });
    } else if (typeof s.url === 'string' && /^https?:\/\/[^\s]{1,400}$/.test(s.url) && (s.type === 'http' || s.type === 'sse')) {
      servers.push({ name, url: s.url, type: s.type, headers: isRecord(s.headers) ? Object.keys(s.headers) : [] });
    } else refuse('mcp', `mcp: il server ${name} non ha né un comando né un indirizzo http(s).`);
    if (s.env !== undefined && (!isRecord(s.env) || Object.values(s.env).some(x => typeof x !== 'string'))) refuse('mcp', `mcp: l'ambiente del server ${name} non è valido.`);
    if (s.headers !== undefined && (!isRecord(s.headers) || Object.values(s.headers).some(x => typeof x !== 'string'))) refuse('mcp', `mcp: le intestazioni del server ${name} non sono valide.`);
  }
  return { json: JSON.stringify(j), servers };
}

// il percorso del repository: assoluto, locale, senza "-" in testa, niente indirizzi; poi realpath (CMP-RUN-2)
function checkRepo(repo, platform = process.platform) {
  if (typeof repo !== 'string' || /[\u0000-\u001f]/.test(repo) || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(repo) || /^[^\\/:]+:[^\\/]/.test(repo.replace(/^[A-Za-z]:[\\/]/, '/'))) refuse('repo', 'repo: serve il percorso di una cartella su questo computer (niente indirizzi).');
  if (repo.startsWith('-')) refuse('repo', 'repo: non può cominciare con "-".');
  if (!localPath(repo, platform)) refuse('repo', 'repo: serve un percorso assoluto su questo computer (niente percorsi di rete).');
  let real;
  try { real = fs.realpathSync(repo); } catch { refuse('repo', 'repo: la cartella non c\'è.'); }
  if (!localPath(real, platform) || real.startsWith('-')) refuse('repo', 'repo: dopo i collegamenti non è più un percorso locale.');
  if (!fs.statSync(real).isDirectory()) refuse('repo', 'repo: non è una cartella.');
  return real;
}

// legge e controlla il file; → il piano (nessun effetto, nessun processo)
function loadExperiment(file, { platform = process.platform } = {}) {
  if (typeof file !== 'string' || !file) refuse('file', 'Manca il file dell\'esperimento.');
  let realFile;
  try { realFile = fs.realpathSync(path.resolve(file)); } catch { refuse('file', 'Il file dell\'esperimento non c\'è.'); }
  if (!fs.statSync(realFile).isFile()) refuse('file', 'Il file dell\'esperimento non è un file.');
  const expDir = path.dirname(realFile);
  let j;
  try { j = JSON.parse(readText(realFile, MAX_FILE, 'file dell\'esperimento')); } catch (e) { if (e instanceof RunnerError) throw e; refuse('json', 'Il file dell\'esperimento non è JSON valido.'); }
  if (!isRecord(j)) refuse('json', 'Il file dell\'esperimento deve essere un oggetto JSON.');
  for (const k of Object.keys(j)) {
    if (/bypass|dangerous|skip.?permission/i.test(k)) refuse('bypass', 'Niente permessi saltati: questo runner non li usa mai.');
    if (!TOP.includes(k)) refuse('field', `Campo sconosciuto: ${/^[A-Za-z0-9_]{1,40}$/.test(k) ? k : '?'}.`);
  }
  for (const k of TOP) if (j[k] === undefined) refuse('field', `Manca il campo ${k}.`);
  if (typeof j.experiment !== 'string' || !C.EXP_SLUG_RE.test(j.experiment)) refuse('experiment', 'experiment: lo slug del marcatore (lettere, cifre, punti, trattini e _, fino a 40), lo stesso del pannello ESPERIMENTI.');
  const repoReal = checkRepo(j.repo, platform);
  if (typeof j.commit !== 'string' || !SHA_RE.test(j.commit)) refuse('commit', 'commit: serve lo sha intero (40 cifre esadecimali minuscole); niente nomi di rami o etichette.');
  const taskPath = inside(expDir, j.task, 'file', 'task');
  const task = readText(taskPath, MAX_FILE, 'task');
  const allowedTools = toolList(j.allowedTools, 'allowedTools');
  if (!Number.isInteger(j.runsPerVariant) || j.runsPerVariant > MAX_RUNS_PER_VARIANT) refuse('runs', 'runsPerVariant: un numero intero.');
  if (j.runsPerVariant < MIN_N) refuse('runs', `runsPerVariant: almeno ${MIN_N} corse per variante (sotto, Platypus dice "dati insufficienti").`);
  if (!isRecord(j.caps) || Object.keys(j.caps).some(k => !CAPS.includes(k)) || CAPS.some(k => j.caps[k] === undefined)) refuse('caps', 'caps: servono perRunUSD, totalUSD, maxTurns e timeoutMin, e nient\'altro.');
  const cp = j.caps;
  const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v > lo && v <= hi;
  if (!num(cp.perRunUSD, 0, 1000) || !num(cp.totalUSD, 0, 100000) || cp.perRunUSD > cp.totalUSD) refuse('caps', 'caps: perRunUSD e totalUSD in dollari, più di 0, e perRunUSD non oltre totalUSD.');
  if (!Number.isInteger(cp.maxTurns) || cp.maxTurns < 1 || cp.maxTurns > 1000) refuse('caps', 'caps: maxTurns è un intero da 1 a 1000.');
  if (!num(cp.timeoutMin, 0, 1440)) refuse('caps', 'caps: timeoutMin in minuti, più di 0 e fino a 1440.');
  if (!Array.isArray(j.variants) || j.variants.length < 2 || j.variants.length > MAX_VARIANTS) refuse('variants', `variants: da 2 a ${MAX_VARIANTS} varianti.`);
  const seen = new Set();
  const variants = j.variants.map(v => {
    if (!isRecord(v)) refuse('variants', 'variants: ogni variante è un oggetto.');
    for (const k of Object.keys(v)) {
      if (/bypass|dangerous|skip.?permission/i.test(k)) refuse('bypass', 'Niente permessi saltati: questo runner non li usa mai.');
      if (k in NOT_YET) refuse('not-yet', `variante ${typeof v.name === 'string' && C.VARIANT_SLUG_RE.test(v.name) ? v.name : '?'}: ${NOT_YET[k]}`);
      if (k !== 'name' && k !== 'layer' && !(k in VARIANT_FIELDS)) refuse('field', `Una variante ha un campo che non può cambiare: ${/^[A-Za-z0-9_]{1,40}$/.test(k) ? k : '?'}.`);
    }
    if (typeof v.name !== 'string' || !C.VARIANT_SLUG_RE.test(v.name) || seen.has(v.name.toLowerCase())) refuse('variants', 'variants: ogni variante ha un nome corto diverso (lettere, cifre, punti, trattini e _, fino a 20), lo stesso del pannello.');
    seen.add(v.name.toLowerCase());
    const changes = Object.keys(v).filter(k => k in VARIANT_FIELDS);
    if (v.layer !== undefined && !LAYERS.includes(v.layer)) refuse('layer', `variante ${v.name}: layer è uno tra ${LAYERS.join(', ')}.`);
    if (changes.length && !v.layer) refuse('layer', `variante ${v.name}: dichiara il livello che cambia (layer).`);
    for (const k of changes) if (VARIANT_FIELDS[k] !== v.layer) refuse('wrong-layer', `variante ${v.name}: ${k} appartiene al livello ${VARIANT_FIELDS[k]}, non a ${v.layer}; una variante cambia un livello solo.`);
    const out = { name: v.name, layer: v.layer || null, changes, allowedTools: allowedTools.slice(), task, taskPath };
    if (v.memory !== undefined) { out.memory = inside(expDir, v.memory, 'file', 'memory'); readText(out.memory, MAX_FILE, 'memory'); }
    if (v.model !== undefined) { if (typeof v.model !== 'string' || !MODEL_RE.test(v.model)) refuse('model', `variante ${v.name}: model non valido.`); out.model = v.model; }
    if (v.mcp !== undefined) { const p = inside(expDir, v.mcp, 'file', 'mcp'); out.mcp = { path: p, ...readMcp(p) }; }
    if (v.permissionMode !== undefined) {
      if (v.permissionMode === 'bypassPermissions') refuse('bypass', `variante ${v.name}: bypassPermissions non si usa mai.`);
      if (!PERMISSION_MODES.includes(v.permissionMode)) refuse('permission', `variante ${v.name}: permissionMode è uno tra ${PERMISSION_MODES.join(', ')}.`);
      out.permissionMode = v.permissionMode;
    }
    if (v.allowedTools !== undefined) out.allowedTools = toolList(v.allowedTools, `variante ${v.name}: allowedTools`);
    if (v.loop !== undefined) {
      const p = inside(expDir, v.loop, 'file', 'loop'); out.loop = readText(p, MAX_LOOP, 'loop'); out.loopPath = p;
      // il testo va in un solo argomento di --append-system-prompt: se comincia con "-" un parser lo leggerebbe come opzione (CMP-RUN-17)
      if (/^\s*-/.test(out.loop)) refuse('loop', `variante ${v.name}: il testo del loop non può cominciare con "-".`);
    }
    if (v.prompt !== undefined) { const p = inside(expDir, v.prompt, 'file', 'prompt'); out.task = readText(p, MAX_FILE, 'prompt'); out.taskPath = p; }
    return out;
  });
  // l'impronta di quello che definisce l'esperimento (non i tetti, che si possono alzare per riprendere): un --resume
  // con un file cambiato si rifiuta
  const content = p => sha(fs.readFileSync(p));
  const def = { experiment: j.experiment, repo: repoReal, commit: j.commit, allowedTools, runsPerVariant: j.runsPerVariant,
    variants: variants.map(v => ({ name: v.name, layer: v.layer, changes: v.changes, task: sha(v.task), model: v.model || null, permissionMode: v.permissionMode || null,
      allowedTools: v.allowedTools, memory: v.memory ? content(v.memory) : null, mcp: v.mcp ? sha(v.mcp.json) : null, loop: v.loop ? sha(v.loop) : null })) };
  return { file: realFile, expDir, slug: j.experiment, repo: j.repo, repoReal, commit: j.commit, allowedTools, runsPerVariant: j.runsPerVariant,
    caps: { perRunUSD: cp.perRunUSD, totalUSD: cp.totalUSD, maxTurns: cp.maxTurns, timeoutMin: cp.timeoutMin }, variants, fp: sha(JSON.stringify(def)) };
}

module.exports = { loadExperiment, checkRepo, inside, readMcp, RunnerError, refuse, VARIANT_FIELDS, NOT_YET, PERMISSION_MODES, TOOL_RE, SHA_RE, MIN_N };
