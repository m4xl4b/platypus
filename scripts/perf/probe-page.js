'use strict';
// Sonda della pagina per il harness di prestazioni (piano 2.16, P1). La inietta probe-main.js prima degli script
// dell'ufficio (Page.addScriptToEvaluateOnNewDocument), quindi solo quando gira il harness: nell'uso normale non c'è.
//   - Math.random con un seme fisso (stessa sequenza a ogni giro);
//   - requestAnimationFrame avvolto: i giri del ciclo al secondo, i fotogrammi davvero disegnati (quelli in cui la pagina
//     ha pulito una tela con clearRect) e i millisecondi di script per fotogramma disegnato;
//   - EventSource avvolto: byte e messaggi SSE ricevuti dalla pagina;
//   - i long task e il primo disegno utile (il primo fotogramma dopo il primo stato arrivato dal motore).

function pagePerfProbe(seed) {
  if (window.__perf) return;
  const P = window.__perf = {
    frames: [], ticks: 0, cur: 0, curT: -1, drew: false, lateRaf: 0, rafAsked: null, sseBytes: 0, sseMsgs: 0, longN: 0, longMs: 0,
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
  // un fotogramma chiesto e non arrivato entro 250 ms: la finestra è coperta (Chromium smette di darli) o i fotogrammi
  // sono lenti. Dopo P4 #11 la pagina chiede fotogrammi solo quando deve disegnare, quindi i giri al secondo non lo dicono più
  const LATE_MS = 250;
  window.requestAnimationFrame = function (cb) {
    if (P.rafAsked == null) P.rafAsked = performance.now();
    return raf(t => {
      if (P.rafAsked != null && performance.now() - P.rafAsked > LATE_MS) P.lateRaf++;
      P.rafAsked = null;
      // un giro nuovo comincia prima delle callback: quello che disegnano conta per questo giro
      if (t !== P.curT) { close(); P.curT = t; P.cur = 0; P.drew = false; }
      const s = performance.now();
      try { cb(t); } finally {
        const end = performance.now();
        P.cur += end - s;
        if (P.firstMsgAt != null && P.firstPaintAt == null) P.firstPaintAt = end;
      }
    });
  };
  // un giro del ciclo finisce: conta sempre, è un fotogramma solo se qualcosa è stato ridisegnato
  function close() { if (P.curT < 0) return; P.ticks++; if (P.drew) P.frames.push(P.cur); }
  try {
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...a) { P.drew = true; return clear.apply(this, a); };
  } catch {}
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
    close(); P.curT = -1; P.cur = 0; P.drew = false;
    // un fotogramma chiesto da più di 250 ms e ancora non arrivato conta adesso (una finestra coperta non lo darà mai)
    const now = performance.now();
    if (P.rafAsked != null && now - P.rafAsked > LATE_MS) { P.lateRaf++; P.rafAsked = now; }
    const out = {
      now: performance.now(), timeOrigin: performance.timeOrigin, frames: P.frames, ticks: P.ticks, lateRaf: P.lateRaf,
      sseBytes: P.sseBytes, sseMsgs: P.sseMsgs, longN: P.longN, longMs: P.longMs,
      firstMsgAt: P.firstMsgAt, firstPaintAt: P.firstPaintAt, visibility: document.visibilityState,
      dom: document.getElementsByTagName('*').length,
    };
    P.frames = []; P.ticks = 0; P.lateRaf = 0; P.sseBytes = 0; P.sseMsgs = 0; P.longN = 0; P.longMs = 0;
    return out;
  };
}

// il sorgente da iniettare, con il seme (null = Math.random normale)
function source(seed) { return '(' + pagePerfProbe.toString() + ')(' + JSON.stringify(seed == null ? null : Number(seed)) + ');'; }

module.exports = { source, pagePerfProbe };
