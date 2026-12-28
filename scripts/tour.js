#!/usr/bin/env node
'use strict';
// Giro di fotografie di Platypus (piano 2.17, V0): porta l'ufficio, con la demo, in ogni stato importante e ne fa una
// foto per ogni dimensione e lingua. Alla fine scrive un foglio di provini, index.html, da aprire nel browser.
//
//   node scripts/tour.js [opzioni]
//     --out DIR        dove scrivere (predefinito .review/tour-<data>-<ora>)
//     --langs it,en    lingue (predefinito it,en): un avvio di Electron per lingua
//     --sizes LIST     dimensioni fra small, mid, big, hidpi (predefinito queste quattro) e, solo se chieste, doc (1280×760,
//                      per i documenti) e quelle da proiettore: hd 1280×720, s125 e s150 lo schermo 1920×1080 di Windows
//                      con la scala al 125% e al 150% (1536×864 a 1,25× e 1280×720 a 1,5×):
//                      small 800×500, mid 980×620, big 1920×1080, hidpi 980×620 a 2×
//     --only A,B       solo questi stati (nomi o prefissi, es. --only map,book-history)
//     --list           elenca gli stati e esce
//     --port N         porta del Platypus di prova (predefinito 47900; i membri in parallelo 47901–47909);
//                      i dati vanno in .platypus-dev/tour-<porta>, svuotata a ogni avvio
//     --root DIR       la cartella dell'app da fotografare (predefinito questa): per un altro worktree, con l'Electron di questo
//     --day            luci di giorno a qualunque ora (nightAuto spento): per confrontare foto fatte in ore diverse
//     --plain          niente vestiti per feste e meteo (outfits spento): per le immagini dei documenti, uguali tutto l'anno
//     --keep           lascia la cartella dei dati alla fine (per guardarci dentro)
//     --verbose        una riga per ogni foto
//
// Isolamento: porta 47900 (o --port), dati in .platypus-dev/tour-<porta>, casa temporanea nuova a ogni avvio
// (USERPROFILE, HOME, APPDATA, LOCALAPPDATA, CLAUDE_CONFIG_DIR, XDG_*), niente sessioni WSL, niente meteo dalla rete
// (città vuota; il meteo si forza con ?meteo=). Solo la demo: nessuna sessione vera viene letta.
// La pagina si guida con il protocollo DevTools di Electron (--remote-debugging-port, sulla porta + 100, solo 127.0.0.1):
// la dimensione si emula (Emulation.setDeviceMetricsOverride), le foto sono Page.captureScreenshot.
// Si ferma solo il processo avviato qui, per PID.

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');
const { STATES, PRELUDE } = require('./tour-states');

const ROOT = path.join(__dirname, '..');
const SIZES = {
  small: { w: 800, h: 500, dpr: 1, label: '800×500' },
  mid: { w: 980, h: 620, dpr: 1, label: '980×620' },
  big: { w: 1920, h: 1080, dpr: 1, label: '1920×1080' },
  hidpi: { w: 980, h: 620, dpr: 2, label: '980×620 @2×' },
  doc: { w: 1280, h: 760, dpr: 1, label: '1280×760 (immagini dei documenti)' },
  hd: { w: 1280, h: 720, dpr: 1, label: '1280×720' },
  s125: { w: 1536, h: 864, dpr: 1.25, label: '1920×1080 al 125%' },
  s150: { w: 1280, h: 720, dpr: 1.5, label: '1920×1080 al 150%' },
};
const DEFAULT_SIZES = ['small', 'mid', 'big', 'hidpi']; // le altre solo se chieste con --sizes
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- argomenti
function parseArgs(argv) {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  const o = { out: path.join(ROOT, '.review', `tour-${stamp}`), langs: ['it', 'en'], sizes: [...DEFAULT_SIZES], only: null, port: 47900, root: ROOT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--out') o.out = path.resolve(next());
    else if (a === '--langs') o.langs = next().split(',').filter(Boolean);
    else if (a === '--sizes') o.sizes = next().split(',').filter(Boolean);
    else if (a === '--only') o.only = next().split(',').filter(Boolean);
    else if (a === '--port') o.port = Number(next());
    else if (a === '--root') o.root = path.resolve(next());
    else if (a === '--day') o.day = true;
    else if (a === '--plain') o.plain = true;
    else if (a === '--keep') o.keep = true;
    else if (a === '--list') o.list = true;
    else if (a === '--verbose') o.verbose = true;
    else throw new Error('argomento sconosciuto: ' + a);
  }
  if (!Number.isInteger(o.port) || o.port < 1024 || o.port > 65000) throw new Error('--port: numero di porta non valido');
  if (o.port === 47800) throw new Error('--port: 47800 è la porta del Platypus vero, non si usa per il giro');
  for (const s of o.sizes) if (!SIZES[s]) throw new Error('--sizes: dimensione sconosciuta ' + s);
  for (const l of o.langs) if (!['it', 'en'].includes(l)) throw new Error('--langs: lingua sconosciuta ' + l);
  return o;
}

