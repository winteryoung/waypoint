# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: a4ebe6130ff8ce701b7afe3bcc0de7ce7f96348f

## Goal

让 `/plan-close` 接受 `--force` 跳过状态检查，让 `/code` 接受 `--skip-plan-review` 跳过 plan review 状态门。

## Open decisions

- None

## Requirements

`/plan-close`

- 人运行 `/plan-close --force` 时，即使 plan 状态不是 `Knowledge captured`（包括状态行缺失或为空），任务文件仍被删除并提交。
- 带 `--force` 时章节清空检查仍生效：`## Open decisions` / `## Follow-ups` 不是 `- None` 时拒绝删除。
- 工作区不干净时，带不带 `--force` 都拒绝删除并列出改动。
- 不带 `--force` 时行为不变：状态门仍要求 `Knowledge captured`。
- `/plan-close` 不接受任务参数：非开关文本仍报错并指向 `/plan-start`；未知开关报错并说明只支持 `--force`。
- `--force` 重复出现只计一次。
- 关闭成功后仍清除本会话激活标记，与现在一致。

`/code`

- 人运行 `/code --skip-plan-review` 且状态为 `Discussing` 或 `Plan review` 时，不被状态门拒绝，状态写为 `Implementing` 并交接编码。
- 该开关可与 `--auto-review` / `--auto-fast-review` 任意组合，组合后两者的效果都生效（自动评审标记写入、自动评审提示追加）。
- 不带该开关时行为不变：只有 `Plan approved` 或 `Implementing` 能进入编码。
- `--auto-review` 与 `--auto-fast-review` 仍互斥；未知开关、任务参数仍报错。
- 重复出现只计一次，三个开关以任意先后顺序书写均可。

## Approach

`/plan-close` 用单开关解析识别 `--force`，带 `--force` 时不调用 `decideClose` 状态门；`deleteTaskFiles` 内的章节清空、工作区干净与跟踪状态检查原样保留，已关闭 / 半关闭恢复分支与标记清理不变。

`/code` 的参数解析增加 `--skip-plan-review`；`decideCode` 增加一个 skip 选项：`Discussing` 与 `Plan review` 直接返回 `next: Implementing`，其余状态判定与文案不变；`ensureReviewBaseline` 用同一判定决定是否运行。命令描述与 README 同步。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | `/plan-close` 不接受任务名或 plan 路径参数 |
| 2 | 不改变 `deleteTaskFiles` 的章节清空与 git 检查 |
| 3 | 不改变自动评审标记的写入、清理与其失败分支，只扩参数解析 |
| 4 | 不改变 `/plan-start` 与其他命令的参数解析 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/commands.ts` | `/plan-close` 参数解析；`/code` 参数解析与状态门调用 |
| `global/workflow/status.ts` | `decideCode` 增加 skip 选项与对应文案 |
| `global/index.ts` | 两个命令描述补充新开关 |
| `global/workflow/commands.test.ts` | 覆盖两处新开关及其组合、拒绝分支 |
| `README.md` | 步骤 4、6 补充新用法 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | Command `/plan-close` | accepts no switch; only `Knowledge captured` can close | adds `--force`, which skips the status gate | users, plugin | added |
| C2 | Command `/code` | accepts `--auto-review` / `--auto-fast-review`; only `Plan approved` or `Implementing` can start coding | adds `--skip-plan-review`, which also starts coding from `Discussing` and `Plan review` and writes `Implementing` | users, plugin | added |

## Follow-ups

- None
