# waypoint workflow design

> Records design constraints that stay stable across tasks. The concrete gate decisions and copy live in `global/status.ts`, `global/close.ts`, the split modules `global/commands.ts`, `global/tasks.ts`, `global/message-tool.ts`, `global/hooks.ts`, and `global/prompts/`; this document does not restate implementation details.

## States and commands

| Status | How it is entered | Next step |
|---|---|---|
| Discussing | `/plan-start` creates the task | `/plan-review` |
| Plan review | `/plan-review` or `/plan-review --fast` starts it, including a re-review that moves back from `Plan approved` | After passing, the plugin writes it back from `plan-review.result`, or rerun |
| Plan approved | Written by a `pass` in `plan-review.result` | `/code`, or `/plan-review` to re-open review and write `Plan review` back |
| Implementing | `/code` starts it; `/code --auto-review` or `/code --auto-fast-review` enters implementation review automatically after the coding session reports `ok`, the latter entering fast review | `/code-review` |
| Implementation review | `/code-review` or `/code-review --fast` starts it, or the plugin advances it after an automatic review receives an `ok` report | After passing, the plugin writes it back from `code-review.result`, or rerun |
| Implementation approved | Written by a `pass` in `code-review.result` | `/plan-sediment` |
| Knowledge captured | Written by the prompt at the end of knowledge capture | `/plan-close` |

## Compaction before handoff

Compact (`queue`) before handing off, then hand off; the summary is assembled by the plugin from `prompts/handoff-summary.md` without calling a model. Three handoffs are exceptions. `/code` hands off without compacting because coding happens in the session that already holds the discussion. The full implementation review hands off uncompacted because the session still needs the implementation context to fix blockers and rerun tests; the fast review still compacts, since it works from the diff rather than the transcript. `/plan-sediment` hands off uncompacted in the current session because it is the round's last handoff, so no later phase inherits a smaller context. The `compaction` hook has no inbox `inputID`, so it can only distinguish by a one-shot marker plus a 2-minute TTL plus `ended` / `failed` cleanup; if another compaction wins inside that window, the winner gets the fixed summary and ours falls back to the default.

## Cross-round reuse

The same plan and memory pair can carry consecutive rounds of one task. `/plan-start` resets a `Knowledge captured` task to the template instead of loading it; the reset requires both files to be tracked and committed, and the plugin never commits on the user's behalf. There is no rollback command, delta table or snapshot: history stays in git and in the captured knowledge, every round still walks the seven states in order, and recovery is restoring both files from git.

## Tool declaration files

`waypoint_message` is the channel by which an agent hands structured small results to a plugin handler, or forwards them to the parent session.

`global/prompts/message-tool-description.md` is the tool description, and `global/message-tool-schema.json` is the input schema; plugin `setup` reads both, fills the placeholders, and registers them.

## Compaction payback (CPB)

The TUI prompt-footer badge is off by default. It is enabled only through the plugin entry's options in the OpenCode configuration, `plugins[]` → `{ "package": "opencode-waypoint", "options": { "cpb": true } }`. Only the boolean `true` enables it: a missing `cpb` key, or any value that is not the boolean `true` (including the string `"true"`), leaves it off, and the TUI entry then registers no `prompt.footer` slot and computes no payback. There is no command-line switch for it.
