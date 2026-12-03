# Anatomy of the transcripts (2.19, C0)

What the parcel module (`src/core/parcel/`) relies on in Claude Code and Cowork transcripts. **Field names and types only, never values.** Every case has a synthetic fixture in `scripts/fixtures/parcel/` (regenerate with `node scripts/fixtures/parcel/make.js`).

Status: **draft from the code and the existing fixtures** (2026-12-03). The parts marked *to confirm* wait for C0's look at the structure of real sessions, with Max's permission.

## Files

| What | Where |
|---|---|
| Session | `<config>/projects/<project>/<session>.jsonl` |
| Subagent | `<config>/projects/<project>/<session>/subagents/agent-<id>.jsonl` and `agent-<id>.meta.json` |
| Workflow agent | `<session>/subagents/workflows/<runId>/agent-<id>.jsonl` (+ `.meta.json`), `journal.jsonl` |
| Local Cowork session | `<root>/local-agent-mode-sessions/<account>/<org>/local_<uuid>/.claude/projects/<project>/<cliSessionId>.jsonl` (same line format; see `cowork-structure.md`) |

`agent-<id>.meta.json`: `agentType` string, `description` string, `toolUseId` string (the parent's Agent `tool_use.id`), `parentAgentId` string, `name` string, `teamName` string, `workflowPhase` string, `requestShape` string, `finished` boolean.

## Lines

Common: `type` string, `uuid` string, `parentUuid` string | null, `timestamp` ISO string, `sessionId` string, `cwd` string, `version` string, `gitBranch` string, `isSidechain` boolean, `userType` string, `entrypoint` string.

| `type` | Fields the parcel reads | Sent to the model |
|---|---|---|
| `user` | `message.role`, `message.content` (string or blocks), `isMeta` boolean, `isCompactSummary` boolean, `isVisibleInTranscriptOnly` boolean, `toolUseResult` object | yes (the compact summary too, as the start of the new context) |
| `assistant` | `message.id` string, `requestId` string, `message.model` string, `message.content` (one block per line), `message.stop_reason`, `message.usage`, `isApiErrorMessage` boolean | yes, as history in later calls |
| `attachment` | `attachment.type` string, `attachment.content` (string, array of strings, or object), `attachment.prompt` string (queued command), `attachment.hookName` string | depends on `attachment.type` (below) |
| `system` | `subtype` string; `compact_boundary` has `compactMetadata.trigger` string and `compactMetadata.preTokens` number, and `parentUuid` null | no (the boundary only cuts the chain) |
| `summary`, `ai-title`, `custom-title`, `cost-state`, `file-history-snapshot`, `queue-operation` | — | no |

Content blocks:
- assistant: `thinking` (`thinking` string, may be empty when the display is omitted, `signature` string), `redacted_thinking` (`data` string), `text` (`text`), `tool_use` (`id`, `name`, `input` object);
- user: `text`, `tool_result` (`tool_use_id`, `content` string or blocks, `is_error` boolean), `image` and `document` (`source.type`, `source.media_type`, `source.data`).

## One call, several lines

One API call = one assistant `message.id`. Each content block is on its own line with the same `message.id` and `requestId`, and **the same `usage` repeated**; `output_tokens` may grow from line to line, so the parcel takes the largest. A line whose model is `<synthetic>` (`isApiErrorMessage`) is not a call.

`usage`: `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens` numbers; `cache_creation` object (`ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens`); `service_tier` string; *to confirm: other fields.* The total input of a call is `input_tokens + cache_creation_input_tokens + cache_read_input_tokens`.

## What a call receives

The chain of lines from the call's first line back through `parentUuid`, up to the start or the last `compact_boundary`. A rewound conversation keeps both branches in the file; only the branch the call belongs to counts. Lines without `uuid` fall back to file order.

Not in the transcript, so part of the **fixed** part (derived): the system prompt, the tool descriptions, and the memory files loaded at the start (the parcel estimates the memory from `CLAUDE.md`, `CLAUDE.local.md` and `.claude/CLAUDE.md` of the project and `~/.claude/CLAUDE.md`, marked "probable"). Reminders that Claude Code adds and does not save show up as an unexplained remainder, counted in `reminders` (derived).

`attachment.type` and category:

| `attachment.type` | Category |
|---|---|
| `hook_additional_context`, `hook_blocking_error`, `hook_stopped_continuation` | `hook-context` (`platypus` when the text starts with `Platypus`) |
| `nested_memory`, `memory` | `memory` |
| `queued_command` | `your-prompt` |
| `skill_listing`, `agent_listing_delta`, `deferred_tools_delta`, `mcp_instructions_delta` | `fixed` (listings) |
| `hook_success`, `hook_non_blocking_error`, `hook_cancelled`, … | not sent (*to confirm*) |
| any other | `reminders` |

## Thinking of earlier turns

Settled per session from the numbers: at a new prompt, the parcel compares `input(k) − input(k−1) − output(k−1)` with the new blocks under two hypotheses (earlier thinking sent again, or stripped by the API) and keeps the one that explains the data. Inside a tool loop the thinking always travels. *To confirm on real sessions with the current models.*

## Tool results until a compaction

They stay in the chain, so they travel in every later call until a compaction cuts the chain (the rent of C4). *To confirm on real sessions.*

## Subagents and forks

- The parent's `tool_use` named `Agent` (or `Task`): `input.description`, `input.prompt`, `input.subagent_type` strings.
- The link: `agent-<id>.meta.json` `toolUseId` = the `tool_use.id`; the parent's `tool_result` line has `toolUseResult.agentId` string and `toolUseResult.status` string.
- What comes back: the `tool_result` content (text blocks).
- A **fork** inherits the parent's context: in the synthetic fixtures its transcript starts with a copy of the parent's lines (same `uuid`s and `message.id`s), which the parcel does not count again. *To confirm: how a real fork transcript looks, and whether a meta field marks it.*

## Questions still open for the real sessions

1. Which `attachment.type` values exist, which are sent, and with which text.
2. Whether Platypus's own hook context is saved, and where.
3. Thinking blocks: full, summary or empty, and whether earlier ones are sent again.
4. Forks against fresh subagents.
5. Other `usage` fields.
6. The Claude Code and Cowork app versions of the sessions examined.
