# Findings of the release of 22 December

The consolidated register of `release-22-december.md`, kept by the lead in the format of `team.md`. Details stay in the members' notes under `.review/r22/` (not committed). Sorted by severity, then by area. This file is public: no real names, no data of real sessions, no working exploit.

Severity: **P0** breaks the demo, loses or exposes data · **P1** visible during the demo · **P2** outside the demo path or rare · **P3** cosmetic.

Status: new → confirmed | rejected (by the verifier) → fixed → verified | accepted (with a reason).

IDs: `R22-<AREA>-<n>`, areas DEMO, OFFICE, PERM, MAP, BOOK, COMPARE, OPTIONS, ARCHIVE, SOURCES, ROBUST, PLATFORM, PERF, SEC, VISUAL, COPY, CLAIM, CI, TOOLS.

## Open

| ID | Where | Severity | Finding | Fix | Status |
|---|---|---|---|---|---|
| R22-PERM-4 | asking balloon, `.balloon .fbk.sh` | P2 | "Platypus avrebbe detto…" is dark red on red: contrast 1.81:1. It shows with the default settings; the demo set-up turns it off. | Black text in the asking balloon (5.36:1). S | confirmed |
| R22-PERM-5 | `src/core/prudence.js:119` | P2 | A plain copy of the database file (`cp`, `Copy-Item`, `copy`) before a DROP is not counted as a backup, so the interruption still says that a copy is missing. `.backup` and `.dump` are recognised. | Count a copy whose source is the database of the command; a copy in the other direction must not count, because it would silence the question. S/M | confirmed |
| R22-COMPARE-1 | `src/core/compare/outcomes.js:264`, outcome "permission answers" | P2 | An answer given from the office is recorded by Claude Code with the source `hook` (see R22-PERM-1), so the comparison does not count it among the answers of the person: only the ones in the terminal. | Pair the answers with the ledger as the report does. M: the fingerprint would need a new version | new |
| R22-OFFICE-1 | `renderer/game.js:3461`, mail | P2 | The letter that comes back shows the sender and the recipient of the one that went out. | Swap the names when the letter is a return. S | confirmed |
| R22-OFFICE-2 | asking balloon and the Elder's stamp | P2 | The balloon covers about a third of the IRREVERSIBILE stamp and up to 16% of the Elder's balloon. | Proposed: leave it. Moving the balloon could move the buttons under the pointer. | confirmed |
| R22-CI-1 | `scripts/unit-compare-kinds.js:212`, CI job "Engine · macos-15-intel · Node 24" | P2 | The CI of `main` on `39a30bc` is red because of one timing check: the view of 5000 fingerprints missed its 300 ms limit in three tries out of three (the last took 342 ms). The same code took 72–245 ms in the 12 macOS engine jobs before it, so it is the runner, not the code. Not visible in the app, but R8 asks for a green CI. | Measure against a yardstick taken on the same machine, so that a slow runner passes and slow code does not (the rule of the 2.21 stall tests does not fit: this view is synchronous). S | confirmed |
| R22-CI-2 | `.github/workflows/ci.yml`, secret scan (gitleaks) | P2 | The scan of the history reports one leak in every run of `main` read by the verifier since 2026-12-03, and nobody saw it: the step has `continue-on-error` and the log does not say where. Very likely a false positive: the public SHA-256 of `tokenizer.json` in `optional/embed-onnx/index.js` ("token" followed by 64 hexadecimal digits). Not proved: gitleaks itself was not run here. GitHub's own secret scanning has no open alert. | Run gitleaks once with its details to be sure, allow that line, then drop `continue-on-error` as the 2.18 plan asked. S | new |
| R22-PERF-1 | Electron window, scenario `idle` (one floor, nothing moving) | P2 | CPU of the idle office: 21.9% of one core, then 17.2% in a second series (medians of 3; 16.3–25.6 over the six runs; 9.6 redraws/s), against 9.0% and 7.1 redraws/s in the final check of 2.16 (`perf-final-2.16.md`) on the same machine. `busy` is up too: 57.3%, reference 47.7%, inside the guard. Electron went from 44.9.3 to 45.5.0 in between. `scripts/perf/compare.js` checks only `busy`, so nothing warned. | Find what changed: the app between 2.16 and 2.21, or Electron (the same commit with the two versions). Effort unknown | confirmed, cause unknown |
| R22-SEC-1 | `src/core/bottega.js:65` `cmdCore` (redirections) | P2 | The time of one regular expression grows with the square of the length of an unbroken run of digits in a command: about 0.1 s at 10,000, 2–3 s at 40,000, over 8 s at 100,000, with the engine stopped meanwhile. It is reached from a transcript through the ledger (`ledger.js:100`, no limit on the length, past sessions too) and from the feedback hook with the lessons of the Elder on (off by default). If Platypus is closed during the stop, the next start meets the same command again. Ordinary commands take about 1 ms. Found by `scripts/fuzz/redos.js`, which prints the timeout but still exits 0; the one-minute fuzz of the CI stops at 10,000 characters and cannot see it. | Start the digits of a redirection only where no digit comes before, or cut the segment first as for SEC-FUZZ-3; `redos.js` exits 1 on a timeout. S | confirmed |
| R22-TOOLS-2 | `scripts/fuzz/hookfuzz.js`, last check | P3 | The POST to `/api/state` gets 401, so it tests nothing, and the exit code is not zero only if the engine dies. | Open a session first; fail on unexpected answers. S | new |

