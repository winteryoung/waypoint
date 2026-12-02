# Working memory: workspace

## Decisions

- 放弃上下文检查点功能：整文件删除模块、测试与提示词，删除标记与配置项；不引入 synthetic 或其它替代投递方式，理由是检查点会改变会话中的 system 提示并造成缓存重建。
- 讨论期写入门禁维持现状，只放行本任务的 plan/memory；只在拒绝消息里补充临时调研文件可写到工作区外或由 shell 生成，不开放工作区内临时目录，也不改拦截集合。
- 在 `AGENTS.md` 增加常驻规则：本项目设计必须保护缓存前缀，`/plan-start` 之后会话的 system 提示不得变化；动态内容走消息而不是 `system`。这也是删除检查点的设计依据。
- 检查点不用用户消息替代：临时 user 消息会在下一轮消失、破坏尾部缓存点；存储型 synthetic 虽缓存安全，但会伪造人类发言、idle 钩子覆盖不到中断/失败，最终仍选择删除。

## Research

- 检查点涉及：`global/host/context-checkpoint.ts`、`global/host/context-checkpoint.test.ts`、`global/prompts/context-checkpoint.md`；`global/host/session.ts:19,63-98` 的前缀、标记类型、解析与清理；`global/host/hooks.ts:145-192` 的测量、`hooks.ts:276-313` 的注入与标记写入、`hooks.ts:436` 的会话删除清理；`docs/options.md:9,19-23` 的配置项；`global/host/hooks.test.ts:355-499` 的 10 个用例与 `hooks.test.ts:746-751` 的清理断言。全仓库 grep 确认没有其它引用。
- `global/host/hooks.test.ts` 的 `makeHook` 中 `messages`、`messagesReadFails`、`checkpointReadFails` 与 `session.context` 只被检查点用例使用（`hooks.test.ts:55-107`、`355-499`），删除功能时可一并清理。
- 写入门禁：`global/host/write-gate.ts:27-32` 的 `GATED_STATUSES` 为 Discussing、Plan review、Plan approved；`blockedMessage`（`write-gate.ts:131-144`）目前未提临时文件；`docs/plan-start-conventions.md:23` 已写明工作区外路径与 shell 不受限；相关测试在 `global/host/write-gate.test.ts:103-138`。
- 缓存审计（当前仓库）：system 的注入点只有 `global/host/hooks.ts:294-301`。conventions 与 language 每轮文本相同，激活后 system 稳定；唯一会随时段变化的是检查点指令。`global/host/context-budget.ts:7-11,212-225` 的 messages 变换是确定性的，且不重写首次出现，缓存前缀保持稳定。命令与任务通过 `ctx.session.synthetic` 追加存储型消息（`global/workflow/tasks.ts:493,543`、`global/workflow/commands.ts:284,517,610`），不碰 system。压缩按设计重置缓存，不属于违规。宿主侧 instructions（如 `AGENTS.md`）由 host 生成，源码改动不在插件设计范围内。
- 配置读取没有 schema：插件直接从 `ctx.options` 取键，未知键本来就被忽略，因此删除 `contextCheckpoint` 不需要迁移代码。
- 缓存调研（放弃该方案）：现状检查点向 `event.system` 追加指令、下一轮移除，同一段内两次重建缓存；OpenCode 默认缓存在第一个/最后一个 system part 与消息尾部打断点（`node_modules/@opencode/ai/dist/cache-policy.js`）。可行替代是 `experimental.idle` + `ctx.session.synthetic`（`@opencode/ai` 将其编译为 user 角色，见 oc-src `packages/core/src/session/runner/to-llm-message.ts:276-277`；内置 goal 插件同法），但最终决定不使用。
