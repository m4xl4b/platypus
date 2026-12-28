# Novità

Le versioni di Platypus (fino alla 2.7 si chiamava Agent Office), dalla più recente.

*English version: [CHANGELOG.md](CHANGELOG.md).*

## 2.21.1: chi ha deciso, detto meglio

Una versione di rinforzo prima della presentazione del 22 dicembre. Nessuna funzione nuova.

- **Chi ha deciso, nel report di sessione.** Una risposta data dal fumetto dell'ufficio ora conta come una tua decisione, non di un hook; si abbina all'azione solo se l'impronta dell'input è la stessa, così l'approvazione di un altro hook non diventa mai tua. Anche un No o un annullamento nel terminale contano come tuoi, e quando Claude Code scrive due fonti è il tipo di rifiuto a dire chi ha rifiutato. «Sempre» scelto solo per la sessione non è più elencato come una regola che resta.
- **I messaggi mai mandati.** I messaggi in ombra e quelli scartati perché in ritardo non si contano più come mandati, e la cronologia (finestra, HTML e Markdown) dice che non sono mai partiti. La domanda dell'interruzione è per te, quindi non si conta più tra i messaggi agli agenti; una domanda arrivata tardi non si conta come fatta.
- **Nell'ufficio.** Il fumetto rosso dice prima come si torna indietro e poi cosa manca; il messaggio in ombra si legge (era rosso scuro su rosso); la lettera che torna indietro dice il suo vero mittente e destinatario; il verdetto di un esperimento che sostiene una differenza si distingue da «nessuna differenza chiara».
- **La demo integrata è nascosta.** Il tasto D, il pulsante DEMO, «prova la demo» nell'atrio vuoto e la voce nel menu della tray non ci sono più; `npm run start:demo` la apre ancora per chi sviluppa. Sarà tolta in una versione successiva.
- **Sicurezza e solidità.** Due espressioni il cui tempo cresceva con il quadrato dell'input (una lunga fila di cifre in un comando, una lunga riga di spazi in un file Markdown) ora hanno tempo lineare. Il launcher dice che Platypus è già aperto solo se la porta è davvero occupata, non quando un messaggio d'errore contiene la parola «port».

## 2.21.0: confrontare le sessioni

Quando una sessione di Claude Code va meglio di un'altra, ora Platypus aiuta a vedere da dove può venire la differenza: il prompt, il contesto, l'harness o il loop. Legge solo quello che c'è sul tuo computer, tiene numeri, nomi e hash, mai testo, e dice sempre che una differenza osservata è un'associazione, non una causa.

- **L'impronta di una sessione.** Ogni sessione ha un'impronta in quattro livelli più i suoi esiti: il prompt (dimensione, struttura, criteri di accettazione, correzioni; mai il testo), il contesto (parte fissa, file di memoria, skill, risultati degli strumenti, compattazioni, quanto si è riempito), l'harness (modelli ed effort, modo dei permessi, server MCP, hook, skill e agenti definiti, comandi di test, feedback di Platypus), il loop (interattiva o da script, sottoagenti, un piano a caselle, iterazioni, come è finita) e gli esiti (lavoro chiuso e chiuso con prove, tempo e costo, i tuoi interventi, errori, loop, affermazioni senza prove, rifacimenti, paure mancate). Ogni numero dice se è misurato, derivato o stimato. L'impronta si calcola quando una sessione finisce, a richiesta per una sessione dell'archivio, e poche alla volta per lo storico già salvato.
- **TIPI DI LAVORO.** Le sessioni si confrontano solo dentro lo stesso tipo di lavoro: la stessa prima richiesta nello stesso progetto, un'etichetta che dai tu, o un esperimento. Dall'archivio puoi rinominare, unire e dividere i tipi; il pannello non mostra mai gli esiti, così i gruppi si decidono prima di guardare i risultati.
- **CONFRONTA.** Da una riga dell'archivio o dalla bacheca di un piano, scegli due sessioni: che cosa era preparato in modo diverso, livello per livello (un file di memoria cambiato, il modello del capo, un verificatore definito o no…), che cosa è andato diversamente durante il lavoro, gli esiti affiancati, e il report e il pacco di ogni sessione. La lettura è sempre prudente: con due sessioni non si può dire se i cambiamenti c'entrino con la differenza negli esiti.
- **SCHEMI.** Per un tipo di lavoro o un progetto intero, da 20 sessioni: che cosa va con esiti migliori o peggiori, con la differenza, il suo intervallo al 95% e le sessioni da ogni parte. Con molti confronti insieme qualcuno sembra notevole per caso, quindi Platypus ne tiene conto e mette le righe in «spicca (associato, non provato)», «potrebbe essere il caso» e «nessuna differenza chiara»; le cose che vanno sempre insieme sono una riga sola.
- **ESPERIMENTI.** Un compito, da 2 a 6 varianti, ognuna cambia un livello dichiarato, più corse per variante. Una sessione diventa una corsa dall'ufficio, o con una riga `[platypus-exp: <slug> / <variante>]` nella prima richiesta. Platypus controlla che le varianti differiscano solo nel livello dichiarato e altrimenti dice «non pulito», confronta ogni variante con il controllo su un esito principale che scegli tu, e dà un verdetto solo al numero di corse previsto (almeno 10 per variante). Entrano anche i numeri del pacco: quanto pesano e costano la parte fissa, la memoria e i risultati degli strumenti in ogni variante.
- **Nell'ufficio.** CONFRONTA si apre con la carta d'identità della sessione; una riga dell'archivio dice HARNESS CAMBIATO quando la sessione era preparata in modo diverso dalla precedente del progetto; il Libro ha una scheda ESPERIMENTI; il report giornaliero ha una riga quando uno schema spicca a due controlli di fila, e quando un esperimento arriva alle corse previste.
- **Il runner degli esperimenti**, per chi sviluppa: `npm run experiment -- <file> --claude <percorso>` fa girare Claude Code in modalità print una volta per corsa prevista, in un clone usa e getta di un commit fisso, con le sole impostazioni dell'esperimento, tetti su costo, turni e tempo, e un totale che confermi scrivendolo. Con `Bash`, gli strumenti sui file o i server MCP l'agente agisce come te, e Windows nativo non ha sandbox. Claude Code legge anche un `CLAUDE.md` nelle cartelle sopra il clone, quindi il runner si ferma se ne trova uno. Ha girato sul Claude Code vero (2.1.336): 20 corse di due varianti. Quella corsa ha mostrato che Platypus non leggeva mai il marcatore di una corsa in modalità print, perché `claude -p` scrive il prompt come quello di uno script; ora lo legge, e le corse entrano nel loro esperimento. L'ordine suggerito ora separa i nomi delle varianti (stampava "haikusonnet").
- **Che cosa si tiene.** Quattro collezioni nuove nello storico (`fingerprints`, `kinds`, `experiment_runs`, `daily_lines`), con soli numeri, flag, nomi e hash, tenute quanto le sessioni; i nomi che scrivi restano nelle opzioni; «dimentica questo progetto» lo toglie da tutte. La demo ha un mondo tutto suo: 168 sessioni in due progetti, uno schema che spicca, un esperimento pulito e uno no.
- **Il report di sessione conta come tuoi i turni dell'app desktop.** Nell'app desktop di Claude Code (e in VS Code e JetBrains) le richieste che scrivi risultano mandate tramite l'SDK, quindi il report della 2.20 le contava come di uno script in «Chi ha cominciato i turni». Ora contano come tue. Un registro già sigillato tiene i turni come erano stati salvati, così il sigillo resta integro; un report costruito dal solo registro dice quanti di quei turni sono probabilmente tuoi.
- **Limiti.** L'osservazione trova associazioni, mai cause; le corse di un esperimento non sono assegnate a caso; molte caratteristiche sono stime e lo dicono; skill e agenti si leggono dal disco, quindi il runner non può ancora farli variare (né l'effort).
- **Documenti:** le note di architettura hanno *Il confronto delle sessioni*, con le quattro API nuove (`GET /api/compare`, `GET /api/patterns`, `GET`/`POST /api/kinds`, `GET`/`POST /api/experiments`) e il runner degli esperimenti.

## 2.20.0: il report di sessione

Platypus ricostruisce una sessione di Claude Code come va letto un registro da rivedere, nello spirito della tenuta dei registri e della sorveglianza umana dell'AI Act: che cosa è successo, in ordine, chi ha approvato ogni azione, che cosa ha cambiato e se si può disfare. È per chi ha fatto la sessione; Cowork resta fuori.

- **REPORT su un piano e nell'archivio.** Un pulsante nuovo sulla bacheca del piano e su ogni riga dell'archivio apre il report della sessione in un pannello sopra l'ufficio, con cinque schede: riepilogo (la sessione, da dove viene il report, i numeri, che cosa non sa), supervisione (chi è stato chiesto e che cosa ha risposto, le regole per sempre, che cosa è stato approvato senza chiedere e da chi, le azioni irreversibili approvate senza chiedere, i rifiuti di una regola, del classificatore o di un hook, le interruzioni, chi ha cominciato i turni, i messaggi di Platypus, le regole dei permessi in vigore), conseguenze, una timeline da filtrare per agente, tipo, chi ha deciso e conseguenza, ed esportazione. Un'ora in una lista porta alla sua riga nella timeline.
- **Chi ha approvato che cosa, misurato.** Claude Code scrive chi ha permesso o rifiutato ogni chiamata a uno strumento (tu una volta, tu per la sessione, tu per sempre, una regola, la modalità, il classificatore della modalità automatica, un hook). Platypus lo legge e lo segna con `=`; da un Claude Code più vecchio che non lo scrive, l'approvazione si deduce dal risultato e si segna con `Δ`. Le risposte date dall'ufficio si appaiano all'azione con lo sha256 del suo input, con il tempo di risposta; delle risposte sotto il secondo si mostra solo il numero.
- **Cinque classi di conseguenza.** Ogni azione è nessuna, reversibile, reversibile con fatica, irreversibile o non si sa, con il suo perché (un file di cui Claude Code tiene una copia, un comando che legge soltanto, un push uscito dal computer, un messaggio mandato con uno strumento MCP, un comando che Platypus non riconosce…). Sono stime: Platypus riconosce gli schemi che conosce e dice «non si sa» per il resto. Ogni classe ha un segno oltre al colore.
- **Il registro.** Una collezione nuova, `ledger`, nello storico tiene per 365 giorni un documento per ogni evento che conta, con solo lo sha256 di ogni testo e la forma di ogni comando, più una fotografia delle regole dei permessi quando cambiano. I transcript del passato si leggono una volta, dal più recente, a piccoli pezzi: il report funziona anche per le sessioni di prima della 2.20, e per quelle il cui transcript non c'è più.
- **Sigillato.** Quando una sessione è finita ed è ferma, il suo registro si lega con sha256 e se ne tiene la testa; il report dice se il sigillo è intatto, cresciuto (la sessione è stata ripresa) o cambiato. Non c'è una chiave: chi può riscrivere lo storico può riscrivere anche il sigillo.
- **Esportare e controllare.** ESPORTA scrive una cartella nuova (in Download, se non ne indichi una) con `report.json` (ogni evento legato al precedente con sha256), `report.html` (senza script, si stampa in PDF), `report.md`, `manifest.json` e `VERIFY.txt`. Il testo c'è solo se lo spunti: le tue richieste, i comandi e i parametri delle azioni, i compiti dei sottoagenti e quello che hanno riportato sono spuntati, i risultati degli strumenti no. Il testo passa dal filtro dei segreti, che non riconosce una password scritta in mezzo a una frase. CONTROLLA UN'ESPORTAZIONE, oppure `node scripts/verify-report.js <cartella>` fuori da Platypus, ricalcola i file, la catena, la testa, se Platypus conosce quella testa e se i transcript sono ancora gli stessi.
- **Documenti:** le note di architettura hanno *Il report di sessione* e le tre API nuove (`GET /api/session-report`, `POST /api/session-report/export`, `POST /api/session-report/verify`).

## 2.19.7: le sezioni del prompt di sistema, e i disegni dell'architettura

- **Il prompt di sistema si apre di nuovo nelle sue sezioni.** In una Platypus accesa da un po', la parte fissa aperta poteva mostrare i tre blocchi del prompt di sistema senza le sezioni, con la nota "Le sezioni del prompt di sistema non si leggono". I numeri della forma di una richiesta restano in memoria da un'analisi all'altra, ma le sezioni si cercavano di nuovo nei transcript, e quella ricerca poteva fallire, per esempio quando il file con la forma era uscito dalla cache. Adesso Platypus ricorda dove sta la forma e ne legge le sezioni da lì.
- **Documenti: i disegni dell'architettura.** Le note di architettura hanno tre disegni, che GitHub traccia da Mermaid: le parti e cosa passa fra loro, una richiesta di permesso dall'inizio alla fine, e il percorso di una riga del transcript fino alla pagina e allo storico. Lo schema degli strati ora dice che gli hook viaggiano su TLS e che il guscio può essere Tauri.

