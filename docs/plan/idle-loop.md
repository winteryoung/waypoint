# Plan: idle-loop

> Memory: `docs/memory/idle-loop.md`

> Workflow status: Knowledge captured
> Review baseline: f900d6fcc2ea1556f3448d71b4ff82d5bb75a90d

## Goal

在 `Discussing` 状态的会话里，模型每轮回复结束时自动检查 plan 对契约的满足情况，不满足就追加一轮让模型修改，且不显著增加会话成本。

## Open decisions

- None

## Requirements

- 仅当主会话有激活任务且 plan 的 `Workflow status` 为 `Discussing` 时生效；其他状态、子会话、无激活任务的会话都不检查、不注入。
- 用户在 `Discussing` 会话收到模型回复后，插件自动检查 plan 的机械项（固定区块、占位符、`- None`、空表格行等），不要求用户运行任何命令；当 `## Requirements` 或 `## Approach` 达到体积信号时，还判断其是否超出“只列可验收条件 / 只写机制结论”的契约（冗长、实现细节、理由混入）。
- 检查不满足时，插件自动向当前会话追加一条修改指令让模型修改，模型修改后自动再次检查；同一 plan 的连续自动修改不超过 2 轮，检查通过、plan 内容与上一轮相同（模型未改动）或达到上限就停止，不无限追加回合。
- 命令触发的 handoff（如 `/plan-start`）不会启动自动修改；用户对话回合和已启动的修复链才会触发。
- 检查成本不随对话增长：同一 plan 内容未变化时复用上次检查结论，不重复产生判断模型调用；判断契约符合性时只读取 plan 的相关区块，不携带会话历史。
- 不依赖任何 `experimental.*` API；若上游改动所用公开接口，项目的类型检查或测试失败即可发现。

## Approach

在会话空闲时增加一层插件驱动的校验循环：监听公开事件 `session.idle`，用 `prompt` hook 标记用户回合，并由插件在命令触发 handoff 时显式写入抑制标记，避免命令 handoff 启动自动修改（已启动的修复链由已存状态继续）；校验不满足时用 `synthetic` 注入指令让模型继续，并把轮数、上次 plan 内容哈希与上次检查结论存入插件 storage；真正的模型回合仍由 OpenCode 的 agent loop 执行。

校验分两段：代码校验固定区块、占位符、`- None` 与空表格行；语义校验只在 plan 哈希变化且 `Requirements`/`Approach` 达到体积信号时调用 `ctx.session.generate`，用仅含相关区块的短提示判断臃肿并给出要删的具体内容，模型判定作为唯一语义依据；该调用必须实测不携带会话历史，若附带历史则改用等价的隔离生成路径。

修改指令与判定提示放在 `global/prompts/`；写权限仍由现有 write gate 限定在 plan 与 memory，状态行不改。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改变现有命令行为、状态机与 `/plan-review` 流程 |
| 2 | 不修改 OpenCode 自身的 agent loop，也不接管模型回合 |
| 3 | 不在 `Discussing` 之外的状态自动追加模型回合 |
| 4 | 不使用 `experimental.idle` 等实验性钩子 |

**Touch points**

| Path | What to do |
|---|---|
| `global/index.ts` | 注册空闲校验的订阅与钩子 |
| `global/host/idle-loop.ts` | 空闲触发、用户回合与命令抑制标记、轮数上限与 storage 状态 |
| `global/workflow/plan-contract.ts` | plan 区块结构校验与体积信号 |
| `global/prompts/plan-idle-fix.md` | 给模型的修改指令模板 |
| `global/prompts/plan-idle-judge.md` | 语义臃肿判断的提示模板 |
| `global/host/idle-loop.test.ts` | 规范与行为测试（含公开 API 绑定） |

## Follow-ups

- None
