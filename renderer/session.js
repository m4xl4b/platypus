// La sessione della pagina (SEC-HTTP-1): senza, l'API del motore risponde 401. Chi apre la pagina (la finestra di
// Electron o di Tauri) la mette nell'indirizzo dopo "#": qui la si legge, la si tiene per questa scheda e la si toglie
// dalla barra. Vale finché il motore resta acceso. Chi apre la pagina nel browser ("Apri nel browser", npm run web)
// passa per il sistema, dove l'indirizzo si può leggere: lì c'è un biglietto (#t=) che vale una volta, e la pagina lo
// cambia con la sessione prima di ogni altra richiesta.
//   apiFetch(url, opts)   come fetch, con la sessione; se il motore la rifiuta se ne chiede una nuova al guscio
//   apiEvents(path, wire) lo stream degli eventi: wire(es) attacca gli ascoltatori a ogni EventSource che si apre
// In una scheda del browser aperta a mano (o rimasta da un avvio precedente) non c'è nessuno a cui chiederla: la
// pagina lo dice e si ferma.
(function () {
  'use strict';
  const KEY = 'platypus.session', OK = /^[0-9a-f]{48}$/;
  let sid = '';
  const keep = s => { sid = s; try { sessionStorage.setItem(KEY, s); } catch {} };
  let starting = null; // il biglietto si sta cambiando con una sessione: le richieste aspettano
  {
    const m = /^#(?:.*&)?s=([0-9a-f]{48})(?:&|$)/.exec(location.hash), t = /^#(?:.*&)?t=([0-9a-f]{48})(?:&|$)/.exec(location.hash);
    if (m || t) { try { history.replaceState(null, '', location.pathname + location.search); } catch {} }
    if (m) {
      keep(m[1]);
    } else if (t) {
      starting = fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: t[1] }) })
        .then(r => (r.status === 200 ? r.json() : null)).then(j => { if (j && OK.test(String(j.session))) keep(String(j.session)); }, () => {})
        .then(() => { starting = null; });
    } else {
      try { const s = sessionStorage.getItem(KEY) || ''; if (OK.test(s)) sid = s; } catch {}
    }
  }

  // una sessione nuova dal guscio (Electron: src/preload.js; Tauri: office.rs); in un browser non c'è
  let renewing = null;
  function renew() {
    const app = window.officeApp;
    if (!app || typeof app.session !== 'function') return Promise.resolve(false);
    if (!renewing) {
      renewing = Promise.resolve().then(() => app.session()).then(s => { if (!OK.test(String(s))) return false; keep(String(s)); return true; }, () => false)
        .finally(() => { renewing = null; });
    }
    return renewing;
  }

  // l'ufficio è chiuso a chiave: un avviso a tutta pagina (il suo aspetto è in style.css e report.css, #locked)
  function locked() {
    if (document.getElementById('locked')) return;
    const tr = typeof window.tr === 'function' ? window.tr : s => s;
    const el = document.createElement('div');
    el.id = 'locked';
    el.setAttribute('role', 'alert');
    const h = document.createElement('h2'), p = document.createElement('p');
    h.textContent = tr('UFFICIO CHIUSO A CHIAVE');
    p.textContent = tr('Questa scheda non ha il permesso di parlare con Platypus. Apri l\'ufficio da Platypus (icona nella barra di sistema → «Apri nel browser») oppure con «npm run web».');
    el.append(h, p);
    (document.body || document.documentElement).appendChild(el);
  }

  const withSession = opts => {
    const o = Object.assign({}, opts);
    o.headers = Object.assign({}, o.headers, { 'X-Platypus-Session': sid });
    return o;
  };
  window.apiFetch = async function apiFetch(url, opts) {
    if (starting) await starting;
    let r = await fetch(url, withSession(opts));
    if (r.status !== 401) return r;
    if (await renew()) { r = await fetch(url, withSession(opts)); if (r.status !== 401) return r; }
    locked();
    throw new Error('session'); // per chi chiama è come un motore che non risponde
  };

  // EventSource riprova da solo quando la connessione cade, ma si ferma del tutto se il motore risponde con un errore
  // (401: la sessione non vale più, per esempio dopo un riavvio del motore). Allora si controlla con una richiesta
  // normale (che chiede una sessione nuova, o chiude a chiave la pagina) e si riapre.
  window.apiEvents = function apiEvents(path, wire) {
    const open = () => {
      const es = new EventSource(path + '?s=' + sid);
      wire(es);
      es.addEventListener('error', () => {
        if (es.readyState !== 2) return; // 2 = CLOSED
        window.apiFetch('/api/settings').then(() => true, e => !(e && e.message === 'session')).then(again => { if (again) setTimeout(open, 1500); });
      });
    };
    if (starting) starting.then(open); else open();
  };
})();
