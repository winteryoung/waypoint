# Working memory: plan-idle-compression

## 研究结论

- 当前检查入口：`global/host/idle-plan.ts:192-229` 的 `resolveIdleIssues` 先调用 `checkPlanContract`，再在 `planNeedsSemanticCheck` 为真时调用 `judgePlan`；`checkPlanContract` 不检查章节长度。
- 阈值与语义触发：`global/workflow/plan-contract.ts:33-37` 定义 `PLAN_SECTION_SIZE_SIGNAL = 800`；`global/workflow/plan-contract.ts:368-375` 的 `planNeedsSemanticCheck` 仅在 Requirements/Approach 可见字符数达到阈值时触发语义 judge，本身不产生问题。
- 实测案例：`D:\code\quant-planning\docs\plan\p1-02.md` 的 Requirements 约 1815 字符；idle 检查触发了语义 judge，但 judge 两次反馈都只提 Approach/占位符，未把 Requirements 长度判为违规，最终在轮数上限后停止，Requirements 仍超长。
- 语义 judge 提示词：`global/prompts/plan-idle-judge.md` 只依据 plan conventions 中 Requirements/Approach 的职责描述判定，没有明确长度上限；conventions 只写“readable in 2 minutes”。
- 修正提示词：`global/prompts/plan-idle-fix.md` 模板占位符为 `<plan>`、`<memory>`、`<details>`、`<instruction>`；具体修复步骤在 `global/host/idle-followup.ts:95-102` 的 instruction 中，目前只要求“解决列出的问题”，未说明把删减内容移入 memory、保留验收条件。
- 轮数上限：`global/host/idle-state.ts:11` 的 `MAX_AUTO_FIX_ROUNDS` 已为 1（bugfix 工作区改动，未提交）；同一 plan hash 复用 `lastCheck` 的逻辑在 `idle-plan.ts:199-202`，`lastCheck.issues` 会随问题列表自动缓存长度问题。
- 缓存结论：修正消息通过 `ctx.session.synthetic` 发回同一会话并追加在历史末尾，不改变 system prompt 与历史前缀；judge 的 `session.generate` 请求由 `generate` 钩子裁剪为独立请求，只影响该次辅助调用自身，不破坏主会话前缀缓存。

## 设计笔记 / 被否方案

- 不把 800 字符硬上限写进 `plan-start-conventions.md` 作为全局规则：那会同时改变 plan review 与人工约定；本任务只在 idle 自动检查里把已有阈值变成机械问题。若未来希望人类也按硬上限写计划，再单独改约定。
- 不只改 judge 提示词让模型“自觉”判长度：模型判断不稳定且会占用语义反馈名额；用同源阈值生成确定性长度问题，判 FAIL 不受语义 judge 左右。
- 不改 800 阈值和 1 轮上限，不新增触发路径；保留 `lastCheck` 按 plan hash 缓存语义，长度问题进入同一 issues 列表即可复用缓存。
- 达到 1 轮上限后保持静默清除修正链，不发送用户可见的停止说明（人类已确认 B）。
- 语义 judge 输入保持现状（只喂 Goal/Requirements/Approach 与章节职责契约），不加入 memory：职责判定是章节内性质；若要判 plan/memory 一致性需新增判定标准，超出本任务（人类已确认 A）。