function pick(only) {
  if (!only) return STATES;
  return STATES.filter(s => only.some(x => s.name === x || s.name.startsWith(x + '-') || s.name.startsWith(x)));
}

// ---------------------------------------------------------------- avvio isolato
function portFree(port) {
  return new Promise(res => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); res(false); });
    s.on('error', () => res(true));
    s.setTimeout(1000, () => { s.destroy(); res(true); });
  });
}

function isolatedEnv(home, dataDir, port) {
  const env = {};
  // niente variabili PLATYPUS_* ereditate (es. PLATYPUS_CLAUDE_DIRS verso cartelle vere)
  for (const [k, v] of Object.entries(process.env)) if (!/^PLATYPUS_/.test(k) && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
  Object.assign(env, {
    PLATYPUS_PORT: String(port), PLATYPUS_DATA_DIR: dataDir, PLATYPUS_NO_WSL: '1',
    USERPROFILE: home, HOME: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'),
  });
  for (const d of [env.APPDATA, env.LOCALAPPDATA, path.join(env.CLAUDE_CONFIG_DIR, 'projects'), env.XDG_CONFIG_HOME]) fs.mkdirSync(d, { recursive: true });
  return env;
}

// finestra sempre uguale, niente domanda sugli hook, niente notifiche, non in primo piano, meteo spento, la lingua scelta
function prepareDataDir(dataDir, lang, day, plain) {
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows: l'Electron appena chiuso tiene i file ancora per un attimo
  fs.mkdirSync(path.join(dataDir, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'electron', 'config.json'), JSON.stringify({ pin: false, bounds: { x: 40, y: 40, width: 1280, height: 760 }, askedHooks: true, notify: false, showCowork: true }));
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ lang, weatherCity: '', energySaving: 'off', ...(day ? { nightAuto: false } : {}), ...(plain ? { outfits: false } : {}) }, null, 2));
}

