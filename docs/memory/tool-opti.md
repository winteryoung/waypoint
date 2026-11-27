# 工作记忆：tool-opti

## 现状与调研

- 2026-11-28：本任务承接 `docs/backlog.md` 的两条待办（复核/编码汇报迁移到 `waypoint_message`、工具常驻提示词成本），来源是上一任务 auto-review 的遗留。
- `waypoint_message` 注册：`global/index.ts:1619-1628`（`ctx.tool.transform`）；描述与 schema 在 `setup` 读取 `global/message-tool-description.md`、`global/message-tool-schema.json`（1573-1617）。两份文件合计 541 字符（描述 144、schema 397），粗估每次请求多 300–400 tokens。
- 复核提示词里“写回/写状态行”不只出现在「主代理处理」：`plan-review.md:3、13、46`、`code-review.md:3、13`，还有 `status.ts:11、17`、`docs/waypoint-design.md:11、14`、`index.ts:36、48` 的注释，改写入通道时要一并改，否则留下与实现相反的文字。
- `finishCloseReport`（`global/index.ts:1092-1124`）在删标记失败时提示“会在下次请求或会话删除时再被清理”；去掉 context hook 的文件存在性清理后，“下次请求”这条不再成立，提示要改成只在会话删除时清。
- `context` hook：`global/index.ts:1418-1479`。当前先读 `active/<sessionID>`，无标记直接 return；有标记时清理已关闭任务（1448-1458），再把约定 push 进 `event.system`。`event` 类型是 `SessionContext`（`node_modules/@opencode/plugin/dist/promise/session.d.ts:37-43`），带只读 `agent: Agent.ID` 和可写 `tools: Record<string, {description, input}>`；hook 定义在同文件 195-213。删除 `event.tools["waypoint_message"]` 只影响本次请求组装，不卸载工具。
- `ctx.storage` 是插件级 KV：`node_modules/@opencode/plugin/dist/promise/storage.d.ts:3-8`（get/set/remove/scan(prefix)）。当前 key 是 `STORAGE_PREFIX = "active/"` + sessionID（`global/index.ts:75,365-367`）。读标记：`resolveTaskTarget`（704-733）、context hook（1424）、auto-review 处理器（1264）；删标记：`finishCloseReport`（1099）、`session.deleted` 监听（1495）。
- `auto-review.result` 处理器：`global/index.ts:1311-1346`，payload `{status: "ok" | "fail", task}`；ok 复用 `runTransitionCommand` + `decideCodeReview` 写 `实现复核中`。
- 复核提示词的「主代理处理」：`global/plan-review.md:39-41`、`global/code-review.md:58-60`，目前是“重读状态行、确认仍是复核中、只改值”。`global/code.md` 只要求编码子代理完成后汇报；`global/code-auto-review.md` 要求子代理调用 `auto-review.result`。
- 测试：`global/index.test.ts` 的 context hook 测试在 77-104（event 只有 sessionID/system）；工具注册断言 165-178；`waypoint_message` 测试 710-1064，harness 的 `storage.get` 硬编码 `"active/ses_parent"`（796）；close 测试断言 removed key 为 `active/ses_test`（1208、1225）。测试命令 `npm test`；类型检查 `npx tsc --noEmit`。
- `ctx.agent` 域可用（`node_modules/@opencode/plugin/dist/promise/plugin.d.ts:26-32`、`agent.d.ts`），`Agent.Info` 带 `mode: "subagent" | "primary" | "all"`（`node_modules/@opencode/schema/dist/agent.d.ts:124`）；本任务不用它做可见性。

## 决策与被否项

