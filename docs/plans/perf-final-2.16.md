# Platypus 2.16 · Final performance check (P7)

Final numbers of the 2.16 performance plan (`docs/plans/2.16-performance.md`), taken on 2026-11-30 at HEAD `cbc7db9` (working tree with only the 2.16.0 version and CHANGELOG edits) and compared with the P2 baseline (`docs/plans/perf-baseline.md`, Platypus 2.15.0, 2026-11-23).

## Method

- **Harness:** `npm run perf -- idle busy map mind book hidden widget energy energy-busy --runs 3 --out .review/2.16-perf/p7/final` (Electron 44.9.3, seed 1, window 1280×760, weather off, each run from an empty data folder and a new temporary home, `PLATYPUS_NO_WSL=1`, port 47890). Median of 3 runs. Memory is the working set at the end of the phase, CPU the % of one core over the phase. Raw data: `.review/2.16-perf/p7/final/perf-20261130-143913.{json,md}` (git-ignored). No soak (postponed by Max). No harness warnings in any run (late frames: 0).
- **Tauri:** by hand, 3 runs; see the Tauri section.

## Conditions

- **Machine:** AMD Ryzen 9 9955HX (16 cores, 32 threads), 63 GB, Windows 11 Pro 10.0.26200, display **240 Hz** at scale 1.25 (the harness reported 240 Hz for every scenario), the same as the baseline.
- **Power:** the laptop was on battery when the check started (12:54); the baseline was taken on mains, so the runs waited. Polling showed Offline from 12:54 to at least 13:20; the lead then reported it Online, and a check at 14:39 confirmed `PowerLineStatus` Online (charging). All measured runs started at 14:39 or later, on mains. The exact minute it came Online was not logged (the polling was interrupted).
- **Load:** Max was asked to keep the PC quiet; nothing odd was seen (no late-frame warnings, `probeLate` false). The baseline was taken while Max was working and his own Platypus was open, so the new numbers have less background noise than the old ones. The Tauri release build (4 min of `cargo`) ran before the measured runs, not during them.
- **The baseline fps column:** in `perf-baseline.md` it follows the display (212–240) in every window scenario, so it is the animation-frame rate rather than redraws. The new harness separates them: "Draws/s" is canvas redraws, "Loops/s" animation frames received. The table puts the baseline fps in the Draws/s column for lack of anything else; the like-for-like comparison of that number is Loops/s now.
- **Anomaly, busy run 1:** its working set read 271.5 MB (main 70, GPU 50.7, other 12.5): the probe's process metrics were incomplete in that run. Its CPU, fps and SSE are normal (busy CPU 47.6–47.7% in all three). The median (534.5 MB) is the middle run and is not affected; the other two runs read 534.5 and 535.1 MB.

## Scenarios against the baseline (Electron, median of 3)

Each cell is "baseline → now". `energy` and `energy-busy` have no baseline.

