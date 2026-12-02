# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 7fd48d8089f336a7faf3d92dcadbaad325c43575

## Goal

压缩后的第一条助手回复直接使用配置的交互语言，且压缩摘要对用户和模型都直接可读。

## Open decisions

- None

## Requirements

- 配置了非默认语言（如 `language: "Chinese"`）时，用户在 `/plan-start`、`/plan-review --fast` 或 `/fast-compact` 压缩后看到的第一条助手回复，从开头起就是配置语言，不出现英文叙述。
- 压缩摘要不再出现 `node handoff` 这类模型内部术语；保留的任务、状态、命令、路径与 Goal 字段，用户和模型都能直接读懂。
- 未配置语言或配置为 `English` 时，压缩摘要不追加语言指令，压缩后的第一条回复保持现状；摘要正文的元说明段删除对任何语言都生效。
- 摘要中携带的语言指令与系统提示中的指令文本一致，用户不会在摘要里看到另一套措辞。
- 语言提示文件不可读时，压缩与 handoff 仍然完成并产出原有摘要，用户看不到压缩失败或 handoff 中断。

## Approach

让固定 handoff 摘要面向用户与模型都直接可读，并在非默认语言时携带与系统相同的语言指令。

- 摘要模板删除 `This is the summary waypoint writes at a node handoff...` 元说明段且不写替代说明，只保留任务、状态、命令、路径与 Goal 字段，字段含义与顺序不变。
- 摘要在 `buildHandoffSummary` 中构建；非默认语言时读取 `prompts/interaction-language.md`，用现有 `resolveLanguage(ctx.options)` 的结果渲染后追加到摘要。
- 语言模板读取或渲染失败时保留原摘要并记录日志，不进入压缩/handoff 的失败路径。
- `/fast-compact` 与所有 handoff 共用同一摘要构建路径，因此一处改动覆盖全部压缩入口。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不在 OpenCode 的 compaction 请求或 `compaction` hook 的 system 中注入语言，不改变压缩请求的形状。 |
| 2 | 不把摘要模板全文翻译成配置语言。 |
| 3 | 不改 subagent 会话的语言继承。 |
| 4 | 不改 `language` 选项的解析规则与默认英文行为。 |
| 5 | 不让模型在交接时跳过开场白，开场白保留。 |
| 6 | 不在摘要里新增「上下文已被压缩」之类的说明行。 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/handoff-summary.md` | 删除元说明段，只保留可读字段 |
| `global/hooks.ts` | 构建摘要时追加渲染后的语言指令 |
| `global/index.test.ts` | 覆盖带语言摘要、默认语言、模板读取失败与摘要可见内容 |
| `docs/waypoint-design.md` | 同步压缩摘要的描述 |

## Follow-ups

- None
