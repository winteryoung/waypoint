# 工作记忆：req

## 复核记录

- 轮次：第 1 轮
- 结论：不通过
- 阻塞项：
  1. 对外契约只登记了 plan 结构新增，未登记判据 1 变更（定位：`docs/plan/req.md`「对外契约」C1，关联「实现思路」复核条与落点 `global/prompts/plan-review.md`）；且未写存量 plan 缺 `## 需求` 时如何处理。改法：补一行判据变更契约，并二选一——存量缺节视为无该节不判不通过，或要求补节并把迁移写进后续待办。
- 本轮修复涉及的文件：`docs/plan/req.md`、`docs/memory/req.md`
- 已复核范围：已读 `docs/plan/req.md`、`docs/memory/req.md`、`AGENTS.md`、`global/templates/plan.md`、`global/prompts/plan-start-conventions.md`、`global/plan-start-conventions.test.ts`、`global/prompts/plan-review.md`、`global/prompts/plan-start.md`、`global/prompts/handoff-summary.md`、`global/prompts/plan-sediment.md`、`global/close.ts`、`global/tasks.ts`、`global/hooks.ts`（摘要相关区间）、`global/index.test.ts`（提示词与模板相关区间）、`global/close.test.ts`（节名夹具）、`docs/plan/fast-plan-review.md`；判据 1-6 全部检查，判据 5 不成立。
  - 第 1 轮之后 plan 范围新增 `global/prompts/plan-review-fast.md`（复核期间工作区出现 fast-plan-review 实现），契约新增 C2，下一轮应按完整复核，不沿用本轮增量基线。

## 调研

- 模板节序断言只在 `global/plan-start-conventions.test.ts`；`global/index.test.ts`、`global/close.test.ts` 里的节名是测试夹具，不绑定模板。
- `sectionsCleared` 只校验 `## 待决策` 与 `## 后续待办`，新增需求节不影响关闭校验。
- `global/hooks.ts` 的 `renderHandoffSummary` 只抽取 `目标` 与 `待决策`，`global/prompts/handoff-summary.md` 也只渲染这两节。
- `global/prompts/plan-review.md` 判据 1 当前为「目标可证伪」，仓库内没有其他提示词或测试复述该判据。
- 在途 plan `docs/plan/fast-plan-review.md` 状态为执行中，且没有 `## 需求` 节。
