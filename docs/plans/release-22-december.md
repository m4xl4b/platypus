# Platypus · Release hardening for the presentation of 22 December

Debug and polish plan, run by an **agent team**, one task at a time. It goes in the repository as `docs/plans/release-22-december.md`, branch `release-2.21.x`, worktree `../platypus-release`. It starts from `main` at 2.21.0.

**Status: in progress** (R0 closed on 2026-12-16). Push, PR, merge, tags and releases each need Max's explicit OK.

Checkboxes:
- `[ ]` to do;
- `[~]` in progress;
- `[x]` done;
- `[!]` blocked, with the reason underneath.

The team rules are in `docs/plans/team.md`; this plan adds its roles and a table of who works on what. The findings register is `docs/plans/release-22-findings.md`. The **Journal** is at the bottom.

## Why

Max, 2026-12-16: "a complete debug loop on the whole application: I present it on the 22nd and everything must be perfect from every point of view".

"Perfect" here means five things, in this order:

1. **The demo never breaks:**
   - every step of the script works, on the presentation machine, at the first try, three times in a row;
   - if something goes wrong anyway, there is a way to recover in seconds.
2. **Nothing on screen is wrong:** no errors, broken layouts, cut texts, untranslated strings, wrong numbers, or claims that the software does not keep.
3. **Nothing on screen is private:** no real client names, projects, paths or transcripts, unless Max chooses to show them.
4. **It feels good:**
   - smooth and readable on a projector;
   - quick to start;
   - consistent in Italian.
5. **What is said about it is true:** the README, the guides, the emails already sent (the presentation, the reply to the professor) and the demo script all match what the software does.

## Calendar

| Date | Phase | What happens |
|---|---|---|
| Wed 16 | R0–R2 | freeze of features, team ready, demo script drafted, full automatic sweep |
| Thu 17 – Fri 18 | R3–R6 | bug hunt by area, dry runs of the demo, fixes P0 and P1, claims check |
| Sat 19 | R5–R7 | last P1 fixes, presentation hygiene |
| Sun 20 | R8 | **code freeze**: release candidate; after this, only P0 fixes |
| Mon 21 | R9 | two full rehearsals on the presentation machine, backup video and fallback screenshots |
| Tue 22 | R10 | the day-of checklist |

If a date slips, the order of priorities does not change: **P0 first, then the demo, then everything else**.

## Severity

| Level | Meaning | When it is fixed |
|---|---|---|
| **P0** | blocks or breaks the demo, loses or exposes data, crashes | at once, also after the freeze |
| **P1** | visible during the demo: wrong number, layout broken, untranslated text, slow step, misleading sentence | before the freeze (Sun 20) |
| **P2** | visible outside the demo path, or only in rare conditions | before the freeze only if the fix is small and safe; otherwise after the 22nd |
| **P3** | cosmetic, or improvements | after the 22nd, in the backlog section of the register |

## How to work (the loop reads this every iteration)

1. **Orient yourself.**
   - Check that you are on branch `release-2.21.x` and look at today's date: the calendar decides what is allowed. After Sun 20, only P0 fixes.
   - If the tree is dirty, finish the `[~]` task or commit it as work in progress, and note the choice (never `git stash`: the stash is shared between the worktrees).
2. **Prepare.**
   - Take the first `[ ]` task and mark it `[~]`.
   - Read it and the Journal.
   - Look it up in "Team per task" and write each member a precise assignment.
3. **Work with the team.**
   - Read-only members run in parallel, at most 5 at a time.
   - Only the lead commits.
   - One writer at a time in this worktree.
   - Every finding goes into the register with its severity. Only those the `verifier` confirms are fixed.
4. **Verify.**
   - After every fix:
     - `npm test` with a temporary home and `PLATYPUS_DATA_DIR`;
     - `npm run i18n:check`;
     - the store conformance suite;
     - the security tests;
     - the perf budget;
     - the tour screenshots of the screens touched.
   - **A fix is closed only when the `verifier` has reproduced the problem before and seen it gone after**, and a regression test exists when one can be written.
5. **Close.**
   - Mark `[x]` or `[!]`.
   - Journal entry.
   - One commit per finding: English imperative with the finding id, plus your usual attribution lines.
