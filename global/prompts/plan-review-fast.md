# Fast plan review

`/plan-review --fast` has passed the status gate, and task `<task>` enters fast plan review.

- plan: `<plan>`
- memory: `<memory>`

The end of this prompt holds the status and reporting conventions. This mode starts no subagent and finishes in a single round; the only conclusions are "pass" or "fail". The checklist below is self-contained; its labels only point at the corresponding full criteria and do not reference the full text.

## Reading scope (no fact verification)

Read only:

- the plan and memory
- normative text in the project: `AGENTS.md`, the injected plan conventions, and existing design documents in the repository (if any)

Forbidden:

- Do not read implementation source, build config, or script files
- run commands, tests, or searches
- use the repository implementation to disprove the plan's self-description

Reading the plan, memory, and normative text is not forbidden fact verification.

## Fast review checklist

- F1 Goal/scope (including requirements): the goal and requirements can be judged by observable results; touch points cover the approach and introduce no out-of-scope behavior. (maps to full criteria 1 and 5)
- F2 Logic is executable: it can land with the existing repository structure and tools, with no gaps between steps. (maps to full criterion 2)
- F3 Rules/contracts: it does not violate `AGENTS.md`, the plan conventions, or existing external contracts; contracts state compatibility and the migration or rollback path. (maps to full criterion 4)

Full criteria 3 and 6 are not checked; this mode writes no review record and does no incremental review.

## Fixes

- Fix blockers you can decide directly in the plan, all at once, and recheck only the changed parts.
- Changes involving the goal, scope, or external contracts go to the human, written into `## Open decisions`.

## Output

Report only the conclusion and blockers:

- Conclusion: `pass` with no blockers, `fail` with blockers.
- On fail, list all blockers at once, each written as "location (file or section) + reason + fix".
- This mode lists no ordinary suggestions and no checked items.
- After passing, report `pass` per the conventions at the end; on fail report `fail` and say whether a rerun is recommended and why.
