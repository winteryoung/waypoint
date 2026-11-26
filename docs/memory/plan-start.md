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
- OpenCode 只发现 `.opencode/commands|skills|plugins/` 与 `~/.config/opencode/commands|skills|plugins/`；`global/` 不是发现路径，只是仓库源。全局插件目录可放直接 `.ts` 文件，复制后自动加载，不需要 `opencode.json` 条目。
- skill 优先级：项目 `.opencode/skills` 高于全局 `~/.config/opencode/skills`，同名会被静默顶替；skill ID 取目录名，frontmatter `name` 只是展示名。本轮不用 skill。
- `workflow/scripts/plan-lint.mjs` 认的仍是旧骨架（批次 / 变更清单 / 旧 token / 未验证假设），不能拿来验新模板。
- `ctx.storage` 是 plugin-scoped 的 durable JSON，不是 session-scoped；激活标记必须按 `sessionID` 建键。
- `context` hook 的 event 带 `event.sessionID`；`event.system.push` 只影响本次模型调用，不写会话历史。
- `ctx.location` 是插件位置，不是会话所属项目；项目根需从会话信息取，字段待 spike 确认。
- 插件命令与项目 `.md` 命令的优先级、单文件全局插件的依赖解析尚未证实。

## 坑

- 不要按旧文档找 `install.ps1`；它已删除。命令要手动复制到 `~/.config/opencode/commands/`，插件 `waypoint.ts` 要手动复制到 `~/.config/opencode/plugins/`，或另建安装脚本。
- 命令体里不要用 `!` 块读取长规则：它的输出同样展开进 user prompt，等于把难看的那一坨搬了个位置。
- 方案已改为全局插件 `waypoint`：规则通过 `context` hook 注入 system；不要再用 `/plan-start` 命令模板 + skill 的旧路子。
- spike 已证明 `context` hook 的 `event.system.push` 进入实际请求 system（4→5 parts），`instructions.entry` 是 experimental，不作为地基；spike 在临时项目里，未入库。
- spike 已跑过（代码已删）：命令列表 / 参数传递按 Plan 记录为已验证；参数原文形态、项目根、单文件全局加载、命令优先级未留档，实现时确认。
- 旧 `global/commands/plan-review.md:11-14` 有现成的参数判定规则（空参列候选、路径取 stem、id 正则），可照抄，别重造。
