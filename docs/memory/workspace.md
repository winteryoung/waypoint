# Working memory: workspace

## Evidence

- `AGENTS.md`: touch-point semantics live in the plan conventions; review criteria must not restate rules defined elsewhere; tests bind template and conventions.
- `global/prompts/plan-start-conventions.md:17`: current wording calls touch points "the coding agent's file whitelist … change only the listed files" — the text the new semantics replaces.
- `global/prompts/code-review.md:42`: criterion 1 fails on "files outside the plan's touch points were changed, or out-of-scope behavior was introduced".
- `global/prompts/code-review.md:43`: criterion 2 fails when "a touch point, external contract, or acceptance item in the plan was not implemented".
- `global/prompts/code-review.md:68`: fix radius is "inside this plan's touch points … outside … only list suggestions".
- `global/prompts/code-review-fast.md:14-16`: fast review reads `## Scope` and `## External contracts` only, not `## Requirements`.
- `global/prompts/code-review-fast.md:26`: F1 requires "only files inside the plan's touch points are changed" and maps to full criteria 1, 2, 3.
- `global/prompts/plan-review.md:19`: touch-point table is a reading hint ("named in the touch-point table as to be changed or inspected").
- `global/prompts/plan-review.md:29`: review-record field "files touched by this round's fixes" is defined as paths in the touch-point table.
- `global/prompts/plan-review.md:42`: criterion 5 requires "touch points cover the approach".
- `global/prompts/plan-review.md:54`: same fix-radius rule as `code-review.md:68`.
- `global/prompts/plan-review-fast.md:27`: F1 repeats "touch points cover the approach".
- `global/index.test.ts:844-846`: asserts exactly 14 numbered criteria under `## Implementation review criteria`.
- `global/index.test.ts:876-882`: binds plan-review reading-discipline phrases, including "named in the touch-point table".
- `global/index.test.ts:749-765`: requires every fast prompt to contain F1–F3, "maps to full criterion", and no "common".
- `global/plan-start-conventions.test.ts:255-271`: binds the Scope table shape (two tables, `| Path | What to do |`); semantics of the rows are not asserted, so no change is needed if only the conventions text changes.
- No other prompt or doc mentions touch points as a whitelist (`rg` over `docs/` and `global/`); `plan-sediment.md` does not reference touch points.
- AGENTS.md requires rules shared by review modes to live in `global/prompts/review-conclusion-common.md` and forbids mode prompts restating them, yet the fix-radius rule is duplicated in `code-review.md:68` and `plan-review.md:54`; the plan therefore adds that common file as a touch point instead of editing the two copies.
- `global/prompts/plan-review.md:29` defines the review-record field "files touched by this round's fixes" as paths in the touch-point table, which the new "expectation, not whitelist" semantics invalidates; the plan now records actual changed paths.
