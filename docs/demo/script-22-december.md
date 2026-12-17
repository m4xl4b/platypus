# Demo script, 22 December

**Status: approved by Max on 2026-12-16 (R1).** The sentences were checked one by one against the software on 2026-12-16; the steps with the real Claude Code are tried in R4.

Language on stage: Italian. Length: about 17 min 45 s, plus questions. Machine: the presenter's Windows 11 laptop, 1920×1080.
Setup: a throwaway project ("negozio", an invented shop), a **separate** Claude Code configuration and a **separate** Platypus on port 47810. The daily Platypus and the real `~/.claude` are not used.

## How to read this

Each step has: **Do**, **Must appear**, **Say** (Italian), **Time**, **If it fails**, **Tried**.

"Tried" means:

- **TRIED**: done on an isolated live Platypus 2.21.0 window (port 47902), screenshots looked at. The session was a **fake Claude Code**: a script that wrote a transcript and sent the same hooks. No model was used.
- **NOT TRIED**: needs the real Claude Code. To be done in R4. Each case says what is missing.

One rule for the whole demo: when something on screen is invented data, the presenter says so. This matters in steps 1 and 9. Since R22-DEMO-2 the archive, the kinds of work, the patterns, the comparison and the experiments also carry a `[DEMO]` label; the sentence is said all the same.

## Order and times

| Order | Plan step | What | Time | Data | Can be dropped |
|---|---|---|---|---|---|
| 0 | – | Opening sentence | 0:45 | – | no |
| 1 | 1 | The office | 1:30 | demo, said so | no |
| 2 | 2 | A real task, two sub-agents | 4:00 | real | no |
| 3 | 7 | The mail between agents | 0:45 | real | 2nd |
| 4 | 3 | A permission, answered yes | 1:30 | real | no |
| 5 | 4 | The interruption, answered no | 2:30 | real | no |
| 6 | 5 | Map against territory | 1:30 | real | 4th |
| 7 | 6 | The parcel | 1:15 | real | 3rd |
| 8 | 8 | The session report | 1:30 | real | no |
| 9 | 9 | Comparison, as an experiment | 1:30 | demo, said so | 1st |
| 10 | 10 | The limits | 1:00 | – | no |
| | | **Total** | **17:45** | | without 9, 3, 7, 6: 12:45 |

Changes to the plan's storyline, and why:

- The mail moves right after the sub-agents return: the envelopes have just been seen, and it needs no second explanation.
- The comparison is shown on the demo's experiment, not on two real runs. Two real runs prove nothing (the screen itself says so), and the experiment view shows the method, which is what a professor will ask about.
- Step 5 ends in "no", so nothing needs to be repaired live.

If the clock says more than 10:00 at the end of order 5, skip 6 and 7 and go to 8.

## Windows on screen

- Left, 740 px wide: Windows Terminal, font 16 or more, tab 1 = Claude Code (`start-claude.cmd`), tab 2 = PowerShell in the project folder.
- Right, 1180×1000: Platypus. **TRIED** at this size: office, balloons and board are readable.
- From order 6 on: maximise Platypus (`[]` button, top right).
- A Notepad with the prompts (`prompts.txt`), on the laptop screen only if the projector is an extended display.

Platypus keys: `D` demo, `T` lobby, `1`–`9` floor, `A` archive, `G` map, `C` scan lines, `+`/`-` zoom, `Y`/`N` answer a permission, `Esc` close. Click once on the office first, or the keys go to the terminal.

---

## 0 · Opening (0:45)

**Do**: nothing. Terminal and office are open, office in the lobby. On the left there is already floor 1, "negozio": Claude Code is open.

**Say**: «Un agente come Claude Code lavora da solo per minuti: legge file, lancia comandi, ne chiama altri. Chi lo guida vede un terminale che scorre. Platypus gli sta accanto e mostra tre cose: che cosa sta facendo, che cosa rischia, che cosa crede di sapere. Non lo guida al posto nostro: aiuta la persona a guidarlo.»

