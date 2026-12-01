# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: bcd0a89a1d7ffa9c5030f5d4a4d38fd11c969c1a

## Goal

让沉淀交接不再压缩会话，并让重复结果的去重只替换真正更省的内容。

## Open decisions

- None

## Requirements

- `/plan-sediment`（含 `--conservative`）不再入队压缩，也不写或清压缩标记；交接消息照常在当前会话发送。
- `/plan-start` 重置、`/plan-review`、`/code-review` 仍照旧压缩；`/code` 仍不压缩。
- 重复结果只有在工具是 `read`/`shell` 且 payload 不少于 1,000 字符时才替换为指针；`edit`/`write` 等回执和更短的重复结果原样保留。
- 指针仍指回第一次出现的 call id，第一次出现永不改写；截断阈值（read 300 行、shell 8,000 字符）不变。
- 描述"哪些交接会压缩"的文档与实现一致：README、`docs/compaction.md`、`docs/waypoint-design.md`。
- 测试覆盖以上各条：沉淀不压缩、短回执不被去重、大结果仍被去重、截断与幂等不变。

## Approach

- 概览：两处改动各自独立——`sedimentTask` 去掉压缩调用，`context-budget.ts` 收窄去重条件。
- `sedimentTask` 不再调用 `compactBeforeHandoff`，交接退化为一次普通合成消息，失败时不再需要清标记。
- `context-budget.ts` 的去重只在 `read`/`shell` 且 payload 不少于 1,000 字符时生效；指针本身约 250 字符，这条下限保证替换后的请求一定更短，且只吃掉大块内容。
- 压缩交接的范围变成"除 `/code` 和 `/plan-sediment` 外的所有交接"，三处文档按这一口径同步。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改截断阈值和截断方式 |
| 2 | 不改 CPB 的计算口径、配色和徽章触发条件 |
| 3 | 不改 `/fast-compact` |
| 4 | 不引入按阶段或按大小的压缩阈值，压缩仍只发生在固定交接点 |

**Touch points**

| Path | What to do |
|---|---|
| `global/commands.ts` | `sedimentTask` 去掉 `compactBeforeHandoff` 与失败时的标记清理 |
| `global/context-budget.ts` | 去重限定为 `read`/`shell` 且 payload ≥ 1,000 字符 |
| `global/index.test.ts` | 沉淀用例改为断言不压缩，保留交接内容断言 |
| `global/context-budget.test.ts` | 补短回执不去重、大结果仍去重的断言 |
| `docs/compaction.md` | §1 的交接清单与"每次交接都压缩"的说法 |
| `docs/waypoint-design.md` | "Compaction before handoff" 的例外列表 |
| `README.md` | CPB 段落的 "any phase handoff" 表述 |

## Follow-ups

- None
