# Working memory: bugfix

## 研究结论

- `global/host/idle-loop.ts` 原先用进程内 `suppressedIdleSessions` / `commandExecutionCounts` 保存命令交接抑制；`prompt` hook 命中抑制时直接返回，不清理标记。首个 `session.idle` 丢失、插件重载或多实例时抑制永久残留，后续真实用户轮次永远不会写入 `idle/<sessionID>`，因此计划检查不运行。
- `global/workflow/commands.ts` 的 `makeCommand` 是唯一调用 `beginCommandHandoff` 的位置；`ctx.session.synthetic` 是命令交接提示的发送入口。
- 现有测试基线：`npx vitest run` 的 450 个测试全部通过；新增回归测试位于 `global/host/idle-loop.test.ts`。
- `global/workflow/tasks.test.ts` 中成功命令原先只断言 `active/`、`compaction/` 存储键和写入顺序；现在成功命令结束时新增 `idle/ses_test` 抑制状态写入，失败命令不写存储。