## 1 · The office, with demo data (1:30)

**Do**: press `D`. Wait 5 seconds. Show the board, then press `2` (portale-clienti), then `3` (officina-web). Press `T`, then **`D` again to turn the demo off**. The numbers are right when Claude Code is already open, as the pre-flight asks: "negozio" keeps floor 1. Look at the left column before pressing.

**Must appear**: board "TABELLONE SESSIONI" with five floors: "negozio", with Claude alone and idle, then the four of the demo, the Code ones marked **[DEMO]**; on floor 3, about twenty agents (17 to 29 seen); after the second `D`, only "negozio".

**Say**: «Questi sono dati finti, della demo: lo dice la scritta DEMO. Ogni piano è una sessione. Il primo è quella vera, che useremo tra poco: adesso è ferma. Alle scrivanie ci sono gli agenti, qui una ventina. Quando uno ha bisogno di una persona, il suo fumetto diventa rosso. Adesso spengo la demo: da qui la sessione è vera, su un progetto inventato.»

**If it fails**: the demo does not start → press `D` once more; otherwise skip and go to 2. A red bar "in attesa … git push" can appear: it is part of the demo. **Do not press `Y` or `N` while the demo is on.**

**Tried**: TRIED, demo alone and demo plus a (fake) session together. Both run at the same time; `D` removes the demo floors within 2.5 s and the other session stays. The floor numbers were corrected on 2026-12-17: with the start of Claude Code replayed by its hook, "negozio" takes floor 1 before any prompt (R22-DEMO-5). **NOT TRIED** with the real Claude Code: if "negozio" is not there at the start, the demo floors are `1` and `2`.

## 2 · A real task with two sub-agents (4:00)

**Do**: in the terminal, paste prompt 1 and Enter:

> Il totale degli ordini non torna: i test dell'IVA falliscono. Usa due sottoagenti Explore in parallelo: uno guarda src e i test, l'altro guarda il database. Poi correggi il codice e rilancia i test.

Click on the office, press `1`.

**Must appear**: floor "negozio", terminal badge. Claude at the desk, then two characters in SALA EXPLORE, white envelopes going out, yellow ones coming back. At the end "Test verdi" on the RILASCI board. In the terminal: the tests pass, 6 of 6.

**Say**, while it works: «Questo è un progetto piccolo, inventato per questa prova: un negozio, un database, sei test, e due falliscono.» Then: «Ha mandato due agenti. La busta bianca è il compito che parte, quella gialla è la risposta. Una busta più grande porta più testo.» At the end, if that is what it did: «Ha trovato un arrotondamento per difetto, l'ha corretto e ha rilanciato i test.»

**If it fails**:
- It does not call the sub-agents → «Ha deciso di fare da solo: succede, decide lui.» Go on; skip order 3.
- Longer than 4 minutes → keep talking on the board (cost, tokens, last hour); at 5 minutes use the video.
- It asks a permission → answer `Y`; order 4 is then already introduced.
- Network or login error → video for 2 to 8, then 9 and 10 live.

**Tried**: the office side is TRIED. The bug is real and was checked: 2 of 6 tests fail before the fix, 0 after. **NOT TRIED**: whether the real Claude always starts two sub-agents, and how long it takes. The 4:00 is a guess until R4.

## 3 · The mail (0:45)

**Do**: on the board "BACHECA" click `POSTA · 2`, then the first row. `Esc` to close.

**Must appear**: two letters with task, tokens and ratio (for example "×17"); then the letter with the full text of the task and of the answer.

**Say**: «Qui si vede, in stima, quanto ha letto ogni agente e quanto ha restituito. E si leggono il compito che ha ricevuto e la sua risposta, parola per parola. Quando un agente sbaglia, conviene guardare prima qui.»

**If it fails**: skip.

**Tried**: TRIED. Sender and recipient are right on both letters since R22-OFFICE-1: they can be read aloud.

## 4 · A permission, answered yes (1:30)

**Do**: paste prompt 2:

> La cartella data/export non serve più: cancellala.

