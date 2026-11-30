# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured

## Goal

把 Touch points 重新定义为"预期"而非白名单，并让计划审查与实现审查的判据改以需求、合同和"不做什么"为锚。

## Open decisions

- None

## Requirements

- `plan-start-conventions.md` 的 touch point 条目不再称其为文件白名单，并写明"列出的可能不改、需求需要时可能改到清单外"。
- 实现审查判据 1 只在三种情况下判 fail：出现 `## Requirements` / `## External contracts` 之外的行为、触及 `## Scope / Not doing`、夹带与任何需求无关的改动（随手重构、格式化、依赖变更）；改动落在清单之外本身不判 fail。
- 实现审查判据 2 只在 `## Requirements` 某项、`## External contracts` 某行或 `## Approach` 点名的必要机制缺失时判 fail；清单内文件未改动本身不判 fail。
- 快速实现审查的 F1 与读取范围同步这条语义，读取范围包含 `## Requirements`。
- 计划审查的范围判据与快速计划审查的 F1 不再要求 touch points 覆盖 approach。
- 修复半径规则只在 `review-conclusion-common.md` 定义一次：同类位置一起改，半径由本次已改动的文件界定，需要越出时在报告里说明理由；代码审查与计划审查的提示不再各自复述该规则。计划审查记录中的"本轮修复触及的文件"按实际改动路径记录，不再由 touch-point 表限定。
- 现有测试全绿；测试断言判据 1、2 与快速 F1 不再以文件清单判定，且实现审查判据仍为 14 条。

## Approach

- 语义单一来源：touch point 的"预期而非白名单"只在 `plan-start-conventions.md` 定义一次，各判据按其语义判断而不重述定义。
- 判据重锚：两条实现审查判据从文件清单改锚到需求、合同与"不做什么"；清单只作为定向阅读的线索，清单内外都按"这次改动服务于哪条需求"判断。
- 夹带即越界：与任何需求无关的改动判 fail，不降级为建议。
- 计划审查去补集：计划审查不再要求清单穷尽 approach，只要求计划内部自洽。
- 修复半径：规则收敛到 `review-conclusion-common.md` 定义一次，半径由本次已改动的文件界定，越出时说明理由。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 审查的结论裁决、状态值与报告格式（`review-conclusion-common.md` 只新增修复半径条目，其余不动；两个 `*-review-common.md` 不动） |
| 2 | 计划模板的章节顺序与表格结构（`global/templates/plan.md`） |
| 3 | 其余 12 条实现审查判据，以及快速审查的 F2、F3 |
| 4 | `/plan-start` 的讨论流程、命令参数与 `waypoint_message` 工具描述 |
| 5 | 安装脚本与已安装的 OpenCode 全局配置 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-start-conventions.md` | 重写 touch point 语义条目 |
| `global/prompts/review-conclusion-common.md` | 新增修复半径条目（单一定义处） |
| `global/prompts/code-review.md` | 重写判据 1、2，删除本地修复半径段落 |
| `global/prompts/code-review-fast.md` | 改 F1 与读取范围 |
| `global/prompts/plan-review.md` | 改范围判据与修复记录字段，删除本地修复半径段落 |
| `global/prompts/plan-review-fast.md` | 改 F1 |
| `global/index.test.ts` | 调整并新增判据措辞断言 |
| `docs/backlog.md` | 删除本条已转为本任务的条目 |

## Follow-ups

- None
