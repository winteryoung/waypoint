# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 52166345cda65b53a5dc003bef2814095236b557

## Goal

让 `/code-review` 的交接压缩只作用于快复核，完整复核的交接不再压缩。

## Open decisions

- None

## Requirements

- `/code-review`（不带 `--fast`）通过状态门后不压缩，交接继续在原有主会话里进行；`/code-review --fast` 仍然先压缩再交接。
- `--auto-review` 收到 `ok` 后的完整复核交接不压缩；`--auto-fast-review` 的快速复核交接仍然先压缩。
- 「快复核压缩、完整复核不压缩」只在一个地方确定，命令入口与消息入口共用它，两处都不再各自写压缩条件。
- `global/index.test.ts` 覆盖命令入口与消息入口各两种模式：完整复核断言没有压缩调用，快复核断言有一次压缩调用。
- `README.md` 与 `global/commands.ts` 中涉及压缩的说明与实现一致。

## Approach

- 概述：压缩与复核模式绑定——快复核交接前压缩，完整复核不压缩。
- 配置集中：由按 `fast` 生成复核交接配置（prompt 文件、追加 prompt、判定函数、是否压缩）的单一函数提供，`codeReviewTask` 与 `handleAutoReviewResult` 都通过它取配置。
- 测试：`describeReviewCommand` 与自动复核用例按模式参数化压缩断言，不再对所有复核一律断言压缩。
- 文档：压缩交接命令列表改为按模式描述。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改 `/plan-review`、`/plan-start`、`/fast-compact` 的压缩行为 |
| 2 | 不改 CPB 的计算、徽章或统计口径 |
| 3 | 不改 `/code` 已有的不压缩决定 |
| 4 | 不改快复核的阅读范围、检查清单与输出格式 |

**Touch points**

| Path | What to do |
|---|---|
| `global/commands.ts` | 复核交接配置按 `fast` 决定是否压缩；同步 `TransitionCommand.compact` 的注释 |
| `global/message-tool.ts` | 自动复核复用同一份交接配置 |
| `global/index.test.ts` | 两个入口按模式断言压缩 |
| `README.md` | 压缩交接命令列表按模式改写 |

## Follow-ups

- None