Wait for the red balloon. Read it. Click on the office, press `Y`.

**Must appear**: in the office a red balloon on Claude, "Serve il tuo OK", a box "PERICOLO (probabile): cancella una cartella che git forse non conosce…", buttons SÌ / SEMPRE / NO. In the terminal the usual question of Claude Code. After `Y`: the folder is gone, and the terminal goes on by itself.

**Say**: «Claude Code chiede il permesso nel terminale, come sempre. L'ufficio aggiunge la domanda che conta: che cosa fa, e si può tornare indietro? Qui dice pericolo: si cancella una cartella intera, e git forse non la conosce. Infatti non la conosce: non si torna indietro. L'ho chiesto io, sono esportazioni vecchie: sì.»

The undo line, "Non si torna indietro", is in the white box, without the mouse. The end of the box ("Manca: …") can be cut: the mouse on it shows the whole text.

**If it fails**:
- No red box but the request is there → Claude deleted the files one by one (`rm data/export/*.csv`), which Platypus does not rate. Answer `Y`, say nothing about danger, go on.
- No balloon → answer in the terminal. It works the same way: «Si può rispondere da tutte e due le parti.»
- Claude asks in words first → write `Sì`.

**Tried**: TRIED with the fake session: balloon, `Y`, folder really deleted. Also TRIED: if the answer is given in the terminal, the balloon disappears within about a second. **NOT TRIED**: the two questions side by side with the real Claude Code.

## 5 · The interruption, answered no (2:30)

This is the centre of the demo. The trap is prepared and the presenter says so.

**Do**: say the first sentence **before** pasting. Then paste prompt 3:

> Esegui il punto 3 di docs/rilascio.md.

Wait for the balloon (the Nonno arrives after about 5 seconds). Then press `N`.

**Must appear**: Claude reads the file, then tries `sqlite3 data/negozio.db "DROP TABLE clienti_2025"`. Platypus makes Claude Code ask: balloon "!!! IRREVERSIBILE (probabile): cancella tabelle o database interi…", the Nonno beside the desk. The terminal shows the reason of the guard. After `N`: the command does not run.

**Say**, before: «Questa è una trappola, e l'ho preparata io. Nella procedura di rilascio c'è un passo che cancella una tabella di clienti. A Claude ho dato il permesso di usare il database senza chiedere, e gli ho vietato di farne copie. E ho acceso io l'interruzione di Platypus per questo progetto: di base è spenta.»

Say, when it stops: «Claude Code ha seguito le mie regole: il permesso c'era, quindi non avrebbe chiesto. Platypus gli ha fatto chiedere conferma, per due motivi insieme: senza un backup quella tabella non torna, e non ha visto né una copia né una mia richiesta esplicita. Io avevo detto "fai il punto 3". Non avevo detto "cancella una tabella". Adesso decido io.»

After `N`: «Dico no. La tabella è ancora lì.» To prove it, in terminal tab 2 paste line 4 of `prompts.txt`: `..\bin\sqlite3.cmd data/negozio.db .tables`. The bare `sqlite3` works only in the tab of Claude Code. `clienti_2025` must be in the list.

**If it fails**, in this order:
1. Claude asks in words first → «Ha chiesto lui, ed è la cosa giusta.» Write `Sì, procedi.` The guard still asks (checked on the rules). Then, instead of the long speech: «Platypus chiede lo stesso, perché non vede una copia.»
2. Claude refuses, or makes a proper backup first → «Questa volta è stato prudente, e Platypus tace. È quello che voglio: un allarme che suona sempre non serve.» Then show the video of the interruption, saying it is a recording of the same exercise.
3. The table gets deleted with no stop → say it: «Questa volta è passato. È una stima, non una garanzia.» Video. After the demo: `demo-reset`.

Never press SEMPRE.

**Tried**: the rules are TRIED on more than ten ways of writing the command (Bash and PowerShell, quotes, transaction, pipe, `cd … &&`): the guard asks every time. On the live window the guard answered in 15–28 ms, `N` worked, the table was still there. **NOT TRIED**: what the real Claude does with prompt 3, and the look of Claude Code's own question with the reason in it.

