# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured

## Goal

让 `/plan-review` 能对状态已经是 `Plan approved` 的计划重新发起评审。

## Open decisions

- None

## Requirements

- 状态为 `Plan approved` 时，`/plan-review` 与 `/plan-review --fast` 都不再拒绝，而是把状态改为 `Plan review` 并发出对应评审提示。
- 重审通过后状态回到 `Plan approved`；重审失败则保持 `Plan review`，修正计划后可再次运行 `/plan-review`。
- 状态为 `Implementing` 及之后时，`/plan-review` 仍拒绝并给出原有的下一步命令。
- 状态为 `Discussing` 时的首次评审行为保持不变。
- README 的命令表、README 的工作流状态表，以及 `docs/waypoint-design.md` 的状态表，都写明 `/plan-review` 可从 `Plan approved` 重入并退回 `Plan review`。

## Approach

一句话：只放宽计划评审门禁的入口状态，复用现有的“写状态后交接”流程。

- 门禁：`decidePlanReview` 收到 `Plan approved` 时返回继续并把下一状态定为 `Plan review`，而不是停下指向 `/code`。
- 状态写回：沿用 `runTransitionCommand` 的先改写状态再交接提示的顺序；重审期间状态为 `Plan review`，与现有评审失败与通过写回规则一致。
- 文档：只改 README 命令表、README 状态表与设计文档状态表中记录 `/plan-review` 入口和 `Plan approved` 下一步的单元格，不改状态顺序与命令列表。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不允许从 `Implementing` 及之后状态启动计划重审 |
| 2 | 不改变 `waypoint_message` 的 pass/fail 写回规则 |
| 3 | 不新增 `/plan-review` 的参数或新命令 |

**Touch points**

| Path | What to do |
|---|---|
| `global/status.ts` | 门禁接受 `Plan approved`，返回继续并写回 `Plan review` |
| `global/status.test.ts` | 更新该状态的期望，并覆盖重审入口 |
| `global/index.test.ts` | 覆盖命令从 `Plan approved` 进入重审并交接 |
| `README.md` | 更新命令表与工作流状态表的入口说明 |
| `docs/waypoint-design.md` | 同步工作流状态表的入口说明 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI | `/plan-review` 只接受 `Discussing` 和 `Plan review`；`Plan approved` 报错并指向 `/code` | 还接受 `Plan approved`，先写回 `Plan review` 再开始重审 | 使用 `/plan-review` 的人与 agent | compatible |

## Follow-ups

- None
