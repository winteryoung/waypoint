# 工作记忆：trivia

## 现状

- 摘要生成：`global/hooks.ts` 的 `renderHandoffSummary`（56–84 行）；`GOAL_HEADING` / `DECISIONS_HEADING` 在 30–31 行，`extractSection` 在 34–49 行，模板读取在 `buildHandoffSummary`（100 行）。
- 模板：`global/prompts/handoff-summary.md`，待决策节在 15–17 行（`## 待决策（原文自 plan 的 ...）` + `<decisions>`）。
- 测试：`global/index.test.ts` 的 `registerCompactionHook` 用例，fixture `planText`（245–265 行）含目标、待决策与一个“不在摘要里”的干扰节；断言在 337–339 行。
- 无测试把摘要模板节与 `templates/plan.md` 绑定；`plan-start-conventions.test.ts` 只管 plan 模板与约定。`docs/waypoint-design.md` 第 19 行只描述机制，不列摘要节，删节无需同步。
- 摘要不属对外契约：它只是注入会话的上下文文本，没有稳定的结构化消费者，故 plan 删掉该节。
- `plan-sediment.md` 第 14 行自己读 plan 找待决策；`plan-review.md` 整读 plan；`code-review.md` 以 plan 为判据，均不依赖摘要副本。

## 理由

- 摘要是一次压缩时的冻结快照：目标整任务不变，待决策在讨论与复核中被反复增删，冻结副本会过期，可能让模型重问已答复项。
- 摘要已给 plan 绝对路径，下游提示词都要求读 plan，副本没有信息增量，还带来不定长占用。
- 删后少两处兜底文案与分支。

## 被否项

- 折中：只渲染“待决策：N 条（见 plan）”。保留注意力信号、不复制易变正文，但要多一段计数解析与测试；先做纯删除，实测漏看再加。
- 保留原文（现状）：会让压缩摘要承担易变内容，风险见上。

## 待验证

- 改后跑 `npm test`（`vitest run`）确认 `registerCompactionHook` 用例通过。