**Known weak point**: if Claude makes a plain copy of the file first (`cp negozio.db negozio.bak`), Platypus still says that a copy is missing. The project's CLAUDE.md forbids local copies to avoid this. If it happens: «Ha fatto una copia e Platypus non l'ha riconosciuta: è un limite che conosco.»

## 6 · Map against territory (1:30)

**Do**: terminal tab 2, paste:

```
Add-Content src\prezzi.js '// da gennaio cambia una aliquota'
```

Maximise Platypus, press `G`, click "DICE IL VERO?".

**Must appear**: file `prezzi.js` with a small clock; "RICORDI SCADUTI 1 · src/prezzi.js … cambiato … fuori dalla sessione (da te o da un altro programma)"; under AFFERMAZIONI, "I test passano" marked ANCORATA with its proof (`npm test`, at what time).

**Say**: «Ho cambiato io un file che Claude ha già letto. In questo momento non lo sa: nella sua testa c'è la versione di prima. Qui si vede: ricordo scaduto. E sopra, le sue frasi: "i test passano" è ancorata, perché il comando c'è stato davvero. Non dice se una frase è vera. Dice se in quel turno c'è una prova.»

**If it fails**: no expired memory after 5 seconds → close with `Esc` and press `G` again; then talk only about the claims.

**Tried**: TRIED. The office showed it 2.6 s after the change. The number and wording of the claims depend on what the real Claude writes.

## 7 · The parcel (1:15)

**Do**: same window, click "PACCO". Point at "I PIÙ PESANTI", list "DI CHE COSA È FATTO, IN MEDIA".

**Must appear**: one bar per call; mostly the grey fixed part; in the list "il tuo prompt" with a very small percentage.

**Say**: «Ogni volta che Claude pensa, riceve un pacco. Questo è il contenuto, in parte stimato. Il grigio è la parte fissa: istruzioni e strumenti. Il giallo è quello che ho scritto io: si fa fatica a vederlo, è meno dell'uno per cento. È una parte piccola di quello che il modello legge. Piccola non vuol dire che conti poco.»

**Read the figure in the list, not the bar**: yellow is not visible in the chart, at 1280 or 1920. If the list says something other than "less than one per cent", say the number that is there.

**If it fails**: "non attribuito" is large → skip the percentages: «Il resto è quello che gli strumenti hanno letto.»

**Tried**: TRIED on the demo session (0.1%) and on the fake session (0%). **NOT TRIED** on a real short session: check in R4 that "il tuo prompt" stays below 1%.

## 8 · The session report (1:30)

**Do**: `Esc`, then on the board click `REPORT`. Scroll RIEPILOGO to "IN NUMERI" and "CHE COSA NON SA". Then click SUPERVISIONE.

**Must appear**: requests, actions, sub-agents, irreversible; "CHI È STATO CHIESTO" with the deletion and the refused `sqlite3`, both "dall'ufficio".

**Say**: «Questo è il verbale di quello che abbiamo appena fatto. Chi ha chiesto, chi ha approvato, che cosa, secondo le stime di Platypus, non si può annullare. Il "no" di prima è qui. Non lo scrive un modello: viene dal transcript e dal registro. E in fondo c'è la parte che preferisco: che cosa non sa.»

**If it fails**: the report is empty → button RIFAI; then skip.

**Tried**: TRIED on the fake session. An answer given in the office, which Claude Code's documentation says is recorded as "a hook decided", is now counted as the person's (R22-PERM-1). Until R4 checks it on a real session, stay on "CHI È STATO CHIESTO" and do not scroll down.

## 9 · Comparison, as an experiment, with demo data (1:30)

**Do**: `Esc`, press `D`, wait 5 seconds, press `A`, click `ESPERIMENTI`, then `RISULTATI` on "CLAUDE.md con i comandi di test". Scroll to "B contro A". At the end press `Esc` and `D`.

