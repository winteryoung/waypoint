# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 15cea478d24d5e42fbd7fc98c533ea564a29280c

## Goal

让以文档为产物的任务也无法在 `/code` 之前修改任何文件，从而强制走完 waypoint 流程。

## Open decisions

- None

## Requirements

- 状态为 `Discussing`、`Plan review`、`Plan approved` 时，对本任务 plan 与 memory 以外路径的 `write` / `edit` / `patch` 调用被拒绝，模型随后报告当前状态与 `/code`，不再尝试其他写法。
- 同一状态下写本任务的 plan 与 memory 仍成功，讨论流程不受影响。
- 状态进入 `Implementing` 后，代码、文档、README、配置、prompt、脚本、数据的写入均不再被拦截；`Implementation review` 中按评审结论的修复与 `Implementation approved` 的知识沉淀同样放行。
- 注入的约定明确列出：任何文件的创建或修改都算实施，产物类型（含文档）不改变门禁；写文档的请求不是启动指令。
- 拒绝消息包含当前状态与应运行的命令，且只让该次工具调用失败，不终止会话。
- 子会话不受该门禁拦截，语义与现状一致。
- 新增与更新的测试覆盖上述状态矩阵、plan/memory 豁免、patch 的多文件路径与子会话跳过。

## Approach

- 总览：把「`/code` 之前不得改文件」同时写进注入约定并用工具层硬拒，让文档类任务与代码类任务受同一道门禁约束。
- 约定：在 `plan-start-conventions.md` 新增 `## Write gate before implementation` 一节，集中定义允许的写路径、适用的三个前置状态，以及「任何文件修改都算实施、写文件请求不是启动指令」；`## Discussion phase` 只引用该节，不再重复定义。
- 工具层：新增 `global/write-gate.ts`，注册 `tool.execute.before`；只对自身带激活标记的主会话生效，在三个前置状态下对 `write` / `edit` / `patch` 解析目标路径，plan 与 memory 之外抛出拒绝错误，消息带当前状态与 `/code`；标记、计划或状态读不到时放行。
- 注册：`global/index.ts` 的 `setup` 注册该 hook。
- 测试：更新 `plan-start-conventions.test.ts` 的绑定；新增 `write-gate.test.ts` 覆盖状态矩阵、路径豁免与 patch 多文件；`index.test.ts` 绑定新 hook 的注册。
- README 把「before code is written」的表述改为覆盖任意产物，文档与代码同等适用。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不拦截 `shell` 等命令类写入，讨论阶段仍可用 `rg`、`git status` 等研究命令；shell 仍可绕过该门禁。 |
| 2 | 不拦截子会话的写入，仅主会话生效。 |
| 3 | 不改变 `Implementation review`、`Implementation approved`、`Knowledge captured` 的写权限，评审修复与知识沉淀需要写文件。 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-start-conventions.md` | 新增写门禁一节，讨论阶段改为引用 |
| `global/plan-start-conventions.test.ts` | 更新措辞绑定测试 |
| `global/write-gate.ts` | 新增工具层写门禁 hook |
| `global/write-gate.test.ts` | 新增状态矩阵与路径豁免测试 |
| `global/index.ts` | 注册写门禁 hook |
| `global/index.test.ts` | 绑定新 hook 注册 |
| `README.md` | 交付物类型措辞改为非代码中心 |

## Follow-ups

- None
