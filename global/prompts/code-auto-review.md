# Automatic review: completion contract

Put the "Completion contract" below into the coding subagent's prompt verbatim; do not rewrite or omit it. The coding subagent must receive the current task name `<task>`.

## Completion contract

After finishing coding and tests, call `waypoint_message` before you finish to report the result:

- `topic`: `auto-review.result`
- `payload`: `{ "status": "ok" | "fail", "task": "<task>" }`
  - Use `"ok"` when coding and tests are fully complete and passing; use `"fail"` when you cannot finish, tests fail, or a human is needed.
- Do not pass `to`; the plugin routes by `topic`.

If the tool call fails, do not hide it by retrying; put the original error text into the final report and let the main agent relay it. `fail` changes no status; `ok` makes the plugin advance to implementation review.

Report only once; do not edit the plan's status line yourself, commit, or start a review.
