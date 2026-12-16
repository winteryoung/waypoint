# Fast implementation review

`/code-review --fast` or an automatic fast review has passed the status gate, and task `<task>` enters fast implementation review.

- plan: `<plan>`
- memory: `<memory>`

The conventions appended at the end define the conclusion, status, reporting, and the empty-tree baseline. This mode starts no subagent and finishes in a single round; the only conclusions are "pass" or "fail". The checklist below is self-contained; its labels only point at the corresponding full criteria and do not reference the full text.

## Reading scope (no fact verification)

Read only:

- the scope fixed by the plan's `> Review baseline:` line: `git diff <value>` plus the untracked new files listed by `git status`, excluding this task's `docs/plan/<task>.md` and `docs/memory/<task>.md`; when the line is missing, empty, or not a commit git can resolve (`unavailable` included), run the empty-tree diff defined in the appended empty-tree rule instead
- the plan's `## Requirements`, `## Scope`, and `## External contracts`, and memory

Forbidden:

- Do not read unchanged implementation source, follow call chains, or do a repo-wide search or consistency audit
- use the repository implementation to disprove the diff's self-description

If the diff is not enough to decide, stop and escalate to full review: report why and ask the human to rerun `/code-review`; do not guess. Escalate the same way when the directory is not inside a git repository at all, because there is no diff to read.

## Fast review checklist

- F1 Scope/contract: no behavior outside the plan's `## Requirements` or `## External contracts`, nothing in `## Scope / Not doing` is touched, and there are no unrelated drive-by changes; splitting a code file touched by this task into smaller files as the code size rule appended to this prompt requires is not an unrelated drive-by change; external shapes match `## External contracts`, and compatibility and migration are handled. (maps to full criteria 1, 2, and 3)
- F2 Local correctness of the diff: the changed normal path, empty and exceptional inputs, boundary values, and error paths and messages hold; it does not depend on an unstated call order or concurrency precondition. (maps to full criterion 5)
- F3 Test coverage: changed behavior has tests, assertions land on behavior, and tests move with the change. (maps to full criterion 11)
- F4 Size: for every code file and function added or modified in the diff, apply the code size rule appended to this prompt; line counts and symbol listings may provide size evidence for files in scope without reading unrelated full files; a clearly unsuitable file or a file or function over a threshold without a concrete reason for not splitting is a blocker; when the evidence is not enough to decide, escalate to full review instead of guessing. (maps to full criterion 12)

Full criteria 4, 6-10, and 13-14 are not checked; this mode writes no review record and does no incremental review.

## Testing

Run only tests directly related to the change, not the full suite.

## Output

Report only the conclusion and blockers:

- Report the conclusion by the appended verdict rule.
- On fail, list all blockers at once, each written as "location (file and line, or symbol) + reason + fix".
- This mode lists no ordinary suggestions and no checked items.
- Report `pass` or `fail` per the status conventions at the end; on fail say whether a rerun is recommended and why.
