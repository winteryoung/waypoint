# Working memory: workspace

## Evidence: review baseline heuristic

- `/code` 与讨论同会话是设计出来的：`global/commands.ts:268-273`，`/code` 显式 `compact: false`，注释为 "its handoff stays in the same session that already has the discussion"；`/code-review` 默认 `compact: true`。
- 压缩摘要不携带提交信息：`global/prompts/handoff-summary.md:1-13` 只有 task / status / command / plan / memory / Goal。评审开始执行时，"本次编码会话"这条线索已被抹掉。
- 全量模式的失败方式不是纯 fail-safe：`global/prompts/code-review.md:18,22,23`。`:21`（有改动时只读 `git diff HEAD`）在编码中途提交过的情况下会漏审，且该路径没有人工检查点；`:22` 的干净分支靠会话推断，模型自认候选唯一就会用错基线。
- fast 模式最直白：`global/prompts/code-review-fast.md:14-22` 只读 `git diff HEAD` 与未跟踪文件，worktree 干净时 diff 为空且无升级规则，可能静默 `pass`。

## Evidence: why not write at a status transition

- 状态回退是文档化的路径：`global/status.ts:243-251` 要求人类在继续编码前把状态设回 `Implementing`；`global/status.ts:125-127` 允许 `Plan approved` 退回 `Plan review`。
- 因此"迁移时写"必须为重复进入、手改回退、`Implementation approved` 退回各加一条"已有不覆盖"的幂等分支，而基线定下后本就不应变动。
- plan 文件只在两处生成：`global/tasks.ts:137` `ensureDocuments`（仅当文件不存在）与 `global/tasks.ts:199` `resetDocuments`（`Knowledge captured` 后重置）；`startTask` 在 `global/tasks.ts:503-522` 已持有 `projectRoot`，改为传入即可。

## Implementation facts

- `fillSkeleton` 目前只替换 `<task>` 与 `<status>`（`global/plugin-files.ts:16-27`），新增占位符必须同步扩展它，否则 `<baseline>` 会原样留在 plan 里。
- `/plan-start` 的新建分支今天不调用 git（git 只在 `resetDocuments` 的 `checkCommittedPaths` 里用到），所以取提交号失败不能硬失败，否则非 git 目录从"可建任务文件"变成"不可建"。
- 模板头部行位置受测试约束：`global/plan-start-conventions.test.ts:243-249` 断言 `> Memory:` 下一行为空、再下一行是 status；把新行加在 status 之后可保持该断言不变。小节顺序断言在同文件 `:231-241`，不新增 `##` 小节即不受影响。
- 基线提前到任务起点后，plan 会以整篇新文档出现在 diff 中（讨论结束时提交过的话），memory 里还有评审记录，因此评审范围必须排除这两个路径，diff 与未跟踪清单都要排除。
- 范围取"基线提交到工作区"，所以任务开始前就已存在的未提交改动与未跟踪文件也会被计入；这是该机制固有的代价，任务开始时工作区脏就会把旧改动带进评审。
- 模板不只被 `/plan-start` 使用：`/plan-sediment` 步骤 1 会用 `<template>` 新建 plan，所以那句提示词补了 `<baseline>` 的填法，否则新任务会带着字面占位符进入评审。
- `ensureDocuments` 只在"plan 不存在"分支里取基线，读取已有 plan 的路径不额外跑 git；`resetDocuments` 本来就要写文件，直接取值。

## Decision record

- 采纳：评审范围统一锚在"任务起点"，由插件在 `/plan-start` 写入 plan 头部一行；两个评审模式共用同一范围规则，fast 仅在缺基线时升级全量。
- 放弃：写 memory（人类不可见、依赖模型自觉）；写独立 `##` 小节（需同步改 conventions、顺序测试与 criterion 1 / F1）；在状态迁移时写（回退路径的幂等开销）；用 memory 文件的首次提交推导基线（plan 与代码同一提交时会漏审）。
