# Plan: bugfix

> Memory: `docs/memory/bugfix.md`

> Workflow status: Knowledge captured
> Review baseline: a3153c86e544f6c414c258a69048b4a5401dc8a4

## Goal

修复讨论中的会话在 `/plan-start` 之后自动计划检查没有运行的问题，使后续真实用户轮次能恢复检查并在大区块变化时触发语义 judge。

## Open decisions

- None

## Requirements

- 在 `/plan-start` 启动的 Discussing 会话中，真实用户消息结束并进入 idle 后，系统会保存该轮 idle 状态并按现有规则检查计划；当 Requirements 或 Approach 达到 800 字符且计划较上次检查有变化时，用户能在会话中观察到语义 judge 的结果或相应的自动修正/讨论确认消息。
- 即使命令交接后的首个 idle 事件丢失、重复，或插件重载、多个实例并存，下一次真实用户轮次仍会写入新的 idle 状态并恢复检查，不会永久处于被抑制状态。
- 命令交接自身产生的 synthetic 提示与 idle 仍被抑制，不会自动触发计划检查。
- 现有 idle loop 规则保持不变：只在主会话、有活跃任务且 plan 状态为 Discussing 时检查；自动修正最多 2 轮；计划未修改时只发一次讨论确认；相同 plan hash 复用语义 judge 结果。

## Approach

把 idle loop 的会话状态和命令交接抑制从进程内存收拢到持久化会话状态，以真实用户轮次作为恢复检查的可靠入口。

- 以 `idle/<sessionID>` 的持久状态作为唯一事实来源，保存用户轮次、链式修正、最近检查结果和交接抑制信息，使插件重载或多实例看到同一份状态。
- 抑制只绑定 `/plan-start` 等命令交接产生的那一轮，并在该轮对应 idle 上消费；真实用户消息到来时清除遗留抑制并记录新的用户轮次。
- `prompt` 和 `session.idle` 的处理保持幂等，单次事件缺失或重复不会让 session 卡死，后续真实用户轮次可自行恢复；命令交接轮次的 synthetic 提示仍被识别并忽略。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 调整 800 字符阈值或语义 judge 的提示词 |
| 2 | 改变 `/plan-start` 等命令的参数、状态流转提示和对外文案 |
| 3 | 改动计划契约检查、write gate 或上下文预算等无关逻辑 |
| 4 | 在当前真实会话上直接人工触发计划检查来做验收 |

**Touch points**

| Path | What to do |
|---|---|
| `global/host/idle-loop.ts` | 持久化抑制状态，区分命令交接轮次与真实用户轮次，保证后续用户轮次可恢复检查 |
| `global/workflow/commands.ts` | 如需要，记录命令交接 synthetic 提示的身份，供 idle loop 区分交接轮次 |
| `global/host/idle-loop.test.ts` | 补充抑制状态跨重载/漏事件恢复、真实用户轮次触发语义 judge 的回归测试 |

## Follow-ups

- None
