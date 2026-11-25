# 实现阶段的子代理隔离（autopilot Stage 1）

> 方案：`docs/plan/subagent.md`（定稿 2026-11-25）
> 记忆：`docs/memory/subagent.md` — 开工前读状态与判据；配 agent、跑试跑前读实测成本
> 状态：批次 A 完成，批次 C 待开工（等下一个真实任务）
> 下一步：下一个任务的实现批次开始时，在目标仓会话里用 `implementer` 跑首批，结果记 memory 的「试跑记录」

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A `implementer` + 安装 | 完成 |
| C 试跑 1–2 批并记成本 | 待开工（等下一个真实任务） |
| B 试跑成立后写入流程 | 待开工 |

## 任务级验收

- 连续 2 个批次由 `implementer` 完成：验收通过、无越界改动
- 主会话的上下文不随实现过程增长（两批的 `session_v2` 可查）
- 每批的 cost / turns / 一次通过率在 memory 里可复算
- `core.md` 有一条说得清"谁执行、何时不用、何时切会话"的规则，读者测试四问全中

## 后续待办

- batch-check：验收、范围检查、review 包、commit、todo/memory 变更校验（Stage 2）
- loop：循环、路由、停机（Stage 3，等 batch-check 人肉稳定后）
- 评估 test-first 的独立 tester（只对可测批次）
- 评估 `implementer` 固定 low（本轮继承主会话，约 +5 个点）
- 评估 `explore` 固定 low
