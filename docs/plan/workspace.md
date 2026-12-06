# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: e10ffbf5ffca40142f30781c3ceeeddbc6a5c8d9

## Goal

让机器评审通过后的「小改」不必先回 `/code`：人类直接让模型改动，改完用 `/code-review` 重开实施评审，状态由命令写回。

## Open decisions

- None

## Requirements

- 状态为 `Implementation approved` 时，人直接要求模型改代码或测试，模型直接改，不要求先运行 `/code`。
- 改完后运行 `/code-review`，命令把 `> Workflow status` 写回 `Implementation review` 并交接评审；评审 `pass` 后插件写回 `Implementation approved`。
- 重开评审覆盖 `> Review baseline` 以来的全量 diff 和未跟踪文件，包含刚改的文件；评审记录从新的一轮开始，不沿用上一轮的已读范围。
- 状态为 `Implementation approved` 时运行 `/code` 不再提示「把状态手工改回 `Implementing`」，而是说明小改直接改后用 `/code-review` 重开。
- `global/prompts/plan-start-conventions.md` 里两处「实现只从 `/code` 开始」的规则（写入门禁段、讨论阶段的启动判定）都只约束批准前；`docs/waypoint-design.md` 的状态表与命令说明包含这条重开入口。
- `Knowledge captured` 之后的变更仍按新一轮（`/plan-start` 自动重置），本次不新增入口。

## Approach

- 状态闸门：`decideCodeReview` 在 `Implementation approved` 下继续并写回 `Implementation review`；`decideCode` 在该状态下仍停，只换文案；其余分支不变。
- 评审范围：重开视为新的一轮，评审记录中「已读范围」清空，按 baseline 全量重审；`--fast` 本来就是单轮全量，不改。
- 常驻规则与文档：`global/prompts/plan-start-conventions.md` 的写入门禁段与讨论阶段启动判定同批限定为批准前；状态表、命令描述与 README 同步这条重开入口。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 中改：从 `Implementation approved` 重开 `/plan-review` |
| 2 | `Knowledge captured` 之后的返工入口 |
| 3 | 改动后未重审时的状态自动降级（已定为不降级） |
| 4 | 写入门禁的覆盖范围 |
| 5 | `/code` 在 `Implementation approved` 下直接续做 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/status.ts` | `decideCodeReview` 增加 approved → `Implementation review` 的重开；`decideCode` 换掉「改回 `Implementing`」文案 |
| `global/workflow/status.test.ts` | 状态矩阵与文案断言 |
| `global/workflow/commands.test.ts` | `/code-review` 重开交接与 `/code` 文案 |
| `global/prompts/code-review.md` | 重开按新的一轮、全量范围评审；记录已读范围清空 |
| `global/prompts/plan-start-conventions.md` | 写入门禁段与讨论阶段的启动判定都限定为批准前 |
| `global/plan-start-conventions.test.ts` | 启动判定与写入门禁段的作用域断言 |
| `global/index.ts` | `/code` 命令描述补重开入口 |
| `docs/waypoint-design.md` | 状态表补重开入口 |
| `README.md` | 命令说明补重开路径 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI `/code-review` | `Implementation approved` 下停止并指向 `/plan-sediment` | 写回 `Implementation review` 并交接评审 | 人类、agent 会话 | added：原先只能停的路径现在可用；已通过时的 `pass` 幂等不变 |
| C2 | tool·CLI `/code` | `Implementation approved` 下提示「把状态改回 `Implementing`」 | 提示直接改后用 `/code-review` 重开 | 人类、agent 会话 | 仅文案变化，行为不变 |

## Follow-ups

- None
