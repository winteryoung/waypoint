# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 0ce07188178370ca21b79d652d30ec7cc74bbc93

## Goal

让缺 baseline 的仓库不再被阻塞：空基线按空树处理、审阅照常进行，并让任何阶段都不会被模型自行推进。

## Open decisions

- None

## Requirements

- `/code` 不再因为仓库没有任何提交而停下：baseline 行缺失、为 `unavailable` 或无法解析为提交时保持空基线并继续；仓库有 `HEAD` 时仍照旧把 `HEAD` 写回该行。
- `> Review baseline:` 为空基线时，完整审阅把范围当作"空树到工作区"的 diff：`git diff <empty-tree>` 加 `git status` 里未跟踪的文件，并照旧排除本任务的 plan/memory。
- 快速审阅对空基线（仓库存在但没有提交）同按空树取范围，不再因缺少 baseline 升级为完整审阅，也不拒绝给结论。
- 目录根本不在 git 仓库内时，完整审阅把工作区里除任务文件外的所有文件视为新增；快速审阅升级为完整审阅。
- 审阅不再请人类指定替代 baseline。
- 任何阶段完成自己的步骤并报告后，只要人类没输入命令，状态就停在当前状态，不进入下一状态；下一条 waypoint 命令只由人类运行，或由插件在一条命令内部自行推进。
- 这条常驻规则对任务期间的每一次请求都生效，不依赖模型记得阶段开始时的上下文。

## Approach

空基线等于空树：`unavailable` 是合法值，审阅范围就是"空树 → 工作区"的 diff 加未跟踪文件，直接复用现有"diff + 未跟踪"的取范围规则；目录不在仓库内时，完整审阅改为把工作区里除任务文件外的文件全部视为新增，快速审阅在无 diff 可用时升级为完整审阅。

`/code` 的 baseline 处理随之降级为"只补行、只写 `HEAD`，从不阻塞"，无提交时保持 `unavailable` 继续推进。

"只有人类能启动下一阶段"写进 `plan-start-conventions.md`（该文件由 hook 作为常驻 system 块注入，内容必须是静态规则）；`code-auto-review.md` 里重复的表述收回到这条规则。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不执行任何 git 写操作（`init`、`add`、`commit`），也不新增命令或参数 |
| 2 | 不改 `> Review baseline:` 行的取值格式，`unavailable` 继续表示空基线 |
| 3 | 不在命令层判断调用者是人类还是模型 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/commands.ts` | 去掉无提交时的停止，baseline 缺失时只补行/只写 `HEAD` |
| `global/prompts/code-review.md` | 空基线按空树取范围；无仓库时把工作区文件视为新增 |
| `global/prompts/code-review-fast.md` | 空基线按空树取范围；无仓库时升级为完整审阅 |
| `global/workflow/commands.test.ts` | 把"无 HEAD 时停下"改成"继续并保留空基线" |
| `global/prompts/plan-start-conventions.md` | 写 phase ownership 常驻规则 |
| `global/plan-start-conventions.test.ts` | 断言该规则存在 |
| `global/prompts/code-auto-review.md` | 收回重复的"不要启动 review" |
| `docs/waypoint-design.md` | 同步 Review baseline 一节 |

## Follow-ups

- None
