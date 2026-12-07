'use strict';
// Platypus — finestra desktop (Electron) + icona nella barra di sistema.

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, nativeImage, Notification, net, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
// il Node.js dentro Electron (44: Node 24) va sempre bene; un Electron più vecchio messo a mano no, e lo si dice
{
  const { nodeOk, nodeMessages } = require('./requirements');
  if (!nodeOk(process.versions.node)) {
    const lines = nodeMessages(process.versions.node);
    for (const line of lines) console.error('[platypus] ' + line);
    try { dialog.showErrorBox('Platypus', `Electron ${process.versions.electron}: ${lines.join('\n')}`); } catch {}
    process.exit(1);
  }
}
const { startCore } = require('./core');
const autostart = require('./autostart');
const { fitBounds, keepAsked } = require('./bounds');
const { createMini } = require('./mini');
const { isOwnUrl, isExternalUrl, fromOffice } = require('./urls');
const { tr, trn } = require('./i18n');

// PLATYPUS_DATA_DIR (prove, loop in parallelo): anche i dati di Electron stanno lì, in electron/. Va fatto prima del
// blocco "una sola istanza", che dipende da questa cartella: così non si scontra con il Platypus già aperto.
if (process.env.PLATYPUS_DATA_DIR) { try { app.setPath('userData', path.join(require('./paths').dataDir(), 'electron')); } catch {} }
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
// harness di prestazioni (scripts/perf, piano 2.16): le sonde si caricano solo se le chiede lui, altrimenti niente
if (process.env.PLATYPUS_PERF) { try { require('../scripts/perf/probe-main').attach(); } catch (e) { console.error('[perf] ' + e.message); } } // nell'app impacchettata scripts/ non c'è
app.setAppUserModelId('com.platypus.desktop');
// Windows: un CLSID fisso per le notifiche, scritto anche nel collegamento del menu Start (ensureStartMenuShortcut).
// Senza, Electron ne inventa uno a ogni avvio e crea un suo collegamento "Electron.lnk" con lo stesso ID e
// l'icona di Electron, che Windows usa poi per la barra delle applicazioni al posto della nostra.
const TOAST_CLSID = '{7C3E2B19-5A84-4F6D-9B21-0D8E6F4A3C57}';
if (process.platform === 'win32' && typeof app.setToastActivatorCLSID === 'function') { try { app.setToastActivatorCLSID(TOAST_CLSID); } catch {} }
// Linux: app_id su Wayland e WM_CLASS su X11 = "platypus", come il file platypus.desktop (icona e raggruppamento)
if (process.platform === 'linux') app.setDesktopName('platypus.desktop');

const ROOT = path.join(__dirname, '..');
// Wayland nativo (default di Electron 38): niente "sempre in primo piano" né posizione della finestra.
// Con --ozone-platform=x11 l'app gira in XWayland e li riavrebbe.
const OZONE = app.commandLine.getSwitchValue('ozone-platform');
// senza WAYLAND_DISPLAY (es. via ssh con DISPLAY) Electron usa comunque X11
const WAYLAND_SESSION = process.platform === 'linux' && !!process.env.WAYLAND_DISPLAY;
const WAYLAND = WAYLAND_SESSION && OZONE !== 'x11' && OZONE !== 'headless';
let win = null, tray = null, core = null, quitting = false;
let counts = { sessions: 0, agents: 0, busy: 0, waiting: 0 };

// ---------------------------------------------------------------- configurazione
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
let cfg = { pin: true, bounds: null, askedHooks: false, showCowork: true, notify: true, x11: false };
function loadCfg() {
  // preferenze della finestra salvate quando l'app si chiamava Agent Office
  let file = cfgFile();
  // con PLATYPUS_DATA_DIR (prove, loop, harness) mai: su Windows app.getPath('appData') è la cartella vera, non %APPDATA%
  // (come in ensureStartMenuShortcut), e con USERPROFILE spostato lancia un errore che fermava l'avvio (2.19.4)
  if (!fs.existsSync(file) && !process.env.PLATYPUS_DATA_DIR) {
    try { const old = path.join(app.getPath('appData'), 'Agent Office', 'config.json'); if (fs.existsSync(old)) file = old; } catch {}
  }
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
}
let saveTimer = null;
function saveCfg() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2)); } catch {} }, 400);
}

