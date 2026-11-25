# AGENTS.md

本仓是全局工作流的 core 仓：流程文档、模板、检查器、agent / command 提示词只在这里维护一份；消费仓不复制（见 `README.md`）。

## 项目事实

- 环境：Windows + PowerShell 7、Node.js 20+；本仓没有 CI，门禁都是本地命令。
- `workflow/`：`core.md`（每次会话由 `instructions` 加载的流程核）、`task-workflow.md`（流程本体）、`templates/`、`scripts/`、`reader-test-card.md`。
- `global/agents/`、`global/commands/`：安装时复制到 `~/.config/opencode/`；源文件里的 `{{CORE}}` 由 `install.ps1` 替换成 core 仓的绝对路径。
- `.opencode/commands/reader-test.md`：只在 core 仓可用的读者测试入口。
- `docs/`：只放本仓自己的任务脚手架（plan / memory），不往这里搬消费仓的规范。

## 门禁

- 改 `workflow/scripts/`、`package.json`、`package-lock.json`：`npm test`（vitest run）必须绿。
- 改 `workflow/` 或 `.opencode/commands/reader-test.md` 里的流程文档：读者测试是门，**由人发起**；agent 只准备材料、按结论整改，不自行运行（判定口径见 `workflow/reader-test-card.md`）。
- 改 `global/agents/` 或 `global/commands/`：重跑 `pwsh -File install.ps1` 才在全局会话里生效；升级前确认没有本地改过的同名副本。
- 文档机械检查（在本仓根跑，阈值见 `workflow/task-workflow.md`）：
  - `node workflow/scripts/precheck.mjs <task> --root .`
  - `node workflow/scripts/plan-lint.mjs <task> --root .`
  - `node workflow/scripts/doc-lint.mjs --root .`
- 没有 `todo-*.md` 的任务时，带 `<task>` 的两条不适用。
