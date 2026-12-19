# Working memory: work

## Research

- README 迁移内容位于 `README.md:29`（`Migration from earlier versions:` 段落）；上下文为 `README.md:23-27` 的任务流程步骤和 `README.md:31` 的交互语言章节。
- 审查 handoff 的 fast compaction 证据：
  - `global/workflow/commands-review.ts:35-47`：`codeReviewHandoff()` 固定 `compact: () => true`，`/code-review` 与自动审查共用；`planReviewTask` 未覆写，走默认压缩（`global/workflow/commands-transition.ts:123`）。
  - `global/workflow/commands-transition.ts:108-139`：先重写状态，再压缩，再以 `delivery: "queue"` 发送审查提示词，保证压缩排在 handoff 之前且摘要带上新状态。
  - `global/host/session.ts:205-237`：`compactBeforeHandoff` 写一次性 marker 并 `ctx.session.compact({ delivery: "queue" })`；空会话跳过，失败不阻塞 handoff。
  - `global/host/hooks.ts:66-125,262-300`：`compaction` hook 命中 marker 时用固定模板 `global/prompts/handoff-summary.md` 覆盖摘要，只含 task/status/触发命令/plan 路径/memory 路径/plan 的 `## Goal` 原文，不调用模型。
  - `global/prompts/code-review.md:10-17`：审查者按 `> Review baseline:` 的 diff、plan 的 Requirements/Scope/External contracts 与 memory 重新读仓库事实。
  - `global/workflow/commands-fast-compact.ts:24-66`：`/fast-compact` 复用同一压缩路径与摘要，但无 handoff，仅排队压缩且不改状态。