// ---------------------------------------------------------------- finestra
function createWindow() {
  // la posizione salvata vale solo se cade su uno schermo collegato adesso (il primo è il principale)
  const { screen } = require('electron');
  const areas = [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map(d => d.workArea);
  const b = fitBounds(cfg.bounds || {}, areas);
  const asked = { width: b.width || 980, height: b.height || 620 };
  win = new BrowserWindow({
    width: asked.width,
    height: asked.height,
    // su Wayland la posizione la decide il compositor
    x: WAYLAND ? undefined : b.x, y: WAYLAND ? undefined : b.y,
    minWidth: 380, minHeight: 260,
    frame: false,
    backgroundColor: '#0b0a12',
    alwaysOnTop: pinState(),
    title: 'Platypus',
    icon: path.join(ROOT, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(pinState(), 'floating');
  // la pagina riceve la sua sessione nell'indirizzo, dopo # (SEC-HTTP-1): renderer/session.js la legge e la toglie
  win.loadURL(officeUrl('/'));
  win.once('ready-to-show', () => win.show());
  // al 125% la finestra nasce più grande di quanto chiesto: si salva togliendo quella differenza (UI-BUG-8)
  const toSave = keepAsked(asked, win.getBounds());
  const remember = () => {
    if (mini.isOn() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return;
    const nb = toSave(mini.exact(win.getBounds())); // appena tornata dalla mini: i limiti di prima, non quelli arrotondati (R3-1)
    // su Wayland x/y valgono sempre 0: teniamo quelli salvati (servono in XWayland/X11)
    cfg.bounds = WAYLAND ? { ...cfg.bounds, width: nb.width, height: nb.height } : nb;
    saveCfg();
  };
  win.on('moved', remember);
  win.on('resized', remember);
  // la barra dei titoli è disegnata dalla pagina: tienila allineata allo stato reale della finestra
  const sendMax = () => { if (win && !win.isDestroyed()) win.webContents.send('office:maximized', win.isMaximized()); };
  win.on('maximize', sendMax);
  win.on('unmaximize', sendMax);
  win.on('focus', () => win.flashFrame(false));
  win.on('close', () => { quitting = true; });
  win.on('closed', () => { win = null; });
  // eventuali link esterni nel browser (solo http/https), mai dentro l'app
  // (una pagina dell'ufficio, come il report, ci va con una sessione sua: senza resterebbe chiusa a chiave, SEC-HTTP-1)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOwnUrl(url, core.port)) { const u = new URL(url); shell.openExternal(browserUrl(u.pathname + u.search)); }
    else if (isExternalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // la finestra resta sulle pagine dell'ufficio: un'altra pagina avrebbe a disposizione l'API del preload
  // anche quando ci arriva per un reindirizzamento del server (SEC-SHELL-2)
  const stay = (e, url) => {
    if (isOwnUrl(url, core.port)) return;
    e.preventDefault();
    if (isExternalUrl(url)) shell.openExternal(url);
  };
  win.webContents.on('will-navigate', stay);
  win.webContents.on('will-redirect', stay);
}

function showWindow() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function setPin(on) {
  if (WAYLAND && on) { offerX11(); buildTrayMenu(); return false; }
  cfg.pin = !!on; saveCfg();
  if (win && !mini.isOn()) win.setAlwaysOnTop(cfg.pin, 'floating');
  buildTrayMenu();
  return cfg.pin;
}
// su Wayland nativo il primo piano non esiste: il PIN risulta spento
function pinState() { return WAYLAND ? false : !!cfg.pin; }

// ---------------------------------------------------------------- Wayland / XWayland
// Riavvia l'app con o senza --ozone-platform=x11 (lo switch va dato all'avvio, non si cambia a caldo).
function setX11(on) {
  cfg.x11 = !!on;
  clearTimeout(saveTimer);
  try { fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2)); } catch {}
  const argv = process.argv.slice(1), args = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ozone-platform') { i++; continue; } // forma in due parti
    if (!argv[i].startsWith('--ozone-platform=')) args.push(argv[i]);
  }
  if (on) args.push('--ozone-platform=x11');
  process.env.PLATYPUS_X11 = on ? '1' : '0'; // il processo nuovo eredita l'ambiente: vince la scelta appena fatta
  quitting = true;
  if (core) core.stop(); // app.exit non passa da before-quit: salva le statistiche e chiude i permessi in attesa
  app.relaunch({ args });
  app.exit(0);
}
async function offerX11() {
  const r = await dialog.showMessageBox(win, {
    type: 'question', title: 'Platypus',
    buttons: [tr('Riavvia in XWayland'), tr('Annulla')], defaultId: 0, cancelId: 1,
    message: tr('Su Wayland "sempre in primo piano" non è disponibile'),
    detail: tr('Wayland non permette alle app di restare sopra le altre finestre né di scegliere la propria posizione.') + '\n\n' +
      tr('Posso riavviare Platypus in modalità compatibilità (XWayland), dove funzionano. Puoi tornare a Wayland nativo dal menu dell\'icona.'),
  });
  if (r.response === 0) { cfg.pin = true; setX11(true); }
}

// ---------------------------------------------------------------- modalità widget
// una striscia piccola, sempre in primo piano, nell'angolo in basso a destra; uscendo la finestra torna com'era
// (ingrandita compresa). La logica è in src/mini.js, provata con una finestra finta (scripts/unit-mini.js).
const mini = createMini({
  win: () => win,
  workArea: b => require('electron').screen.getDisplayMatching(b).workArea,
  wayland: WAYLAND,
  pin: pinState,
});
function setWidget(on, plain) {
  mini.set(on, plain);
  if (process.env.PLATYPUS_DEBUG && win) console.log('[mini]', mini.isOn() ? 'on' : 'off', JSON.stringify(win.getBounds()), 'max', win.isMaximized());
}

// ---------------------------------------------------------------- tutto schermo
// Ingrandisce la finestra a tutta l'area utile dello schermo (la barra dei titoli resta visibile).
function toggleMaximize() {
  if (!win) return false;
  // dalla mini si torna prima alle dimensioni normali (senza ringrandire: lo decide la riga sotto) e poi si ingrandisce
  if (mini.isOn()) setWidget(false, true);
  if (win.isMaximized()) win.unmaximize(); else win.maximize();
  return win.isMaximized();
}

// ---------------------------------------------------------------- batteria
// Il risparmio energetico "Automatico" si accende quando il computer va a batteria (P5 di docs/plans/2.16-performance.md,
// docs/plans/2.16-energy-contract.md): la pagina lo chiede con getPower() e riceve i cambi come office:power.
// null = non si sa (app non ancora pronta, sistema che non lo dice).
function powerState() {
  if (!app.isReady()) return { battery: null };
  try { return { battery: !!powerMonitor.isOnBatteryPower() }; } catch { return { battery: null }; }
}
// la mini (widget) è la stessa finestra: basta mandarlo a win
function sendPower(battery) { if (win && !win.isDestroyed()) win.webContents.send('office:power', { battery }); }

// ---------------------------------------------------------------- report giornaliero
// un indirizzo dell'ufficio con una sessione nuova (SEC-HTTP-1): per la finestra e per le pagine aperte nel browser
function officeUrl(p) { return `http://127.0.0.1:${core.port}${p}#s=${core.newSession()}`; }
// per il browser: l'indirizzo passa dal sistema, quindi porta un biglietto che vale una volta, non la sessione (SEC-HTTP-1)
function browserUrl(p) { return `http://127.0.0.1:${core.port}${p}#t=${core.newTicket()}`; }
function openReport() { shell.openExternal(browserUrl('/report')); }
// ---------------------------------------------------------------- hook di Claude Code
function installHooks() {
  try {
    const r = core.hooks.install();
    dialog.showMessageBox({
      type: 'info', title: 'Platypus',
      message: tr('Collegato a Claude Code'),
      detail: tr('Ho aggiunto gli hook in:\n{path}', { path: r.path }) + '\n\n' + (r.backup ? tr('Copia di sicurezza delle impostazioni precedenti:\n{path}', { path: r.backup }) + '\n\n' : '') +
        tr('Valgono per le sessioni di Claude Code aperte da adesso in poi: chiudi e riapri quelle già aperte.'),
    });
  } catch (e) {
    dialog.showErrorBox('Platypus', tr('Non sono riuscito a modificare le impostazioni di Claude Code:\n{error}', { error: e.message }));
  }
  buildTrayMenu();
}
function uninstallHooks() {
  try { core.hooks.uninstall(); } catch (e) { dialog.showErrorBox('Platypus', e.message); }
  buildTrayMenu();
}

async function askHooksOnce() {
  if (cfg.askedHooks || core.hooks.status()) return;
  cfg.askedHooks = true; saveCfg();
  const r = await dialog.showMessageBox(win, {
    type: 'question', title: 'Platypus',
    buttons: [tr('Collega'), tr('Più tardi')], defaultId: 0, cancelId: 1,
    message: tr('Collegare Platypus a Claude Code?'),
    detail: tr('L\'ufficio funziona già leggendo i file locali di Claude Code.') + '\n\n' +
      tr('Se lo colleghi (aggiungo degli hook in ~/.claude/settings.json) vedi anche in tempo reale quando un agente aspetta il tuo permesso, e puoi rispondere dai fumetti. Puoi scollegarlo quando vuoi dal menu dell\'icona.'),
  });
  if (r.response === 0) installHooks();
}

// ---------------------------------------------------------------- icona nella barra di sistema
function trayImage() {
  const p = path.join(ROOT, 'build', 'tray.png');
  const img = nativeImage.createFromPath(p);
  return img.isEmpty() ? nativeImage.createFromPath(path.join(ROOT, 'build', 'icon.png')).resize({ width: 16 }) : img;
}

function buildTrayMenu() {
  if (!tray) return;
  const hooksOn = core.hooks.status();
  const login = autostart.isEnabled(app);
  const menu = Menu.buildFromTemplate([
    { label: tr('Sessioni: {s}  ·  Agenti: {a}', { s: counts.sessions, a: counts.agents }) + (counts.waiting ? '  ·  ' + trn('{n} in attesa', '{n} in attesa', counts.waiting) : ''), enabled: false },
    { type: 'separator' },
    { label: tr('Mostra l\'ufficio'), click: showWindow },
    { label: tr('Sempre in primo piano'), type: 'checkbox', checked: pinState(), click: m => setPin(m.checked) },
    // solo in una sessione Wayland: scegli tra Wayland nativo e XWayland (riavvia l'app)
    ...(WAYLAND_SESSION ? [{ label: tr('Compatibilità XWayland (primo piano e posizione)'), type: 'checkbox', checked: OZONE === 'x11', click: m => setX11(m.checked) }] : []),
    { label: tr('Modalità demo'), type: 'checkbox', checked: core.demo.on, click: m => { m.checked ? core.demo.start() : core.demo.stop(); } },
    { label: tr('Notifiche per i permessi'), type: 'checkbox', checked: cfg.notify !== false, click: m => { cfg.notify = m.checked; saveCfg(); } },
    { label: tr('Mostra le sessioni Cowork'), type: 'checkbox', checked: cfg.showCowork !== false, click: m => { cfg.showCowork = m.checked; saveCfg(); core.state.setIncludeCowork(m.checked); } },
    { type: 'separator' },
    hooksOn
      ? { label: tr('Scollega da Claude Code (rimuovi hook)'), click: uninstallHooks }
      : { label: tr('Collega a Claude Code (installa hook)…'), click: installHooks },
    { label: tr('Report di oggi'), click: openReport },
    { label: tr('Apri nel browser'), click: () => shell.openExternal(browserUrl('/')) },
    { label: tr('Apri la cartella di Claude Code'), click: () => shell.openPath(core.base) },
    { type: 'separator' },
    { label: tr('Avvia all\'accesso al computer'), type: 'checkbox', checked: login, click: m => { autostart.setEnabled(app, m.checked); buildTrayMenu(); } },
    { label: tr('Esci'), click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip('Platypus — ' + trn('{n} agente', '{n} agenti', counts.agents) + ', ' + trn('{n} al lavoro', '{n} al lavoro', counts.busy) + (counts.waiting ? ', ' + trn('{n} ti aspetta', '{n} ti aspettano', counts.waiting) : ''));
}

function createTray() {
  tray = new Tray(trayImage());
  tray.on('click', () => { if (win && win.isVisible() && win.isFocused()) win.minimize(); else showWindow(); });
  buildTrayMenu();
}

// ---------------------------------------------------------------- notifiche
// Quando c'è qualcosa da dire (un agente che aspetta, un avviso nuovo, il report) lo decide il motore (src/core/notify.js),
// uguale per tutte le shell; qui si decide solo se mostrarlo: l'opzione del menu e la finestra già in primo piano.
let activeToasts = [];
function showNotice(ev) {
  if (process.env.PLATYPUS_DEBUG) console.log('[notify]', ev.kind, '|', ev.title, '|', String(ev.body).replace(/\n/g, ' / '), '| supportate:', Notification.isSupported(), 'finestra attiva:', !!(win && win.isFocused()));
  if (cfg.notify === false || !canNotify()) return;
  if (ev.kind !== 'report' && win && win.isVisible() && win.isFocused() && !process.env.PLATYPUS_NOTIFY_TEST) return;
  const n = new Notification({ title: ev.title, body: ev.body, icon: path.join(ROOT, 'build', 'icon.png'), silent: false });
  n.on('click', () => {
    if (ev.kind === 'report') return openReport();
    showWindow(); if (win && ev.sid) win.webContents.send('office:goto', ev.sid);
  });
  n.on('close', () => { activeToasts = activeToasts.filter(x => x !== n); });
  activeToasts.push(n); // tiene vivo l'oggetto finché la notifica è visibile
  n.show();
}

// niente notifiche nelle prove automatiche (modalità snapshot): Electron registrerebbe l'app nel menu Start vero
function canNotify() { return !process.env.PLATYPUS_SNAPSHOT && Notification.isSupported(); }

// Su Windows i toast di un'app non installata compaiono solo se esiste un collegamento
// nel menu Start con lo stesso AppUserModelID: lo creiamo una volta (comodo anche per avviarla).
function ensureStartMenuShortcut() {
  // con PLATYPUS_DATA_DIR (prove, loop, harness) mai: su Windows app.getPath('appData') non legge %APPDATA%,
  // quindi anche con una casa temporanea si riscriverebbe il collegamento vero (che resta valido per le notifiche)
  if (process.platform !== 'win32' || process.env.PLATYPUS_DATA_DIR) return;
  try {
    const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const lnk = path.join(programs, 'Platypus.lnk');
    try { fs.rmSync(path.join(programs, 'Agent Office.lnk'), { force: true }); } catch {} // il vecchio nome
    // dai sorgenti: Electron con la cartella del repository come argomento, e la nostra icona
    const opts = app.isPackaged
      ? { target: process.execPath, appUserModelId: 'com.platypus.desktop', toastActivatorClsid: TOAST_CLSID, description: 'Platypus', icon: process.execPath, iconIndex: 0 }
      : { target: process.execPath, args: `"${ROOT}"`, cwd: ROOT, appUserModelId: 'com.platypus.desktop', toastActivatorClsid: TOAST_CLSID, description: 'Platypus', icon: path.join(ROOT, 'build', 'icon.ico'), iconIndex: 0 };
    // il collegamento che Electron si era creato da solo (stesso ID, nessun argomento, icona di Electron): via
    const stray = path.join(programs, 'Electron.lnk');
    try {
      const d = shell.readShortcutLink(stray);
      if (d && d.appUserModelId === 'com.platypus.desktop' && !d.args && path.resolve(d.target || '') === path.resolve(process.execPath)) fs.rmSync(stray, { force: true });
    } catch {}
    shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'update' : 'create', opts);
  } catch {}
}

// ---------------------------------------------------------------- IPC dalla pagina
// ogni comando vale solo se arriva dalla pagina dell'ufficio nella nostra finestra (SEC-SHELL-2)
const onOffice = (name, fn) => ipcMain.on(name, (e, ...a) => { if (core && fromOffice(e, win, core.port)) fn(e, ...a); });
const handleOffice = (name, fn, no) => ipcMain.handle(name, (e, ...a) => (core && fromOffice(e, win, core.port) ? fn(e, ...a) : no));
onOffice('office:minimize', () => win && win.minimize());
handleOffice('office:toggleMaximize', () => toggleMaximize());
handleOffice('office:isMaximized', () => !!(win && win.isMaximized()), false);
onOffice('office:close', () => { quitting = true; app.quit(); });
handleOffice('office:togglePin', () => setPin(!pinState()));
handleOffice('office:getPin', () => pinState(), false);
onOffice('office:setWidget', (_e, on) => setWidget(!!on));
handleOffice('office:getPower', () => powerState(), null);
// una sessione nuova per la pagina (SEC-HTTP-1)
handleOffice('office:session', () => core.newSession(), '');
onOffice('office:counts', (_e, c) => {
  const prevWaiting = counts.waiting;
  const changed = JSON.stringify(c) !== JSON.stringify(counts);
  counts = { ...counts, ...c };
  // qualcuno aspetta un tuo OK: fai lampeggiare la finestra nella barra delle applicazioni
  if (win && counts.waiting > prevWaiting && !win.isFocused()) win.flashFrame(true);
  if (changed) buildTrayMenu();
});

// ---------------------------------------------------------------- avvio
app.on('second-instance', showWindow);
app.on('activate', showWindow); // macOS: clic sull'icona nel Dock
app.on('window-all-closed', () => { app.quit(); });
app.on('before-quit', () => { quitting = true; if (core) core.stop(); });

// macOS: menu dell'app con le scorciatoie standard (Cmd+C/V/Q...) e icona nel Dock anche dai sorgenti
function setupMac() {
  if (process.platform !== 'darwin') return;
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu', label: 'Platypus' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  try { if (!app.isPackaged && app.dock) app.dock.setIcon(path.join(ROOT, 'build', 'icon.png')); } catch {}
}

app.whenReady().then(async () => {
  setupMac();
  loadCfg();
  // scelta XWayland salvata (o PLATYPUS_X11=1): lo switch va dato all'avvio, quindi ci riavviamo con lui
  // (scripts/launch.js lo passa già; questo copre avvio automatico, collegamenti e app compilata)
  if (WAYLAND && process.env.PLATYPUS_X11 !== '0' && (cfg.x11 || process.env.PLATYPUS_X11 === '1') && !process.env.PLATYPUS_SNAPSHOT) return setX11(true);
  core = startCore({ includeCowork: cfg.showCowork !== false, fetch: (u, o) => net.fetch(u, o), osLocale: app.getLocale() }); // net.fetch usa il proxy di sistema
  try {
    await core.ready;
  } catch (e) {
    dialog.showErrorBox('Platypus', e.code === 'EADDRINUSE'
      ? tr('La porta {port} è già occupata. Platypus è forse già aperto (anche in modalità browser)?', { port: core.port })
      : tr('Errore di avvio: {error}', { error: e.message }));
    app.quit();
    return;
  }
  if (process.argv.includes('--demo')) core.demo.start();
  ensureStartMenuShortcut();
  core.notify.seenReport(cfg.reportDay); // il report già mostrato oggi quando lo decideva questa shell
  core.notify.on('notify', showNotice);
  core.state.on('lang', () => buildTrayMenu()); // lingua cambiata nelle opzioni
  createWindow();
  createTray();
  powerMonitor.on('on-battery', () => sendPower(true));
  powerMonitor.on('on-ac', () => sendPower(false));
  if (process.env.PLATYPUS_SNAPSHOT) { // solo per test automatici
    setTimeout(async () => {
      try {
        if (process.env.PLATYPUS_SNAPSHOT_JS) { await win.webContents.executeJavaScript(process.env.PLATYPUS_SNAPSHOT_JS); await new Promise(r => setTimeout(r, 1500)); }
        if (process.env.PLATYPUS_DEBUG) console.log('[snapshot] bounds', JSON.stringify(win.getBounds()), 'onTop', win.isAlwaysOnTop());
        // con xvfb (CI di Linux) capturePage a volte fallisce con UnknownVizError: si riprova qualche volta
        let img;
        for (let attempt = 1; !img; attempt++) {
          try { img = await win.webContents.capturePage(); }
          catch (e) { if (attempt >= 4) throw e; console.error('[snapshot] tentativo ' + attempt + ': ' + e.message); await new Promise(r => setTimeout(r, 2000)); }
        }
        // larghezza fissa (per le immagini dei documenti), indipendente dalla densità dello schermo
        const sw = Number(process.env.PLATYPUS_SNAPSHOT_WIDTH);
        if (sw > 0 && img.getSize().width !== sw) img = img.resize({ width: sw, quality: 'best' });
        fs.writeFileSync(process.env.PLATYPUS_SNAPSHOT, img.toPNG());
      } catch (e) {
        // mai restare aperti: senza questo un errore lasciava la finestra viva fino al timeout della CI
        console.error('[snapshot] non riuscito: ' + (e && e.message || e));
        app.exit(1);
        return;
      }
      app.quit();
    }, Number(process.env.PLATYPUS_SNAPSHOT_DELAY) || 8000);
    return;
  }
  setTimeout(askHooksOnce, 1500);
});
