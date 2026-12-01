# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: e9e8e41c65a9cd9abd2914ff0358d1b1808c3449

## Goal

waypoint 会话的出站请求不再删除历史 assistant 推理内容，其余上下文预算行为保持不变。

## Open decisions

- None

## Requirements

- waypoint 主会话及其子代理的出站 `messages` 中，assistant 消息里的 `reasoning` 部分原样保留，内容与顺序都不变。
- `read` 结果超过 300 行仍被截断、`shell` 结果超过 8000 字符仍保留头尾、内容完全相同的工具结果仍被替换为指针，三者行为逐项不变。
- 非 waypoint 会话的出站 `messages` 逐字节不变。
- 出站变换仍是纯函数：不读写时钟与外部状态、同一输入得到同一输出、不写回会话存储。

## Approach

- 移除 `global/context-budget.ts` 中按角色删除 assistant `reasoning` 的分支，同一函数内 `read` / `shell` 截断与重复结果去重的逻辑不动。
- 描述该模块用途的文件头注释随之改写，只保留仍在生效的三项预算行为。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改 `read` 的行数阈值与 `shell` 的字符阈值 |
| 2 | 不改重复工具结果的去重规则 |
| 3 | 不改 CPB 徽章的算法、显色与显示条件 |
| 4 | 不引入"只保留最近 N 条推理"之类的可配置策略 |
| 5 | 不改 `tui.tsx`、`compact-maturity.ts` 及其测试 |

**Touch points**

| Path | What to do |
|---|---|
| `global/context-budget.ts` | 移除删除 assistant reasoning 的分支，改写文件头注释 |
| `global/context-budget.test.ts` | 把"丢弃推理"的用例改为断言推理原样保留，并让幂等性用例的输入不再依赖被删除的推理 |
| `global/index.test.ts` | 主会话与子代理两个用例改为断言推理原样保留 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | API（发给模型服务的出站消息） | 历史 assistant 消息的 `reasoning` 部分被删除 | 原样保留 | 模型服务 | compatible |

## Follow-ups

- None
