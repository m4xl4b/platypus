# Architecture

*Versione italiana: [ARCHITETTURA.md](ARCHITETTURA.md).*

Platypus is split into three independent layers. That is what lets it run the same way on Windows, macOS and Linux, and one day swap the shell (for example for Tauri) without rewriting the engine or the graphics.

```
┌────────────────────────────────────────────────────────────┐
│ Desktop shell         src/main.js + src/preload.js         │  Electron (or Tauri, shells/tauri):
│ (replaceable)         src/autostart.js                     │  window, tray, notifications, login
├────────────────────────────────────────────────────────────┤
│ Interface             renderer/  (HTML, CSS, JS, canvas)    │  the same page in the window
│                                                            │  and in the browser
├────────────────────────────────────────────────────────────┤
│ Engine                src/core/  (Node.js, no external     │  reads Claude Code's data, keeps the
│                       dependencies)                        │  state, serves page and API over HTTP
└────────────────────────────────────────────────────────────┘
        ▲ transcripts and registry (~/.claude)    ▲ hooks (curl over TLS, pinned key → 127.0.0.1:47800)
                                                  ▲▼ feedback hooks (/platypus-hook/feedback, optional)
```

## Diagrams

Three pictures of the same system: the parts and what flows between them, one permission request from start to end, and the path of a transcript line. They are written in Mermaid, so GitHub draws them and they change with the text. The trust boundaries for security are drawn in the threat model ([`security/THREAT_MODEL.md`](security/THREAT_MODEL.md), section 4).

### Parts and data flows

```mermaid
flowchart TB
  CC["Claude Code and Cowork<br/>agents, subagents, CLI and desktop app"]
  FILES[("~/.claude<br/>transcripts, registry, settings.json<br/>and the CLAUDE.md of each project")]
  subgraph ENG["Engine: src/core, Node.js, no npm dependencies"]
    direction TB
    IN["Input<br/>sources.js reads transcripts<br/>hook endpoints /platypus-hook/*"]
    ST["State<br/>state.js: sessions, agents, costs, alerts"]
    AN["Analyses<br/>map, bubble, grounding, surprise,<br/>parcel, risk and fear, Workshop book"]
    OUT["Answers and writers<br/>feedback to the agents, hooks.js,<br/>claudemd.js, osint.js"]
    SRV["Server and notices<br/>index.js: HTTP API and SSE on 127.0.0.1<br/>notify.js"]
    IN --> ST --> AN
    ST --> SRV
    AN --> SRV
    AN --> OUT
  end
  DB[("~/.platypus<br/>platypus.db, settings, keys")]
  EMB["Meaning engines, optional<br/>Ollama on loopback, ONNX"]
  PAGE["Interface: renderer/<br/>office, map, parcel, Book"]
  SHELL["Shell: Electron (src/main.js)<br/>or Tauri (shells/tauri)"]

  CC -- "writes transcripts" --> FILES
  FILES -- "read only" --> IN
  CC -- "hook events: curl, TLS, hook key" --> IN
  OUT -- "additionalContext, ask" --> CC
  OUT -- "hooks, CLAUDE.md section,<br/>only when you confirm" --> FILES
  AN <--> EMB
  ST -- "history.js, store/" --> DB
  AN -- "book, risks, parcels" --> DB
  SRV -- "SSE patches, JSON" --> PAGE
  PAGE -- "API calls with a session" --> SRV
  SRV -- "notifications, counts" --> SHELL
  SHELL -- "window on the page" --> PAGE
```

