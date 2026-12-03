'use strict';
// Dove può andare la finestra dell'ufficio: le sue pagine restano dentro, i link esterni si aprono nel browser
// solo se sono http(s). Mai file:, smb:, protocolli registrati da altre app (ms-*, vscode:, ...) e simili,
// che shell.openExternal lancerebbe senza chiedere nulla.

function parse(u) { try { return new URL(String(u)); } catch { return null; } }

// una pagina dell'ufficio stesso (il server locale sulla sua porta)
function isOwnUrl(u, port) {
  const x = parse(u);
  return !!x && x.protocol === 'http:' && (x.hostname === '127.0.0.1' || x.hostname === 'localhost') && Number(x.port) === Number(port);
}

// un indirizzo che si può passare a shell.openExternal
function isExternalUrl(u) {
  const x = parse(u);
  return !!x && (x.protocol === 'https:' || x.protocol === 'http:') && !!x.hostname && !x.username && !x.password;
}

// un messaggio IPC viene davvero dalla pagina dell'ufficio nella nostra finestra? Il mittente è la sua webContents e il
// riquadro che manda è una pagina dell'ufficio: un iframe o una pagina d'altri non usa i comandi del guscio (SEC-SHELL-2)
function fromOffice(e, win, port) {
  const frame = e && e.senderFrame;
  return !!(win && e && e.sender === win.webContents && frame && isOwnUrl(frame.url, port));
}

module.exports = { isOwnUrl, isExternalUrl, fromOffice };
