# What's new

Platypus releases (up to 2.7 it was called Agent Office), newest first.

*Versione italiana: [CHANGELOG.it.md](CHANGELOG.it.md).*

## 2.21.1: clearer records of who decided

A hardening release before the presentation of 22 December. No new features.

- **Who decided, in the session report.** An answer given from the office balloon now counts as your decision, not as a hook's; it is paired with the action only when the fingerprint of the input matches, so another hook's approval can never become yours. A No or a dismissal in the terminal counts as yours too, and the kind of denial decides who refused when Claude Code writes two sources. "Always", chosen for the session only, is no longer listed as a standing rule.
- **Messages that were never sent.** Messages in shadow mode and messages dropped for being late are no longer counted as sent, and the timeline (window, HTML and Markdown) says that they were never sent. The interruption's question is for you, so it is no longer counted among the messages to the agents; a question that came too late is not counted as asked.
- **In the office.** The red balloon shows how to undo the action before what is missing; the shadow message on it is readable (it was dark red on red); the letter that comes back names its real sender and recipient; the experiment verdict that supports a difference stands out from "no clear difference".
- **The built-in demo is hidden.** The D key, the DEMO button, "try the demo" in the empty lobby and the tray item are gone; `npm run start:demo` still opens it for developers. It will be removed in a later version.
- **Safety and robustness.** Two expressions that took time growing with the square of the input (a long run of digits in a command, a long line of spaces in a Markdown file) now take linear time. The launcher says that Platypus is already open only when the port is really busy, not when an error message contains the word "port".

## 2.21.0: comparing sessions

When one Claude Code session goes better than another, Platypus now helps you see where the difference may come from: the prompt, the context, the harness or the loop. It reads only what is on your computer, keeps numbers, names and hashes, never text, and always says that a difference it observes is an association, not a cause.

- **The fingerprint of a session.** Every session gets a fingerprint in four layers plus its outcomes: the prompt (size, structure, acceptance criteria, corrections; never the text), the context (fixed part, memory files, skills, tool results, compactions, how full it got), the harness (models and effort, permission mode, MCP servers, hooks, skills and agents defined, test commands, Platypus's feedback), the loop (interactive or scripted, subagents, a plan with checkboxes, iterations, how it ended) and the outcomes (work closed and closed with evidence, time and cost, your interventions, errors, loops, claims without evidence, rework, missed fears). Every number says whether it is measured, derived or estimated. A fingerprint is computed after a session ends, on demand for an archived session, and a few at a time for the history already stored.
- **KINDS OF TASK.** Sessions are compared only within one kind of task: the same first prompt in the same project, a label you give, or an experiment. From the archive you can rename, merge and split kinds; the panel never shows outcomes, so the groups are decided before looking at results.
- **COMPARE.** From an archive row or a floor's board, pick two sessions: what was set up differently, layer by layer (a memory file that changed, the lead's model, a verifier defined or not…), what went differently during the work, the outcomes side by side, and the report and parcel of each session. The reading is always cautious: with two sessions it cannot be said whether the changes have anything to do with the difference in outcomes.
- **PATTERNS.** For a kind of task or a whole project, from 20 sessions: what goes with better or worse outcomes, with the difference, its 95% interval and the sessions on each side. With many comparisons at once some look notable by chance, so Platypus allows for it and sorts the rows into "stands out (associated, not proven)", "could be chance" and "no clear difference"; things that always go together are one row.
- **EXPERIMENTS.** One task, 2 to 6 variants, each changing one declared layer, several runs per variant. A session becomes a run from the office, or with a line `[platypus-exp: <slug> / <variant>]` in its first prompt. Platypus checks that the variants differ only in the declared layer and says "not clean" otherwise, compares each variant with the control on a primary outcome you choose, and gives a verdict only at the planned number of runs (at least 10 per variant). The parcel's numbers join in: how much the fixed part, memory and tool results weigh and cost in each variant.
- **In the office.** COMPARE opens with the session's identity card; an archive row says HARNESS CHANGED when the session was set up differently from the project's previous one; the Book has an EXPERIMENTS tab; the daily report gets a line when a pattern stands out at two checks in a row, and when an experiment reaches its planned runs.
- **The experiment runner**, for developers: `npm run experiment -- <file> --claude <path>` runs Claude Code in print mode once per planned run, in a throwaway clone of a fixed commit, with only the experiment's settings, caps on cost, turns and time, and a total you confirm by typing it. With `Bash`, file tools or MCP servers the agent acts as you, and native Windows has no sandbox. Claude Code also reads a `CLAUDE.md` in the folders above the clone, so the runner stops if it finds one there. It has run against the real Claude Code (2.1.336): 20 runs of two variants. That run showed that Platypus never read the marker of a print-mode run, because `claude -p` writes the prompt as a script's; now it does, and the runs join their experiment. The suggested order now separates the variant names (it printed "haikusonnet").
- **What is kept.** Four new collections in the history (`fingerprints`, `kinds`, `experiment_runs`, `daily_lines`), with only numbers, flags, names and hashes, kept as long as the sessions; the names you type stay in the settings; "forget this project" removes it from all of them. The demo has a world of its own: 168 sessions in two projects, one pattern that stands out, a clean experiment and one that is not.
- **The session report counts your desktop turns as yours.** In the Claude Code desktop app (and in VS Code and JetBrains) the prompts you type are recorded as sent through the SDK, so the 2.20 report counted them as a script's in "Who started the turns". They now count as yours. A ledger already sealed keeps its turns as they were stored, so its seal stays intact; a report built from the ledger alone says how many of those turns are probably yours.
- **Limits.** Observation finds associations, never causes; the runs of an experiment are not assigned at random; many features are estimates and say so; skills and agents are read from the disk, so the runner cannot vary them yet (nor the effort).
- **Docs:** the architecture notes gain *Comparing sessions*, with the four new API routes (`GET /api/compare`, `GET /api/patterns`, `GET`/`POST /api/kinds`, `GET`/`POST /api/experiments`) and the experiment runner.

## 2.20.0: the session report

Platypus now rebuilds a Claude Code session the way a record for review should read, in the spirit of the EU AI Act's record-keeping and human oversight: what happened, in order, who approved each action, what it changed, and whether it can be undone. It is for the person who ran the session; Cowork is left out.