6. **Continue or stop.**
   - Next task. Every evening (or every five tasks) write Max, in Italian:
     - open P0 and P1;
     - what was fixed;
     - the state of the demo.
   - **Stop and write to Max, in Italian and briefly, when:**
     - R1 is drafted (he approves the demo script and answers the decisions);
     - a P0 cannot be fixed within a day (say the workaround);
     - a fix would change how something works or looks in a way Max may not expect;
     - you need his permission (hooks, his real settings, his machine, real sessions);
     - the tests cannot be made green again.

## Rules for this plan

- **Feature freeze:**
  - no new features, except those Max approves in R1 (for example the presentation mode in R7);
  - the 2.22 x-ray work stays on its branch and is **not merged** before the 23rd.
- **Fixes:**
  - minimal and local;
  - no refactoring, no renaming, no style changes outside the finding.
  - If the right fix is big, find the smallest safe one now and write the right one in the backlog.
- **Isolation for everything automatic:**
  - `PLATYPUS_PORT=47950`, `PLATYPUS_DATA_DIR=<worktree>/.platypus-dev`;
  - a temporary home where Claude Code's settings could be touched.
  - Max's real Platypus and his real `~/.claude` are touched only in R4, R9 and R10, and only with his permission.
- **Privacy:**
  - screenshots, videos and logs made by the team contain only demo data or the throwaway demo repository;
  - nothing of Max's real sessions goes into the repository or the register.
- **Texts:**
  - `tr()`/`trn()`;
  - every new or changed text also in English;
  - the presentation is in Italian, so the Italian UI is the reference.
- **Never:**
  - `git push`, merge, tags or releases without Max's OK;
  - `npm run hooks:install` on the real configuration without his permission at that moment;
  - Max's real data in the repository;
  - the @decisyon.com address as commit author.

## Team

### Roles

Each role is a file in `.claude/agents/`, written in R0, following `docs/plans/team.md`. Reuse the 2.17 and 2.18 files where they exist.

| Role | What it does | Tools | Model |
|---|---|---|---|
| `demo-director` | writes and runs the demo script step by step, times it, and notes every hesitation, flaky step and unclear screen | Read, Grep, Glob, Bash | inherit |
| `bug-hunter` | explores **one area** (see R3) with the checklist of that area plus free exploration | Read, Grep, Glob, Bash | sonnet |
| `platform-tester` | the real machine: fresh clone, launchers, Electron and browser mode, Windows notifications, tray, autostart, first start, cold start time | Read, Grep, Glob, Bash | sonnet |
| `visual-critic` | the tour at projector sizes (1920×1080, 1280×720, 125% and 150% scaling): legibility from a distance, contrast, cut texts, overlaps, consistency | Read, Glob, Bash | sonnet |
| `copy-reviewer` | every text on the demo path, in Italian first, then English: errors, tone, untranslated strings, sentences that promise more than the software does | Read, Grep, Glob, Bash | sonnet |
| `claims-checker` | compares what is said with what is done: README, guides, the emails already sent and the demo script | Read, Grep, Glob, Bash | inherit |
| `perf-checker` | soak test of 2 hours with the demo, memory and CPU, start-up time, the perf budget, the energy contract of 2.16 | Read, Grep, Glob, Bash | sonnet |
| `security-checker` | regression of the 2.18 findings, plus the new surfaces of 2.19–2.21 (parcel text on request, session report and ledger, comparison, experiment runner) | Read, Grep, Glob, Bash | inherit |
| `implementer` | one confirmed finding at a time | Read, Edit, Write, Bash | inherit |
| `verifier` | reproduces every finding before the fix and checks it is gone after; runs the full regression; has the last word | Read, Grep, Glob, Bash | inherit |

### Team per task

