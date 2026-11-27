# 方案：auto-review

> 记忆：`docs/memory/auto-review.md`

> 工作流状态：知识已沉淀

## 目标

让自动复核只依据结构化上报推进；同时统一非 `/plan-start` 命令的任务参数，并提供一个代理↔插件、代理↔代理的共用通道（当前仅自动复核接入）。

## 待决策

- 无

## 实现思路

这套东西只有两个角色：模型侧能看到一个工具 `waypoint_message`——插件在 `setup` 里用 `ctx.tool.transform` 注册它，声明 `name`、`description`、`input`（内联 JSON Schema）和 `execute`，`execute` 从 `ToolContext.sessionID` 取调用方；注册后进入全局工具列表，所有项目、所有 agent 默认可见。插件侧再注册一组按 `topic` 命名的处理器。工具调用是同步的：模型在某一轮里调用它，插件当场执行对应处理器并返回结果；插件不为这条消息新增自有存储或队列。复核推进仍按既有流程改写 plan 的状态行，注入则交给宿主 inbox 的 queue。通道有两个方向，它们是同一个工具调用的两个分支，不要求先后发生：`to` 缺省时按 `topic` 交给插件处理器；`to: "parent"` 时不经过处理器，插件把信封渲染成一段文本，作为新的一轮提示词注入父会话，消息作者仍是调用方（信封带 `from`）。自动复核的子代理上报只走第一个方向；第二个方向留给以后代理给父代理传小结果。复核提示本身由处理器在 `ok` 后自己注入，也不走第二个方向。

工具输入是 `{topic, payload?, to?}`。`topic` 是处理器的名字，插件按它找到要执行的代码，当前只注册了 `auto-review.result`；`payload` 是这段结构化数据，`auto-review.result` 认 `{status: "ok" | "fail", task}`；`to` 只认缺省/`plugin` 和 `parent`。`to: "parent"` 时插件用 `session.get` 读调用方的 `parentID`，把 `from`（取自调用方 `sessionID`）、`topic`、`payload` 拼成文本，用 `session.synthetic` 以 `delivery: "queue"`、`resume: true` 注入父会话。走处理器时，未知 `topic`、payload 不合法、`task` 与当前任务不一致都返回工具错误；`to: parent` 只校验父会话存在与渲染成功。插件不新增自有存储，所以没有插件侧消息历史或清理问题。

命令参数统一：只有 `/plan-start` 接收任务，仍走 `parseTarget`；`/plan-review`、`/code`、`/code-review`、`/plan-sediment`、`/plan-close` 都只从 `active/<sessionID>` 取当前任务，不接受任务参数，非空文本直接报错并指向 `/plan-start`；没有激活任务时也提示先运行 `/plan-start`。`/code` 额外只接受 `--auto-review`：按空白边界删除独立的 flag（前后皆可、重复算一次），保留其余原始字节（含空格/制表符），剩余文本必须为空；其余 `--` 开头词报未知参数。门禁通过后照旧把状态写成 `执行中`；`TransitionCommand` 增加一个可选的追加提示词文件，和主提示词一起读取（读不到就停，不先改状态），只让 `/code --auto-review` 把 `code-auto-review.md` 拼在 `code.md` 后面并填入任务名。附录是给编码子代理的完成契约：要求主代理把这段契约原样放进子代理的提示词，子代理在结束时调用 `waypoint_message`，用当前任务名当 `task` 上报 `ok` 或 `fail`。这里没有鉴权 token；任务名只用来确认上报的是当前任务。

编码子代理结束时报 `ok` 或 `fail`。插件在工具调用里先用 `session.get(调用方).parentID` 找到起这个子代理的主会话，读主会话的 `active/<sessionID>` 拿 task；payload 的 `task` 必须与它一致，没有 active 标记、读取失败或标记不可解析都报工具错误。`fail` 不改任何状态，子代理的最终汇报本来就回到主会话。`ok` 才走复核：构造 `{ sessionID: parentID, prompt: { text: task }, delivery: "queue" }` 复用 `runTransitionCommand`（这里的 `text: task` 是处理器内部已校验的任务，不是用户命令参数；命令入口在进入 `runTransitionCommand` 之前就拒绝非空文本，处理器不经过这个入口），门禁仍用 `decideCodeReview`，不额外加“只认执行中”的状态校验；由它重读 plan、只改状态值，并把 `code-review.md` 注入主会话。这一步是处理器按流程发起的注入，不是 `to: "parent"` 转发。自动复核由编码子代理的一次上报触发；重复 `ok` 不额外校验状态，按既有门禁处理，可能再次注入复核提示，插件不做去重。`{status: "fail"}` 是有效上报，返回成功；只有 payload 不合法、`task` 不匹配、门禁 stop 或注入失败才返回工具错误，由子代理写进最终汇报。

