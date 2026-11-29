# Fast implementation review

`/code-review --fast` or an automatic fast review has passed the status gate, and task `<task>` enters fast implementation review.

- plan: `<plan>`
- memory: `<memory>`

The end of this prompt holds the status and reporting conventions. This mode starts no subagent and finishes in a single round; the only conclusions are "pass" or "fail". The checklist below is self-contained; its labels only point at the corresponding full criteria and do not reference the full text.

## Reading scope (no fact verification)

Read only:

- `git diff HEAD` and untracked new files
- the plan's `## Scope` and `## External contracts`, and memory

Forbidden:

- Do not read unchanged implementation source, follow call chains, or do a repo-wide search or consistency audit
- use the repository implementation to disprove the diff's self-description

If the diff is not enough to decide, stop and escalate to full review: report why and ask the human to rerun `/code-review`; do not guess.

## Fast review checklist

- F1 Scope/contract: only files inside the plan's touch points are changed, with no out-of-scope behavior; external shapes match `## External contracts`, and compatibility and migration are handled. (maps to full criteria 1, 2, and 3)
- F2 Local correctness of the diff: the changed normal path, empty and exceptional inputs, boundary values, and error paths and messages hold; it does not depend on an unstated call order or concurrency precondition. (maps to full criterion 5)
- F3 Test coverage: changed behavior has tests, assertions land on behavior, and tests move with the change. (maps to full criterion 11)

Full criteria 4, 6-10, and 12-14 are not checked; this mode writes no review record and does no incremental review.

## Fixes

- Fix blockers you can decide directly in the code, all at once, and recheck only the changed parts.
- Run only tests directly related to the change, not the full suite.
- Changes involving the plan's scope, goal, or external contracts go to the human, written into `## Open decisions`.

## Output

Report only the conclusion and blockers:

- Conclusion: `pass` with no blockers, `fail` with blockers.
- On fail, list all blockers at once, each written as "location (file and line, or symbol) + reason + fix".
- This mode lists no ordinary suggestions and no checked items.
- After passing, report `pass` per the conventions at the end; on fail report `fail` and say whether a rerun is recommended and why.
