# Working memory: bugfix

## 研究结论

- 现象：会话 `ses_d829e10eeffeDIq1orOX3D7Wfv` 的 `docs/plan/p1-02.md` 处于 `Discussing`，Requirements 可见字符约 1764、Approach 约 868，均超过 `PLAN_SECTION_SIZE_SIGNAL = 800`；plan hash 也发生变化，但 `idle/<sessionID>` 持久状态一直停留在 `{"userTurn":true,"turn":4,...}`，没有 `lastCheck` 或 `chain`。
- 数据库统计：全部历史只有 3 个 `idle/` key，全部只有 `userTurn:true`，没有任何一次成功完成 idle 检查。说明问题不在单个 plan 内容，而在 idle 触发链路。
- 触发链路证据：`ctx.session.hook("prompt")` 在真实会话中生效（`idle/` 状态随每轮用户消息更新）；`ctx.event.subscribe({types:["session.idle","session.deleted"]})` 路径下 `handleSessionIdle` 从未成功写回状态，多次插件重载后仍如此。
- 宿主 API 证据：`node_modules/@opencode/plugin/dist/promise/session.d.ts:180-212` 定义了 `SessionIdle` 钩子 `experimental.idle`，文档说明在 Session 完成模型工作且无待处理输入、即将 idle 前触发，钩子接纳的 synthetic 消息会在同一 execution 中运行而不再进入 idle。
- 代码位置：`global/host/idle-events.ts:124-137` 注册 `prompt`/`generate` 钩子，`global/host/idle-events.ts:140-186` 通过事件订阅处理 `session.idle`；`global/host/idle-plan.ts:289-337` 是 `handleSessionIdle` 入口。
- 模拟验证：用真实 plan 文件和模拟 ctx 直接调用 `handleSessionIdle`，逻辑可正常走到语义 judge、`sendFixInstruction` 并写入带 `lastCheck` 与 `chain` 的状态，说明 `idle-plan.ts` 逻辑本身可用。
- 现有测试约束：`global/host/idle-loop-events.test.ts:344` 断言源码不包含 `experimental.`，`global/host/idle-loop-events.test.ts:347` 断言包含 `"session.idle"`；改动时需同步更新。
- 另发现：`checkPlanContract` 会把命令行用法中的 `<代码>`、`<合约>`、`<列名,...>`、`<code>` 当作未替换占位符；本任务不改该规则，仅记录。
- 调研过程中工作区未修改其他文件；`docs/plan/`、`docs/memory/` 当前为新任务文件。