主会话收到的是 `code-review.md` 的复核提示，像普通的一轮输入一样开始复核；后续“起只读子代理、通过后写 `实现复核通过`”与手工 `/code-review` 完全同一套。`code-review.md` 首段因此改成中性表述，只说明复核前状态应为 `实现复核中`，不再声称某条命令刚通过门禁。整个自动路径没有插件新写的 marker、token、消息存储或 `session.idle` 等待：工作流状态只有 plan 的状态行，以及主会话的 `active` 标记。

## 范围

**不做**

| # | 内容 |
|---|---|
| 1 | 不迁移复核结论、编码汇报等现有自然语言流程，也不改复核判据与手工命令的状态门禁。 |
| 2 | 不新增或改名工作流状态。 |
| 3 | 不让插件自己创建编码或复核子代理；子代理仍由主代理起。 |
| 4 | 不做插件侧消息历史、重试队列、多轮复核，也不额外处理重复/并发上报；重复 `ok` 按既有门禁处理，插件不去重。 |
| 5 | 不给其它命令增加 `--auto-review`。 |
| 6 | 不保留非 `/plan-start` 命令的任务参数兼容（迁移见 C3）。 |
| 7 | 不把工具做成自由聊天：只传结构化信封，转发时由插件渲染成文本。 |
| 8 | 不做持久 marker、token、插件自有消息存储、24 小时清理或 `session.idle` 等待；状态推进在工具调用内完成。 |

**落点**

| 路径 | 做什么 |
|---|---|
| `global/index.ts` | 注册工具与 topic 处理器，解析 flag，处理 `auto-review.result` 并转发父会话 |
| `global/message-tool-description.md` | 工具描述文本；用 `<topic>`/`<plugin>`/`<parent>` 占位，`setup` 读取后填入 |
| `global/message-tool-schema.json` | 工具 input schema；用同样的占位，`setup` 读取后填入并解析 |
| `global/code-auto-review.md` | 新增：转给编码子代理的完成契约与上报失败处理 |
| `global/code-review.md` | 首段改为与触发命令无关的中性表述 |
| `global/index.test.ts` | 覆盖工具路由、flag 解析、自动复核按既有门禁推进、父会话转发、手工门禁不变、不调用工具时状态不变、非 `/plan-start` 命令拒绝任务参数与无激活任务提示 |
| `docs/waypoint-design.md` | 更新「执行中」「实现复核中」两行 |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | `/code [任务]` | `/code [--auto-review]`；`--auto-review` 是唯一参数，未知 `--xxx` 报错停下；任务参数改为只取当前激活任务（见 C3） | 使用 `/code` 的人 | 破坏（除 `--auto-review` 外的任何参数都不再接受；迁移为先 `/plan-start <任务>` 激活，再运行 `/code`；回退即移除 flag、附录与工具注册，不新增插件自有持久 key/文件；已由自动路径进入 `实现复核中` 的任务，回退后直接跑 `/code-review` 继续） |
| C2 | 工具·CLI | 无 | 新增 `waypoint_message`：输入 `{topic, payload?, to?}`。`to` 缺省或 `plugin`：按 `topic` 分发给插件处理器（当前仅 `auto-review.result`，payload 为 `{status: "ok"\|"fail", task}`；`fail` 是有效上报，返回成功，只有 payload 不合法、`task` 不匹配、门禁 stop 或注入失败才是工具错误）；未知 `topic`、payload 不合法、无父会话或父会话解析失败、读取 active 标记失败或标记不可解析、`task` 定位不到 plan 或与当前任务不一致 → 工具错误。`to: "parent"`：不查 `topic` 处理器，`payload` 允许任意 JSON，只校验父会话存在并渲染注入；`session.get` 失败、父会话不存在、`session.synthetic` 失败 → 工具错误。非法 `to` 值 → 工具错误。不写插件自有存储。 | 编码子代理；`to: "parent"` 已实现、暂无消费者 | 新增（工具对所有项目、所有 agent 默认可见；回退须与 C1 一起：先移除 `--auto-review` 与附录，再注销工具） |
| C3 | 工具·CLI | `/plan-review [任务]`、`/code [任务]`、`/code-review [任务]`、`/plan-sediment [任务]`、`/plan-close [任务]` | 这些命令都不接收任务参数，只取 `active/<sessionID>` 的当前任务；`/plan-start [任务]` 仍接收任务；无激活任务时报错并指向 `/plan-start` | 使用这些命令的人 | 破坏（迁移：先 `/plan-start <任务>` 激活；回退：恢复 `resolveTaskTarget` 的参数解析） |

## 后续待办

- 无
