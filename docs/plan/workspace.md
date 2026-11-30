# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured

## Goal

让实现评审的起点由插件在任务开始时固定下来，任何提交时机都不再导致漏审。

## Open decisions

- None

## Requirements

- `/plan-start` 生成任务文件时，把当时的提交号写进 plan 头部的固定行；新建与重置两条路径都写，取不到提交号时写入缺失标记且不阻断创建。
- 评审范围等于"该提交号到工作区"的 diff 加未跟踪文件，并排除本任务的 `docs/plan/<task>.md` 与 `docs/memory/<task>.md`；worktree 是否干净、编码中途是否有提交，都不改变范围；任务开始前就已存在的未提交改动与未跟踪文件同样计入。
- 基线缺失或无法解析时：全量模式报出候选基线（如该任务文档的历史提交）并询问人类、不给 `pass`；fast 模式不给结论，升级为全量。
- 现有测试全部通过，包括 `plan-start-conventions.test.ts` 的模板小节顺序与 status 行位置断言。

## Approach

基线由插件在任务文件生成时写入 plan 头部的一行 `> Review baseline:`，是评审唯一的起点来源；该行放在 status 行之后、不新增 `##` 小节，因此不牵动 plan 约定、小节顺序测试与评审标准。

两个评审模式共用一条范围规则——基线到工作区的 diff 加未跟踪文件，并排除本任务的两份文档；缺基线是这条规则唯一的例外，全量问人、fast 升级。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改 `/code`、状态迁移与 session storage。 |
| 2 | 不新增 `##` 小节，不改 plan 约定文件与评审标准。 |
| 3 | 不让取提交号失败变成 `/plan-start` 的硬失败。 |

**Touch points**

| Path | What to do |
|---|---|
| `global/templates/plan.md` | 头部加 `> Review baseline: <baseline>` 行 |
| `global/plugin-files.ts` | `fillSkeleton` 支持 `baseline` 占位符 |
| `global/tasks.ts` | 新建与重置两条路径写入提交号或缺失标记 |
| `global/prompts/code-review.md` | 范围收敛为基线规则，排除任务文档，补缺基线处理 |
| `global/prompts/code-review-fast.md` | 改为同一范围规则，缺基线升级全量 |
| `global/index.test.ts` | 补基线写入与缺失标记的断言 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | data (plan header) | 只有 `> Memory` 与 `> Workflow status` 两行 | 多一行 `> Review baseline: <baseline>` | 插件（`/plan-start`、两个评审模式）、人类 | compatible；旧 plan 无此行时评审按缺基线处理 |

## Follow-ups

- None
