# AGENTS.md

本仓正在原地搭一套「精简工作流」：规则不通过 `instructions` 常驻，由用户显式运行命令加载到当前会话；旧工作流已经卸载，旧文件只作历史，不再作为新流程的依据。

## Plan 的定位

Plan 是这个工作流唯一的人机接口，也是编码 agent 的交接面（Memory 只给 AI 读）；没有 Todo、没有批次，任务 Plan 放 `docs/plan/<task>.md`，骨架与格式以 `workflow/templates/plan.md` 为准。

## 当前状态

新一套只定了 Plan 模板，其余还没建。改之前先分清是新文件还是旧文件。

- **新**：`workflow/templates/plan.md`
- **待建 / 待改**：Memory 模板、流程文档、注入命令（暂名 `/flow`）、agent 与命令提示词、安装脚本
- **旧工作流（legacy）**：`workflow/core.md`、`workflow/task-workflow.md`、`workflow/reader-test-card.md`、`workflow/review-contract.md`、`workflow/templates/todo.md`、`workflow/scripts/*`、`global/*`、`.opencode/commands/reader-test.md`
- **旧任务脚手架**：`docs/plan/backref.md`、`docs/memory/backref.md`；它们是旧流程的产物，不是新 Plan 的样例。
- **已删除**：`README.md`、`install.ps1`、`todo-backref.md`（随旧工程卸载删除，不要按旧文档去找）

旧文件描述的是已卸载的旧流程。不要顺手改，也不要拿它们当新流程的规则来源；只有任务明确要求迁移或删除时才动。