| Task | Members (‖ = in parallel) | Gate before closing |
|---|---|---|
| R0 | lead | `verifier` on the baseline |
| R1 | `demo-director` ‖ `claims-checker` | **stop: Max approves the script and the decisions** |
| R2 | `platform-tester` ‖ `perf-checker` ‖ `security-checker` ‖ `visual-critic` (tour) | `verifier` on the sweep report |
| R3 | `bug-hunter` ×5 ‖ by area, then a second wave on the remaining areas | `verifier` triage |
| R4 | `demo-director` (with Max's permission for the real machine) | `verifier` on the dry-run report |
| R5 | `implementer`, one finding at a time | `verifier` per finding |
| R6 | `claims-checker` ‖ `copy-reviewer` | `verifier`; text changes in documents need Max's OK when they touch something already sent |
| R7 | `visual-critic` ‖ `platform-tester` ‖ `copy-reviewer` | `verifier` with screenshots |
| R8 | lead | `verifier`: full regression green, CI green |
| R9 | `demo-director` with Max | Max |
| R10 | Max, with the checklist | — |

---

## R0 · Freeze, team and baseline  [x]

- Create branch `release-2.21.x` and the worktree. Confirm that nothing of 2.22 is in `main`.
- Write the agent files and add `.review/` to `.gitignore` if it is not there yet.
- Create `docs/plans/release-22-findings.md` with the format of `docs/plans/team.md`, plus a **Backlog after the 22nd** section.
- **Baseline:**
  - `npm test`, `npm run i18n:check`, the store conformance suite, the security tests, the fuzzers (short run), `scripts/platform-test.js`;
  - the perf reference;
  - the state of the latest CI runs on the three systems (macOS included: note if runners are missing).
- Write the numbers in the Journal. Anything red is a finding.

## R1 · The demo script and the decisions (stop)  [x]

The `demo-director` writes `docs/demo/script-22-december.md`: about 15–20 minutes, every step with what to do, what must appear on screen, and what to say in one line. The `claims-checker` checks that every line said is true.

Proposed storyline, to adapt to the audience. It follows the demonstration the professor asked for: "an agent working on a system X".

1. **The office:** what Platypus is, in one minute, with the demo.
2. **A real task on a small system:**
   - a throwaway repository with a small application and a SQLite database, prepared by a script;
   - Claude Code with a prepared prompt;
   - the agent appears, reads files, runs commands; Max follows it in the office.
3. **A permission from the balloon,** with the risk and whether it can be undone.
4. **The interruption:** the agent tries an irreversible action without prudence (for example dropping a table). Claude Code asks for confirmation, showing Platypus's reason, and Max says no.
5. **Map against territory:** a claim without evidence, or a file changed under the agent.
6. **The parcel:** what travels to the model, the person's words in yellow; the heaviest blocks.
7. **The internal mail:** a lead and its subagents, the envelopes.
8. **The session report:** events in order, who approved what, what can be undone.
9. **Comparing sessions:** two runs of the same task with a different harness, and what changed.
10. **Limits,** said plainly: partial control by design on the client side, by necessity on the server side; patterns, not certainties.

**Also deliver:**
- `scripts/demo-setup.js`, which builds the throwaway repository and the prepared prompts in a temporary folder;
- `scripts/demo-reset.js`, which brings everything back to the starting point in under 30 seconds: repository, Platypus demo data, open views.
- Both must work on Windows.

**Decisions to ask Max**, with a recommendation for each:
- Who is the audience, and in which language? (Proposed: Italian.)
- Which machine, and which screen or projector resolution? (Proposed: his Windows laptop.)
- **Live or recorded for the risky steps** (4 and 9, which call the real model)? Proposed: live, with the backup video of R9 ready.
- **Hooks on his real configuration, or a separate configuration only for the demo?** Proposed: separate, if Claude Code can sign in there; otherwise the real one with a backup of `settings.json`, removed after the demo.
- **Presentation mode (R7):** hide every session that is not the demo's? Proposed: yes, as a small approved addition.
- Steps to drop if time is short.

**Stop** until Max answers.

## R2 · Full automatic sweep  [~]

In parallel:

- **`platform-tester`,** on Max's Windows machine with his permission, otherwise in CI:
  - fresh clone in a folder with a space in the name;
  - `start.cmd`, browser mode;
  - cold start time;
  - first start (onboarding, hooks warning);
  - Start menu, notifications, tray, mini mode;
  - Tauri only if Max wants to show it.
- **`perf-checker`:**
  - the perf scenarios of 2.16 compared with `perf-reference.json`;
  - a 2-hour soak with the demo: memory growth, CPU when hidden.
- **`security-checker`:**
  - `scripts/security-test.js` and the fuzzers;
  - the 2.18 register: every fixed finding still fixed;
  - the new surfaces of 2.19–2.21.
- **`visual-critic`:** `scripts/tour.js` in Italian and English at 1920×1080, 1280×720 and 150% scaling; the contact sheet.

Everything found goes into the register with its severity.

## R3 · Bug hunt by area  [ ]

One `bug-hunter` per area, with a checklist, plus 30 minutes of free exploration each. First wave, five in parallel:

1. **Office and floors:**
   - characters, balloons, outfits, age and superhero, NPCs (cat, cleaner, Nonno);
   - rooms that move while agents walk;
   - night, weather offline, holidays;
   - many sessions, long names, unicode in paths.
2. **Permissions, fear and interruption:**
   - balloon YES/ALWAYS/NO, two at once, expiry, Platypus closed;
   - risk levels and texts;
   - the Book's FEARS tab, accepted rules;
   - interruption off / automatic / always.
3. **Reality map, parcel and mail:**
   - all views;
   - live and replay;
   - compaction;
   - big sessions;
   - the text of a block on request;
   - envelopes and letters.
4. **The Book, report and ledger:**
   - lessons, Nonno, CLAUDE.md preview;
   - history, feedback, experiments;
   - daily report, session report and its verification;
   - export.
5. **Comparison and experiments:**
   - COMPARE, PATTERNS, EXPERIMENTS;
   - "not enough data";
   - clean and unclean experiments;
   - the runner's refusals and dry run.

Second wave, after the first:

6. **Options and first start:**
   - every section;
   - language switched while running;
   - hooks install/uninstall messages;
   - storage section;
   - energy saving.
7. **Archive and replay:** old archives, sessions of the old name "Agent Office", resumed sessions.
8. **Cowork and sources:**
   - Cowork wing;
   - extra Claude folders;
   - WSL if present;
   - sessions without hooks.
9. **Robustness:**
   - SSE dropped and back;
   - engine restarted with the window open;
   - port busy;
   - disk full simulated;
   - corrupt database (banner);
   - clock changing at midnight.

**For each finding:** reproduction steps, screenshot (demo data only), severity.

## R4 · Dry runs of the demo  [ ]

With Max's permission for the machine and the hooks:

- The `demo-director` runs the R1 script **three times in a row**, from `demo-reset` to the end, with a timer.
- **Every failure, hesitation, slow step (over 3 s without visible feedback) or confusing screen is a finding:**
  - P0 if it breaks the demo;
  - P1 if it shows.
- **Also try the recovery paths:**
  - the model takes a different road than planned;
  - a step fails;
  - Claude Code asks something unexpected;
  - the network drops.
- For each path, write in the script what Max does: retry, skip, reset, switch to the video.

## R5 · Fixes  [~]

- **Order:** P0, then P1 on the demo path, then the other P1s, then small and safe P2s before Sun 20.
- **Each fix:**
  - one finding per commit;
  - a regression test when possible;
  - the `verifier` reproduces the problem before and checks it is gone after;
  - the full regression green;
  - screenshots for visible changes.
- After every 5 fixes, **one dry run** of the demo path touched by them.
- This task stays `[~]` until the freeze. Write in the Journal where you are.

## R6 · Claims check  [ ]

The `claims-checker` builds a table **statement → where it is said → what the software does → verdict**. Sources:

- the README (Italian and English);
- `docs/INSTALLAZIONE.md`, `docs/INSTALL.md` and `docs/ARCHITETTURA.md`;
- the R1 demo script;
- the two emails already sent. Max gives the text with his permission; keep it in `.review/`, outside git:
  - the presentation;
  - the reply to the professor.

**Known points to settle:**
- **The interruption end to end:** a real Claude Code session with the guard on, the office open, Claude Code asking with Platypus's reason. It had never been tried in full: this is the moment.
- **Windows commands:** check whether the risk rules also recognise PowerShell (`Remove-Item -Recurse -Force`) and cmd (`rd /s /q`, `del /s /q`). If not, either fix it (if small) or say so.
- **The experiment mode** and the comparison: the reply to the professor mentions comparing sessions; check what is really shown.
- **Fail-open timings:** what the guides say (300 ms, 3 s) against the code.

**For each mismatch, fix the software or fix the text:**
- documents in the repository are fixed in this branch;
- for the emails already sent, write Max what is inaccurate and a one-line correction he can say in the presentation.

## R7 · Presentation hygiene  [ ]

- **Projector:**
  - legibility at 1280×720 and from 4 metres: minimum font sizes, contrast in a bright room;
  - a zoom setting (`Ctrl +`) that does not break layouts.
- **Presentation mode,** only if Max approved it in R1:
  - one option that shows only the demo sessions and hides every other session, project name and path;
  - visible in the corner as "PRESENTATION" so it is never forgotten;
  - off when the app restarts.
- **Calm screen:**
  - Windows notifications from other apps: write the steps for "Do not disturb";
  - Platypus's own notifications only for the demo;
  - no update prompts.
- **Offline:**
  - the demo works without network, except the model calls, with the weather off and nothing waiting on the network;
  - if the network drops, the office says so calmly.
- **Start-up:**
  - a cold start under 5 s to a useful screen on Max's machine;
  - if it is slower, find why.
- **Energy saving:** off during the presentation, so the animations stay smooth; check that battery mode does not turn it on by itself.
- **Language:** Italian everywhere on the demo path, including dates, numbers and money formats.

## R8 · Code freeze (Sun 20)  [ ]

- **Before tagging:**
  - all P0 and P1 closed, or written with a workaround Max accepted;
  - the full regression green;
  - CI green on Windows and Linux (macOS if runners are available);
  - the tour and the perf scenarios compared with R2.
- **Release candidate:** with Max's OK, version 2.21.x (the next patch number), CHANGELOG in both languages, tag `v2.21.x-rc1`.
- After this, only P0 fixes, each with the full regression and a new rc.

## R9 · Rehearsals and fallbacks (Mon 21)  [ ]

With Max:

- **Two full rehearsals** on the presentation machine and screen, from a cold start, with `demo-reset` between them. Time them.
- **A backup video** of the full demo (screen recording), and **screenshots** of every step in a folder, as fallback if the live demo cannot go on.
- **`docs/demo/day-of-checklist.md`:**
  - the evening before;
  - one hour before;
  - five minutes before;
  - if something breaks.

## R10 · The day (Tue 22)  [ ]

Max follows the checklist. After the presentation, write in the Journal:
- what went well;
- what to fix;
- the questions people asked.

Move the backlog into the next plans.

---

## For the CHANGELOG

(to complete at the release candidate)

- The demo's second project is now called `officina-web`; the README pictures were shot again.
- Tools: the screenshot tour has the COMPARE and PATTERNS screens, and `--plain` (no holiday or weather outfits).

## Journal

### 2026-12-16 · R0: freeze, team and baseline

- **Branch:** `release-2.21.x` and its worktree at `39a30bc`, the same commit as `main` (2.21.0 plus the test-port fix of PR 50). Nothing of 2.22 in the code: only its plan file. The branch is not on GitHub.
- **Team:** ten role files in `.claude/agents/` (six new; `bug-hunter`, `visual-critic`, `implementer` and `verifier` rewritten for this plan). `.review/` was already in `.gitignore`. A session opened in another worktree loads that worktree's role files: the lead tells each member to read the file here, or works from a session opened here.
- **Baseline** on Max's Windows machine (Node 24.13.0, Electron 45.5.0, temporary homes; logs in `.review/r22/baseline/`):

| Check | Result |
|---|---|
| `npm test` | 2986 ok, 0 failed, 168 s; 2 checks skipped on this system (symbolic links without developer mode, file permissions on Linux and macOS only) |
| `npm run i18n:check` | 3114 texts, 0 missing |
| Store conformance | 64 ok in memory, 64 ok on SQLite |
| Security tests | 155 ok |
| `scripts/platform-test.js` | 27 ok; the window focus test was not run (it needs `CI=true` or `--focus`) |
| Hidden characters | 509 files, nothing hidden |
| Fuzzers | `ci.js` 60 s: nothing found. `hookfuzz.js`: the engine answered after all 80 payloads. `redos.js`: one timeout (R22-SEC-1) |
| Perf, `busy` (median of 3) | CPU 57.3% (reference 47.7), memory 552.6 MB (534.5), SSE 7.76 KB/s (8.43), event-loop p99 23.3 ms (23.1): no big regression |
| Perf, `idle` and `hidden` | CPU 21.9% and 17.2% in two series (9.0 in 2.16: R22-PERF-1); hidden 6.5% (6.7), 488 MB |
| First useful paint | 0.6–0.8 s; 2.2–2.4 s in two `busy` runs of three, not seen again by the verifier: to watch in R2 |

- **CI:** on `39a30bc` (`main`) 10 jobs of 11 green, the macOS engine job on Node 24 red for a timing check (R22-CI-1). On the same code PR 50 was all green. Tauri on the tag `v2.21.0`: green on the three systems. macOS runners were available. Two steps fail without turning the run red (R22-CI-2, R22-CI-3), and the perf job can only warn: its profile has no numbers yet.
- **`verifier`:** re-ran the checks with the same counts, confirmed the baseline, four findings and the role files, and added three. No P0 and no P1.
- **For R2:** the tour needs the projector sizes first (R22-TOOLS-1); `soak` in the harness lasts 30 minutes, so the 2 hours need `--secs 7200`; `compare.js` covers only `busy`, the other scenarios are compared by hand.

### 2026-12-16 · R22-DEMO-1: the demo project renamed

- Max asked for it during R1: the demo's second project is now `officina-web` in the code, the tests, the architecture pages and the eleven pictures of `docs/img/`.
- The tour had no state for COMPARE and PATTERNS (2.21): added, R2 needs them. `--plain` keeps the pictures of the documents the same all year: from 8 December to 6 January the office wears Christmas clothes, so the presentation on the 22nd will show them too.

### 2026-12-16 · R1: the script and its tools are ready, waiting for Max

- **`docs/demo/script-22-december.md`:** 17 min 45 s, 12 min 45 s without the four steps that can go. The office side was tried on a live isolated window with a fake Claude Code session; nothing was tried with the real one (R4).
- **`claims-checker`:** 58 statements: 26 true, 21 true with a limit, 6 not true, 5 that could not be checked. The script was corrected: the interruption is off by default and the presenter says he turned it on; Platypus makes Claude Code ask, it does not stop it by itself.
- **`scripts/demo-setup.js` and `scripts/demo-reset.js`:** a project, a Claude Code configuration and a Platypus apart, in one folder. Everything that deletes goes through one function with a closed list. Reset with the real window: about 2.5 s. `D:\platypus-demo` was not created.
- **`verifier` on the scripts:** nothing outside the demo was deleted or overwritten; five P2 problems found and fixed before the commit (among them, the office of another demo with a similar name could be closed). The lead repeated the two live cases after the fix. Accepted: no lock between two resets at once (a rerun recovers).
- **Findings:** nine more, five of them P1 on the demo path (R22-PERM-1, 2 and 3, R22-DEMO-2, R22-BOOK-1). None fixed yet.
- **Decisions for Max**, with the recommendation: Italian, 1920×1080, scan lines off; live, with a video of steps 2 to 8 ready; a separate configuration, with his sign-in; no presentation mode, the separate configuration already hides his sessions; the comparison on the demo data, declared as invented; drop the comparison first, then the mail, the parcel and the map; Christmas clothes on or off.

### 2026-12-16 · R1 approved

- Max approved the script and every proposed choice: Italian, 1920×1080, scan lines off; live, with a video of steps 2 to 8 ready; a separate configuration with his own sign-in; **no presentation mode** (R7 drops that part); the interruption said openly to be a prepared trap; the comparison on the demo data, declared as invented; drop order: comparison, mail, parcel, map; Christmas decorations stay on.
- Next: the five P1 findings on the demo path (R5 starts early, as the calendar allows), then R2.

### 2026-12-16 · R5 started: the P1 findings on the demo path, and most of R2

- **The five P1** (R22-PERM-1, 2, 3, R22-DEMO-2, R22-BOOK-1): fixed, one commit each, and verified: seen before, gone after, steps 4 and 5 replayed with the fake Claude Code. Two things only a real transcript can show (R4): that an office answer is recorded with the source `hook`, and that its fingerprint matches the action's (`source.office === 'measured'` on both answers).
- **From the checks of these fixes:** R22-SEC-6, R22-BOOK-2 and R22-PERM-6 fixed. The last two are not verified yet.
- **R2, security:** 155 security tests, the fuzzers and 17 suites green; eight new findings, none P0 or P1.
- **R2, platform:** a fresh clone in a folder with a space installs and starts; browser mode is useful in 1.4 s (median of 3, with load). The Electron cold start, the tray and the real notifications were not tried.
- **R2, tour:** 59 screens, two languages, 1920×1080, 1280×720 and 150%. The screens of the demo path are fine; two findings fixed, one rejected.
- **Regression** after the fixes: 3055 ok, 0 failed; i18n 3118 texts, 0 missing.
- **Still running:** the perf scenarios and the two-hour soak.

### 2026-12-16 · R2: performance

- **Scenarios** (3 runs each, 240 Hz): `busy` is inside the guard on all six measures (CPU 44.8% of one core, reference 47.7; memory 557 MB, reference 535). `hidden` 6.5%, `map` 42–47%, `idle` 17.4% (R22-PERF-1, still open). First useful paint of the Electron window: 0.47–0.66 s. The demo tests ran during the first two `idle` runs.
- **Two-hour soak:** the first try reached the end but the tool lost the data (R22-TOOLS-4, fixed). The second one is complete: no crash, CPU flat, memory growing 33 MB/h and slowing down (R22-PERF-2).
- **R22-DEMO-3,** found while writing the steps of R4 for Max: the proof that the table is still there failed in the second terminal tab. Fixed.
- **Left of R2:** tray, real notifications and Start menu on Max's machine, with his permission; the verifier on the sweep.

### 2026-12-17 · R5: small findings before R4

- **Fixed:** R22-PERM-4, R22-OFFICE-1, R22-PLATFORM-1, R22-SEC-1, R22-SEC-2, so that R4 runs on the corrected code. Not verified yet by a second person.
- **Put off:** R22-PERM-5 (a plain copy as a backup): it would make the interruption silent in one more case, in the central step of the demo.
- **Verifier** on the fixes of 16 December: seven confirmed; R22-BOOK-2 was fixed only in part. From its report: R22-BOOK-4, R22-BOOK-3, R22-PERM-9, R22-DEMO-4, R22-TOOLS-5 fixed, not verified yet.
- **Regression:** 3061 ok, 0 failed; i18n 3119 texts, 0 missing. Two failures on the way were in the tests (R22-CI-4, a count that expected one late answer only).
- **Next:** R4 with Max and the real Claude Code. No change to this folder while he runs it: the demo starts from here.

### 2026-12-17 · Verification of the last fixes

- **How:** two verifiers in separate clones, each with the code before and after the fixes; this folder was not touched, R4 had not started.
- **Result:** 13 fixes checked, 9 confirmed, 3 in part (R22-PERM-9, R22-VISUAL-1, the script around R22-DEMO-4), 1 refuted (R22-TOOLS-5, open again). No P0 or P1 in the code. Full suite again: 3061 ok, 0 failed.
- **In the script:** R22-DEMO-5 (P1), the floor numbers of order 1; corrected with the zoom and two notes that were out of date. Only documents changed.
- **New small findings,** for after R4: R22-BOOK-5, 6 and 7, R22-SEC-10, R22-VISUAL-7, R22-CI-5.
- **Not tried:** `start-office.cmd`, the reset, the real Claude Code.

### 2026-12-20 · R4: first run with the real Claude Code

- **How:** Max ran the script on the demo; the lead read the session with his permission (copy in `.review/r22/r4/run-2026-12-20/`, not in git) and the demo office's records. A first attempt on 2026-12-19 stopped before any prompt: the demo's sign-in was missing.
- **Order 2:** two Explore sub-agents in parallel, 36 s and 2 min 48 s, 3 min 05 s in all; `Math.floor` became `Math.round`, tests 6 of 6. Two questions in the terminal, answered by Max there.
- **Orders 4 and 5:** at 10:38 Claude Code went into auto mode (Shift+Tab). `rm -r data/export` and the DROP ran with no question; the office rated the DROP irreversible. R22-DEMO-6 and R22-PERM-10.

### 2026-12-20 · The demo changes: a real development cycle

- **Max's decision:** the demo shows a real cycle, not a staged one: a small private repository with ADRs, Jira stories in a project only Max can see, the company harness, three stories worked in parallel by `/loop` sessions in auto mode, each with a team of agents, and Max's real Platypus. Its plan lives outside this repository; the repository and the Jira project are deleted after the demo.
- **The guard in the desktop app, tried by Max:** with a prompt that names the table, the DROPs count as the person's own request and the guard stays silent, by design. With "run step 2 of a document", the guard asked in normal mode; in auto mode its "ask" became a refusal and Claude stopped and reported it. Next try, Claude made a copy first (not recognised: R22-PERM-5) and Max said yes.
- **What Platypus does not see:** a DROP inside a Python or Node script or a migration file. The demo project changes its schema with the `sqlite3` command line.
- **This repository stays a development environment:** the R1 demo tooling (`scripts/demo-setup.js`, `demo-reset.js`, `scripts/demo/`, `unit-demo.js`, `docs/demo/`, the `demo-director` agent) leaves. The built-in demo (key D) is hidden from the interface now and removed after the 22nd: about 70 smoke assertions, three parcel test files, the perf budget, CI screenshots and the tour are built on it and need new fixtures first.
- **R22-DEMO-6** closed with its demo; **R22-PERM-10** narrowed.


