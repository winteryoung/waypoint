# Working memory: workspace

## Current README shape

- `README.md` 共 109 行，当前小节顺序：标题 + 一段介绍、`## Why a workflow instead of prompts`、`## Install`、`## Interaction language`、`## Commands`（7 行表格，含每个命令的参数说明）、`## Workflow states`（7 行状态表）、`## From zero to a closed task`、`## Reusing a plan and memory across rounds`、`## Model compatibility`、`## Limitations`、`## License`。
- 「从零到关闭」一节（`README.md:63-83`）已经按顺序走了一遍 `/plan-start` → 讨论 → `/plan-review` → `/code` / `/code-review` → `/plan-sediment` → `/plan-close`，并提到 `--fast`、`--auto-fast-review`，末尾给出用 grep 查看状态的命令。
- `docs/waypoint-design.md:7-15` 已有一张与 README「Workflow states」几乎等价的状态表，所以删掉 README 的状态表不会丢信息。
- README 的「Commands」表里有些细节在设计文档里没有：`/plan-review` 从 `Plan approved` 重新打开评审、`/plan-sediment --conservative`、`/fast-compact`、`/plan-close` 对 git 跟踪文件的 `git rm` 行为、以及「只有 `plan-start` 接受任务参数」这条。按本轮决策这些细节直接随表删除。

## Test constraint

- `global/readme-tables.test.ts:99-113` 通过 `section(content, "## Commands")` 和 `section(content, "## Workflow states")` 断言 README 的第一列等于 `COMMAND_SEQUENCE`（7 个命令，含 `fast-compact`）与 `STATUS_SEQUENCE`（7 个状态）。删掉这两张表会让这两个用例失败，因此实现时必须同时修改该测试。
- 同一文件的 `describe("README install command")`（`readme-tables.test.ts:76-97`）只依赖安装命令，保留。

## Repo facts

- `package.json:7-10` 记录仓库地址 `git+https://github.com/winteryoung/waypoint.git`；README 里用的网页链接应为 `https://github.com/winteryoung/waypoint`。
- 包名 `opencode-waypoint`（`package.json:2`），版本 1.2.0。

## Decisions resolved this round

- 尾部保留「交互语言 + 跨轮复用 + 限制」三节，全部排在主线之后。
- 删掉的参考型细节直接删除，不迁入设计文档、不在 README 留极简清单。
- 「交互语言」后置，不打断上手节奏。
- README 顶部保留 GitHub 链接用于 npm 引流；「模型兼容」并入限制的一句话。
- `/fast-compact` 不进主线，只在尾部用一句话提到。

## Implementation evidence

- `README.md` 重写后 58 行（原 109 行）；小节顺序为 Install → From zero to a closed task → Interaction language → Reusing a plan and memory across rounds → Limitations → License，无 `## Commands` / `## Workflow states` 表。
- `global/readme-tables.test.ts` 只保留安装命令的两个用例；表格相关 import、常量与 `section` / `firstColumn` 辅助函数已删除。
- `npm test`：13 个测试文件、348 个用例全部通过（vitest 3.2.7）。
- 评审通过后，按人工要求删掉了「To check the state from a shell at any point」的 grep 代码块，改为在 `/plan-start` 后提示在编辑器打开 plan 看 `> Workflow status`；此改动经人工确认直接改、不走流程。`global/readme-tables.test.ts` 复跑 2/2 通过。
- 随后按人工要求简化 `## Interaction language`：保留一句默认语言、命令、「不带参数打印当前值」、「标题/状态行/代码/提交/文档仍用英文」；删掉「逐字透传、任意非空名称、改全局配置并保留其他设置、machine-read report fields」等细节。
