'use strict';
// Imposta icona e informazioni di versione dell'eseguibile Windows senza bisogno di Wine
// (usato quando si compila da Linux/macOS; su Windows funziona lo stesso).
const fs = require('fs');
const path = require('path');

// Gli strumenti di build stanno in tools/build, con il loro package-lock.json (SEC-SUPPLY-2: npm run dist:tools fa
// npm ci lì). Sono pacchetti ESM: si caricano dal file che il loro package.json indica. Se lì non ci sono si prova
// con quelli installati accanto al progetto, come prima della 2.18.
async function buildTool(name) {
  const dir = path.join(__dirname, '..', 'tools', 'build', 'node_modules', name);
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const dot = pkg.exports && (typeof pkg.exports === 'string' ? pkg.exports : pkg.exports['.']);
    const entry = (dot && (typeof dot === 'string' ? dot : dot.import || dot.default)) || pkg.module || pkg.main || 'index.js';
    return await import(require('url').pathToFileURL(path.join(dir, entry)).href);
  } catch { return import(name); }
}
exports.buildTool = buildTool;

exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  let ResEdit, PE;
  try { ResEdit = await buildTool('resedit'); PE = await buildTool('pe-library'); }
  catch { console.warn('  • resedit non installato: icona dell\'exe non impostata (npm run dist:tools)'); return; }
  const exePath = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  const exe = PE.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(exe);

  const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.ico')));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const target = groups[0] || { id: 1, lang: 1033 };
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, target.id, target.lang, ico.icons.map(i => i.data));

  const version = ctx.packager.appInfo.version;
  const [a, b, c] = version.split('.').map(n => parseInt(n, 10) || 0);
  const vis = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  const vi = vis[0] || ResEdit.Resource.VersionInfo.createEmpty();
  const lang = { lang: 1033, codepage: 1200 };
  vi.setFileVersion(a, b, c, 0, 1033);
  vi.setProductVersion(a, b, c, 0, 1033);
  vi.setStringValues(lang, {
    FileDescription: 'Platypus',
    ProductName: 'Platypus',
    CompanyName: 'Platypus',
    OriginalFilename: path.basename(exePath),
    InternalName: 'Platypus',
    LegalCopyright: '',
    FileVersion: version,
    ProductVersion: version,
  });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log('  • icona e versione impostate su', path.basename(exePath));
};
