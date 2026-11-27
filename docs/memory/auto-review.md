# 工作记忆：auto-review

## 现状与调研

- 2026-11-28：方案先后经历“提示词串联（已撤销）→ 结果文件 → 通用工具 → 去掉持久运行状态”。结论是工具通道同步处理，插件不为消息新增自有存储；复核推进仍按既有流程改写 plan 状态行。另按用户要求把非 `/plan-start` 命令统一为只取当前激活任务；用户观察两次复核后放弃 plan-review 轻量化。
- 工作区另有用户改动 `docs/backlog.md`（新增「code review 加入对魔法常量的检测」），与本任务无关，不要回退。
- `global/index.ts`：命令注册在 `setup`；`runTransitionCommand` 先读 plan → 判门禁 → 读主提示词（含可选追加）→ 重读状态 → 只改状态值 → 发 synthetic；`codeTask` 负责 `/code` 参数解析；`resolveTaskTarget` 只读 active 标记，`parseTarget` 只由 `/plan-start` 使用；`storageKey` 是 `active/<sessionID>`。非 `/plan-start` 命令入口用 `rejectTaskArgument`/`parseCodeArguments` 拒绝任务参数；`runTransitionCommand` 的 `TransitionCommand` 可带已解析 `target`，自动复核处理器用它钉住任务。
- 自动复核不写独立 marker：工具处理器从调用方 `session.get` 的 `parentID` 找主会话，读主会话的 `active/<sessionID>` 拿 task；payload 的 `task` 必须与它一致。节点状态只由 `runTransitionCommand` 改。处理器把已校验的 `target` 传给 `runTransitionCommand`，避免门禁推进前重读 active 标记；新增测试覆盖 active 标记在两步之间变化仍钉住原任务。
- `ctx.tool.transform` 可注册工具，promise 版 `Tool.Info.execute` 返回 `Promise<Tool.Result>`；`ToolContext` 带 `sessionID`、`agent`、`messageID`。输入 schema 用内联 JSON Schema（`Tool.ValueSchema` 接受 `JsonSchema.JsonSchema`），不新增运行期依赖——安装脚本只镜像 `global/`，不能假定 `effect` 在目标目录可解析。未声明 output schema 时 `Tool.Result<undefined>.output` 是 `never`，成功结果用 `content` 返回。`MESSAGE_TOOL_DESCRIPTION` 在 `global/message-tool-description.md`，`MESSAGE_TOOL_INPUT_SCHEMA` 在 `global/message-tool-schema.json`；`setup` 用 `readPluginFile` + `fillPrompt`（`<topic>`/`<plugin>`/`<parent>`）读取，schema 再 `JSON.parse`；`AUTO_REVIEW_TOPIC`/`MESSAGE_TO_PLUGIN`/`MESSAGE_TO_PARENT` 保留在 `index.ts`。
- `ctx.session.get()` 返回的 `SessionInfo` 含 `parentID`，可解析父会话；`ctx.session.synthetic` 属正式 `SessionDomain`，`delivery` 为 `steer`/`queue`，`resume: true` 才会启动新回合。
- 插件 `Context` 没有 `message.list`；`Context.location` 在 setup 可用（`Location.Info` 含 `directory`、`project.directory`）。
- `global/code.md` 现在要求主代理起子代理、完成后汇报；`global/code-review.md` 首段仍写“`/code-review` 已通过状态门禁”。
- `global/index.test.ts`：`codeTask` 测试在 210-372；复核命令共用测试工厂 `describeReviewCommand` 在 378-568；context hook 测试在 76-103；setup 注册断言在 111-171。
- 事实核实（命令参数改动）：`/plan-start` 对已存在 plan 只读、校验状态行、写 active 标记，不覆盖内容，所以 C3 的“先 `/plan-start` 激活”对进行中任务安全；`/plan-sediment` 不清理 active，`/plan-close` 成功后清理，C3 下 `/plan-close` 可行。
- `resolveTaskTarget` 在 text 非空时只解析任务路径，不判状态；处理器传 `text: task` 到 `runTransitionCommand` 可行。`index.test.ts:140-171` 只校验复核提示词首行摘要；`code-review.md` 首段改动不影响该测试。
- `code.md` 与 `code-auto-review.md` 的“原样转述”是提示词层面的依赖，没有代码强制；未转述就没有上报，状态停在执行中。工具默认全局可见，但 agent 工具白名单可能挡住，后续待办里观察。
- 测试命令：`npm test`（vitest run）；类型检查：`npx tsc --noEmit`。

