// Le differenze tra due stati dell'ufficio, scritte una volta sola: il motore le calcola per lo stream /events
// (src/core/index.js) e la pagina le applica (renderer/game.js, che riceve questo file da /state-patch.js).
// Funziona sia con require (Node) sia come script nella pagina (window.PlatypusPatch).
//
// Perché: lo stato intero è ~40 KB e cambia più volte al secondo, ma di solito cambiano pochi campi di pochi agenti.
// Una differenza è un oggetto con al massimo queste chiavi:
//   s  { chiave: valore }   valori nuovi o cambiati, da mettere così come sono
//   d  { chiave: diff }     oggetti o liste cambiati dentro: si scende
//   r  [chiave]             chiavi tolte
//   i  [id]                 solo per le liste di oggetti con un id (piani, sottoagenti, permessi): il nuovo ordine
// Le liste senza id (messaggi, passi, registro) si rimandano intere quando cambiano.
// apply non tocca lo stato di prima: rifà solo gli oggetti sul percorso di un cambiamento, il resto resta lo stesso.
// Le chiavi vengono anche dai dati (es. i tipi di agente in costByType): "__proto__" o "constructor" sono chiavi come le
// altre, sempre proprie dell'oggetto, mai il suo prototipo.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlatypusPatch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // una chiave messa come proprietà propria, anche "__proto__"
  function put(o, k, v) { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); return o; }
  const bag = () => Object.create(null); // contenitore delle differenze: nessuna chiave ereditata
  // una lista di oggetti tutti con un id diverso (stringa o numero; 5 e "5" contano come lo stesso, quindi no):
  // si confronta elemento per elemento
  function keyed(a) {
    if (!Array.isArray(a) || !a.length) return false;
    const seen = new Set();
    for (const x of a) {
      if (!isObj(x) || (typeof x.id !== 'string' && typeof x.id !== 'number') || seen.has(String(x.id))) return false;
      seen.add(String(x.id));
    }
    return true;
  }
  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

  // la differenza da a a b, o null se sono uguali
  function diff(a, b) {
    if (isObj(a) && isObj(b)) {
      const out = {};
      for (const k of Object.keys(b)) {
        if (!own(a, k)) { put(out.s || (out.s = bag()), k, b[k]); continue; }
        const sub = child(a[k], b[k]);
        if (sub === undefined) continue;
        if (sub.set) put(out.s || (out.s = bag()), k, b[k]);
        else put(out.d || (out.d = bag()), k, sub.d);
      }
      for (const k of Object.keys(a)) if (!own(b, k)) (out.r || (out.r = [])).push(k);
      return out.s || out.d || out.r ? out : null;
    }
    if (keyed(a) && keyed(b)) {
      const old = new Map(a.map(x => [x.id, x]));
      const out = {};
      const ids = b.map(x => x.id);
      if (ids.length !== a.length || ids.some((id, n) => a[n].id !== id)) out.i = ids;
      for (const x of b) {
        if (!old.has(x.id)) { put(out.s || (out.s = bag()), x.id, x); continue; }
        const sub = diff(old.get(x.id), x);
        if (sub) put(out.d || (out.d = bag()), x.id, sub);
      }
      if (out.s && !out.i) out.i = ids;
      return out.s || out.d || out.i ? out : null;
    }
    return same(a, b) ? null : { set: true };
  }
  // per una chiave: undefined se uguale, { set } se va rimandata intera, { d } se si scende
  function child(a, b) {
    if ((isObj(a) && isObj(b)) || (keyed(a) && keyed(b))) {
      const d = diff(a, b);
      return d ? { d } : undefined;
    }
    return same(a, b) ? undefined : { set: true };
  }

  // lo stato nuovo, da quello di prima e dalla differenza
  function apply(a, p) {
    if (!p) return a;
    if (Array.isArray(a) || p.i) {
      const old = new Map((Array.isArray(a) ? a : []).map(x => [x.id, x]));
      const ids = p.i || (Array.isArray(a) ? a.map(x => x.id) : []);
      return ids.map(id => {
        if (p.s && own(p.s, id)) return p.s[id];
        const x = old.get(id);
        return p.d && own(p.d, id) ? apply(x, p.d[id]) : x;
      });
    }
    const out = {};
    if (isObj(a)) for (const k of Object.keys(a)) put(out, k, a[k]);
    if (p.r) for (const k of p.r) delete out[k];
    if (p.s) for (const k of Object.keys(p.s)) put(out, k, p.s[k]);
    if (p.d) for (const k of Object.keys(p.d)) put(out, k, apply(isObj(a) && own(a, k) ? a[k] : undefined, p.d[k]));
    return out;
  }

  return { diff, apply };
});
