---
description: 方案复核：把 plan 交给 plan-reviewer
agent: plan-reviewer
subagent: true
---

方案复核当前任务。不需要参数；若后面带了文字，那只是补充说明，不要当任务 id 用。

任务怎么定：
1. 看 `git status --short` 里被改动的 `docs/plan/*.md` / `todo-*.md`，它们的 stem 就是任务 id。
2. 只有一个 `docs/plan/*.md` 时，就用它。
3. 仍不唯一，在结论开头列出候选并停，不要猜。

候选与工作区状态：

!`ls docs/plan/*.md; ls todo-*.md; git status --short`

读该任务的 `docs/plan/<task>.md` 全文，以及 `docs/memory/<task>.md` 的状态段与复核记录。

按你的判断清单挑战决策：选项有没有漏、被否理由成不成立、每批是否一个接缝且验收可证伪、风险兜底是否具体、该归 memory 的细节有没有放错家。按输出契约出结论：通过 / 有条件通过 / 打回；阻塞项要给更好的具体选项与成本差。不要改文件。
