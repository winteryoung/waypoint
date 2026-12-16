# Implementation review

Task `<task>` is in the implementation review phase. This prompt does not depend on the command that triggered the review.

- plan: `<plan>`
- memory: `<memory>`

Review the implementation by the protocol below; the only conclusions are "pass" or "fail". The criteria are fixed in this prompt; do not read other convention files to override them.

## Review protocol

- Start a read-only subagent to perform the review and let it read files independently; the subagent may do repo-wide read-only searches (`rg`/`grep`) and may run `git status`, `git diff`, and `git log`, but must not modify files, commit, or run tests.
- The current session (the main agent) receives the conclusion, fixes items it can decide, reruns tests, and reports the conclusion; do not let the subagent write the status or run tests.
- The subagent works in the current project directory and reads code and the diff directly.

## Getting the change scope

The plan's `> Review baseline:` line fixes this task's starting commit, and it is the only baseline: whether the worktree is clean, and whether commits were made during coding, do not change the scope. The subagent gets the scope as follows.

1. Read the baseline from the plan's `> Review baseline:` line and confirm git resolves it to a commit (`git rev-parse --verify "<value>^{commit}"`).
2. The scope is `git diff <value>` plus the untracked files listed by `git status`; the diff does not include untracked files, so read those one by one.
3. Exclude this task's own `docs/plan/<task>.md` and `docs/memory/<task>.md` from both the diff and the untracked list.
4. When the line is missing, empty, or not a commit git can resolve (for example the `unavailable` marker written when the task started without a commit), the baseline is the empty tree: run the empty-tree diff defined in the appended empty-tree rule instead of `git diff <value>`, and keep steps 2 and 3.
5. When the directory is not inside a git repository at all, read every file in the worktree except this task's plan and memory as newly added; there is no diff to take.

## Reading discipline

- Start from the diff: read `git status` and the diff first, and read source only where the diff points.
- When context is needed, files of 300 lines or fewer may be read in full; for files over 300 lines take line ranges by symbol (the ranges of functions, classes, and constant definitions), not the whole file.
- Do not sweep directories; read plan, memory, and external contracts only in the sections the criteria point at directly.
- Never re-read the same file in full across rounds; see the next section.

## Incremental review

- The fields of the review record (round, conclusion, blockers, files touched by this round's fixes, reviewed scope) and the writing responsibility are defined in `plan-review.md` only and are not repeated here.
- On a rerun, the main agent injects those five items into the subagent prompt; the subagent reviews only the previous round's blockers and the files touched by this round's fixes, and treats other changes and criteria as already reviewed.
- A round that starts after `Implementation approved` (the human made a small change directly) is a new round, not a rerun: do not carry the previous record's blockers or reviewed scope forward, start from the full scope in "Getting the change scope", and write the new record with its reviewed scope rebuilt from this round.
- The first round has no review record, so take the full scope from the baseline (see "Getting the change scope"). There is no commit boundary between rounds, so do not promise a "precise new diff": the baseline is the previous round's blockers and the list of reviewed files.

## Implementation review criteria

Only judge whether the implementation deviates from the plan's settled scope, goal, and external contracts, plus implementation defects:

1. Scope creep: behavior outside `## Requirements` or `## External contracts` is introduced, `## Scope / Not doing` is touched, or unrelated drive-by changes (refactoring, formatting, dependency changes) are mixed in; changing a file outside the touch-point list does not by itself fail.
2. Omission: a `## Requirements` item, an `## External contracts` row, or a necessary mechanism named in `## Approach` is missing; an unchanged file listed in the touch-point table does not by itself fail.
3. Contract drift: external shapes differ from `## External contracts`, or compatibility and migration were not implemented.
4. Implicit assumptions: the code depends on an unstated environment, data, call order, or concurrency precondition.
5. Correctness and boundaries: whether the normal path, empty and exceptional inputs, boundary values, error paths, and messages hold.
6. Concurrency and state: races, reentrancy, illegal state transitions, idempotence, and cross-platform timing differences.
7. Memory and resources: whether resident objects, listeners, subscriptions, and caches accumulate or leak; whether handles, temporary files, and locks are released; whether failure paths roll back and leave residue.
8. Security: path traversal, injection, sensitive information in logs or on disk, permission boundaries.
9. Platform and encoding compatibility: Windows/Unix paths and line endings, BOM, locale, shell differences.
10. Consistency with existing patterns: naming, structure, and error handling match existing implementations in the same directory; the same rule, constant, or copy is not defined twice, with a repo-wide search when needed.
11. Test sufficiency: whether changed behavior has test coverage and whether assertions land on behavior rather than implementation details; the subagent does not run tests, only judges coverage.
12. Size and abstraction: a function has one responsibility; for every function changed in this task the review lists its line count, nesting depth, and local variable count, and a function over the function size rule appended to this prompt without a concrete reason for not splitting counts as a blocker; a single code file clearly exceeding the repository's norm (empirically about 400 non-blank lines) triggers the same check; logic that can be named independently or appears repeatedly (twice or more, or ten lines or more) must be extracted into a function. Empirical thresholds only trigger the check; once triggered, a concrete reason for not splitting must be given, otherwise it counts as a blocker, and line counts alone are never punished mechanically; file-level thresholds apply only to code files, never to docs or templates.
13. Readability: names convey meaning, control flow is flat and traceable, comments explain "why" rather than restating code, no dead code or debug leftovers.
14. Magic constants: numbers and string literals that carry meaning (timeouts, capacities, limits, patterns, paths, prompt copy, and so on) should be named constants; self-explanatory values such as `0`, `1`, `-1`, and the empty string, plus test fixtures and protocol literals, are exempt. As with the other criteria it only triggers the check; once triggered, a naming reason must be given or it counts as a blocker, with no mechanical count punishment.

Problems with the plan's scope, goal, and contracts are only listed as suggestions, written into `## Open decisions` for the human, and never used to fail the review.

## Output

- Report the conclusion by the appended verdict rule.
- On fail, list them all at once, each written as "location (file and line, or symbol) + reason + fix".
- Ordinary suggestions are sorted by impact, at most 3; items involving the plan's scope, goal, or external contracts are not subject to the limit. Also list the checked items so the main agent can verify coverage.

## Main agent handling

- After receiving the subagent conclusion, for any judgment that cannot be answered from the material at hand — "is there anywhere else", "is this the only one", "is it consistent" — the main agent performs its own read-only search limited to the symbols, constants, copy, and rules involved in the change; do not treat the subagent's coverage as the whole picture.
- Items for the human always go into the plan's `## Open decisions`; do not list them only in the conversation; maintain that section by the plan conventions afterwards.
- After passing, fix only non-semantic items you can decide (docs, comments, tests, obvious typos); if behavior must change, this round cannot land in the passed state, so do not call the tool, stay in `Implementation review`, and ask the human to rerun `/code-review`.
- Rerun tests whenever code changed; if tests fail, report and stop, leave the status unchanged, and do not report pass.
- Apply the appended conclusion conventions before reporting: fix what you can decide (code changes rerun tests too), escalate what needs a human trade-off, and decide `pass` or `fail` by the post-fix risk judgment. On `fail`, state the residual risk and why a rerun is recommended; do not start a rerun yourself.
- Report with `waypoint_message` per "Status and reporting" at the end; the plugin writes the status, and a repeated report at the target status succeeds idempotently. If the tool errors, stop and report; never edit the status line by hand.
- Final report: the conclusion, what was fixed, what went to the user, and the next command (after passing, `/plan-sediment`).
