# Working memory: split-oversized-files

## Current state

- 规则来源：`global/prompts/code-size.md`（由 code-size 任务引入）。代码文件超过约 400 非空行触发检查；若含多个可独立命名的职责块则必须拆分，否则可给出具体理由保留。函数阈值：约 60 行、嵌套 3 层、7 个局部变量。
- 测量口径：`git ls-files` 中 `.ts/.mjs/.js/.json`（排除 `package-lock.json`），统计非空行（`Trim() -ne ''`）。命令：PowerShell 遍历 `git ls-files`。
- 超过 400 非空行的受控代码文件（共 11 个，2026-12-16 worktree 实测）：
  - `global/workflow/commands.test.ts` 1557
  - `global/host/idle-loop.ts` 870
  - `global/host/idle-loop.test.ts` 829
  - `global/workflow/commands.ts` 786
  - `global/host/message-tool.test.ts` 658
  - `global/workflow/close.ts` 603
  - `global/workflow/tasks.ts` 543
  - `global/host/hooks.test.ts` 535
  - `global/workflow/tasks.test.ts` 523
  - `global/workflow/close.test.ts` 482
  - `global/index.test.ts` 416
- 接近但未超阈值（392 非空行）：`global/host/session.ts`、`global/workflow/status.test.ts`，本任务不动。
- 职责块线索（rg 符号/describe）：
  - `idle-loop.ts`：状态解析/序列化、handoff 运行控制、plan 判定与跟进消息、idle 检查与恢复、prompt 事件/注册。
  - `commands.ts`：参数解析、状态重写与基线、命令执行（code/review/sediment/fast-compact/close）、prompt 组装、命令注册。
  - `close.ts`：路径分类/删除、普通关闭与恢复、force 关闭与恢复。
  - `tasks.ts`：模板/文档创建重置、目标解析、start 参数解析与激活。
  - 测试：`commands.test.ts` 4 个 describe（codeTask/fastCompactTask/sedimentTask/closeTask，其中 codeTask 占约千行）；`idle-loop.test.ts` 2 个；`hooks.test.ts` 3 个；`close.test.ts` 5 个；`tasks.test.ts` 1 个；`message-tool.test.ts` 1 个；`index.test.ts` 2 个。
- 测试命令：`npm test`（`vitest run`）。包导出：`.` -> `./global/index.ts`，`./tui` -> `./global/cpb/tui.tsx`，bin 为 `./bin/waypoint.mjs`。
