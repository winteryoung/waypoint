---
description: 产出复核：把本批 diff 交给 code-reviewer
agent: code-reviewer
subagent: true
---

产出复核当前任务。不需要参数。

任务、基点、diff 已经由下面的输入包算好（基点来自 task memory 里最后一条「基点 <sha>」，没有就用 HEAD）。**若输入包说"无法确定任务"，直接列出候选并停，不要猜。**

!`node "{{CORE}}/workflow/scripts/review-bundle.mjs" --root .`

先读该任务的 `docs/plan/<task>.md`（决策表与批次两节）和 `docs/memory/<task>.md`（状态段与复核记录）。未跟踪文件必须逐个 read 全文。

若本任务还没有任何实现改动（diff 只涉及 todo / plan / memory），在结论第一行提示"这更像方案复核，可改用 `/plan-review`"，然后仍按产出复核给结论。

复核规则与输出契约读 `{{CORE}}/workflow/task-workflow.md` §9.4 / §9.5 / §11。按 §9.4 出结论：通过 / 打回；阻塞项给 `file:line` + 一句理由 + 改法；末尾答 §11 的读者三问。**结论第一行必须写明复核范围 `范围：<基点>..工作区`**。不要改文件。