## 决策与被否项

- 用户决定：用工具方案，做成一个通用通道，覆盖项目内代理↔插件、代理↔代理的小结果传递；自动复核是第一个消费者。
- 本任务只接入自动复核；复核结论、编码汇报等现有自然语言流程不迁移，列为后续待办。
- 用户要求：只有 `/plan-start` 接收任务；`/plan-review`、`/code`、`/code-review`、`/plan-sediment`、`/plan-close` 只取 `active/<sessionID>` 的当前任务，传任务参数直接报错并指向 `/plan-start`。`/code` 只额外接受 `--auto-review`。
- 用户明确：重复上报不是问题；不额外做状态校验或串行去重。重复 `ok` 按既有门禁可能再次注入复核提示，插件不去重。
- 未采用 plan-review 轻量化：用户观察两次复核后决定放弃，保持 `global/plan-review.md` 原协议；本任务只保留 auto-review 与命令参数统一。
- 工具通道同步处理：`topic` 处理器在工具调用内执行，`to: "parent"` 直接 `session.synthetic` 注入父会话；插件不新增自有存储，不写 `messages/*`、不写 `auto-review/*`、不设 `pending`/`injected`、不做 24 小时清理。`ok` 仍按既有流程改写 plan 状态行，`code-review.md` 通过宿主 inbox 投递。
- 未采用结果文件：跨项目无法自动忽略，会挡 `/plan-close` 与复核的 `git status`，还要处理 token 文件校验与 24 小时文件清理。
- 未采用持久 marker/token：这是结果文件方案残留的“结果文件 + token + TTL”思路；工具已经在调用内推进状态，不需要再持久化。重复/并发上报不做额外处理，按既有门禁；门禁仍用 `decideCodeReview`，不额外加“只认执行中”的校验。
- `{status: "fail"}` 是有效上报，返回成功；只有 payload 不合法、`task` 不匹配、门禁 stop 或注入失败才是工具错误。
- 未采用 `experimental.idle` 与 `session.idle`：工具处理器当场推进，不再等主会话 idle，避免额外的 idle 抖动。
- 未采用提示词串联（此前已放弃）：流程是否继续取决于模型是否记得执行附录，无法由代码保证；现在由工具调用 + 插件判定。
- 未采用插件直接创建编码/复核子会话：会把主代理的编排也搬进插件；用户明确不做。
- `to` 只收 `parent`，不收任意会话 id：收窄注入面；跨父子关系的寻址列为后续待办。
- 自动路径构造 `{ sessionID: parentID, prompt: { text: task }, delivery: "queue" }` 复用 `runTransitionCommand`；`queue` 让复核提示排在父会话当前回合之后，`prompt.text` 用 payload 的 task 而不是原始命令参数。命令入口在进入 `runTransitionCommand` 前拒绝非空文本，处理器内部走已校验 task，不共用用户参数入口。门禁仍用 `decideCodeReview`，不额外加窄门禁或重复上报校验。
- 工具输入用内联 JSON Schema，不引 `effect`；错误按 `to` 分支区分：处理器侧校验 topic、payload、task，`to: parent` 只校验父会话与渲染；插件不写自有存储。
- `--auto-review` 按空白边界删除独立的 flag，前后皆可、重复算一次，保留其余原始字节（含空格/制表符），剩余文本必须为空；其余 `--` 开头词报未知参数。非 `/plan-start` 命令不接受任务参数，非空文本报错并指向 `/plan-start`；`parseTarget` 只留给 `/plan-start`。
- `code-review.md` 首段改为中性表述：自动路径由插件直接写 `实现复核中`，不经过 `/code-review` 命令门禁。
- 上报失败不重试、不回滚：`fail` 不改状态；工具错误写进子代理最终汇报，由主会话转述。状态已写入但注入失败时，重跑 `/code-review` 补发。

