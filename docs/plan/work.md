# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: bbbf188bc8683b73541ab2e272a7db7139733c24

## Goal

在实现前的受门禁状态下允许写入项目的 Backlog 文件 `docs/backlog.md`，不被写门禁拦截。

## Open decisions

- None

## Requirements

- 当任务状态为 `Discussing`、`Plan review` 或 `Plan approved` 时，主会话通过 `write`、`edit` 或 `patch` 创建或修改会话工作区内的 `docs/backlog.md` 不被写门禁拒绝；修改工作区内其他非计划/记忆文件仍被拒绝。
- 写门禁放行的 Backlog 路径固定为会话工作区根目录下的 `docs/backlog.md`（与仓库现有文件一致），不放行其他路径或同名子目录文件。
- 写门禁拒绝其他路径时，返回的拒绝提示说明实现前可写的范围包含 `docs/backlog.md`，不再声称只允许写当前任务的计划与记忆。
- `global/prompts/plan-start-conventions.md` 的写门禁约定与 `docs/waypoint-design.md` 的 Write gate boundary 描述同步包含 Backlog 文件。

## Approach

在写门禁的路径豁免集合中加入项目 Backlog 文件，放行范围与现有受门禁状态一致，拒绝提示文案与模块注释同步说明该豁免；同步更新写门禁的约定与设计文档，保持单一事实来源。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改变 `docs/backlog.md` 的文件格式或内容规范 |
| 2 | 不放宽计划、记忆以外其他工作区文件的写入门禁 |
| 3 | 不改变 subagent、工作区外路径及非激活会话的放行规则 |

**Touch points**

| Path | What to do |
|---|---|
| `global/host/write-gate.ts` | 在路径豁免中允许 Backlog 文件，并同步拒绝提示与注释 |
| `global/host/write-gate.test.ts` | 补充放行与拒绝的测试 |
| `global/prompts/plan-start-conventions.md` | 同步写门禁允许写入的文件范围 |
| `global/plan-start-conventions.test.ts` | 同步对写门禁约定文本的断言 |
| `docs/waypoint-design.md` | 同步 Write gate boundary 的说明 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI | 实现前写门禁只允许写当前任务的计划与记忆 | 在 `Discussing`、`Plan review`、`Plan approved` 状态下额外允许写 `docs/backlog.md`，拒绝提示同步列出该文件 | 主会话中的 `write`/`edit`/`patch` 调用及被拒提示 | compatible |

## Follow-ups

- None
