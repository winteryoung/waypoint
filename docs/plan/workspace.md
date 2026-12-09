# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Implementing
> Review baseline: b958803be368f0851d1262b476ab5f0a4e644761

## Goal

`/code` 开始编码前，若 plan 的 `## Open decisions` 未清空，就按 `/plan-close` 同一套判定拒绝开始。

## Open decisions

- None

## Requirements

- 在 `Discussing`、`Plan review`、`Plan approved`、`Implementing` 任一状态下运行 `/code`，若 `## Open decisions` 去掉注释与空行后不是恰好 `- None`（包括整节缺失），命令报错停止并提示该节未清空；plan 与 memory 的字节、状态均不变，也不发送编码 handoff。
- 同一情况下带 `--skip-plan-review`（从 `Discussing` 或 `Plan review` 起步）也按同样方式停止。
- 该节为 `- None` 时（节内允许注释与空行），`/code` 的推进、baseline 处理与 handoff 与改动前一致。
- 状态门本身不通过时（如 `Implementation approved`、状态行缺失），仍只报状态门错误，不额外报该节问题，也不改动 plan。
- 该判定与 `/plan-close` 共用同一份实现；`/plan-close` 仍要求 `## Open decisions` 与 `## Follow-ups` 同时清空，行为不变。

## Approach

- 总体：把 plan 分节的清空判定提取为唯一实现，`/code` 复用它对 `## Open decisions` 做入口检查，`/plan-close` 复用它对两节做检查。
- 判定：新增 `global/workflow/plan-sections.ts`，导出「取某节正文」与「该节是否清空」两个函数；清空规则（去注释、去空行后恰好一行 `- None`，缺失节算未清空）只在这里定义。
- 检查位置：`codeTask` 在编码门判定为继续之后、`ensureReviewBaseline` 之前读取一次 plan 并检查该节；复用同一次读取给 baseline 处理。未清空即抛 `StopError`，文案写在代码里。
- 测试：`commands.test.ts` 覆盖 `/code` 的拒绝与放行，`close.test.ts` 覆盖判定迁移后 `/plan-close` 行为不变。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改 `/plan-review`、`/code-review`、`/plan-sediment` 的入口检查 |
| 2 | 不在 `/code` 时要求 `## Follow-ups` 清空，它仍只在 `/plan-close` 检查 |
| 3 | 不改 `decideCode` 的状态判定与既有状态文案 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/plan-sections.ts` | 新增：分节清空判定的唯一实现 |
| `global/workflow/close.ts` | `sectionsCleared` 改为调用共享判定 |
| `global/workflow/commands.ts` | `/code` 入口检查与失败文案 |
| `global/workflow/commands.test.ts` | `/code` 拒绝/放行用例 |
| `global/workflow/close.test.ts` | 判定迁移后行为不变的用例 |
| `README.md` | `/code` 一段补充「该节需已清空」的前提 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI（`/code` 命令） | 状态门通过即开始编码 | 状态门通过且 `## Open decisions` 已清空才开始编码 | 运行 `/code` 的用户与模型 | breaking；迁移：先把该节写成 `- None` 再运行 `/code` |

## Follow-ups

- None
