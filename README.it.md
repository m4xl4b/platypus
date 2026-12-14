# Platypus

Un palazzo in pixel-art anni '80 dove vedi i tuoi agenti di **Claude Code** al lavoro, in tempo reale.
Gira su **Windows, macOS e Linux**: si clona da git e si lancia, senza installer.

*English version: [README.md](README.md).*

![Un piano dell'ufficio](docs/img/piano.png)

## Che cosa fa

- **Un piano per sessione** di Claude Code, con l'ascensore e un tabellone nell'atrio. Ogni piano è un organigramma: l'ufficio del capo (CLAUDE), le sale dei sottoagenti divise per tipo, i reparti dei capi reparto, i fumetti con quello che stanno facendo.
- **Permessi dal fumetto**: quando un agente chiede un permesso rispondi **SÌ / SEMPRE / NO** direttamente nell'ufficio, oppure nel terminale come sempre.
- **Costi e token** per piano e nel tempo, **avvisi** (agente fermo, errori di fila, budget superato), **archivio e replay** delle sessioni passate, **report giornaliero**.
- **Mappa della realtà** di ogni agente: il territorio che conosce (con la nebbia su ciò che non ha mai visto), la sua traiettoria in uno spazio a 7 dimensioni, la bolla del contesto e la stella polare del compito (sperimentale). I grafici si ingrandiscono con la rotella e si spostano trascinando.
- **Mappa contro territorio**: i file che un agente ha letto e che nel frattempo sono cambiati (ricordi scaduti), i percorsi che ha cercato o citato e che non esistono (percorsi inventati), e le sue affermazioni («i test passano», «ho corretto X») confrontate con quello che ha fatto davvero nello stesso turno, con un indice di ancoraggio. In ufficio: un orologio accanto alla testa, un fumetto tratteggiato «senza prove».
- **Sorpresa e cause**: un sismografo dei fallimenti, alti quanto erano inattesi; se l'agente si corregge, insiste o si ferma; se le sue prime modifiche toccano i file che l'errore indica, fino al test che torna verde. In ufficio: un «!?» sopra la testa e una nuvoletta grigia per chi insiste.
- **Libro della bottega e il Nonno**: la memoria di ogni progetto, dedotta dalle sue sessioni (comandi instabili, file fragili, correzioni note, trappole…). Il Nonno va alla scrivania di chi sta per ripetere un errore già visto e racconta la lezione; il Libro può proporre una sezione per il `CLAUDE.md` del progetto, scritta solo dopo la tua conferma.
- **Paura e cicatrici**: un agente non sente quello che non si può disfare, e Platypus se ne accorge al posto suo. Un'azione rischiosa fatta con prudenza (prima un commit, una prova a vuoto, un'occhiata) fa sudare il personaggio; una fatta senza porta il Nonno alla scrivania, con il timbro PERICOLO o IRREVERSIBILE. Se dopo si vede un danno (file spariti, errori, "hai cancellato…"), il personaggio tiene una cicatrice e il Libro una lezione. Il fumetto dei permessi dice quanto è rischiosa l'azione e se si torna indietro, e il report del giorno e la scheda PAURE del Libro contano paure mancate e cicatrici. Per progetto, il Libro può anche accendere l'**interruzione**: prima di un'azione irreversibile senza prudenza Claude Code ti chiede conferma, sempre o solo quando Platypus stima che ci sia qualcuno a rispondere. Platypus non è una protezione: riconosce schemi noti e può non vedere quello che non conosce.
- **Feedback agli agenti** (spento di base): Platypus può dire a un agente quello che vede, attraverso hook di Claude Code a parte, che installi dalle opzioni dopo aver visto le righe esatte. Tre funzioni si possono accendere: le lezioni del progetto a inizio sessione, la lezione del Nonno subito dopo una trappola nota, e l'uscita dal giro in tondo quando lo stesso comando fallisce due volte allo stesso modo. Altre tre per ora girano solo *in ombra*, cioè registrano che cosa avrebbero detto senza dirlo: una modifica sopra il cambiamento di un altro agente, «i test passano» senza nessun test lanciato, e il richiamo al compito quando un agente va alla deriva. I messaggi sono rari, firmati «Platypus» e sempre in inglese (li legge il modello); il fumetto dell'agente li mostra, e la scheda FEEDBACK del Libro li elenca con quello che l'agente ha fatto dopo.
- **Il pacco**: ogni chiamata a Claude è un pacco, e la vista PACCO della mappa della realtà lo apre: una barra per chiamata, che cresce fino a una compattazione, con il tuo prompt in giallo acceso perché si veda quanto è sottile; di che cosa è fatta ogni chiamata (parte fissa, memoria, conversazione, risultati degli strumenti, il contesto di Platypus), che cosa veniva dalla cache, il costo indicativo, e i blocchi che pesano di più perché viaggiano di nuovo in ogni chiamata. Ogni numero dice se è misurato, derivato o stimato. In ufficio, le buste attraversano il piano quando un capo affida un compito a un sottoagente e tornano più sottili con il risultato: un clic per leggere la lettera e il suo rapporto di compressione. Ricostruito dai transcript sul tuo computer (anche le sessioni Cowork locali), senza rete. Il grafico ha un asse del tempo con le pause e le compattazioni segnate; dove Claude Code 2.1.3xx registra la richiesta che manda, una chiamata aperta si divide secondo il testo spedito davvero (`≡ esatto`) e stima quanto costa ogni server MCP a ogni chiamata.
- **Confrontare le sessioni**: quando una sessione va meglio di un'altra, Platypus aiuta a vedere se la differenza può venire dal prompt, dal contesto, dall'harness o dal loop. CONFRONTA (da una riga dell'archivio o dalla bacheca di un piano) mette due sessioni una accanto all'altra: che cosa era preparato in modo diverso, livello per livello, che cosa è andato diversamente durante il lavoro, e gli esiti. SCHEMI guarda molte sessioni dello stesso tipo di lavoro e mostra che cosa va con esiti migliori o peggiori, con il numero di sessioni da ogni parte e un intervallo al 95%, tenendo conto dei molti confronti fatti insieme. ESPERIMENTI fa girare lo stesso compito in varianti che cambiano un livello alla volta, controlla che non sia cambiato altro e dà un verdetto solo al numero di corse previsto; per chi sviluppa, `npm run experiment` può fare le corse con Claude Code in un clone usa e getta (spende soldi e fa lavorare agenti senza nessuno davanti). Platypus tiene solo numeri, nomi e hash, mai testo, e dice «associato, non provato»: con sessioni vere contano anche il compito e il caso. I dettagli in [docs/ARCHITETTURA.md](docs/ARCHITETTURA.md#il-confronto-delle-sessioni-srccorecompare).
- **Workflow e squadre**: gli agenti di un Workflow di Claude Code stanno insieme in una sala per esecuzione e fase; il pannello SQUADRE (tasto W, o il pulsante sulla bacheca del piano) mostra ogni esecuzione con le fasi, l'avanzamento, i fallimenti, i costi e i tempi, un'analisi a lavoro finito (fase più lunga e più costosa, agente più lento, fallimenti, compiti rifatti), le squadre e i reparti con chi lavora o aspetta, e i messaggi che gli agenti si scambiano. Il tabellone dell'atrio e l'archivio dicono dove sono girati dei workflow.
- **Vita d'ufficio**: il gatto sulla tastiera di chi è bloccato, il collega fastidioso (il nome lo scegli tu), le risorse umane che richiamano chi butta giù una lavagna, feste per commit e test verdi, notte, vestiti per feste e meteo, età e mantelli da supereroe secondo modello ed effort.
- **Area relax**: una porta RELAX nell'atrio (o il tasto R) porta alla caffetteria, dove i dipendenti siedono ai tavoli e sui divani, prendono un caffè, e uno mangia una banana (e viene preso in giro); passando il mouse su un impiegato ne vedi il ruolo, credibile e assurdo insieme; quattro cabinati arcade (Pac-Man, Tetris, Space Invaders, Frogger) si giocano cliccandoli.
- **Risparmio energetico**: OPZ → VITA D'UFFICIO → *Risparmio energetico* disegna l'ufficio al massimo a 15 fotogrammi al secondo, senza meteo alle finestre, coriandoli o animazioni decorative, e aggiorna meno spesso la mappa della realtà; *Automatico*, quello di base, lo accende nella modalità mini e, se il sistema lo dice, quando il computer va a batteria.
- **Italiano e inglese**, con una struttura pronta per altre lingue.

Le novità di ogni versione sono in [CHANGELOG.it.md](CHANGELOG.it.md).

| | |
|---|---|
| ![L'atrio con il tabellone](docs/img/atrio.png) | ![Permessi dal fumetto](docs/img/permesso.png) |
| ![Mappa della realtà](docs/img/mappa.png) | ![Bolla del contesto e stella polare](docs/img/bolla-stella.png) |
| ![Mappa contro territorio](docs/img/mappa-territorio.png) | ![Il Nonno racconta una lezione del Libro della bottega](docs/img/nonno.png) |
| ![Una paura mancata: il Nonno e il timbro PERICOLO sulla scrivania](docs/img/paura.png) | ![Il pacco di ogni chiamata](docs/img/pacco.png) |
| ![CONFRONTA: due sessioni dello stesso tipo di lavoro, livello per livello](docs/img/confronto.png) | ![SCHEMI: che cosa va con meno affermazioni senza prove, tenendo conto dei molti confronti](docs/img/schemi.png) |

## Avvio rapido

Serve **[Node.js](https://nodejs.org) 22.13 o più recente** (e Git per clonare). Tutto il resto lo installa il lanciatore al primo avvio.

```sh
git clone https://github.com/m4xl4b/platypus.git platypus
cd platypus
```

| Sistema | Avvio |
|---|---|
| Windows | doppio clic su **`start.cmd`** (oppure `npm start`) |
| macOS | doppio clic su **`start.command`** (oppure `./start.sh`) |
| Linux | `./start.sh` (oppure `npm start`) |

Il primo avvio scarica Electron (circa 120 MB) e richiede un minuto; i successivi sono immediati.
Per avere l'icona sul Desktop o nel menu delle applicazioni: `npm run shortcut`.

**Senza installare nulla** c'è la modalità browser, che usa solo Node.js: `npm run web` (oppure `node scripts/launch.js --web`).

La guida completa, con i dettagli per ogni sistema e la soluzione ai problemi più comuni, è in [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md).

### Aggiornare

```sh
git pull
```

Al lancio successivo le dipendenze si aggiornano da sole, se sono cambiate.

## Collegare Claude Code

L'ufficio legge già i transcript che Claude Code scrive nella cartella `~/.claude`. Per avere gli eventi istantanei e i permessi dal fumetto, collega gli **hook**:

- al primo avvio l'app te lo chiede, oppure
- menu dell'icona nella barra di sistema → *Collega a Claude Code*, oppure
- `npm run hooks:install` (per toglierli: `npm run hooks:uninstall`).

Gli hook vengono aggiunti a `~/.claude/settings.json`. Le tue impostazioni restano intatte e la prima volta viene salvata una copia in `settings.json.platypus-backup`. Valgono per le sessioni aperte dopo l'installazione. Se l'ufficio è chiuso falliscono in silenzio e Claude Code lavora come sempre.

Gli **hook di feedback**, quelli con cui Platypus parla agli agenti, sono a parte e non si installano mai insieme a questi: OPZ → *Feedback agli agenti* → INSTALLA GLI HOOK DI FEEDBACK… mostra le righe prima di scriverle, oppure `npm run hooks:install -- --feedback` (e `npm run hooks:uninstall -- --feedback`). Da soli non dicono niente: ogni funzione si accende dalle opzioni. I dettagli sono in [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md#feedback-agli-agenti).

## Privacy

Tutto avviene **sul tuo computer, in sola lettura**: niente cloud, niente chiavi API. Il server dell'ufficio ascolta solo su `127.0.0.1:47800` e rifiuta richieste da altri host o da siti web. L'unica connessione esterna, facoltativa, è il meteo (Open-Meteo, solo il nome della città scelto nelle opzioni; si spegne lasciando vuota la città). Il significato neurale (Opzioni → Motore del significato, automatico di base) usa solo un modello sul tuo computer: un Ollama locale se è acceso, oppure un modello ONNX che `npm run embed:onnx:install` scarica una volta, dopo aver chiesto.

## Comandi principali

| Tasto | Azione |
|---|---|
| `↑` `↓` · `1`…`9` · `T` | cambia piano · vai al piano · atrio |
| `G` | mappa della realtà dell'agente selezionato |
| `W` | squadre del piano: workflow, reparti e messaggi tra agenti |
| `A` | archivio e replay |
| `O` | opzioni (lingua, budget, avvisi, personaggi, meteo, cartelle) |
| `/` | cerca su tutti i piani |
| `M` | modalità mini, sempre in primo piano |
| `D` | demo |
| `H` | aiuto e legenda |

## Per chi sviluppa

```sh
PLATYPUS_DATA_DIR="$(mktemp -d)" npm test   # prove su motore, API, hook e traduzioni (non serve installare nulla)
npm run i18n:check  # testi da tradurre
npm run start:demo  # finestra con la demo
```

- Le prove partono solo con `PLATYPUS_DATA_DIR` dentro una cartella temporanea, così non scrivono mai nel tuo `~/.platypus` vero.
- Il **motore** (`src/core`) è Node.js puro, senza dipendenze: legge i dati, tiene lo stato e serve l'interfaccia e le API su HTTP.
- L'**interfaccia** (`renderer/`) è una pagina web statica: la stessa nella finestra desktop e nel browser.
- La **finestra** (`src/main.js`) è un guscio Electron sottile; i dettagli, e come sostituirlo con Tauri, sono in [docs/ARCHITETTURA.md](docs/ARCHITETTURA.md).
- Per contribuire: [CONTRIBUTING.it.md](CONTRIBUTING.it.md).

Volendo, si possono anche compilare i programmi per ogni sistema (`npm run dist:win`, `dist:mac`, `dist:linux`), ma non è il modo previsto di distribuirlo.

## Perché il nome

Il nome è stato scelto con un'intenzione precisa. Platypus è il nome inglese dell'ornitorinco (*Ornithorhynchus anatinus*), un piccolo mammifero semiacquatico che vive nell'Australia orientale e in Tasmania. È uno dei pochi mammiferi che depongono le uova (i monotremi), eppure allatta i piccoli, anche se non ha capezzoli: il latte affiora da zone della pelle sul ventre della madre. Ha inoltre un becco simile a quello di un'anatra e le zampe palmate. Quando, alla fine del Settecento, il primo esemplare arrivò in Inghilterra, si sospettò che fosse un falso, cucito insieme con parti di animali diversi. George Shaw, del British Museum, che lo descrisse per la prima volta nel 1799, cercò le cuciture e, non trovandone, dovette riconoscere che l'animale era reale. Seguirono decenni di dibattito per collocarlo: era un mammifero, ma con caratteri che si attribuivano a rettili e uccelli. Alla fine furono le classificazioni a doversi adattare all'ornitorinco, e non il contrario.

Il nome richiama il momento di confusione che l'intelligenza artificiale, e in particolare quella agentica, sta determinando oggi. Anche un agente tiene insieme caratteristiche che finora appartenevano a categorie distinte: è un software, ma decide i passi da compiere, usa strumenti e agisce al nostro posto; non è una persona, ma gli si delegano compiti come a un collaboratore. Ne derivano le stesse difficoltà di collocazione.

*A Xenia, per l'ispirazione.*

## Licenza

[MIT](LICENSE) © 2026 Massimiliano Pane.
Font: Press Start 2P e VT323 (SIL Open Font License, inclusi in `renderer/fonts`).