| Scenario | CPU total % (base → now) | Renderer+GPU % | Draws/s | Loops/s now | WS total MB | WS renderer MB | SSE KB/s | ELD p99 ms | First paint ms |
|---|---|---|---|---|---|---|---|---|---|
| idle | 84 → 9 | 82.1 → 7.5 | 212 → 7.1 | 45.8 | 525.2 → 420.4 | 181.6 → 100.1 | 1.5 → 0 | 25.2 → 29.3 | 321 → 644 |
| busy | 137.1 → 47.7 | 135.1 → 45.7 | 239 → 59.9 | 239.5 | 576.5 → 534.5 | 210.2 → 183.7 | 82.5 → 8.4 | 24.9 → 23.1 | 365 → 430 |
| map | 167.2 → 34.4 | 164.4 → 32 | 232 → 1 | 239.5 | 577.2 → 517.7 | 199.3 → 172 | 83.2 → 8.5 | 25.1 → 23.5 | 689 → 429 |
| map-mind | 166.1 → 36.3 | 162.4 → 33.5 | 238 → 1 | 239.5 | 593.3 → 522 | 204.5 → 167.3 | 84.5 → 8.3 | 25.1 → 23.1 | 689 → 429 |
| map-ground | 158.2 → 27 | 155.3 → 24.6 | 239 → 1 | 239.5 | 597.3 → 566.4 | 206.5 → 165 | 76.3 → 8.8 | 25.1 → 23.8 | 689 → 429 |
| map-surp | 143.3 → 24.5 | 141.4 → 22.5 | 239 → 1 | 239.5 | 598.8 → 527.7 | 207.8 → 164.2 | 77.1 → 8.4 | 25.2 → 22.2 | 689 → 429 |
| mind | 168.1 → 36.2 | 164.8 → 33.6 | 240 → 1 | 239.5 | 595.3 → 518.9 | 208.8 → 168.2 | 85.8 → 8.3 | 25.1 → 22.7 | 694 → 426 |
| book | 140.5 → 22.5 | 138.4 → 20.2 | 240 → 1 | 30.3 | 579.8 → 513.3 | 202.9 → 166.3 | 87.1 → 8.4 | 25.1 → 24 | 360 → 439 |
| hidden | 6.8 → 6.7 | 4.6 → 4.5 | 1 → 1 | 1 | 481 → 460.8 | 123 → 120.1 | 83.3 → 8.3 | 22.7 → 24.4 | 638 → 448 |
| widget | 79.2 → 8.6 | 77.2 → 6.4 | 234 → 1 | 19.8 | 597.8 → 429.5 | 199.2 → 112.1 | 82.5 → 8.3 | 24.2 → 27.9 | 700 → 445 |
| energy | 5.2 | 4.3 | 3.7 | 20 | 417.7 | 98.3 | 0 | 29.1 | 383 |
| energy-busy | 27.1 | 24.5 | 14 | 15.1 | 527.7 | 174.4 | 8.4 | 24.2 | 540 |


CPU: busy 137.1 → 47.7% (−65%), map 167.2 → 34.4, mind 168.1 → 36.2, book 140.5 → 22.5, widget 79.2 → 8.6, idle 84.0 → 9.0, hidden 6.8 → 6.7. SSE 82.5 → 8.4 KB/s. The engine-only mode was not re-run.

Not better: the first paint of idle (321 → 644 ms, still within 0.8 s) and the event-loop p99 of idle and widget (25.2 → 29.3 and 24.2 → 27.9 ms; far under 50 ms, the 15.6 ms Windows tick dominates). Hidden CPU did not move (the engine's 2% and the GPU process's 3% remain).

## Targets (busy demo, Electron, Windows; the plan's table as revised)

| Target | Baseline | Now | Result |
|---|---|---|---|
| Total working set ≤ 545 MB (after 10 min) | 576.5 MB | 534.5 MB (busy, 2 min; no soak) | **Met** (provisional: 2 min, not 10) |
| Renderer working set ≤ 190 MB (after 10 min) | 210.2 MB | 183.7 MB (busy, 2 min) | **Met** (provisional) |
| Leak < 5 MB/h in a 30-minute soak | not measured | not measured (soak postponed by Max) | **Not measured** |
| Window visible, nothing moving: renderer + GPU < 5% | 82.1% | `idle` 7.5% (renderer 3.7 + GPU 3.9), 7.1 draws/s; with energy saving on (`energy`) 4.3% | **Not met** with the default setting; met with energy saving on |
| Hidden or minimised: renderer + GPU < 4% | 4.6% | 4.5% (renderer 1.4 + GPU 3.0; 6.7% total with the engine) | **Not met**, by 0.5 points (P4 measured 3.9%); the GPU process alone costs about 3% |
| SSE with the busy demo < 20 KB/s | 82.5 KB/s | 8.4 KB/s | **Met** |
| Engine event-loop p99 < 50 ms | 24.9 ms | 23.1 ms (busy); worst scenario 29.3 ms (idle) | **Met** |
| First useful paint, median ≤ 0.8 s | 0.32–0.70 s | 0.43 s (busy); 0.38–0.64 s over all scenarios | **Met** |

Why the two "not met": at 240 Hz the idle floor is redrawn 7 times a second and the page still wakes 46 times a second to check (Loops/s); the 5% target was set from measurements at about 178 Hz, where idle gave 5.1%. The hidden figure is 0.6 points above what P4 measured and the three runs agree with each other (6.6–6.7% total), so it is a stable 4.5%, not noise.

