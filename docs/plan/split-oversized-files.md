# Plan: split-oversized-files

> Memory: `docs/memory/split-oversized-files.md`

> Workflow status: Implementation approved
> Review baseline: 429e1da64abd1c0f018d64684cc4f565346dfef6

## Goal

按新的代码尺寸规则拆分库里现有明显超限的代码文件，并保持行为不变。

## Open decisions

- None

## Requirements

- 任务开始时超过约 400 非空行的 11 个存量代码文件及其对应测试文件全部被拆分，拆分后每个结果文件低于约 400 非空行，且每个文件只承担一个可独立命名的职责。
- 拆分不改变任何对外可观察行为：插件的命令、工具、hook、状态流转、提示词内容与退出码保持现状，`npm test` 全部通过。
- 现有测试随被测代码一起移动，不删除、不跳过、不放宽断言；拆分后被移动的测试仍覆盖原有场景。
- 包入口与导出路径不变（`.` 与 `./tui`），插件仍能正常加载。
- 拆分产生的新文件不包含新增的超限函数，不改动与拆分无关的代码逻辑。

## Approach

按「先拆源文件、再随代码拆测试、保留原模块入口」推进，纯结构调整，不改行为。

- 源文件按已有职责块拆为同目录子模块：`idle-loop.ts` 拆为状态存储、handoff 与 plan 检查/事件处理等模块；`commands.ts` 拆为参数解析、审查基线、各命令执行与 prompt 组装；`close.ts` 拆为路径清理、普通关闭/恢复、force 关闭/恢复；`tasks.ts` 拆为文档初始化、目标解析与启动流程。原文件保留为薄入口，继续导出原有公开符号，避免改动调用方。
- 测试按现有 `describe` 分组及共享夹具拆为同目录测试文件，拆分时保持用例原文与断言不变，仅移动与补齐必要的 import/共享 helper。
- 不新增外部契约；既有导出名与包入口保持不变，内部模块路径调整不影响插件消费者。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不拆分非代码文件（提示词、模板、文档、配置）与低于阈值的代码文件 |
| 2 | 不顺带重构拆分文件内的业务逻辑、修复缺陷或改变提示词文案 |
| 3 | 不改变函数尺寸阈值或 `global/prompts/code-size.md` 的规则内容 |

**Touch points**

| Path | What to do |
|---|---|
| `global/host/idle-loop.ts` | 按职责拆为子模块，原文件保留入口导出 |
| `global/workflow/commands.ts` | 按参数解析/基线/各命令执行拆为子模块，原文件保留入口导出 |
| `global/workflow/close.ts` | 按路径清理、普通关闭与恢复、force 关闭与恢复拆分 |
| `global/workflow/tasks.ts` | 按文档初始化、目标解析、start 流程拆分 |
| `global/host/idle-loop.test.ts` | 随职责与 `describe` 分组拆为多个测试文件 |
| `global/host/message-tool.test.ts` | 拆为多个测试文件，保持用例不变 |
| `global/host/hooks.test.ts` | 按 `describe` 分组拆分 |
| `global/workflow/commands.test.ts` | 按 `describe` 分组拆分，`codeTask` 再按场景拆分 |
| `global/workflow/tasks.test.ts` | 按场景拆为多个测试文件 |
| `global/workflow/close.test.ts` | 按 `describe` 分组拆分 |
| `global/index.test.ts` | 按 `describe` 分组拆分 |

## Follow-ups

- None
