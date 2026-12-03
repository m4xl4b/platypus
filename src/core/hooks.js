'use strict';
// Installa / rimuove gli hook di Platypus in <config>/settings.json di Claude Code.
// Gli hook sono "async": non rallentano mai Claude Code. Se l'ufficio è chiuso, curl fallisce in silenzio.
// Ogni hook è un comando curl che parla solo con il motore di questa installazione (SEC-HOOK-1): TLS, con la chiave
// pubblica del motore scritta nel comando (--pinnedpubkey: se sulla porta c'è qualcun altro curl si ferma prima di
// mandare qualcosa, uscita 90), e la chiave degli hook letta da un file della cartella dei dati (secret.js).

const fs = require('fs');
const path = require('path');
const { claudeDir } = require('./sources');
const secret = require('./secret');
const { dataDir } = require('../paths');
const { tr } = require('../i18n');

const MARK = '/platypus-hook';
const LEGACY = '/agent-office-hook'; // hook installati quando l'app si chiamava Agent Office
const EVENTS = [
  'SessionStart', 'SessionEnd', 'UserPromptSubmit',
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest',
  'Notification', 'Stop', 'SubagentStart', 'SubagentStop', 'PreCompact',
];
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest']);

const PERM = MARK + '/permission';
// impronta e file della chiave: quelli della cartella dei dati (dir), se non sono dati
const secOf = dir => secret.hookInfo(dir || dataDir());
// Il comando di un hook. sec: { pin, header } (secret.hookInfo). Né la chiave degli hook né il gettone stanno nel comando.
function curlCommand(port, where, seconds, sec) {
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
  // il percorso del file va tra virgolette in un comando che può girare in Git Bash, cmd o PowerShell: con questi
  // caratteri diventerebbe altro (una variabile, un comando), quindi non si scrive
  if (/["$`%\r\n]/.test(sec.header) || !/^[A-Za-z0-9+/=]+$/.test(sec.pin)) throw new Error(tr('La cartella dei dati di Platypus ha un nome che non si può scrivere nel comando di un hook: {path}', { path: sec.header }));
  // "@-" tra virgolette: funziona in Git Bash, cmd e PowerShell. -k: il certificato è firmato da sé, conta l'impronta
  return `${curl} -s -m ${seconds} -k --pinnedpubkey "sha256//${sec.pin}" -H "@${sec.header}" -X POST -H "Content-Type: application/json" --data-binary "@-" https://127.0.0.1:${port}${where}`;
}
function hookCommand(port, sync, sec = secOf()) {
  // L'hook dei permessi è sincrono: l'ufficio può rispondere "consenti" o "rifiuta" al posto del terminale.
  return sync ? curlCommand(port, PERM, 600, sec) : curlCommand(port, MARK, 2, sec);
}
// scritto per questa porta, e con l'impronta, il file e il protocollo di adesso?
const forPort = (text, port) => typeof text === 'string' && text.includes(`://127.0.0.1:${port}/`);
const current = (text, port, sec) => text.includes(`"sha256//${sec.pin}"`) && text.includes(`"@${sec.header}"`) && text.includes(`https://127.0.0.1:${port}/`);

function settingsPath(base) { return path.join(base || claudeDir(), 'settings.json'); }

function load(p) {
  if (!fs.existsSync(p)) return {};
  const raw = fs.readFileSync(p, 'utf8');
  if (!raw.trim()) return {};
  return JSON.parse(raw); // se il file è JSON non valido meglio fermarsi che rovinarlo
}

// ---- hook di feedback (2.11): sincroni, dicono qualcosa all'agente. Si installano e si tolgono a parte da quelli
// che osservano, e solo con una conferma esplicita: per questo hanno un loro marcatore e non contano come "nostri" qui sotto.
const FEEDBACK = MARK + '/feedback';
const FEEDBACK_EVENTS = ['SessionStart', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'SubagentStop'];
const FEEDBACK_TOOLS = 'Bash|PowerShell|Read|Glob|Grep|Edit|Write|MultiEdit';
// prima di un'azione (2.14, la paura): anche NotebookEdit e gli strumenti MCP, che possono mandare, pubblicare o cancellare
const FEAR_TOOLS = FEEDBACK_TOOLS + '|NotebookEdit|mcp__.*';
function isFeedback(h) { return !!h && [h.url, h.command].some(x => typeof x === 'string' && x.includes(FEEDBACK)); }

function isOurs(h) { return h && typeof h.command === 'string' && (h.command.includes(MARK) || h.command.includes(LEGACY)) && !isFeedback(h); }

function strip(settings, ours = isOurs) {
  if (!settings.hooks) return settings;
  for (const ev of Object.keys(settings.hooks)) {
    const groups = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : [];
    const kept = [];
    for (const g of groups) {
      const hooks = (g.hooks || []).filter(h => !ours(h));
      if (hooks.length) kept.push({ ...g, hooks });
    }
    if (kept.length) settings.hooks[ev] = kept; else delete settings.hooks[ev];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  return settings;
}

function backup(p) {
  if (!fs.existsSync(p)) return null;
  const b = p + '.platypus-backup';
  if (fs.existsSync(p + '.agent-office-backup')) return p + '.agent-office-backup'; // copia originale già fatta dalla versione precedente
  if (!fs.existsSync(b)) fs.copyFileSync(p, b);
  return b;
}

function install({ port = 47800, base, dir } = {}) {
  const p = settingsPath(base);
  const sec = secOf(dir);
  const cmd = hookCommand(port, false, sec), cmdPerm = hookCommand(port, true, sec); // prima di toccare il file: possono rifiutarsi
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const settings = strip(load(p));
  const bk = backup(p);
  settings.hooks = settings.hooks || {};
  for (const ev of EVENTS) {
    const group = ev === 'PermissionRequest'
      ? { hooks: [{ type: 'command', command: cmdPerm, timeout: 610 }] }
      : { hooks: [{ type: 'command', command: cmd, async: true, timeout: 5 }] };
    if (TOOL_EVENTS.has(ev)) group.matcher = '*';
    settings.hooks[ev] = [...(settings.hooks[ev] || []), group];
  }
  fs.writeFileSync(p, JSON.stringify(settings, null, 2) + '\n');
  return { path: p, backup: bk, events: EVENTS.length };
}

function uninstall({ base } = {}) {
  const p = settingsPath(base);
  if (!fs.existsSync(p)) return { path: p, removed: false };
  const settings = strip(load(p));
  fs.writeFileSync(p, JSON.stringify(settings, null, 2) + '\n');
  return { path: p, removed: true };
}

function status({ base } = {}) {
  try {
    const s = load(settingsPath(base));
    return !!(s.hooks && Object.values(s.hooks).some(gs => (gs || []).some(g => (g.hooks || []).some(isOurs))));
  } catch { return false; }
}

// installati da una versione precedente: senza l'hook sincrono dei permessi, oppure (SEC-HOOK-1) scritti per la porta
// di questo motore ma in chiaro, o con un'altra impronta o un altro file della chiave. Gli hook di un'altra porta sono
// di un altro Platypus (un'altra cartella dei dati, una prova): non sono da aggiornare da qui.
function outdated({ base, port = 47800, dir } = {}) {
  try {
    const s = load(settingsPath(base));
    const groups = (s.hooks && s.hooks.PermissionRequest) || [];
    const all = Object.values(s.hooks || {}).flatMap(gs => (Array.isArray(gs) ? gs : []).flatMap(g => (g && g.hooks) || []));
    const legacy = all.some(h => h && typeof h.command === 'string' && h.command.includes(LEGACY));
    if (legacy || !groups.some(g => (g.hooks || []).some(h => isOurs(h) && h.command.includes(PERM)))) return true;
    const mine = all.filter(h => isOurs(h) && forPort(h.command, port));
    if (!mine.length) return false;
    const sec = secOf(dir);
    return mine.some(h => !current(h.command, port, sec));
  } catch { return false; }
}

// ---- hook di feedback: quello che si scrive, e niente altro
// Sono comandi curl come gli altri (SEC-HOOK-1): un hook "http" di Claude Code non può controllare chi risponde, e la
// risposta finisce nel contesto dell'agente. Quelli "http" scritti dalle versioni precedenti si riconoscono ancora
// (isFeedback) e vengono sostituiti. only: solo questi eventi (per riscrivere quelli che c'erano già, senza aggiungerne).
function feedbackGroups({ port = 47800, dir, only } = {}) {
  const hook = { type: 'command', command: curlCommand(port, FEEDBACK, 2, secOf(dir)), timeout: 3 };
  const out = {};
  for (const ev of FEEDBACK_EVENTS.filter(e => !only || only.includes(e))) out[ev] = TOOL_EVENTS.has(ev) ? { matcher: ev === 'PreToolUse' ? FEAR_TOOLS : FEEDBACK_TOOLS, hooks: [hook] } : { hooks: [hook] };
  return out;
}

// le righe che l'installazione aggiunge, da mostrare prima di chiedere la conferma
function feedbackPreview(opts = {}) {
  const groups = feedbackGroups(opts);
  return { path: settingsPath(opts.base), events: FEEDBACK_EVENTS.length, text: JSON.stringify({ hooks: Object.fromEntries(Object.entries(groups).map(([ev, g]) => [ev, [g]])) }, null, 2) };
}

// keep: riscrive solo gli hook di feedback che ci sono già (stessi eventi), senza aggiungerne: per l'aggiornamento
// all'avvio del motore, che non deve installare niente che l'utente non abbia confermato
function installFeedback({ port = 47800, base, dir, keep = false } = {}) {
  const p = settingsPath(base);
  const before = load(p);
  const had = FEEDBACK_EVENTS.filter(ev => ((before.hooks && Array.isArray(before.hooks[ev]) && before.hooks[ev]) || []).some(g => ((g && g.hooks) || []).some(isFeedback)));
  const groups = feedbackGroups({ port, dir, only: keep ? had : null }); // prima di toccare il file: può rifiutarsi
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const settings = strip(before, isFeedback); // due installazioni di fila non raddoppiano
  const bk = backup(p);
  settings.hooks = settings.hooks || {};
  for (const [ev, g] of Object.entries(groups)) settings.hooks[ev] = [...(settings.hooks[ev] || []), g];
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  fs.writeFileSync(p, JSON.stringify(settings, null, 2) + '\n');
  return { path: p, backup: bk, events: Object.keys(groups).length };
}

function uninstallFeedback({ base } = {}) {
  const p = settingsPath(base);
  if (!fs.existsSync(p)) return { path: p, removed: false };
  const before = load(p);
  const had = feedbackIn(before);
  if (had) fs.writeFileSync(p, JSON.stringify(strip(before, isFeedback), null, 2) + '\n');
  return { path: p, removed: had };
}

const feedbackIn = s => !!(s.hooks && Object.values(s.hooks).some(gs => (gs || []).some(g => (g.hooks || []).some(isFeedback))));
function feedbackStatus({ base } = {}) {
  try { return feedbackIn(load(settingsPath(base))); } catch { return false; }
}
// installati prima della 2.14: senza PreToolUse la paura non arriva all'agente (nemmeno in ombra). Si reinstallano dalle opzioni
function feedbackOutdated({ base } = {}) {
  try {
    const s = load(settingsPath(base));
    return feedbackIn(s) && !((s.hooks && s.hooks.PreToolUse) || []).some(g => (g.hooks || []).some(isFeedback));
  } catch { return false; }
}
// SEC-HOOK-1: hook di feedback scritti per la porta di questo motore ma in chiaro (anche i vecchi "http"), o con
// un'altra impronta: il motore li riscrive all'avvio (installFeedback con keep)
function feedbackStale({ base, port = 47800, dir } = {}) {
  try {
    const s = load(settingsPath(base));
    const mine = Object.values(s.hooks || {}).flatMap(gs => (Array.isArray(gs) ? gs : []).flatMap(g => (g && g.hooks) || [])).filter(isFeedback)
      .map(h => (typeof h.command === 'string' ? h.command : String(h.url || ''))).filter(t => forPort(t, port));
    if (!mine.length) return false;
    const sec = secOf(dir);
    return mine.some(t => !current(t, port, sec));
  } catch { return false; }
}

module.exports = {
  install, uninstall, status, outdated, hookCommand, MARK, LEGACY, PERM, EVENTS,
  installFeedback, uninstallFeedback, feedbackStatus, feedbackOutdated, feedbackStale, feedbackPreview, FEEDBACK, FEEDBACK_EVENTS, FEEDBACK_TOOLS, FEAR_TOOLS,
};