## 2.19.6: la parte fissa, aperta

Il pacco mostrava la parte fissa di una chiamata come un numero solo. Quando Claude Code registra la richiesta che manda (2.1.3xx), adesso si apre in ciò di cui è fatta.

- **Apri la parte fissa.** In una chiamata aperta, la riga della parte fissa ha un ▸: il prompt di sistema (i suoi blocchi, e le sezioni di ogni blocco per titolo), gli strumenti (quelli di Claude Code, un gruppo per server MCP, ogni strumento con il suo peso) e gli elenchi (skill, agenti, istruzioni dei server MCP, nomi degli strumenti differiti). I pezzi fanno la parte fissa che la chiamata mostra.
- **Cosa è cambiato dalla chiamata prima.** Quando strumenti o prompt di sistema cambiano tra due chiamate, la chiamata aperta dice cosa è stato aggiunto, tolto o cambiato di misura, e cosa è successo alla cache: è rimasta valida (solo qualcosa aggiunto in fondo), è stata riscritta (con i token scritti), oppure era comunque scaduta dopo più di un'ora.
- **Gli strumenti differiti non pesano finché non si caricano.** Gli strumenti che Claude Code carica a richiesta (`defer_loading`) viaggiano solo come nome; il loro schema si paga dentro il risultato di ToolSearch. Sono elencati a parte a 0, e il costo MCP per server non li conta più.
- **Gli elenchi non sono più promemoria.** Claude Code manda ambiente, modello, nomi degli strumenti differiti, elenchi di agenti e skill e istruzioni dei server MCP in un solo messaggio. Platypus dava a tutto il messaggio la categoria del primo pezzo, così decine di migliaia di caratteri di elenchi contavano come promemoria di sistema (o contesto degli hook). Adesso ogni pezzo ha la sua categoria: su una sessione vera i promemoria sono passati da circa 63k a 4k caratteri, e la parte fissa è cresciuta di altrettanto.
- **Documenti:** le note di architettura descrivono la divisione, gli strumenti differiti e il nuovo `fixedDetail` di `GET /api/parcel/call`; l'anatomia dei transcript corregge la nota della 2.19.1 secondo cui gli allegati di sistema non erano nella richiesta registrata.

## 2.19.5: transformers.js 4 per l'embedder ONNX

Il sesto aggiornamento di Dependabot del 2026-12-03, tenuto fuori dalla 2.19.4, ora provato con il modello vero.

- **`@huggingface/transformers` 4.3.2** (era 3.7.6) per l'embedder ONNX facoltativo, con onnxruntime-node 1.30.0 (era 1.21.0). `npm audit` di `optional/embed-onnx` torna pulito (spariscono gli avvisi di `sharp` e `tar`), e in CI il controllo di quella cartella ora ferma la build invece di segnalare soltanto.
- **L'embedder funziona con la versione 4.** Così come la proponeva Dependabot, la versione 4 rompeva il provider: prima di caricare un modello decide quali file servono guardando la revisione `main` e non quella fissata, quindi un modello installato con la 2.19.4 o prima non si caricava più («config.json non trovato») e uno installato da zero partiva senza tokenizer. Ora il worker carica il modello dalla sua cartella sul disco (la revisione fissata), e l'installazione manda ogni richiesta al commit fissato, anche quelle a `main`, poi prova il modello come farà il worker, senza rete.
- **Non serve riscaricare.** Un modello installato da una versione precedente continua a funzionare, con i pacchetti della versione 3 o della 4. Per passare alla 4 rilancia `npm run embed:onnx:install`: npm aggiorna i pacchetti (circa 480 MB, erano 380) e il modello già sul disco si usa così com'è.
- **I vettori cambiano un poco.** onnxruntime 1.30 dà allo stesso modello quantizzato numeri leggermente diversi (coseno da 0,91 a 0,97 con la 1.21 sullo stesso testo). La cache dei vettori su disco ora segna quale motore li ha fatti e riparte quando cambia, così vettori vecchi e nuovi non si mescolano mai. Calibrazione rifatta con lo stesso insieme: uguale o migliore (AUC 0,94, AUC della deriva 1), e le soglie in uso reggono.

## 2.19.4: aggiornamenti delle dipendenze

Cinque dei sei aggiornamenti proposti da Dependabot il 2026-12-03, verificati e pubblicati insieme.

- **Electron 45.5.0** (era 44.9.3): Chromium 156 e Node.js 24.22. Nessuno dei cambiamenti che Electron 45 rende incompatibili tocca Platypus: il preload carica solo `electron`, ogni `window.open` è rifiutato e `safeStorage` non si usa.
- **Shell Tauri:** `sha2` 0.11.1 (era 0.10.9; l'HMAC della stretta di mano con il motore torna ancora con i suoi vettori noti), `windows-registry` 0.101.0 (era 0.6.1; avvio all'accesso e notifiche su Windows), e lo strumento di build `@tauri-apps/cli` 2.13.0 (era 2.12.5).
- **Strumenti per le release:** `resedit` 3.1.1 (era 3.1.0), mai incluso nell'app.
- **Finestra Electron nelle prove isolate:** con `PLATYPUS_DATA_DIR` impostata (prove, cicli di sviluppo) la finestra non cerca più le vecchie preferenze di Agent Office nel profilo Windows vero; con un `USERPROFILE` temporaneo quella ricerca lanciava un errore e la finestra non si apriva. La shell Tauri teneva già le sue preferenze in `PLATYPUS_DATA_DIR`.
- **Non ancora:** `@huggingface/transformers` 4 per l'ONNX opzionale. Le prove usano un modulo finto al suo posto, quindi un verde non dice niente sulla versione 4; aspetta una prova con un modello vero.

## 2.19.3: piccole correzioni

Quattro piccoli bug rimasti dopo la 2.19.2.

- **Gli avvisi della CI e dell'app non sono il tuo prompt.** Un avviso della CI di una pull request (`<ci-monitor-event>`), un avviso dell'app desktop (`<side-sessions-event>`, `<desktop-app-activity>`) o una notifica di un task contavano come tuo prompt quando arrivavano come semplice messaggio dell'utente o come comando in coda. Ora vanno fra i promemoria di sistema, e il riassunto che l'app desktop aggiunge dopo una compattazione va nel riassunto. La divisione ricostruita e quella esatta (`≡`) sono d'accordo.
- **Un promemoria con attributi è un promemoria.** `<system-reminder id="…">` non era riconosciuto come promemoria di sistema, e quello che portava poteva finire nel tuo prompt.
- **Le sessioni passate si rileggono.** Lo storico salvato prima della 2.19.2 teneva la divisione vecchia, e "Le tue parole nel pacco" del Libro restava alta per le sessioni passate. Ora Platypus riscrive quelle chiamate in sottofondo, una sessione alla volta e nel solito limite di ogni passata, dai transcript ancora sul computer; una chiamata il cui transcript non c'è più tiene i suoi numeri. Le chiamate salvate dalla 2.19.2 non si rileggono: lì un avviso della CI conta ancora come tuo prompt (circa lo 0,1%).
- **La busta non vola più dietro la bacheca.** Una busta il cui arco attraversava la bacheca del piano spariva dietro di lei: ora vola piatta, o fa il giro sotto la bacheca.
- **Shell Tauri:** `serde_json` da 1.0.154 a 1.0.157, per due segnalazioni pubblicate il 2026-12-06 (RUSTSEC-2026-0649, RUSTSEC-2026-0650).

## 2.19.2: le tue parole sono tue

Dopo la 2.19.1, una sessione con un team di agenti mostrava il tuo prompt a circa il 30% di ogni pacco. Le parole non erano tue: i messaggi che i compagni mandano al capo arrivano come testo dell'utente, e Platypus li contava come tuo prompt. In quella sessione i tuoi prompt erano lo 0,1%.

- **Una categoria nuova, i messaggi di altri agenti** (verde). I messaggi dei compagni (`<teammate-message>`), degli altri agenti (`<agent-message>`) e delle altre sessioni (`<cross-session-message>`) hanno il loro colore nelle barre, nel pacco aperto e nella legenda, anche quando arrivano come comando in coda mentre l'agente lavora.
- **Il tuo prompt è solo quello che hai scritto.** Dove Claude Code dice da dove viene un messaggio (`origin`, nella 2.1.3xx), conta come tuo prompt solo un messaggio scritto o accettato da una persona; un messaggio di un altro agente va nella sua categoria, una notifica di sistema fra i promemoria. La divisione ricostruita e quella esatta (`≡`) lo leggono allo stesso modo.
- **Verificato sulle sessioni vere di questo progetto** (solo numeri, niente tenuto): la sessione con il team passa dal 26% di "tuo prompt" allo 0,1%, con il 26% di messaggi di altri agenti; nelle altre il tuo prompt è ora fra lo 0 e il 3%.
- **Attenzione:** lo storico già salvato tiene la divisione vecchia, quindi "Le tue parole nel pacco" del Libro resta alta per le sessioni passate finché non escono dai 180 giorni. Le prove dell'asse del tempo non dipendono più dal giorno in cui girano.

## 2.19.1: il pacco, reso chiaro

Dopo la 2.19 il dente di sega era difficile da leggere, e gli orari delle chiamate non sembravano tornare con le sessioni sullo schermo. La 2.19.1 rende il pacco più chiaro, corregge due motivi per cui gli orari potevano sembrare sbagliati (una pagina vecchia di chiamate, orari senza data), e legge la richiesta come Claude Code la registra.

- **Il dente di sega ha un asse del tempo.** Gli orari sotto le barre (con la data quando non è oggi o la sessione dura più giorni), l'inizio, la fine, e "adesso" mentre la sessione è viva. Una pausa più lunga di 5 minuti, la vita normale della cache del prompt, interrompe l'asse con la sua durata ("pausa 43 min"); passandoci sopra si legge che la chiamata dopo riscrive la cache. Le compattazioni dicono che cosa hanno fatto ("compattazione 97k → 19k"). Tutti e due gli assi dicono la loro unità, e una frase sopra il grafico dice come leggerlo.
- **Quale sessione, quale agente.** Una riga sopra il grafico nomina la sessione, l'agente (principale o sottoagente) e l'ora della sua prima chiamata, così una discrepanza si vede subito.
- **Prima le chiamate più recenti.** In una sessione con più di 2.000 chiamate la vista mostrava le prime 2.000, e il pacco detto "l'ultima" poteva essere vecchio di ore. Ora si apre sull'ultima pagina. Le righe dei sottoagenti trovate nel file del capo (transcript più vecchi) non contano più come chiamate del capo.
- **Esatto dove Claude Code registra la richiesta.** Claude Code 2.1.3xx scrive la richiesta che manda. Dove la richiesta di una chiamata è completa (tutte le chiamate delle due sessioni vere su cui è stato verificato), il pacco aperto la divide secondo il testo spedito davvero e segna quei numeri `≡ esatto` (i token sono sempre stimati dai caratteri e riportati al totale misurato); altrimenti dice perché e tiene la stima della 2.19. I messaggi che mancano nel file si cercano nella sessione del capo, nei sottoagenti fratelli e nelle altre sessioni del progetto, solo quando apri una chiamata e con un limite fisso.
- **Quanto costano i tuoi server MCP.** Il pacco aperto elenca ogni server MCP con i suoi strumenti, i token che aggiunge a ogni chiamata, e il totale della sessione con quanto veniva dalla cache (stimati dalla lunghezza delle descrizioni e degli schemi dei suoi strumenti); gli strumenti di Claude Code e il prompt di sistema sono a parte. Solo numeri e nomi dei server.
- **Riletto con l'occhio di chi legge:** la tabella dell'affitto mostra l'affitto, la sua unità e il suo periodo; i nomi del motore (`nested_memory` e simili) non arrivano più sullo schermo; ogni quantità dice "token"; la legenda nomina ogni colore e segno e si vede anche nelle finestre piccole; la riga su quanto sbagliano le stime ora compare; le lettere usano i segni del pacco; le buste sono spiegate; la lista della posta aggiunge le lettere che l'ufficio ha visto ma che nessuna chiamata `Agent` del transcript ha fatto partire (agenti di un workflow o di un team).
- **Verificato su due sessioni vere** (solo struttura e numeri, niente conservato): ogni chiamata si legge in modo esatto, e rispetto alla divisione esatta le stime della 2.19 tengono per la memoria, i risultati degli strumenti e il riassunto; il tuo prompt torna nella maggior parte delle chiamate ma in alcune è contato meno (−34% in media in una sessione); il contesto degli hook non torna in nessuna delle due direzioni e resta una stima; la parte fissa e i promemoria di sistema risultano più alti del 15–36% e del 90–180%, perché la 2.19 conta promemoria che non sono nella richiesta registrata da Claude Code (la richiesta spiega il totale misurato senza di loro). Le regole della 2.19 restano come sono: correggerle cambiava appena la parte fissa.
- **Attenzione:** il formato della richiesta di Claude Code non è documentato: la 2.19.1 lo legge come ricostruito e verificato su quelle due sessioni, e un Claude Code futuro potrebbe cambiarlo. Una chiamata non esatta tiene la stima della 2.19, e lo storico tiene i numeri della 2.19.

