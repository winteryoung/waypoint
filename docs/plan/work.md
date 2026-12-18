# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Knowledge captured
> Review baseline: 5e044649d660fd63011c92c04b200a64d12c0e65

## Goal

让 `/plan-review`（完整版与 `--fast`）能拦住计划内部逻辑不一致、自相矛盾的内容。

## Open decisions

- None

## Requirements

- 完整版 `/plan-review` 中，计划的 Goal、Requirements、Approach、Scope、External contracts 内部或相互之间存在逻辑矛盾时，评审结论为 fail，且 blocker 指出矛盾涉及的两个位置。
- `/plan-review --fast` 同样能对上述内部矛盾给出 fail。
- 快速版检查项标签到完整版标准编号的映射与实际编号一致，不出现指向错位。
- 相关自动化测试通过。

## Approach

在完整版评审标准中新增一条内部一致性标准，并在快速版增加对应检查项。

- 完整版新增一条独立标准，检查计划内部（同一节内及不同节之间）的逻辑矛盾；第 5 条只保留范围与契约完整性职责，不再重复范围自洽检查。
- 快速版新增对应 F 条目并同步更新标签映射；测试断言两版提示词均含该标准且映射一致。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不修改状态机、命令参数与报告协议 |
| 2 | 不修改 memory 或计划模板的结构 |
| 3 | 不扩大快速版的读取范围，仍不做事实核验 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-review.md` | 新增计划内部一致性评审标准 |
| `global/prompts/plan-review-fast.md` | 新增对应检查条目并同步标签映射 |
| `global/index.test.ts` | 补充提示词内容与映射一致性断言 |

## Follow-ups

- None
