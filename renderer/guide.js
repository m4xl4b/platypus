// Platypus — trovare le cose (2.17, V5). Un file a parte, con pochi agganci in game.js:
//   · il giro guidato del primo avvio (guideStart), che si ritrova in «?» e nelle opzioni;
//   · il contenuto dell'aiuto «?» (guideHelp): tutte le scorciatoie e il significato dei segni;
//   · gli hook raggiungibili dalla finestra: HOOK ON/OFF si clicca, l'atrio vuoto e le opzioni lo dicono (guideHud, guideOptions);
//   · un permesso a cui si può sempre rispondere: la striscia «N in attesa · piano X», i tasti Y / E / N,
//     l'annuncio per i lettori di schermo (regione aria-live);
//   · [ e ] per passare tra le schede del pannello aperto e le viste della mappa.
// Usa le funzioni e le variabili di game.js (snap, viewSid, focusId, chars, sessions(), approvalFor()…): va caricato dopo.
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const URLQ = new URLSearchParams(location.search);
  const kbd = (...keys) => keys.map(k => '<kbd>' + esc(k) + '</kbd>').join(' ');
  const mini = () => document.body.classList.contains('widget');
  const shown = el => !!el && !el.hidden && el.getClientRects().length > 0;
  const btnName = (id, fallback) => { const b = document.getElementById(id); return (b && b.textContent.trim()) || fallback; };

  // ================================================================ lettori di schermo
  // una regione che non si vede: quello che ci si scrive viene letto ad alta voce (UI-A11Y-3)
  const live = document.createElement('div');
  live.id = 'sr-live'; live.className = 'sr-only';
  live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'assertive'); live.setAttribute('aria-atomic', 'true');
  document.body.appendChild(live);
  function announce(text) { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 60); }

  // ruoli e nomi dei pannelli e della tela: solo attributi, e solo se non ci sono già
  function labelPanels() {
    const DIALOGS = {
      settings: tr('Opzioni'), worldmap: tr('Mappa della realtà'), bottega: tr('Libro della bottega'), teams: tr('Squadre del piano'),
      help: tr('Aiuto: scorciatoie e significato dei segni'), search: tr('Cerca su tutti i piani'), info: tr('Scheda dell\'agente'),
    };
    for (const [id, name] of Object.entries(DIALOGS)) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (!el.hasAttribute('role')) el.setAttribute('role', 'dialog');
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) el.setAttribute('aria-label', name);
    }
    const REGIONS = { board: tr('Tabellone delle sessioni'), archive: tr('Archivio delle sessioni'), widget: tr('Modalità mini: contatori e richieste') };
    for (const [id, name] of Object.entries(REGIONS)) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (!el.hasAttribute('role')) el.setAttribute('role', 'region');
      if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', name);
    }
    const cv = document.getElementById('world');
    if (cv) {
      if (!cv.hasAttribute('role')) cv.setAttribute('role', 'img');
      if (!cv.hasAttribute('aria-label')) cv.setAttribute('aria-label', tr('L\'ufficio disegnato: i piani, le sale e gli agenti al lavoro. Le richieste di permesso vengono annunciate a voce e si trovano con il tasto Tab.'));
    }
    // i pulsanti con una sigla o un simbolo: il nome completo è nel title (UI-A11Y-11)
    for (const b of document.querySelectorAll('#titlebar button[title]')) if (!b.hasAttribute('aria-label')) b.setAttribute('aria-label', b.getAttribute('title'));
  }

  // ================================================================ hook raggiungibili dalla finestra (UI-FLOW-1, UI-FLOW-2)
  const hooksOn = () => !!(typeof snap !== 'undefined' && snap && snap.hooks && (snap.hooks.installed || snap.hooks.active));
  const CMD_INSTALL = 'npm run hooks:install', CMD_UNINSTALL = 'npm run hooks:uninstall';
  let hookDlg = null, hookBack = null;

  function closeHooks() {
    if (!hookDlg) return;
    hookDlg.remove(); hookDlg = null;
    if (hookBack && hookBack.isConnected) hookBack.focus();
    hookBack = null;
  }
  // Che cosa sono gli hook e come si collegano. Il motore non ha una strada HTTP per installarli (li scrive la shell,
  // dal menu dell'icona, o il comando npm): qui si spiega e si mostra il comando esatto, non si installa niente.
  function openHooks() {
    closeHooks();
    hookBack = document.activeElement;
    const on = hooksOn();
    const d = hookDlg = document.createElement('div');
    d.id = 'hookdlg'; d.className = 'g-dialog';
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'hookdlg-t');
    d.innerHTML = '<div class="g-card">' +
      '<h3 id="hookdlg-t">' + esc(tr('IL FILO CON CLAUDE CODE')) + '</h3>' +
      '<p class="g-state ' + (on ? 'on' : 'off') + '"><b>' + (on ? 'HOOK ON' : 'HOOK OFF') + '</b> ' +
        esc(on ? tr('Collegato: gli eventi arrivano all\'istante e ai permessi rispondi dai fumetti.')
          : tr('Non collegato. L\'ufficio funziona lo stesso leggendo i file di Claude Code, ma arriva con qualche secondo di ritardo e nei fumetti mancano i pulsanti SÌ · SEMPRE · NO.')) + '</p>' +
      '<p>' + esc(tr('Gli hook sono poche righe nel file settings.json di Claude Code (cartella .claude): dicono a Claude Code di fare uno squillo a Platypus quando succede qualcosa (un agente parte, chiede un permesso, finisce). Non cambiano quello che Claude Code fa, restano sul tuo computer e si tolgono quando vuoi.')) + '</p>' +
      '<h4>' + esc(on ? tr('PER SCOLLEGARE') : tr('PER COLLEGARE, UNA DELLE DUE')) + '</h4>' +
      '<ol>' +
        '<li>' + esc(tr('Dall\'icona di Platypus accanto all\'orologio del computer: clic destro, poi la voce')) + ' <b>«' + esc(on ? tr('Scollega da Claude Code (rimuovi hook)') : tr('Collega a Claude Code (installa hook)…')) + '»</b>.</li>' +
        '<li>' + esc(tr('Da un terminale, nella cartella di Platypus:')) + ' <code class="g-cmd">' + esc(on ? CMD_UNINSTALL : CMD_INSTALL) + '</code> <button type="button" data-g="copy">' + esc(tr('COPIA')) + '</button></li>' +
      '</ol>' +
      '<p class="dim">' + esc(on ? tr('Per ricollegare: {cmd}, o la stessa voce del menu.', { cmd: CMD_INSTALL })
        : tr('Le sessioni di Claude Code già aperte se ne accorgono al prossimo avvio. Per tornare indietro: {cmd}.', { cmd: CMD_UNINSTALL })) + ' ' +
        esc(tr('Qui dentro non si installa niente: la finestra spiega soltanto.')) + '</p>' +
      '<div class="btns"><button type="button" data-g="close">' + esc(tr('HO CAPITO')) + '</button></div></div>';
    $('#viewport').appendChild(d);
    d.addEventListener('mousedown', e => { if (e.target === d) closeHooks(); });
    d.querySelector('[data-g=close]').onclick = closeHooks;
    d.querySelector('[data-g=copy]').onclick = async () => {
      const cmd = on ? CMD_UNINSTALL : CMD_INSTALL;
      try { await navigator.clipboard.writeText(cmd); toast(tr('Comando copiato: incollalo in un terminale.')); }
      catch { toast(tr('Non riesco a copiare: il comando è {cmd}', { cmd }), false); }
    };
    d.querySelector('[data-g=close]').focus({ preventScroll: true }); // senza scorrere: in una finestra bassa il titolo restava nascosto (V-7)
    d.scrollTop = 0;
  }

  // HOOK ON / HOOK OFF nella barra: si clicca e si raggiunge con Tab
  function hookChip() {
    const hs = $('#hookstate');
    if (!hs) return;
    if (!hs._g) {
      hs._g = true;
      hs.setAttribute('role', 'button'); hs.tabIndex = 0;
      hs.addEventListener('click', openHooks);
      hs.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openHooks(); } });
    }
    const on = hooksOn();
    const text = on ? tr('Hook di Claude Code collegati: eventi istantanei e permessi dai fumetti. Clic per i dettagli.')
      : tr('Hook di Claude Code non collegati: l\'ufficio legge i file, va bene lo stesso. Clic per sapere come collegarli.');
    if (hs.title !== text) { hs.title = text; hs.setAttribute('aria-label', text); }
  }

  // l'atrio senza sessioni (INSERT COIN): la riga sugli hook e i pulsanti per cominciare
  let emptySig = '';
  function emptyLobby() {
    const box = $('#empty');
    if (!box) return;
    const on = hooksOn(), sig = String(on);
    if (sig === emptySig && box.querySelector('.g-empty')) return;
    emptySig = sig;
    let g = box.querySelector('.g-empty');
    if (!g) { g = document.createElement('div'); g.className = 'g-empty'; box.insertBefore(g, $('#empty-cowork')); }
    g.innerHTML = '<p class="g-state ' + (on ? 'on' : 'off') + '"><b>' + (on ? 'HOOK ON' : 'HOOK OFF') + '</b> ' +
      esc(on ? tr('Il filo con Claude Code è collegato: appena parte una sessione la vedi salire qui.')
        : tr('Il filo con Claude Code non è collegato: le sessioni le vedi lo stesso, ma per rispondere ai permessi dai fumetti servono gli hook.')) + '</p>' +
      '<div class="btns">' + (on ? '' : '<button type="button" data-g="hooks">' + esc(tr('COLLEGA GLI HOOK')) + '</button>') +
      '<button type="button" data-g="demo">' + esc(tr('PROVA LA DEMO')) + '</button>' +
      '<button type="button" data-g="tour">' + esc(tr('GIRO GUIDATO')) + '</button></div>';
    const hb = g.querySelector('[data-g=hooks]');
    if (hb) hb.onclick = openHooks;
    g.querySelector('[data-g=demo]').onclick = () => toggleDemo();
    g.querySelector('[data-g=tour]').onclick = () => start(true);
  }

  // una voce in fondo alle opzioni: lo stato del collegamento, il giro guidato, l'aiuto
  window.guideOptions = function (box) {
    if (!box || box.querySelector('.g-opts')) return;
    const on = hooksOn();
    const f = document.createElement('fieldset');
    f.className = 'g-opts';
    f.innerHTML = '<legend>' + esc(tr('COLLEGAMENTO E AIUTO')) + '</legend>' +
      '<p class="g-state ' + (on ? 'on' : 'off') + '"><b>' + (on ? 'HOOK ON' : 'HOOK OFF') + '</b> ' +
      esc(on ? tr('Platypus è collegato a Claude Code: eventi istantanei e permessi dai fumetti.')
        : tr('Platypus non è collegato a Claude Code: legge i file, ma i permessi dai fumetti non arrivano.')) + '</p>' +
      '<div class="btns"><button type="button" data-g="hooks">' + esc(on ? tr('COME FUNZIONA IL COLLEGAMENTO') : tr('COME SI COLLEGA')) + '</button>' +
      '<button type="button" data-g="tour">' + esc(tr('RIFAI IL GIRO GUIDATO')) + '</button>' +
      '<button type="button" data-g="help">' + esc(tr('SCORCIATOIE E SEGNI')) + '</button></div>';
    const anchor = box.querySelector('.save-bar');
    const note = anchor && anchor.previousElementSibling;
    box.insertBefore(f, note && note.classList.contains('dim') ? note : anchor);
    f.querySelector('[data-g=hooks]').onclick = openHooks;
    f.querySelector('[data-g=tour]').onclick = () => start(true);
    f.querySelector('[data-g=help]').onclick = () => { if (closeSettings()) { if ($('#help').hidden) toggleHelp(); } };
  };
  // chiude le opzioni come fa la X: se ci sono modifiche non salvate avvisa e restano aperte
  function closeSettings() {
    const sb = $('#settings');
    if (!sb || sb.hidden) return true;
    if (sb._tryClose) sb._tryClose(); else sb.hidden = true;
    return sb.hidden;
  }

  // ================================================================ l'aiuto «?» (UI-FLOW-8): scorciatoie e segni
  function helpHtml() {
    const li = (keys, text) => '<li>' + keys + ' ' + esc(text) + '</li>';
    const sign = (name, text) => '<li><b>' + esc(name) + '</b>: ' + esc(text) + '</li>';
    const N = { balloons: btnName('btn-balloons', 'FUMETTI'), follow: btnName('btn-follow', 'SEGUI'), mini: btnName('btn-mini', 'MINI'), opt: btnName('btn-settings', 'OPZ') };
    return '<div class="btns g-helptop"><button type="button" data-g="tour">' + esc(tr('RIFAI IL GIRO GUIDATO')) + '</button>' +
      '<button type="button" data-g="hooks">' + (hooksOn() ? 'HOOK ON' : 'HOOK OFF') + ' · ' + esc(tr('IL COLLEGAMENTO')) + '</button></div>' +
      '<h2>' + esc(tr('COMANDI')) + '</h2><ul class="g-keys">' +
      li(kbd('↑', '↓') + ' ' + kbd(tr('PagSu'), tr('PagGiù')), tr('cambia piano')) +
      li(kbd('T') + ' ' + kbd('0') + ' ' + kbd('Home'), tr('torna in atrio')) +
      li(kbd('1') + '…' + kbd('9'), tr('vai al piano con quel numero')) +
      li(kbd('A'), tr('archivio nel seminterrato')) +
      li(kbd(tr('Spazio')), tr('pausa e ripresa del replay')) +
      li(kbd('R'), tr('area relax (si torna in atrio con T, Esc o la porta ATRIO)')) +
      li(kbd('/') + ' ' + kbd('K'), tr('cerca su tutti i piani; Invio apre il primo risultato')) +
      li(kbd('G'), tr('mappa della realtà dell\'agente selezionato, o del capo del piano; G o Esc la chiude')) +
      li(kbd('W'), tr('squadre del piano: workflow, reparti e messaggi tra agenti; W o Esc le chiude')) +
      li(kbd('[', ']') + ' ' + kbd(',', '.'), tr('scheda prima e dopo: le viste della mappa, le schede del Libro e del tabellone')) +
      li(kbd('Y') + ' ' + kbd('E') + ' ' + kbd('N'), tr('rispondi al permesso in attesa: sì, sempre, no (se sono più di uno, prima clicca il fumetto)')) +
      li(kbd('B'), tr('tutti i fumetti o solo gli importanti ({name})', { name: N.balloons })) +
      li(kbd('F'), tr('segui chi chiede un permesso ({name})', { name: N.follow })) +
      li(kbd('+') + ' ' + kbd('=') + ' ' + kbd('-'), tr('zoom avanti e indietro')) +
      li(kbd('M'), tr('modalità mini, sempre in primo piano ({name})', { name: N.mini })) +
      li(kbd('O'), tr('opzioni: budget, avvisi, personaggi, lingua ({name})', { name: N.opt })) +
      li(kbd('D'), tr('demo: un palazzo finto per provare')) +
      li(kbd('S') + ' ' + kbd('C') + ' ' + kbd('P'), tr('suoni a 8 bit, effetto monitor CRT, finestra sempre in primo piano')) +
      li(kbd('H') + ' ' + kbd('?'), tr('questo aiuto')) +
      li(kbd('Esc'), tr('chiude quello che è aperto: mappa, Libro, squadre, scheda, opzioni, aiuto, ricerca')) +
      li(kbd('Tab'), tr('passa da un pulsante all\'altro; Invio lo preme')) +
      '<li>' + esc(tr('Nei cabinati dell\'area relax: frecce per muoversi, Spazio per l\'azione, P pausa, Invio ricomincia, Esc esce.')) + '</li>' +
      '<li>' + esc(tr('Clic su un agente o su un contatore: i dettagli. Nella mappa: rotella per ingrandire, doppio clic per tornare alla vista intera.')) + '</li>' +
      '</ul>' +
      '<h2>' + esc(tr('IL SIGNIFICATO DEI SEGNI')) + '</h2><ul class="g-signs">' +
      sign(tr('Timbri ATTENZIONE · PERICOLO · IRREVERSIBILE'), tr('i tre livelli di rischio di un\'azione. Nel fumetto rosso li leggi prima di rispondere a un permesso. Il timbro rosso sbattuto sulla scrivania (PERICOLO o IRREVERSIBILE) vuol dire che l\'agente ha fatto una cosa difficile da disfare senza nessuna prudenza. Sono giudizi probabili, da schemi noti: Platypus non è una protezione.')) +
      sign(tr('Sudore'), tr('gocce da tutte e due le parti e un tremito: ha fatto un\'azione rischiosa ma con prudenza, e fa bene ad avere paura. Una goccia sola: le risorse umane lo stanno richiamando.')) +
      sign(tr('Cicatrice'), tr('una X sulla guancia: dopo una sua azione rischiosa si è visto un danno. Resta, e la storia è nella scheda PAURE del Libro.')) +
      sign(tr('Età'), tr('più il modello di un agente è vecchio, più il personaggio è anziano: tempie grigie, poi capelli grigi e occhiali, poi capelli bianchi, bastone e passo lento.')) +
      sign(tr('Mantello da supereroe'), tr('più l\'effort è alto, più è in costume: mantello, poi mantello e stemma, poi costume completo con la maschera.')) +
      sign(tr('Vestiti'), tr('per le feste (Natale, Halloween, Carnevale…) e con il freddo, il caldo o la pioggia i personaggi si vestono di conseguenza; dalle finestre vedi il meteo della città scelta nelle opzioni.')) +
      sign(tr('Il Nonno'), tr('la memoria del progetto. Arriva quando un agente sta per ripetere un errore già visto, gli mette una mano sulla spalla e racconta la lezione del Libro. Cliccalo per aprire il Libro.')) +
      sign(tr('Il gatto'), tr('va a sdraiarsi sulla tastiera di un agente bloccato (dieci minuti sullo stesso strumento) o che sbaglia tre volte di fila, e loro hanno la precedenza: cliccalo per sapere perché. Se nessuno ha bisogno, ogni uno-tre minuti si sveglia, fa visita per qualche momento alla scrivania di un agente seduto e torna a dormire nella sala creativa.')) +
      sign(tr('Risorse umane'), tr('chi butta giù una lavagna per la rabbia riceve, appena torna alla scrivania, la visita della responsabile HR e un richiamo formale.')) +
      sign(tr('Il collega fastidioso'), tr('gira per i piani con la tazza in mano e attacca bottone. Non vuol dire niente: è vita d\'ufficio, e si spegne nelle opzioni.')) +
      sign(tr('! arancione'), tr('un avviso da controllare: agente fermo, errori di fila, budget superato, sessione che ti aspetta.')) +
      sign(tr('Fumetto tratteggiato rosa'), tr('nell\'ultima risposta c\'è un\'affermazione senza un fatto che la provi, o smentita dall\'ultimo esito.')) +
      '</ul>' +
      '<h2>' + esc(tr('COME LEGGERE IL PIANO')) + '</h2><ul>' +
      sign('CLAUDE', tr('il capo della sessione, nell\'ufficio a vetri in alto. Le sale raccolgono i sottoagenti dello stesso tipo; i reparti a vetri sono di un sottoagente che ne ha lanciati altri, il capo reparto. I cavi portano gli ordini dal capo alle sale.')) +
      sign(tr('SÌ · SEMPRE · NO'), tr('i pulsanti nel fumetto rosso di chi chiede un permesso: rispondi da lì senza passare dal terminale. SEMPRE vuol dire sì, più la regola «non chiedere più» che Claude Code propone per quella richiesta (di solito quello strumento o quel comando, per la sessione o per il progetto). Se il fumetto non è in vista compare la striscia «in attesa» in basso. Funziona anche dalla striscia mini. Servono gli hook.')) +
      sign(tr('BACHECA'), tr('sulla parete di ogni piano: titolo, contatori, costo, e i pulsanti LIBRO, MAPPA e SQUADRE.')) +
      sign(tr('MAPPA DELLA REALTÀ'), tr('che cosa sa un agente e come sta lavorando. Quattro viste: DOVE LAVORA (territorio e traiettoria), COSA HA IN TESTA (la bolla del contesto e la stella polare), DICE IL VERO? (mappa contro territorio: ricordi scaduti, file inventati, frasi senza prove), SORPRESE (sismografo e cause).')) +
      sign(tr('LIBRO DELLA BOTTEGA'), tr('le lezioni del progetto dedotte dai fatti: comandi instabili, file fragili, correzioni già viste, paure e cicatrici. Si apre da LIBRO sulla bacheca del piano o dalla scheda BOTTEGA del tabellone in atrio.')) +
      sign(tr('RILASCI'), tr('la bacheca di sughero: commit, PR e test verdi finiscono lì e fanno partire la festa.')) +
      sign(tr('Sala creativa'), tr('la lavagna del capo ha la sua lista di cose da fare, quella libera i piani e i disegnini di chi finisce. Chi si arrabbia la butta per terra.')) +
      sign(tr('Sale affollate'), tr('con tanti agenti ne vedi al massimo 8 per sala: il contatore in basso dice quanti altri lavorano, quanti hanno finito e quanto è costata la sala.')) +
      sign(tr('FEEDBACK AGLI AGENTI'), tr('se lo accendi dalle opzioni, Platypus dice all\'agente quello che vede (la lezione del Nonno, un giro in tondo); in «ombra» registra soltanto che cosa avrebbe detto. Il fumetto mostra «Platypus ha detto…» o «avrebbe detto…».')) +
      sign(tr('Area relax'), tr('la porta RELAX in atrio porta alla caffetteria. Passa il mouse su un impiegato per vederne il ruolo; clic su un cabinato per giocare.')) +
      sign(tr('VAI ALLA FINESTRA'), tr('dalla bacheca o dalla scheda di un agente, porta in primo piano il terminale o l\'app di quella sessione.')) +
      '</ul>' +
      '<h2>' + esc(tr('LEGENDA')) + '</h2><ul class="legend">' +
      [['working', tr('lavora con uno strumento')], ['thinking', tr('pensa / valuta')], ['supervising', tr('coordina i sottoagenti')], ['waiting', tr('aspetta il tuo permesso')], ['idle', tr('ha finito, tocca a te')], ['alert', tr('avviso da controllare')]]
        .map(([k, l]) => '<li><i class="st-' + k + '"></i> ' + esc(l) + '</li>').join('') + '</ul>' +
      '<p class="dim">' + esc(tr('Premi H o Esc per chiudere')) + '</p>';
  }
  // Il contenuto dell'aiuto sta in #help-body; la cornice (titolo, X) è di chi disegna i pannelli e non si tocca
  window.guideHelp = function () {
    const box = $('#help');
    if (!box) return;
    let body = $('#help-body');
    if (!body) { body = document.createElement('div'); body.id = 'help-body'; box.appendChild(body); }
    const sig = String(hooksOn());
    if (body._sig !== sig) {
      body._sig = sig;
      body.innerHTML = helpHtml();
      body.querySelector('[data-g=tour]').onclick = () => start(true);
      body.querySelector('[data-g=hooks]').onclick = () => { box.hidden = true; openHooks(); };
    }
    box.scrollTop = 0;
  };

  // ================================================================ il giro guidato (UI-FLOW-3 e piano V5)
  let tour = null; // { i, el, back }
  const firstShown = (...sels) => { for (const s of sels) { const e = $(s); if (shown(e)) return e; } return null; };
  function steps() {
    const B = (id, fb) => '<b>' + esc(btnName(id, fb)) + '</b>';
    const row = (id, fb, key, text) => '<li>' + B(id, fb) + (key ? ' ' + kbd(key) : '') + ' ' + esc(text) + '</li>';
    return [
      {
        title: tr('BENVENUTO IN UFFICIO'), target: () => firstShown('#elevator'),
        html: '<p>' + esc(tr('Ogni sessione di Claude Code è un piano del palazzo. Si sale con l\'ascensore qui a sinistra, con le frecce o con il numero del piano; l\'atrio (tasto T) ha il tabellone di tutte le sessioni.')) + '</p>' +
          '<p>' + esc(tr('I personaggi sono gli agenti: CLAUDE, il capo, sta nell\'ufficio a vetri; i sottoagenti lavorano nelle sale, uno per scrivania. Clic su uno e hai la sua scheda.')) + '</p>',
      },
      {
        title: tr('I PERMESSI SI DANNO DAL FUMETTO'), target: () => firstShown('.balloon.asking', '#hookstate'),
        html: '<p>' + esc(tr('Quando un agente ha bisogno del tuo OK il suo fumetto diventa rosso e mostra SÌ · SEMPRE · NO: rispondi da lì, senza andare a cercare il terminale. Da tastiera: Y, E, N.')) + '</p>' +
          '<p>' + esc(tr('SEMPRE vuol dire sì, più la regola «non chiedere più» che Claude Code propone per quella richiesta. Se chi chiede è su un altro piano o fuori vista, in basso compare la striscia «in attesa»: un clic e ci sei.')) + '</p>' +
          '<p>' + esc(tr('Serve il filo con Claude Code, gli hook: lo stato è HOOK ON / HOOK OFF nella barra in alto, e un clic spiega come collegarli.')) + '</p>',
      },
      {
        title: tr('LA MAPPA DELLA REALTÀ'), target: () => firstShown('#overlay button[data-do="map"]', '#elevator'), // dall'atrio il pulsante MAPPA non c'è: si indica la colonna dei piani (V-7)
        html: '<p>' + esc(tr('Che cosa sa un agente e come sta lavorando. Si apre con MAPPA sulla bacheca del piano, dalla scheda di un agente o con il tasto G. Ha quattro viste, e si passa dall\'una all\'altra con [ e ]:')) + '</p><ul>' +
          '<li><b>' + esc(tr('DOVE LAVORA')) + '</b> ' + esc(tr('il territorio (i file che conosce, il resto è nebbia) e la traiettoria.')) + '</li>' +
          '<li><b>' + esc(tr('COSA HA IN TESTA')) + '</b> ' + esc(tr('qui c\'è la bolla del contesto, con la stella polare che dice se resta sul compito.')) + '</li>' +
          '<li><b>' + esc(tr('DICE IL VERO?')) + '</b> ' + esc(tr('la mappa contro il territorio: ricordi scaduti, file inventati, frasi senza prove.')) + '</li>' +
          '<li><b>' + esc(tr('SORPRESE')) + '</b> ' + esc(tr('il sismografo: ogni volta che il mondo gli ha dato torto, e le cause.')) + '</li></ul>',
      },
      {
        title: tr('IL LIBRO DELLA BOTTEGA'), target: () => firstShown('#overlay button[data-do="book"]', '#board [data-tab="bottega"]'),
        html: '<p>' + esc(tr('La memoria di ogni progetto, dedotta dai fatti: comandi instabili, file fragili, correzioni già viste, paure e cicatrici. Si apre con LIBRO sulla bacheca del piano, o dalla scheda BOTTEGA del tabellone in atrio.')) + '</p>' +
          '<p>' + esc(tr('Quando un agente sta per rifare un errore noto arriva il Nonno, gli mette una mano sulla spalla e glielo racconta. Timbri, sudore, cicatrici e costumi sono spiegati dentro «?».')) + '</p>',
      },
      {
        title: tr('I PULSANTI IN ALTO E LE OPZIONI'), target: () => firstShown('#titlebar .right'), wide: true,
        html: '<ul class="g-btnlist">' +
          row('btn-balloons', 'FUMETTI', 'B', tr('tutti i fumetti, o solo quelli importanti')) +
          row('btn-follow', 'SEGUI', 'F', tr('ti porta da solo sul piano di chi chiede un permesso')) +
          row('btn-demo', 'DEMO', 'D', tr('un palazzo finto, per provare')) +
          row('btn-sound', 'SFX', 'S', tr('i suoni a 8 bit')) +
          row('btn-crt', 'CRT', 'C', tr('l\'effetto del vecchio monitor')) +
          row('btn-search', 'CERCA', '/', tr('trova un agente, un compito o un progetto su tutti i piani')) +
          row('btn-mini', 'MINI', 'M', tr('la finestra diventa una striscia sempre in primo piano')) +
          row('btn-settings', 'OPZ', 'O', tr('le opzioni: budget, avvisi, personaggi, lingua, collegamento')) +
          row('btn-help', '?', 'H', tr('le scorciatoie e il significato dei segni')) +
          row('btn-pin', 'PIN', 'P', tr('la finestra resta sopra le altre')) +
          '</ul><p>' + esc(tr('Acceso o spento lo dice il colore del pulsante. Questo giro lo ritrovi quando vuoi dentro «?» e in fondo alle opzioni. Buon lavoro!')) + '</p>',
      },
    ];
  }
  function place() {
    if (!tour) return;
    const st = tour.steps[tour.i], spot = tour.el.querySelector('.g-spot'), card = tour.el.querySelector('.g-card');
    const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
    const t = st.target && st.target();
    const r = t ? t.getBoundingClientRect() : null;
    const ok = r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    tour.el.classList.toggle('nospot', !ok);
    const cw = card.offsetWidth, ch = card.offsetHeight;
    let x = (vw - cw) / 2, y = (vh - ch) / 2;
    if (ok) {
      const sx = Math.max(2, r.left - 4), sy = Math.max(2, r.top - 4), sw = Math.min(vw - 2, r.right + 4) - sx, sh = Math.min(vh - 2, r.bottom + 4) - sy;
      spot.style.left = sx + 'px'; spot.style.top = sy + 'px'; spot.style.width = sw + 'px'; spot.style.height = sh + 'px';
      // la scheda dove c'è più posto: sotto, sopra, a destra, a sinistra di quello che indica; se non ci sta, al centro
      const room = [[vh - (sy + sh), 'below'], [sy, 'above'], [vw - (sx + sw), 'right'], [sx, 'left']];
      const fits = room.filter(([space, side]) => space >= (side === 'below' || side === 'above' ? ch : cw) + 2 * pad).sort((a, b) => b[0] - a[0])[0];
      const cxm = Math.max(pad, Math.min(vw - cw - pad, sx + sw / 2 - cw / 2)), cym = Math.max(pad, Math.min(vh - ch - pad, sy + sh / 2 - ch / 2));
      if (fits) {
        if (fits[1] === 'below') { x = cxm; y = sy + sh + pad; }
        else if (fits[1] === 'above') { x = cxm; y = sy - ch - pad; }
        else if (fits[1] === 'right') { x = sx + sw + pad; y = cym; }
        else { x = sx - cw - pad; y = cym; }
      }
    }
    card.style.left = Math.max(pad, Math.min(vw - cw - pad, x)) + 'px';
    card.style.top = Math.max(pad, Math.min(vh - ch - pad, y)) + 'px';
  }
  function show(i) {
    if (!tour) return;
    tour.i = Math.max(0, Math.min(tour.steps.length - 1, i));
    const st = tour.steps[tour.i], n = tour.steps.length, last = tour.i === n - 1;
    const card = tour.el.querySelector('.g-card');
    card.classList.toggle('wide', !!st.wide);
    card.innerHTML = '<div class="g-top"><span class="g-n">' + esc(tr('GIRO GUIDATO · {i} DI {n}', { i: tour.i + 1, n })) + '</span>' +
      '<span class="g-dots" aria-hidden="true">' + tour.steps.map((_, k) => '<i class="' + (k === tour.i ? 'on' : '') + '"></i>').join('') + '</span></div>' +
      '<h3 id="guide-t">' + esc(st.title) + '</h3><div class="g-text" id="guide-d">' + st.html + '</div>' +
      '<div class="btns"><button type="button" data-g="skip" title="' + esc(tr('Salta il giro (Esc)')) + '">' + esc(last ? tr('CHIUDI') : tr('SALTA')) + '</button>' +
      '<span class="g-sp"></span>' +
      (tour.i ? '<button type="button" data-g="back" title="' + esc(tr('Indietro (freccia sinistra)')) + '">&lt; ' + esc(tr('INDIETRO')) + '</button>' : '') +
      '<button type="button" data-g="next" class="go" title="' + esc(tr('Avanti (Invio o freccia destra)')) + '">' + esc(last ? tr('FINE DEL GIRO') : tr('AVANTI') + ' >') + '</button></div>' +
      '<p class="g-keys dim">' + esc(tr('Invio o → avanti · ← indietro · Esc salta')) + '</p>';
    card.querySelector('[data-g=skip]').onclick = () => stop();
    const bk = card.querySelector('[data-g=back]');
    if (bk) bk.onclick = () => show(tour.i - 1);
    card.querySelector('[data-g=next]').onclick = () => (last ? stop() : show(tour.i + 1));
    place();
    card.querySelector('[data-g=next]').focus();
    announce(tr('Giro guidato, passo {i} di {n}: {title}', { i: tour.i + 1, n, title: st.title }));
  }
  function stop() {
    if (!tour) return;
    const back = tour.back;
    tour.el.remove(); tour = null;
    save('tourSeen', true);
    window.removeEventListener('resize', place);
    if (back && back.isConnected && shown(back)) back.focus();
  }
  // force: chiesto a mano (da «?», dalle opzioni, dall'atrio). Altrimenti parte una volta sola, al primo avvio
  function start(force) {
    if (tour) return true;
    if (mini()) { if (force) toast(tr('Il giro guidato non entra nella striscia mini: torna all\'ufficio con M.'), false); return false; }
    if (!closeSettings()) return false; // modifiche non salvate: le opzioni restano aperte e avvisano
    $('#help').hidden = true; $('#search').hidden = true;
    closeHooks();
    try { if (window.closeSessionReport) closeSessionReport(); if (window.closeWorldMap) closeWorldMap(); if (window.closeBottega) closeBottega(); if (window.closeTeams) closeTeams(); hideInfo(); } catch {}
    const el = document.createElement('div');
    el.id = 'guide';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'guide-t'); el.setAttribute('aria-describedby', 'guide-d');
    el.innerHTML = '<div class="g-spot"></div><div class="g-card"></div>';
    document.body.appendChild(el);
    tour = { i: 0, el, back: document.activeElement, steps: steps() };
    window.addEventListener('resize', place);
    show(0);
    return true;
  }
  window.guideStart = start;
  window.guideStop = stop;
  window.guideOpen = () => !!tour;
  // Al primo avvio: non nella striscia mini, non quando la pagina è guidata da uno strumento (navigator.webdriver) e non con ?tour=0.
  // ?tour=1 lo mostra comunque (per provarlo e per le fotografie).
  let autoDone = false;
  function autoStart() {
    if (autoDone) return;
    autoDone = true;
    const q = URLQ.get('tour');
    if (q === '0' || navigator.webdriver) return;
    if (q !== '1' && load('tourSeen', false)) return;
    // il segno si rilegge allo scadere: uno strumento può averlo messo nel frattempo
    setTimeout(() => { if (!mini() && !tour && (q === '1' || !load('tourSeen', false))) start(false); }, 900);
  }

  // il fuoco resta dentro la finestra aperta (giro guidato o collegamento)
  function trap(e, root) {
    const f = [...root.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')].filter(shown);
    if (!f.length) { e.preventDefault(); return; }
    const i = f.indexOf(document.activeElement);
    e.preventDefault();
    f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  }

  // ================================================================ un permesso a cui si può sempre rispondere (UI-BUG-3, UI-A11Y-2)
  // le richieste in attesa su tutti i piani: quelle vere (snap.approvals) e quelle finte della demo
  function pending() {
    if (typeof snap === 'undefined' || !snap || viewSid === 'replay') return [];
    const out = [], seen = new Set();
    const push = (s, a) => {
      if (!s || !a) return;
      const ap = approvalFor(s.id, a.id);
      if (ap && !seen.has(ap.id)) { seen.add(ap.id); out.push({ ap, s, a, sid: s.id, aid: a.id }); }
    };
    for (const x of snap.approvals || []) { const s = sessionById(x.sid); push(s, s && (x.agentId === 'main' ? s.main : s.subs.find(y => y.id === x.agentId))); }
    for (const s of sessions()) if (s.demo && !s.ended) for (const a of [s.main, ...s.subs]) if (a && a.status === 'waiting' && !a.finished) push(s, a);
    return out;
  }
  // i pulsanti della richiesta si vedono adesso? (stesso piano, fumetto disegnato, dentro la parte di piano in vista)
  function inSight(p) {
    if (mini()) return !!document.querySelector('#widget .ask');
    if (p.sid !== viewSid) return false;
    const c = chars.get(p.aid), ask = c && c.el && c.el.style.display !== 'none' && c.el.querySelector('.ask');
    if (!ask) return false;
    const r = ask.getBoundingClientRect(), v = stage.getBoundingClientRect();
    return r.width > 0 && r.top >= v.top - 2 && r.bottom <= v.bottom + 2 && r.left >= v.left - 2 && r.right <= v.right + 2;
  }
  // porta sul piano di chi chiede, lo mette al centro e gli dà il fuoco (il suo fumetto passa davanti agli altri)
  async function jump(p) {
    if (mini()) toggleWidget(false);
    if (viewSid !== p.sid) goTo(p.sid);
    for (let k = 0; k < 40; k++) {
      await new Promise(r => setTimeout(r, 100));
      const c = !transitioning && viewSid === p.sid && chars.get(p.aid);
      if (!c) continue;
      focusId = p.aid;
      for (const ch of chars.values()) ch.last = '';
      stage.scrollTop = Math.max(0, c.y * scale - stage.clientHeight / 2);
      markDirty();
      setTimeout(() => { const b = c.el && c.el.querySelector('.ask button'); if (b) b.focus({ preventScroll: true }); strip(); }, 250);
      return true;
    }
    return false;
  }
  // la striscia «N in attesa · piano X»: compare quando almeno una richiesta non è in vista
  let stripEl = null, stripSig = '';
  function strip() {
    const list = pending();
    permMark(list);
    const hidden = tour || mini() ? [] : list.filter(p => !inSight(p));
    if (!hidden.length) { if (stripEl && !stripEl.hidden) { stripEl.hidden = true; stripSig = ''; } return list; }
    if (!stripEl) {
      stripEl = document.createElement('button');
      stripEl.id = 'permstrip'; stripEl.type = 'button';
      $('#viewport').appendChild(stripEl);
      stripEl.onclick = () => { if (stripEl._first) jump(stripEl._first); };
    }
    const first = hidden[0];
    const floors = [...new Set(hidden.map(p => floorNo(p.sid)))].sort((a, b) => a - b);
    const where = floors.length === 1 && first.sid === viewSid ? tr('su questo piano, fuori vista')
      : trn('piano {list}', 'piani {list}', floors.length, { list: floors.join(', ') });
    const sig = hidden.map(p => p.ap.id).join() + '|' + where;
    stripEl._first = first;
    if (sig !== stripSig) {
      stripSig = sig;
      stripEl.innerHTML = '<b>! ' + esc(trn('{n} in attesa', '{n} in attesa', hidden.length)) + '</b> · ' + esc(where) +
        '<span class="g-who">' + esc(agentName(first.a) + ': ' + (first.ap.text || first.a.action || '')) + '</span><i>' + esc(tr('VAI') + ' >') + '</i>';
      stripEl.title = tr('Porta al fumetto di chi aspetta il tuo permesso');
    }
    stripEl.hidden = false;
    return list;
  }
  // una richiesta nuova: la dice ad alta voce, con agente, azione e rischio
  const told = new Set();
  function tell(list) {
    for (const p of list) {
      if (told.has(p.ap.id)) continue;
      told.add(p.ap.id);
      if (told.size > 300) told.delete(told.values().next().value);
      const risk = permRiskOf(p.ap);
      announce(tr('Richiesta di permesso da {agent}, piano {floor}: {action}.', { agent: agentName(p.a), floor: floorNo(p.sid), action: p.ap.text || p.a.action || '' }) + ' ' +
        (risk ? tr('Rischio: {level}, {why}.', { level: risk.name, why: (risk.reasons || []).join(tr('; ')) }) + ' ' : '') +
        (p.ap.always ? tr('Tasti: Y sì, E sempre, N no.') : tr('Tasti: Y sì, N no.')));
    }
  }
  // Y / E / N: rispondono alla richiesta del fumetto selezionato, o all'unica in attesa. Mai a una che non si vede:
  // il primo tasto porta lì, il secondo risponde. SEMPRE su un'azione irreversibile chiede conferma (answerApproval).
  // SEC-XSS-4: un tasto tenuto premuto non risponde; e dopo che le richieste in attesa o quelle in vista sono cambiate
  // (ne arriva una, ci si è appena saltati, il piano è scorso) per un attimo non si risponde: il tempo di leggere.
  const PERM_PAUSE = 400;
  let permSig = '', permAt = 0;
  function permMark(list) {
    const sig = list.map(p => p.ap.id + (inSight(p) ? '+' : '-')).join();
    if (sig !== permSig) { permSig = sig; permAt = performance.now(); }
  }
  function permKey(k, repeat) {
    const list = pending();
    permMark(list);
    if (!list.length) return false;
    if (repeat) return true;
    const p = list.find(x => x.sid === viewSid && x.aid === focusId) || (list.length === 1 ? list[0] : null);
    if (!p) { toast(tr('Ci sono {n} richieste in attesa: clicca il fumetto a cui vuoi rispondere, poi Y, E o N.', { n: list.length }), false); return true; }
    if (!inSight(p)) { jump(p); toast(tr('Eccolo: leggi che cosa chiede, poi premi di nuovo Y, E o N.')); return true; }
    if (performance.now() - permAt < PERM_PAUSE) { toast(tr('Eccolo: leggi che cosa chiede, poi premi di nuovo Y, E o N.')); return true; }
    if (k === 'e' && !p.ap.always) { toast(tr('Per questa richiesta SEMPRE non c\'è: Y per sì, N per no.'), false); return true; }
    answerApproval(p.ap, k === 'y' ? 'allow' : k === 'e' ? 'always' : 'deny');
    return true;
  }

  // ================================================================ [ e ] tra le schede (UI-A11Y-10)
  function tabStep(dir) {
    let tabs = null;
    if (window.sessionReportOpen && sessionReportOpen()) tabs = document.querySelectorAll('#sreport .tabs [data-tab]');
    else if (window.worldMapOpen && worldMapOpen()) tabs = document.querySelectorAll('#worldmap .wm-views button[data-v]');
    else if (window.bottegaOpen && bottegaOpen()) tabs = document.querySelectorAll('#bottega .tabs [data-tab]');
    else if (window.teamsOpen && teamsOpen()) return false;
    else if (shown($('#board'))) tabs = document.querySelectorAll('#board .tabs [data-tab]');
    if (!tabs || tabs.length < 2) return false;
    const list = [...tabs], i = list.findIndex(b => b.classList.contains('on'));
    const next = list[(Math.max(0, i) + dir + list.length) % list.length];
    next.click();
    const again = [...document.querySelectorAll('#sreport .tabs .on, #worldmap .wm-views button.on, #bottega .tabs .on, #board .tabs .on')].find(shown);
    if (again) announce(again.textContent.trim());
    return true;
  }

  // ================================================================ tasti: in cattura, prima di quelli dell'ufficio
  window.addEventListener('keydown', e => {
    if (window.arcadeOpen && arcadeOpen()) return; // il cabinato ha i suoi tasti
    const open = tour ? tour.el : hookDlg;
    if (open) {
      if (e.key === 'Tab') { trap(e, open); e.stopImmediatePropagation(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const onBtn = e.target.closest && e.target.closest('button');
      if (e.key === 'Escape') { e.preventDefault(); tour ? stop() : closeHooks(); }
      else if (tour && (e.key === 'ArrowRight' || (e.key === 'Enter' && !(onBtn && open.contains(onBtn))))) { e.preventDefault(); tour.i === tour.steps.length - 1 ? stop() : show(tour.i + 1); }
      else if (tour && e.key === 'ArrowLeft') { e.preventDefault(); show(tour.i - 1); }
      e.stopImmediatePropagation(); // l'ufficio dietro non sente i tasti
      return;
    }
    if (e.target.closest && e.target.closest('input,select,textarea')) return; // si sta scrivendo
    // sulla tastiera italiana [ e ] si fanno con AltGr, che arriva come Ctrl+Alt: per quei due tasti va accettato (V-5)
    const altGr = (e.ctrlKey && e.altKey && !e.metaKey) || (e.getModifierState && e.getModifierState('AltGraph'));
    if ((e.ctrlKey || e.metaKey || e.altKey) && !(altGr && (e.key === '[' || e.key === ']'))) return;
    const k = e.key.toLowerCase();
    if (k === '[' || k === ']' || k === ',' || k === '.') { if (tabStep(k === ']' || k === '.' ? 1 : -1)) { e.preventDefault(); e.stopImmediatePropagation(); } return; }
    if (k === 'y' || k === 'e' || k === 'n') {
      // con un pannello aperto sopra l'ufficio i fumetti non si vedono: niente risposte alla cieca
      const over = (window.sessionReportOpen && sessionReportOpen()) || (window.worldMapOpen && worldMapOpen()) || (window.teamsOpen && teamsOpen()) || (window.bottegaOpen && bottegaOpen()) || !$('#settings').hidden || !$('#help').hidden || !$('#search').hidden;
      if (!over && permKey(k, e.repeat)) { e.preventDefault(); e.stopImmediatePropagation(); }
    }
  }, true);

  // ================================================================ agganci
  // a ogni stato nuovo (da updateHud di game.js)
  window.guideHud = function () {
    hookChip();
    emptyLobby();
    const list = strip();
    tell(list);
    watch(list.length > 0);
    autoStart();
  };
  // finché c'è una richiesta in attesa: la striscia segue lo scorrimento del piano, e il fumetto si rimette in vista
  let watchT = 0;
  function watch(on) {
    if (on && !watchT) watchT = setInterval(strip, 1000);
    else if (!on && watchT) { clearInterval(watchT); watchT = 0; }
  }
  stage.addEventListener('scroll', () => { if (watchT) { markDirty(); strip(); } }, { passive: true });
  window.addEventListener('resize', () => { if (watchT) strip(); });

  // ================================================================ fuoco dei pannelli e righe da tastiera (UI-A11Y-F2, F3)
  // Un pannello che si apre prende il fuoco (il pulsante di chiusura, o il primo comando), e chiudendosi lo ridà a chi
  // l'aveva aperto. Un solo aiuto per tutti: guarda l'attributo hidden, così non serve toccare ogni apri/chiudi.
  const PANELS = ['settings', 'help', 'worldmap', 'bottega', 'teams', 'info', 'roomlist', 'search'];
  const openers = new Map();
  // Il Libro, le squadre e l'elenco della sala si ridisegnano da soli ogni pochi secondi, e il fuoco che era su un loro
  // comando sparisce con lui: finché il pannello è aperto e il fuoco era lì, torna sul primo comando.
  const kept = new WeakSet();
  let lastPanel = null;
  // il pulsante di chiusura per primo: su un menu a tendina i tasti scelgono una voce (VF-1)
  const firstIn = el => [...el.querySelectorAll('.x')].find(shown) || [...el.querySelectorAll('button, input, select, [tabindex="0"]')].find(shown);
  function keepFocus(el) {
    if (kept.has(el)) return;
    kept.add(el);
    new MutationObserver(() => {
      if (el.hidden || lastPanel !== el.id || tour || hookDlg) return;
      const act = document.activeElement;
      if (act && act !== document.body && act !== (openers.get(el.id) || {}).el) return; // perso, o ancora su chi ha aperto (il Libro arriva dopo)
      kbRows(el);
      const first = firstIn(el);
      if (first) first.focus({ preventScroll: true });
    }).observe(el, { childList: true, subtree: true });
  }
  function panelFocus(el) {
    if (tour || hookDlg) return; // il giro e la finestra degli hook gestiscono il fuoco da soli
    const act = document.activeElement;
    if (!el.hidden) {
      if (el.contains(act)) return; // ci ha già pensato il pannello (la ricerca mette il fuoco nel suo campo)
      // chi ha aperto: l'elemento e come ritrovarlo, perché la bacheca e il tabellone si ridisegnano e il pulsante di prima non c'è più
      const box = act && act !== document.body && act.closest('[id]');
      openers.set(el.id, act && act !== document.body ? { el: act, sel: act.id ? '#' + act.id : act.dataset && act.dataset.do && box ? '#' + box.id + ' [data-do="' + act.dataset.do + '"]' : null } : null);
      kbRows(el); // le righe dell'elenco della sala devono essere già raggiungibili
      keepFocus(el);
      lastPanel = el.id;
      const first = firstIn(el);
      if (first) first.focus({ preventScroll: true });
    } else {
      const o = openers.get(el.id);
      const back = o && (o.el.isConnected ? o.el : o.sel ? [...document.querySelectorAll(o.sel)].find(shown) : null);
      openers.delete(el.id);
      if (lastPanel === el.id) lastPanel = null;
      if ((!act || act === document.body || el.contains(act)) && back && back.isConnected && shown(back)) back.focus({ preventScroll: true });
    }
  }
  // Le righe che si aprono con un clic (tabellone, archivio, elenco della sala, risultati della ricerca, righe della
  // mini) si raggiungono con Tab e si aprono con Invio o Spazio: così anche la decima sessione si apre dalla tastiera.
  const ROWS = '#board tr[data-sid], #board tr[data-book], #archive tr[data-key], #roomlist .row[data-id], #search .hit[data-i], #widget .it[data-i]';
  let lastRow = null; // la riga del tabellone che aveva il fuoco: il tabellone si ridisegna spesso, e il fuoco deve restare lì
  function kbRows(box) {
    for (const r of box.querySelectorAll(ROWS)) {
      if (r.hasAttribute('tabindex')) continue;
      r.setAttribute('tabindex', '0');
      if (r.tagName !== 'TR') r.setAttribute('role', 'button'); // una riga di tabella resta una riga, per chi la ascolta
    }
    if (lastRow && box.id === lastRow.box && (!document.activeElement || document.activeElement === document.body)) {
      const again = [...box.querySelectorAll('tr[data-sid], tr[data-book], tr[data-key]')].find(r => (r.dataset.sid || r.dataset.book || r.dataset.key) === lastRow.key);
      if (again) again.focus({ preventScroll: true });
    }
  }
  function watchPanels() {
    // un solo osservatore sull'attributo hidden di tutta la pagina: il Libro e le squadre nascono alla prima apertura,
    // e all'avvio non ci sono ancora
    new MutationObserver(list => { for (const m of list) if (PANELS.includes(m.target.id)) panelFocus(m.target); })
      .observe(document.body, { attributes: true, attributeFilter: ['hidden'], subtree: true });
    for (const id of ['board', 'archive', 'roomlist', 'search', 'widget']) {
      const box = document.getElementById(id);
      if (!box) continue;
      kbRows(box);
      new MutationObserver(() => kbRows(box)).observe(box, { childList: true, subtree: true });
    }
    document.addEventListener('focusin', e => {
      const p = e.target.closest && e.target.closest(PANELS.map(id => '#' + id).join(','));
      lastPanel = p ? p.id : null;
      const r = e.target.closest && e.target.closest('#board tr[tabindex], #archive tr[tabindex]');
      lastRow = r ? { box: r.closest('#board, #archive').id, key: r.dataset.sid || r.dataset.book || r.dataset.key } : null;
    });
    document.addEventListener('keydown', e => {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.ctrlKey || e.metaKey || e.altKey) return;
      const r = e.target.matches && e.target.matches(ROWS + ', .roomfoot[tabindex]') ? e.target : null;
      if (!r) return;
      e.preventDefault(); e.stopPropagation();
      // una riga dell'archivio non ha un clic suo: Invio apre il suo replay
      ((r.matches('#archive tr') && r.querySelector('[data-do=replay]')) || r).click();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { labelPanels(); watchPanels(); }); else { labelPanels(); watchPanels(); }
})();