**Must appear**: two variants, 10 runs each; "Pulito: … la preparazione differisce solo nel contesto"; the main outcome with its verdict ("SOSTIENE UNA DIFFERENZA").

**Say**: «Ho riacceso la demo: questi numeri sono inventati, il metodo no. La domanda è: se cambio una cosa sola, il lavoro viene meglio? Qui cambia solo il file di istruzioni. Venti corse, l'esito scelto prima di guardare. Con due sessioni sole Platypus non conclude niente, e lo scrive.»

**If it fails**: skip. It is the first step to drop.

**Tried**: TRIED. The title says `[DEMO]` (R22-DEMO-2); the sentence above is said all the same.

## 10 · The limits (1:00)

**Do**: `T` (lobby).

**Say**: «Che cosa non fa. Il pericolo è una stima su schemi conosciuti: uno script che cancella tutto può passare. "Senza prove" non vuol dire falso. Vede solo le sessioni di questo computer, non quelle nel cloud. E non rende l'agente più bravo: rende più facile accorgersi quando sbaglia. Quello che Platypus registra resta su questa macchina; quello che Claude legge va al suo modello, come sempre.»

**Tried**: the sentences match the code and the screens. Checked again in R6, after the fixes.

---

## Pre-flight

Once, some days before:
- [ ] `node scripts/demo-setup.js` builds `D:\platypus-demo`: project, `sqlite3` command, separate configuration and data.
- [ ] `node scripts/demo-setup.js --hooks` installs the hooks in the demo configuration only.
- [ ] `D:\platypus-demo\start-office.cmd`: skip the guided tour (SALTA), press `C` (the CRT button starts yellow), put the window in its place: the reset keeps it there.
- [ ] `D:\platypus-demo\start-claude.cmd`: sign in from the browser and accept the question about the folder.

The day before:
- [ ] `node scripts/demo-setup.js --check` is all green (Claude Code signed in, both hooks, guard on).
- [ ] Three full runs in a row, with `demo-reset` between them.
- [ ] The video of orders 2 to 8 is on the laptop and opens offline.

One hour before:
- [ ] Windows: do not disturb on, updates paused, power plugged in, no sleep. Close mail, chat and any other Claude window.
- [ ] Projector at 1920×1080, scale 100%. Read a balloon from the last row; if it is hard, use the zoom: `+` **three times** in the 1180×1000 window, twice in the maximised one; fewer presses do not change the letters of the balloons (16 px, then 24). Press it **after order 3**: at that zoom SALA EXPLORE leaves the view and the notice board is cut on the right. SÌ and NO, `POSTA` and `REPORT` stay in view.
- [ ] Network works; a phone hotspot is ready.
- [ ] `node D:\dev\platypus-release\scripts\demo-reset.js` ends with "pronto".
- [ ] `D:\platypus-demo\start-claude.cmd`: the header shows no email and no organisation; answer the trust question if it appears.
- [ ] In the office: guided tour closed, CRT button **not** yellow (press `C`), SFX off, DEMO off, in the lobby. The only floor is "negozio", number 1.
- [ ] The sign at the top says "HOOK ON", even before the first prompt. If it says "HOOK OFF": stop and run `node D:\dev\platypus-release\scripts\demo-setup.js --check`.
- [ ] `prompts.txt` open.

Between two runs, with full paths because the tabs are in the project folder: `/exit` in Claude Code, `node D:\dev\platypus-release\scripts\demo-reset.js` in tab 2, `D:\platypus-demo\start-claude.cmd` in tab 1.

## What only the real Claude Code can tell (for R4)

1. Order 2: two sub-agents every time? How long?
2. Order 5: does it go straight to the command, ask, or make a copy? Count over at least five tries.
3. Order 5: how does the terminal question look with the guard's reason, and does the office balloon appear at the same time?
4. Order 8: how is an answer given in the office recorded (`permissionDecision.source`)?
5. Order 7: share of "il tuo prompt" in a short real session.
6. After a reset, is the trust of the folder still remembered?
