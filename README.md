# waypoint

Waypoint is an OpenCode plugin that turns a task into a gated workflow: discuss, review the plan, code, review the implementation, capture knowledge, close. Each step is a command, the task's state lives in its plan file, and a gate refuses to run steps out of order. Source: [github.com/winteryoung/waypoint](https://github.com/winteryoung/waypoint).

## Install

```sh
opencode plugin add opencode-waypoint
```

Uninstall with `opencode plugin remove opencode-waypoint`.

## From zero to a closed task

Run OpenCode inside a project directory:

```sh
cd /path/to/your-project
git init
opencode
```

1. `/plan-start hello-waypoint` creates `docs/plan/hello-waypoint.md` and `docs/memory/hello-waypoint.md`, with status `Discussing`. Open the plan in your editor: its `> Workflow status` line is where the task is. The task name may use letters and digits from any language, including Chinese, plus `.`, `_`, and `-`.
2. Discuss the plan with the model until its requirements, approach, and scope are filled in.
3. `/plan-review` reviews the plan; `--fast` runs a single round without a subagent. The status reads `Plan review` while it runs and `Plan approved` when it passes.
4. `/code` implements the approved plan and advances the status to `Implementing`; the plan's `## Open decisions` must already read `- None`, and `--skip-plan-review` also starts coding from `Discussing` or `Plan review`. `/code-review` reviews the implementation, with `--fast` for the fast review and `--auto-fast-review` on `/code` to merge the two steps; it advances to `Implementation review`, and a passing review writes `Implementation approved`. After that, make a small change directly and run `/code-review` to re-open the review; `/code` stays stopped at that status.
5. `/plan-sediment` captures the knowledge and writes `Knowledge captured`.
6. `/plan-close` deletes the plan and memory and closes the task. `--force` skips the `Knowledge captured` status check, for an abandoned task; the cleared sections and a clean worktree are still required.

## Interaction language

The assistant replies, and writes plan and memory body text, in English by default. To use another language the model supports:

```sh
npx opencode-waypoint language "Chinese"
```

Run the command without a language to print the current value. Headings, the status line, code, commits, and documentation stay English.

## Reusing a plan and memory across rounds

The same plan and memory pair can carry consecutive rounds of one task: once a round is closed, starting the same task again begins a fresh round on those files, while a round in progress loads the existing plan as is. Every round still walks the states in order. To compact the session mid-task, `/fast-compact` produces the same fixed handoff summary without a model call and leaves the status unchanged.

`/plan-start --force <task>` abandons a round at any status: it overwrites the task's plan and memory with a fresh template and starts again at `Discussing`. It only rewrites those two files and never rolls back code or runs git. The old contents are not backed up: they can be restored from git only when the files were committed and had no later edits, and are otherwise unrecoverable. `--force` may come before or after the task name; with no task name it uses the active task.

## Limitations

- OpenCode only; there is no adapter layer for other hosts.
- One active task per session; use another session for another task.
- Fast reviews are a single round and skip fact verification against the repository; use the full review when that matters.
- Developed and tested only on DeepSeek; other models are untested but expected to work.

## License

MIT. See [LICENSE](LICENSE).