// una sessione di Claude Code finita tre ore fa, per l'archivio e il replay (solo nella casa temporanea)
function archiveFixture(claudeDir) {
  const sid = 'tour-archive-0001', cwd = 'C:/Progetti/fatture'; // percorso finto, come quelli della demo
  const dir = path.join(claudeDir, 'projects', 'tour-archive');
  fs.mkdirSync(dir, { recursive: true });
  const T = Date.now() - 3 * 3600e3, at = k => new Date(T + k * 20000).toISOString();
  const L = [{ type: 'user', timestamp: at(0), sessionId: sid, cwd, entrypoint: 'cli', message: { role: 'user', content: 'Sistema i test del modulo fatture' } }];
  const tools = [['Read', { file_path: path.join(cwd, 'src', 'fatture.js') }], ['Grep', { pattern: 'calcolaIva' }], ['Edit', { file_path: path.join(cwd, 'src', 'fatture.js'), old_string: 'a', new_string: 'b' }], ['Bash', { command: 'npm test' }], ['Read', { file_path: path.join(cwd, 'test', 'fatture.test.js') }], ['Edit', { file_path: path.join(cwd, 'test', 'fatture.test.js'), old_string: 'x', new_string: 'y' }], ['Bash', { command: 'npm test' }]];
  tools.forEach(([name, input], i) => {
    L.push({ type: 'assistant', timestamp: at(1 + i * 2), sessionId: sid, cwd, entrypoint: 'cli', message: { id: 'm' + i, role: 'assistant', content: [{ type: 'tool_use', id: 't' + i, name, input }], usage: { input_tokens: 1000, output_tokens: 200 } } });
    L.push({ type: 'user', timestamp: at(2 + i * 2), sessionId: sid, cwd, entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't' + i, content: 'ok' }] } });
  });
  L.push({ type: 'assistant', timestamp: at(20), sessionId: sid, cwd, entrypoint: 'cli', message: { id: 'mz', role: 'assistant', content: [{ type: 'text', text: 'I test passano.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } } });
  const file = path.join(dir, sid + '.jsonl');
  fs.writeFileSync(file, L.map(x => JSON.stringify(x)).join('\n') + '\n');
  const old = new Date(T + 21 * 20000); fs.utimesSync(file, old, old);
}

function killTree(pid) {
  // solo il processo avviato qui e i suoi figli diretti (Electron: GPU, pagina), a partire dal suo PID
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch {} } }
}

// ---------------------------------------------------------------- protocollo DevTools
async function cdpConnect(cdpPort) {
  let target = null;
  for (let k = 0; k < 120 && !target; k++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      target = list.find(t => t.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\/(\?.*)?$/.test(t.url));
    } catch {}
    if (!target) await sleep(500);
  }
  if (!target) throw new Error('la pagina dell\'ufficio non è comparsa nel protocollo DevTools');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('DevTools: connessione non riuscita')); });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); }
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; waiting.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  return { send, close: () => ws.close(), url: target.url };
}

// valuta un'espressione nella pagina (anche async), restituisce il valore
async function evalJs(cdp, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error('nella pagina: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
  return r.result.value;
}
async function waitJs(cdp, expr, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    try { if (await evalJs(cdp, expr)) return true; } catch {}
    if (Date.now() > end) throw new Error('tempo scaduto aspettando ' + (what || expr));
    await sleep(250);
  }
}

async function setSize(cdp, sz) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: sz.w, height: sz.h, deviceScaleFactor: sz.dpr, mobile: false, screenWidth: sz.w, screenHeight: sz.h });
}

