# 工作记忆：工作流起点命令

<!-- 工作记忆是 AI 的临时缓存，用来跨 session 保留执行中值得记住的东西。
     只写 Plan 里没有的东西。 -->

## 已核实的事实

- `~/.config/opencode/opencode.json` 没有 `instructions` 条目；旧流程核未常驻。
- `~/.config/opencode/commands/` 只剩 `review.md.bak-20261125032617`，`agents/` 为空，`.workflow-installed.json` 不存在。
- 仓库里 `install.ps1`、`README.md`、`todo-backref.md` 已删除；没有自动安装入口。
- 旧工作流文件（`workflow/core.md`、`workflow/task-workflow.md`、`workflow/scripts/*`、`global/*`）仍在，但不再作为新流程依据。
- V2 命令模板会在提交前展开 `$ARGUMENTS` / `!` 块，作为一条 durable user prompt 进会话；`cli.json` 没有任何折叠/隐藏展开项的开关（只有 `prompt.paste` 影响粘贴）。
- V2 skill 正文由 `skill` 工具调用带入会话（tool result，默认折叠）；`metadata.opencode/autoinvoke: false` 只是不进入模型可见列表，仍可按 ID 显式加载。
- 本仓已有 `.opencode/commands/reader-test.md`；`global/commands/` 里是旧命令 `plan-review` / `review` / `close-task`，`global/agents/` 里是 `implementer` / `plan-reviewer` / `code-reviewer`（都尚未按新流程更新）。
- 全局 `opencode.json` 与仓库里都没有 `instructions`，也没有 `opencode.json`，所以“从 `instructions` 迁移”在本任务是空操作。

## 坑

- 不要按旧文档找 `install.ps1`；它已删除。命令要手动复制到 `~/.config/opencode/commands/`，或另建安装脚本。
- 命令体里不要用 `!` 块读取长规则：它的输出同样展开进 user prompt，等于把难看的那一坨搬了个位置。
- `/plan-start` 依赖模型真的调用 `skill` 工具（加载 `workflow`）；复述 skill 名不算证据（名字就在命令体里），要看行为：是否读 Plan、报状态、读 Memory。
- 整个方案压在“隐藏 skill 能被按 ID 加载”上，未验证前别写正式文件；先做 5 分钟 spike。
