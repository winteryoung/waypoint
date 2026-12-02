# waypoint

Waypoint is an OpenCode plugin that turns a task into a gated workflow: discuss, review the plan, code, review the implementation, capture knowledge, close. Each step is a command, each state lives in the task's plan file, and a gate refuses to run out of order.

## Why a workflow instead of prompts

A prompt tells the model what to do next; a workflow knows **where the task is** and refuses to skip steps. The state is one line in the plan (`> Workflow status: ...`), checked before every command and advanced only after the matching step reports a conclusion, so a new session, another agent, or a human all see the same state.

Use it when a change benefits from a written plan and an independent review before implementation: code and documentation alike. Skip it for one-line fixes, throwaway experiments, or hosts other than OpenCode; it keeps one active task per session.

## Install

The only valid install command is `opencode plugin add opencode-waypoint`. Do **not** run `opencode plugin add waypoint`: that npm name belongs to someone else.

```sh
opencode plugin add opencode-waypoint
```

Uninstall with `opencode plugin remove opencode-waypoint`.

To install from a clone instead, clone the repository and run `node scripts/install.mjs`; it mirrors the plugin into `~/.config/opencode/plugins/opencode-waypoint` atomically, removes stale files, and prints what it wrote. Delete that directory to uninstall.

## Interaction language

By default the assistant replies in English and writes plan and memory body text in English. To use another language the model supports, pass its name:

```sh
npx opencode-waypoint language "Chinese"
```

The value is not a setting the editor interprets: it is handed to the model as text and the model replies in the language it names. Use the name the model would recognize, such as `Chinese`, `Spanish`, or `French`; it is passed through verbatim, so any non-empty name works. Run the command without a language to print the current value (`(not set)` when none is configured). It edits your global OpenCode config and keeps your other settings.

Plan and memory headings, the plan's `> Workflow status` line, code, comments, commits, documentation, and machine-read report fields stay English.

## Commands

| Command | What it does |
|---|---|
| `plan-start` | Creates or loads `docs/plan/<task>.md` and `docs/memory/<task>.md`, pins the task to the session, and hands the conventions to the model. With no argument it uses the session's active task; a task at `Knowledge captured` is reset to a fresh round instead of loaded. |
| `plan-review` | Gate from `Discussing`; from `Plan approved` it re-opens review by writing `Plan review` back, then hands the plan review protocol to the session. `--fast` runs a single-round review without a subagent. |
| `code` | Gate from `Plan approved` (advances to `Implementing`), then hands coding and testing to the current session. `--auto-review` starts implementation review automatically after the session reports success; `--auto-fast-review` does the same with the fast review. |
| `code-review` | Gate from `Implementing` (advances to `Implementation review`), then hands the implementation review protocol to the session. The full review hands off without compacting so the session keeps the implementation context; `--fast` runs the fast review and compacts first. |
| `plan-sediment` | Gate from `Implementation approved`, then hands over the knowledge capture checklist: resolve open items, scan for reusable knowledge, write the captured knowledge, and advance the status. `--conservative` defaults to capturing nothing: a candidate is only listed when it passes the landing criteria and is backed by an error that actually happened in this task or a rule the human stated; everything else is neither listed nor asked about. |
| `plan-close` | Gate from `Knowledge captured`, then deletes the plan and memory: files tracked by git are removed with `git rm` and the deletion is committed; files ignored by `.gitignore` are deleted directly from disk. Runs entirely in code. |
| `fast-compact` | Compacts the main session with the same fixed summary a phase handoff uses, without a model call and without changing the workflow status. Requires an active task, the main session, and a written plan Goal; otherwise it stops and says what to do. |

Only `plan-start` accepts a task argument. Every other command uses the session's active task, and non-empty text is an error pointing back at `/plan-start`.

## Compaction payback (CPB)

After a waypoint compaction — `/fast-compact` or a handoff that compacts (`/plan-start` reset, `/plan-review`, `/code-review --fast`, and an automatic fast review) — the prompt footer shows a `CPB` badge. Its background runs from gray to green as the turns saved by the smaller prompt repay the cost of rebuilding the cache; fully green means the compaction has paid for itself, and the badge is then framed by a dark green vertical line on each side so a repaying compaction is visible at a glance. The badge stays one row tall.

The badge covers the most recent waypoint compaction only: a new compaction starts a new payback. It appears only in the main session, only after a waypoint compaction, and only while the model's prices are known. Model-written summaries (automatic compaction and a manual `/compact`) are not counted.

## Workflow states

| Status | How it starts | Next step |
|---|---|---|
| `Discussing` | `/plan-start` creates the task | `/plan-review` |
| `Plan review` | `/plan-review` or `/plan-review --fast` starts it, including a re-review that moves back from `Plan approved` | A passing review writes `Plan approved`, or rerun the review |
| `Plan approved` | A `pass` in `plan-review.result` | `/code`, or `/plan-review` to re-open review and write `Plan review` back |
| `Implementing` | `/code` starts it; `--auto-review` / `--auto-fast-review` enter implementation review after the coding session reports success | `/code-review` |
| `Implementation review` | `/code-review` or `/code-review --fast` starts it, or an automatic review receives an `ok` report | A passing review writes `Implementation approved`, or rerun the review |
| `Implementation approved` | A `pass` in `code-review.result` | `/plan-sediment` |
| `Knowledge captured` | The knowledge capture prompt writes it at the end | `/plan-close` |

The order is fixed. A command whose gate does not match the current status stops with the next step to run, and never edits the status itself.

## From zero to a closed task

Install the plugin, then run OpenCode inside a project directory:

```sh
cd /path/to/your-project
opencode
```

1. `/plan-start hello-waypoint` creates `docs/plan/hello-waypoint.md` and `docs/memory/hello-waypoint.md` with status `Discussing`.
2. Discuss the plan with the model and confirm its content: requirements, approach, and scope are filled in while you talk.
3. `/plan-review` reviews the plan; add `--fast` for the single-round review. The status reads `Plan review` while it runs and `Plan approved` when it passes.
4. `/code` implements the approved plan. `/code-review` reviews the implementation, with `--fast` for the fast review; `/code --auto-fast-review` merges the two steps.
5. `/plan-sediment` captures the knowledge and writes `Knowledge captured`.
6. `/plan-close` deletes the plan and memory and closes the task.

To check the state from a shell at any point:

```sh
grep "Workflow status" docs/plan/hello-waypoint.md
```

## Reusing a plan and memory across rounds

The same plan and memory files can carry consecutive rounds of the same task. When the plan is `Knowledge captured`, running `/plan-start` again — with the task name or with no argument — resets both files to a new round's templates and keeps the same task id and paths. Before overwriting, both files must be tracked by git and have no uncommitted changes; the plugin does not commit, so commit them first. Any other status is loaded read-only.

A reset compacts the session before the handoff, so the new round starts from an empty context. The seven states are still traversed in order every round, and `/plan-close` still ends the task.

To recover an overwritten round, restore both files from the commit that held them:

```sh
git checkout <commit> -- docs/plan/<task>.md docs/memory/<task>.md
```

## Model compatibility

Waypoint has been developed and tested only on DeepSeek; other models are untested but expected to work too.

## Limitations

- OpenCode only. There is no adapter layer for other hosts.
- One active task per session. Use another session for another task.
- Fast reviews are a single round and deliberately skip fact verification against the repository; use the full review when that matters (with the price of more token consumption).

## License

MIT. See [LICENSE](LICENSE).
