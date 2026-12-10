# Architettura

*English version: [ARCHITECTURE.md](ARCHITECTURE.md).*

Platypus è diviso in tre strati indipendenti. È quello che permette di farlo girare uguale su Windows, macOS e Linux, e un domani di cambiare il guscio (per esempio con Tauri) senza rifare né il motore né la grafica.

```
┌────────────────────────────────────────────────────────────┐
│ Guscio desktop        src/main.js + src/preload.js         │  Electron (o Tauri, shells/tauri):
│ (sostituibile)        src/autostart.js                     │  finestra, barra, notifiche, avvio
├────────────────────────────────────────────────────────────┤
│ Interfaccia           renderer/  (HTML, CSS, JS, canvas)    │  la stessa pagina nella finestra
│                                                            │  e nel browser
├────────────────────────────────────────────────────────────┤
│ Motore                src/core/  (Node.js, nessuna         │  legge i dati di Claude Code, tiene lo
│                       dipendenza esterna)                  │  stato, serve pagina e API su HTTP
└────────────────────────────────────────────────────────────┘
        ▲ transcript e registro (~/.claude)      ▲ hook (curl su TLS, chiave fissata → 127.0.0.1:47800)
                                                 ▲▼ hook di feedback (/platypus-hook/feedback, facoltativi)
```

## Disegni

Tre immagini dello stesso sistema: le parti e cosa passa fra loro, una richiesta di permesso dall'inizio alla fine, e il percorso di una riga del transcript. Sono scritti in Mermaid, così GitHub li disegna e cambiano con il testo. I confini di fiducia per la sicurezza sono disegnati nel modello delle minacce ([`security/THREAT_MODEL.md`](security/THREAT_MODEL.md), sezione 4).

### Le parti e i flussi di dati

```mermaid
flowchart TB
  CC["Claude Code e Cowork<br/>agenti, sottoagenti, CLI e app desktop"]
  FILES[("~/.claude<br/>transcript, registro, settings.json<br/>e il CLAUDE.md di ogni progetto")]
  subgraph ENG["Motore: src/core, Node.js, nessuna dipendenza npm"]
    direction TB
    IN["Ingresso<br/>sources.js legge i transcript<br/>punti degli hook /platypus-hook/*"]
    ST["Stato<br/>state.js: sessioni, agenti, costi, allarmi"]
    AN["Analisi<br/>mappa, bolla, verifica, sorpresa,<br/>pacco, rischio e paura, libro di bottega"]
    OUT["Risposte e scritture<br/>feedback agli agenti, hooks.js,<br/>claudemd.js, osint.js"]
    SRV["Server e avvisi<br/>index.js: API HTTP e SSE su 127.0.0.1<br/>notify.js"]
    IN --> ST --> AN
    ST --> SRV
    AN --> SRV
    AN --> OUT
  end
  DB[("~/.platypus<br/>platypus.db, opzioni, chiavi")]
  EMB["Motori del significato, facoltativi<br/>Ollama in locale, ONNX"]
  PAGE["Interfaccia: renderer/<br/>ufficio, mappa, pacco, Libro"]
  SHELL["Guscio: Electron (src/main.js)<br/>o Tauri (shells/tauri)"]

  CC -- "scrive i transcript" --> FILES
  FILES -- "solo lettura" --> IN
  CC -- "eventi degli hook: curl, TLS, chiave" --> IN
  OUT -- "additionalContext, ask" --> CC
  OUT -- "hook, sezione del CLAUDE.md,<br/>solo quando confermi" --> FILES
  AN <--> EMB
  ST -- "history.js, store/" --> DB
  AN -- "libro, rischi, pacchi" --> DB
  SRV -- "patch SSE, JSON" --> PAGE
  PAGE -- "chiamate API con una sessione" --> SRV
  SRV -- "notifiche, contatori" --> SHELL
  SHELL -- "finestra sulla pagina" --> PAGE
```

