# Working with agent teams in Platypus loops

This file goes in the repository as `docs/plans/team.md`. It applies to every plan that says "team": 2.16 performance, 2.17 visual review, 2.18 security review, 2.19 parcel, 2.21 session comparison, 2.22 x-ray. Each plan adds its own roles.

## Shape of the team

- **The lead** is the loop session itself.
  - It reads the plan and picks the task.
  - It splits the task into assignments and launches the team members.
  - It merges what comes back, decides, writes the code and makes the commits.
  - **Only the lead commits.**
- **Team members** are Claude Code subagents defined in `.claude/agents/<role>.md`, committed in the repository so the team is the same on every machine. The lead launches them with the Agent tool.
  - Independent assignments run in parallel, in a single message.
  - At most **5 members in parallel** per iteration.
  - If the installed Claude Code has the experimental agent-teams feature and Max has turned it on, the lead may use it instead. The rules below stay the same.
- **Reviewers, profilers and testers are read-only** on the code. They may:
  - run commands, measurements and the app;
  - write their notes under `.review/` (git-ignored).
  - They never edit tracked files.
- **An `implementer` member** may write code only when the lead hands it one finding at a time, **never two writers at once** in the same worktree. The lead reviews the diff before committing.
- **Parallel writers, only in separate worktrees.** A plan may let several writers work at the same time only when the plan says so and their work is independent (for example the extractors of 2.21). Then:
  - each writer has its own git worktree, cut from the tip of the plan's branch (the Agent tool with worktree isolation);
  - each writes only its own files, listed in the plan. A change to a shared file goes through the lead;
  - each has its own port and data folder, inside its worktree;
  - the lead brings their work into the plan's branch **one at a time**, after reviewing the diff, and runs `npm test` after each merge. The lead resolves conflicts;
  - commits inside a writer's worktree are working material. Only the lead commits on the plan's branch, and may squash a writer's commits into one.
- **Every plan has a `verifier`.** It gets the findings and **tries to refute them**:
  - re-runs the measurement;
  - reproduces the bug or the proof of concept;
  - checks that the fix really fixes, and breaks nothing else.
  - Only what the verifier confirms goes on the fix list, and a task is closed only after the verifier has accepted the fix.

## Agent definition files

Each `.claude/agents/<role>.md` has the Claude Code subagent front matter:

```markdown
---
name: <role>
description: <one line: when the lead should use this member>
tools: Read, Grep, Glob, Bash        # reviewers: no Edit/Write
model: sonnet                        # broad scanners; the verifier uses: inherit
---
<the role's instructions: what to look at, how to measure, what to return, what never to do>
```

Every role's instructions end with the shared rules:
- the finding format below;
- the isolation (port and data folder of the plan);
- the "never" list of the plan.

**A role name already in `.claude/agents/`** (for example `verifier`, `implementer`, `ux-reviewer`, `transcript-scout`) belongs to the plan that wrote it last. A new plan that uses the same role **rewrites that file** for itself: its instructions, its `.review/<plan>/` folder, its isolation and its "never" list. Plans run one at a time, and git keeps the earlier text. Never leave a role file that points to another plan's port, data folder or findings file.

## Finding format

Each member returns at most 400 words to the lead. The details go in `.review/<plan>/<role>-<date>.md`. Each finding is one block:

```
ID: <plan>-<area>-<n>        e.g. PERF-RENDER-3, UI-BOOK-7, SEC-HTTP-2
Area / where: file:line, screen, endpoint
Severity: critical | high | medium | low | info
Evidence: measurement, screenshot path, reproduction steps or PoC (local only)
Proposed fix and estimated effort: S / M / L
Status: new → confirmed | rejected (by the verifier) → fixed → verified | accepted (with a reason)
```

The lead keeps the **consolidated register** in the plan's findings file, which is committed:
- duplicates merged;
- sorted by severity and gain;
- with the status kept up to date.

## Cost and focus

- **Time-box:** a review assignment covers one area, not "the whole app".
- **Models:** `sonnet` for wide scans, the stronger model (`inherit`) for the verifier and for difficult fixes.
- **Repeated reviews:** if a member returns nothing new twice in a row on the same area, that area is closed. Write it in the Journal.
- **Office open:** Platypus itself shows the team in the office while it works. If the office is open on Max's real port, that is fine: the members still use the plan's port and data folder for their own runs.
