#!/usr/bin/env node
'use strict';
// Prove della batteria nelle due shell (P5 di docs/plans/2.16-performance.md, docs/plans/2.16-energy-contract.md):
// Electron (src/preload.js, src/main.js) e Tauri (shells/tauri/src-tauri) danno alla pagina lo stesso window.officeApp,
// con getPower() → { battery: true | false | null }; solo Electron ha anche onPower (Tauri: la pagina richiede ogni 60 s).
// Senza avviare le shell: si leggono i sorgenti, e gli script della pagina girano in una vm con un IPC finto.
// È asincrona (le promesse di getPower): da smoke-test.js va chiamata con await. Si può lanciare anche da sola.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const TAURI = path.join(ROOT, 'shells', 'tauri', 'src-tauri');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

// lo script d'inizio di Tauri è una stringa di format!(): {{ }} → { }, e {origin} → l'origine in JSON
function tauriInitScript(rs, origin) {
  const m = rs.match(/fn init_script\(origin: &str\) -> String \{\s*format!\(\s*r#"([\s\S]*?)"#/);
  if (!m) return null;
  return m[1].replace(/\{origin\}/g, JSON.stringify(origin)).replace(/\{\{/g, '{').replace(/\}\}/g, '}');
}

// gli elementi di una lista Rust tra due segni: "a", "b" oppure office::a, office::b
const rustList = (src, start, end) => {
  const i = src.indexOf(start); if (i < 0) return [];
  const body = src.slice(i + start.length, src.indexOf(end, i + start.length));
  return [...body.matchAll(/(?:"(\w+)"|office::(\w+))/g)].map(m => m[1] || m[2]);
};

async function run(ok) {
  console.log('batteria nelle shell (Electron e Tauri)');
  const preload = read(ROOT, 'src', 'preload.js');
  const main = read(ROOT, 'src', 'main.js');
  const office = read(TAURI, 'src', 'office.rs');
  const mainRs = read(TAURI, 'src', 'main.rs');
  const buildRs = read(TAURI, 'build.rs');

  // ---- Electron: le chiamate della pagina hanno tutte il loro gestore in main.js
  const used = [...preload.matchAll(/ipcRenderer\.(invoke|send|on)\('(office:\w+)'/g)].map(m => ({ how: m[1], ch: m[2] }));
  // (dalla 2.18 i gestori passano da handleOffice/onOffice, che controllano il mittente: SEC-SHELL-2)
  const missing = used.filter(u => u.how === 'invoke' ? !main.includes(`handleOffice('${u.ch}'`)
    : u.how === 'send' ? !main.includes(`onOffice('${u.ch}'`)
      : !main.includes(`webContents.send('${u.ch}'`));
  ok(used.length >= 10 && missing.length === 0, `Electron: ogni canale del preload ha il suo gestore in main.js${missing.length ? ' (mancano: ' + missing.map(u => u.ch).join(', ') + ')' : ''}`);
  ok(/handleOffice\('office:getPower'/.test(main) && /powerMonitor\.isOnBatteryPower\(\)/.test(main),
    'Electron: office:getPower risponde con powerMonitor.isOnBatteryPower()');
  ok(/powerMonitor\.on\('on-battery', \(\) => sendPower\(true\)\)/.test(main) && /powerMonitor\.on\('on-ac', \(\) => sendPower\(false\)\)/.test(main)
    && /webContents\.send\('office:power', \{ battery \}\)/.test(main),
  'Electron: on-battery e on-ac arrivano alla pagina come office:power');
  ok(/if \(!app\.isReady\(\)\) return \{ battery: null \}/.test(main), 'Electron: prima che l\'app sia pronta la batteria è null (non si sa)');

  // il preload in una vm, con un electron finto: getPower e onPower danno sempre { battery: true | false | null }
  let api = null, answer = null; const listeners = {};
  const fakeElectron = {
    contextBridge: { exposeInMainWorld: (name, obj) => { if (name === 'officeApp') api = obj; } },
    ipcRenderer: {
      invoke: ch => ch === 'office:getPower' ? (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)) : Promise.resolve(null),
      send: () => {},
      on: (ch, f) => { (listeners[ch] = listeners[ch] || []).push(f); },
    },
  };
  vm.runInNewContext(preload, { require: m => m === 'electron' ? fakeElectron : null });
  ok(api && typeof api.getPower === 'function' && typeof api.onPower === 'function', 'Electron: il preload espone getPower e onPower');
  if (api) {
    const got = [];
    for (const a of [{ battery: true }, { battery: false }, { battery: null }, { battery: 'sì' }, undefined, new Error('ipc')]) { answer = a; got.push((await api.getPower()).battery); }
    ok(JSON.stringify(got) === JSON.stringify([true, false, null, null, null, null]), `Electron: getPower dà true, false o null, anche con risposte strane o un errore (${JSON.stringify(got)})`);
    const seen = [];
    api.onPower(p => seen.push(p.battery));
    for (const p of [{ battery: true }, { battery: false }, { battery: 1 }, null]) (listeners['office:power'] || []).forEach(f => f({}, p));
    ok(JSON.stringify(seen) === JSON.stringify([true, false, null, null]), `Electron: onPower passa { battery } controllato (${JSON.stringify(seen)})`);
  }

  // ---- Tauri: il comando esiste, è registrato e permesso, e lo script d'inizio lo chiama
  const pageCmds = rustList(office, 'const PAGE_COMMANDS: &[&str] = &[', '];');
  const handlers = rustList(mainRs, 'generate_handler![', ']');
  const built = rustList(buildRs, 'const COMMANDS: &[&str] = &[', '];');
  ok(/#\[tauri::command\]\s*pub fn office_power\(\) -> Power/.test(office), 'Tauri: il comando office_power esiste');
  ok(pageCmds.includes('office_power') && handlers.includes('office_power') && built.includes('office_power'),
    'Tauri: office_power è tra i comandi della pagina, nel generate_handler e in build.rs');
  ok(fs.existsSync(path.join(TAURI, 'permissions', 'autogenerated', 'office_power.toml')), 'Tauri: il permesso allow-office-power è generato (permissions/autogenerated)');
  ok(/extern "system"[\s\S]*fn GetSystemPowerStatus\(/.test(office) && /#\[repr\(C\)\][\s\S]*struct SystemPowerStatus/.test(office),
    'Tauri: su Windows la batteria viene da GetSystemPowerStatus (kernel32), senza crate nuovi');

  const js = tauriInitScript(office, 'http://127.0.0.1:1');
  const calls = js ? [...js.matchAll(/call\('(\w+)'/g)].map(m => m[1]) : [];
  const notAllowed = calls.filter(c => !pageCmds.includes(c) || !handlers.includes(c) || !built.includes(c));
  ok(calls.length >= 8 && notAllowed.length === 0, `Tauri: ogni comando chiamato dallo script d'inizio è permesso e registrato${notAllowed.length ? ' (mancano: ' + notAllowed.join(', ') + ')' : ''}`);

  // lo script d'inizio in una vm, con un IPC finto
  let tauriApp = null, reply = null; const invoked = [];
  if (js) {
    const ctx = { location: { origin: 'http://127.0.0.1:1' }, Promise, Object, Number, Math, String };
    ctx.__TAURI_INTERNALS__ = { invoke: (cmd, args) => { invoked.push(cmd); return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply); } };
    vm.createContext(ctx);
    vm.runInContext('var window = globalThis;\n' + js, ctx);
    tauriApp = ctx.officeApp;
    // da un'altra origine niente officeApp
    const other = vm.createContext({ location: { origin: 'http://127.0.0.1:2' }, Promise, Object, Number, Math, String });
    vm.runInContext('var window = globalThis;\n' + js, other);
    ok(other.officeApp === undefined, 'Tauri: da un\'altra origine la pagina non riceve officeApp');
  }
  ok(tauriApp && typeof tauriApp.getPower === 'function' && tauriApp.onPower === undefined, 'Tauri: lo script d\'inizio espone getPower, e niente onPower (la pagina richiede)');
  if (tauriApp) {
    const got = [];
    for (const r of [{ battery: true }, { battery: false }, { battery: null }, { battery: 0 }, null, new Error('no ipc')]) { reply = r; got.push((await tauriApp.getPower()).battery); }
    ok(JSON.stringify(got) === JSON.stringify([true, false, null, null, null, null]) && invoked.includes('office_power'),
      `Tauri: getPower chiama office_power e dà true, false o null (${JSON.stringify(got)})`);
  }

  // ---- le due shell danno la stessa superficie (onPower è facoltativo: Tauri non ha eventi)
  const eKeys = api ? Object.keys(api).sort() : [];
  const tKeys = tauriApp ? Object.keys(tauriApp).sort() : [];
  const onlyE = eKeys.filter(k => !tKeys.includes(k) && k !== 'onPower'), onlyT = tKeys.filter(k => !eKeys.includes(k));
  ok(eKeys.length > 0 && !onlyE.length && !onlyT.length,
    `stesso window.officeApp in Electron e Tauri${onlyE.length || onlyT.length ? ' (solo Electron: ' + onlyE.join(', ') + '; solo Tauri: ' + onlyT.join(', ') + ')' : ''}`);
}

module.exports = { run };
if (require.main === module) {
  const done = require('./test-guard').untilTheEnd('unit-power');
  let bad = 0;
  run((c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }).then(() => { done(); process.exit(bad ? 1 : 0); }, e => { console.error(e); process.exit(1); });
}
