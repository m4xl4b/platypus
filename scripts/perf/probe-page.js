'use strict';
// Sonda della pagina per il harness di prestazioni (piano 2.16, P1). La inietta probe-main.js prima degli script
// dell'ufficio (Page.addScriptToEvaluateOnNewDocument), quindi solo quando gira il harness: nell'uso normale non c'è.
//   - Math.random con un seme fisso (stessa sequenza a ogni giro);
//   - requestAnimationFrame avvolto: fotogrammi al secondo e millisecondi di script per fotogramma;
//   - EventSource avvolto: byte e messaggi SSE ricevuti dalla pagina;
//   - i long task e il primo disegno utile (il primo fotogramma dopo il primo stato arrivato dal motore).

function pagePerfProbe(seed) {
  if (window.__perf) return;
  const P = window.__perf = {
    frames: [], cur: 0, curT: -1, sseBytes: 0, sseMsgs: 0, longN: 0, longMs: 0,
    firstMsgAt: null, firstPaintAt: null,
  };
  if (seed != null) { // mulberry32
    let a = seed >>> 0;
    Math.random = function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function (cb) {
    return raf(t => {
      const s = performance.now();
      try { cb(t); } finally {
        const end = performance.now();
        if (t !== P.curT) { if (P.curT >= 0) P.frames.push(P.cur); P.curT = t; P.cur = 0; }
        P.cur += end - s;
        if (P.firstMsgAt != null && P.firstPaintAt == null) P.firstPaintAt = end;
      }
    });
  };
  const enc = new TextEncoder();
  const count = ev => {
    P.sseMsgs++;
    P.sseBytes += enc.encode(ev.data || '').length + 8; // "data: " e la riga vuota
    if (P.firstMsgAt == null && ev.type === 'message') P.firstMsgAt = performance.now();
  };
  const ES = window.EventSource;
  window.EventSource = class extends ES {
    constructor(url, opts) {
      super(url, opts);
      // registrati per primi: arrivano prima dell'onmessage della pagina
      this.addEventListener('message', count);
      this.addEventListener('replay', count);
      this.addEventListener('patch', count); // le differenze dello stato (P4 #3)
    }
  };
  try {
    new PerformanceObserver(list => { for (const e of list.getEntries()) { P.longN++; P.longMs += e.duration; } }).observe({ type: 'longtask', buffered: true });
  } catch {}
  // il harness legge e azzera i contatori
  P.take = () => {
    if (P.curT >= 0) { P.frames.push(P.cur); P.curT = -1; P.cur = 0; }
    const out = {
      now: performance.now(), timeOrigin: performance.timeOrigin, frames: P.frames,
      sseBytes: P.sseBytes, sseMsgs: P.sseMsgs, longN: P.longN, longMs: P.longMs,
      firstMsgAt: P.firstMsgAt, firstPaintAt: P.firstPaintAt, visibility: document.visibilityState,
      dom: document.getElementsByTagName('*').length,
    };
    P.frames = []; P.sseBytes = 0; P.sseMsgs = 0; P.longN = 0; P.longMs = 0;
    return out;
  };
}

// il sorgente da iniettare, con il seme (null = Math.random normale)
function source(seed) { return '(' + pagePerfProbe.toString() + ')(' + JSON.stringify(seed == null ? null : Number(seed)) + ');'; }

module.exports = { source, pagePerfProbe };
