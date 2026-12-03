'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// batteria (P5 di docs/plans/2.16-performance.md): sempre { battery: true | false | null }, null se non si sa
const power = p => ({ battery: p && typeof p.battery === 'boolean' ? p.battery : null });

contextBridge.exposeInMainWorld('officeApp', {
  minimize: () => ipcRenderer.send('office:minimize'),
  close: () => ipcRenderer.send('office:close'),
  toggleMaximize: () => ipcRenderer.invoke('office:toggleMaximize'),
  isMaximized: () => ipcRenderer.invoke('office:isMaximized'),
  onMaximized: cb => ipcRenderer.on('office:maximized', (_e, on) => cb(!!on)),
  togglePin: () => ipcRenderer.invoke('office:togglePin'),
  getPin: () => ipcRenderer.invoke('office:getPin'),
  setCounts: c => ipcRenderer.send('office:counts', c),
  setWidget: on => ipcRenderer.send('office:setWidget', !!on),
  onGoto: cb => ipcRenderer.on('office:goto', (_e, sid) => cb(sid)),
  getPower: () => ipcRenderer.invoke('office:getPower').then(power, () => power(null)),
  onPower: cb => ipcRenderer.on('office:power', (_e, p) => cb(power(p))),
  // una sessione nuova per l'API del motore, quando quella della pagina non vale più (renderer/session.js)
  session: () => ipcRenderer.invoke('office:session').then(s => String(s || ''), () => ''),
});