What reads and what writes outside Platypus: Claude Code's files are only read, except `settings.json` (the hooks, when you install them) and a project's `CLAUDE.md` (the Book's section, only after you confirm its preview). Everything Platypus keeps is in `~/.platypus` (see *Data on disk*). The only network calls are to the meaning engines on the same computer, when you turn them on.

### A permission request, from start to end

```mermaid
sequenceDiagram
  participant CC as Claude Code
  participant E as Engine (index.js, state.js)
  participant P as Page (renderer)
  actor U as You
  CC->>E: POST /platypus-hook/permission (curl, pinned TLS, hook key)
  E->>E: state.applyHook: the agent is waiting, its risk
  alt office open and approveFromOffice on
    E-->>P: SSE patch: balloon with the request
    E-->>U: notification from the shell
    U->>P: Y, E or N (after 0.4 s in sight)
    P->>E: POST /api/approve (allow, always, deny)
    E-->>CC: hook answer with the decision
  else office closed, too many waiting, or no answer in approveWaitSec (120 s)
    E-->>CC: 204, no answer
    Note over CC: Claude Code asks in its own prompt
  end
```

If you answer in the terminal first, Claude Code closes the hook and the balloon goes away.

### A transcript line, from disk to the page and the history

```mermaid
flowchart TB
  L["a new line in a transcript"] --> S["sources.js<br/>reads only what was added"]
  S --> ST["state.js<br/>agent, tool, cost, alerts"]
  ST --> A1["map, bubble, north star<br/>worldmap.js, semantic.js"]
  ST --> A2["grounding and surprise<br/>grounding.js, surprise.js"]
  ST --> A3["risk and fear<br/>risk.js, prudence.js, fear.js"]
  A2 --> BK["Workshop book<br/>bottega.js"]
  ST --> Q["write queue<br/>history.js"]
  A3 --> Q
  Q --> DB[("platypus.db<br/>steps, sessions, risks")]
  ST --> PT["state-patch.js<br/>only the differences"]
  PT --> P["page: SSE /events"]
  P -. "when you open the parcel" .-> PC["parcel/<br/>reads the transcript again, on request"]
```

## Engine (`src/core`)

Node.js modules only, no npm packages: that's why browser mode starts without `npm install`.

| File | Role |
|---|---|
| `index.js` | startup, HTTP server on 127.0.0.1 only, SSE, API, pending permissions |
| `sources.js` | reading the transcripts (`projects/**/*.jsonl`, including Workflow agents in `<session>/subagents/workflows/<runId>/` with their `journal.jsonl`, and run summaries in `<session>/workflows/<runId>.json`) and the session registry, finding Cowork folders |
| `state.js` | state of sessions, agents and subagents, costs, alerts, whiteboards, releases, Workflow runs (phases, per-agent cost and times) and messages between agents |
| `hooks.js` | installing and removing the hooks in `settings.json`; the feedback hooks apart, with their own marker |
| `archive.js` | archive and replay with a virtual clock |
| `osint.js` | system integration: bring window to front, resume session, open folder (Windows / macOS / Linux) |
| `stats.js` | daily and weekly statistics, report; kept in the store's `daily` collection |
| `notify.js` | when there is something to notify (an agent waiting, a new alert, the daily report), the same for every shell; the `/api/shell/events` stream |
| `worldmap.js` | map of reality: territory, frontier, 7-dimensional trajectory |
| `semantic.js` | context bubble and north star (TF-IDF, PCA, clusters, alignment), with vectors of any length from any source ("meaning spaces") |
| `drift-rule.js` | the drift rule of the north star and its thresholds per source, written once: used by the engine, by the "back to the task" feedback and, as `/drift-rule.js`, by the map |
| `state-patch.js` | the differences of the `/events` stream (see *Performance*): computed by the engine, applied by the page, which gets the same file as `/state-patch.js` |
| `embed/` | neural meaning (optional): `index.js` (provider chain, cache, queue), `ollama.js` (local Ollama, loopback only), `onnx.js` (loads the optional ONNX module), `fake.js` (synonyms provider for the demo only) |
| `grounding.js` | map versus territory: stale memories (disk mtimes with a 10 s cache, and other agents' edits), blind edits, invented paths, claims in replies and their evidence |
| `surprise.js` | failure classifier (Jest, pytest, go, cargo, npm, tsc, Node, Python, PowerShell…), error excerpts and the files they cite, surprise score, reactions (corrects/insists/stops) and causal chains |
| `bottega.js` | Workshop book: lessons per project deduced from the facts above, weight with a 30-day half-life, live learning and learning from the archive, Grandpa's hints, the section for `CLAUDE.md` |
| `claudemd.js` | safe writer for the section in a project's `CLAUDE.md`: between markers, backup first, the rest byte for byte, atomic write |
| `feedback.js` | feedback to the agents: from a hook's input to the answer for Claude Code, as pure functions; the three modes of each feature, the rate limits (`Gate`), the muted projects |
| `feedback-rules.js` | what Platypus says: one rule per feature (lessons at session start, Grandpa, loop, edit over another agent's change, claims without evidence, back to the task), each text built in English for the agent and in the office language for the log |
| `outcomes.js` | what an agent did after a message: likely helped, ignored or can't tell, from its next steps |
| `feedbacklog.js` | the log of the messages, in the store's `feedback` collection, outcomes patched on the message; the demo uses an in-memory version with the same interface |
| `store/` | the document store (see *History* below): `index.js` (`openStore`, `openStoreSafe`, the `Store` and `Collection` classes), `common.js` (filter language, ULIDs), `memory.js` and `sqlite.js` (the two backends), `migrations.js`, `privacy.js` (declared fields, `relPath`, `scrub`), `collections.js` (the ten collections), `project-key.js`, `legacy.js` (import of the 2.12 files), `sqlite-load.js` |
| `parcel/` | the parcel of 2.19 (see *The parcel* below): `reader.js` (bounded JSONL reading), `calls.js` (calls, blocks, categories, differences, calibration, rent), `tokens.js` (chars per token by kind and its calibration), `prices.js` and `prices.json` (dated indicative prices), `index.js` (the service behind the API, with its cache), `synth.js` (synthetic transcripts with known truth, for tests and fixtures), `demo.js` (the demo's transcripts) |
| `ledger.js` | the session ledger (2.20): who approved what, in order, read from the transcripts (live, and the past ones once, newest first, in small pieces), the office's answers to permissions and the permission rules in force; it seals a session's ledger with a sha256 chain once the session is over; see *The session report* |
| `timeline.js` | the ordered rows of a session (2.20), from the transcript or from the ledger: who approved or refused each action and how that is known, the office's answer, the rule in force, the consequence class |
| `session-report.js` | the session report (2.20): builds it, renders `report.json`, `report.html` and `report.md`, exports a folder with its manifest and checks one |
| `ledger-synth.js` | a fake session with known truth (transcripts, ledger, risks, messages), for the ledger, timeline and report tests |
| `history.js` | the engine's side of the store: opens it, imports the 2.12 files once, the write queue of steps and session summaries, retention, size limit, forget, compact, export |
| `retention.js`, `history-query.js`, `search.js`, `experiments.js` | retention and size limit; metrics per day or week and their trend; search over the stored steps; experiment groups and their statistics |
| `demo-history.js` | three months of fake history for the demo, in a memory store of its own |
| `weather.js`, `releases.js`, `describe.js`, `demo.js`, `demoworld.js` | weather, git/gh releases, tool descriptions, demo |
| `../i18n` | translations (key = Italian text, `locales/<language>/*.json`) |

Everything that depends on the operating system lives in three places: `osint.js`, `sources.js` (Cowork and WSL paths) and `hooks.js` (`curl` / `curl.exe`).

### API (all on `http://127.0.0.1:<port>`)

| Method and path | What it does |
|---|---|
| `GET /events` | SSE stream of the state: the whole state on connecting, then `patch` events with the differences only (and the replay frames) |
| `GET /api/shell/events` | SSE stream for a desktop shell that runs the engine as a separate process: only `counts` (sessions, agents, busy, waiting) and `notify` (`{kind, title, body, sid, key}`); it does not count as an open office window |
| `GET /api/state`, `/api/settings` | state and options |
| `GET /api/hello`, `POST /api/session` | the session handshake. Every `/api/*` route and the two streams want a session (header `X-Platypus-Session`, or `?s=` for the streams only), otherwise `401`. A session is valid for one run of the engine. The window gets it from its shell in the address, after `#` (`renderer/session.js`); a page opened in the browser gets a ticket there instead (`#t=`, valid once and for 30 seconds), which it trades for its session with `POST /api/session`; another process of the same user gets a session by proving it knows the install token in the data folder, which is never sent (`src/core/secret.js`). Pages and static files do not need it; the hook endpoints have their own key and answer only over TLS |
| `POST /api/settings` | saves the options |
| `POST /platypus-hook` | hook events (asynchronous) |
| `POST /platypus-hook/permission` | synchronous permissions hook: waits for the office's answer |
| `POST /api/approve` | answer to a permission: `allow`, `always`, `deny` |
| `GET /api/agentmap`, `/api/agentmind` | map of reality, bubble and north star (`/api/agentmind` also says the vector source `src`, its thresholds `th`, `pending`, `refining` and `fallback`) |
| `GET /api/embed`, `POST /api/embed` | the meaning engine: source in use, state of each source, cache; `{action: 'probe'}` checks the sources, `{action: 'clear'}` clears the cache |
| `GET /drift-rule.js` | the drift rule for the page (the engine's own file) |
| `GET /state-patch.js` | how the page applies the `patch` events (the engine's own file) |
| `GET /api/archive`, `POST /api/replay` | archive and replay |
| `GET /api/session-report` | the report of a session (`sid`), never with text; Cowork answers 409 (2.20) |
| `POST /api/session-report/export`, `/api/session-report/verify` | export a session's report (`sid`, `confirm: true`, `text: {prompts, inputs, tasks, results}`, optional absolute local `dir`); check an exported folder (`dir`) |
| `POST /api/focus`, `/api/resume`, `/api/open-folder` | window, resume, folder |
| `GET /api/stats/costs`, `/api/stats/honors`, `/api/report` | statistics and report |
| `POST /api/demo`, `/api/cowork`, `/api/cowork-scan` | demo, Cowork wing, Cowork scan |
| `GET /i18n.js` | translations for the page |
| `GET /api/grounding` | map versus territory and surprises of an agent or session (`sid`, `aid`, `replay`) |
| `GET /api/bottega`, `/api/bottega/list`, `/api/bottega/hints` | a project's book (`sid`, `cwd` or `key`), the projects with a book, what Grandpa would say now |
| `POST /api/bottega`, `/api/bottega/learn` | pin/ignore/unignore/forget a lesson; `mute`/`unmute`; the project's guard (`action: guard`, `mode`: `off`, `on`, `auto`) and its rules accepted as normal (`accept`/`unaccept`, `rule`); learn from the project's archive in the background |
| `GET`/`POST /api/bottega/claudemd` | preview of the `CLAUDE.md` section, with its `sha256`; write it (only with `confirm: true` and the `sha256` of the preview) |
| `POST /platypus-hook/feedback` | synchronous feedback hook: the answer for Claude Code, or an empty `204` |
| `GET`/`POST /api/feedback/hooks` | whether the feedback hooks are installed and the exact lines; install or remove them (only with `confirm: true`) |
| `GET /api/feedback/log`, `/api/feedback/counts` | a project's messages to agents with their outcomes (`sid`, `cwd` or `key`); how many per feature in the last 7 days |
| `GET /api/feedback/experiment` | the modes of the feedback features and the experiment results per group, for a project (`sid`, `cwd` or `key`) and for all |
| `GET /api/parcel` | the parcel of an agent (`sid`, `aid`, `from`, `limit`): its calls with the input per category, the cache split, the output, the indicative cost and the label of every number; the fixed part and its changes; the ten heaviest blocks by rent; the shares; the measured error of the estimates |
| `GET /api/parcel/call`, `/api/parcel/block` | the blocks of one call (`n`), at most 200, sorted by size, and, when the call is exact, `fixedDetail` (2.19.6: system blocks and sections, tools by group, listings, the change since the previous call and its cache effect); the text of one block (`i`), read now from the transcript and cut at 20,000 characters |
| `GET /api/mail`, `/api/mail/letter` | the letters between a lead and its subagents (`sid`); one letter (`id`), with the task and the reply text only with `text=1` |
| `GET /api/history` | metrics per day or week (`metric`, `from`, `to`, `bucket`, project by `sid`, `cwd` or `key`), each with its trend; `metric=all` for all of them |
| `GET /api/history/search` | the stored steps by `file`, `command` or `error` (and `outcome`, `from`, `to`, `limit`), with a 150 ms budget |
| `GET /api/risks` | the stored risky actions (2.14), for a project (`sid`, `cwd`, `key` or `project`) or all; `session`, `from`, `to`, `missed=1`, `limit`; each with its reasons and how to undo, in the office's language |
| `GET /api/fear` | the Book's FEARS tab: the last 90 days of a project by level and rule, and the latest events; with a project, also its guard mode, its accepted rules and whether the feedback hooks are installed and up to date |
| `GET`/`POST /api/store` | the store's state (backend, size, retention, notice); `compact`, `export`, `forget` (only with `confirm: true`), retention and size limit |

The server rejects requests whose `Host` or `Origin` is not `127.0.0.1`/`localhost` (protection against DNS rebinding and websites).

### Feedback to the agents

`POST /platypus-hook/feedback` answers within 300 ms, using only what is already in memory (the state, the books, the log). A later answer, or any error, becomes an empty `204` and Claude Code goes on as if Platypus were not there. The answers use only these hook formats:

| Event | Answer |
|---|---|
| `SessionStart`, `PreToolUse` (from 2.14, the fear), `PostToolUse`, `PostToolUseFailure` | `{"hookSpecificOutput": {"hookEventName": …, "additionalContext": "Platypus: …"}}` |
| `Stop`, `SubagentStop` | `{"decision": "block", "reason": "Platypus: …"}`, never while `stop_hook_active` is true; in 2.11 the only feature that would use it (claims) stops at shadow, so it is never sent |

Never `updatedInput` or `updatedToolOutput`, and `permissionDecision` only as the guard's `ask` (see *Fear*), never `deny`: Platypus adds context, it does not decide for you. Each feature is `off`, `shadow` or `on` (`fbSessionLessons`, `fbElder`, `fbLoop`, `fbStale`, `fbClaims`, `fbDrift`, `fbFear`, `fbContextDiet` in the options; `fbStale`, `fbClaims`, `fbDrift` and `fbContextDiet` (2.19: a whole `Read` of a file with a strong `heavy-read` lesson) are `shadow` at most, and `fbFear`, from 2.14, starts in `shadow`). Limits: one message per agent every 2 minutes, 6 per session per hour, the same lesson once per agent; shadow messages count like sent ones. The demo calls the same function without the network, with its own modes and an in-memory log.

### Meaning (embeddings)

The bubble and the north star measure what an agent is talking about with vectors. The lexical source (TF-IDF, always there) compares words; a neural source also understands synonyms ("login" and "authentication"). The option `embedEngine` chooses: `auto` (the default: Ollama if it answers, then ONNX if installed, otherwise TF-IDF; only calibrated sources, see below), `tfidf` (lexical only), `ollama` or `onnx` (that one, or TF-IDF saying why). With `auto` and no Ollama, the engine looks again at most once a minute, and only while a bubble or the drift rule asks for vectors.

- **Sources.** Ollama is called with Node's `http`, only on `127.0.0.1`, `::1` or `localhost` (`ollamaUrl`); the model is `embedModel` or the first embedding model found, the best measured ones first (`qwen3-embedding:0.6b` leads); Platypus never runs `ollama pull`, it shows the command. The ONNX provider lives in `optional/embed-onnx/` with its own `package.json` and runs `onnx-community/Qwen3-Embedding-0.6B-ONNX` (q8, last-token pooling) in a `worker_thread`; the engine loads it with `require` only if `npm run embed:onnx:install` has installed it (that command asks first and is the only one that downloads a model).
- **Never blocking.** One queue for the engine, batches of at most 16 texts, 5 s per request (up to 60 s while a model that is not loaded yet is loading; Ollama is then asked to keep it loaded for 10 minutes), the agents being looked at first; 3 failures in a row suspend a source for 5 minutes. A vector that is not there yet is simply missing: the TF-IDF picture is shown at once ("refining…") and replaced when the neural vectors of every goal and action have arrived. Vectors of different sources are never mixed in one calculation.
- **Text and cache.** The pieces of an agent's context keep a short snippet of their text in memory (at most 320 characters, 480 for an action with its result), never on disk. The cache keeps vectors and sha1 hashes only: 5000 vectors in memory, and `embed-cache/<source>.bin` on disk, at most 50 MB per source.
- **Thresholds per source.** Neural vectors have much higher background similarities than TF-IDF, so the drift rule has a row per source in `drift-rule.js` (background, widening, `rel`, `run`, `weak`), measured with `scripts/embed-eval.js` on a labelled set (results in `docs/plans/embedding-calibration.md`). A neural source without a row is "not calibrated": `auto` skips it; chosen by hand, its geometry is shown, but the drift rule says "not measurable". Measured so far: six Ollama models and the ONNX Qwen3-Embedding have a row; `nomic-embed-text:v1.5` and the old ONNX model `multilingual-e5-small` (replaced in 2.12.1) do not beat TF-IDF.

## History (`src/core/store`, `src/core/history.js`)

From 2.13 the engine keeps its data in a document store with one interface and two backends: `sqlite` (Node's built-in `node:sqlite`, file `platypus.db` in the data folder; this needs Node.js 22.13) and `memory` (tests, the demo, and the fallback when the database cannot be used). A MongoDB backend for the 3.0 server can be added with `registerBackend` without the engine depending on it; `scripts/store-conformance.js` is the suite every backend must pass.

- **The interface.** `store.collection(name)` with `get`, `put`, `patch`, `delete`, `find(filter, {sort, limit, skip, fields})`, `count`, `deleteMany`, `append`; `store.transaction`, `declare`, `forgetProject`, `export`/`import`, `getMeta`/`setMeta`, `info`, `flush`, `close`. Filters are a strict subset of MongoDB's (equality, `$in`, `$gt`/`$gte`/`$lt`/`$lte`, `$exists`, `$or`, dotted paths): anything else is an error, never ignored. `_id` is a string (a ULID unless given), times are milliseconds. On this computer the calls are synchronous.
- **SQLite.** One table per collection (`_id`, `project`, `t`, `doc` as JSON), indexes declared per collection, filters translated to SQL with parameters only; `busy_timeout` 3 s, WAL, `synchronous=NORMAL`. Appends wait in a queue and are written in one transaction every 2 s or at 500 documents; every read flushes it first. A `meta` table holds the schema version: migrations run in one `BEGIN IMMEDIATE` transaction after a `VACUUM INTO platypus.db.bak-<version>` copy (the last two kept). At start `quick_check` runs at once on a database up to 64 MB, in a worker thread otherwise. A damaged, newer or unwritable database makes `openStoreSafe` fall back to `memory`, set the file aside as `platypus.db.broken-<date>` when damaged, and the office shows "history not available: <reason>".
- **Collections** (`collections.js`), each with its declared fields, indexes and default retention: `projects` (key, aliases, remote without credentials, folder name; forever), `lessons` (the Book; low weight and older than 180 days), `steps` (one per finished action; 90 days), `sessions` (one summary per session; 365 days), `feedback` (messages to the agents and their outcomes; 365 days), `risks` (the risky actions of 2.14, with their prudence and outcome; like the sessions, 365 days), `experiments` (the group of a session for a feature; 365 days), `parcels` (2.19: the numbers of every call to Claude, never text; 180 days), `ledger` (2.20: the events of a session in order, for the session report: every tool call with who approved or refused it, from Claude Code's `permissionDecision` and `toolDenialKind`, prompts and who started them, permission mode changes, interruptions, compactions, Claude Code's file checkpoints, the office's answers to permissions with their latency, and the permission rules in force; of a text only its sha256, of a command its shape; 365 days), `fingerprints` (2.21: the fingerprint of each session; like the sessions, 365 days), `kinds` (2.21: the kinds of task; their sessions expire with the sessions, an empty kind goes), `daily` (daily and weekly statistics; forever). Retention runs at start and every 6 hours in small batches; over the size limit (200 MB by default) the oldest steps go first.
- **Project key** (`project-key.js`): the first 16 hex characters of the sha1 of the `origin` remote, normalised (host in lower case, no credentials, no port, no `.git`, ssh and https equal); without a remote, the key of the folder, as the 2.12 Book had. Old keys stay as aliases. `git` is read once per folder, never in the event path.
- **Privacy by construction** (`privacy.js`): a collection accepts only its declared fields, each with a type; a free string is one line of at most 300 characters, so a prompt, a reply or an output cannot fit. Paths are relative to the project; outside it they become `ext:<hash>/<file name>`. Excerpts (error signatures, evidence lines, commit titles, the messages to the agents) pass through `scrub` (tokens, keys, passwords, connection strings, e-mail addresses, IBANs). A command keeps only its first simple words (`cmdShape`: `mysql -u root -p…` → `mysql`). Undeclared fields are dropped and reported once by name, or refused with `PLATYPUS_STORE_GUARD=reject` (the tests).
- **The engine side** (`history.js`): `state.js` emits `step` when an action finishes; steps and session summaries go through the write queue, which keeps a batch when the database is busy. The Book, the statistics and the feedback log read and write through the store. The first start imports the 2.12 files once (`legacy.js`), leaving them in place and copying them to `legacy-<date>/`. Forgetting a project removes its key and aliases from every collection, its name from the statistics, the backups and its 2.12 files, then runs `VACUUM`. Export writes one JSONL file per collection. The demo never writes to the store: it has its own memory store (`demo-history.js`).
- **Session fingerprints** (2.21, `compare/store.js`, `compare/history.js`). One document per session in `fingerprints`: the five layers of `compare/fingerprint.js`, the harness hashes, the extractor version (`v`) and the source. Its fields are declared one by one with the strict guard types added in 2.21 (`name`, `hash`, `enum:a|b`, `relpath`, and maps with a typed key), never free strings; maps with free keys (models, skills, tool groups, MCP servers, hook events) are stored as lists of `{ k, v }` pairs, because a key may hold a dot. The experiment marker is not stored. A fingerprint is computed two minutes after a real session ends (the sweep notes which real sessions are in the office, so a session the office has already removed, or one that was there when Platypus stopped, is still computed; the waiting list is kept in the store meta with ids, times and project keys only, never a folder, and "forget this project" clears it), on demand (`fingerprintOf`), and for the sessions already in `sessions` a few per minute, newest first, with a mark in the store meta; a sweep reads at most 6 MB on the engine thread (about half a second at the 12–18 MB/s measured), transcripts over 4 MB go to a `worker_threads` worker, one at a time with a time limit, and over 256 MB (or on a worker failure or timeout) only `skipped` is stored. A fingerprint of another version is recomputed while the transcript exists, otherwise marked `old`. The hashes use `compare-key`, a per-installation secret in the data folder.
- **Kinds of task** (2.21, `compare/kinds.js`, `GET`/`POST /api/kinds`, the KINDS OF TASK panel opened from the archive). Observation compares sessions only within one kind, and each session has exactly one kind, by precedence: an experiment marker (K6; a hook that returns nothing for now), a label Max gave, then the automatic kind "same first prompt": two or more sessions of the **same project** with the same P9 (never P9 alone, which repeats across repositories). A project alone is a scope, not a kind. Automatic kinds stay virtual, computed from the stored fingerprints, until Max touches them; their id is the `compare-key` HMAC of project and P9 (16 hex, never P9 itself). The `kinds` collection keeps, per kind, a generated id, `rev` (raised by every change of the groups, not by a new name), `changedAt`, `mergedInto`, the sessions Max placed (id, start, project key; at most 200), the automatic rules and the rules a split removed (project key and P9 hash) and the project keys it touches; no text. Names live only in Platypus's settings (`kindNames` in `settings.json`, at most 60 characters, control characters removed), outside the office state, and reach only the kinds panel. Merge makes a new id and leaves the old ones as marks with `mergedInto`; split moves the chosen sessions to a new id and drops the automatic rule, so later sessions with that first prompt stay "unplaced" until Max places them. `kindOf(sid)` gives `{ id, rev, source }`, and `changedSince(id, rev)` lets a result say that the groups changed since. The panel shows no outcome (no cost, no error count): groups are decided before looking at results; it shows the number of usable fingerprints and "not enough data" below 2 × `MIN_N` = 20. "Forget this project" removes the project's sessions and rules from every kind and the kinds left empty with their names; retention drops expired sessions from kinds and removes empty kinds. A resumed session usually leaves its automatic kind (its new first prompt is a "continue"); Max places it with a label. The panel reads the newest 5000 fingerprints and says so when there are more; older sessions keep only the kinds Max put them in. No first prompt is sent to the meaning engine: clusters are left for later.
- **Reading it** (`history-query.js`, `search.js`, `experiments.js`): metrics per day or week from `sessions`, `steps` and `feedback`, the trend of the last 4 weeks against the 4 before (at least 5 sessions on each side, otherwise "not enough data"); search over `steps`; and the experiment mode of the feedback, where each session is assigned to `on` or `shadow` from the sha1 of its id and the feature, with a 95% Newcombe interval for shares and Welch for errors per 100 actions. None of it runs in the SSE path.

## The parcel (`src/core/parcel`)

What an agent sends to Claude at every call, rebuilt from the transcripts on disk (2.19). No tokenizer and no network: every number says how it was obtained.

- **Calls.** One API call is one assistant `message.id`; its content blocks are on separate lines with the same `usage` repeated, and the output is the largest `output_tokens` among them. A call receives the chain of lines from its first line back through `parentUuid` to the start or the last `compact_boundary`, so a rewound branch does not count. After a compaction the lines it kept (`compactMetadata.preservedMessages`) are sent after the summary. A fork subagent starts with a `fork-context-ref` line and one line copied from its parent (`isFork` in its meta): its fixed part is the parent's, and the rest of its first call is the context it **inherited** (derived). Attachments that Claude Code 2.1.3xx sends carry `rendered`; the others (hook responses, snapshots, records) stay out of the parcel. `docs/plans/transcript-anatomy.md` lists the fields read, names and types only, as checked on real sessions in C0.
- **Measured, derived, estimated.** The total input of a call (`input_tokens` + cache written + cache read) and its output are **measured**. The **fixed part** (system prompt, tools including MCP, skill and agent listings) is **derived** from the first call: its total minus the blocks the transcript shows. Memory is not part of it: it is the `memory` category (below), and when the transcript does not carry it, its probable share is taken out of the fixed part; its changes over the session are reported. A single tool result is **measured by difference** between two calls (Δ = total(k) − total(k−1) − output(k−1)), and refused when it disagrees with the estimate by more than max(150, 25%). The rest is **estimated** from characters per token by kind of text (English, Italian, code, JSON, base64), calibrated on the session itself by a ridge regression on the exact differences and kept between half and twice the defaults. What the transcript does not explain (reminders Claude Code adds and does not save) is `reminders`, derived. The thinking of a call is **measured** when the transcript has `usage.output_tokens_details.thinking_tokens` (the thinking text itself is empty); whether the thinking of earlier turns is sent again is decided per session from the numbers at prompt boundaries.
- **Categories.** Input: `fixed`, `memory` (the `instructions` attachment when the transcript has it; otherwise from `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md` of the project and the user's, marked "probable"), `your-prompt`, `history-text`, `history-thinking`, `tool-calls`, `tool-results` (by tool), `reminders`, `hook-context`, `platypus` (hook context that starts with `Platypus`), `agent-mail` (messages from teammates, other agents and other sessions: `<teammate-message>`, `<agent-message>`, `<cross-session-message>`, or a user line whose `origin.kind` is `peer`; since 2.19.2 a user line with an `origin` counts as `your-prompt` only when its kind is `human`), `summary`. Since 2.19.3 the first tag of a user line or queued command, after an optional `<system-reminder …>` wrapper (with or without attributes) and one intro line, also decides: an agent tag is `agent-mail`; `<ci-monitor-event>`, `<side-sessions-event>`, `<desktop-app-activity>`, `<task-notification>` are `reminders`; `<tools-used-before-summary>` (the desktop app's compaction summary) is `summary` (`tagCat` in `calls.js`, used by `wire.js` too). Output: `thinking`, `text`, `tool-calls`. Cache: read, written, fresh, from each block's place in the prompt.
- **Rent.** A block stays in the context until a compaction and travels again in every later call: its rent is tokens × calls travelled, split into cache read, cache write and fresh.
- **Cost.** `prices.json`, dated, per model (longest prefix of the model name); with a subscription (`parcelBilling: 'subscription'`, the default) the view says "equivalent cost".
- **Mail.** Each Agent/Task `tool_use` of a lead is a letter: the task out, what the subagent read (each block it received, once) and the files it read, the reply (for a subagent in the background, its `<task-notification>`, not the receipt of the Agent call), the compression ratio, and for a fork the context it inherited. The snapshot carries only the estimated sizes (`mailOut`, `mailBack`) for the envelopes in the office.
- **Sources.** Claude Code sessions and local Cowork sessions go through the same parser; a Cowork session's memory is read from its own `.claude` folder. The chat on claude.ai and cloud Cowork sessions leave no files on the computer and cannot be seen.
- **History** (`parcel/history.js`). The numbers of every call of real sessions go to `parcels` (never the demo), only the new calls, at most every 5 minutes per session and once more when it ends; transcripts over 16 MB are skipped. Five numbers per session go to `sessions` and become history metrics: `fixed_share`, `tool_results_share`, `context_rent`, `compactions_per_hour`, `prompt_share`. Calls saved before 2.19.2 (no `input.agent-mail` key) are rewritten by the sweep, one session per pass within its byte budget (`restale`): calls whose total still matches the transcript get the new split, the others get `agent-mail: 0`, and the session's numbers are recomputed. When one file or tool kind takes a large share of an agent's input in two sessions, the Book learns a `heavy-read` lesson (evidence: numbers only).
- **The wire request** (`parcel/wire.js`, 2.19.1). Claude Code 2.1.3xx records the request it sends: `api-request-shape` (system prompt and tools), one `api-request` per call (`base`, `keep`, `tail` of message hashes, `cacheControl`) and one `api-request-blob` per distinct message. Read as: the messages of the `base` request cut at `keep`, then the messages of `tail`; a tail hash (sha256 of the sorted-keys JSON of `{ role, content }`) is a blob, or a message the transcript already holds: a user line, an assistant message merged by `message.id`, or a run of user lines merged (attachments left out). Requests follow calls in order. Attachments, meta lines and the summary inside the sent messages are recognised by a fingerprint (whole text, first or last 64 characters) and keep their category. `calls.js` collects these lines in its own pass. `summary()` (polled every 2 s) looks only at the session's own file: which calls can be exact, and the MCP cost from the shape (`mcp`: per server `mcp__<server>__*`, Claude Code's own tools apart, characters and tokens per call, over the session with cache read, write and fresh). Only `GET /api/parcel/call` splits a call by the text sent (`exact`, the blocks matched by tool id, or `exactWhy`) and looks for missing hashes in the parent session, sibling subagents and other sessions of the project: at most 8 files and 128 MB of new bytes per request, a big file read in pieces over several requests, indexes kept by file, size, mtime and first bytes, a grown file read from where it stopped, lost hashes remembered until a file changes. Numbers and offsets only; `parcels` keeps the 2.19 numbers. The format is undocumented: the reading was checked on two real sessions, where every call resolved (structure only; `docs/plans/transcript-anatomy.md`).
- **The fixed part, opened** (2.19.6). A text block of a sent message that holds several system attachments (Claude Code bundles environment, model, deferred tool names, agent listing, MCP server instructions, skill listing, auto mode and date in one `system`-role message, joined by a blank line) is cut where an attachment starts, found by the head fingerprint (or the whole one for a short tail); each piece keeps its category and its attachment type. Before, the whole bundle took the category of its head, so the listings fell into reminders or hook context. A tool with `defer_loading` weighs nothing in the fixed part: it is listed apart and counts once loaded, inside the ToolSearch result; `mcp()` follows the same rule. For an exact call `fixedDetail` splits the fixed part into the system prompt (blocks, and sections by markdown title, read again from the shape line, never kept; since 2.19.7 from the position remembered with the shape's numbers, so a shape that can no longer be found in the indexes still opens), the tools (built-in, one group per MCP server, server tools; deferred last at 0) and the listings by kind, in characters / `FIXED_CPT` times the call's scale, so the pieces add up to the fixed part. Against the previous call's shape it gives the tools added, removed and resized, the system blocks that changed (by section) and the cache effect: `appended` when the cache read still covers 90% of the previous fixed part, `rewritten` when it does not, `expired` after more than an hour. Titles and names reach the page only when a call is opened; `parcels` keeps numbers only.
- **Bounded and private.** Files are read in 4 MB chunks, at most the last 200 MB; only offsets are kept, and a block's text is read again from the file when it is asked for, cut at 20,000 characters, never cached or stored. Analyses are kept for 8 files and recomputed at most every 3 s. The `parcels` collection keeps numbers only. The analysis runs on the engine's thread: the first request on a very large transcript takes a while.

## The session report (`src/core/ledger.js`, `timeline.js`, `session-report.js`)

From 2.20 Platypus reconstructs a Claude Code session in the spirit of the EU AI Act's record-keeping and human oversight: the events in order, who approved each action, its consequences, and whether it can be undone. The reader is the person who ran the session; Cowork is left out (Platypus cannot see who approves there).

- **The ledger** (`ledger.js`, collection `ledger`). One document per event that counts: every tool call with Claude Code's `permissionDecision` and `toolDenialKind` (who approved or refused it, measured), prompts and who started them, permission mode changes, interruptions, compactions, file checkpoints, the office's answers paired by the input's sha256, and a snapshot of the permission rules in force when they change. Of a text only its sha256; of a command its shape; risk level, rule ids and effect (`read`, `local`, `remote`) from the whole input. Live transcripts are read as they grow, past ones once, newest first, in small pieces.
- **The seal.** Once a session has ended and been quiet (a minute when the office saw it end, ten minutes otherwise) and its transcripts are read to the end, its documents are chained with sha256 in `(t, _id)` order and the head is stored as a `seal` document. `checkSeal` says `unsealed`, `intact`, `grown` (resumed after the seal) or `changed`. No key: whoever can rewrite the store can rewrite the seal too.
- **The timeline** (`timeline.js`). The ordered rows of a session from the transcript or, when it is gone, from the ledger with the same result: who approved or refused each action and how that is known (measured, derived), the office's answer and latency, the rule in force, risky actions and Platypus's messages in place. Each action gets one of five consequence classes from `risk.js` (`consequenceOf`): none, reversible, reversible with effort, irreversible, unknown, each with its reason; always an estimate.
- **The report** (`session-report.js`). `make` builds cover, summary, human oversight, consequences, delegation, compactions, errors, rules and limits, plus the timeline, never with text. `exportTo` writes a new folder (default `~/Downloads/platypus-report-<project>-<session>-<date>`) with `report.json` (canonical JSON, one event per line, each event chained to the one before with sha256), `report.html` (no script, strict CSP), `report.md`, `manifest.json` (source files with size, mtime and sha256, options, the head, the files' sha256) and `VERIFY.txt`. Text comes only on request (prompts, tool inputs, subagent tasks, tool results), through `scrub`. Platypus keeps each export's head, time and text kinds as an `export` document. `verify` (and `scripts/verify-report.js` outside Platypus) checks the files, the chain event by event, the head, whether Platypus knows it, and whether the transcripts are the same.
- **The page** (`renderer/sreport.js`): a REPORT button on the floor's board and on every archive row opens the report in a panel: summary, oversight, consequences, a timeline filtered by agent, kind, who decided and consequence, export and the check of an export.

## Fear (`src/core/risk.js`, `prudence.js`, `fear.js`)

From 2.14 Platypus notices the actions that are hard to undo. Platypus is not a protection: it recognises known patterns and can miss what it does not know, and every judgement is labelled "probable".

- **Classifier** (`risk.js`, rules in `risk-rules.js`). `classify({ tool, input, cwd, root, … })` returns the level (0 none, 1 attention, 2 danger, 3 irreversible), the rules that fired, the category, the reach, how to undo it if one can, and which kinds of prudence count. A small lexer splits bash, PowerShell and cmd lines without expanding anything, and enters `sudo`, `env`, `xargs`, `bash -c`, `cmd /c`, `powershell -Command`, `eval`, `ssh host …`, `find -exec` and `$(…)`. It follows `cd` and `git -C`, and reads heredoc bodies only where a shell or a SQL client runs them. It is pure functions: no command, no file, no network; p99 well under a millisecond. Not seen: a command hidden in a variable, a script file (`npm run deploy`, `psql -f`) or a language one-liner.
- **Prudence** (`prudence.js`). In the agent's last 12 actions, it looks for: looked first (by category: `git status`, `ls` of the target, `terraform plan`, a `SELECT` on the same table…), a backup (commit, stash, branch, a copy, a dump), a dry run, a clean tree (the last `git status`), the user asking for it (lexical, "probable"). Only the kinds the rule declares count. A **missed fear** is level 2 or more with a score under 0.5; looking alone is 0.3.
- **Events** (`fear.js`, collection `risks`). The engine classifies every action when it starts, from the transcript, so with or without hooks. A risky one becomes a document with the same `_id` as its step: rule, level, prudence, the rule's fixed shape (`git reset --hard <ref>`), the target relative to the project, the agent's name, never the command. Retention follows the sessions (365 days).
- **Scars.** After a level 2+ action, the next 8 actions and the user's next message are checked for damage: a new error on the target, a file that was there and is gone, a recovery attempt (`git reflog`, a reset to `HEAD@{1}`, a restore), or "you deleted…" (lexical). The event gets `outcome: damage` with the steps as evidence, and the Book gets a `scar` lesson: a lesson from the first case if one sign is in the facts, otherwise only from the second; it decays in 90 days instead of 30. The Nonno tells scars first.
- **Office** (option `fearEnabled`, on, it only observes): a prudent risky action makes the character sweat; a missed fear brings the Nonno with a hand on the shoulder and a DANGER or IRREVERSIBLE stamp on the desk; a scar stays on the character for the session. The permission balloon and notification add the level, the reasons, the missing prudence and how to undo; ALWAYS on level 3 asks once more.
- **The fear message** (feedback feature `fear`, option `fbFear`, shadow by default): at `PreToolUse`, for level 2 or more without prudence, one line of context for the agent, once per rule per session. Only `additionalContext`: the action still runs.
- **Report, Book, history:** missed fears per agent and the day's scars in the daily report; the Book's FEARS tab (`/api/fear`); the session metrics `risky_actions`, `missed_fears`, `scars`.
- **The guard** (`guard.js`, R8): at `PreToolUse`, for a level 3 action without prudence, the feedback route answers `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": …}}` (plus the fear's `additionalContext` if there is one). Per project in the Book (`guard`: `off` by default, `on`, `auto`) with the rules accepted as normal (`accepted`, which also silence the fear message), both in the project document. `auto` asks only when `attended()` estimates that someone can answer: an interactive session kind (`cli`, `desktop`, `ide`, `cowork`, from the transcript's `entrypoint`), not a background subagent, a user message in the last 30 minutes; otherwise it logs a `guard` entry in shadow. R0 found that `ask` prompts in every permission mode, even over `allow` rules, and becomes an automatic refusal where nobody can answer; the hook cannot tell those sessions apart, hence the estimate. Fail open: a late or failed answer is no answer.

## Interface (`renderer/`)

Static page: `index.html`, `tokens.css` and `palette.js` (the design tokens: every colour, size, spacing and duration of the panels and of the canvas; `npm test` fails on a colour or an inline style written elsewhere), `style.css`, `game.js` (building, floors, balloons), `guide.js` and `guide.css` (the first-start guided tour, the help, the hooks dialog, the keys for permissions and tabs), `worldmap.js` (map of reality), `bottega.js` (Workshop book, with its HISTORY and FEEDBACK tabs), `store-ui.js` (the ARCHIVE options), `teams.js` (TEAMS panel: workflows, teams, messages), `sreport.js` (the session report, 2.20), `embed-ui.js` (the "Meaning engine" options), `report.html`, `i18n-runtime.js`, plus `/drift-rule.js` served by the engine. It talks to the engine only over HTTP and SSE. The only point of contact with the shell is the optional `window.officeApp` object (if it's missing, you're in the browser).

### The `window.officeApp` contract (from `src/preload.js`)

| Function | Use |
|---|---|
| `minimize()`, `close()` | title bar buttons |
| `toggleMaximize()`, `isMaximized()`, `onMaximized(cb)` | full screen: the button also follows maximizing done outside the page |
| `togglePin()`, `getPin()` | always on top |
| `setCounts({sessions, agents, busy, waiting})` | updates the tray icon and flashes the window |
| `setWidget(on)` | mini mode (small window, always on top) |
| `onGoto(cb)` | click on a notification → go to the session's floor |
| `getPower()`, `onPower(cb)` | whether the computer runs on battery (`{battery: true \| false \| null}`), for the energy saving's `auto` (see *Performance*); `onPower` is Electron only, without it the page asks every 60 s |

## Desktop shell (`src/main.js`)

Starts the engine in the same process, opens a frameless window on `http://127.0.0.1:<port>/`, and handles:
- the system tray icon and menu;
- notifications (permissions, alerts, report): the engine decides when (`core.notify`, from `notify.js`), the shell decides whether to show them (its "notifications" option, window already in focus);
- mini mode;
- start at login (`src/autostart.js`);
- on Windows, the Start menu entry with the AppUserModelID for notifications;
- on macOS, the app menu and the Dock icon;
- on Linux, the app_id/`desktopName` `platypus` (matches `platypus.desktop`) and Wayland: natively there is no always-on-top or window position, so `getPin()` returns `false` and `PIN` offers to restart with `--ozone-platform=x11` (XWayland). The choice is `x11` in the app's `config.json`, also read by `scripts/launch.js`.

## Tauri shell (experimental)

Electron stays the default. A second shell in Tauri 2 is being built next to it, in `shells/tauri/`, to measure size, memory and start-up time and then decide with numbers. The plan, with its Journal, is [`plans/tauri-shell.md`](plans/tauri-shell.md); this section describes the design decided there and is updated as its tasks close.

**How it is made**

- **Its own folder:** `shells/tauri/` has its own `package.json` (only `@tauri-apps/cli`) and its own `Cargo.toml`. The main `package.json` gets no new dependencies: whoever uses Electron downloads nothing new.
- **The engine stays Node:** the shell finds `node` in the `PATH` and starts `node src/standalone.js --no-open` as a child process on the chosen port (`PLATYPUS_PORT`, or 47800). If a Platypus already answers on that port (`GET /api/state`), it attaches to it instead. It ends the engine on exit only if it started it.
- **The window** is a Tauri webview on `http://127.0.0.1:<port>/`, without decorations (the page draws its own title bar), like Electron's. Navigation stays on the engine's own pages; external `http`/`https` links open in the browser.
- **`window.officeApp`** has the same functions as in Electron (table above). An initialisation script, built with the real port, defines it on top of Tauri's `invoke`, and only on the engine's own origin. Only the shell's own commands are allowed to that page (one permission each, no `core:default`, no plugin permissions); the full `window.__TAURI__` API is not exposed. No command takes a path, a URL or a command line. Messages from the shell to the page (`onMaximized`, `onGoto`) are plain calls into the page.
- **Notifications and counters** come from the engine's `/api/shell/events` stream (`notify.js`), so both shells notify the same things. The tray menu has the same items as Electron's; its actions go through the engine's API (demo, Cowork, settings), and "connect to Claude Code" runs `node src/hooks-cli.js` after a confirmation.
- **Plugins:** `single-instance`, `autostart` (the same entry name as Electron's, so the two are never both active), `notification` (macOS and Linux), `opener`, `dialog`. They are called from Rust only, never from the page. The window position is remembered with the same rule as Electron (`src/bounds.js`); closing the window quits, as in Electron.
- **Starting it:** `npm run tauri:build` once, then `node scripts/launch.js --shell tauri` (with no build, the launcher explains how to make one and opens Electron). `npm run tauri:dev` runs it from source with the demo.

**Limits** (from the Tauri 2 documentation; to be confirmed by the measurements and the tests):

- Building from source needs Rust 1.90+ and the system libraries: on Windows the Microsoft C++ Build Tools (WebView2 is already part of Windows 10 1803+ and 11), on Linux `webkit2gtk-4.1` and `libayatana-appindicator`, on macOS the Xcode Command Line Tools. Node.js is still needed for the engine.
- On Windows the shell shows its own toasts, with the ID `com.platypus.desktop` registered for the current user, so they say "Platypus" and a click opens the floor, also from source. On macOS and Linux the notification plugin cannot report a click: the floor of the last notification is shown the next time the window is opened.
- On Linux the tray icon has no click event and no tooltip: everything is in its menu.
- On Wayland, WebKitGTK has the same limits as Electron (no always on top, no window position).

**Measurements** ([`plans/tauri-measurements.md`](plans/tauri-measurements.md), with the method to repeat them): on Windows the Tauri shell is about 5 MB on disk instead of about 370 MB, while memory (about 600 MB with the demo, mostly the Chromium that draws the office in both) and start-up time (about 1 s) are the same. Linux is still to be measured.

## Performance

From 2.16 the office draws only what changed, the engine sends only differences and reads only the files that can have changed, and a harness and two budgets keep it that way. The plan, with every measurement before and after, is [`plans/2.16-performance.md`](plans/2.16-performance.md); the findings are in [`plans/2.16-perf-findings.md`](plans/2.16-perf-findings.md) and the first numbers in [`plans/perf-baseline.md`](plans/perf-baseline.md).

**The harness** (`scripts/perf/`, `npm run perf -- [scenarios…|all] [options]`)

- **What it runs:** Electron with the probes on, once per run, 3 runs per scenario by default (the report shows the median and the min–max). Scenarios (`scenarios.js`): `idle` (one finished session, no demo), `busy` (the demo, the team lead's floor with subagents; the default), `map` (the four views of the map of reality, 30 s each), `mind` (the bubble and the north star), `book` (the Workshop book on HISTORY), `hidden` (minimised), `widget` (mini mode), `soak` (30 minutes), and `energy` and `energy-busy` (the same as `idle` and `busy` with `energySaving: 'on'` in the run's settings). `--engine-only` runs the engine alone in one Node process, with its own SSE client (scenario `engine`, no window).
- **Isolation:** port 47890 and data in `.platypus-dev/perf` (emptied before each run); `--port N` uses `.platypus-dev/perf-<N>` instead, `--data-dir` any folder, so runs can sit side by side. Each run gets a new temporary home (`USERPROFILE`, `HOME`, `APPDATA`, `LOCALAPPDATA`, `CLAUDE_CONFIG_DIR`, `XDG_*`), `PLATYPUS_NO_WSL=1`, no inherited `PLATYPUS_*` variables, and `Math.random` seeded (`--seed`, default 1). The run's `settings.json` has `weatherCity: ''`: no weather fetch, a clear sky, "Weather: off" in the report, so runs on different days compare. The window is 1280×760, without focus, kept on top while measuring.
- **The probes** load only when `PLATYPUS_PERF` is set (`probe-main.js` from `src/main.js`, `probe-page.js` injected into the page); the engine knows nothing of them. They collect: working set and CPU per process (`app.getAppMetrics()`), the renderer's JS heap, draws per second (ticks in which the page cleared a canvas) and loop ticks per second, SSE bytes and messages received by the page, long tasks, the main process's memory and event-loop delay, and the time to the first useful paint. `--cpu-profile` and `--heap-snapshot` add profiles and snapshots to the run's folder.
- **Output:** `<out>/perf-<stamp>.json` (every run, the time series, medians) and `.md` (tables, also printed), by default in `.review/2.16-perf/runs/` (git-ignored). The header gives the machine, the display's refresh rate (fps and CPU follow it: compare only on the same monitor), the weather and any forced settings.
- **Warnings:** a requested animation frame that arrives more than 250 ms later counts as late, and more than 2 per minute in a phase means a covered window or slow frames. A `hidden` run whose window did not minimise is marked invalid and left out of the medians.

**How the office draws** (`renderer/game.js`)

- **At most about 60 frames per second.** `frameGate()` estimates the display's tick with a moving average and lets one tick in n through (240 Hz → 60, 144 Hz → 72, 100 Hz or less → every tick). Motion uses elapsed time, so speeds do not depend on the display. The map of reality uses the same gate.
- **Draw on change.** On a floor, `frame()` updates the state at every gated tick but redraws the canvas, the balloons and the board labels only when: `markDirty()` was called (a new state from `reconcile()`, zoom, size, back from the map or mini mode); a continuous animation called `live()` (cable packets in busy rooms, a falling board, the elevator, confetti…); a stepped animation reached the boundary it declared with `tk(t, n)` or `redrawAt(ms)`; `sceneSig(t)` changed (positions, phases and directions of characters and NPCs, the timed states, boards being written, view, zoom, hover, night, the wall clock's minute…); or 250 ms passed since the last draw, a safety net so that an undeclared step is late, never lost. A new per-frame animation must use `tk()` or `live()`, otherwise it updates only every 250 ms. The lobby, the relax area and the basement draw every frame. The title bar clock is written once per second.
- **The loop pauses between due redraws.** On a still floor the loop stops requesting animation frames and arms one timer for the earliest of: the next declared step, the 250 ms net, a 35 ms poll for what only the loop starts, and the clock's next second. `markDirty`, `drawSoon`, `live`, the mouse, keys, wheel, `visibilitychange` and replay frames wake it at once; there is never more than one frame request and one timer.
- **Covered: once per second.** Under the map of reality, in mini mode, and beside the Workshop book or the TEAMS panel, the office keeps updating its state but draws once per second. Beside the Book or TEAMS, which leave the office visible, it draws at the full rate for one second after the mouse moves over it, and at once after a resize or a floor change (`drawSoon()`). Walkers carry the leftover of a step to the next waypoint, so they arrive on time under a cover. A minimised window is left to Chromium, which stops drawing it.
- **Rain and snow** step every 100 ms at the same fall speed (10 frames per second), so a rainy floor does not redraw every frame.
- **The map of reality** (`renderer/worldmap.js`) draws the rotating panels every gated frame (the trajectory cube in WHERE IT WORKS, the bubble in WHAT'S ON ITS MIND; until 2.16 the views were called TERRITORY AND TRAJECTORY and BUBBLE AND NORTH STAR); the others redraw only when `panelSig()` changes (view, agent, time, axes, zoom, hover, the fetched data, every canvas's size), a blinking border reaches its next step (`stepT`), a seismograph spike is moving (`W.live`), or one second passed.

**What the engine saves**

- **SSE patches.** `/events` sends the whole state only to a client that connects; after that everyone gets `event: patch` with the differences only. `src/core/state-patch.js` computes them in the engine and applies them in the page, served as `/state-patch.js`: objects key by key, lists whose items all have an id item by item, other lists whole. A change of `now` alone sends nothing, nothing is computed while no client is connected, and a `: ping` comment keeps the connection alive after 15 s of silence. The page applies a patch immutably, then `reconcile()`.
- **The transcript watcher** (`TranscriptWatcher` in `sources.js`): a subagent's `.meta.json` is re-read only when its mtime or size changed; folder listings are cached by the folder's mtime and re-read from disk at least every 30 s; old `.jsonl` files not followed, and the `subagents` folders of old sessions, are rechecked only on the 30 s full pass while fs.watch works; the 700 ms poll reads only followed files that grew in the last 25 minutes, the others are read by the 4 s scan. fs.watch is distrusted, and every pass is full, after its `error` or `close` and for 10 minutes after a followed file grew without an event within 1.5 s. Known limit: an old session resumed without a live-registry entry, when fs.watch misses its event, appears at the next 30 s pass.
- **The Stop hook** (`feedbackAnswer`, `index.js`) reads only its own session before judging the turn (`pollSession(session_id)`: the main transcript, its subagents and Workflow journals, on the main, second-folder and Cowork watchers), not every tracked file, well inside the 300 ms deadline.

**Budgets**

- **In `npm test`:** `scripts/unit-budget.js` starts the engine alone with the seeded demo in its own process (temporary home, `PLATYPUS_NO_WSL=1`, its own port, never 47800) at the start of the smoke test and reads it at the end, so its minute passes while the other tests run. It checks the size of `/api/state`, the bytes of `/events` in 30 s, the engine's RSS and heap after 60 s, and the event-loop delay p99, against generous limits (about +50% over the measured values, `LIMITS` at the top of the file) so that noise does not fail it.
- **In the CI:** the "Window · perf · busy" job in `.github/workflows/ci.yml` (Windows only) runs `busy` once for 2 minutes and compares it with `scripts/perf/compare.js` against [`plans/perf-reference.json`](plans/perf-reference.json). A measure fails only when it is more than `worseBy` (+50%) above the profile's number and the difference is larger than its floor. Profiles: `local` (the development machine's medians, for runs made there) and `ci-windows` (the runner: no GPU, a virtual display). Until `ci-windows` has its own numbers it only warns, compared with `local` for information, and the job is `continue-on-error`. The table goes to the run's summary and the artifact `perf-busy-Windows`. The harness drives Electron only; the Tauri shell is measured by hand.

**Energy saving** (option `energySaving`, contract in [`plans/2.16-energy-contract.md`](plans/2.16-energy-contract.md))

- **The setting:** `auto` (the default), `on` or `off`, in the OFFICE LIFE group of the options with a hint that says what it changes; any other value becomes `auto`. The engine only stores it; the page decides. `energyOn()` in `game.js`: `on` → yes, `off` → no, `auto` → yes in mini mode or when the shell says the computer runs on battery, no when it is on mains or the state is unknown (a browser, a system that does not say). `window.platypusEnergy()` gives the same answer to the map of reality; a change of it wakes the loop.
- **What it turns off:** the office and the map's rotating panels draw at most 15 frames per second, with the loop waiting on a timer instead of asking for every display tick; the weather stays at the windows, slower (since 2.17: rain and snow at 5 steps per second instead of 10, clouds one step every 400 ms; outfits stay); no confetti (the party banner, the cheering and the sounds stay); the decorative animations stand still (`deco(t, n)` instead of `tk`: cable packets, window clouds, stars and city lights, the cat's "Z", blinks, coffee steam, sparkles, the tree lights). Everything that carries information stays: who walks where, statuses, balloons, alerts, boards, the elevator, timed states. The map of reality fetches its data every 6 s instead of 2 s.
- **The shells:** both give the page `getPower()` → `{ battery: true | false | null }` on `window.officeApp`. Electron answers with `powerMonitor.isOnBatteryPower()` and also offers `onPower(cb)`, fed by the `on-battery` and `on-ac` events. Tauri's `office_power` command reads `GetSystemPowerStatus` from kernel32 on Windows (a computer with no battery is `false`) and returns `null` elsewhere; it has no `onPower`, so the page asks again every 60 s. In the browser there is no `officeApp`, so `auto` turns on only in mini mode.

## Security

From 2.18 ([plan](plans/2.18-security-review.md)). Who and what can attack Platypus, and from where, is in the threat model ([`security/THREAT_MODEL.md`](security/THREAT_MODEL.md)); every problem found, with its severity, fix, proof and status, in the risk register ([`security/findings.md`](security/findings.md)), reviewed by 2027-05-31 together with the accepted risks. How to report a problem: [`SECURITY.md`](../SECURITY.md).

- **What it trusts.** The user, their account on the computer, Claude Code and the Platypus code. Not what comes from a repository or a session (file and folder names, titles, tool output, errors, transcripts), nor web pages open in the browser, nor other programs and other users of the same computer.
- **The local API.** The engine listens only on `127.0.0.1`, checks `Host` and `Origin`, and answers `/api/*` and the two streams only with a **session** (`X-Platypus-Session`, or `?s=` for the streams): a random id valid for one run of the engine. The window gets it from its shell (Electron and Tauri) after `#` in the address; another process of the same user asks for one with `GET /api/hello` and `POST /api/session`, proving that it knows the install's **token** (`<data>/token`, an HMAC key that never travels: `src/core/secret.js`). The same proof tells the Tauri shell that the engine on the port is the user's Platypus and not another program. A page opened in the browser by Platypus ("Open in browser", `npm run web`) gets a **ticket** after `#t=` instead: valid once and for 30 seconds, traded for a session before any other request and then removed from the address. A page opened by hand, without either, shows a "locked" notice instead of the office. Both proofs name the port, so a relay on another port cannot open a session. Limits: at most 64 sessions, 64 pending hellos (then `429`), 32 page streams, 8 shell streams and 50 permissions held open; every answer has `nosniff` and a Content-Security-Policy.
- **The hooks.** The commands that Platypus writes into Claude Code's `settings.json` are `curl` calls over **TLS on the same port**, with `--pinnedpubkey` set to the public key of a key pair kept in the data folder (`tls-key.pem`), and they send a **hook key** read from a file (`-H @hook-header`), so the key is not in `settings.json`. A program that takes the port while Platypus is closed fails the pin: `curl` stops before sending anything and Claude Code uses its own prompt. Plain HTTP to a hook endpoint gets `401`. Hooks from before 2.18 are rewritten at start, with a backup copy of `settings.json`. The folder (`cwd`) in a hook payload counts only if it is local or inside WSL.
- **System commands.** No value from outside goes into the text of a command: PowerShell gets it in environment variables, `cmd` does not look for programs in the project's folder (`NoDefaultCurrentDirectoryInExePath`), on macOS the folder is single-quoted. Only real local folders are opened or resumed (`src/core/localpath.js`): no network paths, no files, no path pieces ending with a dot or a space on Windows.
- **Text for the agent and for `CLAUDE.md`.** Lessons, keys and messages go through one filter (`src/core/sanitize.js`): no hidden characters, bounded length, keys with `@path`, HTML comments or backticks refused; every value in `CLAUDE.md` is a code span that cannot be closed from inside; exactly the previewed text is written (SHA-256).
- **The page.** Content-Security-Policy without `unsafe-inline`, `esc()` on every text that goes into HTML, single quote included; Y/E/N answer a permission only after it has been in sight for 0.4 s.
- **Data.** Before a step or an excerpt is saved, the recognised secrets are removed, and only then is it cut; maps by name (projects, agent types) have no prototype, so a name like `constructor` or `__proto__` stays a name.
- **Supply chain.** The engine has no npm dependencies; the optional ONNX model is pinned by revision and SHA-256; the build tools have their own lockfile (`tools/build`). In CI (`ci.yml`, job `security`): `npm audit`, `cargo audit`, a secret scan of the history (gitleaks), the hidden-character check (`scripts/hidden-chars.js`) and one minute of fuzzing (`scripts/fuzz/ci.js`). Dependabot proposes updates; `CODEOWNERS` covers the files that steer agents.
- **Tests.** `scripts/security-test.js`, one or more tests for each fixed entry of the register, each failing without its fix; it runs with `npm test`.

## Data on disk

| Path | Contents |
|---|---|
| `~/.claude/` | Claude Code's: read, never changed, except the hooks in `settings.json` if you install them |
| `~/Downloads/platypus-report-<project>-<session>-<date>/` | an exported session report (2.20), only when you ask; Platypus keeps only its head, time and text kinds |
| `~/.platypus/settings.json` | office options |
| `~/.platypus/token` | the install's token (2.18): an HMAC key to open API sessions, owner-only; it never travels |
| `~/.platypus/hook-key`, `hook-header` | the key the hooks present (2.18), and the header line `curl` reads from the file; owner-only, sent only inside the pinned TLS connection |
| `~/.platypus/tls-key.pem` | the private key of the certificate the engine shows the hooks (2.18); the certificate is made again at each start, the public key stays the same |
| `~/.platypus/platypus.db` | the history (from 2.13): Workshop book, statistics, messages to the agents, steps, session summaries, experiment groups, and small markers such as the day of the last report notification; with `platypus.db-wal` and `platypus.db-shm` while it is open |
| `~/.platypus/platypus.db.bak-<version>`, `platypus.db.broken-<date>` | the copy made before a schema migration (the last two); a damaged database set aside |
| `~/.platypus/legacy-<date>/` | a copy of the 2.12 files made by the first import |
| `~/.platypus/stats.json`, `bottega/`, `feedback/`, `notify.json` | the 2.12 files: read once by the first 2.13 start, then left as they are (for going back to 2.12) |
| `~/.platypus/launch.log` | messages from the last window launch |
| `~/.platypus/embed-cache/<source>.bin` | the vectors of the neural meaning sources, with the sha1 of their text (never the text), at most 50 MB per source |
| `~/.platypus/models/` | the optional ONNX model, only after `npm run embed:onnx:install` |
| `$PLATYPUS_DATA_DIR` | if set, used instead of `~/.platypus` (created empty, nothing copied from the old Agent Office folder), and the Electron data go in its `electron/` subfolder: for tests and for development loops running next to your own Platypus |
| Electron data folder (`Platypus`) | window position and shell preferences |