- 需求 1 采用“结论驱动状态”：新增 `plan-review.result` 与 `code-review.result` 两个 topic，由主代理在复核收尾（修完可自决项、必要时重跑测试）后调用；插件校验调用方就是激活会话、`task` 与标记一致，`pass` 按 topic 写通过态，`fail` 不改状态。子代理的分析细节（阻塞项、建议）继续走自然语言。
- `pass` 只在“可以落通过态”时调用；如果复核结论是通过但需要改行为、本轮不能落通过态，就不调用工具，保持复核中并建议重跑。这样不引入 pass/fail 之外的第三态，也不和 `fail`（复核不通过）混淆。
- 状态改写只复用 `runTransitionCommand` 的“读→判→重读→替换状态”原子段，不调用整个函数：后者会再次 synthetic 投递复核提示，造成重复。
- 未采用“子代理直接上报复核结论、插件立即写通过态”：`code-review` 允许主代理在通过后修非语义项并重跑测试，插件提前写会对不上；也避免让子代理写状态。
- 未采用传输迁移（子代理用 `to: "parent"` 发结论）：父会话本来就会收到子代理最终消息，结论会重复一次；排队注入与 task 返回的先后不可控。
- 编码结果：`/code --auto-review` 已走 `auto-review.result`，本任务不改其形状与推进语义。
- 需求 2 可见性：当前会话或其父会话存在激活标记时保留，否则删除；查询失败保留（fail open）。未采用按 agent mode / 固定 agent id 白名单：自定义 agent 名与配置会漂移，子代理被误删时 `/code --auto-review` 直接断。
- 用户担心 `active` 名字太泛导致误删：结论是 storage 为插件级 KV，名字本身不跨插件冲突；风险在判定规则，故采用“两边都无标记才删 + 查询失败保留 + 标记必须存在”。key 保持 `active/<sessionID>`，不改名、不分层。
- 用户明确：唯一依据是 session 标记，`/plan-start` 写、`/plan-close` 删，相当于以 `/plan-start` 为准；`context` hook 不再 stat plan/memory（现有“两份文件都不存在就清标记”的分支一并去掉），`pathMissing` 随之删除。子代理没有自己的标记，所以可见性要保留“父会话有标记也算”；否则编码子代理的 `auto-review.result` 会被隐藏。标记生命周期还有 `session.deleted` 兜底；关闭失败或手动删文件不会在下一次请求重试清理。
- 用户拍板：把 `global/status.ts` 加入落点，只改第 11、17 行“通过时由提示词写回”的注释，与新的插件写入通道一致；门禁逻辑不动。
- 两个复核 topic 的 `pass` 幂等：已是目标通过态返回成功、不重复写；`fail` 要求仍在对应复核态，否则工具错误。并发期间状态变化沿用 `runTransitionCommand` 的重读校验，停下不覆盖。
- 用两个 topic 而不是一个 `review.result` + `phase`：topic 本身已经区分复核类型，phase 是重复信息，还多一层错配校验；与既有 `auto-review.result` 按类型分 topic 的形态一致。两个 topic 共用同一个内部处理函数，差异只是 topic 到“复核中/通过态”的映射。
- `fail` 是有效上报但不改状态：保留它为了统一“复核收尾必须给结构化结论”，插件只校验当前仍在复核态；没有新增存储，所以 fail 结论不会落盘，重开会话后以 plan 状态为准。
- 复核结论用 `conclusion: "pass" | "fail"`，不复用 `auto-review.result` 的 `status: "ok" | "fail"`：前者是“通过/不通过”，后者是“编码与测试完成”，字段和语义都不同，避免读成同一个状态。
- 可见性只查父会话一层：与 `auto-review.result` 处理器用调用方 `parentID` 找主会话的现有语义一致；隔代子代理本来也无法完成 auto-review 上报，不额外遍历祖先链。
- 提示词改动：两个复核提示词把“重读/手改状态行”换成 `waypoint_message` 调用，并写明工具报错停下报告、不手改。
- 未采用缩短工具描述降成本：只省一点且要同步维护两处文案；本任务用可见性裁剪替代。
- 未迁移主代理给用户的最终报告：人需要自然语言汇总，工具不是给用户看的。
- 用户反馈：讨论期出现待决策点要同步写进 plan 的 `## 待决策`，不能只在对话里问。已改 `global/plan-start-conventions.md` 的该节职责；不改 `global/plan-start.md` 的“首次读取后不要修改文件”，那条只约束首次交接。本次任务按用户“顺手”要求纳入范围。
- 用户决定：普通 `/code` 保留子代理自然语言汇报，只有 `--auto-review` 走 `auto-review.result`。理由是无插件侧消费者、长文面向人，且复用会改变门禁或造成结论重复与顺序不确定。
- 实现落点预判：`global/index.ts` 新增可见性判定与两个复核 topic 的处理器；`message-tool-description.md` / `message-tool-schema.json` 增加 `plan-review.result` 与 `code-review.result`；两个复核提示词改上报方式；`plan-start-conventions.md` 补讨论期规则并由 `plan-start-conventions.test.ts` 绑定；`index.test.ts` 覆盖新 topic、幂等/错状态/错任务/无标记、可见性；`docs/waypoint-design.md` 更新工具声明与可见范围。