## Tauri (busy, by hand)

**Build used:** a release build, `shells/tauri/src-tauri/target/release/platypus.exe`, made for this check with `cargo build --release --offline` (3 min 51 s); before it only a debug build existed.

**How:** `platypus.exe --demo`, port 47891, a temporary home (`USERPROFILE`, `HOME`, `APPDATA`, `LOCALAPPDATA`, `CLAUDE_CONFIG_DIR`), `PLATYPUS_NO_WSL=1`, `PLATYPUS_ROOT` the worktree, `PLATYPUS_DATA_DIR=.platypus-dev/p7-tauri` with `settings.json` `{"weatherCity":""}`. The shell starts `node src/standalone.js --demo` itself. The busy floor (the team lead's project) was opened with the shell's `PLATYPUS_SNAPSHOT_JS` hook 6 s after start, the same `goTo` call as the harness's `busy` setup. Then 20 s of settling and 120 s of sampling every 5 s over the shell's process tree (platypus.exe, node, conhost, the WebView2 processes): CPU is the growth of `TotalProcessorTime` summed over the tree, divided by the elapsed time (% of one core); memory is the sum of `WorkingSet64`, mean of the last 3 samples. The script is not in the repository (scratch); samples in `.review/2.16-perf/p7/tauri-busy-run{1,2,3}.json`.

| Run | CPU % of one core | Working set MB |
|---|---|---|
| 1 | 39.4 | 637.7 |
| 2 | 38.9 | 651.5 |
| 3 | 34.1 | 621.0 |
| **Median** | **38.9** | **637.7** |

Split (run 3): node engine 78 MB, platypus.exe 28 MB, conhost 7 MB, 6 WebView2 processes 508 MB.

**Against Electron's busy (47.7% CPU, 534.5 MB):** Tauri used about 18% less CPU and about 103 MB (19%) more memory. **The method differs, so this is indicative only:**

- Electron: the probe's `app.getAppMetrics()` per-process CPU and working set, memory at the end of the phase, the engine inside the main process (131 MB). Tauri: `Get-Process` totals, with the engine as a separate Node process (about 78 MB).
- The Tauri window was not 1280×760: I wrote a saved size of 1600×950 pixels in its config, but the shell's own report said 1124×1538 pixels (x 1308, y 0), taller and narrower, about 14% more pixels. It was not kept on top without focus like the harness's window, and whether it was partly covered was not checked: a covered window may draw less, so the CPU figure may be low for that reason.
- Draws per second, loops and SSE were not measured in Tauri (no probes). The sampling windows are not aligned to the same moment of the demo.
- Run 2's process tree picked up two unrelated HP helper processes (`HPStatusAlerts` 8 MB, `hpwuschd2` 1 MB) through a stale parent id, and the cleanup of that run stopped them. Their 9 MB is inside run 2's 651.5 MB; the median is not affected.

## Proposal for `docs/plans/perf-reference.json` (`local` profile)

Busy medians of this check (same scenario, machine and 240 Hz, 3 runs). Replace `measures`:

```json
"measures": {
  "cpuTotalPct": 47.67,
  "cpuRendererGpuPct": 45.71,
  "wsTotalMB": 534.5,
  "wsRendererMB": 183.7,
  "sseKBps": 8.43,
  "eldP99Ms": 23.09
}
```

And in `about`, replace the source sentence with: "From the P7 final check (commit cbc7db9, 2026-11-30, 3 runs, median, mains, 240 Hz): .review/2.16-perf/p7/final/perf-20261130-143913.json (git-ignored). Busy CPU follows the display rate (47.7% at 240 Hz)." The CPU numbers are higher than the P4 checkpoint 2 (42.0 and 40.13) because the plan itself notes that busy CPU is 42–50% depending on the display rate; the +50% rule and the floors are unchanged.

## Not done

Soak (postponed by Max), `npm test`, three minutes of demo by eye, English UI check (not part of this assignment), the engine-only run, Tauri on battery.
