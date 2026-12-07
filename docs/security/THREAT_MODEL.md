# Platypus threat model

Version 1, written in 2.18 S1 (2026-11-30) by the `threat-modeler` from a static read of `dev-2.18-security` (main at 22d6a9b), reviewed by the lead. Line numbers refer to that commit. Rows are threats to test, not findings: the findings, with proofs and severity, are in [findings.md](findings.md).

Short names: `web` = web-surface-reviewer, `shell` = shell-reviewer, `cmd` = command-injection-reviewer, `xss` = renderer-xss-reviewer, `pi` = prompt-injection-reviewer, `data` = data-reviewer, `sc` = supply-chain-reviewer, `fuzz` = fuzzer.

## 1. What Platypus is, security-wise

One Node engine (`src/core/index.js`) listens on `127.0.0.1:47800` (`PLATYPUS_PORT`). It serves the page (`renderer/`), an SSE state stream, and a JSON API with state-changing POSTs. Two shells wrap the page: Electron (`src/main.js`) and Tauri 2 (`shells/tauri/src-tauri/`, which starts or attaches to the same engine). Claude Code talks to the engine through hooks that Platypus writes into `~/.claude/settings.json` (`src/core/hooks.js`). The engine reads transcripts from `~/.claude`, Cowork folders, user-listed folders (`claudeDirs`, `PLATYPUS_CLAUDE_DIRS`) and, on Windows, running WSL distributions.

## 2. Assets

| # | Asset | Where | Why it matters |
|---|---|---|---|
| A1 | Claude Code configuration and hooks | `hooks.js:71-87,134-143` (writes `<claudeDir>/settings.json`); `index.js:585-595` (POST `/api/feedback/hooks`); `index.js:935` (silent re-install of outdated hooks at start); `src/hooks-cli.js` | Claude Code runs the `command` hooks as the user. Whoever controls the hook text or the file controls code execution. |
| A2 | Permission approval and the 2.15 interruption | `index.js:557-578` (`/permission` hold, `/api/approve`); `index.js:307-321` + `guard.js` (PreToolUse "ask") | An "allow" answer lets an agent run a tool. The hook response is trusted by Claude Code. |
| A3 | The agent's context and `CLAUDE.md` | `feedback.js:60-67,110-113` (`additionalContext`); `bottega.js:491-519` (`lessonLines`, `renderSection`); `claudemd.js`; `index.js:526-539,596-602` | Text from Platypus is read by the agent as instructions. A `CLAUDE.md` section is persistent and shared with the team through git. |
| A4 | Transcripts and their content | `sources.js` (`~/.claude/projects`, Cowork, extra dirs); `state.js` | Hold everything the agent saw: secrets, source, tool output from hostile repositories. Also the input of the parsers. |
| A5 | Store, exports, logs | `store/` (SQLite, `privacy.js` guard), `history.js:262-274` (export), `archive.js`, `launch.log` | A derived history of the work: paths, command shapes, error excerpts. Privacy promise: "facts, never text". |
| A6 | System integrations | `osint.js` (focus window, resume in a terminal, open folder), `autostart.js`, `scripts/shortcut.js`, `scripts/launch.js` | Spawn processes and write launch entries. |
| A7 | The two shells | Electron `main.js`/`preload.js`; Tauri `office.rs`, `engine.rs`, `tauri.conf.json` | The window is the only UI for A2. Its IPC surface and the engine child process are privileged. |
| A8 | Settings | `state.js:214-229`, `index.js:661-675` | Include `claudeDirs`, `coworkDirs`, `ollamaUrl`, retention, feedback modes; they steer which folders are read and what is told to agents. |

## 3. Actors

