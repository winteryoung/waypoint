# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured

## Goal

删掉 `/plan-sediment` 里「不做要说明理由」的要求，让「不做」不再指向一个并不存在的记录位置。

## Open decisions

- None

## Requirements

- `global/prompts/plan-sediment.md` 的「Resolve open items」不再要求「不做」的条目给出理由，同时保留三个去处、逐条确认与不许静默丢弃。
- `docs/backlog.md` 不再包含这条待议项。

## Approach

只改 `plan-sediment.md` 第 1 步的两句文案，流程与写入动作不变。

- 去处句去掉 `with a reason`，三个去处保持不变。
- 逐条呈现句的括号只保留「转成新计划时给出名称」。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | `## Scope / Not doing` 的「理由写进 memory」规则，它与本条无关 |
| 2 | sediment 的候选知识扫描、报告与状态行逻辑 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-sediment.md` | 第 1 步去掉「不做要给理由」，其余字句不动 |
| `docs/backlog.md` | 删除这条已决议的待议项 |

## Follow-ups

- None
