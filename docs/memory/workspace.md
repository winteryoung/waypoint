# Working memory: workspace

## Research

- 约定注入是常驻的：`global/hooks.ts:144-222` 在每次请求把 `plan-start-conventions.md` 推进 `event.system`（`global/hooks.ts:216-217`），所以问题不是「约定丢失」，而是措辞被绕过。
- 现有措辞偏代码：`global/prompts/plan-start-conventions.md:23` 写的是「may write only the plan and memory; change no code」，`:25` 只列举 "implement" / "do" / "change" 这类动词；文档任务不在其中，模型会把写文档理解成「帮忙」而不是「实施」。
- 「Discussion phase」一节按测试只覆盖 `Discussing`：`global/plan-start-conventions.test.ts:129-132` 断言该节包含 `` `Discussing` `` 且不包含 "Plan review"。
- 测试用精确子串绑定当前措辞：`global/plan-start-conventions.test.ts:134-143`、`:152-157`；改措辞必须同步改测试。
- 工具层拦截可行：`tool.execute.before` 允许拒绝单次调用，`node_modules/@opencode/plugin/dist/promise/adapter.js:188-201` 注释为 "Only execute.before may reject a call; a rejection fails that call alone"，且 hook 抛错会被转成 Tool.Error。
- 拦截需要判定会话与状态：激活标记用 `storageKey(sessionID)`，任务目标可由 `targetFromMarker` 还原，状态用 `locateStatus`（`global/hooks.ts:99-123`、`global/tasks.ts`）。
- 子会话自身没有标记，只有父会话有：`global/hooks.ts:230-258` 只查一层父会话；工具拦截若要覆盖 subagent，需要同样的父会话回退。
- 内置工具名（`write` / `edit` / `patch` / `bash` 等）由宿主注册，`node_modules/@opencode` 里查不到定义；实施前需在真实 OpenCode 里确认 `tool.execute.before` 的 `tool` 取值与 `input` 字段。
- 任务文件路径固定为 `docs/plan/<task>.md` 与 `docs/memory/<task>.md`（`global/prompts/plan-start-conventions.md:6`），写拦截的豁免范围以此为准。
- 产品定位仍以代码为叙事：`README.md:3`、`README.md:9` 用 "code" / "before code is written" 描述流程；若只改约定，文档型任务仍可能认为流程不适用。
- 宿主内置工具名可从已安装的 `opencode.exe` 字符串确认：`opencode.tool.write`、`opencode.tool.edit`、`opencode.tool.patch`、`opencode.tool.shell`；`write` / `edit` 的口径分别有 `filePath`、`oldString` / `newString`，`patch` 的口径是「The full patch text describing add, update, and delete operations」。
- `edit` 的输入字段：`node_modules` 无定义，依据 `opencode.exe` 内文案；`patch` 需要从 patch 文本解析 `*** Add File:` / `*** Update File:` / `*** Delete File:` 路径，实施时需在真实会话中确认。
- 完整代码评审允许主会话按结论改代码：`global/prompts/code-review.md:13`；因此拦截不能覆盖 `Implementation review`。
- 知识沉淀会写 `docs/plan/<name>.md`、`docs/backlog.md`、`AGENTS.md`、`docs/*.md`：`global/prompts/plan-sediment.md:21`、`:29-39`；因此 `Implementation approved` 必须放行。

## Decisions

- 2026-12-02：采用「措辞 + 工具拦截」；拦截覆盖 `/code` 之前的 `Discussing`、`Plan review`、`Plan approved`；仅主会话的 `write` / `edit` / `patch`，不拦 shell、不拦子会话。
