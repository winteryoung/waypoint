# Working memory: idle-loop

## API research

- Idle has no non-experimental hook. `SessionHooks` in `node_modules/@opencode/plugin/dist/promise/session.d.ts:196-213` lists `"experimental.idle": SessionIdle`; its doc comment says input admitted by the hook (such as a synthetic message) runs in the same execution instead of the Session going idle.
- Stable alternative: public event `"session.idle"` exists in the event union (`node_modules/@opencode/client/dist/promise/client.d.ts:393`, protocol `dist/groups/event.d.ts:6331`) and can be subscribed through `ctx.event.subscribe({ types: ["session.idle"], signal })` (plugin server docs, Events section).
- `ctx.session.synthetic` accepts `{ sessionID, text, description, metadata, delivery, resume }` (`node_modules/@opencode/client/dist/effect/api/api.d.ts:269-280`); `resume: true` wakes an idle session.
- `ctx.session.generate({ sessionID, prompt })` returns `{ text, tokens, cost }` (`client.d.ts:297-301`, `api.d.ts:345-361`); it is a stable non-experimental transient generation call. `ctx.experimental.generate.text` explicitly creates no session and no history, but is experimental.
- The `prompt` session hook runs for user prompts and commands submitted through `session.prompt`, and does NOT run for synthetic messages (plugin server docs, Prompt admission section). This distinguishes user turns from plugin handoffs.
- Existing waypoint usage: `ctx.session.hook("context")` and `ctx.session.hook("compaction")` in `global/host/hooks.ts:149,277`; events subscribed for marker cleanup in `global/host/hooks.ts:325`; synthetic handoffs in `global/workflow/commands.ts:577,670` and `global/workflow/tasks.ts:529,585`.
- `/plan-start` in `Discussing` creates a template with placeholders and tells the model not to modify files; without a user-turn guard the first idle after `/plan-start` would immediately push edits. The prompt-hook marker is therefore required.

## Design notes

- Stable-only design avoids `experimental.idle`; using `session.idle` means a brief idle before `synthetic({ resume: true })` resumes, acceptable.
- Upstream breakage detection: project typecheck/tests bind the public event name, synthetic input, and generate shape; no experimental API is referenced, so an experimental removal does not affect this feature.
- Cost control: hash plan content; judge only when the hash changes and a size signal on Requirements/Approach triggers; reuse the last verdict otherwise; cap the automatic fix chain at 2 rounds.
- Semantic judge prompt sends only the Goal/Requirements/Approach excerpt. `@opencode/protocol` describes `session.generate` as "Generate transient text from the current session context without mutating session history", so it does read session context. Implementation isolates the judge request: the prompt carries `<!-- waypoint-idle-plan-judge -->`, and a stable `generate` session hook replaces `event.messages` with only the marker-bearing message and clears `event.system` and `event.tools`.
- Semantic judge criteria reuse the Requirements and Approach responsibilities from `global/prompts/plan-start-conventions.md` at runtime (`planJudgeContract` + `<conventions>` placeholder); `plan-idle-judge.md` no longer restates them.
- Mechanical contract checks live in `global/workflow/plan-contract.ts`; the semantic size signal is 800 visible characters in either Requirements or Approach; the automatic fix chain is capped at 2 rounds; idle state is stored under `idle/<sessionID>` with the plan hash and last verdict.
- Command handoff suppression is an in-memory marker shared by `makeCommand`, the `prompt` hook and the `session.idle` listener; it is set while a waypoint command runs and consumed by the next idle event or cleared when the command fails.
- Write tool was blocked by Plan-mode restrictions when drafting; this file and the plan are written after leaving Plan mode.
