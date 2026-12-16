# Working memory: close-bugfix

## Research

- `/plan-close --force` skips only the status gate in `global/workflow/commands.ts:762-769`; `deleteTaskFiles` in `global/workflow/close.ts:259-374` still checks worktree clean (`readStatus`), tracked/ignored classification, and runs `git rm` + `commit --only`. Repeated/partial close paths (`finishClosedTask` / `recoverPartialClose`, `close.ts:381-531`) also read git status.
- Discussion convention already requires writing human-decision items into `## Open decisions` before continuing: `global/prompts/plan-start-conventions.md:12`.
- Idle loop already tracks `userTurn` on real prompt events and a plan content hash in idle state (`global/host/idle-loop.ts:368-460`, `482-509`), and only checks plans in Discussing status; it currently only checks section contract, not whether the discussion changed the plan.
- `plan-start-conventions.md` is injected into session system prompt via `global/host/hooks.ts:208-222`; `global/lib/plugin-files.ts:101` reads it as conventions.
- Full review criterion 12 already requires size/abstraction checks (`global/prompts/code-review.md:55`), but is prose judgment; fast review explicitly skips criteria 12-14 (`global/prompts/code-review-fast.md:30`); `/code` prompt has no size self-check (`global/prompts/code.md:8`).
- `handleSessionIdle` in `global/host/idle-loop.ts:284-461` is ~178 lines, above the skill's ~60 line guideline; repo `npm test` is only `vitest run` and has no function-size check (`package.json:39-41`).
- TypeScript 7 package only exposes version metadata, no JS compiler API (`node -e` check), so a custom AST script would need another parser or ESLint/oxlint.
