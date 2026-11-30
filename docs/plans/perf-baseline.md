# Platypus performance baseline

Reference numbers for the 2.16 performance plan (`docs/plans/2.16-performance.md`), measured with the harness in `scripts/perf/` (`npm run perf`). P6 compares new runs against this file; P7 replaces it with the numbers at the end of the plan.

## Conditions

- **Machine:** AMD Ryzen 9 9955HX (16 cores, 32 threads), 64 GB (63 GiB visible to the OS), Windows 11 Pro 10.0.26200, display 240 Hz at scale 1.25.
- **Software:** Electron 44.9.3 (Chromium in the app), Node 24.13.0 for the engine-only mode. Platypus 2.15.0 plus the P1 harness (commit `37ef8ad`).
- **Load on the machine:** Max was using the computer during the runs; his own Platypus was open on port 47800 and Claude desktop sessions were running.
- **Method:** 3 runs per scenario, median; seed 1; window 1280×760, on top while measuring, without focus. Each run starts from an empty data folder and a new temporary home. Memory is the working set at the end of the phase (mean of the last 3 samples, every 5 s), CPU is the % of one core over the phase.
- **Raw data:** `.review/2.16-perf/baseline/` (git-ignored): `perf-20261123-152642.*` (window scenarios), `perf-20261123-160539.*` (hidden, rerun with the minimise check; run 3 was not minimised, so the `hidden` row below was recomputed from runs 1 and 2 and differs from that file's own `.md`, made before the harness learned to leave such runs out), `perf-20261123-160200.*` (engine only).

## Window (Electron)

### Memory (MB)

| Scenario | Total working set | Main (engine) | Renderer | GPU | Other | Renderer JS heap |
|---|---|---|---|---|---|---|
| idle | 525.2 | 116.2 | 181.6 | 177.0 | 54.2 | 3.2 |
| busy | 576.5 | 128.6 | 210.2 | 181.2 | 56.0 | 7.7 |
| map | 577.2 | 127.5 | 199.3 | 193.5 | 56.3 | 7.1 |
| map / mind | 593.3 | 136.1 | 204.5 | 195.2 | 56.1 | 9.8 |
| map / ground | 597.3 | 135.3 | 206.5 | 196.0 | 56.1 | 8.8 |
| map / surp | 598.8 | 142.5 | 207.8 | 192.7 | 56.0 | 8.2 |
| mind | 595.3 | 133.0 | 208.8 | 197.3 | 56.2 | 10.8 |
| book | 579.8 | 132.5 | 202.9 | 188.3 | 56.1 | 7.1 |
| hidden | 481.0 | 126.5 | 123.0 | 175.7 | 55.9 | 3.6 |
| widget | 597.8 | 127.6 | 199.2 | 215.1 | 56.1 | 7.4 |

### CPU, frames, SSE

| Scenario | CPU total % | Main % | Renderer % | GPU % | fps | Script ms/s | SSE KB/s | SSE msg/s × KB | Event-loop delay p99 ms | First useful paint ms |
|---|---|---|---|---|---|---|---|---|---|---|
| idle | 84.0 | 1.2 | 26.0 | 56.1 | 212 | 110 | 1.5 | 0.50 × 3.0 | 25.2 | 321 |
| busy | 137.1 | 1.9 | 48.6 | 86.5 | 239 | 246 | 82.5 | 2.11 × 39.1 | 24.9 | 365 |
| map | 167.2 | 2.7 | 61.5 | 102.9 | 232 | 292 | 83.2 | 2.07 × 40.3 | 25.1 | 689 |
| map / mind | 166.1 | 3.4 | 56.0 | 106.4 | 238 | 288 | 84.5 | 2.10 × 40.3 | 25.1 | 689 |
| map / ground | 158.2 | 1.9 | 56.8 | 98.5 | 239 | 289 | 76.3 | 2.00 × 38.2 | 25.1 | 689 |
| map / surp | 143.3 | 1.8 | 51.6 | 89.8 | 239 | 250 | 77.1 | 2.07 × 37.3 | 25.2 | 689 |
| mind | 168.1 | 2.7 | 57.9 | 106.9 | 240 | 287 | 85.8 | 2.13 × 40.2 | 25.1 | 694 |
| book | 140.5 | 2.0 | 49.8 | 88.6 | 240 | 246 | 87.1 | 2.17 × 40.2 | 25.1 | 360 |
| hidden | 6.8 | 2.2 | 1.7 | 2.9 | 1 | 2 | 83.3 | 2.08 × 40.2 | 22.7 | 638 |
| widget | 79.2 | 1.9 | 34.5 | 42.7 | 234 | 219 | 82.5 | 2.05 × 40.2 | 24.2 | 700 |

## Engine only (no window)

| RSS MB | Heap MB | CPU % | SSE KB/s | SSE msg/s × KB | Event loop busy % | Event-loop delay p99 ms | /api/state KB | Ready ms |
|---|---|---|---|---|---|---|---|---|
| 83.0 | 17.3 | 1.20 | 81.7 | 2.03 × 40.2 | 1.0 | 23.7 | 39.1 | 229 |

## Soak

Postponed by Max on 2026-11-23 ("rimandiamo il soak a più tardi"). The targets measured after 10 minutes and the growth per hour come from it; until it runs they are compared with `busy` after 2 minutes, which is only an approximation.

## What the numbers say

- **The page redraws at the display rate whatever happens.** With nothing moving (`idle`) the window runs at 212 fps and uses 84% of one core (renderer 26%, GPU 56%); with the demo it is 137–168%. Only `hidden` drops to 1 fps. This is the main CPU cost.
- **The memory is not in JavaScript.** The renderer JS heap is 3–11 MB. The working set is split between the renderer process (~200 MB), the GPU process (~180–215 MB), the main process with the engine (~130 MB) and other Chromium helpers (~56 MB). Minimising frees about 80 MB of the renderer, not the GPU process.
- **SSE sends the whole state about twice per second:** 2.1 messages per second of about 40 KB each, 82–87 KB/s in every demo scenario, even when the window is hidden.
- **Already within target:** the engine's event-loop delay (p99 about 25 ms; the mean, about 16 ms, sits on the ~15.6 ms tick of the Windows timer) and the start-up (first useful paint 0.3–0.7 s from launch, including the probe's `about:blank`). Start-up falls in two groups, 0.32–0.37 s (`idle`, `busy`, `book`) and 0.69–0.70 s (`map`, `mind`, `hidden`, `widget`); the scenario's own setup runs after the first paint, so the difference is not explained yet.
- **The page never knows it is minimised:** `src/main.js` creates the window with `backgroundThrottling: false`, and `document.visibilityState` stays `visible` when minimised. Chromium still stops the animation frames, but timers and the SSE handling go on.
- **Electron's main process** holds about 45 MB more than the engine alone (128.6 against 83.0 MB).
- **Noise:** `idle` had one run at 51 fps (window drawing throttled by something else on the machine) and its median run (212 fps) is itself below 90% of the display rate; `mind` had one at 162 fps. In the first `hidden` series one run in three was not minimised; the harness now checks it and leaves such a run out of the medians, and in the rerun it happened again once (Max was using the computer). The medians are stable, but before/after comparisons in P4 need the same monitor and three runs.

