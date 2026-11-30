# Plan review: status and reporting

The conventions below define plan review status and reporting; the criteria, report format, and fix flow come from the main prompt and are not repeated here.

## Status values

- In review: `Plan review`
- Passed: `Plan approved`
- Stay in `Plan review` during review; on pass the plugin writes `Plan approved` from the report; never edit the status line by hand.

## Reporting

- topic: `plan-review.result`
- payload: `{ "task": "<task>", "conclusion": "pass" | "fail" }`
  - Pass: `{ "task": "<task>", "conclusion": "pass" }`
  - Fail: `{ "task": "<task>", "conclusion": "fail" }`
- Report with `waypoint_message`; do not pass `to`. If the tool errors, stop and report; never edit the status line by hand.
- A repeated `pass` while already `Plan approved` succeeds idempotently.

## Constraints

- Never edit the plan's `> Workflow status` line by hand.
- Default: do not `git add`, `git commit`, or `git push`. When the human asks you to commit, do it for that request only — it does not become your default afterwards — and stage only the paths the request covers; if those are unclear, ask first.
