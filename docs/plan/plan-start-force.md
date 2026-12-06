# Plan: plan-start-force

> Memory: `docs/memory/plan-start-force.md`

> Workflow status: Implementation approved
> Review baseline: ef47870d4374b13148f64b213fb9c4804050700a

## Goal

让 `/plan-start --force` 把任意工作流状态的任务重置为新一轮模板，用于放弃当前任务并从 `Discussing` 重新开始。

## Open decisions

- None

## Requirements

- 人运行 `/plan-start --force <task>` 后，该任务的 plan 与 memory 被模板重写，`> Workflow status` 为 `Discussing`，`> Review baseline` 为当前 HEAD（git 不可用时为 `unavailable`）。
- 七种状态的任务都能被 `--force` 重置，包括 `Discussing`、`Plan review`、`Plan approved`、`Implementing`、`Implementation review`、`Implementation approved`、`Knowledge captured`。
- 重置后该任务成为当前会话的活动任务；会话按现有重置流程压缩，并收到与普通 `plan-start` 相同的交接——模型读两个文件、报告状态与路径、等待下一步。
- `--force` 只改写这两个任务文件，不回退工作区代码、不删除其他文件、不执行 git 操作；文件已在 git 中且无后续改动时可由用户自行恢复，否则旧内容不可恢复。
- 目标 plan 不存在时，`--force` 生成的模板文件（内容、状态与 baseline）与不带 `--force` 的新建一致；会话仍按 `--force` 的重置流程压缩与交接。
- 覆盖前不检查 plan 或 memory 的未提交改动；`--force` 即视为确认。
- 不带 `--force` 时，非 `Knowledge captured` 任务仍是只读加载、不压缩；`Knowledge captured` 任务仍会被自动重置。现有行为不变。
- `--force` 可与任务名以任意先后顺序出现，重复出现只计一次；其他未知开关、多个任务名或多余文本在写任何文件前报错，并给出可执行提示。
- 任务名为 `--force` 时仍可通过路径形式 `docs/plan/--force.md` 指定。
- 重置写文件失败、交接发送失败时保持现有错误语义：不留下状态写了一半却仍宣称成功的情况；交接失败时提示文件已重置、重跑 `/plan-start` 可重发。

## Approach

`/plan-start` 增加一层参数解析：识别独立的 `--force`，其余内容仍按现有规则解析为任务名或回退到活动任务。是否进入重置分支从「状态为 `Knowledge captured`」改为「带 `--force` 或状态为 `Knowledge captured`」，重置内容与后续压缩交接完全复用现有 `resetDocuments` 和 `handOffNewRound`，不新增分支逻辑。

`--force` 无条件走重置写入，因此目标 plan 缺失时也直接生成模板（相当于新建），不做存在性检查也不因未提交改动停止。命令描述和 README 同步说明新开关；测试覆盖各状态重置、参数组合、缺失 plan 与交接失败。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不回退已实现的代码或其他工作区改动 |
| 2 | 不执行 `git add`、`git commit`、`git push` |
| 3 | 不新增工作流状态，不改变七态顺序 |
| 4 | 不把重置扩展成 `/plan-close`、队列或其他命令的行为 |
| 5 | 不做旧轮次的备份、归档或回滚能力 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/tasks.ts` | 解析 `--force`；扩展重置条件；更新注释 |
| `global/index.ts` | `/plan-start` 命令描述加入 `--force` |
| `global/workflow/tasks.test.ts` | 覆盖任意状态重置、参数组合、缺失 plan、现有行为不变 |
| `README.md` | 补充 `--force` 用法与不可恢复提示 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | Command `/plan-start` | accepts only `<task>`; no argument uses the active task; resets only `Knowledge captured` | adds `--force`, which resets any status | users, plugin | added |
| C2 | Command `/plan-start --force` on a missing plan | no such switch | creates a fresh template plan and memory | users | added |

## Follow-ups

- None
