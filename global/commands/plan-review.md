---
description: 方案复核：把 plan 交给 plan-reviewer
agent: plan-reviewer
subagent: true
---

方案复核。任务 id 或 plan 路径：`$1`。**任务 id 只取**这个参数；不要从工作区改动、最近改过的文件、唯一 todo 或当前任务推断。

## 1. 定任务

- 为空：用 glob / read 列出仓库根下 `docs/plan/*.md`；恰好一个就用它（文件 stem 即任务 id）；多个把候选原样列给人并停，不要猜。
- 是路径：必须落在 `docs/plan/` 下，stem 即任务 id。
- 是任务 id：须匹配 `^[A-Za-z0-9._-]+$`，plan 路径为 `docs/plan/<task>.md`。
- 形状非法，或 `docs/plan/<task>.md` 不存在：列出 `docs/plan/*.md` 候选并停。

## 2. 复核

把任务 id 与 `docs/plan/<task>.md` 路径写进派单：plan-reviewer 按给定路径读全文（传文件，不要让它自己推断任务），再读该任务的 `todo-<task>.md`（存在则读）与 `docs/memory/<task>.md` 的状态段与复核记录。

按你的判断清单挑战决策；复核规则与输出契约读 `{{CORE}}/workflow/task-workflow.md` §9.1 / §9.4。按 §9.4 出结论：通过 / 有条件通过 / 打回；每条阻塞与每个条件都标 `关闭方式：自检 / 人审`，`自检` 类附验证方式；`人审` 类给更好的具体选项与成本差。不要改文件。