## 2.19.0: il pacco

Ogni volta che un agente lavora, Claude Code manda a Claude un pacco: le istruzioni, gli strumenti, i tuoi file di memoria, tutta la conversazione fin lì, ogni file letto e ogni output di comando, e in fondo, piccole, le tue parole. La 2.19 apre quel pacco. È ricostruito dai transcript che hai già sul computer, senza altri strumenti e senza rete, e ogni numero dice onestamente come è stato ottenuto.

- **La vista PACCO** nella mappa della realtà: una barra per ogni chiamata a Claude, che cresce di chiamata in chiamata e cade a ogni compattazione, con il limite del contesto del modello come una linea. Il tuo prompt è giallo acceso, così si vede quanto è sottile; il contesto di Platypus ha il suo colore. Clic su una barra per aprire il pacco: di che cosa è fatto, quanto veniva dalla cache, che cosa è tornato, il costo indicativo, e i blocchi per peso. Il testo di un blocco si legge dal transcript solo quando lo chiedi, e non si tiene.
- **L'affitto.** Un file letto resta nella conversazione e viaggia di nuovo in ogni chiamata dopo, fino a una compattazione. La vista elenca i blocchi più pesanti per affitto: "questo Read di `package-lock.json`: 40k token, ha viaggiato in 33 chiamate".
- **Misurato, derivato, stimato.** I totali e gli output sono misurati, come li ha scritti Claude Code; la parte fissa e il peso di ogni risultato di uno strumento vengono dalle differenze tra le chiamate; il resto è stimato dalla lunghezza del testo, con i caratteri per token calibrati sulla sessione stessa. Ogni numero ha il suo segno (`=`, `Δ`, `~`). Su sessioni sintetiche di cui si conosce la verità la parte fissa è entro il 2% e le stime entro l'1,4–3,5% in media.
- **La posta interna.** Quando un capo affida un compito a un sottoagente, una busta attraversa l'ufficio da scrivania a scrivania, grande quanto la lettera; una più sottile torna con il risultato. Un clic per leggere la lettera, quanto ha letto il sottoagente e quanto poco ha restituito ("letti 186k, restituiti 600"). "Posta della sessione" sulla bacheca le elenca tutte, per peso o per rapporto.
- **Le sessioni Cowork locali** hanno anche loro il pacco. La chat su claude.ai e le sessioni Cowork nel cloud non lasciano file sul computer: la vista lo dice.
- **Costo:** prezzi indicativi per modello, datati, in `src/core/parcel/prices.json`; con un abbonamento (il valore di base, in Opzioni → Costi e report) la vista mostra un costo equivalente, non denaro speso.
- **Storico:** i numeri di ogni chiamata (mai testo) restano 180 giorni in una nuova collezione `parcels`, e la scheda STORIA del Libro ha cinque metriche in più: la quota della parte fissa, la quota dei risultati degli strumenti, l'affitto del contesto per sessione, le compattazioni per ora di lavoro e la quota delle tue parole.
- **Un nuovo tipo di lezione, `heavy-read`:** quando leggere intero un file (un lockfile, un log grande) o un tipo di strumento continua a prendere una quota grande del contesto in un progetto, il Libro lo impara e il Nonno lo dice quando un agente sta per rifarlo: "usa offset/limit o grep". Una nuova funzione del feedback, *dieta del contesto*, direbbe la stessa cosa all'agente prima di una lettura intera; nella 2.19 gira solo all'ombra ed è spenta di base.
- **Provato su sessioni vere** (solo la struttura, niente tenuto): il pensiero di una chiamata viene dal conteggio dell'API, un sottoagente che lavora in background risponde con la sua notifica e non con la ricevuta, il contesto ereditato da un fork si vede come tale, le righe che una compattazione tiene contano ancora, e quello che Claude Code registra ma non manda (risposte degli hook, istantanee) resta fuori. Su quelle sessioni le stime sbagliano in media del 17–25%, da circa il 50% di prima.
- **Da sapere:** il pacco è ricostruito da quello che i transcript registrano: quello che Claude Code aggiunge e non salva (alcuni promemoria di sistema) compare come un resto non attribuito, e la divisione dentro la parte fissa (prompt di sistema, strumenti) non si vede. Il primo sguardo a una sessione molto grande richiede un momento.

## 2.18.0: chiuso a chiave

Platypus legge le tue sessioni di Claude Code, scrive qualche riga nel `CLAUDE.md` quando glielo chiedi, apre cartelle e terminali, e ascolta su una porta locale. La 2.18 è una revisione di sicurezza di tutto questo, fatta come un'azienda tiene un registro dei rischi: un modello delle minacce, otto revisori, un verificatore che ha provato a smontare ogni problema e ogni correzione, e una prova per ogni correzione. Niente di quello che usi ogni giorno cambia aspetto; alcune cose che prima erano aperte ora sono chiuse a chiave.

- **L'API dell'ufficio è chiusa a chiave.** Prima qualunque programma del computer (anche di un altro utente) poteva leggere lo stato dell'ufficio o rispondere a una richiesta di permesso attraverso la porta locale. Ora il motore risponde solo alla sua finestra e ai processi che dimostrano di appartenere alla stessa installazione: una chiave segreta resta nella cartella dei dati e non viaggia mai. Una pagina web non poteva già fare niente, e continua a non poterlo fare.
- **Anche gli hook sono chiusi a chiave.** Claude Code raggiunge Platypus con una connessione locale cifrata e legata alla chiave di Platypus, così un programma che prende la porta mentre Platypus è chiuso non può né rispondere a un permesso né leggere quello che mandano gli hook. Gli hook già installati si aggiornano da soli all'avvio dell'ufficio.
- **I nomi delle cartelle restano nomi.** Il nome di una cartella o di un progetto non può più diventare parte di un comando, e «riprendi» non lancia più un programma che un progetto porta nella sua cartella. Si aprono e si riprendono solo cartelle locali vere: niente percorsi di rete, niente file.
- **Le lezioni restano dati.** Quello che Platypus impara dalle sessioni arriva all'agente e al `CLAUDE.md` attraverso un filtro solo: niente caratteri nascosti, niente Markdown che esce dal suo posto, niente import di file, niente commenti HTML. L'anteprima della sezione del `CLAUDE.md` elenca quello che è stato lasciato fuori o cambiato, e si scrive esattamente il testo dell'anteprima.
- **I segreti restano fuori dallo storico.** I segreti si tolgono prima di tagliare un estratto, la forma dei comandi si ferma prima di tutto quello che sembra una password o un token, e dimenticare un progetto svuota anche la cache dei suoi testi.
- **Più robusto con dati strani.** Righe di trascrizione rotte o enormi, tipi di agente che si chiamano come le parti interne di JavaScript, righe d'errore lunghissime: nessuna ferma più il motore o le statistiche.
- **Il modello neurale facoltativo è fissato**: si scarica da una revisione precisa e si controlla con il suo SHA-256; un file diverso non si installa.
- **Per chi sviluppa:**
  - [`SECURITY.md`](SECURITY.md) dice come segnalare un problema in privato; il modello delle minacce e il registro dei rischi sono in [`docs/security/`](docs/security/) (in inglese), con i rischi accettati e la data in cui si rileggono (2027-05-31);
  - `scripts/security-test.js` ha una prova per ogni correzione e gira con `npm test`;
  - un job nuovo della CI fa `npm audit`, `cargo audit`, la ricerca di segreti nella storia, il controllo dei caratteri Unicode nascosti e un minuto di fuzzing; Dependabot propone gli aggiornamenti; `CODEOWNERS` copre i file che guidano gli agenti;
  - gli strumenti per costruire le release hanno il loro lockfile in `tools/build` (`npm run dist:tools` ci fa `npm ci`).

**Che cosa cambia rispetto a quello a cui eri abituato**: un indirizzo dell'ufficio scritto a mano nel browser mostra un avviso «chiuso a chiave» (aprilo dall'app, da «Apri nel browser» dell'icona o con `npm run web`); le sessioni di Claude Code già aperte quando hai aggiornato tengono gli hook vecchi, che Platypus ora rifiuta: chiudile e riaprile; gli hook del feedback ora sono comandi `curl` come gli altri (`--curl` non c'è più); Y, E e N non rispondono a un permesso che è in vista da meno di mezzo secondo, e un tasto tenuto premuto non risponde; un'opzione nuova, spenta di base, segue anche gli altri utenti Linux di WSL, root compreso (prima si seguivano tutti); l'esportazione dello storico rifiuta una cartella che ha già un'esportazione; la conferma di «dimentica questo progetto» ha una frase in più.

## 2.17.0: una mano sola

Platypus è cresciuto un pezzo alla volta: l'ufficio, la mappa, il Libro, il Nonno, le opzioni. La 2.17 guarda tutto con occhi nuovi e gli dà una mano sola. L'ufficio è lo stesso ufficio anni 80 in pixel art; è più ordinato, più leggibile, e ci si orienta meglio. Una squadra di revisori ha passato 54 schermate in due lingue e quattro dimensioni di finestra, e quello che ha trovato è sistemato qui.

- **Un solo aspetto.** Ogni colore viene dagli stessi sedici, più tre scuri per gli sfondi (il legno, la trama e il cielo ne tengono qualcuno loro). Il font a pixel si usa solo a 8 e 16 px, dove è nitido; il testo da leggere è più grande; niente è più piccolo di 8 px. «finito» non si legge più «fnito»: il font del testo univa «fi» e «ff».
- **Una sola famiglia di pannelli.** La mappa, il Libro, le opzioni, l'aiuto, la scheda dell'agente, le SQUADRE e l'archivio hanno la stessa cornice, la stessa riga del titolo, lo stesso pulsante di chiusura vero da 24 px, lo stesso tipo di schede e di pulsanti. Ognuno tiene il suo colore, come prima: verde la mappa, marrone il Libro, rosa l'aiuto.
- **Lampade sulle scrivanie.** Una pozza di luce attorno a ogni scrivania occupata e il bagliore dei monitor: si vedono quando la sera l'ufficio abbassa le luci. Non costano niente di misurabile.
- **Una barra del titolo che ci sta.** In una finestra stretta i contatori e i pulsanti che non entrano escono interi, mai tagliati a metà, e i pulsanti della finestra restano raggiungibili fino a 380 px. Il tabellone dell'atrio usa tutta la larghezza di una finestra grande e non scorre più di lato.
- **Un giro guidato al primo avvio**: cinque passi (piani e personaggi, permessi, la mappa e dove sta la bolla, il Libro, i pulsanti della barra con i loro tasti). Si può saltare, e rifare da **?**, dalle opzioni o dall'atrio vuoto.
- **L'aiuto dice tutto**: ogni tasto, e che cosa vogliono dire i segni (timbri, sudore, cicatrici, vestiti, età e mantelli, il Nonno, il gatto, le Risorse umane, il collega fastidioso).
- **La mappa della realtà si trova e si legge meglio.** Un pulsante **MAPPA** sulla bacheca del piano, accanto a LIBRO e SQUADRE. Le quattro viste hanno nomi semplici, con i vecchi sotto e una riga che dice a che cosa serve ognuna: **DOVE LAVORA** (territorio e traiettoria), **COSA HA IN TESTA** (bolla e stella polare), **DICE IL VERO?** (mappa contro territorio), **SORPRESE**.
- **Un permesso a cui si può sempre rispondere.** Il fumetto che chiede resta dentro la vista. Quando l'agente è fuori vista o su un altro piano, una striscia dice quanti aspettano e ti ci porta. Da tastiera: **Y** sì, **E** sempre, **N** no. Sotto SEMPRE una riga dice che cosa vuol dire: che cosa copre «sempre» lo decide Claude Code, non Platypus (il vecchio «in questa sessione» non era esatto). La spiegazione lunga di un rischio si ferma a tre righe, e ogni livello ha il suo segno (**!**, **!!**, **!!!**) oltre al colore.
- **Gli hook dalla finestra.** HOOK ON / OFF si vede anche in finestre più strette, e un clic spiega che cosa sono gli hook e come collegarli. Lo dice anche l'atrio vuoto.
- **Opzioni**: un titolo che resta fermo, un elenco «vai alla sezione», caselle disegnate a pixel, menu a tendina non più tagliati.
- **Modalità mini.** Uscendo, la finestra torna esattamente com'era, massimizzata compresa, in tutti e due i gusci; in Electron la finestra non cresce più di un paio di pixel a ogni andata e ritorno (o a ogni spostamento) su uno schermo scalato al 125%. La striscia mostra prima chi aspetta, l'azione prima del nome, quanti aspettano e quanti altri non ci stanno.
- **Il gatto ha una vita.** Lasciava la sala creativa solo per un agente bloccato o che continuava a sbagliare, quindi nelle sessioni vere sembrava dormire per sempre. Ora ogni qualche minuto si sveglia, va alla scrivania di qualcuno, resta un po' e torna a dormire. Gli agenti in difficoltà vengono sempre prima, e torna indietro se la difficoltà finisce mentre cammina.
- **Il meteo anche a batteria.** Pioggia, neve, sole e nuvole che si muovono restano alle finestre con il risparmio energetico, a un passo più lento. Coriandoli e altre decorazioni continuano a riposare.
- **Per tastiera e lettore di schermo.** Un anello di fuoco visibile; il fuoco entra in un pannello quando si apre e torna indietro quando si chiude; le righe del tabellone, della ricerca e della striscia mini si aprono con Invio; **[** e **]** (oppure **,** e **.**, più comodi sulla tastiera italiana) passano tra schede e viste; una nuova richiesta di permesso viene annunciata; il contrasto del testo è almeno 4,5:1. Se il sistema chiede meno movimento, lampeggi e decorazioni si fermano e l'ufficio disegna a 15 fotogrammi al secondo.
- **Italiano e inglese.** Gli errori del motore sono detti nella lingua dell'ufficio e dicono che cosa fare («Ollama non risponde: avvialo…»), singolare e plurale concordano, l'inglese usa un nome solo per ogni cosa.
- **Correzioni più piccole**: il ticker dimentica le righe della demo quando la demo si spegne; le schede dell'atrio si riaprono dopo un avanti e indietro; l'archivio ha le sue piastrelle; gli stati vuoti dicono che cosa fare.
- **Sicurezza**: le pagine non ammettono più stili in linea (`style-src 'self'` nella content security policy; SEC-XSS-3 della revisione di sicurezza).
- **Per chi sviluppa:**
  - colori, misure, spazi e durate stanno in `renderer/tokens.css` e `renderer/palette.js`; `npm test` fallisce per un colore scritto altrove, per uno stile in linea, e se un font perde le maiuscole accentate dell'italiano;
  - `node scripts/tour.js` porta l'ufficio in 54 stati con la demo e fotografa ognuno in quattro dimensioni e due lingue, con un foglio di provini (`--only`, `--day`, `--root` per un altro worktree);
  - `npm test` ora esegue il gatto vero su un piano finto, le misure della modalità mini su una finestra finta e l'intestazione della content security policy; una prova lanciata da sola non può più finire prima e sembrare verde; `PLATYPUS_TEST_PORT` sceglie la porta delle prove;
  - le segnalazioni della revisione sono in `docs/plans/2.17-visual-findings.md`, con le immagini prima e dopo in `docs/review/2.17/`.

