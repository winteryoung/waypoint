# 工作记忆：task-identity

## 状态

- 当前批次：未开工
- 已完成：无
- 下一步：等方案复核通过后开工批 A

## 判据

- 任务 id 是显式输入，不是推断结果：人给的参数 > 主 Agent 当前任务 > 问人，Git 不参与身份判断。
- Git 在产出复核里只负责 `base..head` 范围；在 `close-task` 里只负责入库检查与提交，不负责找任务。

## 已核实的事实

- 2026-11-25 实测：仓库干净、有两个 todo 时，`review-bundle.mjs` 输出“任务：无法确定 / 候选：（无）”并退出 1。
- 2026-11-25 实测：已提交、工作区干净、无基点时，脚本从 HEAD 起算，diff 为空，给出假阴性。
- 2026-11-25 实测：基点失效时脚本静默回退 HEAD，同样给空 diff。
- `global/commands/plan-review.md` 与 `review.md` 目前是 `subagent: true`，子会话看不到主会话上下文，所以用 `git status` 补身份。
- `close-task.md` 是 `subagent: false`，已经在主会话，但仍用 `git status` 找任务；猜错会删错三件套。

## 复核记录

- 2026-11-25 方案复核：有条件通过（B1 自检：命令删 `!` 块、任务只走 prompt 正文；B2 自检：`--out` 写仓外临时文件、code-reviewer 读路径；B3 自检：验收加区分度 grep；S1 自检：Git 职责改为范围 + 未跟踪 + status；S2 自检：无 `$1` 一律问人）
- 2026-11-25 S2 的“install.ps1 不存在”经 `Test-Path` 核对为误判（文件存在）；验证命令保留 `install.ps1`，另加 `package.json`。
- 2026-11-25 方案复核：通过 2026-11-25（自检收口 3 条、人审收口 0 条，见上一行）

## 坑

- 不要把任务 id 放进 `!` shell 块：OpenCode 先展开参数再执行，会有注入面。
- 不要把“最近改过的 todo/plan”当成“当前任务”；工作区干净时它什么也看不到。
