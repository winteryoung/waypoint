# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 1ee8bca5d82cca9e79294af565c56e2ca444546b

## Goal

删除上下文检查点功能，让讨论期的写入门禁在拒绝时说明临时调研文件的退路，并把“保护缓存前缀”写成项目的常驻规则。

## Open decisions

- None

## Requirements

- 活动任务的会话在任何 token 用量、任何状态下都不再出现检查点指令，不会要求停止调研或等待人类答复。
- 会话中途的 system 提示不再因 token 阈值发生变化：检查点相关的注入完全消失。
- 配置里的 `contextCheckpoint` 不再产生任何行为；旧配置保留该键时不报错、也不触发检查点。
- 仓库中不再保留检查点的提示词、模块、标记读取与清理逻辑及其测试。
- 会话删除时仍清理 active、auto-fast、compaction 三个标记，其它标记行为不变。
- 讨论期在工作区内对 plan、memory 以外的 `write`/`edit`/`patch` 调用仍仅该次被拒，拦截状态、路径判定与放行集合不变。
- 上述拒绝消息说明临时调研文件可以写到工作区外，或由 shell 命令生成。
- `AGENTS.md` 增加一条常驻规则：本项目的设计必须保护缓存前缀，`/plan-start` 之后会话的 system 提示不得变化。
- `docs/options.md` 不再列出 `contextCheckpoint`；`npx tsc --noEmit` 与完整测试套件通过。

## Approach

删除检查点模块与其提示词：`global/host/context-checkpoint.ts`、对应测试和 `global/prompts/context-checkpoint.md` 整文件移除。

`global/host/hooks.ts` 的 context hook 只保留 conventions 与语言注入，不再读取会话消息、不测量 token、不注入检查点指令；`startMarkerCleanupWatch` 不再清理检查点标记。

`global/host/session.ts` 删除检查点的存储键、标记类型、解析与清理函数；`docs/options.md` 删除该配置项的行与章节，本次不新增迁移代码。

写入门禁只改提示：拦截状态、路径规则与放行集合不变，只在拒绝消息里补充临时调研文件的退路。

`AGENTS.md` 增加一条常驻规则：本项目的设计必须保护缓存前缀，`/plan-start` 之后会话的 system 提示不得变化；需要动态到达模型的内容放进消息，而不是 `system`。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 改动写入门禁的拦截状态、路径判定或放行集合，或新增工作区内临时目录 |
| 2 | 改动压缩交接摘要、语言注入、自动快速评审或其它标记的机制 |
| 3 | 引入 synthetic 或任何其它检查点替代投递方式 |
| 4 | 改动 `docs/waypoint-design.md`（已没有检查点一节） |
| 5 | 改动 `AGENTS.md` 中已有的其它规则 |

**Touch points**

| Path | What to do |
|---|---|
| `global/host/hooks.ts` | 移除检查点测量、注入与标记读写，更新注释 |
| `global/host/hooks.test.ts` | 删除检查点用例，调整删除会话时的标记清理断言 |
| `global/host/session.ts` | 删除检查点前缀、标记类型、解析与清理函数 |
| `global/host/context-checkpoint.ts` | 删除 |
| `global/host/context-checkpoint.test.ts` | 删除 |
| `global/prompts/context-checkpoint.md` | 删除 |
| `global/host/write-gate.ts` | 拒绝消息补充临时调研文件退路，判定不变 |
| `global/host/write-gate.test.ts` | 断言拒绝消息包含退路说明 |
| `AGENTS.md` | 增加“保护缓存前缀、`/plan-start` 后 system 不得变化”的常驻规则 |
| `docs/options.md` | 删除 `contextCheckpoint` 行与章节 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | configuration | `contextCheckpoint` 可配置，达到阈值时注入检查点 | 配置项不存在；任何值都被忽略，不再有检查点 | 插件用户 | breaking |
| C2 | tool·CLI | 写入门禁的拒绝消息只说明状态与 `/code` | 同一条消息另说明临时调研文件可放工作区外或由 shell 生成 | 会话中的编码代理 | compatible |

C1 的迁移：从配置中删除 `contextCheckpoint`；旧键会被忽略，无需代码迁移，检查点行为不再存在。

## Follow-ups

- None
