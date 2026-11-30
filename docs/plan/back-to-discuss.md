# Plan: back-to-discuss

> Memory: `docs/memory/back-to-discuss.md`

> Workflow status: Knowledge captured

## Goal

让同一对 plan / memory 文件承载连续多轮迭代，并让 plan 的约定明确区分需求（可观察结果）与实现（机制）。

## Open decisions

- None

## Requirements

- 无参数的 `/plan-start` 作用于当前会话的 active task，结果与显式传入该任务名相同；没有 active task 时保持现有的无参报错；带参数时行为不变。
- 目标文件缺失时创建，状态为 `Knowledge captured` 时重置，其余状态只读加载并报告状态。
- 重置后的 plan 与 memory 内容等于新建任务时的模板（plan 状态 `Discussing`，memory 只有标题行），文件路径与任务 id 不变。
- 重置前若 plan 或 memory 未被 git 跟踪、存在未提交改动，或当前目录不在 git 仓库内，命令停下并提示先提交，不覆盖任何内容。
- 重置这一轮开始时，会话上下文已压缩；压缩摘要不把 plan 的模板占位符当作目标。
- 每轮仍按七个状态完整走完，顺序只向前；`/plan-close` 仍是整个任务的最终收尾。
- 文档说明同一文件跨轮复用、重置的前置条件与恢复方式。
- plan 约定中出现一条边界说明，使模型在讨论阶段把实现机制、调用路径与复用归入 `## Approach`、`## Requirements` 只保留可观察结果；新增文字不重复已有的验收条件定义。

## Approach

- 重置是 `startTask` 的一个分支：写任何内容之前先完成模板与提示校验、状态判定和两文件的提交校验。
- 无参数解析从 active marker 取任务名补成参数，之后复用带参数的分支，不新增第二套路径。
- 提交校验与 `/plan-close` 共用从 `close.ts` 抽出的 `global/git.ts`，按两个文件路径判断，不要求整个工作区干净。
- 重置交接沿用其它 transition 的 `queue` 顺序，保证压缩先于提示；非重置分支保持原有交付方式。
- 摘要渲染对重置后的占位符 Goal 单独处理，不把模板文本当作目标带给模型。
- 在 conventions 的 `## Approach` 条补一句边界（机制、调用路径与复用属于本节），`## Requirements` 条只指向本节、不重述已有定义；方案复核判据 1 已覆盖“可观察结果”，不再复制第二份规则。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不新增状态、回退命令或循环门禁 |
| 2 | 不做 delta 对照表或快照文件 |
| 3 | 不自动提交 |
| 4 | 不改复核判据的语义 |

**Touch points**

| Path | What to do |
|---|---|
| `global/tasks.ts` | `startTask` 增加重置分支、无参数解析与提交校验 |
| `global/git.ts` | 新增：从 `close.ts` 抽出的 git 执行与工作区状态读取 |
| `global/close.ts` | 改为复用 `git.ts`，行为不变 |
| `global/hooks.ts` | 占位符 Goal 不写进压缩摘要 |
| `global/prompts/plan-start.md` | 说明重置后的新一轮从讨论开始 |
| `global/index.ts` | 更新命令描述 |
| `global/index.test.ts` | 无参重置、带参重置、非沉淀状态只读、未提交拒绝 |
| `global/close.test.ts` | 抽出后行为不变 |
| `global/prompts/plan-start-conventions.md` | 在 `## Approach` 与 `## Requirements` 各补一句边界（后者只指向，不重述） |
| `global/plan-start-conventions.test.ts` | 绑定新的边界表述 |
| `README.md` | 同一文件跨轮复用与前置条件 |
| `docs/waypoint-design.md` | 跨轮复用的设计约束 |
| `AGENTS.md` | 补一句重置语义 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI（`/plan-start`） | 只创建缺失文件，已存在则只读；无参数报错；不压缩上下文 | 无参数作用于当前任务；`Knowledge captured` 的任务会被重置为模板，重置后压缩再交接，新一轮上下文为空 | 使用 waypoint 的会话与人类 | breaking：重置会覆盖工作区内容。要求两文件已提交，恢复用 `git checkout <commit> -- docs/plan/<task>.md docs/memory/<task>.md` |

## Follow-ups

- None
