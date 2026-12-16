# Plan: bugfix

> Memory: `docs/memory/bugfix.md`

> Workflow status: Implementation approved
> Review baseline: 52d7aa1853fe53018f69ecb9226da7bed08445ab

## Goal

让讨论中的会话在模型回合结束、进入 idle 时稳定触发自动计划检查，使超出长度信号或违反契约的计划能够收到自动修正或讨论确认消息。

## Open decisions

- None

## Requirements

- 在沿用现有规则（主会话、存在活跃任务、plan 状态为 `Discussing`、无执行中命令）的前提下，真实用户消息或自动修正回合结束后，会话进入 idle 时会执行计划检查，用户能在会话中看到语义 judge 结果对应的自动修正消息或讨论确认消息。
- 自动修正最多 1 轮、plan hash 未变化时不重复检查、相同 plan hash 复用上次检查结果的现有规则。
- 会话被删除时，`idle/<sessionID>` 的持久状态仍会被清理。
- 自动化测试不再断言触发源是 `session.idle` 事件，并覆盖新触发钩子的注册、执行与删除清理路径。

## Approach

把 idle 计划检查的触发点从订阅 `session.idle` 事件改为注册宿主的 `experimental.idle` 会话钩子，其余检查与持久状态逻辑保持不变；`session.deleted` 事件只保留用于清理状态。同步调整 idle 相关的测试桩与契约断言，使测试覆盖钩子触发路径而不是事件推送路径。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 调整 800 字符阈值、计划契约规则或语义 judge 提示词 |
| 2 | 修改命令交接抑制逻辑或 `/plan-start` 等命令行为 |
| 3 | 改动 marker cleanup 等其它事件订阅路径 |

**Touch points**

| Path | What to do |
|---|---|
| `global/host/idle-events.ts` | 注册 `experimental.idle` 钩子并触发 `handleSessionIdle`；事件订阅只保留 `session.deleted` |
| `global/host/idle-loop-events.test.ts` | 更新测试桩与契约断言，覆盖钩子触发和删除清理 |
| `global/host/idle-loop*.test.ts` | 如测试桩受钩子注册影响，同步调整 |

## Follow-ups

- None
