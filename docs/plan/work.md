# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: 228063e0d42171f96461ad10965f536b32c36969

## Goal

让计划评审在实现前拦住没有明确出处的结构化变更。

## Open decisions

- None

## Requirements

- 结构化变更包括固定章节、模板结构、占位符、对外契约、数据模型、配置或协议结构等形状的新增、修改或删除。
- 使用 `/plan-review` 或 `/plan-review --fast` 时，若计划的 `## Approach` 依赖结构化变更，而 `## Requirements`、`## Scope` 或 `## External contracts` 中没有明确写出该变更，评审不通过并指出缺失出处。
- 结构化变更已有明确出处时，全量与快速计划评审都不会因此误报。
- 计划评审的提示词测试覆盖上述通过与不通过情形。

## Approach

一份“结构化变更必须有明确出处”的计划评审规则：只有 `## Requirements`、`## Scope` 或 `## External contracts` 的明确文字才算授权，`## Approach` 的机制描述不能替代。全量与快速计划评审共用同一判定，提示词测试绑定规则存在。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不修改实现评审（Code Review）提示词与判定 |
| 2 | 不修改计划模板或现有计划格式 |
| 3 | 不修改评审结论、状态流转与报告协议 |
| 4 | 不新增脚本级结构出处机械检测 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-review.md` | 补充计划评审的结构出处判定 |
| `global/prompts/plan-review-fast.md` | 补充快速计划评审的结构出处判定 |
| `global/review-prompts.test.ts` | 覆盖全量与快速计划评审提示词规则 |

## Follow-ups

- None