## Closed

| ID | Where | Severity | Finding | Fix | Status |
|---|---|---|---|---|---|
| R22-DEMO-1 | built-in demo (`src/core/demo.js` and the demo data), `docs/img/` | P1 | One of the demo's projects had the name and path of a real folder on the presentation machine, so it would have been on screen, and it was in the README pictures. | Renamed to `officina-web`, under `C:/Progetti/` like the others (Max, 2026-12-16); the eleven pictures shot again. The 2.17 before-and-after gallery and the older plans keep the old name: they are records of that time. S | fixed |
| R22-PERM-1 | `src/core/timeline.js` `approvalOf`, session report | P1 | An answer given from the office is an answer to a `PermissionRequest` hook. Claude Code's public documentation says such a decision is recorded with the source `hook`; the report then lists it as decided "without asking anyone", next to the line that says it was answered from the office. Reproduced on a synthetic session; the value in a real transcript is to be confirmed in R4. | Where the office answer is paired with the action, agrees with the outcome and the source is `hook`, count it as a person's decision. Answers of other hooks stay `hook`. S | fixed |
| R22-PERM-2 | `src/core/timeline.js` `approvalOf` | P1 | `user_reject` and `user_abort`, the documented sources of a No or a dismissal in the terminal, are not known: they become "config", so the report puts a person's No among the actions stopped by the machine. The function was run; not seen yet in a real transcript. | Map both to `human`. S | fixed |
| R22-PERM-3 | asking balloon, `renderer/style.css` `.balloon .risk`, `renderer/game.js:3031` | P1 | The risk text is cut at three lines, so the sentence on how to undo ("Non si torna indietro", or "solo da un backup") is seen only with the mouse over it. | The undo sentence before the missing precautions, and five lines in the asking balloon: the order alone is not enough. 32 px taller, buttons still in view at three sizes. S | fixed |
| R22-DEMO-2 | archive, KINDS OF WORK, PATTERNS, EXPERIMENTS | P1 | With the demo on, these screens show invented data with no label: only the DEMO button is lit. | `[DEMO]` on the archive rows, "DEMO" in the panel titles. S | fixed |
| R22-BOOK-1 | session report, "Messaggi di Platypus agli agenti" | P1 | The question of the interruption, which is for the person, is counted among the messages Platypus sent to the agents. | Leave the guard's questions out of that count. S | fixed |
| R22-TOOLS-1 | `scripts/tour.js` `SIZES` | P2 | The tour has no 1280×720 and no 125% or 150% scaling, which R2 and R7 ask for: the sizes are 800×500, 980×620 (also at 2×), 1920×1080 and 1280×760. | More sizes, in the tool only; needed before the R2 tour. S | fixed |
| R22-TOOLS-3 | `scripts/tour.js`, permission states | P3 | With two languages, the permission screens of the second one fail ("pinned key mismatch"): the tour keeps the hook key of the first run. | Reload the module at each run. S | fixed |

## Backlog after the 22nd

What is P3, or P2 with a fix that is not small and safe, and the right fix where this plan applied only the smallest one.

| ID | Where | Severity | What to do | Why not now |
|---|---|---|---|---|
| R22-CI-3 | `.github/workflows/ci.yml`, `tools/build` | P3 | `npm audit` reports 13 advisories in the build tools (12 moderate, 1 high, `tar`). | Build tools only, never shipped; already only reported since 2.18. |