// ---------------------------------------------------------------- un avvio per lingua
async function runLang(lang, states, o, shots) {
  if (!(await portFree(o.port))) throw new Error(`la porta ${o.port} è occupata: c'è ancora un Platypus di prova aperto?`);
  const cdpPort = o.port + 100;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-tour-'));
  const dataDir = path.join(ROOT, '.platypus-dev', `tour-${o.port}`);
  prepareDataDir(dataDir, lang, o.day, o.plain);
  const env = isolatedEnv(home, dataDir, o.port);
  archiveFixture(env.CLAUDE_CONFIG_DIR);
  const electron = require(path.join(ROOT, 'node_modules', 'electron'));
  fs.mkdirSync(o.out, { recursive: true });
  const log = fs.openSync(path.join(o.out, `electron-${lang}.log`), 'w');
  const child = spawn(electron, [`--remote-debugging-port=${cdpPort}`, '--remote-allow-origins=http://127.0.0.1', o.root, '--demo'], { cwd: o.root, env, stdio: ['ignore', log, log], detached: process.platform !== 'win32' });
  const stop = () => killTree(child.pid);
  process.on('exit', stop);
  let cdp = null;
  try {
    cdp = await cdpConnect(cdpPort);
    const base = `http://127.0.0.1:${o.port}/`;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    // il giro guidato del primo avvio (2.17, V5) coprirebbe ogni foto: lo si segna come già visto, anche dopo ogni ricarica
    const SEEN = "try { localStorage.setItem('ao.tourSeen', 'true'); } catch {}";
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: SEEN });
    await evalJs(cdp, SEEN + "; window.guideStop && guideStop(); true");
    // la demo deve avere i suoi piani prima di cominciare
    await waitJs(cdp, 'typeof sessions === "function" && sessions().length >= 3', 60000, 'le sessioni della demo');
    await evalJs(cdp, PRELUDE);
    await sleep(2000);
    const ctx = { cdp, base, lang, o, sleep, evalJs: e => evalJs(cdp, e), waitJs: (e, ms, w) => waitJs(cdp, e, ms, w),
      navigate: async q => { // un secondo tentativo se la pagina non torna (capita di rado, a demo molto carica)
        for (let k = 0; ; k++) { await cdp.send('Page.navigate', { url: base + (q || '') }); await sleep(800); try { await waitJs(cdp, 'typeof sessions === "function" && sessions().length >= 3', 20000, 'la pagina ricaricata'); break; } catch (e) { if (k) throw e; } }
        await sleep(1500); } };
    for (const st of states) {
      const t0 = Date.now();
      let err = null;
      try {
        if (st.wait) await sleep(st.wait);
        if (st.before) await st.before(ctx);
        if (st.js) {
          const v = await evalJs(cdp, st.js);
          // la pagina ha preparato un hook finto (tour-states.js, permJs): al motore lo manda il giro, su TLS e con la chiave
          // degli hook della cartella dei dati di prova (SEC-HOOK-1), come farebbe il comando installato
          // (il modulo si ricarica: tiene in memoria la chiave letta, e ogni lingua ha una cartella dei dati nuova, R22-TOOLS-3)
          const secret = path.join(ROOT, 'src', 'core', 'secret.js');
          delete require.cache[secret];
          if (typeof v === 'string' && v.startsWith('{"session_id"')) await require(secret).postHook(o.port, '/platypus-hook', v, dataDir);
        }
        if (st.until) await waitJs(cdp, st.until, st.timeout || 15000, st.name);
        await sleep(st.settle ?? 1200);
      } catch (e) { err = e.message; }
      const sizes = st.sizes ? st.sizes.filter(s => o.sizes.includes(s) || st.forceSizes) : o.sizes;
      for (const sn of sizes) {
        const sz = st.size ? { ...st.size, dpr: SIZES[sn] ? SIZES[sn].dpr : 1 } : SIZES[sn];
        try {
          await setSize(cdp, sz);
          await sleep(st.resizeSettle ?? 700);
          if (st.afterResize) await evalJs(cdp, st.afterResize);
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          const file = `${st.name}__${sn}__${lang}.png`;
          fs.writeFileSync(path.join(o.out, file), Buffer.from(shot.data, 'base64'));
          shots.push({ state: st.name, group: st.group, what: st.what, size: sn, lang, file, error: err });
          if (o.verbose) console.log(`[tour] ${file}${err ? '  (' + err + ')' : ''}`);
        } catch (e) {
          shots.push({ state: st.name, group: st.group, what: st.what, size: sn, lang, file: null, error: (err ? err + '; ' : '') + e.message });
        }
      }
      try { await cdp.send('Emulation.clearDeviceMetricsOverride'); } catch {}
      try { if (st.after) await st.after(ctx); else if (st.close) await evalJs(cdp, st.close); } catch (e) { if (o.verbose) console.log(`[tour] ${st.name}: chiusura non riuscita: ${e.message}`); }
      if (!o.verbose) process.stdout.write(err ? 'x' : '.');
      else console.log(`[tour] ${st.name} ${lang}: ${Date.now() - t0} ms${err ? ' — ' + err : ''}`);
    }
    if (!o.verbose) process.stdout.write('\n');
  } finally {
    try { if (cdp) cdp.close(); } catch {}
    stop();
    process.removeListener('exit', stop);
    fs.closeSync(log);
    for (let k = 0; k < 20 && !(await portFree(o.port)); k++) await sleep(500);
    try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
    if (!o.keep) try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}