- **REPORT on a floor and in the archive.** A new button on the floor's board and on every archive row opens the session's report in a panel over the office, with five tabs: summary (the session, where the report comes from, the counts, what it does not know), oversight (who was asked and what they answered, standing rules, what was approved without asking and by whom, irreversible actions approved without asking, refusals by a rule, the classifier or a hook, stops, who started the turns, Platypus's messages, the permission rules in force), consequences, a timeline filtered by agent, kind, who decided and consequence, and export. A time in any list jumps to its row in the timeline.
- **Who approved what, measured.** Claude Code writes down who allowed or refused every tool call (you once, you for the session, you for good, a rule, the mode, the auto mode classifier, a hook). Platypus reads it and marks it `=`; from an older Claude Code that does not write it, the approval is derived from the result and marked `Δ`. Answers given from the office are paired with the action by the sha256 of its input, with their response time; only the count of answers under one second is shown.
- **Five consequence classes.** Every action is none, reversible, reversible with effort, irreversible or unknown, with its reason (a file Claude Code keeps a copy of, a command that only reads, a push that left the computer, a message sent through an MCP tool, a command Platypus does not recognise…). These are estimates: Platypus recognises the patterns it knows and says "unknown" for the rest. Each class has a sign as well as a colour.
- **The ledger.** A new `ledger` collection in the history keeps, for 365 days, one document per event that counts, with only the sha256 of any text and the shape of any command, plus a snapshot of the permission rules when they change. Past transcripts are read once, newest first, in small pieces, so a report also works for sessions from before 2.20, and for sessions whose transcript is gone.
- **Sealed.** When a session is over and quiet, its ledger is chained with sha256 and the head kept; the report says whether the seal is intact, grown (the session was resumed) or changed. There is no key: whoever can rewrite the history can rewrite the seal too.
- **Export and check.** EXPORT writes a new folder (in Downloads unless you name one) with `report.json` (every event chained to the one before with sha256), `report.html` (no script, prints to PDF), `report.md`, `manifest.json` and `VERIFY.txt`. Text comes only if you tick it: your prompts, the commands and parameters of the actions, the subagents' tasks and what they reported back are ticked, tool results are not. Text goes through the secrets filter, which does not catch a password written in the middle of a sentence. CHECK AN EXPORT, or `node scripts/verify-report.js <folder>` outside Platypus, recomputes the files, the chain, the head, whether Platypus knows that head, and whether the transcripts are still the same.
- **Docs:** the architecture notes gain *The session report* and the three new API routes (`GET /api/session-report`, `POST /api/session-report/export`, `POST /api/session-report/verify`).

## 2.19.7: the sections of the system prompt, and architecture diagrams

- **The system prompt opens again into its sections.** In a running Platypus, the opened fixed part could show the three blocks of the system prompt without their sections, with the note "The sections of the system prompt cannot be read". The numbers of a request's shape stay in memory between one analysis and the next, but the sections were looked for again in the transcripts, and that search could fail, for example when the file holding the shape had left the cache. Platypus now remembers where the shape is and reads its sections from there.
- **Docs: architecture diagrams.** The architecture notes gain three diagrams, drawn by GitHub from Mermaid: the parts and what flows between them, a permission request from start to end, and the path of a transcript line to the page and the history. The layer picture now says that hooks travel over TLS and that the shell can be Tauri.

## 2.19.6: the fixed part, opened

The parcel showed the fixed part of a call as one number. When Claude Code records the request it sends (2.1.3xx), it now opens into what it is made of.

- **Open the fixed part.** In an opened call, the fixed part row has a ▸: the system prompt (its blocks, and the sections of each block by title), the tools (Claude Code's own, one group per MCP server, each tool with its weight) and the listings (skills, agents, MCP server instructions, names of the deferred tools). The pieces add up to the fixed part the call shows.
- **What changed since the previous call.** When the tools or the system prompt change between two calls, the opened call says what was added, removed or resized, and what it did to the cache: it stayed valid (only something appended at the end), it was rewritten (with the tokens written), or it had expired anyway after more than an hour.
- **Deferred tools weigh nothing until loaded.** Tools that Claude Code loads on demand (`defer_loading`) travel as a name only; their schema is paid inside the ToolSearch result. They are listed apart at 0, and the MCP cost per server no longer counts them.
- **The listings are no longer reminders.** Claude Code sends environment, model, the deferred tool names, the agent and skill listings and the MCP server instructions as one message. Platypus used to give the whole message the category of its first piece, so tens of thousands of characters of listings counted as system reminders (or hook context). Each piece now gets its own category: on a real session the reminders went from about 63k to 4k characters, and the fixed part grew by the same amount.
- **Docs:** the architecture notes describe the split, deferred tools and the new `fixedDetail` of `GET /api/parcel/call`; the transcript anatomy corrects the 2.19.1 note that system attachments were not in the recorded request.

## 2.19.5: transformers.js 4 for the ONNX embedder

The sixth Dependabot update of 2026-12-03, held back from 2.19.4, now tested with the real model.

- **`@huggingface/transformers` 4.3.2** (was 3.7.6) for the optional ONNX embedder, with onnxruntime-node 1.30.0 (was 1.21.0). `npm audit` of `optional/embed-onnx` is clean again (the `sharp` and `tar` advisories are gone), and the CI audit of that folder now fails the build instead of only reporting.
- **The embedder works with version 4.** As Dependabot proposed it, version 4 broke the provider: before loading a model it works out which files it needs from the `main` revision, not the pinned one, so a model installed with 2.19.4 or earlier no longer loaded ("config.json not found"), and a fresh install loaded without its tokenizer. The worker now loads the model from its folder on disk (the pinned revision), and the install script sends every request to the pinned commit, `main` included, then tries the model the way the worker will, offline.
- **No re-download needed.** A model installed by an earlier version keeps working, with version 3 or 4 of the packages. To move to version 4, run `npm run embed:onnx:install` again: npm updates the packages (about 480 MB, was 380 MB) and the model already on disk is used as it is.
- **Vectors change a little.** onnxruntime 1.30 gives the same quantized model slightly different numbers (cosine 0.91 to 0.97 with 1.21 on the same text). The embedding cache on disk now records which engine made its vectors and starts again when it changes, so old and new vectors are never mixed. Calibration measured again with the same set: as good or better (AUC 0.94, drift AUC 1), and the thresholds in use still hold.

## 2.19.4: dependency updates

Five of the six updates Dependabot proposed on 2026-12-03, checked and released together.

- **Electron 45.5.0** (was 44.9.3): Chromium 156 and Node.js 24.22. None of the changes Electron 45 makes incompatible is used by Platypus: the preload only loads `electron`, every `window.open` is refused, and `safeStorage` is not used.
- **Tauri shell:** `sha2` 0.11.1 (was 0.10.9; the HMAC of the handshake with the engine still matches its known vectors), `windows-registry` 0.101.0 (was 0.6.1; start at login and notifications on Windows), and the build tool `@tauri-apps/cli` 2.13.0 (was 2.12.5).
- **Release build tools:** `resedit` 3.1.1 (was 3.1.0), never shipped in the app.
- **Electron window in isolated runs:** with `PLATYPUS_DATA_DIR` set (tests, development loops), the window no longer looks for the old Agent Office preferences in the real Windows profile; with a temporary `USERPROFILE` that lookup threw an error and the window never opened. The Tauri shell already kept its preferences in `PLATYPUS_DATA_DIR`.
- **Not yet:** `@huggingface/transformers` 4 for the optional ONNX embedder. The tests use a stand-in for it, so a green run says nothing about version 4; it waits for a test with a real model.

## 2.19.3: small fixes

Four small bugs left after 2.19.2.

- **CI and app notices are not your prompt.** A pull-request CI notice (`<ci-monitor-event>`), a notice from the desktop app (`<side-sessions-event>`, `<desktop-app-activity>`) or a task notification used to count as your prompt when it arrived as a plain user message or as a queued command. They now go among the system reminders, and the summary the desktop app adds after a compaction goes to the summary. The rebuilt split and the exact one (`≡`) agree.
- **A reminder with attributes is a reminder.** `<system-reminder id="…">` was not recognised as a system reminder, so what it carried could fall into your prompt.
- **Past sessions are read again.** The history saved before 2.19.2 kept the old split, and the Book's "your words in the parcel" stayed high for past sessions. Platypus now rewrites those calls in the background, one session at a time and within the usual sweep budget, from the transcripts still on the computer; a call whose transcript is gone keeps its numbers. Calls saved by 2.19.2 are not read again: there, a CI notice still counts as your prompt (about 0.1%).
- **The envelope no longer flies behind the notice board.** An envelope whose arc crossed the floor's notice board disappeared behind it: it now flies flat, or goes round below the board.
- **Tauri shell:** `serde_json` 1.0.154 → 1.0.157, for two advisories published on 2026-12-06 (RUSTSEC-2026-0649, RUSTSEC-2026-0650).

## 2.19.2: your words are yours

After 2.19.1, a session run with an agent team showed your prompt at about 30% of every parcel. The words were not yours: the messages teammates send to the lead arrive as user text, and Platypus counted them as your prompt. On that session your own prompts were 0.1%.

- **A new category, messages from other agents** (green). Messages from teammates (`<teammate-message>`), from other agents (`<agent-message>`) and from other sessions (`<cross-session-message>`) have their own colour in the bars, in the opened parcel and in the legend, also when they arrive as a queued command while the agent is working.
- **Only what you typed is your prompt.** Where Claude Code says where a message comes from (`origin`, in 2.1.3xx), only a message typed or accepted by a person counts as your prompt; a message from another agent goes to its category, a system notification among the reminders. The rebuilt split and the exact one (`≡`) read it the same way.
- **Checked on the real sessions of this project** (numbers only, nothing kept): the agent-team session goes from 26% "your prompt" to 0.1%, with 26% of messages from other agents; on the others your prompt is now 0–3%.
- **Mind that** the history already saved keeps the old split, so the Book's "your words in the parcel" stays high for past sessions until they leave the 180-day window. The tests of the time axis no longer depend on the day they run.

## 2.19.1: the parcel, made clear

After 2.19 the sawtooth was hard to read, and the times of the calls did not seem to match the sessions on screen. 2.19.1 makes the parcel clearer, fixes two reasons why the times could look wrong (an old page of calls, times without a date), and reads the request as Claude Code records it.

- **The sawtooth has a time axis.** Times under the bars (with the date when it is not today or the session spans days), the start, the end, and "now" while the session is live. A pause longer than 5 minutes, the usual life of the prompt cache, breaks the axis with its length ("pause 43 min"); hovering it explains that the next call writes the cache again. Compactions say what they did ("compaction 97k → 19k"). Both axes say their unit, and one sentence above the chart says how to read it.
- **Which session, which agent.** A line above the chart names the session, the agent (main agent or subagent) and the time of its first call, so a mismatch shows at a glance.
- **The latest calls first.** In a session with more than 2,000 calls the view used to show the first 2,000, and the parcel called "the latest" could be hours old. It now opens on the latest page. Subagent lines found in the lead's own file (older transcripts) no longer count as the lead's calls.
- **Exact where Claude Code records the request.** Claude Code 2.1.3xx writes down the request it sends. Where a call's request is complete (every call of the two real sessions it was checked on), the opened parcel splits it by the text really sent and marks those numbers `≡ exact` (tokens still estimated from characters and scaled to the measured total); otherwise it says why and keeps the 2.19 estimate. Messages missing from the file are looked for in the parent session, sibling subagents and other sessions of the project, only when you open a call and within a fixed budget.
- **What your MCP servers cost.** The opened parcel lists each MCP server with its tools, the tokens it adds to every call, and its total over the session with how much came from the cache (estimated from the length of its tool descriptions and schemas); Claude Code's own tools and the system prompt are shown apart. Numbers and server names only.
- **Read again with a reader's eye:** the rent table shows the rent, its unit and its period; engine names (`nested_memory` and the like) no longer reach the screen; every amount says "tokens"; the legend names every colour and mark and shows on small windows too; the line on how far off the estimates are now appears; letters use the parcel's signs; the envelopes are explained; the mail list adds the letters the office saw that no `Agent` call started in the transcript (agents of a workflow or a team).
- **Checked on two real sessions** (structure and numbers only, nothing kept): every call read exactly, and against the exact split the 2.19 estimates hold for memory, tool results and the summary; your prompt is close in most calls but undercounted in some (−34% on average in one session); hook context does not agree in either direction and stays an estimate; the fixed part and the system reminders come out 15–36% and 90–180% higher, because 2.19 counts reminders that are not in the request Claude Code records (the request explains the measured total without them). The 2.19 rules were left as they are: correcting them barely changed the fixed part.
- **Mind that** the request format of Claude Code is undocumented: 2.19.1 reads it as reconstructed and checked on those two sessions, and a later Claude Code may change it. A call that is not exact keeps the 2.19 estimate, and the history keeps the 2.19 numbers.

## 2.19.0: the parcel

Every time an agent works, Claude Code sends Claude a parcel: the instructions, the tools, your memory files, the whole conversation so far, every file it read and every command output, and at the bottom, small, your own words. 2.19 opens that parcel. It is rebuilt from the transcripts already on your computer, with no extra tool and no network, and every number says honestly how it was obtained.

- **The PARCEL view** in the map of reality: one bar per call to Claude, growing call after call and dropping at each compaction, with the model's context limit as a line. Your prompt is bright yellow, so you can see how thin it is; Platypus's own context has its colour. Click a bar to open the parcel: what it is made of, how much came from the cache, what came back, the indicative cost, and the blocks by size. A block's text is read from the transcript only when you ask, and never kept.
- **The rent.** A file read stays in the conversation and travels again in every later call until a compaction. The view lists the heaviest blocks by rent: "this Read of `package-lock.json`: 40k tokens, travelled in 33 calls".
- **Measured, derived, estimated.** Totals and outputs are measured, as Claude Code wrote them; the fixed part and the size of each tool result come from differences between calls; the rest is estimated from the length of the text, with characters-per-token calibrated on the session itself. Each number carries its sign (`=`, `Δ`, `~`). On synthetic sessions with a known truth the fixed part is within 2% and the estimates within 1.4–3.5% on average.
- **The internal mail.** When a lead gives a task to a subagent, an envelope crosses the office from desk to desk, sized by the letter; a thinner one comes back with the result. Click it to read the letter, how much the subagent read and how little it returned ("read 186k, returned 600"). "Mail of this session" on the notice board lists them all, by size or by ratio.
- **Local Cowork sessions** have their parcel too. The chat on claude.ai and cloud Cowork sessions leave no files on the computer: the view says so.
- **Cost:** indicative prices per model, dated, in `src/core/parcel/prices.json`; with a subscription (the default, in Options → Costs and report) the view shows an equivalent cost, not money spent.
- **History:** the numbers of every call (never text) are kept for 180 days in a new `parcels` collection, and the Book's HISTORY tab gains five metrics: the share of the fixed part, the share of tool results, the context rent per session, compactions per hour of work, and the share of your own words.
- **A new kind of lesson, `heavy-read`:** when reading one file whole (a lockfile, a big log) or one kind of tool keeps taking a large share of the context in a project, the Book learns it and Grandpa says so when an agent is about to do it again: "use offset/limit or grep". A new feedback function, *context diet*, would tell the agent the same before a whole read; in 2.19 it runs only in shadow and is off by default.
- **Checked on real sessions** (structure only, nothing kept): the thinking of a call comes from the API's own count, a subagent working in the background answers with its notification and not the receipt, a fork's inherited context is shown as such, the lines a compaction keeps still count, and what Claude Code records but does not send (hook responses, snapshots) stays out. On those sessions the estimates are off by 17–25% on average, from about 50% before.
- **Mind that** the parcel is rebuilt from what the transcripts record: what Claude Code adds and does not save (some system reminders) shows up as an unexplained remainder, and the split inside the fixed part (system prompt, tools) is not shown. The first look at a very large session takes a moment.

## 2.18.0: locked

Platypus reads your Claude Code sessions, writes a few lines into `CLAUDE.md` when you ask, opens folders and terminals, and listens on a local port. 2.18 is a security review of all of it, done the way a company would keep a risk register: a threat model, eight reviewers, a verifier that tried to break every finding and every fix, and a test for each fix. Nothing you use every day looks different; a few things are now locked that were not.

- **The office API is locked.** Before, any program on the computer (another user's included) could read the state of the office or answer a permission request through the local port. Now the engine answers only to its own window and to processes that can prove they belong to the same installation: a secret key stays in the data folder and never travels. A web page could already do nothing, and still cannot.
- **Hooks are locked too.** Claude Code reaches Platypus over an encrypted local connection pinned to Platypus's own key, so a program that takes the port while Platypus is closed can neither answer a permission nor read what the hooks send. The hooks already installed are updated by themselves when the office starts.
- **Folder names stay names.** A folder or project name can no longer become part of a command, and "resume" no longer runs a program that a project ships in its own folder. Only real local folders are opened or resumed: no network paths, no files.
- **Lessons stay data.** What Platypus learns from your sessions goes to the agent and to `CLAUDE.md` through one filter: no hidden characters, no Markdown that can step out of its place, no file imports, no HTML comments. The preview of the `CLAUDE.md` section lists what was left out or changed, and exactly the previewed text is written.
- **Secrets stay out of the history.** Secrets are removed before an excerpt is cut, command shapes stop before anything that looks like a password or a token, and forgetting a project also empties the cache of its texts.
- **Sturdier with odd input.** Broken or huge transcript lines, agent types named like JavaScript internals, very long error lines: none of them stops the engine or the statistics any more.
- **The optional neural model is pinned**: it is downloaded from a fixed revision and checked against its SHA-256; a different file is not installed.
- **For developers:**
  - [`SECURITY.md`](SECURITY.md) says how to report a problem privately; the threat model and the risk register are in [`docs/security/`](docs/security/), with the accepted risks and their review date (2027-05-31);
  - `scripts/security-test.js` has a test for each fix and runs with `npm test`;
  - a new CI job runs `npm audit`, `cargo audit`, a secret scan of the history, a check for hidden Unicode characters and one minute of fuzzing; Dependabot proposes updates; `CODEOWNERS` covers the files that steer agents;
  - the release build tools have their own lockfile in `tools/build` (`npm run dist:tools` runs `npm ci` there).

**What changes in what you were used to**: an office address typed by hand in a browser shows a "locked" notice (open it from the app, from the tray's "Open in browser" or with `npm run web`); Claude Code sessions that were already open when you updated keep the old hooks, which Platypus now refuses: close and reopen them; the feedback hooks are now `curl` commands like the others (`--curl` is gone); Y, E and N do not answer a permission that has been in sight for less than half a second, and a held key does not answer; a new option, off by default, follows the other Linux users of WSL, root included (before, all of them were followed); the history export refuses a folder that already holds an export; the confirmation of "forget this project" has one more sentence.

## 2.17.0: one hand

Platypus grew one piece at a time: the office, the map, the Book, Grandpa, the options. 2.17 looks at all of it with a fresh eye and gives it one hand. The office is the same 80s pixel-art office; it is tidier, easier to read and easier to find your way in. A team of reviewers went through 54 screens in two languages and four window sizes, and what they found is fixed here.

- **One look.** Every colour now comes from the same sixteen, plus three dark tints for the backgrounds (the wood, the weave and the sky keep a few of their own). The pixel font is used only at 8 and 16 px, where it is sharp; running text is larger; nothing is smaller than 8 px. "finito" no longer reads "fnito": the text font was joining "fi" and "ff".
- **One family of panels.** The map, the Book, the options, the help, the agent card, TEAMS and the archive share one frame, one title row, one real close button of 24 px, one kind of tab and one kind of button. Each keeps its own colour, as before: green for the map, brown for the Book, pink for the help.
- **Desk lamps.** A pool of light around each occupied desk and a glow from the monitors: you see them when the office dims its lights in the evening. They cost nothing measurable.
- **A title bar that fits.** In a narrow window the counters and the buttons that do not fit leave whole, never cut in half, and the window buttons stay reachable down to 380 px. The lobby board uses the whole width of a wide window and no longer scrolls sideways.
- **A guided tour on first start**: five steps (floors and characters, permissions, the map and where the bubble is, the Book, the buttons of the title bar with their keys). You can skip it, and start it again from **?**, from the options or from the empty lobby.
- **The help says everything**: every key, and what the signs mean (stamps, sweat, scars, outfits, age and capes, Grandpa, the cat, HR, the pest).
- **The map of reality is easier to find and to read.** A **MAP** button on the floor's notice board, next to BOOK and TEAMS. The four views have plain names, with the old ones underneath and a line that says what each is for: **WHERE IT WORKS** (territory and trajectory), **WHAT'S ON ITS MIND** (bubble and north star), **IS IT TRUE?** (map versus territory), **SURPRISES**.
- **A permission you can always answer.** The balloon that asks stays inside the view. When the agent is out of sight or on another floor, a strip says how many are waiting and takes you there. From the keyboard: **Y** yes, **E** always, **N** no. Under ALWAYS a line says what it means: Claude Code decides what "always" covers, not Platypus (the old "for this session" was not exact). The long explanation of a risk is cut to three lines, and each level has its own mark (**!**, **!!**, **!!!**) besides its colour.
- **Hooks from the window.** HOOK ON / OFF is visible in narrower windows too, and a click on it explains what the hooks are and how to connect them. The empty lobby says it as well.
- **Options**: a title that stays in place, a "go to section" list, checkboxes drawn in pixels, selects that are no longer cut.
- **Mini mode.** Leaving it puts the window back exactly as it was, maximised included, in both shells; in Electron the window no longer grows by a couple of pixels at every round trip (or every time it is moved) on a display scaled to 125%. The strip shows who waits first, the action before the name, how many are waiting and how many more do not fit.
- **The cat has a life.** It used to leave the creative room only for an agent that was stuck or kept failing, so in real sessions it looked asleep for ever. Now every few minutes it wakes, walks to someone's desk, stays a little and goes back to sleep. Agents in trouble still come first, and it turns back if the trouble ends while it walks.
- **Weather on battery too.** Rain, snow, sun and moving clouds stay at the windows in energy saving, at a slower pace. Confetti and the other decorations still rest.
- **For keyboard and screen reader.** A visible focus ring; focus goes into a panel when it opens and back when it closes; the rows of the lobby board, the search and the mini strip can be opened with Enter; **[** and **]** (or **,** and **.**, easier on an Italian keyboard) move between tabs and views; a new permission request is announced; text contrast is at least 4.5:1. If the system asks for reduced motion, blinking and decorations stop and the office draws at 15 frames per second.
- **English and Italian.** Engine errors are said in the language of the office and say what to do ("Ollama is not answering: start it…"), singular and plural agree, the English uses one name for each thing.
- **Smaller fixes**: the ticker forgets the demo's lines when the demo stops; the lobby tabs open again after going back and forth; the archive has its tiles; the empty states say what to do.
- **Security**: the pages no longer allow inline styles (`style-src 'self'` in the content security policy; SEC-XSS-3 of the security review).
- **For developers:**
  - colours, sizes, spacing and durations live in `renderer/tokens.css` and `renderer/palette.js`; `npm test` fails on a colour written elsewhere, on an inline style, and if a font loses the Italian accented capitals;
  - `node scripts/tour.js` takes the office through 54 states with the demo and photographs each in four sizes and two languages, with a contact sheet (`--only`, `--day`, `--root` for another worktree);
  - `npm test` now runs the real cat on a fake floor, the mini-mode bounds on a fake window and the header of the content security policy; a test run alone can no longer end early and look green; `PLATYPUS_TEST_PORT` chooses the port of the tests;
  - the review's findings are in `docs/plans/2.17-visual-findings.md`, with before-and-after pictures in `docs/review/2.17/`.

**What changes in what you were used to**: the mini strip shows three rows instead of four (plus the counts); the lobby title is above the tabs; the options panel is wider; the numbers on the board are aligned to the left; the dark corners of the CRT effect are gone (the scanlines stay); done items on the whiteboard are grey; the map views have new names.

## 2.16.0: lighter

A pixel-art office should not keep a computer busy. 2.16 adds almost nothing you can see: it does the same with much less. The office now uses a fraction of the CPU it used, a little less memory, and a tenth of the traffic between the engine and the window; and a new energy-saving mode lightens it further in mini mode and on battery.

- **The office draws only when something changes.** On a floor where nobody moves, it draws again only when the next step of an animation is due, and pauses in between instead of redrawing the same picture at every refresh of the display.
- **About 60 frames per second on fast displays.** The office and the map of reality used to draw at every refresh of the display, up to 240 times per second; now about 60 (a little more on 144 and 165 Hz displays, unchanged at 100 Hz or less). Characters walk at the same speed. The rotation of the map's cube and bubble and the sway of the confetti were tied to the display and ran up to four times faster on fast displays; they now run at the same speed everywhere, the one of a 60 Hz display.
- **The map of reality, the Book and mini mode cost much less.** The office is no longer drawn under the open map or while mini mode hides it (the thin border around the map is redrawn once per second). In the map, only the rotating cube and bubble draw at every frame; the other charts redraw when something in them changes, or once per second.
- **Rain and snow at 10 frames per second** (Max's choice), falling at the same speed; a rainy floor no longer redraws at every frame. The storm flash lasts 100 ms instead of 90.
- **Beside the Book or the TEAMS panel, the office redraws once per second** (Max's choice). It goes back to the full rate for one second when the mouse moves over it, at once after a resize or a change of floor, and when the panel closes.
- **The engine sends only what changed.** The window gets the whole state once, when it connects, and then only the differences, instead of the whole state about twice per second: the traffic with the busy demo goes from 82.5 to about 8 KB/s. With no window connected, nothing is prepared at all.
- **The transcript watcher no longer re-reads everything.** It used to re-read the details of every subagent it ever followed every 2.5 seconds and re-list every session folder every 4: with thousands of old sessions on disk this could take more than 10% of one core and stall the engine for a quarter of a second each time. Now it reads only what can have changed (in a test with 3000 old sessions, 10–14% → 2.5–5.6% of one core, stalls 236–270 → 22–26 ms). One case is slower, accepted by Max: an old session resumed without the live session list (old Claude Code, WSL, a second Claude folder), when the system misses the file's change notification, can take up to 30 seconds to appear instead of about 2. Recent Claude Code writes the live list, and then the session appears within 5 seconds.
- **The Stop hook answers faster.** Before judging a turn, the feedback hook read every followed transcript; now it reads only its own session: about 1 ms instead of 11–100 ms, depending on how many files are followed. In a second Claude folder and in Cowork it now also judges the turn on its very last lines, even when the file watcher is late.
- **Energy saving**, in OPT → OFFICE LIFE → *Energy saving*: *Automatic* (the default), *On* or *Off*. When on, the office draws at most 15 frames per second; no weather at the windows; no confetti (the banner, the raised arms and the sound stay); the decorative animations stand still (cable packets, clouds, stars and city lights at night, blinks, coffee steam, sparkles, the Christmas-tree lights); everything that tells you something still moves (people, status, monitors, balloons, alerts, boards, the elevator). The map of reality updates every 6 seconds instead of 2 and draws at most 15 frames per second. *Automatic* turns it on in mini mode and, when the system reports it, on battery (Electron on every system, the Tauri shell on Windows only). With the busy demo it takes the CPU down again by about 40% (47.7 → 27.1% of one core).
- **Mini mode fixes.** In the Tauri shell, entering mini mode no longer freezes the window (it had locked up since 2.12). In both shells, the maximise button on the mini strip now brings back the full office, not only the full window.
- **For developers:**
  - `npm run perf` measures the window on fixed scenarios (idle, busy, map, mind, book, hidden, widget, energy, energy-busy, soak, or the engine alone), with a fixed seed, 3 runs and the median: memory and CPU per process, frames, SSE traffic, event loop, first paint. It runs in isolation (its own port, data folder and temporary home) and writes a JSON file and a markdown table. See the Performance section of [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#performance);
  - `npm test` now includes a budget: the engine runs the busy demo for 60 seconds and fails on a state, traffic, memory or event-loop delay well above today's. It takes about 70 s instead of 40;
  - the CI has a `perf` job on Windows that runs the busy scenario, saves the tables and compares them with `docs/plans/perf-reference.json`; for now it only warns, until the reference has numbers from GitHub's machines;
  - `/events` sends the whole state on connection and then `patch` events; `src/core/state-patch.js` (served as `/state-patch.js`) applies them;
  - `PLATYPUS_NO_WSL=1` skips the WSL sessions, and with `PLATYPUS_DATA_DIR` set Electron no longer rewrites the Start-menu shortcut, so isolated runs leave the real ones alone.

**Before and after**, measured with `npm run perf` on the same Windows laptop (Ryzen 9 9955HX, 240 Hz display), Electron, the demo with a fixed seed, 3 runs, median. CPU is in % of one core for the whole app (engine, window, GPU), so above 100% it uses more than one core.

| | 2.15 | 2.16 |
|---|---|---|
| CPU, window still, nothing moving | 84.0% | 9.0% |
| CPU, busy demo | 137.1% | 47.7% |
| CPU, map of reality open | 167.2% | 34.4% |
| CPU, Book open | 140.5% | 22.5% |
| CPU, mini mode | 79.2% | 8.6% |
| CPU, minimised | 6.8% | 6.7% |
| Traffic engine → window, busy demo | 82.5 KB/s | 8.4 KB/s |
| Memory, busy demo | 576.5 MB | 534.5 MB |

- **What was not reached, or not measured:**
  - **Memory went down less than hoped.** An empty Electron window already takes about 350 MB, and most of what Platypus adds is the browser engine's own memory for drawing, not Platypus's data (a few MB); the target was revised from −12% to −5%.
  - **With nothing moving**, the window and its GPU process still take a few % of one core on a 240 Hz display, about 7.5%; the 5% target is met only with energy saving on (4.3%). Minimised it is 4.5% instead of the 4% hoped for: the GPU process alone keeps about 2–3%, whatever the page does.
  - **Memory over a long session** was not measured: the 30-minute test that would show slow growth was postponed.
  - The Tauri shell uses the same page and engine, so the same changes apply; it was measured once with the busy demo, with a simpler method than the table's: 38.9% CPU, 638 MB (indicative only). Energy saving in Tauri has not been tried on battery yet.

## 2.15.0: the interruption

2.14 taught Platypus to see the actions that are hard to undo and to warn about them. 2.15 lets it stop the hand, if you want, project by project.

- **The interruption, per project.** In the Book's FEARS tab, a project can choose: **off** (the default: Platypus only warns), **always**, or **automatic**. When it acts, before an irreversible action taken without prudence (a push to `main` with no look first, `rm -rf` outside the project, `DROP TABLE`, `terraform apply` with no plan…) Claude Code takes the automatic approval away and asks you, showing why: "Platypus (guard): IRREVERSIBLE (probably): pushes to the main branch… Do you confirm?". Platypus never answers "no" for you and never changes the command.
- **Automatic mode.** Platypus estimates whether someone can answer: it asks only in an interactive session (command line, desktop app, IDE, Cowork) where you wrote in the last 30 minutes, and not for a background subagent. Otherwise it lets the action run, warns only, and notes in the Book that it would have asked. In doubt it does not ask: it is an estimate, and it says so.
- **Why not always "always":** in a session where nobody can answer (a script with `claude -p`, a background agent), Claude Code turns the question into an automatic refusal, and Platypus cannot tell such a session from the hook. *Always* says so, and asks for a confirmation before you choose it.
- **Rules that are normal here.** *NORMAL HERE* next to a rule ("here `terraform apply` is normal") silences both the interruption and the fear message for that project; *CANCEL* undoes it.
- **What it needs:** the feedback hooks with `PreToolUse`, as in 2.14; the FEARS tab says when they are missing or from 2.13. If Platypus is closed or slow, Claude Code goes on as if the interruption did not exist.
- **The fear that warns stays as it was.** Platypus is not a protection: it recognises known patterns and can miss what it does not know.

## 2.14.0: fear and the elder

An agent has no survival instinct: to it, `git reset --hard` weighs the same as `ls`. 2.14 lends it a fear from outside, and makes Grandpa the keeper of what cannot be undone. Platypus is not a protection: it recognises known patterns, says "probable", and can miss what it does not know.

- **Risk classifier.** Every action is read, never run, and gets a level: attention (a lockfile, a dependency, the CI), danger (`git reset --hard`, `git clean -fd`, `rm -r` of what git may not know, `sudo`), irreversible (a push to `main`, a force push to a shared branch, `rm -rf` outside the project, `DROP`/`TRUNCATE`/`DELETE` without `WHERE`, `terraform apply`, `npm publish`, an MCP tool that sends, pays or deletes, secrets read and then a network call). It understands bash, PowerShell and cmd, quotes, `bash -c`, `sudo`, `xargs`, heredocs, and it does not cry wolf on `rm -rf node_modules`, a push to a feature branch or `DELETE … WHERE id = …`.
- **Prudence.** Before a risky action Platypus looks at what the agent did: looked first, made a commit or a copy, tried a dry run, started from a clean tree, or was asked by the user. Without enough of it, it is a *missed fear*.
- **In the office:** a prudent agent sweats; one with a missed fear stays calm, and Grandpa walks to its desk, puts a hand on its shoulder and stamps DANGER or IRREVERSIBLE on it. Option *Fear* in OPT, on by default: it only observes.
- **Scars.** When damage follows a risky action (a file that was there and is gone, new errors on it, `git reflog`, "you deleted…"), the event is marked and the Book gets a *scar*: "Here `rm -r <path>` already destroyed work on `data/export`. Before doing it again: make a commit or a copy." Grandpa tells scars first; they fade in 90 days instead of 30. A scar seen only in your words stays an observation until it happens again.
- **The permission balloon** and the desktop notification say how risky the action is, why, what prudence is missing and whether it can be undone. ALWAYS on an irreversible action asks once more.
- **Fear lent to the agent.** A new feedback feature, *Fear*, tells the agent, right after a risky action without prudence, what it risked and what to do now (Claude Code delivers hook context with the action's result, so it cannot stop the action), once per rule per session. **Shadow by default**, so it can be measured first; *experiment* compares the two groups in the Book. The feedback hooks now include `PreToolUse`: if you installed them with 2.13, reinstall them.
- **Report, Book, history:** missed fears per agent and the day's scars in the daily report; a FEARS tab in the Book (by level and rule, scars, the fear message's experiment); risky actions, missed fears and scars as history metrics.
- **The demo** acts it out on the isms-docs floor every four minutes, with three months of fake fear history. It never runs a command.
- **Privacy:** the history keeps the rule, the level, the prudence, the shape of the command (`git reset --hard <ref>`) and the target relative to the project, never the command.
- **Fixed:** Grandpa no longer gives his talk from the lift when the rooms of a floor move.
- **Not in this version:** the guard that gives you back the decision on irreversible actions. Claude Code's hooks can ask before an action, but in a session where nobody can answer (`claude -p`, background agents) the question becomes a refusal, and the hook cannot tell those sessions apart; how to handle that is still open.

## 2.13.0: a history of your sessions

Up to 2.12 Platypus kept a few JSON files and rebuilt everything else from the transcripts: enough for the office, not for questions about months, like "does this project go round in circles less than before?" or "since the loop messages are on, do agents change course more often?". 2.13 keeps a history, on your computer, made of facts and never of text.

- **One database, `~/.platypus/platypus.db`**, with SQLite built into Node.js: no new program and no new dependency. The Workshop book, the statistics and the messages to the agents move there, together with one record per finished action (tool, file relative to the project, outcome, shape of the error, first words of a command) and one summary per session (counts of actions, errors, loops, stuck phases, claims without evidence, surprises; model, cost, times).
- **Never text.** Each collection accepts only its declared fields, and a free field holds one line of at most 300 characters, so a prompt, a reply, an output or a file cannot fit. Paths are relative to the project; secrets in error lines and messages (tokens, keys, passwords, connection strings, e-mail addresses, IBANs) are replaced; a command keeps only its first simple words (`mysql -u root -p…` becomes `mysql`). Tests read the raw database file and find none of them.
- **One Book per repository.** The project key now comes from the `origin` remote without credentials, so two clones share their Book; projects without a remote keep the key of their folder, and the old keys stay recognised.
- **The Book's new HISTORY tab**: week by week, per project, loops, stuck phases, surprises, unstable commands, claims without evidence, stale memories, lessons sent and cost, each with a sentence ("loops: fewer than a month ago") and the number of sessions behind it, or "not enough data". A search over the stored steps by file, command or error opens the session in the archive.
- **The daily report** has a line of trend: the last 4 weeks against the 4 before, for all projects.
- **Experiment mode for the feedback.** Lessons at session start, Grandpa and out of the loop get a fourth mode, *experiment*: each session is assigned at random, half and half, to *on* or *shadow*, and the Book's FEEDBACK tab compares the two groups with a 95% interval ("likely helped 72% with the messages against 38% without"), or says "not enough data" under 10 cases per group. A before/after comparison would mix in model changes; random groups do not.
- **OPT → ARCHIVE**: backend and size, how long each kind of data is kept (steps 90 days, sessions and messages 365, low-weight lessons 180, daily statistics forever), a size limit (200 MB; over it the oldest steps go first), COMPACT, EXPORT… (one JSONL file per collection) and FORGET A PROJECT…, which removes the project from the database, its backups and the 2.12 files. *Forget this project* is also in each Book.
- **Never in the way.** Writes are batched every 2 seconds in one transaction; queries do not run in the office's live stream; a large database is checked in the background. If the database is damaged, written by a newer Platypus or in a read-only folder, Platypus keeps working without history and says so in a yellow bar; a damaged file is set aside and a new one is created at the next start. Two processes on the same database, a busy database and a crash in the middle of a write are tested.
- **The demo** has three months of fake history of its own, in memory (one project improving, one getting worse, the loop messages in experiment), so HISTORY, FEEDBACK and the report show something; it never writes to the real history.
- **Upgrading:** the first start imports the 2.12 files once and leaves them in place, with a copy in `~/.platypus/legacy-<date>/`, so going back to 2.12 still works (see the install guide).
- **Node.js 22.13 or newer** is now required in every mode (window, browser mode, Tauri shell): it is the first version with SQLite built in. With an older one Platypus does not start and prints the command to update.

## 2.12.1: fixes

- **Model names**:
  - a model whose name ends in `[1m]` (for example `claude-opus-4-8[1m]`, as the Claude app writes it) now counts as a 1M-token context, both in the context bubble and in the engine's estimate of how full the context is; before, it counted as 200k until the context went past that. The agent's card says "· 1M";
  - a character's age is measured against the newest model of the same family: `claude-fable-5` is young (it used to look "mature", compared with Opus 5.5), and a family Platypus does not know yet is young when its version is recent and old when it is not (`claude-instant-1-2`). The rules live in one place, `src/core/models.js`, shared by the engine and the page.
- **Cowork**: from the metadata of a Cowork session Platypus keeps only an explicit list of fields (title, session ids, process name, model, effort, dates, archived, completed), each with its type. The first message, the system prompt, the account name and the e-mail address are never read into memory, nor is any field the app adds in the future.
- **launch.log**: the launcher no longer empties it at every start: the previous log becomes `launch.log.1` (if Windows won't let it rename the file, it appends instead).
- **The Tauri shell, aligned with Electron**: started in the background (`node scripts/launch.js --shell tauri --background`) it now writes its messages to `launch.log` too, with the same rotation (before, they were lost); with `PLATYPUS_DATA_DIR` set, a Tauri copy stays apart from the Platypus already open, as Electron's does; and its GitHub workflow runs with a temporary data folder. Everything else in this release (model names, Cowork, embeddings) is in the engine and the page, which both shells share.
- **Tests**: they refuse to start unless `PLATYPUS_DATA_DIR` points into a temporary folder, so they can never write into your real `~/.platypus`. See CONTRIBUTING for the command.
- **Neural embeddings**: a test now checks that the thresholds in the code are the measured ones, model by model; `qwen3-embedding:0.6b` stays the recommended model and the first one picked in automatic mode.
- **The optional ONNX model is now Qwen3-Embedding** (`onnx-community/Qwen3-Embedding-0.6B-ONNX`, about 585 MB): measured on the same set as the Ollama models, it beats the lexical engine (on synonyms 0.867 against 0.547; 96.7% of the drifts caught, with no false alarm), so it gets its own thresholds and automatic mode uses it when Ollama is not running. The previous model, e5-small, did not beat the lexical engine and is no longer used: if you installed it with 2.12, run `npm run embed:onnx:install` again.

## 2.12: meaning with neural embeddings, an experimental Tauri shell

The context bubble and the north star in the map of reality used to compare words: "fix the login" and "repair the authentication" looked like two different tasks. Now, if a local Ollama with an embedding model is running, they compare meanings, and the drift judgement no longer mistakes synonyms for a detour.

- **Automatic, and local only**: Platypus uses a local Ollama when it answers (only at `127.0.0.1`, `::1` or `localhost`; other hosts are refused), otherwise it stays lexical as before. It never downloads models: if one is missing, the options show the command (`ollama pull qwen3-embedding:0.6b`).
- **Measured, not assumed**: each model was measured on a set of 30 tasks in Italian and English (`scripts/embed-eval.js`, results in `docs/plans/embedding-calibration.md`). Six Ollama models beat the lexical engine (on synonyms the separation goes from close to chance to near perfect) and have their own drift thresholds; `qwen3-embedding:0.6b` is the best and is picked first. Automatic mode uses only measured models; any other source chosen by hand shows its picture, but says "not measurable" instead of guessing at drift.
- **Options → Meaning engine**: automatic, lexical only, Ollama or ONNX; the state of each source, the model in use, the cache and a button to clear it.
- **The bubble says where its meaning comes from** ("meaning: Ollama · qwen3-embedding:0.6b" or "lexical (TF-IDF): compares words, not concepts"); while the vectors arrive the lexical picture is shown at once, with "refining…".
- **Never in the way**: one queue, batches of 16 texts, 5 s per request (up to 60 s the first time a model is loaded); a source that keeps failing is set aside for 5 minutes.
- **Privacy**: snippets of the agents' text go only to the local model and are never written to disk; the cache in `~/.platypus/embed-cache/` (at most 50 MB per model) holds only vectors and hashes.
- **Optional ONNX model**: `npm run embed:onnx:install` installs a small multilingual model that runs without Ollama (about 320 MB, it asks first; the only download of this feature). It is weaker than the Ollama models at spotting drift, so automatic mode does not use it: choose ONNX in the options.
- **Demo**: a new "synonyms" scene, where an agent asked to fix the login works on authentication with other words: drifting for the lexical engine, on course for a meaning engine.
- **One drift rule**: the engine, the "back to the task" feedback and the map now use the same rule and the same thresholds, so they never disagree.

**A second desktop shell, experimental: Tauri.** Electron stays the default and gets no new dependency.

- **Tauri 2 shell** in `shells/tauri/`: the same window, title bar, full screen, mini mode, PIN, tray menu, notifications, start at login (the same entry as Electron, never two) and single instance. On Windows it is about 5 MB instead of about 370 MB, with the same memory and start-up time (`docs/plans/tauri-measurements.md`). Build it once with `npm run tauri:build` (it needs Rust and the system libraries, see the install guide) and start it with `node scripts/launch.js --shell tauri`; without a build the launcher explains what is needed and opens Electron.
- **Notifications decided by the engine**: an agent waiting, a new alert and the daily report are now decided in one place (`src/core/notify.js`) and only shown by the shell, so every shell notifies the same things. Electron behaves as before. The day of the last report notification now lives in `~/.platypus/notify.json`.
- **For shells**: `GET /api/shell/events`, an SSE stream with only counters, tray texts (in the language of the options) and notifications; and `--parent-stdin` for the engine, which saves and exits when the shell that started it closes, even if it crashes.
- **New workflow** `.github/workflows/tauri.yml` (by hand, or when `shells/tauri` changes): builds the Tauri shell on Windows, macOS and Linux, starts it once with `--smoke` and keeps only the program's size for 3 days. It has not run on GitHub yet, and the Linux checks of the shell are still to be done. `ci.yml` is unchanged.

**Tested on Windows, and Cowork on Windows.**

- **Cowork on Windows**: sessions of the Claude desktop app are found by their known path (`local-agent-mode-sessions\<account>\<org>\local_<uuid>`) instead of walking the whole app folder (on a real tree, 412 folders visited became 2, with the same 27 sessions); the card shows the title chosen in the app, and sessions archived in the app are no longer followed. The wide search stays as a fallback. The structure of the app's folders is described, anonymized, in `docs/plans/cowork-structure.md`.
- **Fixed**: the launcher no longer prints Node 24's `DEP0190` warning when it installs dependencies on Windows; turning *Start when I log in* on or off on Windows now also removes the start-up value that Agent Office wrote before the rename (`com.agentoffice.desktop`).
- **New checks**: `scripts/platform-test.js` (shortcuts, start at login, system integration, Cowork folders, in a temporary home) runs on Windows, macOS and Linux in the GitHub Actions; on macOS the CI also checks the mini mode and saves a screenshot of the map of reality. `npm test` gained checks for the launcher, the old start-up value, the mini-mode log and Cowork on a fake Windows tree.
- **Install guides**: a "Tested on" table and two new frequent problems (`.\start.cmd` in PowerShell, the shared start-up entry).
- **Feedback to the agents, checked on a real Windows session** (Claude Code 2.1.11): the hooks reach Platypus, the context reaches the model, failures fire, the `Stop` block works, and permissions from the balloon (YES, ALWAYS, NO, two at once, timeout, Platypus closed) behave as designed. `SessionStart` did not arrive in `claude -p` runs. Details in `docs/plans/2.11-real-check.md`.
- **Not tested yet**: a real interactive session on Windows (VS Code, Resume, Open folder), Windows 10 on arm64, WSL, a running Cowork session, and any hands-on run on macOS or Linux.

## 2.11: feedback to the agents

Until now Platypus only watched. From 2.11 it can also tell an agent what it sees, at the moment it matters: a lesson from the project's Workshop book, a loop on a command that keeps failing. It is all off until you turn it on, one feature at a time, and the less tested features only record what they would have said.

- **New hooks, installed apart**: OPT → *Feedback to the agents* → INSTALL THE FEEDBACK HOOKS… shows the exact lines before writing them to Claude Code's `settings.json`; or `npm run hooks:install -- --feedback`. They are separate from the observing hooks, and by themselves they say nothing. If Platypus is closed or slow, Claude Code goes on as usual.
- **Three modes for each feature**: *off* (the default), *shadow* (records what it would have said, without saying it) and *on*. Messages are rare (one every 2 minutes per agent, 6 an hour per session, never the same lesson twice to the same agent), short, signed "Platypus" and in English, since the model reads them. Subagents get them too. In a project's Book you can tick *Don't talk to this project's agents*.
- **What Platypus can say**:
  - **lessons at session start**: the project's strongest lessons, when a session starts, resumes or is compacted (not if the project's `CLAUDE.md` already has the Book's section);
  - **Grandpa talks to the agent**: right after a known trap (a flaky command that failed, an error already fixed elsewhere, a file that doesn't exist, a fragile file just edited, a slow command) the agent gets Grandpa's lesson, and his balloon says "✓ CLAUDE was told too";
  - **out of the loop**: when the same command fails a second time with the same error and nothing was edited in between, "change something before running it again, or stop and say what is blocking you";
  - **shadow only in this version**: an edit over a file another agent changed since this one read it; "the tests pass" or "I verified" at the end of a turn with no test or check run after the last edit; a reminder of the task when the north star says the agent has drifted.
- **Seeing it**: the agent's balloon shows "Platypus said: …" (or "would have said", for shadow); the Book has a new **FEEDBACK** tab with every message, sent or in shadow, in the office's language with the English text under it; the options show how many messages each feature sent in the last 7 days.
- **What happened next**: each message gets an outcome from the agent's next steps (likely helped, ignored, can't tell), and the FEEDBACK tab puts sent and shadow messages side by side, so you can see whether a feature helps before turning it on.
- **The demo** plays one scene per feature: within about 90 seconds every balloon has shown up and the FEEDBACK tab is full.
- **Not yet verified on real Claude Code sessions**: everything is built on documented hook events and tested with simulated hooks. The steps for a check on a real session are in `docs/plans/2.11-real-check.md`.
- The log of the messages lives in `~/.platypus/feedback`, one file per project; see [docs/INSTALL.md](docs/INSTALL.md#feedback-to-the-agents) for how to delete it.

## 2.10: workflows and teams, zoomable maps, a security pass

Platypus now shows Claude Code Workflows and agent teams, lets you zoom into the charts of the map of reality, fills the whiteboards in real use, and has had a security pass over the whole app.

- **Workflows and teams** (new **TEAMS** panel, **W** key or the button on the floor's notice board):
  - the agents of a Workflow now appear in the office, in a room for each run and phase, named by their label, and their tokens count in the cost, live, in the archive and in replays (before, they were missing);
  - the panel lists each run with its status, agents at work, elapsed time, cost, tokens and tool calls, and a progress bar, cost and duration for each phase; failed agents are listed by name, and when a run ends you get a short analysis (longest and most expensive phase, slowest agent, failures, redone tasks) plus Claude Code's own summary;
  - it also shows teams and departments (who is working, waiting, idle or done) and the messages agents send each other;
  - an "n WF" tag in the lobby and in the archive shows where workflows run or ran;
  - in the demo, floor 3 has a workflow that advances by itself and a finished one with its analysis.
- **Zoom on the map charts** (territory, context bubble, trajectory, seismograph):
  - the mouse wheel zooms around the cursor, up to 8x; dragging moves the view; a double-click or the "×2.0 · 1:1" chip goes back to the whole view;
  - on the territory the tiles are redrawn larger, so file names appear as you zoom in;
  - the two 3D charts still rotate when you drag, so they pan with Shift or the right button, and stop rotating by themselves while zoomed;
  - the seismograph zooms on time only, keeps the agent names and shows the visible time range.
- **Whiteboards**:
  - plans reach the board again: current Claude Code writes the plan to a file instead of passing it along, and Platypus now follows it, in the terminal and in the Claude desktop app;
  - task lists from the Claude desktop app fill the boss's whiteboard too, and get ticked off when the turn ends;
  - the whiteboards now sit right under the boss's office, so on busy floors you no longer scroll to find them, and the empty plan board says the plan will show up there in plan mode;
  - the board title is no longer clipped and long plan steps end with an ellipsis.
- **Grandpa shows up**:
  - he used to speak only when the command was identical to the lesson's; now `cd app && CI=1 npm test 2>&1 | tail -30` matches a lesson about `npm test`, and so does the same command with extra arguments;
  - the Workshop book reads a project's past sessions by itself, in the background, while the project has an open session (before, only the manual button did it).
- **Balloons**: they no longer cover the characters' faces, they no longer sit over an agent's card, and a Bash balloon without a description shows the real command instead of the `cd folder &&` in front of it.
- **Taskbar icon on Windows**: the 80s Platypus icon is back instead of Electron's atom and name.
- **Interface**:
  - **Top bar**: the numbers that call for action come first (waiting, alerts, cost, working, then agents, done, sessions, live), and what doesn't fit is hidden whole instead of cut mid-word; the "?" button stays visible in narrow windows;
  - **Options**: six sections instead of one long list, the SAVE bar always visible and saying when there are unsaved changes, and a warning before closing and losing them; "Windows notifications" is now "System notifications";
  - **Help**: it scrolls in small windows (half of it was out of reach) and covers the map and territory and surprise and causes views, the Workshop book and the TEAMS panel;
  - **Map of reality**: the four view tabs show their full names in small windows.
- **Security**:
  - Platypus now runs on Electron 44, a supported version (the old one no longer got security fixes);
  - another page open in your browser can no longer call the office's local server (for example a dev server on another port), nor load the office in a hidden frame to trick you into clicking YES on a permission balloon;
  - a malformed address can no longer crash the server;
  - the window stays on the office and sends only web links to the browser;
  - on Linux and macOS the `~/.platypus` folder (project names, commands, error excerpts) is readable by you only;
  - "Resume" on Windows with Windows Terminal no longer runs part of a folder name containing `;` as a command.
- **Small fixes**:
  - **Text**: accented characters are no longer garbled when Platypus reads a line while Claude Code is still writing it;
  - **Archive**: a session whose first message is very large (for example a pasted image) keeps its start time, length, title and folder;
  - **Statistics**: a Cowork session that gets its title later, or is renamed, is no longer counted as two projects;
  - **Waiting for you**: while Claude asks you a question or waits for you to approve a plan, the agent shows as waiting for you, with an alert, instead of "working";
  - **Map of reality**: `sed -i` marks the file as edited, `cp` and `mv` no longer mark the source file as edited, and sed expressions such as `s/old/new/` are no longer shown as folders;
  - **Workshop book on Windows**: the project name keeps its capital letters, also in the `CLAUDE.md` section;
  - **Shortcuts**: with the map of reality, the Workshop book or the TEAMS panel open, keyboard shortcuts no longer act on the office hidden behind;
  - **Whiteboards**: the labels under them no longer overlap the legs, and Grandpa's balloon stays near him.
- **Before you update**: Electron 44 no longer supports macOS 12, 32-bit Windows and Linux armv7l. The desktop window needs Node.js 22.12 or later; with Node.js 20, Platypus still works in the browser with `npm run web`.

## 2.9.1: fixes

Fixes for the bugs found by a debug pass over the whole app, each with an automated test.

- **The server no longer crashes** on a malformed address (such as `/%`), which any web page open in the browser could send.
- **Subagents**:
  - one that thinks for a while (for example while writing a long file) no longer leaves the office as finished and comes back as a new agent: its task is counted once;
  - one resumed after a long pause (with SendMessage or in a team) shows up in the office again, with its new tokens.
- **Archive**: the right length and title for sessions whose file is between 64 and 256 KB.
- **Map of reality on Windows**:
  - files reached by Git Bash commands (`cd /d/dev/...`) are now inside the project, the same places as with Read;
  - in a folder with a space in its name (such as `C:\Users\Mario Rossi\...`) the map follows the shell back to the right folder.
- **Workshop book**: a forgotten lesson no longer comes back by itself a minute later; only new cases start it again.
- **Windows**: a project folder with `&` in its name (such as `R&D`) no longer breaks reopening the IDE, and a specially crafted name can no longer run a command.
- **Window**: if it was last on a monitor that is no longer connected, it opens in the middle of the screen instead of off-screen.

## 2.9: map and territory, surprise and causes, the Workshop book

Platypus can't look inside the model's head, but it sees both the agent's map (what it read, said and did) and the territory (the disk, the outcomes of commands). This version measures the distance between the two. Everything is rebuilt from facts, stays on the computer, and uncertain verdicts are shown as such.

- **Map versus territory** (new view **MAP AND TERRITORY** in the map of reality):
  - **stale memories**: a file the agent read has changed since (by another agent, or outside the session, or it was deleted) and it hasn't read it again; **blind edits** when it edits it anyway, or Claude Code stops it;
  - **invented paths**: files it tries to open, that commands can't find or that its replies mention, and that don't exist; "created later" when they turn out to be an intention;
  - **claims** in its replies ("tests pass", "verified", "I fixed X", "I created X", "done", in Italian and English) checked against its own steps in the same turn: grounded, no evidence, or contradicted; the **grounding index** is the share of grounded claims;
  - in the office a clock next to the head of whoever has a stale memory, and a dashed balloon "no evidence: «…»"; optional **grounding alerts** in OPT.
- **Surprise and causes** (new view **SURPRISE AND CAUSES**):
  - every failure gets a **surprise** from 0 to 1, from the kind of failure (tests, commands, missing files, permissions, timeouts, syntax, failed edits, recognized for Jest, Vitest, pytest, Go, cargo, npm, tsc, Node, Python, PowerShell) and its history: more if it used to work, less on a first attempt or for a test just written;
  - what the agent does next: **corrects itself, insists or stops**, with the time to recover;
  - whether it **follows the trail**: the files and lines cited by the error against its first edits, and the **causal chain** error → cited file → fix → confirmation;
  - a **seismograph** with one row per agent; in the office a shaking "!?" for a strong surprise and a grey cloud for whoever insists.
- **Workshop book and Grandpa**:
  - every project gets a **book** of lessons deduced from its sessions: flaky commands, fragile files, known fixes, loop traps, contended files, invented paths, slow steps. The weight of a lesson grows with the cases and the sessions and halves every 30 days; a single case is only an observation;
  - the book learns live and, with **Learn from the archive**, from past sessions; it lives in `~/.platypus/bottega` and learning can be switched off in OPT;
  - **Grandpa**, an old man with a cardigan and the book under his arm, walks to the desk of an agent about to repeat a known mistake and tells the lesson, at most once every 3 minutes per floor;
  - the **Book** (BOOK on the floor's notice board, WORKSHOP in the lobby, or a click on Grandpa): lessons with evidence, pin/ignore/forget, replay from a piece of evidence, and **Propose for CLAUDE.md**: a short section for the project's `CLAUDE.md`, copied or written between Platypus's markers with a backup, only after you confirm (never for the demo, Cowork or read-only folders).
- **Demo**: floor 1 acts out all of it within the first minute and a half, with a fake book that never reaches the disk.

## 2.8: it's called Platypus

- **New name**: Agent Office becomes **Platypus**, in the app, the menus, the shortcuts and the docs.
- **Switch over without losing anything**:
  - options and statistics are copied once from `~/.agent-office` to `~/.platypus`, as are the window preferences;
  - hooks already installed in Claude Code are recognized and updated to the new address automatically;
  - the `AGENT_OFFICE_*` variables still work as `PLATYPUS_*`;
  - the old Start menu shortcut and the old start-at-login entries are removed.

## 2.7: everywhere, from source

- Runs on **Windows, macOS and Linux** from the same repository: clone and launch, with no prebuilt binaries and no signing.
- **One requirement**: Node.js 20 or newer. On first launch the launcher installs Electron by itself, the right build for the system and processor (x64 or arm64); after every `git pull` it updates it if needed.
- Double-click launchers: `start.cmd` (Windows), `start.command` (macOS), `start.sh` (Linux and macOS). If the desktop window can't start (no display, missing libraries) the office opens in the browser.
- `npm run shortcut` creates the Desktop icon (Windows), *Agent Office.app* in Applications (macOS) or the entry in the applications menu (Linux).
- **Start at login** on all three systems, from source too; on Windows the Start menu and notifications work without an installer.
- macOS: app menu with the standard shortcuts, Dock icon, bringing the right window forward by walking up the process tree (Terminal, iTerm, VS Code, Claude...).
- Linux: session window brought to the front with xdotool or wmctrl (X11), sessions resumed in the first available terminal (GNOME Terminal, Konsole, kitty, Alacritty, WezTerm, xterm...), automatic restart with `--no-sandbox` where the Electron sandbox is blocked.
- **WSL**: on Windows it also follows Claude Code installed in running WSL distributions; more `.claude` folders can be added in the options.
- Automated checks (`npm test`) and GitHub Actions that run them on Windows, macOS and Linux on every push.

## 2.6 (experimental): context bubble and north star

The map of reality has a second view, **BUBBLE AND NORTH STAR**.

- **Context bubble**: each dot is a piece of what the agent has in front of it (the task, the files it read, command output, search results, its own replies, subagent reports). Pieces about the same things sit close together, and their size shows how many tokens they take up. The bubble swells as the context fills up, green, then yellow, then red. When Claude compacts the context the bubble deflates: forgotten pieces drift out as grey dust and the summary stays inside. Next to it, **what the context is made of**: the main topics with their share, and what was lost in the last compaction.
- **North star**: the task (your request, or a subagent's prompt) is a star in the bubble. The chart shows how much each action talks about the same things as the task, compared with the first actions: **on course**, **drifting away**, **drifting** (below 35% for 6 actions in a row). Each new request moves the star; messages you send while it works count too. If the task's words never show up in the work, it says **can't tell** instead of making up a verdict. Below: the actions closest to the task and the furthest among the latest ones.
- **Lexical engine**: it compares the important words (TF-IDF, including inside file names and identifiers), with a small Italian → English software vocabulary, so "autenticazione" meets `auth/`. The goal "widens" with the first actions that resemble it most. It's fast, downloads nothing and sends nothing off the computer, but it doesn't understand synonyms the way a neural model does: that's why it's marked as experimental.
- Works live, in archive replay and with the timeline; the map now also reads the older part of the transcripts (outcomes, requests, compactions), not just the last chunk.

In the demo, the PLAN on floor 1 at some point gets lost among the UI components: you can see it drift away from its star.

## 2.5: the map of reality

From an agent's card (**MAP OF REALITY** button) or with the **G** key you open its map, in green vector graphics like old arcade cabinets. You can look at one agent at a time or at **the whole session** together, live or in archive replay.

- **Territory, with fog of war**: each small square is a project file (read from disk) or a place met outside (websites, terminal commands, subagents, files outside the folder). The fog is what the agent has never seen; dark blue is the **frontier** (files mentioned by an import, a link or a search, but never opened); light blue is what it read, lighter if it keeps going back; yellow what it changed, green what it created. A trail joins the last places visited and the blinking square is where it is now. At the top: how much of the project it knows, how many files are on the frontier, how many it has changed.
- **Trajectory through state space**: at every action the agent is a point in a **7-dimensional** space, computed over its last 8 actions: explores, builds, verifies, novelty, errors, repeats, context. The 3D view (drag it to rotate) uses three readable axes by default: explores ↔ builds, novelty, friction; they can be changed. The radar shows the 7 dimensions of the moment. A tightening trail means it is converging; a dense tangle means it is going in circles.
- **Work phase**: exploring, studying, building, verifying, struggling, in a loop, getting its bearings. The colored strip below is the history of the phases; with the bar and the ▶ key you can replay how its idea of the problem took shape.

The map is rebuilt from what the agent does (files, commands, searches, outcomes), not from what it thinks: its thoughts are not visible. Everything stays on the computer.

### Ideas in the works for the map

- **Maps side by side**: what the boss knows and what the subagent knows, how much is lost in the handover, which areas no reviewer has looked at.
- **Neural engine for the bubble and the star**: embeddings computed locally with a small multilingual model, instead of the lexical engine, to recognize synonyms too.

## 2.4

- **Model and effort of each agent**: the agent's card shows the model (e.g. Opus 5.5, Haiku 4.5) and the effort level. You can also tell at a glance:
  - **age shows how old the model is** compared with the newest one: young, mature (grey temples), elderly (grey hair and glasses), old-timer (white hair, moustache, walking stick and a slow pace);
  - **effort shows how super it is**: high = cape, very high = cape and chest emblem, max = full costume with mask and sparkles. Age stays the same: an old Haiku with max effort is an old-timer dressed as a superhero.
  Model and effort are read from the replies Claude Code writes in the transcripts; versions of Claude Code that don't write the effort leave agents in normal clothes.
- **Multilingual**: Italian and English. In **OPT** → Language pick Automatic (the Windows language), Italiano or English; the page reloads by itself. Translations live in `src/i18n/locales/<language>/*.json` and the key of each string is the Italian text. To add a language, copy the `en` folder, translate the values and add it in `src/i18n/index.js`; `npm run i18n:check` tells you what is missing. Text already written (log, releases, reports from past days) stays in the language it was created in.
- **Fixes**: the annoying coworker's balloon no longer floats around after he leaves or you change floor, and it's easier to read (yellow, black text, wraps instead of being cut off).

## 2.3

- **Permissions from the balloon**: when an agent asks for permission, its balloon has the buttons **YES**, **ALWAYS** (allow and don't ask again in this session) and **NO**. They are also in the mini mode strip. On first launch 2.3 updates the hooks already installed: the permissions hook becomes "synchronous" and waits for the office's answer. If the office is closed, or you don't answer within the time set in the options (default: 120 seconds), the terminal decides as usual. It can be turned off in **OPT**.
- **Outfits for holidays, seasons and weather**: Santa hats and reindeer antlers with the tree in the lobby, party hats on New Year's, masks and jester hats at Carnival, little hearts on Valentine's Day, mimosas on 8 March, the paper fish on the back on 1 April, bunny ears at Easter, the little flag on 25 April, 1 May and 2 June, flowery shirts on Ferragosto, witches, pumpkins and vampires at Halloween. When it's cold scarves and beanies, when it's hot sunglasses, with rain or snow umbrellas. The weather comes from Open-Meteo for the city chosen in the options (default: Rome; empty = no weather) and also shows through the windows: rain, snow, fog and thunderstorms.
- **Cowork sessions from the desktop app**: the office looks for Cowork session folders inside the Claude app folder (`%APPDATA%\Claude`, `%LOCALAPPDATA%\Claude` and the Microsoft Store install) and follows those used in the last 36 hours. In **OPT** you see what it found, you can scan again and add more folders. Cowork sessions started in the cloud (from the phone or the web) run on Anthropic's servers and leave no files on the computer: those can't be seen.
- **Fix**: if the rooms move (a new department arrives or you resize the window), whoever was walking to a desk or a whiteboard reappears in the right place instead of walking into a room that no longer exists. The same goes for the cat, the annoying coworker and the janitor.

To try the outfits without waiting for the holiday: browser mode with `?festa=natale` (or `halloween`, `carnevale`, `pasqua`, `pesce`...) and `&meteo=rain` (or `snow`, `hot`, `cold`, `fog`, `storm`).

## 2.2: office life

A bit The Office, a bit IT Crowd, but every gag is tied to something real:

- **The office cat** sleeps on the pouf in the creative room. When an agent stays stuck on a command for too long, the cat goes and lies down on its keyboard.
- **The annoying coworker** wanders the floors, stops by the desks and makes small talk ("did you see this morning's email?"). The name is changed in **OPT** → "Annoying coworker's name" (default: Ugo Pignolo). He can also be turned off.
- **End-of-work party**: for a commit, a PR opened or merged, a tag or a test suite that turns green, confetti goes off on the floor and the agents raise their arms. If you're on another floor a notice appears at the bottom. Green tests only throw a party if they were red before or if there hasn't been a party in 15 minutes.
- **Night at the office**: after 8 pm and before 7 am the windows show the city at night, only the lamps of those who are working stay on, and the janitor comes by.
- **Release board** hanging on the wall of every floor: the latest commits, pushes, PRs and green tests of that session.
- **Costs over time**: on the lobby board, **COSTS** tab, a chart of the last 14 days split by project.
- **Employee of the week**: **HONOURS** tab and a portrait hanging in the lobby. The winner is the agent type that closes the most tasks with the fewest errors; there are also the coffee award (the priciest), the workhorse and "butterfingers" (most errors).
- **Daily report**: **TODAY'S REPORT** button in the lobby or entry in the icon menu. Costs, tokens, sessions, projects, releases and honours of the day, with print/PDF, copy text and send by email. At the time chosen in the options (default: 6 pm) a Windows notification arrives, once a day and only if there was activity.
- **Search** (`/` or **SEARCH**): finds agents, tasks and projects on all floors and takes you there.
- **Mini mode** (`M` or **MINI**): the window becomes a small strip, always on top, in the corner of the screen, with counters, cost and pending requests. **OPEN** puts it back as it was.

Daily statistics are saved in `%USERPROFILE%\.agent-office\stats.json` and start from when the office is open.

## 2.1: the creative room

Every floor has a **CREATIVE ROOM** with two whiteboards on wheels:

- **The boss's whiteboard**: when Claude updates its to-do list (TodoWrite or Task), it walks to the whiteboard and rewrites it. What's done turns green and struck through, what's in progress orange.
- **The free whiteboard**: when Claude leaves plan mode, it draws the plan there in boxes and arrows. Whoever finishes a task often leaves a signed doodle before leaving (a cat, a rocket, "SHIP IT!", a rising chart...), and the boss scribbles on it while waiting for you.
- **Frustration**: an agent that gets the same tool wrong 3 times in a row, or the boss when you interrupt it, walks to the whiteboard and knocks it over with a nice "#@!%&!!". It stays there until it has calmed down, then someone comes by to put it back up.

## 2.0

- **Costs and tokens**: each floor shows on its board the session cost, the tokens used and a bar against your budget (green, orange above 80%, red above 100%). The cost comes from Claude Code itself: it writes the computed cost in the transcript (`cost-state`) and the office uses it as the reference. From there it splits the cost across each room and each agent based on their tokens, and updates it with the following tokens. Until Claude Code has written its cost, the value is an **estimate** (marked as such) based on a price you can change in the options. The lobby board has the COST column and the top bar the total.
- **Smart alerts**: an orange **!** on the agent, on the notice board, on the lobby board and on the elevator button when:
  - an agent has been waiting for your permission for more than 3 minutes;
  - a tool (e.g. a command) hasn't responded for more than 10 minutes;
  - the same tool fails 3 times in a row;
  - Claude has finished and has been waiting for you for more than 15 minutes;
  - the session goes over budget.
  The thresholds are changed in **OPT** (`O` key); with the app they also arrive as Windows notifications.
- **Archive and replay** (`A` key, floor **-1**): the list of past sessions, rebuilt from the transcripts. **REPLAY** stages the session again in the basement at 10×–600× speed, with the org chart forming minute by minute and long pauses skipped. There is a tape-recorder bar for pause, speed and position. **RESUME** opens a new terminal with `claude --resume` in the right folder (Windows Terminal if available, otherwise the command prompt). **FOLDER** opens it in File Explorer.
- **Answer from the office**: **WINDOW** (on the notice board or in an agent's card) brings that session's terminal, IDE or Claude app to the front. On Windows it walks up from the Claude Code process to its window; if it can't find it, it brings forward the most likely app (VS Code, Claude, Windows Terminal) and tells you so. With several tabs open in Windows Terminal the right window comes to the front, but you pick the tab.
