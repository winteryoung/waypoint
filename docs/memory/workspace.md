# Working memory: workspace

## Evidence: /plan-close current implementation

- `global/workflow/commands.ts:647-698` `closeTask`: first calls `rejectTaskArgument(CLOSE_COMMAND, input.prompt.text)` (commands.ts:73-79, error points at `/plan-start`); then `resolveTaskContext` (active marker only); branches `finishClosedTask` / `recoverPartialClose`; then `decideClose` at commands.ts:684; then `deleteTaskFiles`; then `finishCloseReport`.
- `global/workflow/status.ts:356-373` `decideClose`: only `CLOSE_STATUS` (`Knowledge captured`) continues; `undefined`/empty status and any other status return `stop` with a reason.
- `global/workflow/close.ts:287-402` `deleteTaskFiles`, in order: repo toplevel check → plan/memory inside repo → `sectionsCleared` (Open decisions / Follow-ups exactly `- None`, close.ts:313) → `readStatus` clean-worktree check (close.ts:322-332) → classify tracked/ignored/untracked (close.ts:335) → untracked stops → `git rm` + `commit --only` (close.ts:374-383). No status gate inside this function.
- `global/workflow/commands.ts:613-645` `finishCloseReport` always calls `ctx.storage.remove(storageKey(input.sessionID))` regardless of which task was closed, then sends a synthetic report (commands.ts:594-610).
- `global/workflow/tasks.ts:417-443` `parseStartArguments` (not exported): standalone `--force` + at most one task name/plan path, repeats count once, unknown `--` or extra text fail; error text hardcodes `/plan-start`.
- `global/workflow/tasks.ts:382-405` `resolveStartName`: explicit argument, else active task, else StopError with plan candidates.
- `global/workflow/tasks.ts:445-461` `parseStartTarget` (not exported): `parseTarget`, else StopError listing plan candidates.
- `global/lib/paths.ts:66-126` `parseTarget`: bare name is a task id with optional `.md`; absolute path must be under `docs/plan/`; no subdirectories; does not do prefix matching.
- `global/workflow/tasks.ts:330-350` `resolveTaskTarget` requires the activation marker; its "no active task" message only points at `/plan-start`.
- `global/index.ts:93-100` command description: "Check that knowledge was captured, then have code delete plan and memory and commit, without handing off to the model".
- `AGENTS.md:21-23` project rule: only `/plan-start` accepts a task argument; other commands error on non-empty text.
- `README.md:28` step 6 documents `/plan-close` without flags or arguments.
- Tests: `global/workflow/commands.test.ts:1329-1423` close suite, including "keeps the marker when the status gate stops" (1361), "rejects a task argument and points to /plan-start" (1408), "points to /plan-start when no task is active" (1416). `global/workflow/close.test.ts` covers `deleteTaskFiles` only, not the command handler.

## Notes

- `/plan-close` has no prompt file and no handoff; its prompt copy lives in `commands.ts` as a synthetic report (allowed by `AGENTS.md` "Prompts and tool descriptions" exceptions: command descriptions and error messages in code).
- `plan-start-force.md` (an earlier closed task) explicitly scoped its `--force` to `/plan-start` and excluded `/plan-close`; this task reverses that exclusion deliberately.
- Scope narrowed during discussion: no task argument for `/plan-close` (the marker-ownership question disappears), and `--force` skips only the status gate; the sections-cleared check stays, so force-closing still requires `## Open decisions` / `## Follow-ups` to be exactly `- None`.
- Existing close flow has no `readPlanOrStop` dependency before the status gate decision beyond reading the plan for the sections check; with `--force` the plan may be read without a readable status line, which `readPlanOrStop` permits (it only checks file existence/readability).

## Evidence: /code current implementation

