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

When the worktree has changes, the subagent gets the scope as follows; when the worktree is clean, the main agent fixes the baseline first and then gives the scope to the subagent.

1. Run `git status` first.
2. Worktree has changes: read `git diff HEAD`, and read untracked files one by one; `git diff HEAD` does not include untracked files.
3. Worktree is clean: the main agent, using this coding session and `git log`, finds the single baseline commit that corresponds to this coding session, and gives `git diff <baseline>..HEAD` or `git log -p <baseline>..HEAD` to the subagent.
4. If the candidate is not unique, there is no session record, or unrelated commits are mixed in before HEAD: report the candidates and the evidence and ask the human; do not pass.

## Reading discipline

- Start from the diff: read `git status` and the diff first, and read source only where the diff points.
- When context is needed, files of 300 lines or fewer may be read in full; for files over 300 lines take line ranges by symbol (the ranges of functions, classes, and constant definitions), not the whole file.
- Do not sweep directories; read plan, memory, and external contracts only in the sections the criteria point at directly.
- Never re-read the same file in full across rounds; see the next section.

## Incremental review

- The fields of the review record (round, conclusion, blockers, files touched by this round's fixes, reviewed scope) and the writing responsibility are defined in `plan-review.md` only and are not repeated here.
- On a rerun, the main agent injects those five items into the subagent prompt; the subagent reviews only the previous round's blockers and the files touched by this round's fixes, and treats other changes and criteria as already reviewed.
- The first round has no review record, so take the full scope from `git diff`. There is no commit boundary between rounds, so do not promise a "precise new diff": the baseline is the previous round's blockers and the list of reviewed files.

## Implementation review criteria

Only judge whether the implementation deviates from the plan's settled scope, goal, and external contracts, plus implementation defects:

1. Scope creep: files outside the plan's touch points were changed, or out-of-scope behavior was introduced.
2. Omission: a touch point, external contract, or acceptance item in the plan was not implemented.
3. Contract drift: external shapes differ from `## External contracts`, or compatibility and migration were not implemented.
4. Implicit assumptions: the code depends on an unstated environment, data, call order, or concurrency precondition.
5. Correctness and boundaries: whether the normal path, empty and exceptional inputs, boundary values, error paths, and messages hold.
6. Concurrency and state: races, reentrancy, illegal state transitions, idempotence, and cross-platform timing differences.
7. Memory and resources: whether resident objects, listeners, subscriptions, and caches accumulate or leak; whether handles, temporary files, and locks are released; whether failure paths roll back and leave residue.
8. Security: path traversal, injection, sensitive information in logs or on disk, permission boundaries.
9. Platform and encoding compatibility: Windows/Unix paths and line endings, BOM, locale, shell differences.
10. Consistency with existing patterns: naming, structure, and error handling match existing implementations in the same directory; the same rule, constant, or copy is not defined twice, with a repo-wide search when needed.
11. Test sufficiency: whether changed behavior has test coverage and whether assertions land on behavior rather than implementation details; the subagent does not run tests, only judges coverage.
12. Size and abstraction: a function has one responsibility; a single function clearly exceeding the repository's norm (empirically about 50 lines) without a stated reason counts as a blocker; a single code file clearly exceeding the repository's norm (empirically about 400 non-blank lines) triggers the same check; logic that can be named independently or appears repeatedly (twice or more, or ten lines or more) must be extracted into a function; nesting deeper than three levels is flattened with early returns or by splitting functions. Empirical thresholds only trigger the check; once triggered, a concrete reason for not splitting must be given, otherwise it counts as a blocker, and line counts alone are never punished mechanically; file-level thresholds apply only to code files, never to docs or templates.
13. Readability: names convey meaning, control flow is flat and traceable, comments explain "why" rather than restating code, no dead code or debug leftovers.
14. Magic constants: numbers and string literals that carry meaning (timeouts, capacities, limits, patterns, paths, prompt copy, and so on) should be named constants; self-explanatory values such as `0`, `1`, `-1`, and the empty string, plus test fixtures and protocol literals, are exempt. As with the other criteria it only triggers the check; once triggered, a naming reason must be given or it counts as a blocker, with no mechanical count punishment.

Problems with the plan's scope, goal, and contracts are only listed as suggestions, written into `## Open decisions` for the human, and never used to fail the review.

## Output

- The conclusion with no blockers is `pass`; with blockers it is `fail`.
- On fail, list them all at once, each written as "location (file and line, or symbol) + reason + fix".
- Ordinary suggestions are sorted by impact, at most 3; items involving the plan's scope, goal, or external contracts are not subject to the limit and are all reported as items for the human (the main agent writes them into `## Open decisions`). Also list the checked items so the main agent can verify coverage.

## Main agent handling

- After receiving the subagent conclusion, for any judgment that cannot be answered from the material at hand — "is there anywhere else", "is this the only one", "is it consistent" — the main agent performs its own read-only search limited to the symbols, constants, copy, and rules involved in the change; do not treat the subagent's coverage as the whole picture.
- When fixing blockers, search for similar places first: inside this plan's touch points, fix them all at once before reporting; outside the touch points, or involving scope, the goal, or external contracts, only list suggestions for the human and do not change them directly.
- Fix issues that need no human decision directly; changes involving scope, the goal, or external contracts go to the human.
- Items for the human always go into the plan's `## Open decisions`; do not list them only in the conversation; write the problem and options for each, list them in the report too, and maintain that section by the plan conventions afterwards.
- After passing, fix only non-semantic items you can decide (docs, comments, tests, obvious typos); if behavior must change, this round cannot land in the passed state, so do not call the tool, stay in `Implementation review`, and ask the human to rerun `/code-review`.
- Rerun tests whenever code changed; if tests fail, report and stop, leave the status unchanged, and do not report pass.
- After tests pass, report `pass` with `waypoint_message` per "Status and reporting" at the end; the plugin writes the status, and a repeated report at the target status succeeds idempotently. If the tool errors, stop and report. With no blockers there is no need for another review round; report directly.
- On fail, fix the blockers you can decide (code changes rerun tests too) and list the rest for the human; keep the status unchanged, report `fail` with `waypoint_message` per "Status and reporting" at the end, and wait for the human to rerun `/code-review` after fixing. If the tool errors, stop and report. In the report, recommend whether a rerun is needed and why (whether the fixes touched behavior, whether tests cover them, and the residual risk of not rerunning), and let the human decide. Do not start a rerun yourself.
- Final report: the conclusion, what was fixed, what went to the user, and the next command (after passing, `/plan-sediment`).