## Targets, confirmed or revised

| Measure (busy demo, Electron, Windows) | Baseline | Plan target | Decision |
|---|---|---|---|
| Total working set after 10 min | 576.5 MB (`busy`, 2 min; soak pending) | −40% (≤ 346 MB) | **Revised to −12% (≤ 507 MB), provisional.** The GPU, main and helper processes are 366 MB in `busy` and still 358 MB minimised, so nothing in the data shows them shrinking. The renderer at its own target (147 MB) plus 358 MB gives 505 MB. P3 checks whether the GPU process holds the canvases (then it can shrink too) and measures the floor of an empty Electron window; the target goes up if so. |
| Renderer JS heap after 10 min | 7.7 MB | −50% | **Replaced** by "renderer process working set −30% (`busy`: 210 → ≤ 147 MB)". The JS heap is 1–2% of the total: halving it would not be visible anywhere. Minimising already brings the renderer to 123 MB, so −30% while drawing is reachable only if the canvases and their backing stores shrink. |
| Growth over a 30-minute soak | not measured (soak postponed) | < 5 MB/h after the first 5 min | Kept; checked when the soak runs. |
| CPU, window visible, nothing moving | 84% of one core (`idle`, 212 fps): renderer + GPU 82% | < 2% | **Confirmed, on renderer + GPU < 2%.** Nothing moves, so nothing needs to be drawn. The main process (1.2% here) is the engine and is measured separately. |
| CPU, window hidden or minimised | 6.8% (`hidden`, 1 fps; SSE still 83 KB/s): renderer + GPU 4.6% | about 0 (only the SSE) | **Made measurable: renderer + GPU < 1%.** The main process (2.2%) is the engine running the demo, about what it costs without a window (1.2–2%): not a cost of the window. |
| SSE traffic with the busy demo | 82.5 KB/s (2.1 messages/s × 40 KB) | < 20 KB/s | **Confirmed.** |
| Engine event-loop delay, p99 | 24.9 ms in the window, 23.7 ms engine only | < 50 ms | **Already met.** On Windows the timer tick (~15.6 ms) sets the mean; kept as a guard for P6. |
| Start-up to the first useful paint | 0.32–0.70 s from launch | not worse than today (~1 s) | **Already met; tightened to "median not above 0.8 s"** on this machine, set on the slower group (0.69–0.70 s), so about 15% headroom on a noisy machine. |

## After 2.16

The plan's final numbers (P7, 2026-11-30, same machine on mains at 240 Hz, weather off) are in [perf-final-2.16.md](perf-final-2.16.md); they are the reference from now on. The CI and local comparisons use the machine-readable copy in [perf-reference.json](perf-reference.json) (`local`: the busy medians of that run).