- `global/workflow/commands.ts:81-124` `parseCodeArguments`: standalone `--auto-review` / `--auto-fast-review`, the pair is mutually exclusive, repeats count once, unknown `--` and plain text fail; the two flag constants are at commands.ts:67-69.
- `global/workflow/commands.ts:380-433` `codeTask`: parse args → `resolveTaskContext` → clear previous auto-review marker → `ensureReviewBaseline` → write auto-review marker when either auto flag is set → `runTransitionCommand` with `decide: decideCode`, `compact: false`, appending `code-auto-review.md` when either auto flag is set; on handoff failure it clears the marker.
- `global/workflow/status.ts:295-326` `decideCode`: `Plan approved` → continue with `next: Implementing`; `Implementing` → continue; `Knowledge captured` → stop at close; `Implementation review`/`Implementation approved` → stop ("coding phase is over"); every other status (including `Discussing` and `Plan review`) stops and points at plan approval.
- `global/workflow/status.ts:184-230` `decidePlanReview` is the separate gate that moves `Discussing` → `Plan review` and `Plan approved` → `Plan review`.
- `global/workflow/commands.ts:340-378` `ensureReviewBaseline` re-reads the plan and calls `decideCode(status.status).action !== "continue"` at line 348 before touching the `> Review baseline:` line, so a skip-aware gate must be threaded here too.
- `global/workflow/status.ts:59-99` `missingLine()` / `emptyStatus()` are the shared undefined/empty-status stops used by every gate.
- `global/index.ts:68-75` `/code` description: "Check for plan approval or coding, then hand coding and testing to the current session; the former advances the status to coding"; only review-prompt first lines are bound by tests (`global/index.test.ts:113-133`).
- `global/workflow/commands.test.ts:451-463` asserts `--auto-review` + `--auto-fast-review` throws "cannot be used together"; 395-449 cover repeats, marker order, and handoff text. `codeTask` suite starts near commands.test.ts:370.
- `docs/waypoint-design.md:12` records "`/code` starts it; `/code --auto-review` ..." for `Implementing`; `README.md:26` documents `/code --auto-review` / `--auto-fast-review`.

## Resolved decisions for this task

- `/plan-close --force` skips only `decideClose`; sections-cleared, clean worktree, tracked-file checks stay.
- `/code --skip-plan-review` allows `Discussing` and `Plan review` as starting statuses (both write `Implementing`), and composes with `--auto-review` / `--auto-fast-review`.
- `docs/waypoint-design.md` is not touched: its opening (`docs/waypoint-design.md:1-3`) says concrete gate decisions live in `global/workflow/status.ts` and the document does not restate implementation details; the `Implementing` row still truthfully says "`/code` starts it", and README carries the user-facing usage. The doc edit was dropped from the touch points.

## Implementation log

- `global/workflow/status.ts`: `decideCode(status, skipPlanReview = false)`; skip branch checks `PLAN_DISCUSSION_STATUS` / `PLAN_REVIEWING_STATUS` before the existing branches, returning `next: CODING_STATUS`; missing/empty status still stop.
- `global/workflow/commands.ts`: new constants `CODE_SKIP_PLAN_REVIEW_FLAG`, `CLOSE_FORCE_FLAG`; `parseCodeArguments` gains `skipPlanReview`; new `parseCloseArguments` (single `--force`); `ensureReviewBaseline(..., skipPlanReview)` and the `/code` gate arrow pass the flag; `closeTask` calls `parseCloseArguments` and only calls `decideClose` when `force` is false, so `deleteTaskFiles` checks stay.
- `global/index.ts`: both command descriptions mention the new switches.
- `README.md`: steps 4 and 6 mention `--skip-plan-review` and `--force`.
- Tests added: `status.test.ts` skip-mode cases; `commands.test.ts` codeTask skip from `Discussing` / `Plan review`, skip + `--auto-fast-review` with repeated switch, later-status stop; closeTask force from `Implementing`, force with a missing status line, force still refused on uncleared sections / dirty worktree, unknown switch rejected before deletion.
- Verified: `npx vitest run` (405 passed, 19 files), `npx tsc --noEmit -p tsconfig.json` (clean).
