# Features of a session, per layer (2.21, K0)

The list of what the 2.21 fingerprint (`src/core/compare/`) extracts from a session, for each of the four layers of `2.21-session-comparison.md` and for the outcomes. For each feature: how it is computed, where it comes from, its **label** and the **form** in which it may be kept.

Status: **confirmed by Max on 2026-12-10**, with the six decisions at the end as proposed. Written by the lead from the `transcript-scout` catalogue and the `privacy-reviewer` table (2026-12-10, notes under `.review/2.21/`, not committed), checked by the `verifier`, whose corrections (CMP-CATALOGUE-1 to 5 in `2.21-compare-findings.md`) are applied.

## Sources and versions

- **Installed Claude Code** on Max's machine on 2026-12-10 (folder names only, nothing run): the desktop app's bundle `2.1.335` (a `2.1.341` folder was created that day, still empty); the standalone CLI `2.1.327`, `2.1.335`, `2.1.336`.
- **Transcript fields** come from `transcript-anatomy.md`: checked on real 2.1.317–2.1.334 desktop sessions and one 2.1.217 Cowork session (2.19 C0, 2.19.1, 2.19.6 F0, 2.20 P0), structure only. The versions of the 2026-12-07 sessions (F0, P0) were not recorded, so whether any field was seen on 2.1.335 or later is not known. "2.1.3xx" below means what those sessions showed; older versions lack many fields and the extractor says `null` for them.
- **Synthetic fixtures** that already cover part of it: `scripts/fixtures/parcel/` (usage, compactions, forks, a team with three subagents, `queued_command`, `instructions`, hook context, wire lines, `thinking_tokens`), `src/core/ledger-synth.js` (the only one with `permissionDecision`, `toolDenialKind`, `turnOrigin`, `permissionMode`, `file-history-*`, an interruption), `scripts/fixtures/cowork-win/`. **No fixture file covers** `AskUserQuestion`, `Skill`, `stop_hook_summary`, the listings (`skill_listing`, `agent_listing_delta`, `mcp_instructions_delta`), plan files with checkboxes, test-after-edit sequences, `isApiErrorMessage`, `/loop`, scheduled and SDK entry points; a few appear as lines written inside tests (`AskUserQuestion` in `scripts/unit-engine.js`, `isApiErrorMessage` in `scripts/unit-parcel.js`, the listings in `scripts/unit-parcel-wire.js`). K1 adds fixtures for all of them under `scripts/fixtures/compare/<layer>/`.
- **Settings and project files** (hooks, default permission mode, MCP servers, plugins, skills and agents folders, `package.json` scripts) are read at extraction time, as `hooks.js` and `ledger.readRules` already do. They describe the harness **as it is when the fingerprint is computed**, not necessarily as it was during the session: for a session that ended long before, these features are labelled estimated. In tests, only synthetic config folders.

## Labels and forms

