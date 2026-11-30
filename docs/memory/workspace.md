# Working memory: workspace

## Where the "no commit" rules live (research, 2026-12-01)

Commands run: `git log --oneline -12`, `git show b74fe39`, `rg`-equivalent grep over `global/` and `docs/` for `commit|git add|提交`.

Inventory of model-visible text that forbids committing (`global/`):

| Location | Text | Role receiving it |
|---|---|---|
| `global/prompts/plan-start-conventions.md:23` | "change no code and commit nothing" | main session, Discussing |
| `global/prompts/plan-start-conventions.md:32` | "tell it to stay read-only and not commit" | `explore`/`general` child |
| `global/prompts/plan-sediment.md:10` | "do not `git add`, `git commit`, or `git push`" | main session |
| `global/prompts/plan-sediment.md:60` | "`/plan-sediment` never runs `add` or `commit`" | main session |
| `global/prompts/plan-sediment.md:66` | "Do not commit knowledge capture: the user does `add` and `commit`" | main session |
| `global/prompts/plan-sediment.md:67` | "`/plan-close` refuses to delete … do not work around it" | main session |
| `global/prompts/plan-review.md:12` | "must not modify files, commit, or run tests" | review child |
| `global/prompts/plan-review-common.md:23` | "Do not `git add`, `git commit`, or `git push`." | main session |
| `global/prompts/code-review.md:12` | "must not modify files, commit, or run tests" | review child |
| `global/prompts/code-review-common.md:23` | "Do not `git add`, `git commit`, or `git push`." | main session |
| `global/prompts/code-auto-review.md:16` | "do not … commit, or start a review" | coding child |
| `global/commands.ts:438` | "do not read, modify, commit, or delete any files" | main session (`/plan-close` relay) |
| `global/commands.ts:368` | comment "commits nothing" | code only, not model-visible |
| `docs/waypoint-design.md:23` | "the plugin never commits on the user's behalf" | doc; scoped to the `/plan-start` reset, not the model |

Delivery: prompt text goes out through `ctx.session.synthetic({ … delivery: "queue", resume: true })` (`global/commands.ts:251,402,433`, `global/tasks.ts:479,529`, `global/session.ts:303`). The model therefore sees it as user-role input.

Tests that assert the literal copy (will need updating if wording changes):
- `global/plan-start-conventions.test.ts:128-131` asserts the body contains "commit nothing"
- `global/plan-start-conventions.test.ts:197` asserts "stay read-only and not commit"
- `global/index.test.ts:714,1781` assert only that a "git add" hint exists (reset preconditions), unrelated to the ban
- No test asserts the `/plan-close` receipt string (`global/commands.ts:438`); it is free to reword.

## `/plan-close` receipt

- The command itself commits the deletions (`global/close.ts:70-90`, `commitDeletes`), so it is not a "nothing to commit" step. What needs fixing is that the receipt's list of forbidden actions has no scope and reads as if it also binds a later human request. Add `as part of this report`; do not drop any of the listed actions.
- Origin: introduced by `f2db0dd`; the plan there is `docs/plan/enh-plan-close.md:64` decision R13 — "成功报告用 `synthetic({ resume: true })`，提示词要求模型只转述", because `execute` returns `Promise<void>` (no return channel), `resume: false` is invisible in an idle session, and throwing would render as failure.
- So the guard is a **wake-up notification fence**, not a session-wide ban: `resume: true` wakes the model only to speak, and at that moment the task files are deleted and the worktree is clean, so reading errors, committing has nothing to stage, and deleting could hit unrelated files. That is why the scope fix is correct and why none of the four actions can be dropped.
- Code comment stating the same: `global/commands.ts:427`.

## Environment facts

- Test runner: `package.json` has `"test": "vitest run"`, lockfile is `package-lock.json`, devDependencies are `@types/node`, `typescript`, `vitest`. There is no bun. Verified 2026-12-01 by reading `package.json`.

## Context

- `docs/backlog.md:9` already carries this exact question; commit `b74fe39` reworded it around the synthetic-delivery point. So this discussion is that backlog item being promoted; if it lands, the backlog line should be removed during sediment.
- `/plan-start` reset requires both task files tracked and committed, and `global/close.ts` does commit deletions itself — so "the plugin never commits" is only true of the reset path.

## Decisions

- 2026-12-01: 选 A —— 所有约束主会话自身的提交文案统一改为「默认不提交 + 人类可当场废止」；子代理只读文案不动。
- 2026-12-01: 状态行措辞不改（B）。
- 2026-12-01: 授权必须写成「只覆盖那一次、只暂存点名的路径」，否则「可当场废止」会被读成「松一次口之后就可以顺手提交」；这与「不许自动提交」是同一条底线的两面。
- 2026-12-01 方案复核：按 plan 约定，Scope 的 Not doing 与 Requirements 只留边界和可验收条件，理由回收到本文件的 Rejected alternatives。

## Rejected alternatives

- 只改 `/plan-sediment`、其余保持绝对：review 与 Discussing 同样会把人类困在「抗命」里，且同一条规则出现两套语气。
- 全部保持绝对、人类自己动手：正是用户抱怨的现状。
- 把提交约束抽进 `review-conclusion-common.md` 去重：该文件职责是「结论怎么定」，标题与测试（`global/index.test.ts:781-811`）都只认结论规则；两处 review-common 的重复在本次之前就存在，不在本任务扩大。
- 改状态行措辞：人类对状态行没有可兑现的替代动作，拒绝并指出「提交 pass 报告」这条路已是正确行为；改它要连带改 `global/index.test.ts` 的 6 处断言，收益不足。已由用户确认不改。
- 不改 `docs/waypoint-design.md`：该文档只描述插件代码行为（"the plugin never commits" 还只对 `/plan-start` reset 路径成立），与模型可见文案无关。
- 让 `/plan-close` 回执不再唤醒模型（`resume: false`）：空闲会话看不到，等于不报告；这正是 R13 当初否决的方向。

## Proposed wording

- 主会话通用句：`Default: do not \`git add\`, \`git commit\`, or \`git push\`. When the human asks you to commit, do it for that request only — it does not become your default afterwards — and stage only the paths the request covers; if those are unclear, ask first.`
- `/plan-sediment` 的收尾：`Remind the user to commit the capture themselves, or to tell you to. When they ask, stage only the plan and memory files and commit; that request covers that commit only.`
- `/plan-close` 回执：`Relay only these facts to the user; do not read, modify, commit, or delete any files as part of this report.`
- 保留一句「提交永远不会自动成为收尾动作」，避免模型把「人类可能要求」理解成「可以顺手提交」。

## Design conclusions reached in discussion

- The ban exists to stop the model from committing on its own initiative, not to stop a human from telling it to commit; the two are different objects and a single absolute ban conflates them.
- Because conventions arrive as user-role text, an absolute ban competes with a later, more specific, directly addressed human message and leaves the model no principled arbiter. "Human instruction wins" is the only stable reading order.
- The status line is a different class: it is not a risk guard but a single channel (only the plugin writes it from a report). A human has no legitimate way to set it by hand, so refusing and pointing at the report path is correct behavior; the wording stays as-is.
- Child agents (research / review / auto-review subagents) have no human channel; their read-only wording can stay absolute without creating the trap.
