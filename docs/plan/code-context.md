# Plan: code-context

> Memory: `docs/memory/code-context.md`

> Workflow status: Knowledge captured
> Review baseline: 5ed66359598028a36cd81b38b88ab67e24c9da46

## Goal

让进入编码时的会话压缩只发生在计划讨论尚未被压缩的那一次过渡，其余进入编码的路径保持现状。

## Open decisions

- None

## Requirements

- 状态为 `Discussing` 时运行 `/code --skip-plan-review`，会话在收到编码指令前被压缩一次，摘要为固定 handoff 摘要，随后状态变为 `Implementing`。
- 状态为 `Plan review` 时运行 `/code --skip-plan-review`，不发生压缩。
- 状态为 `Plan approved` 时运行 `/code`，不发生压缩。
- 状态为 `Implementing` 时再次运行 `/code`，不发生压缩，已有实现上下文保留。
- 需要压缩的路径在压缩失败或会话无消息时仍照常送达编码指令；handoff 失败时压缩标记被清理。
- 其它命令的压缩行为不变：`/plan-review` 压缩，`/code-review --fast` 压缩，完整 `/code-review` 不压缩，`/plan-sediment` 不压缩。

## Approach

- 概览：`/code` 的压缩从固定关闭改为按原状态判定，判定规则仍定义在该命令的过渡配置里。
- 过渡配置的 `compact` 改为接收原状态的判定，`runTransitionCommand` 用读到的那份状态求值，压缩与失败时清理标记共用同一结果，避免判定与实际使用的状态分叉；现有的 `compact: fast` 与默认值折成同一种形状。
- `/code` 只在原状态为 `Discussing` 时压缩；`Plan review`、`Plan approved` 与 `Implementing` 均不压缩。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不处理 `/plan-start` 在同一已用会话中启动新任务时不压缩的情形 |
| 2 | 不改变 `/code` 的参数、状态闸门与提示词内容 |
| 3 | 不新增记录"是否已压缩过"的存储 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/commands.ts` | `compact` 形状、`/code` 的判定、相关注释 |
| `global/workflow/commands.test.ts` | 按入口拆分"是否压缩"的断言并补用例 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI | `/code` 在任何入口都不压缩会话 | 仅从 `Discussing` 进入编码时压缩一次 | 使用 `/code --skip-plan-review` 的会话 | compatible（参数与状态流转不变，只有从未压缩的入口多一次压缩） |

## Follow-ups

- None