- **Label:** **M** measured (read as is), **D** derived (computed exactly from measured data), **E** estimated (a heuristic, with its known weakness). A feature whose source is missing is `null` with a reason, never 0.
- **Form** (what the store may keep; anything else is computed and thrown away):
  - `num`: a number;
  - `flag`: a boolean;
  - `enum`: one value of a closed list written in the code;
  - `name`: a name matching `^[A-Za-z0-9_.:-]{1,60}$` (no spaces, no `@`), of an allowed kind: tool, MCP server, skill, agent type, model id, hook event, Platypus feature;
  - `path`: a path relative to the project (the guard's existing `path` type);
  - `hash`: HMAC-SHA256 with a per-installation secret, 16 hex characters (see decision 1).
- **Never kept:** the text of prompts, replies, memory files, skill and agent bodies, tool inputs and results; file paths taken from prompts or tool inputs; command lines; agent descriptions and prompts; session titles.

## Prompt

The person's instructions. Read from the main transcript's user lines that a person typed (`turnOrigin` `human`, or `origin.kind` `human`; before 2.1.3xx, a user text line that is not meta, not a compact summary and does not start with `<`). An experiment marker line (K6) is removed before every prompt feature.

| Id | Feature | How it is computed | Source | Label | Form |
|---|---|---|---|---|---|
| P1 | person's messages | count of user lines a person typed; messages typed while the agent worked (`queued_command`) counted apart | user lines, `turnOrigin`; `queued_command` attachment | M (2.1.3xx), E before | num ×2 |
| P2 | size of the first prompt | characters; tokens from the parcel (`your-prompt` of the first main call, exact when the wire lines exist) | first human prompt; `parcel/calls.js`, `parcel/wire.js` | chars M; tokens E, D with wire | num ×2 |
| P3 | structure of the first prompt | counts of headings, list items, code fences (D); file references, by a path pattern (E) | first prompt text, counted and discarded | D; file references E | num ×4 |
| P4 | constraints and acceptance criteria | count of words from a fixed Italian/English list ("must", "deve", "test", "verifica", "acceptance", …; the list is printed in the code and the docs), and a flag ≥ 1 | first prompt text | E | num, flag |
| P5 | language of the first prompt | `it` / `en` / `other` / `unknown` (below 80 characters), from the word lists of `parcel/tokens.js` | first prompt text | E | enum |
| P6 | probable corrections | person's messages after the first that open with a correction word from a fixed list ("no,", "sbagliato", "not what I asked", …); an interruption is not a correction (it is P8) | later prompts | E, shown as "probable", never alone | num |
| P7 | questions the agent asked | `AskUserQuestion` calls, and how many were answered; `ExitPlanMode` calls counted apart | `tool_use` and `toolUseResult` | M | num ×3 |
| P8 | interruptions | user lines starting `[Request interrupted`, plus `interruptedByShutdown` | user lines | M | num |
| P9 | same-task key | hash of the normalised first prompt (marker, system reminders and injected blocks removed; lower case; spaces collapsed); none when shorter than 40 characters or 8 words | first prompt | D | hash, never shown in a view or the API |
| P10 | turn origins (extra) | counts per `turnOrigin` (`human`, `peer`, `task_notification`, `scheduled`, `auto_continuation`, `host_synthetic`, `sdk`) | user lines | M (2.1.3xx) | map enum → num |

Dropped: **examples** in the prompt (they cannot be told apart from code blocks and quotations without guessing); questions detected as "a reply that ends with `?`" (too weak, and not tied to the person); the **list** of corrections (it is prompt text: only the count stays).

## Context

What the model saw. Most of it comes from the parcel (2.19), which already computes it per call.

| Id | Feature | How it is computed | Source | Label | Form |
|---|---|---|---|---|---|
| C1 | fixed part | tokens per call (mean, max) and share of the session's input, over all agents | `parcel/calls.js`: the measured total minus the estimated conversation; `api-request-shape` characters ÷ 3 as a check | E | num ×3 |
| C2 | memory files | per file the model was given: relative path inside the project, size, lines, hash of the text sent (without its header); files outside the project (home, auto-memory) as a role (`user`, `project-local`, `auto-memory`, `other`) and the hash of their path, **never their name** | `instructions` / `memory` / `nested_memory` attachments (2.1.3xx): the text sent starts with a `Contents of <absolute path>` header (as `parcel/wire.js` `MEMORY_SIG` reads it), which gives the path; the files on disk only as a fallback | M from the transcript; E from disk | path, enum, num, hash |
| C3 | skills used | `Skill` calls per skill; a skill name is kept only if it is in the set of defined or installed skills (H5), otherwise counted as `other`; the size of the skill listing | `tool_use` `Skill`; `skill_listing` attachment | M | map name → num, num |
| C4 | tool results | share of the input, and tokens per tool group (built-in tool, or `mcp:<server>` with the server name as in H3; `parcel/calls.js` `toolKey` labels it `MCP <server>`, with a space, so the key is rebuilt) | `parcel/calls.js` | E, D with wire | num, map name → num |
| C5 | rent of blocks | total rent per 100 calls and mean rent per block (tokens × calls travelled until a compaction) | `parcel/calls.js` | E | num ×2 |
| C6 | compactions | count, automatic / manual, mean tokens before, per hour of work | `compact_boundary`, `compactMetadata` | M (trigger and tokens: 2.1.3xx) | num ×4 |
| C7 | fill of the context | maximum and 90th percentile of input over the model's limit, and where the limit came from | input tokens from `usage` (M); the limit from `models.js` `contextLimit`, inferred from the model id and the largest input seen, since `[1m]` is written only in Cowork's metadata | E (D when the limit is known) | num ×2, enum |
| C8 | input by category (extra) | the parcel's twelve input shares summed over the session | `parcels` collection | E / D | num ×12 |
| C9 | thinking (extra) | share of output tokens that were thinking | `usage.output_tokens_details.thinking_tokens` | M (2.1.3xx), E before | num |
| C10 | cache (extra) | cache read rate; number of distinct request shapes and cache written right after a shape change; deferred tools loaded | `usage`, `api-request-shape`, `deferred_tools_delta` | M (2.1.3xx) | num ×4 |
| C11 | layer weights (2.21 K7) | calls (M); at the lead's first call: fixed part and memory in tokens (E), the fixed part in characters of the request shape (M, system prompt plus non-deferred tools) and per MCP server (E, characters ÷ 3, built-in tools apart, deferred tools out, names as in H3); growth of the lead's fixed part to its last call (E); over all calls of all agents: tokens carried per group (fixed, memory, tool results, the person's words — only in the lead's file, a subagent's task goes to other —, other), the measured input total, tokens produced once per block (tool results, the person's words), estimated cost per group plus output, which sums to the session's cost from prices | the parcel analysis (`parcel/calls.js`: per call `input`, `costBy`) and the lead's first `api-request-shape`; never the `parcels` collection | M / E per part | num ×5, map name → num, num ×12 |

C1's mean and max mix subagents launched and tools loaded during the session, so they are behaviour since K7 (CMP-STAT-26); the setup size of the context is C11's fixed part and memory at the lead's first call (with a 10% tolerance, and the difference split per MCP server as an accounting split with the rest shown). C11's session sums are behaviour.

Dropped: nothing. Conditional: the `Contents of <path>` header of a memory file is what `parcel/wire.js` matches and what the wire fixtures write; a real `instructions` attachment has not been looked at for it (decision 5). Without the header, the path stays `null` (matching the disk by hash fails, because the text sent includes the header). The **names of available skills** come from `.claude/skills` folders and plugins (H5); parsing them from the listing's text is not done.

## Harness

The scaffolding around the model. A hash of the whole harness and one per element (K1) make "same harness" and "what changed" cheap.

| Id | Feature | How it is computed | Source | Label | Form |
|---|---|---|---|---|---|
| H1 | model and effort per agent | per agent type (lead, each subagent type): model id and effort; a mixed session lists every model with its call count. An agent type (from the `Agent` tool's `subagent_type`) is kept only if it is a built-in type or one defined in H5, otherwise `other` | `message.model`; `effort` on the line (read by `state.js` `noteModel`, **not yet seen in a real 2.1.3xx transcript**); `agent-<id>.meta.json` `agentType`, `model`; Cowork metadata | model M; effort M where present, else `null` | map name → {name, enum} |
| H2 | permission mode | the mode on the main transcript's user lines, and how many times it changed; the default mode from the settings | `permissionMode` (2.1.3xx, only `auto` seen so far); `permissions.defaultMode` | M; settings E for old sessions | enum, num |
| H3 | MCP servers | server names (a name that fails the `name` rule becomes `server-<hash>`); per server the number of tools, how many deferred, and a hash of the sorted tool list; the number of servers configured but never loaded | `api-request-shape` tool names `mcp__<server>__<tool>` (2.1.3xx); before, only the tools used (a lower bound); configured servers from `.mcp.json` and `mcpServers` in the settings (names only, never URLs, arguments or environment) | M; E lower bound before; settings E for old sessions | map name → num ×2, hash, num |
| H4 | hooks | per hook event (closed list of Claude Code events): number of handlers configured and a hash of their sorted commands (a change shows, the command does not); whether Platypus's are there; hooks that ran, failed or stopped the agent | settings `hooks` (commands read only to hash them); `stop_hook_summary` (`hookCount`, `hookErrors`, `preventedContinuation`), hook attachments | settings E for old sessions; runtime M | map enum → num, map enum → hash, flag, num ×3 |
| H5 | skills and agents defined | names (at most 100 each, then a count), and a hash of each file | `.claude/skills/<name>/`, `.claude/agents/<name>.md` in the project and the user's config, plugins; `agent_listing_delta` size | M at extraction time, E for old sessions | [name], hash |
| H6 | test and lint available, and run | per class (`test`, `lint`, `typecheck`, `build`, `format`): available or not, and runner (`npm`, `pnpm`, `yarn`, `pytest`, `cargo`, `go`, `make`, `other`); how many times the agent ran each class | project files (`package.json` scripts, `pyproject.toml`, `Cargo.toml`, `Makefile`), read and discarded; shell `tool_use` commands matched against them and `releases.js` `isTestCommand` | available M at extraction time; ran D | flag ×5, enum, num ×5 |
| H7 | Platypus's feedback and guard | mode of each feedback feature (`off` / `shadow` / `on` / `experiment`) and the guard mode (`off` / `on` / `auto`) **while the session ran** | Platypus's settings and the `projects` collection, snapshot at session start and end | M for sessions Platypus watched; `null` otherwise | map name → enum, enum |
| H8 | Claude Code version and entry point | first line's `version` and `entrypoint` | transcript | M | name ×2 |
| H9 | plugins | names of the plugins whose skills or agents appear (`plugin:skill` names), and of the plugins enabled | transcript names; `enabledPlugins` in the settings | D from the transcript; settings M at extraction time, E for old sessions | [name] ×2 |
| H10 | permission decisions (extra) | counts by who decided (`config`, `user_temporary`, `user_permanent`, `hook`) and how (`rule`, `classifier`, `mode`, `hook`, …) | `permissionDecision` (2.1.3xx) | M | map enum → num ×2 |

Dropped: **MCP tool names** (only their count and a hash: tool lists can be long and their names can carry a company's or a person's name); **hook commands** and their names (a command line is not a name); **test and lint command lines and script names** (only the class and the runner).

## Loop

The shape of the work.

| Id | Feature | How it is computed | Source | Label | Form |
|---|---|---|---|---|---|
| L1 | kind | `cowork`, `scripted`, `scheduled`, `loop`, `interactive`, each with its certainty | Cowork: path and `entrypoint` `local-agent` (certain); scripted: `entrypoint` `sdk*`, `promptSource` `sdk` (high); scheduled: `turnOrigin` `scheduled` (medium); `/loop`: a `ScheduleWakeup` call, `auto_continuation` turns (low, **never seen in a real transcript**); interactive: the rest | M / E by kind | enum, enum (certainty) |
| L2 | autonomy | person's messages (P1) and actions (`tool_use`, main and subagents) per person's message | transcript | D | num ×2 |
| L3 | subagents | how many; how many at most at the same time (overlap of first and last timestamps); forks; teams; roles from the **agent type name** only (`verifier`, `reviewer`, `implementer`, `explore`, `other`, by a fixed pattern); agent type names kept under the same rule as H1 | `agent-<id>.meta.json`, the `Agent` tool's `subagent_type`, `toolUseResult` | count M; parallel D; role E | num ×4, map enum → num, [name] |
| L4 | plan with checkboxes | whether a Markdown file with `[ ]` / `[x]` lines was read or edited; boxes ticked during the session; boxes open at the end; whether the agent kept a todo board (`TodoWrite`, `TaskCreate`) | file tool inputs and results (path and text read and discarded) | D; "is a plan" E | flag ×2, num ×2, hash (path) |
| L5 | iterations | agent turns ended (`stop_reason` `end_turn`); fix cycles (a failed check, an edit, the check again) | assistant lines; steps as in `bottega.js` and `surprise.js` | M; cycles D | num ×2 (definition: decision 3) |
| L6 | how the session ended | `finished`, `interrupted`, `api-error`, `stopped-by-hook`, `open` (quiet, not ended) | last lines, `isApiErrorMessage`, `stop_hook_summary`, Platypus's end of session | D; `open` E | enum |
| L7 | stop conditions (extra) | times a hook stopped the agent from ending | `stop_hook_summary.preventedContinuation`, `hook_stopped_continuation` | M (2.1.3xx) | num |

Dropped: **roles from the subagents' prompts or descriptions** (text: only the agent type name is read); **`/loop` as a certain kind** (no field names it; it is estimated until a real `/loop` transcript is looked at).

## Outcomes

The same for every session; per 100 actions where it makes sense (`MIN_ACTIONS` of `experiments.js`: under 5 actions, no rates).

| Id | Feature | How it is computed | Source | Label | Form |
|---|---|---|---|---|---|
| O1 | work closed | three counters, never one "tasks done": todo items completed; commits, PRs and tags; plan boxes ticked (L4) | `TodoWrite` / `TaskUpdate`, `releases.js` `detect`, L4 | M / D | num ×3 |
| O2 | closed with evidence | after the last edit, a test run (H6 classes or `isTestCommand`) that did not fail: `yes`, `no` (red, or no test after the last edit), `no-tests` (the project has none), `no-edits` (nothing was changed) | steps; `grounding.js` `judgeClaim` does the same per turn | D; what counts as a test E | enum |
| O3 | duration and cost | wall time and active time (5-minute slots); cost from `cost-state` (M) or tokens × prices (E), with the subscription flag | `timestamp`; the `cost-state` line's `totalCostUSD` (read by `state.js` `applyCostState`, not yet in `transcript-anatomy.md`); `parcel/prices.js` | D; cost M or E | num ×3, flag, enum |
| O4 | human interventions | permissions answered by the person; refusals by kind (`user-rejected`, `permission-rule`, `automode-blocked`, `automode-unavailable`); plus P6 corrections, P7 answers, P8 interruptions, each counted once | `permissionDecision`, `toolDenialKind` (2.1.3xx); before, the fixed refusal text | M; D before | num ×5 |
| O5 | errors | failed tool results per 100 actions, and per tool group | `tool_result.is_error` | M | num, map name → num |
| O6 | loops | "insists" reactions, stuck and flaky signs | `surprise.js`, `bottega.js` (as in `sessions`) | E | num ×3 |
| O7 | surprises | count of surprising failures | `surprise.js` | E | num |
| O8 | claims without evidence | claims not grounded or contradicted, over all claims, with n | `grounding.js` | E (Italian and English patterns) | num ×2 |
| O9 | rework | files edited 3 times or more (count, max edits on one file); revert commands (`git checkout --`, `git restore`, `git reset --hard`) | file tool targets, `file-history-delta` versions, shell commands | D; reverts E | num ×3 |
| O10 | missed fears | risky actions without enough prudence | `fear.js`, `risks` collection | E | num, `null` for sessions Platypus did not watch |
| O11 | API errors (extra) | calls that ended in an API error: per 100 calls, errors and calls (since K7, extractors' version 2; COMPARE says "x of n calls" and the value per 100 only from 30 calls per side) | `isApiErrorMessage` | M | num ×3 |

O6–O8 are computed today from what Platypus watched (the `sessions` collection). For a session it did not watch, K1 runs the same functions over the transcript's steps where they are pure functions of the steps, and says `null` where they are not; K1's Journal entry lists which.

Dropped: the **0–1 surprise value** as a comparison metric (it is a design score, not a measurement: only the count stays); **"reverted by editing back"** (cannot be seen without reading the text); **which files** were reworked (only counts).

## What the privacy guard needs (for K2)

From the `privacy-reviewer` (finding CMP-PRIV-1, to be confirmed by the `verifier` in K2):
- new field types in `src/core/store/privacy.js`: `name` (`^[A-Za-z0-9_.:-]{1,60}$`), `hash` (`^[0-9a-f]{8,64}$`), `enum:a|b|c`, and a key type for maps (today a map key is checked for length only);
- lists capped by the extractor under the guard's 200 entries;
- the conformance suite tests both `reject` and `drop` with an extra text field and a map key with a space.

## Decisions for Max (confirmed as proposed, 2026-12-10)

1. **The same-task hash (P9) and the memory hashes (C2):** HMAC with a secret per installation (kept in the data folder, never in the store or an export) instead of plain sha256. Short texts cannot be guessed from the store; the price is that "same task" does not survive a reinstall or another machine, and nearly identical prompts do not match. Proposed: yes.
2. **Allowed names:** plugin names and the names of skills, agents and MCP servers from a private catalogue are kept as names (they can carry a company's name). Slash-command names are not kept (only a count). `package.json` script names are not kept (only the class). Proposed: as written.
3. **Iteration (L5):** agent turns ended, and fix cycles. Proposed: both, shown apart.
4. **Work closed (O1):** three counters, never one "tasks done". Proposed: as written.
5. **Structure-only looks at real transcripts** (later, before K1 closes, with permission typed in that session): one `/loop`, one scheduled and one `-p` session (L1); one `instructions` attachment (does it carry the path? C2); the `effort` field (H1). Without them, those features stay as labelled above.
6. **Group labels and experiment names** (K3, K6): kept only in Platypus's settings, the store keeps a generated id. Proposed: yes.

For information, outside 2.21: the 2.20 ledger already stores a plain sha256 of every prompt (`ledger.js` `promptEv`), which can be guessed for short prompts. If decision 1 is yes, the same secret could be used there in a later version.
