---
description: 产出复核：按 diff 判偏离与缺陷，或按收尾复核查全库口径
agent: code-reviewer
subagent: true
---

产出复核当前任务。不需要参数。

任务、基点、diff 已经由下面的输入包算好（基点来自 task memory 里最后一条「基点 <sha>」，没有就用 HEAD）。**若输入包说"无法确定任务"，直接列出候选并停，不要猜。**

!`node "{{CORE}}/workflow/scripts/review-bundle.mjs" --root .`

先读该任务的 `docs/plan/<task>.md`（决策表与批次两节）和 `docs/memory/<task>.md`（状态段与复核记录）。未跟踪文件必须逐个 read 全文。

模式看 todo 的 `## 批次`：

- 还有「待开工 / 进行中」→ **批次复核**：判本批是否偏离决策、有无缺陷。
- 全部「完成 / 关闭」→ **收尾复核**：除 diff 外，通读 `workflow/*.md`、`global/**/*.md` 与本仓 `AGENTS.md`；专查跨文件口径（同一事实两处说法不同、§ 引用错位、头部与正文不符、写了但不存在、阶段门与实际触发条件不符），每条给两处位置。

若本任务还没有任何实现改动（diff 只涉及 todo / plan / memory），在第一行提示"这更像方案复核，可改用 `/plan-review`"，然后仍按产出复核给结论。

复核规则与输出契约读 `{{CORE}}/workflow/task-workflow.md` §9.4 / §9.5 / §11。按 §9.4 出结论：通过 / 打回；阻塞项给 `file:line` + 一句理由 + 改法；末尾答 §11 的接手三问。**结论第一行写 `模式：批次 ｜ 收尾 ｜ 范围：<基点>..工作区`**（§9.4 的固定字段，只写这一种）。不要改文件。
