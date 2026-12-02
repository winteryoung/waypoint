# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 52bca2882fd4d4ac50755772686084acc46b12b5

## Goal

让写门禁只约束工作区、缺少 git 时能建立 review baseline、空会话重开轮次不再产生 compaction 报错，并把需求写法在计划约定里收窄为使用者可观察的结果。

## Open decisions

- None

## Requirements

- 工作区边界：状态为 `Discussing`、`Plan review` 或 `Plan approved` 时，主会话保存工作区之外的文件（例如 `~/opencode-memory/` 下的记忆文件）不再被门禁拒绝；工作区内本任务 plan 与 memory 以外的文件仍被拒绝，提示仍指向 `/code`。
- 工作区内豁免不变：本任务的 plan 与 memory 始终可写，子会话始终不受门禁约束。
- 门禁说明同步：`global/prompts/plan-start-conventions.md` 的 “Write gate before implementation” 一节改为按会话工作区描述拦截范围，不再把所有 plan/memory 之外的路径都描述为会被拒绝。
- README：`From zero to a closed task` 的步骤中包含一行 `git init`。
- baseline：`/code` 在改变状态与交接之前，在会话工作区检查当前任务计划文件的 `> Review baseline:`。
- baseline 可用：值能被 git 解析为提交时直接继续，不改写该行。
- baseline 缺失或不可解析且仓库已有 `HEAD`：`/code` 把 `HEAD` 写回 `> Review baseline:` 后继续，其他行不动。
- 仓库没有 `HEAD`：`/code` 停下，指出基线不可用并给出 `git init`、`git add -A`、`git commit` 的确切命令，说明重跑 `/code` 会把新的 `HEAD` 写回基线；不写任何文件、不改变状态、不发交接。
- compaction：在没有任何消息的会话里执行 `/plan-start` 重置 `Knowledge captured` 任务时，不再产生 `compaction.unavailable: Nothing to compact yet` 的失败记录；任务文件重置、任务仍处于活动状态、交接消息照常送达。
- 计划约定：`## Requirements` 的说明改为从使用者视角写可观察结果（谁、在什么条件下、看到什么变化）；可以点名用户可见的命令、状态与文件，模块、函数、调用路径与复用仍只写进 `## Approach`。
- 计划约定不变：`## Approach` 与 `## Scope` 的现有职责保留，不新增独立的“业务语言 / 实现语言”规则条目。
- 既有测试全部通过，并新增覆盖工作区边界、baseline 检查、空会话 compaction 与约定文案的测试断言。

## Approach

门禁以会话工作区为边界，`/code` 在交接前校验并补写 baseline，`compactBeforeHandoff` 在会话没有消息时跳过排队；README 与设计约束同步更新。

- 门禁：`write-gate.ts` 只判定落在 `resolveProjectRoot` 所得工作区内的目标，工作区外直接放行；本任务 plan / memory 豁免与子会话放行保持不变；`plan-start-conventions.md` 的 Write gate 一节同步改为工作区边界。
- baseline：`/code` 在状态推进和交接之前，在会话工作区读取基线行并用 git 校验；缺失或不可解析时按“有 `HEAD` 就写回、没有 `HEAD` 就停下给命令”处理，写回只改 `> Review baseline:` 一行。
- compaction：`compactBeforeHandoff` 先确认会话已有消息；空会话不写 marker、不调用 `session.compact`，直接作为无需压缩返回。所有交接共用这一入口。
- 约定文案：`plan-start-conventions.md` 的 `## Requirements` 一句在“可观察结果”后补上使用者视角与可见面的边界，保留现有 “observable result” 与 “Implementation mechanism” 措辞；`## Approach` 与 `## Scope` 的文字不动，测试只补断言。
- 文档：README 在快速开始的命令块里加 `git init`；`docs/waypoint-design.md` 记录门禁的工作区边界与 baseline 的检查/写回约束，并把 compaction 结论改成“空会话跳过”。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改变门禁覆盖的状态集合，也不改 `/plan-close` 的删除前置检查 |
| 2 | 不在用户仓库里自动执行 `git init`、`git add` 或 `git commit` |
| 3 | 不改动 `/plan-start` 对 `unavailable` 基线的写入规则 |
| 4 | 不新增独立的“业务语言 / 实现语言”规则条目；Scope 的路径清单仍是一文件一行，只按本计划需要增删行 |

**Touch points**

| Path | What to do |
|---|---|
| `global/write-gate.ts` | 门禁边界改为工作区 |
| `global/write-gate.test.ts` | 覆盖工作区外放行与工作区内拒绝 |
| `global/session.ts` | 空会话跳过 compaction |
| `global/index.test.ts` | 覆盖重置、节点交接与空会话路径 |
| `global/commands.ts` | `/code` 的 baseline 检查与写回时机 |
| `global/status.ts` | baseline 行的定位与替换 |
| `global/git.ts` | 校验基线提交、读取 `HEAD` |
| `global/prompts/plan-start-conventions.md` | 改写 Requirements 一句与 Write gate 一节 |
| `global/plan-start-conventions.test.ts` | 补使用者视角与工作区边界的断言 |
| `README.md` | 加 `git init` 一行 |
| `docs/waypoint-design.md` | 记录门禁工作区边界与 baseline 约束，更新 compaction 结论 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | page | `From zero to a closed task` 没有 git 步骤 | 该步骤含一行 `git init` | 新使用者 | added |
| C2 | tool·CLI | `/code` 不检查计划基线 | `/code` 在基线不可解析且无 `HEAD` 时停下给命令，或在仓库已有 `HEAD` 时自动写回 | `/code` 的使用者 | breaking（迁移：按停下的提示执行 `git init`、`git add -A`、`git commit` 后重跑 `/code`；回滚：停下时不写任何文件，仓库保持原状） |

## Follow-ups

- None