// ---------------------------------------------------------------- foglio dei provini
function contactSheet(o, shots, states) {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
  const groups = [...new Set(states.map(s => s.group))];
  const L = [];
  L.push('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Platypus tour</title>');
  L.push('<style>body{background:#14121c;color:#e8e4d8;font:14px/1.4 system-ui,sans-serif;margin:16px}h1{font-size:20px}h2{font-size:16px;margin:28px 0 8px;border-bottom:1px solid #444}h3{font-size:14px;margin:16px 0 4px}'
    + '.row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-start}figure{margin:0;background:#1f1c2a;padding:6px;border-radius:4px}figure img{display:block;max-width:300px;max-height:240px;image-rendering:pixelated;cursor:zoom-in}'
    + 'figcaption{font-size:11px;color:#aaa;margin-top:4px}.err{color:#ff8a7a}nav a{color:#9fd0ff;margin-right:10px}a{color:#9fd0ff}'
    + '#big{position:fixed;inset:0;background:rgba(0,0,0,.9);display:none;align-items:center;justify-content:center;z-index:9}#big img{max-width:96vw;max-height:94vh;image-rendering:pixelated}</style></head><body>');
  L.push(`<h1>Platypus tour · ${esc(path.basename(o.out))}</h1><p>${shots.filter(s => s.file).length} shots · languages ${esc(o.langs.join(', '))} · sizes ${esc(o.sizes.map(s => SIZES[s].label).join(', '))}. Click a shot to enlarge.</p>`);
  L.push('<nav>' + groups.map(g => `<a href="#g-${esc(g)}">${esc(g)}</a>`).join('') + '</nav>');
  for (const g of groups) {
    L.push(`<h2 id="g-${esc(g)}">${esc(g)}</h2>`);
    for (const st of states.filter(s => s.group === g)) {
      const mine = shots.filter(s => s.state === st.name);
      if (!mine.length) continue;
      L.push(`<h3>${esc(st.name)} <small style="color:#999">— ${esc(st.what)}</small></h3><div class="row">`);
      for (const s of mine) {
        const cap = `${esc(s.lang)} · ${esc(SIZES[s.size] ? SIZES[s.size].label : s.size)}${s.error ? ` · <span class="err">${esc(s.error)}</span>` : ''}`;
        L.push(s.file ? `<figure><a href="${esc(s.file)}"><img loading="lazy" src="${esc(s.file)}" alt="${esc(s.state + ' ' + s.size + ' ' + s.lang)}"></a><figcaption>${cap}</figcaption></figure>` : `<figure><figcaption>${cap}</figcaption></figure>`);
      }
      L.push('</div>');
    }
  }
  L.push('<div id="big"><img alt=""></div><script>document.addEventListener("click",e=>{const b=document.getElementById("big");if(e.target.closest("#big")){b.style.display="none";e.preventDefault();return}const a=e.target.closest("figure a");if(a){e.preventDefault();b.querySelector("img").src=a.getAttribute("href");b.style.display="flex"}})</script>');
  L.push('</body></html>');
  fs.writeFileSync(path.join(o.out, 'index.html'), L.join('\n'));
  fs.writeFileSync(path.join(o.out, 'shots.json'), JSON.stringify(shots, null, 1));
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const states = pick(o.only);
  if (o.list) { for (const s of STATES) console.log(`${s.name.padEnd(28)} ${s.group.padEnd(12)} ${s.what}`); return; }
  if (!states.length) throw new Error('--only: nessuno stato corrisponde');
  const shots = [];
  for (const lang of o.langs) {
    console.log(`[tour] ${lang}: ${states.length} stati × ${o.sizes.length} dimensioni`);
    await runLang(lang, states, o, shots);
  }
  contactSheet(o, shots, states);
  const bad = shots.filter(s => s.error);
  console.log(`[tour] ${shots.filter(s => s.file).length} foto in ${o.out}${bad.length ? `, ${bad.length} con un problema (vedi index.html)` : ''}`);
  console.log(`[tour] provini: ${path.join(o.out, 'index.html')}`);
}

if (require.main === module) main().catch(e => { console.error('[tour] ' + (e && e.message || e)); process.exit(1); });
module.exports = { SIZES, parseArgs };
