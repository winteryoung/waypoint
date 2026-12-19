# waypoint workflow design

> Records design constraints that stay stable across tasks. The concrete gate decisions and copy live in `global/workflow/status.ts`, `global/workflow/close.ts`, the split modules `global/workflow/commands.ts`, `global/workflow/tasks.ts`, `global/host/message-tool.ts`, `global/host/hooks.ts`, and `global/prompts/`; this document does not restate implementation details. Option values are documented in `docs/options.md`.

## States and commands

| Status | How it is entered | Next step |
|---|---|---|
| Discussing | `/plan-start` creates the task | `/plan-review` |
| Plan review | `/plan-review` starts it, including a re-review that moves back from `Plan approved` | After passing, the plugin writes it back from `plan-review.result`, or rerun |
| Plan approved | Written by a `pass` in `plan-review.result` | `/code`, or `/plan-review` to re-open review and write `Plan review` back |
| Implementing | `/code` starts it and enters implementation review automatically after the coding session reports `ok`; with `--no-review` the report is refused and the status stays `Implementing` | `/code-review` |
| Implementation review | `/code-review` starts it, or the plugin advances it after an automatic review receives an `ok` report | After passing, the plugin writes it back from `code-review.result`, or rerun |
| Implementation approved | Written by a `pass` in `code-review.result` | `/plan-close`; or make a small change directly and run `/code-review` to re-open implementation review |

Migration: `/plan-review` and `/code-review` no longer accept `--fast`; run them directly. `/code --auto-fast-review` is removed, and `/code --auto-review` is removed because auto review is now the default; use `/code --no-review` to disable it.

## Write gate boundary

Before implementation, the gate covers only paths inside the session workspace: this task's plan and memory and the workspace-root `docs/backlog.md` stay writable, any other workspace path is rejected, and paths outside the workspace are not gated. Subagent sessions and sessions without an activation marker are not gated.

## Review baseline

The plan's `> Review baseline:` line names the commit a review starts from. `/plan-start` writes `HEAD` at creation, and `unavailable` when there is no commit. `/code` checks the line before changing the status: a resolvable commit is kept; a missing or unresolvable line is rewritten to `HEAD` when the repository has one. With no `HEAD` the baseline is empty: `/code` keeps it and continues, and the review reads the worktree as newly added (an empty-tree diff plus the untracked files), or every file when the directory is not a repository at all. The plugin never runs a git write command itself.

## Compaction before handoff

Every phase handoff compacts the session before sending it, with exceptions; which handoffs compact, why the others keep their session, and the marker and failure mechanics are defined in `docs/compaction.md`, §1.

## Task restarts

`/plan-close` deletes the plan and memory files, so starting the same task name again creates fresh files from the template. `/plan-start` never overwrites existing plan or memory files: an existing task is loaded as it is. There is no reset or rollback command, delta table or snapshot. Every round still walks the six states in order.

## Tool declaration files

`waypoint_message` is the channel by which an agent hands structured small results to a plugin handler, or forwards them to the parent session.

`global/prompts/message-tool-description.md` is the tool description, and `global/message-tool-schema.json` is the input schema; plugin `setup` reads both, fills the placeholders, and registers them.
