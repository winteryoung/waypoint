# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: 5fa38136328f95d6f7f4e1d6dc1c2028eb47badc

## Goal

精简 Waypoint 工作流：移除 `/plan-sediment` 知识沉淀环节，并移除 `/plan-start` 的无参数默认目标与原地重置行为。

## Open decisions

- None

## Requirements

- 工作流不再提供 `/plan-sediment` 命令与知识沉淀提示词，也不再写入 `Knowledge captured`。
- `code-review.result` 的 `pass` 停在 `Implementation approved`；该状态可直接运行 `/plan-close`，不再经过知识沉淀。
- `/plan-close` 的入口改为 `Implementation approved`，保留普通路径的干净工作区校验、任务文件已跟踪检查和自动提交删除，保留 `--force` 跳过状态门与 git 检查直接删除；两条路径都继续要求 `## Open decisions` 与 `## Follow-ups` 为 `- None`。
- `/plan-start` 未提供任务名或计划路径时直接失败并列出候选项，不再用当前会话的 active task 作为默认目标。
- `/plan-start` 不提供 `--force`，不再自动重置 `Knowledge captured` 任务，也不覆盖已有计划与记忆文件；已有任务只读加载。
- 帮助文档、安装检查与测试覆盖新命令集、缩减后的状态流转、关闭前置与 `/plan-start` 参数错误。

## Approach

- 收缩状态机与命令注册：删除 sediment 相关命令、提示词、导出和测试；状态序列止于 `Implementation approved`，`code-review` 通过状态与 `/plan-close` 入口都改为该状态。关闭保留现有普通/`--force` 的 git 分工与章节清空校验。
- `/plan-start` 只接受显式目标，删除 active task 回退、`--force`、`Knowledge captured` 自动重置分支、reset 覆盖逻辑及 reset 专用 handoff/compaction；现有任务只读加载，缺失文件按模板创建。
- 同步 `AGENTS.md`、README、设计与压缩文档、安装检查和测试，移除对 sediment、`Knowledge captured`、无参数启动和 reset 的引用。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不新增知识沉淀的替代命令，也不自动把 Open decisions / Follow-ups 转为新计划或 backlog |
| 2 | 不修改计划模板的章节结构 |
| 3 | 不修改计划评审与实现评审的判定、结论或报告协议 |
| 4 | 不自动改写已有任务文件；仅保留 `/plan-close` 既有的删除与提交行为 |

**Touch points**

| Path | What to do |
|---|---|
| `AGENTS.md` | 更新工作流状态列表，移除 `Knowledge captured` |
| `README.md` | 更新流程步骤、关闭说明与跨轮复用/reset 说明 |
| `docs/waypoint-design.md` | 更新状态表、关闭入口与跨轮复用设计 |
| `docs/compaction.md` | 移除 `/plan-sediment` 与 reset handoff 的压缩说明 |
| `global/index.ts` | 移除 sediment 命令注册并更新命令描述 |
| `global/index.test.ts` | 更新命令清单断言 |
| `global/index-sediment.test.ts` | 删除 knowledge capture 提示词测试 |
| `global/workflow/commands.ts` | 移除 sediment 导出与 `--force` 启动相关导出 |
| `global/workflow/commands-args.ts` | 移除 sediment 常量与参数解析引用 |
| `global/workflow/commands-sediment.ts` | 删除 `/plan-sediment` 实现 |
| `global/workflow/commands-sediment.test.ts` | 删除对应测试 |
| `global/workflow/commands-review.test.ts` | 更新实现评审配置与状态夹具 |
| `global/workflow/commands-fast-compact.ts` | 更新错误提示中的新轮次说明 |
| `global/workflow/status.ts` | 移除 `Knowledge captured`、`decideSediment` 及相关 gate 分支，更新关闭入口 |
| `global/status.test.ts` | 调整状态流转与关闭 gate 测试 |
| `global/host/message-tool.ts` | 更新 `code-review.result` 通过后写入的目标状态 |
| `global/host/message-tool-review.test.ts` | 更新审查通过后的状态与并发竞争测试 |
| `global/host/write-gate.test.ts` | 更新状态矩阵夹具 |
| `global/host/hooks.ts` | 更新 compaction 标记来源注释 |
| `global/prompts/code-review.md` | 将通过后的下一步指引改为 `/plan-close` |
| `global/workflow/task-start.ts` | 强制显式目标任务，移除无参数回退、`--force` 与自动重置分支 |
| `global/workflow/task-documents.ts` | 删除 `resetDocuments` 并更新文档准备注释 |
| `global/workflow/tasks.ts` | 移除 `FORCE_START_FLAG` 导出 |
| `global/workflow/tasks.test.ts` | 更新无参数、已有任务加载与 reset 移除测试 |
| `global/workflow/tasks-force.test.ts` | 删除 `/plan-start --force` 专用测试 |
| `global/workflow/commands-close.ts` | 调整关闭入口与错误指引 |
| `global/workflow/close-common.ts` | 移除对 `/plan-sediment` 的指引，保留章节清空校验 |
| `global/workflow/close-normal.ts` | 保留 git 安全关闭路径与章节校验 |
| `global/workflow/close-force.ts` | 保留强制删除路径与章节校验 |
| `global/workflow/commands-close.test.ts` | 更新关闭状态与章节前置测试 |
| `global/workflow/close.test.ts` | 更新章节校验与关闭测试 |
| `global/workflow/close-recovery.test.ts` | 更新关闭夹具状态 |
| `global/prompts/plan-sediment.md` | 删除 knowledge capture 提示词 |
| `global/prompts/plan-sediment-conservative.md` | 删除 conservative 补充提示词 |
| `scripts/install.test.mjs` | 更新安装产物中已删除提示词的检查 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI | `/plan-sediment [--conservative]` 存在 | 命令移除 | 用户与模型 | breaking；移除后不再提供知识沉淀命令，按 `Implementation approved` 后直接关闭的流程使用 |
| C2 | tool·CLI | `/plan-start [--force] [task]`，无参数沿用 active task，`Knowledge captured` 自动重置 | `/plan-start` 后必须跟一个任务名或计划路径；不提供 `--force` 或原地重置，已有任务只读加载 | 用户与模型 | breaking；调用方需显式传任务名或计划路径，重启任务先 `/plan-close` 删除文件再 `/plan-start` |
| C3 | data | 状态序列包含 `Knowledge captured`，`/plan-close` 仅接受该状态 | 状态序列止于 `Implementation approved`，关闭入口改为该状态；两节清空校验保留 | 计划文件与插件 | breaking；旧 `Knowledge captured` 任务可手工改为 `Implementation approved` 或使用 `/plan-close --force`，回滚为还原本次提交 |
| C4 | tool·CLI | `/plan-close` 普通路径检查干净工作区与已跟踪文件并自动提交删除，`--force` 跳过状态门与 git 检查，两条路径都检查两节清空 | 普通路径与 `--force` 的 git 分工不变，入口状态改为 `Implementation approved`，两条路径继续检查两节清空 | 用户与模型 | breaking；入口状态迁移见 C3，命令选项和 git 行为不变 |

## Follow-ups

- None