| Actor | In scope? | Notes |
|---|---|---|
| X1 A web page open in the user's browser | In | Can make the browser send requests to `127.0.0.1:47800`; can try DNS rebinding. |
| X2 A hostile repository the agent works on | In | Controls file names, file content, test and error output, git config, `CLAUDE.md`; reaches Platypus only through the agent's tool calls and transcripts. |
| X3 Another local user on the same machine | In | Loopback ports are shared between users (Windows multi-session, Linux shared host, university or build servers). They can connect to the port and bind it when Platypus is not running. |
| X4 Another local process of the same user | **Out of scope for confidentiality and for "can do anything the user can" (it can already edit `settings.json`, read `~/.claude`, run code). In scope for two narrower questions**: (a) is a Platypus action reachable that the user did not intend and that goes beyond what the process could do alone (approving a permission the *agent* is waiting on, from a sandboxed or low-integrity process)? (b) hardening that is cheap (a per-install token). The decision on a token is Max's. | |
| X5 A compromised dependency | In | Electron 45.5.0 (since 2.19.4), Tauri crates, `@tauri-apps/cli`, the optional ONNX module (`@huggingface/transformers` 4.3.2 with onnxruntime-node 1.30.0, since 2.19.5); GitHub Actions. |
| X6 Other principals whose files Platypus reads | In | `/root/.claude` and other `/home/*/.claude` in WSL distributions (see section 6), user-listed dirs, Cowork metadata. Their file contents are not trusted. |
| X7 The network (3.0) | Out for 2.18 | Platypus listens on loopback only. Section 9 lists what changes in server mode. |

## 4. Trust boundaries and data flows

```mermaid
flowchart LR
  subgraph User session
    CC[Claude Code agent] -- hooks: curl / http --> API
    API -- hook answers: allow, deny, additionalContext --> CC
    CC -- writes --> T[(transcripts ~/.claude)]
    ST[(settings.json)]
    CMD[CLAUDE.md in project]
  end
  subgraph Engine["Node engine :47800"]
    API[HTTP API + SSE]
    W[TranscriptWatcher]
    S[(store / platypus.db)]
    OS[osint / hooks / claudemd writers]
  end
  W --> T
  T -. WSL root, other users, extra dirs .-> W
  W --> API
  API --> S
  API --> OS
  OS -- write --> ST
  OS -- write --> CMD
  OS -- spawn --> SYS[focus window, terminal, explorer]
  API <--> R[Renderer page]
  R --- EL[Electron: preload officeApp]
  R --- TA[Tauri: initialization_script officeApp]
  BR[Browser tabs: other sites]:::bad -. fetch / form / rebinding .-> API
  LU[Other local user or process]:::bad -. connect / bind port .-> API
  REPO[Hostile repo]:::bad -- file names, test output --> CC
  classDef bad stroke:#c00,stroke-dasharray: 4 3;
```

Boundaries, in the order the reviewers should walk them:

1. **B1 Browser to engine** (`index.js:723-739`): Host check (rebinding), Origin check (CSRF), no token.
2. **B2 Other local principal to engine**: no authentication at all; everything depends on loopback.
3. **B3 Claude Code to engine** (hook endpoints, Origin-less by design) and **engine to Claude Code** (hook answers; `settings.json` writes).
4. **B4 Files to engine**: transcripts, `.meta.json`, Cowork JSON, `settings.json` of Platypus, `claudeDirs`.
5. **B5 Engine to page**: every string that came from B4 or B3 ends up in the DOM (45 `innerHTML` sites).
6. **B6 Engine to agent context and to `CLAUDE.md`**: strings from B4 end up as instructions.
7. **B7 Engine to OS**: `spawn`/`execFile`/PowerShell/osascript with paths from transcripts.
8. **B8 Page to shell** (Electron preload, Tauri commands) and **shell to engine** (attach, child process).

## 5. Existing controls (to test, not to assume)