Cosa legge e cosa scrive fuori da Platypus: i file di Claude Code si leggono soltanto, tranne `settings.json` (gli hook, quando li installi) e il `CLAUDE.md` di un progetto (la sezione del Libro, solo dopo che ne confermi l'anteprima). Tutto quello che Platypus tiene sta in `~/.platypus` (vedi *Dati sul disco*). Le sole chiamate di rete vanno ai motori del significato sullo stesso computer, quando li accendi.

### Una richiesta di permesso, dall'inizio alla fine

```mermaid
sequenceDiagram
  participant CC as Claude Code
  participant E as Motore (index.js, state.js)
  participant P as Pagina (renderer)
  actor U as Tu
  CC->>E: POST /platypus-hook/permission (curl, TLS con chiave fissata, chiave dell'hook)
  E->>E: state.applyHook: l'agente aspetta, il suo rischio
  alt ufficio aperto e approveFromOffice acceso
    E-->>P: patch SSE: il fumetto con la richiesta
    E-->>U: notifica dal guscio
    U->>P: Y, E o N (dopo 0,4 s in vista)
    P->>E: POST /api/approve (allow, always, deny)
    E-->>CC: risposta dell'hook con la decisione
  else ufficio chiuso, troppe in attesa, o nessuna risposta entro approveWaitSec (120 s)
    E-->>CC: 204, nessuna risposta
    Note over CC: Claude Code chiede nel suo prompt
  end
```

Se rispondi prima nel terminale, Claude Code chiude l'hook e il fumetto sparisce.

### Una riga del transcript, dal disco alla pagina e allo storico

```mermaid
flowchart TB
  L["una riga nuova in un transcript"] --> S["sources.js<br/>legge solo quello che si è aggiunto"]
  S --> ST["state.js<br/>agente, strumento, costo, allarmi"]
  ST --> A1["mappa, bolla, stella polare<br/>worldmap.js, semantic.js"]
  ST --> A2["verifica e sorpresa<br/>grounding.js, surprise.js"]
  ST --> A3["rischio e paura<br/>risk.js, prudence.js, fear.js"]
  A2 --> BK["libro di bottega<br/>bottega.js"]
  ST --> Q["coda di scrittura<br/>history.js"]
  A3 --> Q
  Q --> DB[("platypus.db<br/>passi, sessioni, rischi")]
  ST --> PT["state-patch.js<br/>solo le differenze"]
  PT --> P["pagina: SSE /events"]
  P -. "quando apri il pacco" .-> PC["parcel/<br/>rilegge il transcript, a richiesta"]
```

## Motore (`src/core`)

Solo moduli di Node.js, nessun pacchetto npm: per questo la modalità browser parte senza `npm install`.

| File | Ruolo |
|---|---|
| `index.js` | avvio, server HTTP solo su 127.0.0.1, SSE, API, permessi in sospeso |
| `sources.js` | lettura dei transcript (`projects/**/*.jsonl`, compresi gli agenti dei Workflow in `<sessione>/subagents/workflows/<runId>/` con il loro `journal.jsonl`, e i riepiloghi in `<sessione>/workflows/<runId>.json`) e del registro delle sessioni, ricerca delle cartelle Cowork |
| `state.js` | stato di sessioni, agenti e sottoagenti, costi, avvisi, lavagne, rilasci, esecuzioni dei Workflow (fasi, costo e tempi per agente) e messaggi tra agenti |
| `hooks.js` | installazione e rimozione degli hook in `settings.json`; quelli di feedback a parte, con un loro marcatore |
| `archive.js` | archivio e replay con orologio virtuale |
| `osint.js` | integrazione con il sistema: finestra in primo piano, riprendi sessione, apri cartella (Windows / macOS / Linux) |
| `stats.js` | statistiche per giorno e settimana, report; tenute nella collezione `daily` dell'archivio |
| `notify.js` | quando c'è qualcosa da notificare (un agente che aspetta, un avviso nuovo, il report del giorno), uguale per tutti i gusci; lo stream `/api/shell/events` |
| `worldmap.js` | mappa della realtà: territorio, frontiera, traiettoria a 7 dimensioni |
| `semantic.js` | bolla del contesto e stella polare (TF-IDF, PCA, gruppi, allineamento), con vettori di qualsiasi lunghezza e di qualsiasi fonte ("spazi di significato") |
| `drift-rule.js` | la regola della deriva della stella polare e le sue soglie per fonte, scritte una volta sola: le usano il motore, il feedback "ritorno al compito" e, come `/drift-rule.js`, la mappa |
| `state-patch.js` | le differenze dello stream `/events` (vedi *Prestazioni*): le calcola il motore, le applica la pagina, che riceve lo stesso file come `/state-patch.js` |
| `embed/` | significato neurale (facoltativo): `index.js` (catena dei provider, cache, coda), `ollama.js` (Ollama in locale, solo loopback), `onnx.js` (carica il modulo ONNX facoltativo), `fake.js` (provider dei sinonimi, solo per la demo) |
| `grounding.js` | mappa contro territorio: ricordi scaduti (mtime sul disco con una cache di 10 s, e modifiche degli altri agenti), modifiche alla cieca, percorsi inventati, affermazioni nelle risposte e le loro prove |
| `surprise.js` | classificazione dei fallimenti (Jest, pytest, go, cargo, npm, tsc, Node, Python, PowerShell…), estratti degli errori e file citati, sorpresa, reazioni (si corregge/insiste/si ferma) e catene causali |
| `bottega.js` | Libro della bottega: lezioni per progetto dedotte dai fatti qui sopra, peso che si dimezza in 30 giorni, apprendimento dal vivo e dall'archivio, suggerimenti del Nonno, sezione per il `CLAUDE.md` |
| `claudemd.js` | scrittura prudente della sezione nel `CLAUDE.md` di un progetto: tra i marcatori, copia di sicurezza prima, il resto byte per byte, scrittura atomica |
| `feedback.js` | feedback agli agenti: dall'input di un hook alla risposta per Claude Code, come funzioni pure; i tre modi di ogni funzione, i limiti di frequenza (`Gate`), i progetti zittiti |
| `feedback-rules.js` | che cosa dice Platypus: una regola per funzione (lezioni a inizio sessione, Nonno, giro in tondo, modifica sopra il cambiamento di un altro agente, affermazioni senza prove, ritorno al compito), ogni testo costruito in inglese per l'agente e nella lingua dell'ufficio per il registro |
| `outcomes.js` | che cosa ha fatto un agente dopo un messaggio: probabilmente utile, ignorato o non si può dire, dai suoi passi successivi |
| `feedbacklog.js` | il registro dei messaggi, nella collezione `feedback` dell'archivio, con l'esito aggiunto sul messaggio; la demo usa una versione in memoria con la stessa interfaccia |
| `store/` | l'archivio di documenti (vedi *Storico* più sotto): `index.js` (`openStore`, `openStoreSafe`, le classi `Store` e `Collection`), `common.js` (linguaggio dei filtri, ULID), `memory.js` e `sqlite.js` (i due backend), `migrations.js`, `privacy.js` (campi dichiarati, `relPath`, `scrub`), `collections.js` (le dieci collezioni), `project-key.js`, `legacy.js` (import dei file della 2.12), `sqlite-load.js` |
| `parcel/` | il pacco della 2.19 (vedi *Il pacco* più sotto): `reader.js` (lettura limitata dei JSONL), `calls.js` (chiamate, blocchi, categorie, differenze, calibrazione, affitto), `tokens.js` (caratteri per token per tipo di testo e la sua calibrazione), `prices.js` e `prices.json` (prezzi indicativi datati), `index.js` (il servizio dietro le API, con la sua cache), `synth.js` (transcript sintetici di cui si conosce la verità, per prove e fixture), `demo.js` (i transcript della demo) |
| `ledger.js` | il registro delle sessioni (2.20): chi ha approvato che cosa, in ordine, letto dai transcript (dal vivo, e quelli del passato una volta, dal più recente, a piccoli pezzi), le risposte dell'ufficio ai permessi e le regole dei permessi in vigore; sigilla il registro di una sessione con una catena sha256 quando la sessione è finita; vedi *Il report di sessione* |
| `timeline.js` | le righe in ordine di una sessione (2.20), dal transcript o dal registro: chi ha approvato o rifiutato ogni azione e come lo si sa, la risposta dell'ufficio, la regola in vigore, la classe di conseguenza |
| `session-report.js` | il report di sessione (2.20): lo costruisce, scrive `report.json`, `report.html` e `report.md`, esporta una cartella con il suo manifest e ne controlla una |
| `ledger-synth.js` | una sessione finta con la verità nota (transcript, registro, rischi, messaggi), per le prove del registro, della timeline e del report |
| `history.js` | il lato del motore: apre l'archivio, importa una volta i file della 2.12, la coda di scrittura di passi e riassunti delle sessioni, conservazione, limite di dimensione, dimentica, compatta, esporta |
| `retention.js`, `history-query.js`, `search.js`, `experiments.js` | conservazione e limite di dimensione; metriche per giorno o settimana e la loro tendenza; ricerca nei passi salvati; gruppi dell'esperimento e le loro statistiche |
| `demo-history.js` | tre mesi di storico finto per la demo, in un archivio in memoria tutto suo |
| `weather.js`, `releases.js`, `describe.js`, `demo.js`, `demoworld.js` | meteo, rilasci git/gh, descrizioni degli strumenti, demo |
| `../i18n` | traduzioni (chiave = testo italiano, `locales/<lingua>/*.json`) |

Tutto ciò che dipende dal sistema operativo sta in tre punti: `osint.js`, `sources.js` (percorsi di Cowork e WSL) e `hooks.js` (`curl` / `curl.exe`).

### API (tutte su `http://127.0.0.1:<porta>`)

| Metodo e percorso | Cosa fa |
|---|---|
| `GET /events` | stream SSE dello stato: lo stato intero quando ci si collega, poi eventi `patch` con le sole differenze (e i fotogrammi del replay) |
| `GET /api/shell/events` | stream SSE per un guscio che fa girare il motore in un processo a parte: solo `counts` (sessioni, agenti, al lavoro, in attesa) e `notify` (`{kind, title, body, sid, key}`); non conta come una finestra dell'ufficio aperta |
| `GET /api/state`, `/api/settings` | stato e opzioni |
| `GET /api/hello`, `POST /api/session` | il saluto per avere una sessione. Tutte le `/api/*` e i due stream vogliono una sessione (intestazione `X-Platypus-Session`, o `?s=` solo per gli stream), altrimenti `401`. Una sessione vale per un solo avvio del motore. La finestra la riceve dal suo guscio nell'indirizzo, dopo `#` (`renderer/session.js`); una pagina aperta nel browser lì riceve invece un biglietto (`#t=`, vale una volta e per 30 secondi) e lo cambia con la sua sessione con `POST /api/session`; un altro processo dello stesso utente ottiene una sessione dimostrando di conoscere il gettone dell'installazione nella cartella dei dati, che non viaggia mai (`src/core/secret.js`). Pagine e file statici non ne hanno bisogno; gli hook hanno una chiave loro e ricevono risposta solo su TLS |
| `POST /api/settings` | salva le opzioni |
| `POST /platypus-hook` | eventi degli hook (asincroni) |
| `POST /platypus-hook/permission` | hook sincrono dei permessi: resta in attesa della risposta dall'ufficio |
| `POST /api/approve` | risposta a un permesso: `allow`, `always`, `deny` |
| `GET /api/agentmap`, `/api/agentmind` | mappa della realtà, bolla e stella polare (`/api/agentmind` dice anche la fonte dei vettori `src`, le sue soglie `th`, `pending`, `refining` e `fallback`) |
| `GET /api/embed`, `POST /api/embed` | il motore del significato: fonte in uso, stato di ogni fonte, cache; `{action: 'probe'}` controlla le fonti, `{action: 'clear'}` svuota la cache |
| `GET /drift-rule.js` | la regola della deriva per la pagina (lo stesso file del motore) |
| `GET /state-patch.js` | come la pagina applica gli eventi `patch` (lo stesso file del motore) |
| `GET /api/archive`, `POST /api/replay` | archivio e replay |
| `GET /api/session-report` | il report di una sessione (`sid`), mai con il testo; Cowork risponde 409 (2.20) |
| `POST /api/session-report/export`, `/api/session-report/verify` | esporta il report di una sessione (`sid`, `confirm: true`, `text: {prompts, inputs, tasks, results}`, `dir` facoltativa, completa e locale); controlla una cartella esportata (`dir`) |
| `POST /api/focus`, `/api/resume`, `/api/open-folder` | finestra, ripresa, cartella |
| `GET /api/stats/costs`, `/api/stats/honors`, `/api/report` | statistiche e report |
| `POST /api/demo`, `/api/cowork`, `/api/cowork-scan` | demo, ala Cowork, ricerca Cowork |
| `GET /i18n.js` | traduzioni per la pagina |
| `GET /api/grounding` | mappa contro territorio e sorprese di un agente o della sessione (`sid`, `aid`, `replay`) |
| `GET /api/bottega`, `/api/bottega/list`, `/api/bottega/hints` | il libro di un progetto (`sid`, `cwd` o `key`), i progetti con un libro, cosa direbbe adesso il Nonno |
| `POST /api/bottega`, `/api/bottega/learn` | fissa/ignora/ripristina/dimentica una lezione; `mute`/`unmute`; la guardia del progetto (`action: guard`, `mode`: `off`, `on`, `auto`) e le sue regole accettate come normali (`accept`/`unaccept`, `rule`); impara dall'archivio del progetto in background |
| `GET`/`POST /api/bottega/claudemd` | anteprima della sezione per il `CLAUDE.md`, con il suo `sha256`; scriverla (solo con `confirm: true` e lo `sha256` dell'anteprima) |
| `POST /platypus-hook/feedback` | hook di feedback sincrono: la risposta per Claude Code, oppure un `204` vuoto |
| `GET`/`POST /api/feedback/hooks` | se gli hook di feedback sono installati e le righe esatte; installarli o toglierli (solo con `confirm: true`) |
| `GET /api/feedback/log`, `/api/feedback/counts` | i messaggi agli agenti di un progetto con i loro esiti (`sid`, `cwd` o `key`); quanti per funzione negli ultimi 7 giorni |
| `GET /api/feedback/experiment` | i modi delle funzioni di feedback e i risultati dell'esperimento per gruppo, per un progetto (`sid`, `cwd` o `key`) e per tutti |
| `GET /api/parcel` | il pacco di un agente (`sid`, `aid`, `from`, `limit`): le sue chiamate con l'input per categoria, la divisione della cache, l'output, il costo indicativo e l'etichetta di ogni numero; la parte fissa e i suoi cambi; i dieci blocchi più pesanti per affitto; le quote; l'errore misurato delle stime |
| `GET /api/parcel/call`, `/api/parcel/block` | i blocchi di una chiamata (`n`), al massimo 200, per peso, e, quando la chiamata è esatta, `fixedDetail` (2.19.6: blocchi e sezioni del prompt di sistema, strumenti per gruppo, elenchi, il cambiamento dalla chiamata prima e il suo effetto sulla cache); il testo di un blocco (`i`), riletto ora dal transcript e tagliato a 20.000 caratteri |
| `GET /api/mail`, `/api/mail/letter` | le lettere tra un capo e i suoi sottoagenti (`sid`); una lettera (`id`), con il testo del compito e della risposta solo con `text=1` |
| `GET /api/history` | metriche per giorno o settimana (`metric`, `from`, `to`, `bucket`, progetto per `sid`, `cwd` o `key`), ognuna con la sua tendenza; `metric=all` per tutte |
| `GET /api/history/search` | i passi salvati per `file`, `command` o `error` (e `outcome`, `from`, `to`, `limit`), con un tempo massimo di 150 ms |
| `GET /api/risks` | le azioni rischiose salvate (2.14), per un progetto (`sid`, `cwd`, `key` o `project`) o per tutti; `session`, `from`, `to`, `missed=1`, `limit`; ognuna con i motivi e come tornare indietro, nella lingua dell'ufficio |
| `GET /api/fear` | la scheda PAURE del Libro: gli ultimi 90 giorni di un progetto per livello e per regola, e gli eventi più recenti; con un progetto, anche la modalità della guardia, le regole accettate e se gli hook di feedback sono installati e aggiornati |
| `GET`/`POST /api/store` | lo stato dell'archivio (backend, dimensione, conservazione, avviso); `compact`, `export`, `forget` (solo con `confirm: true`), conservazione e limite di dimensione |

Il server rifiuta le richieste con un `Host` o un `Origin` diversi da `127.0.0.1`/`localhost` (protezione dal DNS rebinding e dai siti web).

### Feedback agli agenti

`POST /platypus-hook/feedback` risponde entro 300 ms, usando solo quello che è già in memoria (lo stato, i libri, il registro). Una risposta più lenta, o qualunque errore, diventa un `204` vuoto e Claude Code prosegue come se Platypus non ci fosse. Le risposte usano solo questi formati degli hook:

| Evento | Risposta |
|---|---|
| `SessionStart`, `PreToolUse` (dalla 2.14, la paura), `PostToolUse`, `PostToolUseFailure` | `{"hookSpecificOutput": {"hookEventName": …, "additionalContext": "Platypus: …"}}` |
| `Stop`, `SubagentStop` | `{"decision": "block", "reason": "Platypus: …"}`, mai quando `stop_hook_active` è vero; nella 2.11 l'unica funzione che lo userebbe (le affermazioni) si ferma all'ombra, quindi non parte mai |

Mai `updatedInput` o `updatedToolOutput`, e `permissionDecision` solo come `ask` della guardia (vedi *Paura*), mai `deny`: Platypus aggiunge contesto, non decide al posto tuo. Ogni funzione è `off`, `shadow` oppure `on` (`fbSessionLessons`, `fbElder`, `fbLoop`, `fbStale`, `fbClaims`, `fbDrift`, `fbFear`, `fbContextDiet` nelle opzioni; `fbStale`, `fbClaims`, `fbDrift` e `fbContextDiet` (2.19: un `Read` intero di un file con una lezione `heavy-read` forte) arrivano al massimo a `shadow`, e `fbFear`, dalla 2.14, parte in `shadow`). Limiti: un messaggio ogni 2 minuti per agente, 6 all'ora per sessione, la stessa lezione una volta sola per agente; i messaggi in ombra contano come quelli mandati. La demo chiama la stessa funzione senza passare dalla rete, con i suoi modi e un registro in memoria.

### Significato (embedding)

La bolla e la stella polare misurano di che cosa parla un agente con dei vettori. La fonte lessicale (TF-IDF, sempre presente) confronta le parole; una fonte neurale capisce anche i sinonimi ("login" e "autenticazione"). L'opzione `embedEngine` sceglie: `auto` (quella di base: Ollama se risponde, poi ONNX se installato, altrimenti TF-IDF; solo fonti calibrate, vedi sotto), `tfidf` (solo lessicale), `ollama` o `onnx` (quella, oppure il TF-IDF dicendo perché). Con `auto` e senza Ollama, il motore riprova al massimo una volta al minuto, e solo mentre una bolla o la regola della deriva chiedono vettori.

- **Fonti.** Ollama si chiama con `http` di Node, solo su `127.0.0.1`, `::1` o `localhost` (`ollamaUrl`); il modello è `embedModel` o il primo modello di embedding presente, prima quelli misurati meglio (in testa `qwen3-embedding:0.6b`); Platypus non lancia mai `ollama pull`, mostra il comando. Il provider ONNX sta in `optional/embed-onnx/` con il suo `package.json` e fa girare `onnx-community/Qwen3-Embedding-0.6B-ONNX` (q8, pooling sull'ultimo token) in un `worker_thread`; il motore lo carica con `require` solo se `npm run embed:onnx:install` l'ha installato (quel comando chiede prima conferma ed è l'unico che scarica un modello).
- **Mai bloccare.** Una coda per tutto il motore, lotti di al massimo 16 testi, 5 s per richiesta (fino a 60 s mentre si carica un modello non ancora in memoria; poi si chiede a Ollama di tenerlo caricato per 10 minuti), prima gli agenti che si stanno guardando; 3 fallimenti di fila sospendono una fonte per 5 minuti. Un vettore che non c'è ancora semplicemente manca: si vede subito il quadro del TF-IDF ("affino…"), sostituito quando sono arrivati i vettori neurali di ogni compito e di ogni azione. Vettori di fonti diverse non si mescolano mai in un calcolo.
- **Testo e cache.** I pezzi del contesto di un agente tengono un breve estratto del loro testo in memoria (al massimo 320 caratteri, 480 per un'azione con il suo risultato), mai su disco. La cache tiene solo vettori e hash sha1: 5000 vettori in memoria e `embed-cache/<fonte>.bin` su disco, al massimo 50 MB per fonte.
- **Soglie per fonte.** I vettori neurali hanno somiglianze di fondo molto più alte del TF-IDF, per questo la regola della deriva ha una riga per fonte in `drift-rule.js` (fondo, allargamento, `rel`, `run`, `weak`), misurata con `scripts/embed-eval.js` su un insieme etichettato (risultati in `docs/plans/embedding-calibration.md`). Una fonte neurale senza riga è "non calibrata": `auto` la salta; scelta a mano, se ne vede la geometria, ma la regola della deriva dice "non misurabile". Misurati finora: sei modelli di Ollama e Qwen3-Embedding in ONNX hanno la loro riga; `nomic-embed-text:v1.5` e il vecchio modello ONNX `multilingual-e5-small` (sostituito nella 2.12.1) non battono il TF-IDF.

## Storico (`src/core/store`, `src/core/history.js`)

Dalla 2.13 il motore tiene i suoi dati in un archivio di documenti con un'interfaccia sola e due backend: `sqlite` (il `node:sqlite` già dentro Node, file `platypus.db` nella cartella dei dati; per questo serve Node.js 22.13) e `memory` (le prove, la demo, e il ripiego quando il database non si può usare). Un backend MongoDB per il server della 3.0 si aggiunge con `registerBackend` senza che il motore dipenda da lui; `scripts/store-conformance.js` è la suite che ogni backend deve passare.

- **L'interfaccia.** `store.collection(nome)` con `get`, `put`, `patch`, `delete`, `find(filtro, {sort, limit, skip, fields})`, `count`, `deleteMany`, `append`; `store.transaction`, `declare`, `forgetProject`, `export`/`import`, `getMeta`/`setMeta`, `info`, `flush`, `close`. I filtri sono un sottoinsieme stretto di quelli di MongoDB (uguaglianza, `$in`, `$gt`/`$gte`/`$lt`/`$lte`, `$exists`, `$or`, percorsi con il punto): tutto il resto è un errore, mai ignorato. `_id` è una stringa (un ULID se non è dato), i tempi sono millisecondi. Su questo computer le chiamate sono sincrone.
- **SQLite.** Una tabella per collezione (`_id`, `project`, `t`, `doc` in JSON), indici dichiarati per collezione, filtri tradotti in SQL solo con parametri; `busy_timeout` 3 s, WAL, `synchronous=NORMAL`. Le aggiunte aspettano in una coda e vanno sul disco in una transazione ogni 2 s o a 500 documenti; ogni lettura la svuota prima. Una tabella `meta` tiene la versione dello schema: le migrazioni girano in una transazione `BEGIN IMMEDIATE` dopo una copia `VACUUM INTO platypus.db.bak-<versione>` (si tengono le ultime due). All'avvio `quick_check` gira subito su un database fino a 64 MB, altrimenti in un worker. Un database rovinato, più nuovo o non scrivibile fa ripiegare `openStoreSafe` su `memory`, mette da parte il file come `platypus.db.broken-<data>` se è rovinato, e l'ufficio mostra "storico non disponibile: <motivo>".
- **Collezioni** (`collections.js`), ognuna con i suoi campi dichiarati, gli indici e la conservazione di base: `projects` (chiave, alias, remote senza credenziali, nome della cartella; per sempre), `lessons` (il Libro; peso basso e più vecchie di 180 giorni), `steps` (uno per azione finita; 90 giorni), `sessions` (un riassunto per sessione; 365 giorni), `feedback` (messaggi agli agenti e loro esiti; 365 giorni), `risks` (le azioni rischiose della 2.14, con la loro prudenza e com'è finita; come le sessioni, 365 giorni), `experiments` (il gruppo di una sessione per una funzione; 365 giorni), `parcels` (2.19: i numeri di ogni chiamata a Claude, mai testo; 180 giorni), `ledger` (2.20: gli eventi di una sessione in ordine, per il report di sessione: ogni chiamata a uno strumento con chi l'ha approvata o rifiutata, da `permissionDecision` e `toolDenialKind` di Claude Code, le richieste e chi le ha fatte, i cambi di modalità dei permessi, le interruzioni, le compattazioni, i checkpoint dei file di Claude Code, le risposte dell'ufficio ai permessi con il tempo di risposta, e le regole dei permessi in vigore; di un testo solo lo sha256, di un comando la forma; 365 giorni), `fingerprints` (2.21: l'impronta di ogni sessione; come le sessioni, 365 giorni), `daily` (statistiche per giorno e settimana; per sempre). La conservazione gira all'avvio e ogni 6 ore a piccoli gruppi; oltre il limite di dimensione (200 MB di base) se ne vanno per primi i passi più vecchi.
- **Chiave del progetto** (`project-key.js`): i primi 16 caratteri esadecimali dello sha1 del remote `origin` normalizzato (host in minuscolo, niente credenziali, niente porta, niente `.git`, ssh e https uguali); senza remote, la chiave della cartella, come nel Libro della 2.12. Le vecchie chiavi restano come alias. `git` si legge una volta per cartella, mai nel percorso degli eventi.
- **Privacy per costruzione** (`privacy.js`): una collezione accetta solo i campi dichiarati, ognuno con un tipo; una stringa libera è una riga di al massimo 300 caratteri, così una richiesta, una risposta o un'uscita non ci stanno. I percorsi sono relativi al progetto; fuori diventano `ext:<hash>/<nome del file>`. Gli estratti (firme degli errori, righe di prova, titoli dei commit, i messaggi agli agenti) passano da `scrub` (token, chiavi, password, stringhe di connessione, indirizzi e-mail, IBAN). Di un comando restano solo le prime parole semplici (`cmdShape`: `mysql -u root -p…` → `mysql`). I campi non dichiarati si scartano e si segnalano una volta per nome, oppure si rifiutano con `PLATYPUS_STORE_GUARD=reject` (le prove).
- **Il lato del motore** (`history.js`): `state.js` emette `step` quando un'azione finisce; passi e riassunti delle sessioni passano dalla coda di scrittura, che tiene il gruppo quando il database è occupato. Il Libro, le statistiche e il registro del feedback leggono e scrivono attraverso l'archivio. Il primo avvio importa una volta i file della 2.12 (`legacy.js`), lasciandoli dove sono e copiandoli in `legacy-<data>/`. Dimenticare un progetto toglie la sua chiave e i suoi alias da ogni collezione, il suo nome dalle statistiche, le copie di sicurezza e i suoi file della 2.12, poi fa `VACUUM`. Esporta scrive un file JSONL per collezione. La demo non scrive mai nell'archivio: ha un suo archivio in memoria (`demo-history.js`).
- **Le impronte delle sessioni** (2.21, `compare/store.js`, `compare/history.js`). Un documento per sessione in `fingerprints`: i cinque livelli di `compare/fingerprint.js`, gli hash dell'harness, la versione degli estrattori (`v`) e la fonte. I campi sono dichiarati uno per uno con i tipi stretti della guardia aggiunti nella 2.21 (`name`, `hash`, `enum:a|b`, `relpath`, e mappe con il tipo della chiave), mai stringhe libere; le mappe con chiavi libere (modelli, skill, gruppi di strumenti, server MCP, eventi degli hook) si salvano come elenchi di coppie `{ k, v }`, perché una chiave può avere un punto. Il marcatore dell'esperimento non si salva. Un'impronta si calcola due minuti dopo la fine di una sessione vera (il giro annota quali sessioni vere sono in ufficio, così anche una sessione che l'ufficio ha già tolto, o che c'era quando Platypus si è fermato, si calcola; l'attesa resta nei meta dello store con id, istanti e chiavi di progetto soltanto, mai una cartella, e "Dimentica questo progetto" la svuota), a richiesta (`fingerprintOf`), e per le sessioni già in `sessions` poche al minuto, dalla più recente, con un segno nei meta dello store; un giro legge al massimo 6 MB sul thread del motore (circa mezzo secondo ai 12–18 MB/s misurati); i transcript oltre 4 MB vanno in un worker di `worker_threads`, uno alla volta con un tempo massimo, e oltre 256 MB (o se il worker fallisce o va oltre il tempo) si salva solo `skipped`. Un'impronta di un'altra versione si rifà finché il transcript c'è, altrimenti si segna `old`. Gli hash usano `compare-key`, un segreto dell'installazione nella cartella dei dati.
- **Leggerlo** (`history-query.js`, `search.js`, `experiments.js`): metriche per giorno o settimana da `sessions`, `steps` e `feedback`, la tendenza delle ultime 4 settimane contro le 4 prima (almeno 5 sessioni per parte, altrimenti "dati insufficienti"); la ricerca in `steps`; e il modo esperimento del feedback, dove ogni sessione va in `on` o in `shadow` dallo sha1 del suo id e della funzione, con un intervallo al 95% di Newcombe per le quote e di Welch per gli errori ogni 100 azioni. Niente di questo gira nel percorso dell'SSE.

## Il pacco (`src/core/parcel`)

Quello che un agente manda a Claude a ogni chiamata, ricostruito dai transcript sul disco (2.19). Niente tokenizer e niente rete: ogni numero dice come è stato ottenuto.

- **Chiamate.** Una chiamata all'API è un `message.id` dell'assistente; i suoi blocchi stanno su righe diverse con lo stesso `usage` ripetuto, e l'output è il più grande `output_tokens` tra loro. Una chiamata riceve la catena di righe dalla sua prima riga indietro per `parentUuid` fino all'inizio o all'ultimo `compact_boundary`, quindi un ramo riavvolto non conta. Dopo una compattazione le righe che tiene (`compactMetadata.preservedMessages`) partono dopo il riassunto. Un sottoagente fork comincia con una riga `fork-context-ref` e una riga copiata dal capo (`isFork` nel suo meta): la sua parte fissa è quella del capo, e il resto della sua prima chiamata è il contesto **ereditato** (derivato). Gli allegati che Claude Code 2.1.3xx manda hanno `rendered`; gli altri (risposte degli hook, istantanee, registri) restano fuori dal pacco. `docs/plans/transcript-anatomy.md` elenca i campi letti, solo nomi e tipi, come visti sulle sessioni vere in C0.
- **Misurato, derivato, stimato.** L'input intero di una chiamata (`input_tokens` + cache scritta + cache letta) e il suo output sono **misurati**. La **parte fissa** (prompt di sistema, strumenti anche MCP, elenchi di skill e agenti) è **derivata** dalla prima chiamata: il totale meno i blocchi che il transcript mostra. La memoria non ne fa parte: è la categoria `memory` (sotto), e quando il transcript non la porta la sua quota probabile si toglie dalla parte fissa; i suoi cambi nella sessione sono segnalati. Il risultato di un singolo strumento è **misurato per differenza** tra due chiamate (Δ = totale(k) − totale(k−1) − output(k−1)), e scartato quando si discosta dalla stima più di max(150, 25%). Il resto è **stimato** dai caratteri per token per tipo di testo (inglese, italiano, codice, JSON, base64), calibrati sulla sessione stessa con una regressione ridge sulle differenze esatte e tenuti tra la metà e il doppio dei valori di base. Quello che il transcript non spiega (promemoria che Claude Code aggiunge e non salva) è `reminders`, derivato. Il pensiero di una chiamata è **misurato** quando il transcript ha `usage.output_tokens_details.thinking_tokens` (il testo del pensiero è vuoto); se il pensiero dei turni precedenti viene rimandato si decide per sessione, dai numeri ai confini dei prompt.
- **Categorie.** Input: `fixed`, `memory` (l'allegato `instructions` quando il transcript lo ha; altrimenti da `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md` del progetto e quello dell'utente, segnata "probabile"), `your-prompt`, `history-text`, `history-thinking`, `tool-calls`, `tool-results` (per strumento), `reminders`, `hook-context`, `platypus` (il contesto degli hook che comincia con `Platypus`), `agent-mail` (i messaggi dei compagni di un team, degli altri agenti e delle altre sessioni: `<teammate-message>`, `<agent-message>`, `<cross-session-message>`, o una riga dell'utente con `origin.kind` `peer`; dalla 2.19.2 una riga con `origin` conta come `your-prompt` solo se il tipo è `human`), `summary`. Dalla 2.19.3 decide anche il primo tag di una riga dell'utente o di un comando in coda, dopo un eventuale involucro `<system-reminder …>` (con o senza attributi) e una riga di presentazione: un tag di agente è `agent-mail`; `<ci-monitor-event>`, `<side-sessions-event>`, `<desktop-app-activity>`, `<task-notification>` sono `reminders`; `<tools-used-before-summary>` (il riassunto della compattazione dell'app desktop) è `summary` (`tagCat` in `calls.js`, usato anche da `wire.js`). Output: `thinking`, `text`, `tool-calls`. Cache: letta, scritta, nuova, dal posto di ogni blocco nel prompt.
- **Affitto.** Un blocco resta nel contesto fino a una compattazione e viaggia di nuovo in ogni chiamata dopo: il suo affitto è token × chiamate viaggiate, diviso in cache letta, cache scritta e nuovo.
- **Costo.** `prices.json`, datato, per modello (il prefisso più lungo del nome del modello); con un abbonamento (`parcelBilling: 'subscription'`, il valore di base) la vista dice "costo equivalente".
- **Posta.** Ogni `tool_use` Agent/Task di un capo è una lettera: il compito che parte, quello che il sottoagente ha letto (ogni blocco ricevuto, una volta) e i file che ha letto, la risposta (per un sottoagente in background la sua `<task-notification>`, non la ricevuta della chiamata Agent), il rapporto di compressione, e per un fork il contesto ereditato. Lo stato porta solo le misure stimate (`mailOut`, `mailBack`) per le buste in ufficio.
- **Sorgenti.** Le sessioni di Claude Code e le sessioni Cowork locali passano dallo stesso parser; la memoria di una sessione Cowork si legge dalla sua cartella `.claude`. La chat su claude.ai e le sessioni Cowork nel cloud non lasciano file sul computer e non si possono vedere.
- **Storico** (`parcel/history.js`). I numeri di ogni chiamata delle sessioni vere vanno in `parcels` (mai la demo), solo le chiamate nuove, al massimo ogni 5 minuti per sessione e una volta ancora quando finisce; i transcript oltre 16 MB si saltano. Cinque numeri per sessione vanno in `sessions` e diventano metriche dello storico: `fixed_share`, `tool_results_share`, `context_rent`, `compactions_per_hour`, `prompt_share`. Le chiamate salvate prima della 2.19.2 (senza la chiave `input.agent-mail`) le riscrive la passata di pulizia, una sessione per passata nel suo limite di byte (`restale`): le chiamate il cui totale torna ancora con il transcript prendono la divisione nuova, le altre `agent-mail: 0`, e i numeri della sessione si ricalcolano. Quando un file o un tipo di strumento prende una quota grande dell'input di un agente in due sessioni, il Libro impara una lezione `heavy-read` (prove: solo numeri).
- **La richiesta vera** (`parcel/wire.js`, 2.19.1). Claude Code 2.1.3xx registra la richiesta che manda: `api-request-shape` (prompt di sistema e strumenti), un `api-request` per chiamata (`base`, `keep`, `tail` di hash dei messaggi, `cacheControl`) e un `api-request-blob` per ogni messaggio distinto. Si legge così: i messaggi della richiesta `base` tagliati a `keep`, poi i messaggi di `tail`; un hash di `tail` (sha256 del JSON a chiavi ordinate di `{ role, content }`) è un blob, oppure un messaggio che il transcript ha già: una riga utente, un messaggio dell'assistente unito per `message.id`, o una serie di righe utente unite (senza gli allegati). Le richieste seguono le chiamate in ordine. Allegati, righe meta e riassunto dentro i messaggi spediti si riconoscono da un'impronta (testo intero, primi o ultimi 64 caratteri) e tengono la loro categoria. `calls.js` raccoglie queste righe nella sua stessa passata. `summary()` (chiesto ogni 2 s) guarda solo il file della sessione: quali chiamate possono essere esatte, e il costo MCP dalla forma (`mcp`: per server `mcp__<server>__*`, gli strumenti di Claude Code a parte, caratteri e token per chiamata, sulla sessione con cache letta, scritta e nuova). Solo `GET /api/parcel/call` divide una chiamata secondo il testo spedito (`exact`, i blocchi abbinati per id dello strumento, oppure `exactWhy`) e cerca gli hash mancanti nella sessione del capo, nei sottoagenti fratelli e nelle altre sessioni del progetto: al massimo 8 file e 128 MB di byte nuovi per richiesta, un file grande letto a pezzi in più richieste, gli indici tenuti per file, dimensione, mtime e primi byte, un file cresciuto letto da dove si era fermato, gli hash persi ricordati finché un file non cambia. Solo numeri e posizioni; `parcels` tiene i numeri della 2.19. Il formato non è documentato: la lettura è stata verificata su due sessioni vere, dove ogni chiamata si è risolta (solo struttura; `docs/plans/transcript-anatomy.md`).
- **La parte fissa, aperta** (2.19.6). Un blocco di testo di un messaggio spedito che contiene più allegati di sistema (Claude Code mette ambiente, modello, nomi degli strumenti differiti, elenco degli agenti, istruzioni dei server MCP, elenco delle skill, modalità auto e data in un solo messaggio con ruolo `system`, separati da una riga vuota) viene tagliato dove comincia un allegato, trovato dall'impronta della testa (o da quella intera per una coda corta); ogni pezzo tiene la sua categoria e il suo tipo di allegato. Prima il pacchetto intero prendeva la categoria della sua testa, e gli elenchi finivano nei promemoria o nel contesto degli hook. Uno strumento con `defer_loading` non pesa nella parte fissa: è elencato a parte e conta quando si carica, dentro il risultato di ToolSearch; `mcp()` segue la stessa regola. Per una chiamata esatta `fixedDetail` divide la parte fissa in prompt di sistema (blocchi, e sezioni per titolo markdown, riletti dalla riga della forma, mai tenuti; dalla 2.19.7 dalla posizione ricordata con i numeri della forma, così una forma che non si ritrova più negli indici si apre lo stesso), strumenti (di Claude Code, un gruppo per server MCP, strumenti del server; i differiti in fondo a 0) ed elenchi per tipo, in caratteri / `FIXED_CPT` per la scala della chiamata, così i pezzi fanno la parte fissa. Rispetto alla forma della chiamata prima dà gli strumenti aggiunti, tolti e cambiati di misura, i blocchi del prompt di sistema cambiati (per sezione) e l'effetto sulla cache: `appended` quando la cache letta copre ancora il 90% della parte fissa di prima, `rewritten` quando no, `expired` dopo più di un'ora. Titoli e nomi arrivano alla pagina solo quando si apre una chiamata; `parcels` tiene solo numeri.
- **Limitato e privato.** I file si leggono a pezzi di 4 MB, al massimo gli ultimi 200 MB; si tengono solo gli offset, e il testo di un blocco si rilegge dal file quando lo si chiede, tagliato a 20.000 caratteri, mai tenuto in cache né salvato. Le analisi restano per 8 file e si ricalcolano al massimo ogni 3 s. La collezione `parcels` tiene solo numeri. L'analisi gira nel thread del motore: la prima richiesta su un transcript molto grande richiede un po'.

## Il report di sessione (`src/core/ledger.js`, `timeline.js`, `session-report.js`)

Dalla 2.20 Platypus ricostruisce una sessione di Claude Code nello spirito della tenuta dei registri e della sorveglianza umana dell'AI Act: gli eventi in ordine, chi ha approvato ogni azione, le conseguenze e se si può disfare. Chi legge è chi ha fatto la sessione; Cowork resta fuori (Platypus non vede chi approva là).

- **Il registro** (`ledger.js`, collezione `ledger`). Un documento per ogni evento che conta: ogni chiamata a uno strumento con `permissionDecision` e `toolDenialKind` di Claude Code (chi l'ha approvata o rifiutata, misurato), le richieste e chi le ha fatte, i cambi di modalità dei permessi, le interruzioni, le compattazioni, le copie dei file, le risposte dell'ufficio appaiate con lo sha256 dell'input, e una fotografia delle regole dei permessi in vigore quando cambiano. Del testo solo lo sha256; di un comando la forma; il livello di rischio, le regole e l'effetto (`read`, `local`, `remote`) dall'input intero. I transcript dal vivo si leggono mentre crescono, quelli del passato una volta, dal più recente, a piccoli pezzi.
- **Il sigillo.** Quando una sessione è finita ed è ferma (un minuto se l'ufficio l'ha vista finire, dieci minuti altrimenti) e i suoi transcript sono letti fino in fondo, i suoi documenti si legano con sha256 nell'ordine `(t, _id)` e la testa va in un documento `seal`. `checkSeal` dice `unsealed`, `intact`, `grown` (ripresa dopo il sigillo) o `changed`. Nessuna chiave: chi può riscrivere lo storico può riscrivere anche il sigillo.
- **La timeline** (`timeline.js`). Le righe in ordine di una sessione dal transcript o, quando non c'è più, dal registro con lo stesso risultato: chi ha approvato o rifiutato ogni azione e come lo si sa (misurato, dedotto), la risposta dell'ufficio e il suo tempo, la regola in vigore, le azioni rischiose e i messaggi di Platypus al loro posto. Ogni azione ha una di cinque classi di conseguenza da `risk.js` (`consequenceOf`): nessuna, reversibile, reversibile con fatica, irreversibile, non si sa, ognuna con il suo perché; sempre una stima.
- **Il report** (`session-report.js`). `make` costruisce copertina, riepilogo, sorveglianza umana, conseguenze, deleghe, compattazioni, errori, regole e limiti, più la timeline, mai con il testo. `exportTo` scrive una cartella nuova (di solito `~/Downloads/platypus-report-<progetto>-<sessione>-<data>`) con `report.json` (JSON canonico, un evento per riga, ogni evento legato al precedente con sha256), `report.html` (senza script, CSP stretta), `report.md`, `manifest.json` (i file di partenza con misura, mtime e sha256, le opzioni, la testa, gli sha256 dei file) e `VERIFY.txt`. Il testo c'è solo a richiesta (richieste, input degli strumenti, compiti dei sottoagenti, risultati degli strumenti), passato da `scrub`. Platypus tiene di ogni esportazione la testa, l'ora e i tipi di testo in un documento `export`. `verify` (e `scripts/verify-report.js` fuori da Platypus) controlla i file, la catena evento per evento, la testa, se Platypus la conosce e se i transcript sono gli stessi.
- **La pagina** (`renderer/sreport.js`): un pulsante REPORT sulla bacheca del piano e su ogni riga dell'archivio apre il report in un pannello: riepilogo, sorveglianza, conseguenze, una timeline filtrata per agente, tipo, chi ha deciso e conseguenza, l'esportazione e il controllo di un'esportazione.

## Paura (`src/core/risk.js`, `prudence.js`, `fear.js`)

Dalla 2.14 Platypus nota le azioni difficili da disfare. Platypus non è una protezione: riconosce schemi noti e può non vedere quello che non conosce, e ogni giudizio è segnato "probabile".

- **Classificatore** (`risk.js`, regole in `risk-rules.js`). `classify({ tool, input, cwd, root, … })` dà il livello (0 niente, 1 attenzione, 2 pericolo, 3 irreversibile), le regole scattate, la categoria, la portata, come tornare indietro se si può, e quali prudenze contano. Un piccolo lexer spezza le righe di bash, PowerShell e cmd senza espandere niente, ed entra in `sudo`, `env`, `xargs`, `bash -c`, `cmd /c`, `powershell -Command`, `eval`, `ssh host …`, `find -exec` e `$(…)`. Segue `cd` e `git -C`, e legge i corpi degli heredoc solo dove li esegue una shell o un client SQL. Sono funzioni pure: niente comandi, niente file, niente rete; p99 molto sotto il millisecondo. Non vede: un comando nascosto in una variabile, in un file di script (`npm run deploy`, `psql -f`) o in una riga di un altro linguaggio.
- **Prudenza** (`prudence.js`). Nelle ultime 12 azioni dell'agente cerca: ha guardato prima (per categoria: `git status`, `ls` del bersaglio, `terraform plan`, un `SELECT` sulla stessa tabella…), una copia di sicurezza (commit, stash, branch, una copia, un dump), una prova a vuoto, un albero pulito (l'ultimo `git status`), la richiesta dell'utente (lessicale, "probabile"). Contano solo le prudenze che la regola dichiara. Una **paura mancata** è un livello 2 o più con punteggio sotto 0,5; aver guardato da solo vale 0,3.
- **Eventi** (`fear.js`, collezione `risks`). Il motore classifica ogni azione quando comincia, dal transcript, quindi con o senza hook. Una rischiosa diventa un documento con lo stesso `_id` del suo passo: regola, livello, prudenza, la forma fissa della regola (`git reset --hard <ref>`), il bersaglio relativo al progetto, il nome dell'agente, mai il comando. La conservazione segue le sessioni (365 giorni).
- **Cicatrici.** Dopo un'azione di livello 2+ si guardano le 8 azioni seguenti e il messaggio dopo dell'utente, in cerca di un danno: un errore nuovo sul bersaglio, un file che c'era e non c'è più, un tentativo di recupero (`git reflog`, un reset a `HEAD@{1}`, un ripristino), oppure "hai cancellato…" (lessicale). L'evento prende `outcome: damage` con i passi come prova, e il Libro una lezione `scar`: lezione dal primo caso se un segno sta nei fatti, altrimenti solo dal secondo; decade in 90 giorni invece di 30. Il Nonno racconta prima le cicatrici.
- **Ufficio** (opzione `fearEnabled`, accesa, osserva soltanto): un'azione rischiosa prudente fa sudare il personaggio; una paura mancata porta il Nonno con una mano sulla spalla e il timbro PERICOLO o IRREVERSIBILE sulla scrivania; una cicatrice resta sul personaggio per la sessione. Il fumetto e la notifica dei permessi aggiungono il livello, i motivi, la prudenza che manca e come tornare indietro; SEMPRE al livello 3 chiede una conferma in più.
- **Il messaggio della paura** (funzione di feedback `fear`, opzione `fbFear`, in ombra di base): al `PreToolUse`, per il livello 2 o più senza prudenza, una riga di contesto per l'agente, una volta per regola per sessione. Solo `additionalContext`: l'azione parte comunque.
- **Report, Libro, storico:** le paure mancate per agente e le cicatrici del giorno nel report; la scheda PAURE del Libro (`/api/fear`); le metriche di sessione `risky_actions`, `missed_fears`, `scars`.
- **La guardia** (`guard.js`, R8): al `PreToolUse`, per un'azione di livello 3 senza prudenza, la rotta del feedback risponde `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": …}}` (più l'`additionalContext` della paura, se c'è). Per progetto nel Libro (`guard`: `off` di base, `on`, `auto`) con le regole accettate come normali (`accepted`, che zittiscono anche il messaggio della paura), tutte e due nel documento del progetto. `auto` chiede solo quando `attended()` stima che qualcuno possa rispondere: un tipo di sessione interattivo (`cli`, `desktop`, `ide`, `cowork`, dall'`entrypoint` del transcript), non un sottoagente in background, un messaggio dell'utente negli ultimi 30 minuti; altrimenti registra una voce `guard` in ombra. R0 ha trovato che `ask` chiede in ogni modo dei permessi, anche sopra le regole `allow`, e diventa un rifiuto automatico dove nessuno può rispondere; l'hook non distingue quelle sessioni, da qui la stima. Fail open: una risposta in ritardo o fallita non è una risposta.

## Interfaccia (`renderer/`)

Pagina statica: `index.html`, `tokens.css` e `palette.js` (i token di disegno: ogni colore, misura, spazio e durata dei pannelli e del canvas; `npm test` fallisce per un colore o uno stile in linea scritto altrove), `style.css`, `game.js` (palazzo, piani, fumetti), `guide.js` e `guide.css` (il giro guidato del primo avvio, l'aiuto, la finestra degli hook, i tasti per permessi e schede), `worldmap.js` (mappa della realtà), `bottega.js` (Libro della bottega, con le schede STORIA e FEEDBACK), `store-ui.js` (le opzioni ARCHIVIO), `teams.js` (pannello SQUADRE: workflow, squadre, messaggi), `sreport.js` (il report di sessione, 2.20), `embed-ui.js` (le opzioni del "motore del significato"), `report.html`, `i18n-runtime.js`, più `/drift-rule.js` servito dal motore. Parla con il motore solo via HTTP e SSE. L'unico punto di contatto con il guscio è l'oggetto facoltativo `window.officeApp` (se manca, si è nel browser).

### Contratto `window.officeApp` (da `src/preload.js`)

| Funzione | Uso |
|---|---|
| `minimize()`, `close()` | pulsanti della barra del titolo |
| `toggleMaximize()`, `isMaximized()`, `onMaximized(cb)` | tutto schermo: il pulsante segue anche gli ingrandimenti fatti fuori dalla pagina |
| `togglePin()`, `getPin()` | sempre in primo piano |
| `setCounts({sessions, agents, busy, waiting})` | aggiorna l'icona nella barra e fa lampeggiare la finestra |
| `setWidget(on)` | modalità mini (finestra piccola sempre in primo piano) |
| `onGoto(cb)` | clic su una notifica → vai al piano della sessione |
| `getPower()`, `onPower(cb)` | se il computer va a batteria (`{battery: true \| false \| null}`), per l'`auto` del risparmio energetico (vedi *Prestazioni*); `onPower` c'è solo in Electron, senza la pagina richiede ogni 60 s |

## Guscio desktop (`src/main.js`)

Avvia il motore nello stesso processo, apre una finestra senza cornice su `http://127.0.0.1:<porta>/`, gestisce:
- icona e menu nella barra di sistema;
- notifiche (permessi, avvisi, report): quando lo decide il motore (`core.notify`, da `notify.js`), se mostrarle lo decide il guscio (la sua opzione "notifiche", la finestra già in primo piano);
- modalità mini;
- avvio all'accesso (`src/autostart.js`);
- su Windows, voce nel menu Start con l'AppUserModelID per le notifiche;
- su macOS, menu dell'app e icona nel Dock;
- su Linux, app_id/`desktopName` `platypus` (combacia con `platypus.desktop`) e Wayland: in nativo non esistono primo piano e posizione della finestra, quindi `getPin()` restituisce `false` e `PIN` propone di riavviare con `--ozone-platform=x11` (XWayland). La scelta è `x11` nel `config.json` dell'app, letto anche da `scripts/launch.js`.

## Guscio Tauri (sperimentale)

Il guscio predefinito resta Electron. Accanto si sta costruendo un secondo guscio in Tauri 2, in `shells/tauri/`, per misurare dimensioni, memoria e tempo di avvio e poi decidere con i numeri. Il piano, con il suo diario, è [`plans/tauri-shell.md`](plans/tauri-shell.md) (in inglese); questa sezione descrive il progetto deciso lì e si aggiorna man mano che i compiti si chiudono.

**Com'è fatto**

- **Una cartella tutta sua:** `shells/tauri/` ha il suo `package.json` (solo `@tauri-apps/cli`) e il suo `Cargo.toml`. Il `package.json` principale non riceve dipendenze nuove: chi usa Electron non scarica niente di nuovo.
- **Il motore resta Node:** il guscio cerca `node` nel `PATH` e avvia `node src/standalone.js --no-open` come processo figlio sulla porta scelta (`PLATYPUS_PORT`, oppure 47800). Se su quella porta risponde già un Platypus (`GET /api/state`), si collega a quello. All'uscita chiude il motore solo se l'ha avviato lui.
- **La finestra** è una webview di Tauri su `http://127.0.0.1:<porta>/`, senza cornice (la barra dei titoli la disegna la pagina), come quella di Electron. La navigazione resta sulle pagine del motore; i link esterni `http`/`https` si aprono nel browser.
- **`window.officeApp`** ha le stesse funzioni di Electron (tabella sopra). Uno script di inizializzazione, costruito con la porta vera, la definisce sopra `invoke` di Tauri, e solo sull'origine del motore. A quella pagina sono permessi solo i comandi del guscio (un permesso per comando, niente `core:default`, nessun permesso dei plugin); l'API completa `window.__TAURI__` non è esposta. Nessun comando accetta un percorso, un URL o una riga di comando. I messaggi dal guscio alla pagina (`onMaximized`, `onGoto`) sono semplici chiamate nella pagina.
- **Notifiche e contatori** arrivano dallo stream `/api/shell/events` del motore (`notify.js`), quindi i due gusci notificano le stesse cose. Il menu dell'icona ha le stesse voci di Electron; le sue azioni passano dalle API del motore (demo, Cowork, opzioni), e "collega a Claude Code" esegue `node src/hooks-cli.js` dopo una conferma.
- **Plugin:** `single-instance`, `autostart` (con lo stesso nome della voce di Electron, così i due non sono mai attivi insieme), `notification` (macOS e Linux), `opener`, `dialog`. Si chiamano solo da Rust, mai dalla pagina. La posizione della finestra si ricorda con la stessa regola di Electron (`src/bounds.js`); chiudere la finestra chiude l'app, come in Electron.
- **Per avviarlo:** una volta `npm run tauri:build`, poi `node scripts/launch.js --shell tauri` (senza compilazione il lanciatore spiega come farla e apre Electron). `npm run tauri:dev` lo fa partire dai sorgenti con la demo.

**Limiti** (dalla documentazione di Tauri 2; da confermare con le misure e le prove):

- Compilare dai sorgenti richiede Rust 1.90+ e le librerie di sistema: su Windows i Microsoft C++ Build Tools (WebView2 c'è già in Windows 10 1803+ e 11), su Linux `webkit2gtk-4.1` e `libayatana-appindicator`, su macOS gli Xcode Command Line Tools. Node.js serve comunque per il motore.
- Su Windows il guscio mostra le sue notifiche con l'ID `com.platypus.desktop`, registrato per l'utente, così dicono "Platypus" e un clic apre il piano, anche dai sorgenti. Su macOS e Linux il plugin delle notifiche non segnala il clic: il piano dell'ultima notifica si mostra la volta dopo che si apre la finestra.
- Su Linux l'icona nella barra non ha l'evento del clic né il suggerimento: tutto sta nel suo menu.
- Su Wayland WebKitGTK ha gli stessi limiti di Electron (niente primo piano, niente posizione della finestra).

**Misure** ([`plans/tauri-measurements.md`](plans/tauri-measurements.md), in inglese, con il metodo per ripeterle): su Windows il guscio Tauri occupa circa 5 MB sul disco invece di circa 370, mentre la memoria (circa 600 MB con la demo, quasi tutta del Chromium che disegna l'ufficio in tutti e due) e il tempo di avvio (circa 1 s) sono gli stessi. Linux è ancora da misurare.

## Prestazioni

Dalla 2.16 l'ufficio disegna solo quello che è cambiato, il motore manda solo le differenze e legge solo i file che possono essere cambiati, e un harness con due budget fa sì che resti così. Il piano, con ogni misura prima e dopo, è [`plans/2.16-performance.md`](plans/2.16-performance.md) (in inglese); i problemi trovati sono in [`plans/2.16-perf-findings.md`](plans/2.16-perf-findings.md) e i primi numeri in [`plans/perf-baseline.md`](plans/perf-baseline.md).

**Il harness** (`scripts/perf/`, `npm run perf -- [scenari…|all] [opzioni]`)

- **Che cosa fa girare:** Electron con le sonde accese, una volta per giro, 3 giri per scenario di base (nel rapporto la mediana e il minimo–massimo). Gli scenari (`scenarios.js`): `idle` (una sessione finita, niente demo), `busy` (la demo, il piano del capo con i sottoagenti; quello di base), `map` (le quattro viste della mappa della realtà, 30 s l'una), `mind` (la bolla e la stella polare), `book` (il Libro della bottega su STORIA), `hidden` (finestra ridotta a icona), `widget` (modalità mini), `soak` (30 minuti), ed `energy` ed `energy-busy` (come `idle` e `busy`, con `energySaving: 'on'` nelle opzioni del giro). `--engine-only` fa girare solo il motore, in un processo Node, con un suo client SSE (scenario `engine`, niente finestra).
- **Isolamento:** porta 47890 e dati in `.platypus-dev/perf` (svuotata prima di ogni giro); `--port N` usa invece `.platypus-dev/perf-<N>`, `--data-dir` una cartella qualsiasi, così più giri possono stare uno accanto all'altro. Ogni giro ha una casa temporanea nuova (`USERPROFILE`, `HOME`, `APPDATA`, `LOCALAPPDATA`, `CLAUDE_CONFIG_DIR`, `XDG_*`), `PLATYPUS_NO_WSL=1`, nessuna variabile `PLATYPUS_*` ereditata, e `Math.random` con il seme (`--seed`, di base 1). Il `settings.json` del giro ha `weatherCity: ''`: niente richiesta del meteo, cielo sereno, "Weather: off" nel rapporto, così giri di giorni diversi si possono confrontare. La finestra è 1280×760, senza fuoco, tenuta in primo piano mentre misura.
- **Le sonde** si caricano solo con `PLATYPUS_PERF` (`probe-main.js` da `src/main.js`, `probe-page.js` iniettata nella pagina); il motore non ne sa niente. Raccolgono: working set e CPU per processo (`app.getAppMetrics()`), lo heap JS della pagina, i disegni al secondo (i giri in cui la pagina ha pulito un canvas) e i giri del ciclo al secondo, byte e messaggi SSE ricevuti dalla pagina, i compiti lunghi, memoria e ritardo dell'event loop del processo principale, e il tempo fino al primo disegno utile. `--cpu-profile` e `--heap-snapshot` aggiungono profili e snapshot nella cartella del giro.
- **Uscita:** `<out>/perf-<data>.json` (ogni giro, le serie nel tempo, le mediane) e `.md` (le tabelle, stampate anche a schermo), di base in `.review/2.16-perf/runs/` (ignorata da git). L'intestazione dice la macchina, la frequenza dello schermo (fps e CPU la seguono: si confronta solo sullo stesso monitor), il meteo e le opzioni forzate.
- **Avvisi:** un fotogramma d'animazione chiesto e arrivato più di 250 ms dopo conta come in ritardo, e più di 2 al minuto in una fase vogliono dire una finestra coperta o fotogrammi lenti. Un giro `hidden` la cui finestra non si è ridotta a icona è segnato non valido e resta fuori dalle mediane.

**Come disegna l'ufficio** (`renderer/game.js`)

- **Al massimo circa 60 fotogrammi al secondo.** `frameGate()` stima il giro dello schermo con una media mobile e ne lascia passare uno ogni n (240 Hz → 60, 144 Hz → 72, 100 Hz o meno → ogni giro). I movimenti usano il tempo trascorso, quindi le velocità non dipendono dallo schermo. La mappa della realtà usa lo stesso limite.
- **Disegno solo quando cambia qualcosa.** Su un piano `frame()` aggiorna lo stato a ogni giro lasciato passare, ma ridisegna il canvas, i fumetti e le scritte delle lavagne solo quando: è stato chiamato `markDirty()` (uno stato nuovo da `reconcile()`, zoom, misura, il ritorno dalla mappa o dalla modalità mini); un'animazione continua ha chiamato `live()` (i pacchetti sui cavi nelle sale al lavoro, una lavagna che cade, l'ascensore, i coriandoli…); un'animazione a scatti è arrivata al confine che ha dichiarato con `tk(t, n)` o `redrawAt(ms)`; è cambiato `sceneSig(t)` (posizioni, fasi e direzioni di personaggi e comparse, gli stati a tempo, le lavagne che si scrivono, vista, zoom, passaggio del mouse, notte, il minuto dell'orologio a muro…); oppure sono passati 250 ms dall'ultimo disegno, una rete di sicurezza perché uno scatto non dichiarato arrivi tardi, mai perso. Un'animazione nuova fatta a ogni fotogramma deve usare `tk()` o `live()`, altrimenti si aggiorna solo ogni 250 ms. Atrio, area relax e seminterrato disegnano a ogni fotogramma. L'orologio della barra del titolo si scrive una volta al secondo.
- **Il ciclo si ferma tra un disegno dovuto e l'altro.** Su un piano fermo il ciclo smette di chiedere fotogrammi d'animazione e arma un timer solo, per il primo di: il prossimo scatto dichiarato, la rete dei 250 ms, un controllo ogni 35 ms per quello che solo il ciclo fa partire, e il secondo successivo dell'orologio. `markDirty`, `drawSoon`, `live`, il mouse, i tasti, la rotella, `visibilitychange` e i fotogrammi del replay lo svegliano subito; non c'è mai più di un fotogramma chiesto e un timer.
- **Coperto: una volta al secondo.** Sotto la mappa della realtà, nella modalità mini e accanto al Libro della bottega o al pannello SQUADRE l'ufficio continua ad aggiornare lo stato ma disegna una volta al secondo. Accanto al Libro o a SQUADRE, che lo lasciano vedere, torna a pieno ritmo per un secondo dopo che il mouse ci passa sopra, e subito dopo un cambio di misura o di piano (`drawSoon()`). Chi cammina porta il resto di un passo al punto successivo, così sotto una copertura arriva in orario. Una finestra ridotta a icona la lascia a Chromium, che smette di disegnarla.
- **Pioggia e neve** vanno a scatti di 100 ms con la stessa velocità di caduta (10 fotogrammi al secondo), così un piano con la pioggia non si ridisegna a ogni fotogramma.
- **La mappa della realtà** (`renderer/worldmap.js`) disegna i pannelli che ruotano a ogni fotogramma lasciato passare (il cubo della traiettoria in DOVE LAVORA, la bolla in COSA HA IN TESTA; fino alla 2.16 le viste si chiamavano TERRITORIO E TRAIETTORIA e BOLLA E STELLA POLARE); gli altri si ridisegnano solo quando cambia `panelSig()` (vista, agente, momento scelto, assi, zoom, passaggio del mouse, i dati scaricati, la misura di ogni canvas), quando un bordo che lampeggia arriva al suo prossimo scatto (`stepT`), quando un picco del sismografo si muove (`W.live`), oppure dopo un secondo.

**Che cosa risparmia il motore**

- **Le differenze sull'SSE.** `/events` manda lo stato intero solo a chi si collega; dopo, a tutti arriva `event: patch` con le sole differenze. `src/core/state-patch.js` le calcola nel motore e le applica nella pagina, che lo riceve come `/state-patch.js`: gli oggetti chiave per chiave, le liste i cui elementi hanno tutti un id elemento per elemento, le altre liste intere. Un cambio del solo `now` non manda niente, senza client collegati non si calcola niente, e dopo 15 s di silenzio un commento `: ping` tiene viva la connessione. La pagina applica una differenza senza modificare lo stato che ha, poi `reconcile()`.
- **Il lettore dei transcript** (`TranscriptWatcher` in `sources.js`): il `.meta.json` di un sottoagente si rilegge solo quando cambiano la sua data o la sua dimensione; l'elenco di una cartella si tiene in memoria finché non cambia la data della cartella e si rilegge dal disco almeno ogni 30 s; i `.jsonl` vecchi non seguiti, e le cartelle `subagents` delle sessioni vecchie, si ricontrollano solo nel giro completo dei 30 s finché fs.watch funziona; il controllo ogni 700 ms legge solo i file seguiti cresciuti negli ultimi 25 minuti, gli altri li legge la scansione ogni 4 s. Di fs.watch non ci si fida, e ogni giro è completo, dopo un suo `error` o `close` e per 10 minuti dopo che un file seguito è cresciuto senza un evento entro 1,5 s. Limite noto: una sessione vecchia ripresa senza una voce nel registro delle sessioni vive, se fs.watch perde il suo evento, compare al giro dei 30 s successivo.
- **L'hook Stop** (`feedbackAnswer`, `index.js`) prima di giudicare il turno legge solo la sua sessione (`pollSession(session_id)`: il transcript principale, i suoi sottoagenti e i diari dei Workflow, sul lettore principale, su quello della seconda cartella e su quello di Cowork), non tutti i file seguiti, ben dentro il limite dei 300 ms.

**Budget**

- **In `npm test`:** `scripts/unit-budget.js` avvia il motore da solo con la demo e il seme in un processo suo (casa temporanea, `PLATYPUS_NO_WSL=1`, una porta sua, mai la 47800) all'inizio dello smoke test e lo legge alla fine, così il suo minuto passa mentre girano le altre prove. Controlla quanto pesa `/api/state`, i byte di `/events` in 30 s, RSS e heap del motore dopo 60 s e il ritardo dell'event loop al p99, con limiti larghi (circa +50% sui valori misurati, `LIMITS` in cima al file) perché il rumore non lo faccia fallire.
- **Nella CI:** il job "Window · perf · busy" di `.github/workflows/ci.yml` (solo Windows) fa girare `busy` una volta per 2 minuti e lo confronta con `scripts/perf/compare.js` contro [`plans/perf-reference.json`](plans/perf-reference.json). Una misura fallisce solo se supera il numero del profilo di più di `worseBy` (+50%) e la differenza è più grande della sua soglia minima. I profili: `local` (le mediane della macchina di sviluppo, per i giri fatti lì) e `ci-windows` (il runner: niente GPU, uno schermo virtuale). Finché `ci-windows` non ha numeri suoi avvisa soltanto, confrontando con `local` per informazione, e il job è `continue-on-error`. La tabella va nel riepilogo del giro e nell'artifact `perf-busy-Windows`. Il harness guida solo Electron; il guscio Tauri si misura a mano.

**Risparmio energetico** (opzione `energySaving`, contratto in [`plans/2.16-energy-contract.md`](plans/2.16-energy-contract.md), in inglese)

- **L'opzione:** `auto` (quella di base), `on` oppure `off`, nel gruppo VITA D'UFFICIO delle opzioni con un suggerimento che dice che cosa cambia; ogni altro valore diventa `auto`. Il motore la conserva soltanto; decide la pagina. `energyOn()` in `game.js`: `on` → sì, `off` → no, `auto` → sì nella modalità mini o quando il guscio dice che il computer va a batteria, no quando è alla presa o non si sa (un browser, un sistema che non lo dice). `window.platypusEnergy()` dà la stessa risposta alla mappa della realtà; quando cambia, il ciclo si sveglia.
- **Che cosa spegne:** l'ufficio e i pannelli che ruotano nella mappa disegnano al massimo 15 fotogrammi al secondo, con il ciclo che aspetta su un timer invece di chiedere ogni giro dello schermo; il meteo resta alle finestre, più lento (dalla 2.17: pioggia e neve a 5 scatti al secondo invece di 10, le nuvole uno scatto ogni 400 ms; i vestiti restano); niente coriandoli (lo striscione della festa, le braccia al cielo e i suoni restano); le animazioni solo decorative stanno ferme (`deco(t, n)` al posto di `tk`: pacchetti sui cavi, nuvole, stelle e luci della città alle finestre, la "Z" del gatto, battiti di ciglia, fumo del caffè, scintille, lucine dell'albero). Resta tutto quello che dice qualcosa: chi cammina dove, stati, fumetti, avvisi, lavagne, ascensore, stati a tempo. La mappa della realtà scarica i dati ogni 6 s invece che ogni 2.
- **I gusci:** tutti e due danno alla pagina `getPower()` → `{ battery: true | false | null }` su `window.officeApp`. Electron risponde con `powerMonitor.isOnBatteryPower()` e offre anche `onPower(cb)`, alimentato dagli eventi `on-battery` e `on-ac`. Il comando `office_power` di Tauri legge `GetSystemPowerStatus` da kernel32 su Windows (un computer senza batteria è `false`) e altrove restituisce `null`; non ha `onPower`, quindi la pagina richiede ogni 60 s. Nel browser non c'è `officeApp`, quindi `auto` si accende solo nella modalità mini.

## Sicurezza

Dalla 2.18 ([piano](plans/2.18-security-review.md), in inglese). Chi e che cosa può attaccare Platypus, e da dove, sta nel modello delle minacce ([`security/THREAT_MODEL.md`](security/THREAT_MODEL.md)); ogni problema trovato, con la gravità, la correzione, la prova e lo stato, nel registro dei rischi ([`security/findings.md`](security/findings.md)), riletto entro il 2027-05-31 insieme ai rischi accettati. Come segnalare un problema: [`SECURITY.md`](../SECURITY.md).

- **Di chi si fida.** Dell'utente, del suo account sul computer, di Claude Code e del codice di Platypus. Non di quello che arriva da un repository o da una sessione (nomi di file e cartelle, titoli, uscite degli strumenti, errori, trascrizioni), né delle pagine web aperte nel browser, né degli altri programmi e degli altri utenti dello stesso computer.
- **L'API locale.** Il motore ascolta solo su `127.0.0.1`, controlla `Host` e `Origin`, e risponde alle `/api/*` e ai due stream solo con una **sessione** (`X-Platypus-Session`, o `?s=` per gli stream): un numero a caso che vale per un solo avvio del motore. La finestra la riceve dal suo guscio (Electron e Tauri), dopo `#` nell'indirizzo; un altro processo dello stesso utente la chiede con `GET /api/hello` e `POST /api/session`, dimostrando di conoscere il **gettone** dell'installazione (`<dati>/token`, una chiave HMAC che non viaggia mai: `src/core/secret.js`). La stessa prova dice al guscio Tauri che sulla porta c'è il Platypus dell'utente e non un altro programma. Una pagina che Platypus apre nel browser («Apri nel browser», `npm run web`) riceve invece un **biglietto** dopo `#t=`: vale una volta e per 30 secondi, si cambia con una sessione prima di ogni altra richiesta e poi sparisce dall'indirizzo. Una pagina aperta a mano, senza l'uno né l'altra, mostra l'avviso «chiuso a chiave» al posto dell'ufficio. Le due prove contengono la porta, così un inoltro da un'altra porta non apre una sessione. Limiti: al massimo 64 sessioni, 64 saluti in attesa (poi `429`), 32 stream della pagina, 8 dei gusci e 50 permessi in attesa; ogni risposta ha `nosniff` e una Content-Security-Policy.
- **Gli hook.** I comandi che Platypus scrive nel `settings.json` di Claude Code sono chiamate `curl` su **TLS sulla stessa porta**, con `--pinnedpubkey` legato alla chiave pubblica di una coppia di chiavi tenuta nella cartella dei dati (`tls-key.pem`), e mandano una **chiave degli hook** letta da un file (`-H @hook-header`), così la chiave non sta in `settings.json`. Un programma che prende la porta mentre Platypus è chiuso non passa il controllo della chiave: `curl` si ferma prima di mandare qualcosa e Claude Code usa la sua richiesta di permesso. In chiaro, gli indirizzi degli hook rispondono `401`. Gli hook di prima della 2.18 si riscrivono all'avvio, con una copia di sicurezza di `settings.json`. La cartella (`cwd`) nel contenuto di un hook vale solo se è locale o dentro WSL.
- **Comandi del sistema.** Nessun valore che viene da fuori entra nel testo di un comando: PowerShell lo riceve in variabili d'ambiente, `cmd` non cerca programmi nella cartella del progetto (`NoDefaultCurrentDirectoryInExePath`), su macOS la cartella va tra apici semplici. Si aprono o si riprendono solo cartelle locali vere (`src/core/localpath.js`): niente percorsi di rete, niente file, niente pezzi che finiscono con un punto o uno spazio su Windows.
- **Testo verso l'agente e verso `CLAUDE.md`.** Lezioni, chiavi e messaggi passano da un solo filtro (`src/core/sanitize.js`): niente caratteri nascosti, lunghezza limitata, chiavi con `@percorso`, commenti HTML o accenti gravi rifiutate; ogni valore nel `CLAUDE.md` è un blocco di codice che da dentro non si chiude; si scrive esattamente il testo dell'anteprima (SHA-256).
- **La pagina.** Content-Security-Policy senza `unsafe-inline`, `esc()` su ogni testo che finisce in HTML, apostrofo compreso; Y/E/N rispondono a un permesso solo dopo 0,4 s che è in vista.
- **I dati.** Prima di salvare un passo o un estratto si tolgono i segreti riconosciuti, e poi si taglia; le mappe per nome (progetti, tipi di agente) non hanno prototipo, così un nome come `constructor` o `__proto__` resta un nome.
- **La filiera.** Il motore non ha dipendenze npm; il modello ONNX facoltativo è fissato per revisione e SHA-256; gli strumenti di build hanno il loro lockfile (`tools/build`). In CI (`ci.yml`, job `security`): `npm audit`, `cargo audit`, la ricerca di segreti nella storia (gitleaks), il controllo dei caratteri nascosti (`scripts/hidden-chars.js`) e un minuto di fuzzing (`scripts/fuzz/ci.js`). Dependabot propone gli aggiornamenti; `CODEOWNERS` copre i file che guidano gli agenti.
- **Le prove.** `scripts/security-test.js`, una o più prove per ogni voce corretta del registro, ognuna fallisce senza la sua correzione; gira con `npm test`.

## Dati sul disco

| Percorso | Contenuto |
|---|---|
| `~/.claude/` | di Claude Code: letto, mai modificato, tranne gli hook in `settings.json` se li installi |
| `~/Downloads/platypus-report-<progetto>-<sessione>-<data>/` | un report di sessione esportato (2.20), solo quando lo chiedi; Platypus ne tiene solo la testa, l'ora e i tipi di testo |
| `~/.platypus/settings.json` | opzioni dell'ufficio |
| `~/.platypus/token` | il gettone dell'installazione (2.18): una chiave HMAC per aprire le sessioni dell'API, solo per il proprietario; non viaggia mai |
| `~/.platypus/hook-key`, `hook-header` | la chiave che gli hook presentano (2.18), e la riga d'intestazione che `curl` legge dal file; solo per il proprietario, viaggia solo dentro la connessione TLS controllata |
| `~/.platypus/tls-key.pem` | la chiave privata del certificato che il motore mostra agli hook (2.18); il certificato si rifà a ogni avvio, la chiave pubblica resta la stessa |
| `~/.platypus/platypus.db` | lo storico (dalla 2.13): Libro della bottega, statistiche, messaggi agli agenti, passi, riassunti delle sessioni, gruppi dell'esperimento, e piccoli segni come il giorno dell'ultima notifica del report; con `platypus.db-wal` e `platypus.db-shm` mentre è aperto |
| `~/.platypus/platypus.db.bak-<versione>`, `platypus.db.broken-<data>` | la copia fatta prima di una migrazione dello schema (le ultime due); un database rovinato messo da parte |
| `~/.platypus/legacy-<data>/` | una copia dei file della 2.12 fatta dal primo import |
| `~/.platypus/stats.json`, `bottega/`, `feedback/`, `notify.json` | i file della 2.12: letti una volta dal primo avvio della 2.13, poi lasciati come sono (per tornare alla 2.12) |
| `~/.platypus/launch.log` | messaggi dell'ultimo avvio della finestra |
| `~/.platypus/embed-cache/<fonte>.bin` | i vettori delle fonti neurali del significato, con lo sha1 del loro testo (mai il testo), al massimo 50 MB per fonte |
| `~/.platypus/models/` | il modello ONNX facoltativo, solo dopo `npm run embed:onnx:install` |
| `$PLATYPUS_DATA_DIR` | se è impostata, si usa al posto di `~/.platypus` (creata vuota, senza copiare la vecchia cartella di Agent Office), e i dati di Electron vanno nella sua sottocartella `electron/`: per le prove e per i loop di sviluppo che girano accanto al tuo Platypus |
| cartella dati di Electron (`Platypus`) | posizione della finestra e preferenze del guscio |
