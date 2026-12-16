# Plan: plan-idle-compression

> Memory: `docs/memory/plan-idle-compression.md`

> Workflow status: Implementation approved
> Review baseline: 52d7aa1853fe53018f69ecb9226da7bed08445ab

## Goal

让 idle 自动计划检查在 `Requirements` 或 `Approach` 超长时真正要求并引导压缩到阈值内，同时保留验收条件、把细节移到 memory。

## Open decisions

- None

## Requirements

- 当 `Requirements` 或 `Approach` 的可见字符数达到 800 阈值且 plan hash 变化时，讨论会话进入 idle 后用户会收到自动修正消息，消息指明超长章节、当前长度，并要求压到 800 以内。
- 自动修正消息说明只保留验收条件与变更骨架，把理由、被否方案、实现细节和测试枚举移入 memory，不删除仍属于本任务的验收条件。
- 超长章节即使语义 judge 返回 PASS 仍会被判为问题；语义 judge 也有问题时，两类问题合并在同一条修正消息里。
- 自动修正仍最多 1 轮；plan hash 未变化时不重复检查，相同 plan hash 复用上次检查结果（包括长度问题）。
- 自动化测试覆盖 800 边界、单/双章节超长、judge PASS 仍失败、问题合并、结果缓存与修正消息指引。

## Approach

把章节长度从仅触发语义 judge 的信号升级为可执行的契约问题，并让修正提示词明确压缩去向。

- 长度问题由 `PLAN_SECTION_SIZE_SIGNAL` 统一生成，idle 检查将它与机械、语义问题合并后交给现有修正链，不新增触发路径。
- 语义 judge 仍只判章节职责；修正提示词补充“细节移入 memory、保留验收条件”的约束，沿用现有 plan/memory 路径占位符。
- 现有轮数上限、hash 去重与 `lastCheck` 缓存语义不变，缓存的问题列表包含长度问题。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 调整 800 阈值数值或自动修正 1 轮上限 |
| 2 | 改动 idle 触发钩子、命令交接或 `session.deleted` 清理逻辑 |
| 3 | 调整 plan review 或其他命令的校验规则 |
| 4 | 达到 1 轮上限后向用户发送停止说明（保持静默清除修正链） |
| 5 | 给语义 judge 增加 memory 输入或新的判定标准（judge 仍只判章节职责） |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/plan-contract.ts` | 生成章节超长问题并保留现有语义检查入口 |
| `global/host/idle-plan.ts` | 合并长度问题与机械、语义问题 |
| `global/prompts/plan-idle-fix.md` | 补充移入 memory、保留验收条件的修正指引 |
| `global/prompts/plan-idle-judge.md` | 明确长度由机械检查负责，judge 只判职责 |
| `global/host/idle-loop-contract.test.ts` | 覆盖长度问题与边界 |
| `global/host/idle-loop.test.ts` | 覆盖 judge PASS 仍修正、问题合并与消息内容 |
| `global/host/idle-loop-confirmation.test.ts` | 覆盖缓存结果包含长度问题 |

## Follow-ups

- `experimental.idle` 等实验性 API 失效时的可观测性（启动自检、可见告警或版本绑定）
