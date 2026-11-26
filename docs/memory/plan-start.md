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
- OpenCode 只发现 `.opencode/commands|skills|plugins/` 与 `~/.config/opencode/commands|skills|plugins/`；`global/` 不是发现路径，只是仓库源。全局插件目录可放直接 `.ts` 文件，也可放目录（根部 `index.ts` 作 server part），复制后自动加载，不需要 `opencode.json` 条目。
- skill 优先级：项目 `.opencode/skills` 高于全局 `~/.config/opencode/skills`，同名会被静默顶替；skill ID 取目录名，frontmatter `name` 只是展示名。本轮不用 skill。
- `workflow/scripts/plan-lint.mjs` 认的仍是旧骨架（批次 / 变更清单 / 旧 token / 未验证假设），不能拿来验新模板。
- `ctx.storage` 是 plugin-scoped 的 durable JSON，不是 session-scoped；激活标记必须按 `sessionID` 建键。
- `context` hook 的 event 带 `event.sessionID`；`event.system.push` 只影响本次模型调用，不写会话历史。
- `ctx.location` 是插件位置，不是会话所属项目；项目根从 `ctx.session.get().location.directory` 取，已在 `@opencode/plugin@2.4.2` 类型与 core 中确认。
- 插件目录形态：`global/plugins/waypoint/{index.ts,rules.md,plan.md,memory.md}`，安装到 `~/.config/opencode/plugins/waypoint/`；总则与模板运行时用 `fileURLToPath(import.meta.url)` 读同目录，`index.ts` 不含 `WORKFLOW_RULES` / `PLAN_SKELETON` / `MEMORY_SKELETON`；插件目录的 `plan.md` / `memory.md` 是唯一源，`workflow/templates/` 已删除；当前 `AGENTS.md` 只登记状态名、入口命令与单一事实源原则，不承载 Plan 骨架。
- 插件命令与项目 `.md` 命令的优先级尚未实测；目录插件全局加载已从 `@opencode/plugin` 加载器源码确认：Node 加载器给入口 URL 加 `__opencode_reload` 查询参数，`fileURLToPath` 会剥离；Bun 加载器直接加载入口文件，`import.meta.url` 指向插件目录。安装后仍需一次 smoke test。
- 2026-11-26 实现复核定稿：任务 Plan 只允许 `docs/plan/` 下的单层 `<task>.md`，不支持子目录；新建 Plan 只校验模板生成内容含可读状态行，不要求状态值等于 `方案讨论`；大小写不敏感平台（win32 / darwin）的相对路径前缀按平台规则匹配；Windows 保留设备名不额外拦截，写入失败按文件错误报错。
- `@opencode/plugin@2.4.2`、`typescript`、`@types/node` 已装为 devDependencies；`tsconfig.json` 只 include 插件 `index.ts`；`npx tsc --noEmit` 通过。安装用了 `--legacy-peer-deps`，避免拉 TUI/GUI 的 peer 依赖。
- `ctx.storage` 没有 TTL / 过期，键只增不减；`StorageDomain` 有 `get / set / remove / scan({ prefix, after, limit })`；`setup` 可以返回 cleanup 函数。
- `ctx.event.subscribe({ types, signal })` 返回 AsyncIterable；`session.deleted` 事件带 `data.sessionID`，插件用它回收 `active/<sessionID>`。
- `ctx.session.update({ metadata })` 能写 `Session.Metadata`（durable、core 不解释），但子会话与 fork 会继承父会话当前 metadata，且 update 是整段替换——不适合存激活标记（会漏进 subagent，还要自己合并）。
- 2026-11-26 收尾：人说完成，实现复核通过，`docs/plan/plan-start.md` 状态写 `完成`。收尾复核结果：`npx tsc --noEmit` 通过、`npm test` 退出码 0、`index.ts` 无内嵌骨架常量与“通过后进入”类规则、`workflow/` 与 `global/commands|agents` 均已删除、`rules.md` 只含四条总则。剩余待办（门禁命令、节点 agent 提示词、安装脚本）按 Plan 的「后续待办」另开任务。

## 坑

- 不要按旧文档找 `install.ps1`；它已删除。命令要手动复制到 `~/.config/opencode/commands/`，插件要把整个 `global/plugins/waypoint/` 目录复制到 `~/.config/opencode/plugins/waypoint/`，或另建安装脚本。
- 命令体里不要用 `!` 块读取长规则：它的输出同样展开进 user prompt，等于把难看的那一坨搬了个位置。
- 方案已改为全局插件 `waypoint`：规则通过 `context` hook 注入 system；不要再用 `/plan-start` 命令模板 + skill 的旧路子。
- spike 已证明 `context` hook 的 `event.system.push` 进入实际请求 system（4→5 parts），`instructions.entry` 是 experimental，不作为地基；spike 在临时项目里，未入库。
- spike 已跑过（代码已删）：命令列表 / 参数传递按 Plan 记录为已验证；参数原文形态、命令优先级仍需按实际客户端确认；项目根与插件目录解析已从类型 / 加载器源码确认（见上）。
- 旧 `global/commands/plan-review.md:11-14` 有现成的参数判定规则（空参列候选、路径取 stem、id 正则），可照抄，别重造。
- 旧流程文件已于 2026-11-26 整体删除（`global/commands/`、`global/agents/`、`workflow/`、`.opencode/commands/reader-test.md`）；不要再按旧文档找 `todo-*.md`、`{{CORE}}`、`review-bundle.mjs`。
