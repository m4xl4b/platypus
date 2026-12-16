# Anatomy of the transcripts (2.19, C0)

What the parcel module (`src/core/parcel/`) relies on in Claude Code and Cowork transcripts. **Field names, types and counts only, never values.** Every case has a synthetic fixture in `scripts/fixtures/parcel/` (regenerate with `node scripts/fixtures/parcel/make.js`).

Status: **checked on real sessions** (2026-12-03, with Max's permission for C0, structure only). Three sessions were examined:

| Name | What | Claude Code version | `entrypoint` |
|---|---|---|---|
| SUB | a session with 12 subagents and 2 compactions, 410 calls | 2.1.334 | `claude-desktop` |
| COMP | a session with 1 compaction, 304 calls | 2.1.317 and 2.1.321 | `claude-desktop` |
| COW | a local Cowork session, 116 calls | 2.1.217 | `local-agent` |

A fourth, larger session was opened only to read the structure of its one fork subagent.

Where the old draft guessed wrong, this text says what the real sessions showed. Rule of thumb: **2.1.3xx sessions record much more than 2.1.2xx ones**, and the parser handles both.

## Files

| What | Where |
|---|---|
| Session | `<config>/projects/<project>/<session>.jsonl` |
| Subagent | `<config>/projects/<project>/<session>/subagents/agent-<id>.jsonl` and `agent-<id>.meta.json` |
| Workflow agent | `<session>/subagents/workflows/<runId>/agent-<id>.jsonl` (+ `.meta.json`), `journal.jsonl` |
| Local Cowork session | `<root>/local-agent-mode-sessions/<account>/<org>/local_<uuid>/.claude/projects/<project>/<cliSessionId>.jsonl` (same line format; see `cowork-structure.md`) |

`agent-<id>.meta.json`: `agentType` string, `description` string, `toolUseId` string (the parent's Agent `tool_use.id`), `parentAgentId` string, `name` string, `teamName` string, `workflowPhase` string, `requestShape` string, `finished` boolean; a fork also has **`isFork` boolean**, `isBuiltIn` boolean, `spawnDepth` number, `requestNonInteractive` boolean, `model` string.

## Lines

Common: `type` string, `uuid` string, `parentUuid` string | null, `timestamp` ISO string, `sessionId` string, `cwd` string, `version` string, `gitBranch` string, `isSidechain` boolean, `userType` string, `entrypoint` string, `slug` string.

| `type` | Fields the parcel reads | Sent to the model |
|---|---|---|
| `user` | `message.role`, `message.content` (string or blocks), `isMeta` boolean, `isCompactSummary` boolean, `isVisibleInTranscriptOnly` boolean, `toolUseResult` object or array or string | yes (the compact summary too, as the start of the new context) |
| `assistant` | `message.id` string, `requestId` string, `message.model` string, `message.content` (one block per line), `message.stop_reason`, `message.usage`, `isApiErrorMessage` boolean | yes, as history in later calls |
| `attachment` | `attachment.type` string, **`rendered` array of `{ content }` and `renderedRole` string (`system` or `user`)** in 2.1.3xx; `attachment.content`, `attachment.prompt` in older versions | in 2.1.3xx: **only when `rendered` is present**, with that text (below) |
| `system` | `subtype` string; `compact_boundary` has `compactMetadata` (below), `parentUuid` null and `logicalParentUuid` string | no (the boundary only cuts the chain) |
| `fork-context-ref` | `agentId`, `parentSessionId`, `parentLastUuid` strings, `contextLength` number | no: the first line of a fork's transcript |
| `api-request-shape` | `shapeHash` string, `shape.system` array of `{ type, text }`, `shape.tools` array of `{ name, description, input_schema, eager_input_streaming }` | it *is* the fixed part as sent; since 2.19.6 the parcel splits it into system blocks, sections and tools (`defer_loading` tools apart, a tool with `type` is a server tool) |
| `api-request`, `api-request-blob` | — (one `api-request` per call: `id`, `base`, `keep`, `tail` array of hashes, `shapeHash`, `params`, `cacheControl`; one blob per distinct message: `hash`, `message.role`, `message.content`) | they record the wire request; read since 2.19.1 (see the end) |
| `summary`, `ai-title`, `custom-title`, `agent-name`, `last-prompt`, `cost-state`, `file-history-snapshot`, `file-history-delta`, `queue-operation`, `mode`, `pr-link`, `tools-used`, `atis-latch` | — | no |

The `system` lines with `subtype` `stop_hook_summary` (`hookCount`, `hookInfos`, `hookErrors`, `hookAdditionalContext` array, `preventedContinuation`, `stopReason`) and `informational` are not part of what the parcel counts.

Content blocks:
- assistant: `thinking` (`thinking` string, **empty in all three sessions**, `signature` string), `redacted_thinking` (`data` string), `text` (`text`), `tool_use` (`id`, `name`, `input` object, `caller` object);
- user: `text`, `tool_result` (`tool_use_id`, `content` string or blocks of `text`, `image`, `tool_reference`, `is_error` boolean), `image` and `document` (`source.type`, `source.media_type`, `source.data`).

## One call, several lines

One API call = one assistant `message.id`. Each content block is on its own line with the same `message.id` and `requestId`, and **the same `usage` repeated**. Confirmed: in all three sessions every multi-line call had one `requestId` and an identical `usage` on every line; `output_tokens` never grew (the parcel still takes the largest). A line whose model is `<synthetic>` (`isApiErrorMessage`) is not a call.

`usage`: `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens` numbers; `cache_creation` object (`ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens`); `service_tier` string; `server_tool_use` object (`web_search_requests`, `web_fetch_requests`); `inference_geo` string; `iterations` array; `speed` string; `fallback_credit` null; and in 2.1.3xx **`output_tokens_details.thinking_tokens` number**, the measured thinking of the call. The total input of a call is `input_tokens + cache_creation_input_tokens + cache_read_input_tokens`.

## What a call receives

The chain of lines from the call's first line back through `parentUuid`, up to the start or the last `compact_boundary`. A rewound conversation keeps both branches in the file; only the branch the call belongs to counts. Lines without `uuid` fall back to file order.

Not in the conversation, so part of the **fixed** part (derived): the system prompt and the tool descriptions. In 2.1.3xx the `api-request-shape` line records them: 32k–40k characters of system prompt and 134k–148k of tools (54–58 tools). Against the derived fixed part (54k–60k tokens) that is **about 3 characters per token**; the ratios calibrated on the conversation do not carry over to tool schemas, so the parcel keeps the derived number and the character count only as a check.

`attachment.type` and category. In 2.1.3xx the line itself says whether it was sent: `rendered` present means sent, with the `rendered` text; absent means it stays in the transcript. Older versions (Cowork 2.1.217) have no `rendered`, and the list decides.

| `attachment.type` | Sent (2.1.3xx, `renderedRole`) | Category |
|---|---|---|
| `hook_additional_context`, `hook_blocking_error`, `hook_stopped_continuation` | yes (`system`) | `hook-context` (`platypus` when the text starts with `Platypus`) |
| `nested_memory`, `memory`, **`instructions`** (the CLAUDE.md files) | yes (`user`) | `memory`: measured from the transcript, so the "probable" memory is no longer taken out of the fixed part |
| `queued_command` | yes (`system`) | `your-prompt`; `reminders` when it is a subagent's `<task-notification>` |
| `skill_listing`, `agent_listing_delta`, `deferred_tools_delta`, `mcp_instructions_delta` | yes (`system`) | `fixed` (listings) |
| `environment`, `model`, `date`, `auto_mode`, `silent_turn_reminder`, `edited_text_file`, `compact_file_reference`, `task_status`, `file`, `session_context`, `remote_session_change`, `task_reminder` | yes (`system`, or `user` for `file`, `session_context`, `remote_session_change`) | `reminders` |
| `async_hook_response`, `deferred_tools_record`, `prompt_snapshot`, `thinking_drop`, `credential_org`, `hook_non_blocking_error`, `hook_success`, … | **no** (never `rendered`) | not sent |

The record-only lines are many and large (in SUB: 666 `async_hook_response`, 602 `hook_non_blocking_error`, 210 `deferred_tools_record`); before C0 the parser counted most of them as reminders, which is why the reminders share was 25–28% and is now 5–7%.

## Thinking of earlier turns

The thinking text is empty and the size is in `usage.output_tokens_details.thinking_tokens` (2.1.3xx), so the output split is now **measured**: thinking from the API, the rest divided between text and tool calls. In 2.1.217 the field is missing and the parser keeps the old estimate (output minus text and tool calls).

Whether earlier thinking travels again is still settled from the numbers (two hypotheses at each new prompt); on all three sessions the answer is **sent**, now with clear evidence (median difference with "sent" 4–438 tokens against 813–9477 with "stripped", over 10–46 prompts). The `thinking_drop` attachment (fields `thinkingBlocksSent`, `thinkingTurnsSent`, `newlyDropped.reasonCounts`) is direct evidence that thinking normally travels: Claude Code drops it only on a prefix mismatch. The parser records how many it saw.

## Tool results until a compaction

They stay in the chain, so they travel in every later call until a compaction cuts the chain (the rent of C4). Confirmed by the measured differences, which match the new blocks of each call (median estimate error 10–16% after calibration).

A compaction does not throw everything away: `compactMetadata` has `trigger` string, `preTokens`, `postTokens`, `cumulativeDroppedTokens`, `durationMs` numbers, `preCompactDiscoveredTools` array, **`preservedSegment` (`headUuid`, `anchorUuid`, `tailUuid`) and `preservedMessages` (`anchorUuid`, `uuids` array, `allUuids` array)**, and sometimes `precomputed` boolean, `runningTurnSends`, `runningTurnPrompt`, `preCompactOrganizations`. The anchor is the summary line; the preserved lines (6–8 here: assistant, user, attachment and system lines) stay **before** the boundary in the file but are sent **after** the summary, in their order. Every `uuids` entry was in the file; `allUuids` also lists some that are not, so the parser uses `uuids`. The summary's `parentUuid` is not the boundary, but its chain reaches it.

## Subagents and forks

- The parent's `tool_use` named `Agent` (or `Task`): `input.description`, `input.prompt`, `input.subagent_type` strings.
- The link: `agent-<id>.meta.json` `toolUseId` = the `tool_use.id`; the parent's `tool_result` line has `toolUseResult.agentId` string and `toolUseResult.status` string.
- What comes back: the `tool_result` content (text blocks) — **but not for subagents in the background**. In SUB all 12 subagents were asynchronous: `toolUseResult.isAsync` true, and the `tool_result` is only a receipt. The real answer arrives later as a `<task-notification>` (tags `task-id`, `tool-use-id`, `status`, `summary`, `result`, `usage`, `output-file`), in a `queued_command` attachment (`origin.kind` `task-notification`) or a user string. The mail uses it as the letter that comes back.
- A **fork** does not copy the parent's lines: its transcript starts with a `fork-context-ref` line (`parentLastUuid` points to the parent's last line, here an attachment), then **one** copied assistant line with a new `uuid`, then its own lines; the meta has `isFork: true`. Its first call starts with almost all the parent's context in the cache (99% read from the cache in the fork examined). The parcel takes the fork's fixed part from the parent and counts the rest of the first call, minus what the fork's own file shows, as **inherited** history (derived): 87% of the first call in the fork examined. `contextLength` is not a count of lines; its meaning is unknown and the parser does not use it.

## The numbers before and after C0

Estimate error (mean relative error of the estimate against the measured differences, leave-one-out after calibration), on the same three sessions:

| | SUB | COMP | COW |
|---|---|---|---|
| Error before calibration, before → after C0 | 69% → 36% | 90% → 42% | 48% → 49% |
| Error after calibration, before → after C0 | 49% → 17% | 51% → 25% | 23% → 23% |
| Median error after calibration, after C0 | 10% | 16% | 16% |
| Characters per token, English text, after C0 | 2.35 (was at the 7.2 clamp) | 2.20 | 2.27 |
| Reminders share, before → after C0 | 25% → 6.6% | 28% → 5.5% | 2.9% → 2.9% |
| Sum of the parts against the measured total (p10 / median / p90), after C0 | −3.9% / +0.3% / +4.9% | −3.1% / −2.0% / −0.3% | — |

COW (2.1.217) has none of the new fields, so it changes little: the gain there came from the calibration of C10, not from C0.

The mail of SUB: 12 letters, 12 answers, all 12 asynchronous; the ratio between what a subagent read (each block once) and what came back went from a meaningless median of 26 643 (the sum of all the subagent's calls against the receipt) to **139** (32 to 543).

## Still open

1. Platypus's own hook context: none of the three sessions had it (no hooks installed there), so where it lands is confirmed only on synthetic data.
2. The `api-request` / `api-request-blob` lines of 2.1.3xx record the wire request itself (each call: a `base` request, how many of its messages it `keep`s, and a `tail` of message hashes). With them the parcel could read what was sent exactly instead of inferring it from the chain. A follow-up, not 2.19: about half the `tail` hashes are not among the blobs of the same file, and the format is undocumented.
3. `stop_hook_summary.hookAdditionalContext`: whether it is sent.

## The wire request (2.19.1, K5–K7)

Read by `src/core/parcel/wire.js`. **Hypothesis, checked on synthetic transcripts only** (the fixtures are built from the same hypothesis; confirming it on real 2.1.3xx transcripts needs the owner's permission):

- the messages of a call are those of its `base` request cut at `keep`, followed by the blobs of `tail`; `base` null starts from nothing;
- a request belongs to the call whose `requestId` or `message.id` equals its `id`, otherwise to the next call after it in the file; on a retry the last request wins;
- tail hashes missing from the file are looked for in the parent session (subagents, forks via `parentSessionId`), sibling subagents, then other sessions of the project; a call whose messages cannot all be found keeps the 2.19 estimate.

### How far off the 2.19 split is (K7, synthetic)

56 calls of ordinary sessions; error per category and call = (2.19 − exact) / exact, categories under 50 exact tokens left out; the exact side is scaled to the measured total.

| Category | Mean error | Median error | Bias (2.19 vs exact) |
|---|---|---|---|
| fixed part | 0.2% | 0.2% | +0.1% |
| tool results | 0.7% | 0.1% | +0.1% |
| tool calls | 15.0% | 14.6% | −15.0% |
| Platypus context | 35.9% | 35.8% | −35.9% |
| compaction summary | 3.9% | 1.4% | −3.9% |

- **Tool calls:** not the data. The two paths count a block's envelope differently (the exact reader adds 4 tokens per `tool_use` block, 2.19 none on earlier turns' tool calls); with the overhead at 0 the error drops to 2%. Which rule is right needs real transcripts; both paths should then use the same one.
- **Platypus context:** an artefact of the synthetic builder, which wraps attachments in a reminder header of about 20 tokens.
- **Forks and resumed sessions:** 2.19 books the inherited context (8.3k tokens in the fixtures) as one lump; the exact split puts it into its real categories. This is the main gain. Only 2–4 samples per category: anecdotal.
- No 2.19 default is changed on synthetic data.

### Checked on real sessions (2.19.1, with the owner's permission; counts only)

Two finished 2.1.3xx sessions with subagents (822 and 971 calls):

- `api-request-blob.hash` is the sha256 of the sorted-keys JSON of `{ role, content }` (text content as one text block). A blob is written only for a message the transcript does not already hold: every other tail hash is a user line, an assistant message merged by `message.id`, or a run of consecutive user lines between two assistant messages merged into one message (attachments left out). With these rules every tail hash resolved.
- `base` is an earlier request and `keep` its length; no `base` means from scratch (`keep` 0). The request `id` is a UUID with no link to the call: requests follow calls in order. `cacheControl` is a list of `{ path, value }` (system blocks, and the last block of the last message; `ttl` 1 h or absent).
- All calls of both sessions read exactly; the exact text explains the measured total to within 1–2% (median).
- Attachments with `renderedRole` user travel inside the sent messages. Those with `renderedRole` system (environment, date, model, listings of tools, skills and agents, edited files, turn reminders, hook context) were noted here as not in the recorded request: that was wrong, see the 2.19.6 section below.

How far off the 2.19 split is, on those sessions (S1 = 822 calls, S2 = 971; error per call and category = (2.19 − exact) / exact, categories under 50 exact tokens left out):

| Category | S1 median abs | S1 bias | S2 median abs | S2 bias |
|---|---|---|---|---|
| fixed part | 37% | +36% | 13% | +15% |
| memory | 4% | −5% | 3% | +6% |
| your prompt | 7% | −34% | 4% | −5% |
| system reminders | 69% | +93% | 77% | +176% |
| tool calls | 6% | 0% | 19% | +22% |
| tool results | 3% | −5% | 10% | −12% |
| earlier replies | 5% | 0% | 9% | +15% |
| summary | 6% | −8% | 3% | −4% |
| hook context | 1149% | +827% | 100% | −91% |

- Memory, tool results, summary and, in S1, tool calls and earlier replies agree within a few percent.
- The fixed part and the reminders are systematically higher in 2.19, which counts the system-role attachments as sent. Treating them as not sent barely moves the fixed share (30.5% → 29.7% in S1, against 22.3% exact), because the fixed part is derived by difference and absorbs them, and it makes the reminders worse; the exact fixed part is itself characters divided by 3. So the 2.19 rules were not changed.
- Your prompt, the parcel's headline number: in S1 2.19 books on average 34% less than was sent, with a median error of 7%, so a minority of calls are far off; in S2 −5%.
- Hook context is unreliable in both readings: +827% in S1, −91% in S2 (the exact side depends on fingerprints, and a head or tail match books a whole block).
- Open: S2's tool calls and earlier replies (+22%, +15%; 0% in S1) are not explained.

## The fixed part, opened (2.19.6, F0)

Structure-only check of the five most recent sessions of all projects, with the owner's OK on 2026-12-07 (types, counts, lengths, system prompt section titles, built-in tool names, MCP server names; nothing in the repository).

- **System-role attachments are sent, as one message.** The first `system`-role message of a request bundles them, joined by a blank line, with no `<system-reminder>` wrapper: environment, model, `deferred_tools_delta`, `agent_listing_delta`, `mcp_instructions_delta`, `skill_listing` (about 30k characters), auto mode, date; sometimes a hook's context comes first. Its blob is in the requests' tails. 2.19.1 categorised the bundle by its head, so about 50k characters of listings went to reminders or hook context; 2.19.6 cuts it at the attachments' heads.
- **`shape.system` is 3 blocks:** about 94 characters with no title; 1.6–2.7k (`# Harness`); 9–35k (`# Session-specific guidance`, `# Memory`, `# Environment`, `# Context management`, and the desktop app's sections).
- **`shape.tools`:** 53–65 tools, 127–137k characters; built-in tools about two thirds (`Artifact` alone 33–37k). A tool may carry `defer_loading: true` (its schema travels only once loaded, in the ToolSearch result) and a server tool carries `type` and a few characters.
- **Shapes change 2–52 times per session.** Every tool added mid-session was deferred (1,401 of 1,401 in two sessions): the cache write is then 0.5–3k tokens, because only the appended names change. Removing a tool that is not deferred, or changing a system block, rewrites the cache (for example `Artifact` removed: 61k written against 34k read).
- **Characters per token of the shape** against the derived fixed part: about 3, the `FIXED_CPT` already used.

## Who approved what (2.20, P0)

Structure-only check of the five most recent main transcripts and their 69 subagent transcripts (Claude Code in the desktop app), with the owner's OK on 2026-12-07: names, types, counts and label values only. Read by `src/core/ledger.js` for the session report.

User lines that carry a tool result:
- `permissionDecision` object: `decision` (`accept`, `reject`), `source` (`config`, `user_temporary`, `user_permanent`, `hook`), `reasonType` (`rule`, `classifier`, `mode`, `hook`, `safetyCheck`, `subcommandResults`, `other`), `ruleSource` (`cliArg`, `mcpServerPolicy`), `grantScope` (`once`, `session`), `reasonCode` string, `classifierCategory` string (for example `destructive_or_unwanted_actions`, `git_destructive`, `unauthorized_access`, `pii_data_handling`, `merge_without_review`, `code_from_external`), `circuitBreaker` string (`dangerousRemoval`). In subagent transcripts too.
- `toolDenialKind` string: `user-rejected`, `permission-rule`, `automode-blocked`, `automode-unavailable`. The result then starts with a fixed text ("Permission for this action was denied by…", "The user doesn't want to proceed with…") and has `is_error` true; `toolUseResult` is a string such as "User rejected tool use".
- `mcpCallNotReadOnly` string (`declared`, `no_hint`), `sandboxed` boolean, `toolResultScreened` boolean, `toolResultFileRefusal` object (`reason`: `not_read`, `changed_since_read`, `text_not_found`, `path_not_found`), `toolResultRemedy` object, `serverClassifierContext` object (`request` string; `context.git_state` with `cwd`, `root`, `branch`, `default_branch`, `status`, `visibility`, `error`; `context.live_cwd`, `context.platform`).

Every user line (main transcript only): `permissionMode` string (only `auto` seen), `turnOrigin` string (`human`, `peer`, `task_notification`, `scheduled`, `auto_continuation`, `host_synthetic`, `sdk`), `promptSource` string (`sdk`, `system`), `origin` object (`kind`: `human`, `peer`, `task-notification`), `interruptedByShutdown` boolean, and more (`promptId`, `sentAtMs`, `turnPromptId`, `turnPosition`, `clientPlatform`, …) not read.

Other lines:
- `mode`: `mode` string (always `normal`; it is not the permission mode), `sessionId`.
- `file-history-snapshot`: `messageId`, `isSnapshotUpdate` boolean, `snapshot` (`messageId`, `timestamp`, `trackedFileBackups`: per file `backupFileName` string or null, `version` number, `backupTime` string, `realParentDir` string).
- `file-history-delta`: `messageId`, `snapshotMessageId`, `trackingPath` string, `backup` (as above), `timestamp`.
- `denial-counts`: `consecutive` number, `total` number, `sessionId`; no timestamp.
- Compactions: `compactMetadata.trigger` `auto` or `manual`.
- `AskUserQuestion`: input `questions`; `toolUseResult` `questions` and `answers`.
- Not seen yet: `ExitPlanMode`, permission modes other than `auto`, workflow journals.
- Other line types present, not read: `relocated`, `frame-link`, `bridge-session`, `isolation-latch`, `artifact-comment-monitor`, `artifact-autoreact-ledger`.
