'use strict';
// Collegamenti per aprire Platypus senza terminale:
//  - Windows: icona sul Desktop (il menu Start lo crea l'app al primo avvio)
//  - macOS:   "Platypus.app" in ~/Applications (un piccolo lanciatore)
//  - Linux:   voce nel menu delle applicazioni (~/.local/share/applications)
// Tutti puntano alla cartella del repository: se la sposti, rilancia "npm run shortcut".

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// SEC-CMD-4 (come SEC-CMD-1): i percorsi non entrano nel testo dello script. PowerShell chiude una stringa tra apici
// anche con gli apici tipografici, leciti nel nome di una cartella: i valori passano nell'ambiente e lo script li legge da lì.
const WIN_SCRIPT = [
  '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:PLATYPUS_LNK)',
  '$s.TargetPath = $env:PLATYPUS_LNK_TARGET',
  '$s.Arguments = $env:PLATYPUS_LNK_ARGS',
  '$s.WorkingDirectory = $env:PLATYPUS_LNK_DIR',
  '$s.IconLocation = $env:PLATYPUS_LNK_ICON',
  '$s.Description = "Platypus"',
  '$s.Save()',
].join('; ');
function windowsEnv({ root, electron, lnk }) {
  return { PLATYPUS_LNK: lnk, PLATYPUS_LNK_TARGET: electron, PLATYPUS_LNK_ARGS: '"' + root + '"', PLATYPUS_LNK_DIR: root, PLATYPUS_LNK_ICON: path.join(root, 'build', 'icon.ico') + ',0' };
}

function windows({ root, electron }) {
  const desktop = path.join(os.homedir(), 'Desktop');
  const lnk = path.join(fs.existsSync(desktop) ? desktop : os.homedir(), 'Platypus.lnk');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_SCRIPT], { encoding: 'utf8', env: { ...process.env, ...windowsEnv({ root, electron, lnk }) } });
  if (r.status !== 0) return ['Non sono riuscito a creare il collegamento: ' + (r.stderr || r.error || '').toString().trim()];
  return ['Collegamento creato: ' + lnk, 'Al primo avvio l\'app aggiunge anche la voce nel menu Start (serve alle notifiche di Windows).'];
}

function mac({ root }) {
  const apps = path.join(os.homedir(), 'Applications');
  const app = path.join(apps, 'Platypus.app');
  const contents = path.join(app, 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true });
  const exe = path.join(contents, 'MacOS', 'platypus');
  fs.writeFileSync(exe, `#!/bin/bash
# lanciatore di Platypus (repository: ${root})
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
cd ${JSON.stringify(root)} || exit 1
exec node scripts/launch.js --background
`);
  fs.chmodSync(exe, 0o755);
  // icona: dalla PNG del progetto con gli strumenti di macOS (sips + iconutil), se ci sono
  let icon = false;
  try {
    const set = path.join(os.tmpdir(), 'platypus.iconset');
    fs.rmSync(set, { recursive: true, force: true });
    fs.mkdirSync(set);
    const src = path.join(root, 'build', 'icon.png');
    for (const s of [16, 32, 64, 128, 256, 512]) {
      spawnSync('sips', ['-z', String(s), String(s), src, '--out', path.join(set, `icon_${s}x${s}.png`)]);
      spawnSync('sips', ['-z', String(s * 2), String(s * 2), src, '--out', path.join(set, `icon_${s}x${s}@2x.png`)]);
    }
    icon = spawnSync('iconutil', ['-c', 'icns', set, '-o', path.join(contents, 'Resources', 'icon.icns')]).status === 0;
  } catch {}
  fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Platypus</string>
  <key>CFBundleDisplayName</key><string>Platypus</string>
  <key>CFBundleIdentifier</key><string>com.platypus.launcher</string>
  <key>CFBundleExecutable</key><string>platypus</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${require(path.join(root, 'package.json')).version}</string>
  ${icon ? '<key>CFBundleIconFile</key><string>icon</string>' : ''}
  <key>LSUIElement</key><true/>
</dict></plist>
`);
  return ['Creato ' + app, 'Aprilo dal Finder (Applicazioni dell\'utente) o trascinalo nel Dock.'];
}

function linux({ root }) {
  const dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'platypus.desktop');
  fs.writeFileSync(file, `[Desktop Entry]
Type=Application
Name=Platypus
Comment=Claude Code agents in an 80s pixel-art office
Exec=${JSON.stringify(path.join(root, 'start.sh'))} --background
Path=${root}
Icon=${path.join(root, 'build', 'icon.png')}
Terminal=false
Categories=Development;Utility;
StartupWMClass=Platypus
`);
  fs.chmodSync(file, 0o755);
  spawnSync('update-desktop-database', [dir]);
  return ['Voce aggiunta al menu delle applicazioni: ' + file];
}

function install(opts) {
  if (process.platform === 'win32') return windows(opts);
  if (process.platform === 'darwin') return mac(opts);
  return linux(opts);
}

module.exports = { install, WIN_SCRIPT, windowsEnv };
