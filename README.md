# waypoint

Waypoint is an OpenCode plugin that turns a task into a gated workflow: discuss, review the plan, code, review the implementation, close. Each step is a command, the task's state lives in its plan file, and a gate refuses to run steps out of order. Source: [github.com/winteryoung/waypoint](https://github.com/winteryoung/waypoint).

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
3. `/plan-review` reviews the plan in a single round without a subagent; it may read repository source when needed and treats fact verification as optional. The status reads `Plan review` while it runs and `Plan approved` when it passes.
4. `/code` implements the approved plan and advances the status to `Implementing`; the plan's `## Open decisions` must already read `- None`, and `--skip-plan-review` also starts coding from `Discussing` or `Plan review`. Auto review is enabled by default: after coding reports `ok`, `/code` enters implementation review automatically, advancing to `Implementation review`, and `/code --no-review` disables that behavior. `/code-review` reviews the implementation in the same single-round mode, and a passing review writes `Implementation approved`. After that, make a small change directly and run `/code-review` to re-open the review; `/code` stays stopped at that status.
5. `/plan-close` deletes the plan and memory and closes the task. `--force` skips the status and git checks, for an abandoned task; the cleared sections are still required.

Migration from earlier versions: `/plan-review` and `/code-review` no longer accept `--fast` (run them directly), and `/code --auto-fast-review` is removed. `/code --auto-review` is also removed because auto review is now the default; use `/code --no-review` to keep the previous behavior without auto review. The `cpb` plugin option and its compaction payback TUI badge are removed; delete `cpb` from the plugin options if it is set.

## Interaction language

The assistant replies, and writes plan and memory body text, in English by default. To use another language the model supports:

```sh
npx opencode-waypoint language "Chinese"
```

Run the command without a language to print the current value. Headings, the status line, code, commits, and documentation stay English.

## Reusing a task name across rounds

The same task name can be used for consecutive rounds: `/plan-close` deletes the plan and memory files, and starting the same task again creates fresh files from the template. A task still in progress loads the existing plan and memory as they are; `/plan-start` never overwrites them. Every round still walks the states in order. To compact the session mid-task, `/fast-compact` produces the same fixed handoff summary without a model call and leaves the status unchanged.

## Limitations

- OpenCode only; there is no adapter layer for other hosts.
- One active task per session; use another session for another task.
- Reviews are a single round without a subagent and may read repository source when needed; fact verification is optional.
- Developed and tested only on DeepSeek; other models are untested but expected to work.

## License

MIT. See [LICENSE](LICENSE).
