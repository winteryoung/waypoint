# 工作记忆：coding-subagent

## 代码现状

- `global/index.ts`：注册 `plan-start` / `code` / `plan-sediment` / `plan-close` 四个命令，`makeCommand` 统一走 `StopError` 收口。`resolveTaskContext` 已完成项目根解析、参数或激活标记还原任务、路径越界校验，四个命令共用。
- `fillPrompt` 只做 `<Key>` 精确替换，未知占位符原样保留；`summarizePrompt` 取首个非空行做界面摘要。
- 交接统一用 `ctx.session.synthetic({ text, description, resume: true, delivery })`，模板在 `global/*.md`。
- `global/status.ts`：`locateStatus` 返回 `{ status, start, end }`，偏移基于完整内容；改写状态只替换 `[start, end)`，BOM、行尾、冒号样式不受影响。
- `global/plan-conventions.md` 是被 `context` hook 注入 system 的约定，属单一事实源；`AGENTS.md` 的「工作流状态」只列状态，不映射命令。

## 测试

- vitest；`global/index.test.ts` 用假的 `ctx`（command / session / storage）驱动命令，覆盖合成消息与文件副作用；`global/status.test.ts` 覆盖门禁判定。

## API 事实

- 原生子代理结束后会唤醒父会话（`SessionIdleBackground.kind === "subagent"`），总结交回父会话，插件无需回收结果。
- `ctx.session.wait({ sessionID })` 返回 `void`，拿不到子会话的结果。
- `ctx.agent.list()` / `ctx.agent.get(id)` 可在运行时解析 agent；`ctx.session.create({ parentID, agent })` 可建子会话。
- 子会话没有激活标记，`context` hook 不会注入 plan 约定：子代理提示词必须自带规则并要求先读 plan 与 memory。

## 会话级改动追溯（查证结果）

- 每条消息 step 记录 `snapshot: { start, end, files }`（`@opencode/schema/dist/session-message.d.ts`），`files` 是该步碰过的相对路径。
- `session.diff({ sessionID, from?, to?, context? })` 返回 `FileDiffInfo[]`（`file` / `patch` / `additions` / `deletions` / `status` / `more`），按快照算该会话自己的改动，与 HEAD、工作区脏状态无关。
- 评审面板 `review.changes.diffs(session)` 是「该会话的改动」；`review.changes.details(session)` 是「会话目录的未提交改动」，两套数据分开。
- 因此工作区脏时仍能定位子代理的改动：用子会话 id 取 `session.diff`，或按子代理报告的文件路径定向 `git diff -- <paths>`。插件在当前设计下不建子会话，也拿不到子会话 id，所以插件侧不核对。
- `session.diff` 只有客户端/服务端接口，**没有对应的模型工具**；模型侧能用的只有 `bash` 里的 `git diff`。评审面板（GUI）读的就是 `session.diff`，人可以直接在子代理会话上看到它的改动。
- 插件注册模型工具用 `ctx.tool.transform(editor.add(...))`（`plugin/dist/promise/tool.d.ts`）；`tool.execute.after` 钩子能拿到任意工具的 `input` / `result`，可用来自动发现子代理调用。
- 插件若要知道子会话 id：`ctx.session.list({ parentID, order: "desc" })` 取新建的子会话；或在 `tool.execute.after` 的子代理结果里找（形状待实测）。
- 工具注册是进程级的：插件装在 `~/.config/opencode/plugins`，所以工具在所有项目、所有会话、包括子代理里都可见；要收窄只能写 agent 的 `permissions`，或在执行时自检会话与标记。工具的名字/描述/schema 进每次请求的工具列表；`options.codemode` 可让它改为经 `execute` / `search` 调用，不常驻列表。命令则不进模型上下文。这一条是本任务不加 `code_finish` 工具的依据。

## 手工流的实测（会话库里翻到的最近做法，2026-11-26）

- 编码子代理：父会话 `ses_de75794deffeRCkcNbUr6435T1` 于 18:11 用 `subagent` 工具起 `general`，子会话 `ses_de6f23337ffe8LxCKZXeI4Pcur`，description「实现 enh-plan-close」，跑了 11 条 shell（`tsc`、`vitest`、`git status --porcelain -uall`、`git diff --stat`），自己把测试修到全绿才返回。
- 给子代理的材料（实际）：plan 路径、memory 路径、`plan-conventions.md` 路径；「`## 落点` 是文件白名单」；工作区已有未提交改动逐个点名（「它们是对的，不要回滚」）；完成标准（vitest 全绿、`tsc --noEmit`、`close.test.ts` 用临时仓库覆盖六种情形、约定测试、install 测试）；报告格式（改动文件清单、测试输出摘要、偏差、按约束没处理的缺口）；「发现方案缺口，停下来在报告里说明，不要自行扩范围」。
- 子代理返回走 `<background-result kind="subagent" sessionID=... state="completed">` 的 synthetic，正文就是上面那份报告。
- 父会话拿到报告后：跑 `git status --short` + `vitest` + `tsc`、`git grep` 查残留术语、读 `close.ts` / `index.ts` / `status.ts` / `plan-sediment.md` / `close.test.ts`，然后自己 edit 了 `close.ts` 与 `close.test.ts` 修小问题，再向人汇报。**没有调用任何会话 diff**，`session.diff` 的 summary 列也为空。
- 工作区当时是脏的（`AGENTS.md`、`plan-conventions.md`、`templates/plan.md` 已有改动，`docs/` 未跟踪）。父会话能在这种状态下核对的依据是：子代理报告里的文件清单 + 自己事先在提示词里点名的既有改动 + 跑测试，而不是 diff 归因。
- 复核是另一条独立路径：只读子代理按 plan 逐条核对，返回「必须解决」清单，父会话再逐条修。与 `/code` 任务无关，仅作参照。
## 安装与布局

- `scripts/install.mjs` 把 `global/` 全量镜像到 `<config>/plugins/waypoint/`，新增 `global/*.md` 自动随安装下发；`plugins/` 之外的目录（例如 agent 定义）不在镜像范围。

## 已定的执行细节

- 形态定为「入口在插件、执行交给模型」：代码只做任务定位、状态门禁与推进、渲染一句话交接；材料清单、报告格式、子代理 agent、回来后怎么核对，全部由模型按 plan / memory / 仓库约定决定（R5、R6）。
- 只有一个提示词文件 `global/code.md`，占位符 `task` / `plan` / `memory`；不再拆交接与子代理两份，也不在插件里跑 `git status` 取既有改动。
- 门禁拒绝文案沿用 `status.ts` 里 `decideSediment` / `decideClose` 的措辞风格。
- 不做两项额外保护：不加「落点占位/空表就停」的保险，也不要主会话跑 `git status` 对照落点。理由：状态门禁加人工实现复核已能兜住；交接保持最轻，插件不等待子代理、也不核对 diff。
