# waypoint

Waypoint is an OpenCode plugin that turns a task into a gated workflow: discuss, review the plan, code, review the implementation, capture knowledge, close. Each step is a command, each state lives in the task's plan file, and a gate refuses to run out of order.

## Why not just prompts?

A prompt tells the model what to do next. A workflow has to know **where the task is** and refuse to skip steps. Waypoint keeps that state in a line of the plan file (`> Workflow status: …`), checks it before every command, and only advances it after the matching step reports a conclusion. A new session, another agent, or a human editing the plan all see the same state.

The result is less "hope the model remembers the process" and more "the process is a precondition for the next action".

## When to use it

- Work that benefits from a written plan and an independent review before code is written.
- Changes where you want the implementation reviewed against the plan's scope and contracts.
- Repositories where the plan, the review record, and the knowledge captured from the task should stay as plain Markdown in git.
- Situations where a weaker model should stop rather than improvise: every gate fails closed.

## When not to use it

- One-line fixes or throwaway experiments; the workflow costs more than the change.
- Work with no repository, or where `docs/plan` and `docs/memory` cannot be committed.
- Hosts other than OpenCode. Waypoint is an OpenCode plugin and has no adapter for other agents.

## Install

Pick **one** path. Installing both leaves two copies of the plugin (see the names section).

### Option A: npm (recommended)

```sh
opencode plugin add opencode-waypoint
```

Uninstall:

```sh
opencode plugin remove opencode-waypoint
```

### Option B: clone and run the installer

```sh
git clone https://github.com/winteryoung/waypoint.git
cd waypoint
node scripts/install.mjs
```

The installer mirrors the plugin into `~/.config/opencode/plugins/opencode-waypoint`. It overwrites changed files, removes files the source no longer has, and keeps the target atomic (a failed install leaves the previous directory in place). It also prints which files it wrote and removed.

Uninstall by deleting that directory:

```sh
rm -rf ~/.config/opencode/plugins/opencode-waypoint
```

On Windows PowerShell:

```powershell
Remove-Item -Recurse -Force "$HOME\.config\opencode\plugins\opencode-waypoint"
```

## Names

| What | Name |
|---|---|
| npm package | `opencode-waypoint` |
| plugin id | `waypoint` |
| GitHub repository | `waypoint` |
| plugin directory (installer) | `~/.config/opencode/plugins/opencode-waypoint` |

The only valid install command is `opencode plugin add opencode-waypoint`. Do **not** run `opencode plugin add waypoint`: the `waypoint` name on npm belongs to someone else.

## Commands

### Commands

| Command | What it does |
|---|---|
| `plan-start` | Creates or loads `docs/plan/<task>.md` and `docs/memory/<task>.md`, pins the task to the session, and hands the conventions to the model. Takes the task name as its only argument. |
| `plan-review` | Gate from `Discussing`, then hands the plan review protocol to the session. `--fast` runs a single-round review without a subagent. |
| `code` | Gate from `Plan approved` (advances to `Implementing`), then hands coding and testing to a subagent. `--auto-review` starts implementation review automatically after the subagent reports success; `--auto-fast-review` does the same with the fast review. |
| `code-review` | Gate from `Implementing` (advances to `Implementation review`), then hands the implementation review protocol to the session. `--fast` runs the fast review. |
| `plan-sediment` | Gate from `Implementation approved`, then hands over the knowledge capture checklist: resolve open items, scan for reusable knowledge, write the captured knowledge, and advance the status. |
| `plan-close` | Gate from `Knowledge captured`, then deletes the plan and memory: files tracked by git are removed with `git rm` and the deletion is committed; files ignored by `.gitignore` are deleted directly from disk. Runs entirely in code. |

Only `plan-start` accepts a task argument. Every other command uses the session's active task, and non-empty text is an error pointing back at `/plan-start`.

## Workflow states

### Workflow states

| Status | How it starts | Next step |
|---|---|---|
| `Discussing` | `/plan-start` creates the task | `/plan-review` |
| `Plan review` | `/plan-review` or `/plan-review --fast` starts it | A passing review writes `Plan approved`, or rerun the review |
| `Plan approved` | A `pass` in `plan-review.result` | `/code` |
| `Implementing` | `/code` starts it; `--auto-review` / `--auto-fast-review` enter implementation review after the coding subagent reports success | `/code-review` |
| `Implementation review` | `/code-review` or `/code-review --fast` starts it, or an automatic review receives an `ok` report | A passing review writes `Implementation approved`, or rerun the review |
| `Implementation approved` | A `pass` in `code-review.result` | `/plan-sediment` |
| `Knowledge captured` | The knowledge capture prompt writes it at the end | `/plan-close` |

The order is fixed. A command whose gate does not match the current status stops with the next step to run, and never edits the status itself.

## From zero to a closed task

Install the plugin first, then run the following in a project directory.

```sh
cd /path/to/your-project
git init                # only if the project is not a repository yet
opencode                # start OpenCode inside the project
```

Inside the OpenCode session, the default chain is:

1. `/plan-start hello-waypoint` creates `docs/plan/hello-waypoint.md` and `docs/memory/hello-waypoint.md` with status `Discussing`.
2. Open the plan file, discuss it with the model, and confirm its content. The plan is the surface you agree on: requirements, approach, and scope are filled in while you talk.
3. `/plan-review` reviews the plan; add `--fast` for the single-round review. The status reads `Plan review` while it runs and `Plan approved` when it passes.
4. `/code` implements the approved plan. `/code-review` reviews the implementation, with `--fast` for the fast review; `/code --auto-fast-review` merges the two steps.
5. `/plan-sediment` captures the knowledge and writes `Knowledge captured`.
6. `/plan-close` deletes the plan and memory and closes the task.

To check the state from a shell at any point:

```sh
grep "Workflow status" docs/plan/hello-waypoint.md
```

The command and status tables above list each command's arguments and each transition.

## Model compatibility

Waypoint has been developed and tested only on DeepSeek; other models are untested. There is no code binding to a model: the plugin relies only on commands, subagents, and structured tool calls (`waypoint_message`). If a model handles those poorly, the worst case is a gate that stops or a report that never arrives — not a silent wrong state change.

## Limitations

- OpenCode only. There is no adapter layer for other hosts.
- One active task per session. Use another session for another task.
- `plan-close` requires a clean worktree. Task files tracked by git are deleted with a commit; files ignored by `.gitignore` are deleted directly from disk. Other untracked files still block the close until you add or remove them.
- The plan and memory live in `docs/plan/` and `docs/memory/`, which this repository ignores for its own tasks; in your project they are ordinary files you commit.
- Status values were changed to English before the first release; there is no compatibility layer for the old Chinese values.
- Automatic review depends on the coding subagent calling `waypoint_message`. If it cannot, run `/code-review` yourself.
- Fast reviews are a single round and deliberately skip fact verification against the repository; use the full review when that matters.

## Releasing

Run the release script from a clean `main` checkout with the full `X.Y.Z` version to publish:

```sh
node scripts/release.mjs <version>
```

The script updates `package.json` and `package-lock.json`, commits those two files, creates the annotated tag `v<version>`, publishes to npm, and pushes with tags. A failing step stops the release and reports the steps already completed; nothing is rolled back. The script does not edit this README, so update it by hand when a release changes the documented behavior.

## License

MIT. See [LICENSE](LICENSE).
