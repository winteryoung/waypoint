# Plan: close-bugfix

> Memory: `docs/memory/close-bugfix.md`

> Workflow status: Knowledge captured
> Review baseline: 203375953678f1af615d8c605da6b25ffb649bac

## Goal

修复 `/plan-close --force` 被 git 状态阻挡的问题，让讨论阶段的内容先写入 plan 再回复用户，并在跨仓库的实现与审查流程中强制函数规模自查。

## Open decisions

- None

## Requirements

- 当工作区存在未提交修改，或 plan/memory 未被 git 跟踪、被 `.gitignore` 忽略时，用户执行 `/plan-close --force` 能看到 plan 与 memory 均被删除，命令报告关闭成功，且当前任务的 activation marker 被清理。
- 当 plan/memory 已经不存在时，用户再次执行 `/plan-close --force` 仍报告任务已关闭，不因工作区不干净而失败。
- 用户执行 `/plan-close --force` 时，plan 的 `## Open decisions` 或 `## Follow-ups` 未清空仍会拒绝关闭并提示先运行 `/plan-sediment`。
- 用户不带 `--force` 执行 `/plan-close` 时，行为与现在一致：仍检查工作流状态、工作区是否干净、任务文件跟踪状态，并按现有方式提交任务文件删除。
- `/plan-close --force` 不创建任务文件删除提交，其他未提交改动保持原样。
- 在 `Discussing` 阶段，当本轮讨论产生需要记录的内容时，模型在回复用户前先更新 plan：待决策项进入 `## Open decisions`，已确认结论落到对应 section；没有需要记录的内容时不强制修改 plan。
- 当用户在 `Discussing` 阶段完成一轮消息后 plan 相对本轮开始没有变化，自动检查作为兜底请模型确认本轮讨论是否需要记录；模型确认无需记录后不再重复催促。
- 在任意仓库执行 `/code` 时，模型在报告实现完成前逐项自查本轮新增或修改的函数，在完成报告中列出规模证据，对超过约 60 行、嵌套超过 3 层或局部变量超过 7 个的函数先拆分或给出不拆理由。
- 在任意仓库执行完整 `/code-review` 时，审查者逐项列出本轮变更函数的行数、嵌套和局部变量数，超过上述阈值且未给出具体不拆理由的函数计为 blocker；不要求仓库额外配置 lint 或测试。
- `/code-review --fast` 仍不检查尺寸标准。

## Approach

`--force` 走独立的直接删除路径：在保留 `## Open decisions` / `## Follow-ups` 清空校验的前提下，跳过 worktree 干净检查、任务文件跟踪/忽略分类以及 `git rm` 与提交，直接用文件系统删除已存在的 plan/memory，并复用现有成功报告与 activation marker 清理。

`--force` 下的重复关闭与半关闭恢复入口同样不读取 git 状态，只确认文件缺失并报告已关闭，保证脏工作区下可重复执行。

非 `--force` 路径继续使用现有 `deleteTaskFiles` 及其全部 git 检查与提交流程。

讨论先落 plan 的约束只在 plan conventions 的讨论阶段定义，并由 idle 自动检查兜底：用户轮次开始时记录 plan 指纹与轮次标记，进入 `Discussing` 且空闲时若 plan 未变化且本轮尚未确认，就发送一次确认提示让模型复查本轮讨论是否有需要记录的内容；idle 状态记录本轮已发送确认的轮次标记，模型回复后 plan 仍未变化即视为确认无需记录并清除该轮待检查状态，同一用户轮次不再重复发送，直到下一次真实用户轮次才重新检查。

函数规模约束不依赖仓库配置或额外 LLM 调用：规则文本放在 `global/prompts/` 下独立的共享片段中，由代码分别在 `/code` 与完整 `/code-review` 提示注入时拼入，两处都不复述阈值和判定条件；`/code` 报告前执行逐函数自查并列出规模证据，完整 `/code-review` 把逐函数规模证据作为必须输出并据此判定 blocker。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改变不带 `--force` 的 `/plan-close` 行为 |
| 2 | 不改变其他 waypoint 命令的 git 状态检查 |
| 3 | 不要求各仓库配置函数规模的 lint 或测试 |
| 4 | 不改变 `/code-review --fast` 不检查尺寸标准的现有范围 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/commands.ts` | `--force` 分支改走直接删除与无 git 检查的关闭流程 |
| `global/workflow/close.ts` | 增加不检查 git 状态的删除/关闭实现，保留现有非 force 流程 |
| `global/index.ts` | 更新 `/plan-close` 命令描述中的 `--force` 语义 |
| `global/workflow/close.test.ts` | 覆盖 force 在脏工作区、未跟踪/忽略文件下删除成功 |
| `global/workflow/commands.test.ts` | 覆盖 force 重复关闭、sections 未清空仍拒绝 |
| `global/prompts/plan-start-conventions.md` | 明确讨论阶段先写 plan 再回复的约束 |
| `global/prompts/plan-idle-fix.md` | 支持讨论内容未落 plan 时的一次确认提示 |
| `global/host/idle-loop.ts` | 在 Discussing 用户轮次后检测 plan 未变化并发送一次确认，确认后不重复触发 |
| `global/host/idle-loop.test.ts` | 覆盖讨论未改 plan 触发一次确认、已改 plan 或无记录内容确认后不触发 |
| `global/prompts/function-size.md` | 函数规模约束（阈值、自查与 blocker 判定）的唯一来源 |
| `global/prompts/code.md` | 增加 `/code` 完成前的逐函数规模自查要求 |
| `global/prompts/code-review.md` | 将逐函数规模证据列为完整审查必做项与 blocker 判定依据 |
| 现有提示组装代码 | 把函数规模共享片段分别拼入 `/code` 与完整 `/code-review` 提示 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI | `/plan-close --force` 只跳过工作流状态门，仍检查 worktree 干净、文件跟踪状态并提交删除 | `/plan-close --force` 跳过 git 状态检查，直接删除 plan/memory，不创建提交 | 使用 `/plan-close --force` 的用户与自动化 | breaking；需要保留检查时改用不带 `--force` 的 `/plan-close`，回滚时恢复 force 的 git 检查路径与测试 |
| C2 | page | `Discussing` 阶段模型可能只在会话中回复，plan 未写入本轮讨论内容 | 有需要记录的内容时模型回复前先更新 plan；用户轮次后自动检查发现 plan 未变化会请模型确认一次是否需要记录，无需记录则不强求修改 | 在 waypoint 任务中讨论的用户 | compatible；不改变 plan 模板和状态流转 |
| C3 | page | 完整 `/code-review` 对函数规模只给笼统判断，超长函数可能漏检 | `/code` 完成前以及完整 `/code-review` 必须输出逐函数规模证据，超阈值且无理由计为 blocker | 在任何仓库使用 Waypoint 实现和审查的用户 | compatible；不要求仓库新增配置，`--fast` 模式范围不变 |

## Follow-ups

- None
