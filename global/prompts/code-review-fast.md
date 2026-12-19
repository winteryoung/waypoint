# Fast implementation review

`/code-review` or an automatic review has passed the status gate, and task `<task>` enters fast implementation review.

- plan: `<plan>`
- memory: `<memory>`

The conventions appended at the end define the conclusion, status, reporting, and the empty-tree baseline. This mode starts no subagent and finishes in a single round; the only conclusions are "pass" or "fail". The checklist below is self-contained.

## Reading scope

Read the review scope first:

- the scope fixed by the plan's `> Review baseline:` line: `git diff <value>` plus the untracked new files listed by `git status`, excluding this task's `docs/plan/<task>.md` and `docs/memory/<task>.md`; when the line is missing, empty, or not a commit git can resolve (`unavailable` included), run the empty-tree diff defined in the appended empty-tree rule instead
- the plan's `## Requirements`, `## Scope`, and `## External contracts`, and memory

Use the diff as the starting point. You may read repository source beyond the diff, follow call chains, and do related searches as needed; fact verification is optional. Start from the changed files and the criteria, and read only the relevant files and symbols instead of sweeping directories. When context is needed, files of 300 lines or fewer may be read in full; for files over 300 lines take line ranges by symbol.

When the directory is not inside a git repository at all, read every file in the worktree except this task's plan and memory as newly added; there is no diff to take.

## Fast review checklist

- F1 Scope/contract: no behavior outside the plan's `## Requirements` or `## External contracts`, nothing in `## Scope / Not doing` is touched, and there are no unrelated drive-by changes; splitting a code file touched by this task into smaller files as the code size rule appended to this prompt requires is not an unrelated drive-by change; external shapes match `## External contracts`, and compatibility and migration are handled.
- F2 Local correctness of the diff: the changed normal path, empty and exceptional inputs, boundary values, and error paths and messages hold; it does not depend on an unstated call order or concurrency precondition.
- F3 Test coverage: changed behavior has tests, assertions land on behavior, and tests move with the change.
- F4 Size: for every code file and function added or modified in the diff, apply the code size rule appended to this prompt; line counts and symbol listings may provide size evidence for files in scope without reading unrelated full files; a clearly unsuitable file or a file or function over a threshold without a concrete reason for not splitting is a blocker; when the evidence is not enough to decide, read the relevant files or symbol listings instead of guessing.
- F5 Security: check for path traversal, injection, sensitive information in logs or on disk, and permission boundaries.
- F6 Consistency with existing patterns: naming, structure, and error handling match existing implementations in the same directory; the same rule, constant, or copy is not defined twice, searching the repository when needed.
- F7 Resource cleanup: resources added or changed by the diff (event listeners or subscriptions, timers, watchers, file handles, temporary files or directories, storage keys, child processes) are released on the normal path, on failure, and when the owning session is deleted; cleanup follows the existing lifecycle patterns.

This mode writes no review record and does no incremental review.

## Testing

Run only tests directly related to the change, not the full suite.

## Output

Report only the conclusion and blockers:

- Report the conclusion by the appended verdict rule.
- On fail, list all blockers at once, each written as "location (file and line, or symbol) + reason + fix".
- This mode lists no ordinary suggestions and no checked items.
- Report `pass` or `fail` per the status conventions at the end; on fail say whether a rerun is recommended and why.