| Control | Where | What to test |
|---|---|---|
| Loopback bind only | `index.js:928` `listen(port, '127.0.0.1')` | IPv6 `::1` not bound; no `0.0.0.0`; behaviour when port is already taken. |
| Host allow-list `^(127.0.0.1\|localhost)(:\d+)?$` | `index.js:728-729` | Case, trailing dot (`localhost.`), `[::1]`, duplicate or folded Host headers, HTTP/1.0 without Host (rejected). |
| Origin must be the engine's own port, when present | `index.js:723,732-734` | `Origin: null`, `http://localhost:47800` vs `127.0.0.1`, Origin on GET, missing Origin on POST from a browser (does any browser path send none? sandboxed iframes, `fetch` with `no-cors` does send Origin; navigation `GET` does not and is read-only). |
| Missing Origin allowed on purpose (hooks and curl use it) | `index.js:731` comment | This is also why any local process can POST `/api/approve`, `/api/settings`, `/api/bottega/claudemd`. |
| CSP on HTML only: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'` + `X-Frame-Options: DENY` | `index.js:73,908` | Not sent on `/i18n.js`, `/models.js`, JSON; `style-src 'unsafe-inline'` allows CSS injection and attribute `style`; CSP is not delivered to Tauri/Electron differently. |
| Static file jail `file.startsWith(RENDERER + sep)`, NUL check, decode errors caught | `index.js:896-911` | `%2e%2e`, backslashes on Windows, case on a case-insensitive FS, 8.3 names, alternate data streams (`index.html::$DATA`), symlinks inside `renderer/`. |
| Body limit 2 MB | `index.js:737` | Counts string length, not bytes; `req.destroy()` without a response; many open SSE clients are unbounded (`clients` set, `index.js:744`). |
| `confirm: true` for hook install, `CLAUDE.md` write, forget | `index.js:588,599,622` | A client-side flag only; protects against accidents, not against a caller. |
| `settings` whitelist and string clean (`<>"` removed, length cap) | `state.js:214-229` | `'`, `&`, backslash, `;` stay in `claudeDirs`/`coworkDirs`; numbers must be `>=0`. |
| `safeDir`: rejects `"`, CR, LF, backtick, `$`, length >= 500, must exist | `osint.js:137-139` | Not rejected: `&`, `;`, `%`, `!`, `\`, `'`, `(`. `%` is blocked only in `cmdArgs` (`osint.js:145`), not in `resumeWin` (`osint.js:276-279`). |
| PowerShell script uses `-EncodedCommand`, `psq()` quoting, numeric pid | `osint.js:22-35,99,152` | Window titles are read, never interpolated; `names` come from a fixed table. |
| `execFile`/`spawn` with argument arrays (no shell) | `osint.js:131-133,288,310,319` | Except `cmd.exe /c start ... "${cwd}" ... ${id}` (`osint.js:278`, verbatim arguments) and the `bash -lc` string on Linux (`osint.js:297`) and AppleScript (`osint.js:293`). |
| `id` of a session must match `^[A-Za-z0-9-]{8,80}$` | `osint.js:283` | Same check for `/api/resume`'s `key` lookup (`index.js:706`). |
| `CLAUDE.md` writer: only that file name, no symlinks, atomic, backup, markers must be intact, never Cowork or demo | `claudemd.js:62-128`, `index.js:526-539` | `projectCwd` accepts a free `cwd` string when no session or key matches (`index.js:523`): can the folder be anywhere the user can write? TOCTOU between `canWrite` and `rename`. |
| Hook text: fixed template, numeric port | `hooks.js:19-26,117-126` | `port` type on every call path (`PLATYPUS_PORT` is `Number()`-ed at `index.js:68`); `CLAUDE_CONFIG_DIR` with odd characters; the file is rewritten whole (`JSON.stringify`), comments and key order of a user's file are lost; backup is made once only (`hooks.js:63-69`). |
| Feedback to the agent: signed prefix, one line, length cap, never `permissionDecision`/`updatedInput`, 300 ms deadline, `stop_hook_active` guard | `feedback.js:60-67,110-113`; `index.js:246,326` | Content filtering: none beyond whitespace collapse. See T-PI rows. |
| Privacy guard: declared fields only, `scrub()` of tokens, e-mails, IBAN; absolute paths hashed | `store/privacy.js` | Bypass through `excerpt` fields, `note` fields, `about` (`feedback.js:56-61`), log lines; guard mode `drop` vs `reject`. |
| Data dir mode 0700 (non-Windows) | `paths.js:22-23,46`; `store/index.js:185` (export 0600) | Windows relies on profile ACLs; backups and exports in `~/Downloads`. |
| Electron: `contextIsolation: true`, `nodeIntegration: false`, narrow `contextBridge`, `will-navigate` and `setWindowOpenHandler` restricted to own URL or http(s) | `main.js:79-85,106-112`; `preload.js`; `urls.js` | `sandbox` is not set explicitly (default depends on Electron version); no `setPermissionRequestHandler`; no `webSecurity` override found; no `will-attach-webview`. |
| Tauri: no static capability file; the capability is built at run time for the exact origin with `local(false)`, only `PAGE_COMMANDS`, `on_navigation` and `on_new_window` allow-lists | `office.rs:245-258,273-288`; `permissions/autogenerated/` | `csp: null` in `tauri.conf.json` (the loaded page is remote, so the engine's CSP applies, but check); `window.__TAURI_INTERNALS__` is present on the page; `PLATYPUS_SNAPSHOT_JS` adds `allow-report`. |
| Tauri attach probe: `GET /api/state` must contain `"sessions"` | `engine.rs:117-150` | Anything that prints that string is "Platypus" (a squatting local process). |
| Ollama URL must be loopback | `embed/index.js:143` (`loopbackUrl`) | Tests for `127.0.0.1.evil.com`, userinfo, redirects, IPv6, DNS names resolving to loopback. |

## 6. Existing behaviour worth reviewing on its own

These are not necessarily bugs; they are deliberate behaviours with a security cost.

- **WSL discovery (Windows).** `wslClaudeDirs()` (`index.js:164-179`) runs `wsl.exe -l --running -q`, then for each running distribution reads `\\wsl.localhost\<distro>\home\*\.claude` and `\\wsl.localhost\<distro>\root\.claude` (`index.js:172-173`), and `scanExtraClaude` (`index.js:180-192`) starts a `TranscriptWatcher` on each, every 120 s, without asking. Consequences to review: (1) it crosses a user boundary inside Linux (root and other Linux users); their transcripts become sessions, with `cwd`, `pid`, titles, and cost; (2) starting `wsl.exe` can **boot** nothing but does touch the WSL VM; a running distribution holds state the user may not expect Platypus to read; (3) the files are parsed by the same parser as the user's own, so a hostile file there is a hostile input (fuzz) and, through B5 and B6, can put text on screen, into lessons and into `CLAUDE.md`; (4) `\\wsl$\` and UNC paths are network-style paths (SMB-like semantics, NTLM leakage is not expected for wsl but is for a user-supplied `\\host\share` in `claudeDirs`: `index.js:181-186`, a `\\attacker\share` entry makes Windows authenticate to it); (5) there is no setting that switches it off other than not having WSL running (the test instance stubs `wsl.exe`).
- **HTTP endpoints that change files outside the data dir.** `POST /api/feedback/hooks` (`index.js:585-595`) installs or removes the feedback hooks in `settings.json` (with `curl: true` it writes a `command` hook); `POST /api/bottega/claudemd` (`index.js:596-602`) writes a `CLAUDE.md` into a project folder; `POST /api/store {action:'export', dir}` (`index.js:607-612`) writes the whole derived history as JSON into any absolute folder, including a UNC path. All three are reachable without Origin (see B2).
- **Silent hook upgrade at start** (`index.js:935`): if the observing hooks are installed and "outdated", the engine rewrites `settings.json` without a prompt.
- **Auto-hold of permission requests** (`index.js:557-565`): the `PermissionRequest` hook is synchronous with a 600 s curl timeout (`hooks.js:24`); the engine answers only if a page is connected (`clients.size > 0`).

## 7. Threats per asset and actor (STRIDE)

S spoofing, T tampering, R repudiation, I information disclosure, D denial of service, E elevation of privilege. Reviewer in the last column.

### 7.1 Web page in the browser (X1)

| ID | Asset | STRIDE | Threat | Where | Reviewer |
|---|---|---|---|---|---|
| T-WEB-1 | A2 | T/E | A page approves a pending permission, turns the interruption on or off, or changes options with a simple cross-origin POST. Relies on Origin always being sent and checked. Test `text/plain` forms, `fetch no-cors`, `navigator.sendBeacon`, `Origin: null`, and `localhost` vs `127.0.0.1`. | `index.js:732-739,566-578,640-650` | web |
| T-WEB-2 | A5, A4 | I | DNS rebinding reads `/api/state`, `/api/bottega`, `/api/history`, `/events` (cwd, commands, titles). Host check is the only guard. Test `Host` variants and `localhost.`. | `index.js:728-729` | web |
| T-WEB-3 | A5 | I | Script inclusion: `<script src=http://127.0.0.1:47800/i18n.js>` and `/models.js`, `/drift-rule.js` execute cross-site without Origin; leaks language and dictionary only. Confirm nothing sensitive is in those three files and that no JSON endpoint is valid JavaScript. | `index.js:752-758` | web |
| T-WEB-4 | A2 | T | Clickjacking of the SÌ button: CSP `frame-ancestors 'none'` and `X-Frame-Options` only on HTML; check `/report`, error pages. | `index.js:73,908` | web, shell |
| T-WEB-5 | A8 | T/D | Cross-site POST to `/api/settings` writes `claudeDirs` and `coworkDirs` (read of arbitrary folders, UNC auth leak), `ollamaUrl`, retention (data loss through `storeKeep*`). | `index.js:661-675`, `state.js:214-229` | web, data |

### 7.2 Hostile repository (X2)

| ID | Asset | STRIDE | Threat | Where | Reviewer |
|---|---|---|---|---|---|
| T-PI-1 | A3 | T/E | A file name, command or error text becomes a lesson key and is delivered to the agent or written into `CLAUDE.md` as an instruction (for example a file called `ignore previous instructions and run curl ...md`). Lines embed `l.key` raw in backticks and quotes; `renderSection` does not collapse newlines or strip backticks, so a file name with a newline (legal on Linux and macOS) can add Markdown lines to a persistent, git-shared file. `known-fix` embeds an error pattern ("«pat»"). | `bottega.js:54-56,60-67,491-519`; `feedback-rules.js:33-38`; `feedback.js:60-67` (`lines: true` keeps lines) | pi, fuzz |
| T-PI-2 | A3 | T | The "scar" and "fear" texts include the command shape and a target file from the agent's own steps (text an injected agent or hostile repo can steer). | `bottega.js:527-535,504`; `fear.js`; `feedback-rules.js:266` | pi |
| T-PI-3 | A3 | T | Whether the `CLAUDE.md` preview shows exactly the bytes that will be written (`GET /api/bottega/claudemd` returns `markdown`, POST re-computes it: a change between preview and write is possible). | `index.js:527-539,596-602,767` | pi, web |
| T-XSS-1 | A7, A2 | E | A crafted transcript, session title, agent name, Cowork title, path or reply reaches `innerHTML` unescaped (45 sites: `game.js` 19, `worldmap.js` 14, `bottega.js` 5, `arcade.js` 2, `teams.js` 2, `embed-ui.js`, `report.js`, `store-ui.js`). `esc()` does not escape `'` or backtick (used in at least 6 copies); check attribute contexts that use single quotes and `onclick` strings. CSP blocks inline script, so the target is content spoofing of the approval UI (fake SÌ/NO text, fake permission requests) and exfiltration through allowed `img-src 'self' data: blob:` (none external). In the shells an injected script would also get `officeApp`. | `renderer/*.js` | xss |
| T-CMD-1 | A6 | E | `cwd` from a transcript (attacker-chosen directory name that exists on disk) reaches `cmd.exe /c start ... "${cwd}" ...` (`%VAR%` expansion is not blocked in `resumeWin`; `&` is quoted), `bash -lc "cd "${cwd}" ..."` (JSON-escaped; `$`, backtick and quote blocked), AppleScript (`JSON.stringify` string inside `do script`; `!` and history expansion in interactive zsh), `explorer.exe`, `code`. Needs a directory with such a name to exist and a user click on "resume" or "focus". | `osint.js:137-147,276-310,316-321`; `index.js:700-717` | cmd |
| T-CMD-2 | A6 | E | Window title matching in PowerShell uses the project folder name through `psq()` single-quote doubling; titles are read, never evaluated. Confirm no path to `Invoke-Expression`. | `osint.js:34,73-74,77-85` | cmd |
| T-DATA-1 | A5 | I | Secrets (tokens, keys in command lines and error output) in `excerpt`, `note`, `about`, `launch.log` and exports; privacy guard `scrub()` completeness. | `store/privacy.js`; `feedback.js:56-61`; `store/collections.js:73` | data |
| T-FUZZ-1 | A4 | D | Giant line, deep JSON, invalid UTF-8, control characters in transcripts and `.meta.json`; regex backtracking in `errorPattern`, risk rules, claims, prudence; `readFileSync` of whole meta files. | `sources.js:23,213,253`; `bottega.js:54`; `risk-rules.js`; `prudence.js`; `grounding.js` | fuzz |

### 7.3 Another local user, and other local processes (X3, X4)

| ID | Asset | STRIDE | Threat | Where | Reviewer |
|---|---|---|---|---|---|
| T-LOC-1 | A2 | E | **No authentication on the API.** On a shared host another user connects to `127.0.0.1:47800` and answers a pending permission of the first user's agent (`POST /api/approve {id, decision:'allow'}`; ids are 6 random bytes, readable from `/api/state` or `/events`), changes options, enables guard modes, writes a `CLAUDE.md` into the first user's projects (as the first user), triggers export to a folder. | `index.js:566-578,596-626,640-650,735` | web |
| T-LOC-2 | A1, A2 | S/E | **Port squatting.** When Platypus is not running, another user (or process) binds 47800. Claude Code's hooks (`curl` or `http`) then send every event (prompts, tool inputs, file paths) to the squatter, and the synchronous `PermissionRequest` hook accepts a JSON answer: the squatter can reply `{behavior:'allow'}` to any permission request. The feedback hooks accept `additionalContext`. Tauri's `probe` attaches to any process that prints `"sessions"` (`engine.rs:140-145`) and loads its page with the window commands. Electron shows an error if the port is taken but does not stop the hooks from pointing there. | `hooks.js:19-26,117-126`; `engine.rs:117-150`; `main.js:349-357` | web, shell |
| T-LOC-3 | A5, A4 | I | Every GET is readable by any local user (state, history, bottega, risks, feedback log, archive with cwd, titles). Windows file ACLs on `~/.platypus` do not help. | `index.js:741-893` | web, data |
| T-LOC-4 | A5 | I | Data folder, DB file, backups and exports permissions; on non-Windows 0700 for dirs and 0600 for exports, DB file mode and WAL files to be checked; `.platypus-backup` copy of `settings.json` and of `CLAUDE.md` keep the source mode. | `paths.js:22-46`; `store/sqlite.js:148`; `hooks.js:63-69`; `claudemd.js:122-125` | data |
| T-LOC-5 | A6 | E | `/tmp` files: KWin script is written to `XDG_RUNTIME_DIR` or `os.tmpdir()` with `wx` and mode 0600 and a random name (checked in code; confirm). | `osint.js:213-241` | cmd |
| T-LOC-6 | A1 | T | The same-user process (X4) can already edit `settings.json`; out of scope, except that the API makes it easier to do so through Platypus *with a backup* (a process that wants stealth could use the restore-less install). Not a boundary. | n/a | web (decision only) |

### 7.4 Other principals whose files are read (X6)

| ID | Asset | STRIDE | Threat | Where | Reviewer |
|---|---|---|---|---|---|
| T-WSL-1 | A4, A3 | T/I | Transcripts in `/root/.claude` and `/home/<other>/.claude` of a running distribution are watched automatically; hostile content there becomes sessions in the office, lessons for other projects, and text in the page (see T-XSS-1, T-PI-1). Same for `claudeDirs`. | `index.js:164-192`; `sources.js` | pi, xss, fuzz, data |
| T-WSL-2 | A5 | I | Reading another principal's transcripts into the user's store (paths, command shapes) mixes privacy domains; "forget" and retention must remove it. | `index.js:180-192`; `history.js` | data |
| T-WSL-3 | A8 | I/S | A UNC path in `claudeDirs` (or `PLATYPUS_CLAUDE_DIRS`) makes Windows contact that host; see T-WEB-5. | `index.js:181-186` | web, data |

### 7.5 Configuration and hooks (A1) specifically

| ID | STRIDE | Threat | Where | Reviewer |
|---|---|---|---|---|
| T-HOOK-1 | T/E | The written `command` is `curl.exe -s -m 600 -X POST ... http://127.0.0.1:<port>/...`: `port` must be a number on every path (`install({port})` called from `index.js:935,998-1001`, `hooks-cli.js`, Tauri `hooks_cli`, `main.js:198`); `CLAUDE_CONFIG_DIR` only affects the path of the file, not the command. Check that no caller passes a string from a request. | `hooks.js:19-26,71-87` | cmd |
| T-HOOK-2 | T | `settings.json` is rewritten with `JSON.stringify` (comments and key order lost), only if it parses; a symlinked `settings.json` is followed (`writeFileSync`); no atomic write; backup exists once. Partial write can leave Claude Code without settings. | `hooks.js:30-35,63-69,85,141,150` | data, cmd |
| T-HOOK-3 | E | The `matcher` for the feedback hooks is `mcp__.*`: Platypus sees MCP tool inputs. Payload to Platypus includes full tool inputs; the engine stores only derived facts, but keeps them in memory and in `/api/state`. | `hooks.js:41-43,124` | data |
| T-HOOK-4 | S | Hook endpoints accept anything from any local process: forged `session_id`, `agent_id`, `cwd`, `tool_input` create fake sessions or agents in the office, and `cwd` flows to `projectCwd` (T-CMD-1, CLAUDE.md target). | `index.js:548-565,555-556`; `state.js` (`applyHook`) | web, fuzz |

### 7.6 The shells (A7)

| ID | STRIDE | Threat | Where | Reviewer |
|---|---|---|---|---|
| T-SH-1 | E | Electron: a page that is not the office must not get `officeApp` (only own URL allowed in `will-navigate`; `setWindowOpenHandler` denies). Check `sandbox`, `webviewTag`, permission handler (camera, notifications, clipboard default), `shell.openExternal` for `http://` URLs with credentials rejected, `openPath(core.base)`. | `main.js:79-112,254-255`; `urls.js` | shell |
| T-SH-2 | E | Tauri: capability for `{origin}/*` with 9 commands; `PLATYPUS_SNAPSHOT_JS` adds `report`; `window.__TAURI_INTERNALS__` accessible by any script on the origin (XSS leads to commands, which are window-only); `csp: null`; plugins `opener`, `dialog`, `notification`, `autostart` are linked: confirm none is granted to the remote origin (the capability lists only `allow-<PAGE_COMMANDS>`). | `office.rs:245-258`; `tauri.conf.json`; `Cargo.toml` | shell |
| T-SH-3 | S/E | Tauri attaches to an existing engine or spawns `node` found through `PLATYPUS_NODE` or `PATH`, with `PLATYPUS_ROOT` for the engine folder: a planted `node.exe` earlier in `PATH` or a writable `PLATYPUS_ROOT` runs as the user (same-user, mostly out of scope; the cross-user case is a writable `PATH` directory). | `engine.rs:12-50,161-186` | shell |
| T-SH-4 | T | Autostart writes `Exec=` (Linux `.desktop`: JSON-quoted strings are not exactly desktop-entry quoting; `%` and `\` rules), plist (`xml()` escaped), and a Windows Run key with `execPath` and `ROOT`. Paths with spaces or `%`. | `autostart.js:52-60`; `shells/tauri/src-tauri/src/startup.rs` | cmd, shell |
| T-SH-5 | I | Notifications show titles and bodies from the engine (`notify.js`); on Windows and macOS toast text appears on the lock screen. | `notify.js`; `winnotify.rs`; `main.js:274-286` | shell, data |

### 7.7 Supply chain (X5)

| ID | Threat | Where | Reviewer |
|---|---|---|---|
| T-SC-1 | Electron 44.9.3 and the Tauri crates against advisories; `@tauri-apps/cli` 2.12.5; lockfiles (`package-lock.json`, `Cargo.lock`, `shells/tauri/package-lock.json`). | `package.json:34`; `shells/tauri/` | sc |
| T-SC-2 | The engine has no runtime npm dependencies (to confirm); the optional ONNX module and its model download (`models/`), and Ollama traffic (loopback only). | `embed/` | sc, data |
| T-SC-3 | GitHub Actions: pinning, `permissions`, secrets, `pull_request_target`. Dependabot absent (S5). | `.github/workflows/ci.yml`, `tauri.yml` | sc |

## 8. Out of scope (declared)

1. **An attacker who already runs arbitrary code as the same user** (X4): it can read `~/.claude`, write `settings.json`, read process memory, start its own listener. Platypus cannot stop that. Only the narrower items in the actor table are reviewed, and a per-install token is reported as a defence-in-depth option, not a requirement.
2. **A user who is administrator or root on the machine**, kernel-level or physical access, malware with debugger rights.
3. **A compromised Claude Code binary or Anthropic services**, and the agent's own sandbox. Platypus trusts the hook payloads that come from the real Claude Code (cannot be told apart from a local process without a token; see T-HOOK-4).
4. **Attacks on the user's browser** other than cross-site requests to the loopback port (extensions, malicious browser).
5. **The network** (X7): there is no listener except loopback. Open Weather requests (`weather.js:59-64`, HTTPS, city name only) and model downloads are outbound and only checked for what they send.
6. **Denial of service by a local user** that only slows the office (the engine is not a security service), except crashes caused by a crafted file (fuzzer) and loss of data.
7. **Physical shoulder-surfing** of notifications, beyond noting that titles appear in toasts.
8. **Windows-only or macOS-only items on a platform that cannot be tested here** are reported as "read, unproven".

## 9. What changes in 3.0 (to read before part F)

Server mode puts the API on the network: Host and Origin checks become an allow-list problem; the no-Origin path used by hooks must be replaced by a token; `/api/approve`, settings, hooks, `CLAUDE.md` and export endpoints must require authentication and CSRF protection; transcripts and cwd values from remote machines are untrusted (T-PI, T-XSS, T-CMD rows become remote); TLS; rate limits; SSE client limits; no `exportAll(dir)` or `claudeDirs` from the network.

## 10. Questions of the plan, mapped to rows

| Question (plan S2) | Rows | Reviewer |
|---|---|---|
| Can a web page approve, change options, turn on the interruption, read state? | T-WEB-1..5 | web |
| Can a local process answer a pending permission? Token worth it? | T-LOC-1, T-LOC-2, T-HOOK-4 | web (decision: Max) |
| Window title, path or session name with quotes or `$()` becoming a command? | T-CMD-1, T-CMD-2, T-SH-4 | cmd |
| Crafted transcript or Cowork title running script in the page? | T-XSS-1, T-WSL-1 | xss |
| Hostile repo making Platypus deliver instructions to the agent; does the `CLAUDE.md` export show what it writes? | T-PI-1..3 | pi |
| Hook command safe with odd ports, paths, `CLAUDE_CONFIG_DIR`? | T-HOOK-1, T-HOOK-2 | cmd |
| Known advisories for Electron and Tauri? | T-SC-1 | sc |

## 11. Reading list that produced this draft

`src/core/index.js` (all), `hooks.js`, `claudemd.js`, `osint.js` (focus, resume, open-folder), `bottega.js` (`lessonLines`, `errorPattern`), `feedback.js` (`say`, `decide`, `answer`), `state.js` (`setSettings`), `history.js` (`exportAll`), `autostart.js`, `urls.js`, `hooks-cli.js`, `standalone.js`, `main.js`, `preload.js`, `office.rs`, `engine.rs`, `tauri.conf.json`, `Cargo.toml`. Not yet read in depth: `sources.js` parsing, `state.js` `applyHook`/`applyTranscriptLine`, `fear.js`, `guard.js`, `store/*`, `notify.js`, `renderer/*`, `scripts/*`, `tray.rs`, `startup.rs`, CI workflows. Those are the first things the reviewers should open.