**Che cosa cambia rispetto a quello a cui eri abituato**: la striscia mini mostra tre righe invece di quattro (più i conteggi); il titolo dell'atrio sta sopra le schede; il pannello delle opzioni è più largo; i numeri del tabellone sono allineati a sinistra; gli angoli scuri dell'effetto CRT non ci sono più (le righe restano); le voci fatte sulla lavagna sono grigie; le viste della mappa hanno nomi nuovi.

## 2.16.0: più leggero

Un ufficio in pixel art non dovrebbe tenere occupato un computer. La 2.16 non aggiunge quasi niente che si veda: fa le stesse cose con molto meno. L'ufficio ora usa una frazione della CPU che usava, un po' meno memoria e un decimo del traffico tra il motore e la finestra; e una nuova modalità di risparmio energetico lo alleggerisce ancora nella modalità mini e a batteria.

- **L'ufficio disegna solo quando qualcosa cambia.** Su un piano dove nessuno si muove, ridisegna solo quando tocca al passo successivo di un'animazione, e nel frattempo si ferma invece di ridisegnare lo stesso quadro a ogni aggiornamento dello schermo.
- **Circa 60 fotogrammi al secondo sugli schermi veloci.** L'ufficio e la mappa della realtà disegnavano a ogni aggiornamento dello schermo, fino a 240 volte al secondo; ora circa 60 (qualcosa in più sugli schermi a 144 e 165 Hz, come prima a 100 Hz o meno). I personaggi camminano alla stessa velocità. La rotazione del cubo e della bolla della mappa e l'ondeggiare dei coriandoli dipendevano dallo schermo e andavano fino a quattro volte più veloci sugli schermi veloci; ora vanno alla stessa velocità dappertutto, quella di uno schermo a 60 Hz.
- **La mappa della realtà, il Libro e la modalità mini costano molto meno.** L'ufficio non viene più disegnato sotto la mappa aperta né mentre la modalità mini lo nasconde (il bordino attorno alla mappa si ridisegna una volta al secondo). Nella mappa disegnano a ogni fotogramma solo il cubo e la bolla che ruotano; gli altri grafici si ridisegnano quando qualcosa in loro cambia, o una volta al secondo.
- **Pioggia e neve a 10 fotogrammi al secondo** (scelta di Max), con la stessa velocità di caduta; un piano sotto la pioggia non si ridisegna più a ogni fotogramma. Il lampo del temporale dura 100 ms invece di 90.
- **Accanto al Libro o al pannello SQUADRE, l'ufficio si ridisegna una volta al secondo** (scelta di Max). Torna a pieno ritmo per un secondo quando il mouse ci passa sopra, subito dopo un ridimensionamento o un cambio di piano, e quando il pannello si chiude.
- **Il motore manda solo quello che è cambiato.** La finestra riceve lo stato intero una volta, quando si collega, e poi solo le differenze, invece dello stato intero circa due volte al secondo: il traffico con la demo piena passa da 82,5 a circa 8 KB/s. Senza nessuna finestra collegata, non prepara proprio niente.
- **L'osservatore dei transcript non rilegge più tutto.** Rileggeva i dettagli di ogni sottoagente mai seguito ogni 2,5 secondi e rielencava ogni cartella di sessione ogni 4: con migliaia di vecchie sessioni sul disco poteva prendere più del 10% di un core e fermare il motore per un quarto di secondo ogni volta. Ora legge solo quello che può essere cambiato (in una prova con 3000 vecchie sessioni, 10–14% → 2,5–5,6% di un core, fermate 236–270 → 22–26 ms). Un caso è più lento, accettato da Max: una vecchia sessione ripresa senza l'elenco delle sessioni attive (Claude Code vecchio, WSL, una seconda cartella di Claude), quando il sistema perde l'avviso di modifica del file, può metterci fino a 30 secondi a comparire invece di circa 2. Claude Code recente scrive l'elenco delle sessioni attive, e allora la sessione compare entro 5 secondi.
- **L'hook di Stop risponde prima.** Prima di giudicare un turno, l'hook di feedback leggeva ogni transcript seguito; ora legge solo la sua sessione: circa 1 ms invece di 11–100 ms, secondo quanti file sono seguiti. In una seconda cartella di Claude e in Cowork ora giudica il turno anche sulle sue ultimissime righe, pure quando l'osservatore dei file è in ritardo.
- **Risparmio energetico**, in OPZ → VITA D'UFFICIO → *Risparmio energetico*: *Automatico* (di base), *Acceso* o *Spento*. Quando è acceso, l'ufficio disegna al massimo 15 fotogrammi al secondo; niente meteo alle finestre; niente coriandoli (lo striscione, le braccia alzate e il suono restano); le animazioni decorative stanno ferme (i pacchetti sui cavi, le nuvole, le stelle e le luci della città di notte, i battiti di ciglia, il vapore del caffè, i luccichii, le luci dell'albero di Natale); tutto quello che ti dice qualcosa continua a muoversi (le persone, gli stati, i monitor, i fumetti, gli allarmi, le lavagne, l'ascensore). La mappa della realtà si aggiorna ogni 6 secondi invece che ogni 2 e disegna al massimo 15 fotogrammi al secondo. *Automatico* lo accende nella modalità mini e, se il sistema lo dice, quando il computer va a batteria (Electron su ogni sistema, il guscio Tauri solo su Windows). Con la demo piena abbassa ancora la CPU di circa il 40% (47,7 → 27,1% di un core).
- **Correzioni alla modalità mini.** Nel guscio Tauri entrare nella modalità mini non blocca più la finestra (si bloccava dalla 2.12). In tutti e due i gusci il pulsante di ingrandimento sulla striscia mini ora riporta l'ufficio intero, non solo la finestra intera.
- **Per chi sviluppa:**
  - `npm run perf` misura la finestra su scenari fissi (idle, busy, map, mind, book, hidden, widget, energy, energy-busy, soak, o il motore da solo), con un seme fisso, 3 giri e la mediana: memoria e CPU per processo, fotogrammi, traffico SSE, event loop, primo disegno. Gira isolato (porta, cartella dei dati e home temporanea sue) e scrive un file JSON e una tabella markdown. Vedi la sezione Prestazioni di [docs/ARCHITETTURA.md](docs/ARCHITETTURA.md#prestazioni);
  - `npm test` ora comprende un budget: il motore fa girare la demo piena per 60 secondi e fallisce se lo stato, il traffico, la memoria o il ritardo dell'event loop vanno ben sopra quelli di oggi. Ci mette circa 70 s invece di 40;
  - la CI ha un job `perf` su Windows che fa girare lo scenario busy, salva le tabelle e le confronta con `docs/plans/perf-reference.json`; per ora avvisa soltanto, finché il riferimento non ha i numeri delle macchine di GitHub;
  - `/events` manda lo stato intero alla connessione e poi eventi `patch`; li applica `src/core/state-patch.js` (servito come `/state-patch.js`);
  - `PLATYPUS_NO_WSL=1` salta le sessioni di WSL, e con `PLATYPUS_DATA_DIR` impostata Electron non riscrive più il collegamento nel menu Start, così le prove isolate lasciano stare quelli veri.

**Prima e dopo**, misurato con `npm run perf` sullo stesso portatile Windows (Ryzen 9 9955HX, schermo a 240 Hz), Electron, la demo con un seme fisso, 3 giri, mediana. La CPU è in % di un core per tutta l'app (motore, finestra, GPU), quindi sopra il 100% usa più di un core.

| | 2.15 | 2.16 |
|---|---|---|
| CPU, finestra ferma, niente in movimento | 84,0% | 9,0% |
| CPU, demo piena | 137,1% | 47,7% |
| CPU, mappa della realtà aperta | 167,2% | 34,4% |
| CPU, Libro aperto | 140,5% | 22,5% |
| CPU, modalità mini | 79,2% | 8,6% |
| CPU, finestra ridotta a icona | 6,8% | 6,7% |
| Traffico motore → finestra, demo piena | 82,5 KB/s | 8,4 KB/s |
| Memoria, demo piena | 576,5 MB | 534,5 MB |

- **Che cosa non è stato raggiunto, o non è stato misurato:**
  - **La memoria è scesa meno di quanto sperato.** Una finestra Electron vuota prende già circa 350 MB, e quasi tutto quello che Platypus aggiunge è memoria del motore del browser per disegnare, non dati di Platypus (pochi MB); l'obiettivo è stato rivisto da −12% a −5%.
  - **Con niente in movimento**, la finestra e il suo processo GPU prendono ancora qualche % di un core su uno schermo a 240 Hz, circa il 7,5%; l'obiettivo del 5% si raggiunge solo con il risparmio energetico acceso (4,3%). Ridotta a icona è il 4,5% invece del 4% sperato: il solo processo GPU tiene circa il 2–3%, qualunque cosa faccia la pagina.
  - **La memoria in una sessione lunga** non è stata misurata: la prova di 30 minuti che mostrerebbe una crescita lenta è stata rimandata.
  - Il guscio Tauri usa la stessa pagina e lo stesso motore, quindi valgono gli stessi cambiamenti; è stato misurato una volta con la demo piena, con un metodo più semplice di quello della tabella: 38,9% di CPU, 638 MB (solo indicativo). Il risparmio energetico in Tauri non è ancora stato provato a batteria.

## 2.15.0: l'interruzione

La 2.14 ha insegnato a Platypus a vedere le azioni difficili da disfare e ad avvisare. La 2.15 gli lascia fermare la mano, se vuoi, progetto per progetto.

- **L'interruzione, per progetto.** Nella scheda PAURE del Libro un progetto sceglie: **spenta** (di base: Platypus avvisa soltanto), **sempre**, oppure **automatica**. Quando agisce, prima di un'azione irreversibile fatta senza prudenza (un push su `main` senza un'occhiata prima, `rm -rf` fuori dal progetto, `DROP TABLE`, `terraform apply` senza plan…) Claude Code toglie l'approvazione automatica e ti chiede, mostrando il perché: "Platypus (guardia): IRREVERSIBILE (probabile): spinge sul branch principale… Confermi?". Platypus non risponde mai «no» al posto tuo e non cambia mai il comando.
- **Modalità automatica.** Platypus stima se c'è qualcuno che può rispondere: chiede solo in una sessione interattiva (riga di comando, app desktop, IDE, Cowork) in cui hai scritto negli ultimi 30 minuti, e non per un sottoagente in background. Altrimenti lascia partire l'azione, avvisa soltanto, e nel Libro resta che avrebbe chiesto. Nel dubbio non chiede: è una stima, e lo dice.
- **Perché non sempre «sempre»:** in una sessione dove nessuno può rispondere (uno script con `claude -p`, un agente in background) Claude Code trasforma la domanda in un rifiuto automatico, e dall'hook Platypus non può riconoscere una sessione così. *Sempre* lo dice, e prima di sceglierlo chiede una conferma.
- **Regole normali qui.** *NORMALE QUI* accanto a una regola («qui `terraform apply` è normale») zittisce sia l'interruzione sia il messaggio della paura per quel progetto; *ANNULLA* torna indietro.
- **Che cosa serve:** gli hook di feedback con `PreToolUse`, come nella 2.14; la scheda PAURE dice quando mancano o sono della 2.13. Se Platypus è chiuso o lento, Claude Code prosegue come se l'interruzione non ci fosse.
- **La paura che avvisa resta com'era.** Platypus non è una protezione: riconosce schemi noti e può non vedere quello che non conosce.

## 2.14.0: la paura e il Nonno

Un agente non ha istinto di sopravvivenza: per lui `git reset --hard` pesa come `ls`. La 2.14 gli presta una paura da fuori, e fa del Nonno il custode di quello che non si può disfare. Platypus non è una protezione: riconosce schemi noti, dice "probabile", e può non vedere quello che non conosce.

- **Classificatore del rischio.** Ogni azione viene letta, mai eseguita, e prende un livello: attenzione (un lockfile, una dipendenza, la CI), pericolo (`git reset --hard`, `git clean -fd`, `rm -r` di quello che git forse non conosce, `sudo`), irreversibile (un push su `main`, un force push su un branch condiviso, `rm -rf` fuori dal progetto, `DROP`/`TRUNCATE`/`DELETE` senza `WHERE`, `terraform apply`, `npm publish`, uno strumento MCP che manda, paga o cancella, segreti letti e poi una chiamata di rete). Capisce bash, PowerShell e cmd, le virgolette, `bash -c`, `sudo`, `xargs`, gli heredoc, e non grida al lupo su `rm -rf node_modules`, un push su un branch di lavoro o `DELETE … WHERE id = …`.
- **Prudenza.** Prima di un'azione rischiosa Platypus guarda che cosa ha fatto l'agente: ha guardato prima, ha fatto un commit o una copia, ha provato a vuoto, è partito da un albero pulito, o gliel'ha chiesto l'utente. Senza abbastanza prudenza è una *paura mancata*.
- **Nell'ufficio:** un agente prudente suda; uno con una paura mancata resta calmo, e il Nonno va alla sua scrivania, gli mette una mano sulla spalla e ci sbatte sopra il timbro PERICOLO o IRREVERSIBILE. Opzione *Paura* in OPZ, accesa di base: osserva soltanto.
- **Cicatrici.** Quando dopo un'azione rischiosa si vede un danno (un file che c'era e non c'è più, errori nuovi su quel file, `git reflog`, "hai cancellato…"), l'evento viene segnato e il Libro riceve una *cicatrice*: "Qui `rm -r <path>` ha già distrutto del lavoro su `data/export`. Prima di rifarlo: fai un commit o una copia." Il Nonno racconta prima le cicatrici; si dimenticano in 90 giorni invece di 30. Una cicatrice vista solo nelle tue parole resta un'osservazione finché non si ripete.
- **Il fumetto dei permessi** e la notifica del sistema dicono quanto è rischiosa l'azione, perché, quale prudenza manca e se si torna indietro. SEMPRE su un'azione irreversibile chiede una conferma in più.
- **La paura prestata all'agente.** Una nuova funzione di feedback, *La paura*, dice all'agente, subito dopo un'azione rischiosa senza prudenza, che cosa ha rischiato e che cosa fare adesso (Claude Code passa il contesto degli hook insieme al risultato dell'azione, quindi non può fermarla), una volta per regola per sessione. **In ombra di base**, così prima si misura; *esperimento* confronta i due gruppi nel Libro. Gli hook di feedback ora comprendono `PreToolUse`: se li hai installati con la 2.13, installali di nuovo.
- **Report, Libro, storico:** le paure mancate per agente e le cicatrici del giorno nel report; una scheda PAURE nel Libro (per livello e per regola, cicatrici, l'esperimento sul messaggio); azioni rischiose, paure mancate e cicatrici come metriche dello storico.
- **La demo** lo recita sul piano di isms-docs ogni quattro minuti, con tre mesi di storico finto della paura. Non lancia mai un comando.
- **Privacy:** lo storico tiene la regola, il livello, la prudenza, la forma del comando (`git reset --hard <ref>`) e il bersaglio relativo al progetto, mai il comando.
- **Corretto:** il Nonno non fa più il suo discorso dall'ascensore quando le stanze di un piano si spostano.
- **Non in questa versione:** la guardia che ti ridà la decisione sulle azioni irreversibili. Gli hook di Claude Code possono chiedere prima di un'azione, ma in una sessione dove nessuno può rispondere (`claude -p`, agenti in background) la domanda diventa un rifiuto, e l'hook non sa distinguere quelle sessioni; come gestirlo è ancora da decidere.

## 2.13.0: uno storico delle tue sessioni

Fino alla 2.12 Platypus teneva qualche file JSON e ricostruiva tutto il resto dai transcript: abbastanza per l'ufficio, non per domande di mesi, come "questo progetto gira in tondo meno di prima?" o "da quando i messaggi del giro in tondo sono accesi, gli agenti cambiano strada più spesso?". La 2.13 tiene uno storico, sul tuo computer, fatto di fatti e mai di testo.

- **Un database solo, `~/.platypus/platypus.db`**, con SQLite già dentro Node.js: nessun programma e nessuna dipendenza in più. Ci passano il Libro della bottega, le statistiche e i messaggi agli agenti, insieme a una riga per ogni azione finita (strumento, file relativo al progetto, com'è finita, forma dell'errore, prime parole di un comando) e a un riassunto per sessione (conteggi di azioni, errori, giri in tondo, fasi bloccate, affermazioni senza prove, sorprese; modello, costo, orari).
- **Mai testo.** Ogni collezione accetta solo i suoi campi dichiarati, e un campo libero tiene una riga di al massimo 300 caratteri, così una richiesta, una risposta, un'uscita o un file non ci stanno. I percorsi sono relativi al progetto; i segreti nelle righe d'errore e nei messaggi (token, chiavi, password, stringhe di connessione, indirizzi e-mail, IBAN) vengono sostituiti; di un comando restano solo le prime parole semplici (`mysql -u root -p…` diventa `mysql`). Le prove leggono il file grezzo del database e non ne trovano nessuno.
- **Un Libro per repository.** La chiave del progetto ora viene dal remote `origin` senza credenziali, così due copie dello stesso repository hanno lo stesso Libro; i progetti senza remote tengono la chiave della cartella, e le vecchie chiavi restano riconosciute.
- **La nuova scheda STORIA del Libro**: settimana per settimana, per progetto, giri in tondo, fasi bloccate, sorprese, comandi instabili, affermazioni senza prove, memorie non aggiornate, lezioni mandate e costo, ognuno con una frase ("giri in tondo: meno di un mese fa") e il numero di sessioni dietro, oppure "dati insufficienti". Una ricerca nei passi salvati per file, comando o errore apre la sessione nell'archivio.
- **Il report giornaliero** ha una riga di tendenza: le ultime 4 settimane contro le 4 prima, per tutti i progetti.
- **Modo esperimento per il feedback.** Le lezioni a inizio sessione, il Nonno e l'uscita dal giro in tondo hanno un quarto modo, *esperimento*: ogni sessione finisce a caso, metà e metà, in *accesa* o in *ombra*, e la scheda FEEDBACK del Libro confronta i due gruppi con un intervallo al 95% ("probabilmente utili 72% con i messaggi contro 38% senza"), oppure dice "dati insufficienti" sotto i 10 casi per gruppo. Un confronto prima/dopo ci mescolerebbe i cambi di modello; i gruppi a caso no.
- **OPZ → ARCHIVIO**: backend e dimensione, quanto si tiene ogni tipo di dato (passi 90 giorni, sessioni e messaggi 365, lezioni di peso basso 180, statistiche giornaliere per sempre), un limite di dimensione (200 MB; oltre, se ne vanno per primi i passi più vecchi), COMPATTA, ESPORTA… (un file JSONL per collezione) e DIMENTICA UN PROGETTO…, che toglie il progetto dal database, dalle sue copie di sicurezza e dai file della 2.12. *Dimentica questo progetto* c'è anche in ogni Libro.
- **Mai d'intralcio.** Le scritture si raccolgono ogni 2 secondi in una transazione; le domande non girano nel flusso dal vivo dell'ufficio; un database grande si controlla in background. Se il database è rovinato, scritto da una Platypus più nuova o in una cartella in sola lettura, Platypus continua a funzionare senza storico e lo dice in una barra gialla; un file rovinato viene messo da parte e al giro dopo se ne crea uno nuovo. Due processi sullo stesso database, un database occupato e un crash a metà di una scrittura sono provati.
- **La demo** ha tre mesi di storico finto tutto suo, in memoria (un progetto che migliora, uno che peggiora, i messaggi del giro in tondo in esperimento), così STORIA, FEEDBACK e il report mostrano qualcosa; non scrive mai nello storico vero.
- **Aggiornare:** il primo avvio importa una volta i file della 2.12 e li lascia dove sono, con una copia in `~/.platypus/legacy-<data>/`, quindi tornare alla 2.12 funziona ancora (vedi la guida di installazione).
- **Serve Node.js 22.13 o più nuovo** in ogni modo (finestra, modalità browser, guscio Tauri): è la prima versione con SQLite dentro. Con una più vecchia Platypus non parte e stampa il comando per aggiornare.

## 2.12.1: correzioni

- **Nomi dei modelli**:
  - un modello con `[1m]` in fondo al nome (per esempio `claude-opus-4-8[1m]`, come lo scrive l'app Claude) ora vale come contesto da 1M token, sia nella bolla del contesto sia nella stima di quanto è pieno il contesto; prima valeva 200k finché il contesto non li superava. La scheda dell'agente dice «· 1M»;
  - l'età del personaggio si misura rispetto al modello più recente della stessa famiglia: `claude-fable-5` è giovane (prima sembrava «maturo», confrontato con Opus 5.5), e una famiglia che Platypus non conosce ancora è giovane se la versione è recente e vecchia se non lo è (`claude-instant-1-2`). Le regole stanno in un posto solo, `src/core/models.js`, lo stesso per il motore e la pagina.
- **Cowork**: dei metadati di una sessione Cowork Platypus tiene solo una lista esplicita di campi (titolo, identificativi della sessione, nome del processo, modello, effort, date, archiviata, completata), ognuno con il suo tipo. Il primo messaggio, il prompt di sistema, il nome dell'account e l'indirizzo e-mail non vengono mai letti in memoria, e nemmeno i campi che l'app aggiungerà in futuro.
- **launch.log**: il lanciatore non lo svuota più a ogni avvio: il registro di prima diventa `launch.log.1` (se Windows non lascia rinominare il file, si scrive in coda).
- **Il guscio Tauri, allineato a Electron**: avviato in background (`node scripts/launch.js --shell tauri --background`) ora scrive anche lui i suoi messaggi in `launch.log`, con la stessa rotazione (prima andavano persi); con `PLATYPUS_DATA_DIR` impostata, una copia Tauri resta separata dal Platypus già aperto, come fa quella di Electron; e il suo workflow su GitHub gira con una cartella dati temporanea. Tutto il resto di questa versione (nomi dei modelli, Cowork, embedding) sta nel motore e nella pagina, che i due gusci condividono.
- **Prove**: si rifiutano di partire se `PLATYPUS_DATA_DIR` non punta dentro una cartella temporanea, così non possono mai scrivere nel tuo `~/.platypus` vero. Il comando è in CONTRIBUTING.
- **Embedding neurali**: una prova controlla che le soglie nel codice siano quelle misurate, modello per modello; `qwen3-embedding:0.6b` resta il modello consigliato e il primo scelto in automatico.
- **Il modello ONNX facoltativo ora è Qwen3-Embedding** (`onnx-community/Qwen3-Embedding-0.6B-ONNX`, circa 585 MB): misurato sullo stesso insieme dei modelli di Ollama, batte il motore lessicale (sui sinonimi 0,867 contro 0,547; il 96,7% delle derive riconosciute, senza falsi allarmi), quindi ha le sue soglie e in automatico si usa quando Ollama non è acceso. Il modello di prima, e5-small, non batteva il lessicale e non si usa più: se l'avevi installato con la 2.12, rilancia `npm run embed:onnx:install`.

## 2.12: significato con gli embedding neurali, un guscio Tauri sperimentale

La bolla del contesto e la stella polare nella mappa della realtà confrontavano le parole: "aggiusta il login" e "correggi l'autenticazione" sembravano due compiti diversi. Ora, se c'è un Ollama locale acceso con un modello di embedding, confrontano i significati, e il giudizio sulla deriva non scambia più i sinonimi per una deviazione.

- **Automatico, e solo in locale**: Platypus usa un Ollama locale quando risponde (solo su `127.0.0.1`, `::1` o `localhost`; gli altri host vengono rifiutati), altrimenti resta lessicale come prima. Non scarica mai modelli: se ne manca uno, le opzioni mostrano il comando (`ollama pull qwen3-embedding:0.6b`).
- **Misurato, non dato per scontato**: ogni modello è stato misurato su un insieme di 30 compiti in italiano e in inglese (`scripts/embed-eval.js`, risultati in `docs/plans/embedding-calibration.md`). Sei modelli di Ollama battono il motore lessicale (sui sinonimi si passa da poco più del caso a quasi perfetto) e hanno le loro soglie per la deriva; `qwen3-embedding:0.6b` è il migliore e si sceglie per primo. In automatico si usano solo modelli misurati; un'altra fonte scelta a mano mostra la sua immagine, ma per la deriva dice "non misurabile" invece di tirare a indovinare.
- **Opzioni → Motore del significato**: automatico, solo lessicale, Ollama o ONNX; lo stato di ogni fonte, il modello in uso, la cache e un pulsante per svuotarla.
- **La bolla dice da dove viene il significato** ("significato: Ollama · qwen3-embedding:0.6b" oppure "lessicale (TF-IDF): confronta parole, non concetti"); mentre arrivano i vettori si vede subito l'immagine lessicale, con "affino…".
- **Mai d'intralcio**: una coda sola, lotti di 16 testi, 5 s a richiesta (fino a 60 s la prima volta che si carica un modello); una fonte che continua a fallire si mette da parte per 5 minuti.
- **Privacy**: gli estratti del testo degli agenti vanno solo al modello locale e non finiscono mai su disco; la cache in `~/.platypus/embed-cache/` (al massimo 50 MB per modello) tiene solo vettori e hash.
- **Modello ONNX facoltativo**: `npm run embed:onnx:install` installa un piccolo modello multilingue che gira senza Ollama (circa 320 MB, chiede prima conferma; è l'unico scaricamento di questa funzione). Riconosce la deriva peggio dei modelli di Ollama, per questo in automatico non si usa: va scelto ONNX nelle opzioni.
- **Demo**: una nuova scena "sinonimi", con un agente che deve sistemare il login e lavora sull'autenticazione con altre parole: alla deriva per il motore lessicale, sulla rotta per un motore del significato.
- **Una regola della deriva sola**: il motore, il feedback "ritorno al compito" e la mappa usano la stessa regola e le stesse soglie, così non sono mai in disaccordo.

**Un secondo guscio desktop, sperimentale: Tauri.** Electron resta quello predefinito e non riceve nessuna dipendenza nuova.

- **Guscio Tauri 2** in `shells/tauri/`: la stessa finestra, barra del titolo, schermo intero, modalità mini, PIN, menu nell'area di notifica, notifiche, avvio all'accesso (la stessa voce di Electron, mai due) e istanza unica. Su Windows pesa circa 5 MB invece di circa 370, con la stessa memoria e lo stesso tempo di avvio (`docs/plans/tauri-measurements.md`). Si compila una volta con `npm run tauri:build` (servono Rust e le librerie di sistema, vedi la guida d'installazione) e si avvia con `node scripts/launch.js --shell tauri`; senza compilazione il lanciatore spiega che cosa serve e apre Electron.
- **Notifiche decise dal motore**: un agente che aspetta, un avviso nuovo e il report giornaliero si decidono in un posto solo (`src/core/notify.js`) e il guscio si limita a mostrarli, così ogni guscio notifica le stesse cose. Electron si comporta come prima. Il giorno dell'ultima notifica del report ora sta in `~/.platypus/notify.json`.
- **Per i gusci**: `GET /api/shell/events`, uno stream SSE con solo contatori, testi dell'area di notifica (nella lingua delle opzioni) e notifiche; e `--parent-stdin` per il motore, che salva ed esce quando il guscio che l'ha avviato si chiude, anche se si blocca.
- **Nuovo workflow** `.github/workflows/tauri.yml` (a mano, o quando cambia `shells/tauri`): compila il guscio Tauri su Windows, macOS e Linux, lo avvia una volta con `--smoke` e tiene per 3 giorni solo la dimensione del programma. Non è ancora girato su GitHub, e le prove del guscio su Linux sono ancora da fare. `ci.yml` non cambia.

**Provato su Windows, e Cowork su Windows.**

- **Cowork su Windows**: le sessioni dell'app desktop di Claude si trovano dal loro percorso noto (`local-agent-mode-sessions\<account>\<org>\local_<uuid>`) invece di percorrere tutta la cartella dell'app (su un albero vero, da 412 cartelle visitate a 2, con le stesse 27 sessioni); la scheda mostra il titolo scelto nell'app, e le sessioni archiviate nell'app non si seguono più. La ricerca larga resta come ripiego. La struttura delle cartelle dell'app è descritta, resa anonima, in `docs/plans/cowork-structure.md`.
- **Corretto**: il lanciatore non stampa più l'avviso `DEP0190` di Node 24 quando installa le dipendenze su Windows; accendere o spegnere *Avvia all'accesso* su Windows toglie anche la voce di avvio scritta da Agent Office prima del cambio di nome (`com.agentoffice.desktop`).
- **Nuovi controlli**: `scripts/platform-test.js` (collegamenti, avvio all'accesso, integrazione con il sistema, cartelle di Cowork, in una home temporanea) gira su Windows, macOS e Linux nelle GitHub Actions; su macOS la CI controlla anche la modalità mini e salva un'immagine della mappa della realtà. `npm test` ha nuovi controlli per il lanciatore, la vecchia voce di avvio, il registro della modalità mini e Cowork su un albero di Windows finto.
- **Guide d'installazione**: una tabella "Provato su" e due problemi frequenti nuovi (`.\start.cmd` in PowerShell, la voce di avvio condivisa).
- **Feedback agli agenti, provato su una sessione vera su Windows** (Claude Code 2.1.11): gli hook arrivano a Platypus, il contesto arriva al modello, i fallimenti scattano, il blocco di `Stop` funziona, e i permessi dai fumetti (SÌ, SEMPRE, NO, due insieme, tempo scaduto, Platypus chiuso) si comportano come previsto. `SessionStart` non è arrivato nelle esecuzioni con `claude -p`. I dettagli sono in `docs/plans/2.11-real-check.md`.
- **Non ancora provato**: una sessione interattiva vera su Windows (VS Code, Riprendi, Apri cartella), Windows 10 su arm64, WSL, una sessione Cowork in corso, e qualsiasi prova a mano su macOS o Linux.

## 2.11: feedback agli agenti

Finora Platypus guardava e basta. Dalla 2.11 può anche dire a un agente quello che vede, nel momento in cui serve: una lezione del Libro della bottega del progetto, un giro in tondo su un comando che continua a fallire. È tutto spento finché non lo accendi, una funzione alla volta, e le funzioni meno provate registrano soltanto che cosa avrebbero detto.

- **Hook nuovi, installati a parte**: OPZ → *Feedback agli agenti* → INSTALLA GLI HOOK DI FEEDBACK… mostra le righe esatte prima di scriverle nel `settings.json` di Claude Code; oppure `npm run hooks:install -- --feedback`. Sono separati dagli hook che osservano, e da soli non dicono niente. Se Platypus è chiuso o lento, Claude Code prosegue come sempre.
- **Tre modi per ogni funzione**: *spenta* (di base), *ombra* (registra che cosa avrebbe detto, senza dirlo) e *accesa*. I messaggi sono rari (uno ogni 2 minuti per agente, 6 all'ora per sessione, mai due volte la stessa lezione allo stesso agente), brevi, firmati «Platypus» e in inglese, perché li legge il modello. Arrivano anche ai sottoagenti. Nel Libro di un progetto puoi spuntare *Non parlare agli agenti di questo progetto*.
- **Che cosa può dire Platypus**:
  - **lezioni a inizio sessione**: le lezioni più forti del progetto, quando una sessione parte, riprende o viene compattata (non se il `CLAUDE.md` del progetto ha già la sezione del Libro);
  - **il Nonno parla all'agente**: subito dopo una trappola nota (un comando instabile appena fallito, un errore già sistemato altrove, un file che non c'è, un file fragile appena modificato, un comando lento) l'agente riceve la lezione del Nonno, e il suo fumetto dice «✓ Detto anche a CLAUDE»;
  - **uscita dal giro in tondo**: quando lo stesso comando fallisce una seconda volta con lo stesso errore e in mezzo non è stato modificato niente, «cambia qualcosa prima di rilanciarlo, oppure fermati e di' che cosa ti blocca»;
  - **solo in ombra in questa versione**: una modifica a un file che un altro agente ha cambiato dopo l'ultima lettura; «i test passano» o «ho verificato» a fine turno senza test o controlli lanciati dopo l'ultima modifica; il richiamo al compito quando la stella polare dice che l'agente è alla deriva.
- **Vederlo**: il fumetto dell'agente mostra «Platypus ha detto: …» (o «avrebbe detto», per l'ombra); il Libro ha una nuova scheda **FEEDBACK** con ogni messaggio, mandato o in ombra, nella lingua dell'ufficio e con il testo inglese sotto; le opzioni dicono quanti messaggi ha mandato ogni funzione negli ultimi 7 giorni.
- **Che cosa è successo dopo**: ogni messaggio riceve un esito dai passi successivi dell'agente (probabilmente utile, ignorato, non si può dire), e la scheda FEEDBACK mette i messaggi mandati accanto a quelli in ombra, così vedi se una funzione aiuta prima di accenderla.
- **La demo** recita una scena per funzione: in circa 90 secondi sono comparsi tutti i fumetti e la scheda FEEDBACK è piena.
- **Non ancora verificato su sessioni vere di Claude Code**: tutto è costruito sugli eventi degli hook documentati e provato con hook simulati. I passi per una prova su una sessione vera sono in `docs/plans/2.11-real-check.md`.
- Il registro dei messaggi sta in `~/.platypus/feedback`, un file per progetto; come cancellarlo è in [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md#feedback-agli-agenti).

## 2.10: workflow e squadre, mappe con lo zoom, un giro sulla sicurezza

Platypus ora mostra i Workflow e i team di agenti di Claude Code, ti lascia ingrandire i grafici della mappa della realtà, riempie le lavagne anche nell'uso vero e ha avuto un giro di sicurezza su tutta l'app.

- **Workflow e squadre** (nuovo pannello **SQUADRE**, tasto **W** o il pulsante sulla bacheca del piano):
  - gli agenti di un Workflow ora compaiono in ufficio, in una stanza per ogni esecuzione e fase, con il nome della loro etichetta, e i loro token entrano nel costo, dal vivo, in archivio e nei replay (prima mancavano);
  - il pannello elenca ogni esecuzione con stato, agenti al lavoro, tempo trascorso, costo, token e chiamate agli strumenti, e per ogni fase una barra di avanzamento, il costo e la durata; gli agenti falliti sono elencati per nome, e quando l'esecuzione finisce trovi una breve analisi (fase più lunga e più costosa, agente più lento, fallimenti, compiti rifatti) più il riassunto di Claude Code;
  - mostra anche squadre e reparti (chi lavora, aspetta, è fermo o ha finito) e i messaggi che gli agenti si scambiano;
  - un'etichetta «n WF» nell'atrio e nell'archivio indica dove girano o sono girati dei workflow;
  - nella demo, il piano 3 ha un workflow che avanza da solo e uno concluso con la sua analisi.
- **Zoom sui grafici della mappa** (territorio, bolla del contesto, traiettoria, sismografo):
  - la rotella del mouse ingrandisce attorno al cursore, fino a 8x; trascinando sposti la vista; un doppio clic o la targhetta «×2.0 · 1:1» torna alla vista intera;
  - sul territorio i quadratini vengono ridisegnati più grandi, così i nomi dei file compaiono man mano che ingrandisci;
  - i due grafici 3D continuano a ruotare quando trascini, quindi si spostano con Maiusc o con il tasto destro, e mentre sono ingranditi smettono di ruotare da soli;
  - il sismografo ingrandisce solo il tempo, tiene la colonna dei nomi degli agenti e mostra l'intervallo di tempo visibile.
- **Lavagne**:
  - i piani arrivano di nuovo alla lavagna: l'attuale Claude Code scrive il piano in un file invece di passarlo, e Platypus ora lo segue, sia dal terminale sia dall'app desktop di Claude;
  - anche le liste di cose da fare dell'app desktop di Claude riempiono la lavagna del capo, e vengono spuntate quando il turno finisce;
  - le lavagne stanno ora subito sotto l'ufficio del capo, quindi nei piani affollati non devi più scorrere per trovarle, e la lavagna dei piani vuota dice che il piano comparirà lì in modalità piano;
  - il titolo della lavagna non è più tagliato e i passi lunghi del piano finiscono con i puntini di sospensione.
- **Il Nonno si fa vedere**:
  - prima parlava solo se il comando era identico a quello della lezione; ora `cd app && CI=1 npm test 2>&1 | tail -30` corrisponde a una lezione su `npm test`, e così lo stesso comando con altri argomenti;
  - il Libro della bottega rilegge da solo le sessioni passate di un progetto, in background, finché il progetto ha una sessione aperta (prima lo faceva solo il pulsante manuale).
- **Fumetti**: non coprono più la faccia dei personaggi, non stanno più sopra la scheda di un agente, e un fumetto di Bash senza descrizione mostra il comando vero invece del `cd cartella &&` che lo precede.
- **Icona sulla barra delle applicazioni di Windows**: è tornata l'icona anni '80 di Platypus al posto dell'atomo e del nome di Electron.
- **Interfaccia**:
  - **Barra in alto**: prima i numeri che chiedono un'azione (attesa, avvisi, costo, al lavoro, poi agenti, fatti, sessioni, in diretta), e quello che non entra sparisce intero invece di essere tagliato a metà parola; il pulsante «?» resta visibile nelle finestre strette;
  - **Opzioni**: sei sezioni al posto di un lungo elenco, la barra SALVA sempre visibile che dice quando ci sono modifiche non salvate, e un avviso prima di chiudere e perderle; «Notifiche di Windows» diventa «Notifiche del sistema»;
  - **Aiuto**: scorre nelle finestre piccole (metà era irraggiungibile) e copre le viste MAPPA E TERRITORIO e SORPRESA E CAUSE, il Libro della bottega e il pannello SQUADRE;
  - **Mappa della realtà**: le quattro schede delle viste mostrano il nome intero nelle finestre piccole.
- **Sicurezza**:
  - Platypus ora gira su Electron 44, una versione supportata (quella vecchia non riceveva più correzioni di sicurezza);
  - un'altra pagina aperta nel tuo browser non può più chiamare il server locale dell'ufficio (per esempio un server di sviluppo su un'altra porta), né caricare l'ufficio in una cornice nascosta per farti cliccare SÌ su un fumetto di permesso;
  - un indirizzo malformato non può più mandare in crash il server;
  - la finestra resta sull'ufficio e manda al browser solo i link web;
  - su Linux e macOS la cartella `~/.platypus` (nomi dei progetti, comandi, estratti degli errori) è leggibile solo da te;
  - «Riprendi» su Windows con Windows Terminal non esegue più come comando parte del nome di una cartella che contiene `;`.
- **Piccole correzioni**:
  - **Testo**: le lettere accentate non risultano più rovinate quando Platypus legge una riga mentre Claude Code la sta ancora scrivendo;
  - **Archivio**: una sessione con un primo messaggio molto grande (per esempio un'immagine incollata) mantiene data di inizio, durata, titolo e cartella;
  - **Statistiche**: una sessione Cowork che riceve il titolo in un secondo momento, o viene rinominata, non è più contata come due progetti;
  - **Ti aspetta**: mentre Claude ti fa una domanda o aspetta che approvi un piano, l'agente risulta in attesa di te, con un avviso, invece che «al lavoro»;
  - **Mappa della realtà**: `sed -i` segna il file come modificato, `cp` e `mv` non segnano più come modificato il file d'origine, e le espressioni di sed come `s/old/new/` non compaiono più come cartelle;
  - **Libro della bottega su Windows**: il nome del progetto conserva le maiuscole, anche nella sezione di `CLAUDE.md`;
  - **Scorciatoie**: con la mappa della realtà, il Libro della bottega o il pannello SQUADRE aperti, i tasti non agiscono più sull'ufficio nascosto dietro;
  - **Lavagne**: le etichette sotto non si sovrappongono più alle gambe, e il fumetto del Nonno resta vicino a lui.
- **Prima di aggiornare**: Electron 44 non supporta più macOS 12, Windows a 32 bit e Linux armv7l. La finestra del desktop richiede Node.js 22.12 o successivo; con Node.js 20 Platypus funziona ancora nel browser con `npm run web`.

## 2.9.1: correzioni

Correzioni dei bug trovati con un giro di debug su tutta l'app, ognuna con una prova automatica.

- **Il server non cade più** con un indirizzo malformato (come `/%`), che poteva mandare qualsiasi pagina web aperta nel browser.
- **Sottoagenti**:
  - chi pensa a lungo (per esempio mentre scrive un file grande) non esce più dall'ufficio come finito per rientrare come agente nuovo: il suo compito si conta una volta sola;
  - chi viene ripreso dopo una lunga pausa (con SendMessage o in un team) ricompare in ufficio, con i suoi token nuovi.
- **Archivio**: durata e titolo giusti per le sessioni il cui file sta fra 64 e 256 KB.
- **Mappa della realtà su Windows**:
  - i file raggiunti dai comandi di Git Bash (`cd /d/dev/...`) ora stanno nel progetto, negli stessi luoghi di Read;
  - in una cartella con uno spazio nel nome (come `C:\Users\Mario Rossi\...`) la mappa segue la shell fino alla cartella giusta.
- **Libro della bottega**: una lezione dimenticata non torna più da sola dopo un minuto; la fanno ripartire solo casi nuovi.
- **Windows**: una cartella del progetto con `&` nel nome (come `R&D`) non rompe più la riapertura dell'IDE, e un nome preparato apposta non può più eseguire un comando.
- **Finestra**: se l'ultima volta stava su un monitor che ora non c'è, si apre al centro dello schermo invece che fuori.

## 2.9: mappa e territorio, sorpresa e cause, il Libro della bottega

Platypus non può guardare dentro la testa del modello, ma vede sia la mappa dell'agente (quello che ha letto, detto e fatto) sia il territorio (il disco, gli esiti dei comandi). Questa versione misura la distanza tra le due cose. Tutto è ricostruito dai fatti, resta sul computer, e i giudizi incerti si mostrano come tali.

- **Mappa contro territorio** (nuova vista **MAPPA E TERRITORIO** nella mappa della realtà):
  - **ricordi scaduti**: un file che l'agente ha letto è poi cambiato (da un altro agente, fuori dalla sessione, o è stato cancellato) e lui non l'ha riletto; **modifiche alla cieca** quando lo modifica lo stesso, o Claude Code lo ferma;
  - **percorsi inventati**: file che prova ad aprire, che i comandi non trovano o che cita nelle risposte, e che non esistono; «poi creato» quando erano un'intenzione;
  - **affermazioni** nelle risposte («i test passano», «ho verificato», «ho corretto X», «ho creato X», «fatto», in italiano e inglese) confrontate con i suoi passi nello stesso turno: ancorate, senza prove o smentite; l'**indice di ancoraggio** è la quota di quelle ancorate;
  - in ufficio un orologio accanto alla testa di chi ha un ricordo scaduto, e un fumetto tratteggiato «senza prove: «…»»; **avvisi di ancoraggio** facoltativi in OPZ.
- **Sorpresa e cause** (nuova vista **SORPRESA E CAUSE**):
  - ogni fallimento ha una **sorpresa** da 0 a 1, dal tipo di fallimento (test, comandi, file mancanti, permessi, tempi scaduti, sintassi, modifiche fallite, riconosciuti per Jest, Vitest, pytest, Go, cargo, npm, tsc, Node, Python, PowerShell) e dalla sua storia: di più se prima funzionava, di meno al primo tentativo o per un test appena scritto;
  - cosa fa dopo l'agente: **si corregge, insiste o si ferma**, con il tempo di recupero;
  - se **segue la traccia**: i file e le righe citati dall'errore contro le sue prime modifiche, e la **catena causale** errore → file citato → modifica → conferma;
  - un **sismografo** con una riga per agente; in ufficio un «!?» tremolante per una sorpresa forte e una nuvoletta grigia per chi insiste.
- **Libro della bottega e il Nonno**:
  - ogni progetto ha un **libro** di lezioni dedotte dalle sue sessioni: comandi instabili, file fragili, correzioni note, trappole, file contesi, percorsi inventati, passi lenti. Il peso di una lezione cresce con i casi e le sessioni e si dimezza ogni 30 giorni; un caso solo è solo un'osservazione;
  - il libro impara dal vivo e, con **Impara dall'archivio**, dalle sessioni passate; sta in `~/.platypus/bottega` e l'apprendimento si spegne in OPZ;
  - il **Nonno**, un anziano con il cardigan e il libro sotto il braccio, va alla scrivania di chi sta per ripetere un errore già visto e racconta la lezione, al massimo una volta ogni 3 minuti per piano;
  - il **Libro** (LIBRO sul tabellone del piano, BOTTEGA nell'atrio, o un clic sul Nonno): lezioni con le prove, fissa/ignora/dimentica, replay da una prova, e **Proponi per CLAUDE.md**: una sezione breve per il `CLAUDE.md` del progetto, da copiare o da scrivere tra i marcatori di Platypus con una copia di sicurezza, solo dopo la tua conferma (mai per la demo, Cowork o cartelle in sola lettura).
- **Demo**: il piano 1 mette in scena tutto nel primo minuto e mezzo, con un libro finto che non finisce mai sul disco.

## 2.8: si chiama Platypus

- **Nuovo nome**: Agent Office diventa **Platypus**, nell'app, nei menu, nei collegamenti e nei documenti.
- **Si passa senza perdere nulla**:
  - opzioni e statistiche vengono copiate una volta da `~/.agent-office` in `~/.platypus`, come le preferenze della finestra;
  - gli hook già installati in Claude Code vengono riconosciuti e aggiornati al nuovo indirizzo da soli;
  - le variabili `AGENT_OFFICE_*` valgono ancora come `PLATYPUS_*`;
  - il vecchio collegamento nel menu Start e le vecchie voci di avvio all'accesso vengono tolti.

## 2.7: ovunque, dai sorgenti

- Gira su **Windows, macOS e Linux** dallo stesso repository: si clona e si lancia, senza programmi già compilati né firme.
- **Un solo requisito**: Node.js 20 o più recente. Al primo avvio il lanciatore installa da solo Electron, la versione giusta per il sistema e il processore (x64 o arm64); dopo ogni `git pull` lo aggiorna se serve.
- Lanciatori con doppio clic: `start.cmd` (Windows), `start.command` (macOS), `start.sh` (Linux e macOS). Se la finestra desktop non può partire (nessuno schermo, librerie mancanti) l'ufficio si apre nel browser.
- `npm run shortcut` crea l'icona sul Desktop (Windows), *Agent Office.app* in Applicazioni (macOS) o la voce nel menu delle applicazioni (Linux).
- **Avvio all'accesso** su tutti e tre i sistemi, anche dai sorgenti; su Windows il menu Start e le notifiche funzionano anche senza installer.
- macOS: menu dell'app con le scorciatoie standard, icona nel Dock, attivazione della finestra giusta risalendo i processi (Terminal, iTerm, VS Code, Claude...).
- Linux: finestra della sessione in primo piano con xdotool o wmctrl (X11), ripresa delle sessioni nel primo terminale disponibile (GNOME Terminal, Konsole, kitty, Alacritty, WezTerm, xterm...), riavvio automatico con `--no-sandbox` dove la sandbox di Electron è bloccata.
- **WSL**: su Windows segue anche il Claude Code installato nelle distribuzioni WSL accese; nelle opzioni si possono aggiungere altre cartelle `.claude`.
- Prove automatiche (`npm test`) e GitHub Actions che le eseguono su Windows, macOS e Linux a ogni push.

## 2.6 (sperimentale): bolla del contesto e stella polare

Nella mappa della realtà c'è una seconda vista, **BOLLA E STELLA POLARE**.

- **Bolla del contesto**: ogni punto è un pezzo di quello che l'agente ha davanti (il compito, i file letti, gli output dei comandi, i risultati delle ricerche, le sue risposte, i rapporti dei sottoagenti). Pezzi che parlano delle stesse cose stanno vicini, la grandezza dice quanti token occupano. La bolla si gonfia man mano che il contesto si riempie, verde, poi giallo, poi rosso. Quando Claude compatta il contesto la bolla si sgonfia: i pezzi dimenticati escono fuori come polvere grigia e il riassunto resta dentro. Accanto, **di cosa è fatto il contesto**: i temi principali con la loro quota, e cosa si è perso nell'ultima compattazione.
- **Stella polare**: il compito (la tua richiesta, o il prompt di un sottoagente) è una stella nella bolla. Il grafico dice quanto ogni azione parla delle stesse cose del compito, rispetto alle prime azioni: **sulla rotta**, **si allontana**, **alla deriva** (sotto il 35% per 6 azioni di fila). Ogni nuova richiesta sposta la stella; anche i messaggi che mandi mentre lavora contano. Se le parole del compito non compaiono mai nel lavoro, dice **non misurabile** invece di inventare un giudizio. Sotto: le azioni più vicine al compito e le più lontane delle ultime.
- **Motore lessicale**: confronta le parole importanti (TF-IDF, anche dentro nomi di file e identificatori), con un piccolo vocabolario italiano → inglese del software, così "autenticazione" incontra `auth/`. L'obiettivo si "allarga" con le prime azioni che gli somigliano di più. È veloce, non scarica nulla e non manda niente fuori dal computer, ma non capisce i sinonimi come un modello neurale: per questo è segnato come sperimentale.
- Funziona dal vivo, nel replay dell'archivio e con la linea del tempo; ora la mappa legge anche la parte vecchia dei transcript (esiti, richieste, compattazioni), non solo l'ultimo pezzo.

Nella demo il PLAN del piano 1 a un certo punto si perde tra i componenti grafici: si vede la deriva dalla sua stella.

## 2.5: la mappa della realtà

Dalla scheda di un agente (pulsante **MAPPA DELLA REALTÀ**) o con il tasto **G** si apre la sua mappa, in grafica vettoriale verde come i vecchi cabinati. Si può guardare un agente alla volta o **tutta la sessione** insieme, dal vivo o nel replay dell'archivio.

- **Territorio, con la nebbia di guerra**: ogni quadratino è un file del progetto (letto dal disco) o un luogo incontrato fuori (siti web, comandi del terminale, sottoagenti, file fuori dalla cartella). La nebbia è ciò che l'agente non ha mai visto; blu scuro è la **frontiera** (file citati da un import, da un link o da una ricerca, ma mai aperti); azzurro è ciò che ha letto, più chiaro se ci torna spesso; giallo ciò che ha modificato, verde ciò che ha creato. Una scia unisce gli ultimi posti visitati e il quadrato che lampeggia è dove si trova adesso. In alto: quanta parte del progetto conosce, quanti file sono sulla frontiera, quanti ne ha modificati.
- **Traiettoria nello spazio degli stati**: a ogni azione l'agente è un punto in uno spazio a **7 dimensioni**, calcolate sulle sue ultime 8 azioni: esplora, costruisce, verifica, novità, errori, ripetizioni, contesto. La vista 3D (trascinala per ruotarla) usa di base tre assi leggibili: esplora ↔ costruisce, novità, attrito; si possono cambiare. Il radar mostra le 7 dimensioni del momento. Una scia che si stringe vuol dire che sta convergendo, un groviglio fitto che gira in tondo.
- **Fase di lavoro**: esplora, studia, costruisce, verifica, in difficoltà, in loop, si orienta. La fascia colorata sotto è la storia delle fasi; con la barra e il tasto ▶ si rivede come si è formata la sua idea del problema.

La mappa è ricostruita da quello che l'agente fa (file, comandi, ricerche, esiti), non da quello che pensa: i suoi pensieri non sono visibili. Tutto resta sul computer.

### Idee in cantiere per la mappa

- **Le mappe a confronto**: cosa sa il capo e cosa il sottoagente, quanto si perde nel passaggio di consegne, quali zone non ha guardato nessun revisore.
- **Motore neurale per la bolla e la stella**: embedding calcolati in locale con un piccolo modello multilingue, al posto del motore lessicale, per riconoscere anche i sinonimi.

## 2.4

- **Modello ed effort di ogni agente**: nella scheda dell'agente vedi il modello (es. Opus 5,5, Haiku 4,5) e il livello di effort. E si vedono anche a occhio:
  - **l'età dice quanto è vecchio il modello** rispetto al più recente: giovane, maturo (tempie grigie), anziano (capelli grigi e occhiali), vecchietto (capelli bianchi, baffi, bastone e passo lento);
  - **l'effort dice quanto è super**: alto = mantello, altissimo = mantello e stemma sul petto, massimo = costume completo con maschera e scintille. L'età resta la stessa: un Haiku vecchio con effort massimo è un vecchietto vestito da supereroe.
  Modello ed effort si leggono dalle risposte scritte da Claude Code nei transcript; le versioni di Claude Code che non scrivono l'effort lasciano gli agenti in abiti normali.
- **Multilingua**: italiano e inglese. In **OPZ** → Lingua scegli Automatica (quella di Windows), Italiano o English; la pagina si ricarica da sola. Le traduzioni stanno in `src/i18n/locales/<lingua>/*.json` e la chiave di ogni testo è il testo italiano. Per aggiungere una lingua basta copiare la cartella `en`, tradurre i valori e aggiungerla in `src/i18n/index.js`; `npm run i18n:check` dice cosa manca. I testi già scritti (registro, rilasci, report dei giorni passati) restano nella lingua in cui sono nati.
- **Correzioni**: il fumetto del collega fastidioso non resta più a galla quando lui se ne va o cambi piano, ed è più leggibile (giallo, testo nero, va a capo invece di tagliare).

## 2.3

- **Permessi dal fumetto**: quando un agente chiede un permesso, il suo fumetto ha i pulsanti **SÌ**, **SEMPRE** (consenti e non chiedere più in questa sessione) e **NO**. Ci sono anche nella striscia della modalità mini. Al primo avvio la 2.3 aggiorna da sola gli hook già installati: quello dei permessi diventa "sincrono" e aspetta la risposta dell'ufficio. Se l'ufficio è chiuso, o non rispondi entro il tempo scelto nelle opzioni (predefinito: 120 secondi), decide il terminale come sempre. Si spegne in **OPZ**.
- **Vestiti per feste, stagioni e meteo**: cappelli da Babbo Natale e corna da renna con l'albero nell'atrio, cappellini a Capodanno, maschere e cappelli da giullare a Carnevale, cuoricini a San Valentino, mimose l'8 marzo, il pesce di carta sulla schiena il 1° aprile, orecchie da coniglio a Pasqua, la bandierina il 25 aprile, il 1° maggio e il 2 giugno, camicie a fiori a Ferragosto, streghe, zucche e vampiri ad Halloween. Con il freddo sciarpe e berretti, con il caldo occhiali da sole, con la pioggia o la neve gli ombrelli. Il meteo arriva da Open-Meteo per la città scelta nelle opzioni (predefinita: Roma; vuota = niente meteo) e si vede anche dalle finestre: pioggia, neve, nebbia e temporali.
- **Sessioni Cowork dell'app desktop**: l'ufficio cerca le cartelle delle sessioni Cowork dentro la cartella dell'app Claude (`%APPDATA%\Claude`, `%LOCALAPPDATA%\Claude` e l'installazione da Microsoft Store) e segue quelle usate nelle ultime 36 ore. In **OPZ** vedi cosa ha trovato, puoi rifare la ricerca e aggiungere altre cartelle. Le sessioni Cowork avviate nel cloud (dal telefono o dal web) girano sui server di Anthropic e non lasciano file sul computer: quelle non si possono vedere.
- **Correzione**: se le sale si spostano (arriva un nuovo reparto o ridimensioni la finestra), chi stava camminando verso una scrivania o una lavagna ricompare al posto giusto invece di entrare in una stanza che non c'è più. Lo stesso vale per il gatto, il collega fastidioso e le pulizie.

Per provare i vestiti senza aspettare la festa: modalità browser con `?festa=natale` (o `halloween`, `carnevale`, `pasqua`, `pesce`...) e `&meteo=rain` (o `snow`, `hot`, `cold`, `fog`, `storm`).

## 2.2: vita d'ufficio

Un po' The Office, un po' IT Crowd, ma ogni gag è legata a qualcosa di vero:

- **Il gatto dell'ufficio** dorme sul pouf della sala creativa. Quando un agente resta fermo su un comando troppo a lungo, il gatto va a sdraiarsi sulla sua tastiera.
- **Il collega fastidioso** gira per i piani, si ferma accanto alle scrivanie e chiacchiera a vuoto ("hai visto la mail di stamattina?"). Il nome si cambia in **OPZ** → "Nome del collega fastidioso" (predefinito: Ugo Pignolo). Si può anche spegnere.
- **Festa di fine lavoro**: per un commit, una PR aperta o unita, un tag o una suite di test che torna verde, al piano partono i coriandoli e gli agenti alzano le braccia. Se sei su un altro piano arriva un avviso in basso. I test verdi fanno festa solo se prima erano rossi o se non si festeggiava da 15 minuti.
- **Notte in ufficio**: dopo le 20 e prima delle 7 le finestre mostrano la città di notte, restano accese solo le lampade di chi lavora e passa l'addetto alle pulizie.
- **Bacheca dei rilasci** appesa alla parete di ogni piano: gli ultimi commit, push, PR e test verdi di quella sessione.
- **Costi nel tempo**: nel tabellone dell'atrio, scheda **COSTI**, un grafico degli ultimi 14 giorni diviso per progetto.
- **Dipendente della settimana**: scheda **ONORI** e ritratto appeso nell'atrio. Vince il tipo di agente che chiude più compiti con meno errori; ci sono anche il premio caffè (il più costoso), lo stacanovista e "mani di burro" (più errori).
- **Report giornaliero**: pulsante **REPORT DI OGGI** nell'atrio o voce nel menu dell'icona. Costi, token, sessioni, progetti, rilasci e onori del giorno, con stampa/PDF, copia del testo e invio per mail. All'ora scelta nelle opzioni (predefinita: le 18) arriva una notifica di Windows, una volta al giorno e solo se c'è stata attività.
- **Ricerca** (`/` o **CERCA**): trova agenti, compiti e progetti su tutti i piani e ti porta lì.
- **Modalità mini** (`M` o **MINI**): la finestra diventa una piccola striscia sempre in primo piano nell'angolo dello schermo, con contatori, costo e richieste in attesa. **APRI** la riporta com'era.

Le statistiche per giorno restano salvate in `%USERPROFILE%\.agent-office\stats.json` e partono da quando l'ufficio è aperto.

## 2.1: la sala creativa

Ogni piano ha una **SALA CREATIVA** con due lavagne su ruote:

- **Lavagna del capo**: quando Claude aggiorna la sua lista di cose da fare (TodoWrite o Task), va alla lavagna e la riscrive. Quello che è finito diventa verde e barrato, quello in corso arancione.
- **Lavagna libera**: quando Claude esce dalla modalità piano, ci disegna il piano a riquadri e frecce. Chi finisce un compito lascia spesso un disegnino firmato prima di andarsene (un gatto, un razzo, "SHIP IT!", un grafico che sale...), e il capo ci scarabocchia mentre ti aspetta.
- **Frustrazione**: un agente che sbaglia lo stesso strumento 3 volte di fila, o il capo quando lo interrompi, va alla lavagna e la butta per terra con un bel "#@!%&!!". Resta lì finché non si è calmato, poi qualcuno passa a rimetterla in piedi.

## 2.0

- **Costi e token**: ogni piano mostra in bacheca il costo della sessione, i token usati e una barra rispetto al tuo budget (verde, arancione oltre l'80%, rossa oltre il 100%). Il costo arriva da Claude Code stesso: nel transcript scrive il costo calcolato (`cost-state`) e l'ufficio lo usa come riferimento. Da lì ripartisce il costo su ogni sala e ogni agente in base ai loro token, e lo aggiorna con i token successivi. Finché Claude Code non ha scritto il suo costo, il valore è una **stima** (indicata come tale) basata su un prezzo che puoi cambiare nelle opzioni. Il tabellone dell'atrio ha la colonna COSTO e la barra in alto il totale.
- **Avvisi intelligenti**: un **!** arancione sull'agente, nella bacheca, nel tabellone e sul pulsante dell'ascensore quando:
  - un agente aspetta il tuo permesso da più di 3 minuti;
  - uno strumento (es. un comando) non risponde da più di 10 minuti;
  - lo stesso strumento fallisce 3 volte di fila;
  - Claude ha finito e ti aspetta da più di 15 minuti;
  - la sessione supera il budget.
  Le soglie si cambiano in **OPZ** (tasto `O`); con l'app arrivano anche come notifiche di Windows.
- **Archivio e replay** (tasto `A`, piano **-1**): l'elenco delle sessioni passate, ricostruito dai transcript. **REPLAY** rimette in scena la sessione nel seminterrato a velocità 10×–600×, con l'organigramma che si forma minuto per minuto e le pause lunghe saltate. C'è una barra da registratore per pausa, velocità e posizione. **RIPRENDI** apre un nuovo terminale con `claude --resume` nella cartella giusta (Windows Terminal se c'è, altrimenti il prompt dei comandi). **CARTELLA** la apre in Esplora risorse.
- **Rispondi dall'ufficio**: **FINESTRA** (nella bacheca o nella scheda di un agente) porta in primo piano il terminale, l'IDE o l'app Claude di quella sessione. Su Windows risale dal processo di Claude Code alla sua finestra; se non la trova, porta avanti l'app più probabile (VS Code, Claude, Windows Terminal) e te lo dice. Con più schede aperte in Windows Terminal arriva in primo piano la finestra giusta, ma la scheda la scegli tu.
