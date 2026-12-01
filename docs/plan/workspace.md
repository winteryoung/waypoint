# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: a72f6a2e29d505d73800a54f4316f5655f4433d7

## Goal

在不降低任务质量、不破坏缓存前缀的前提下，把 waypoint 会话的 API 账单降下来。

## Open decisions

- None

## Requirements

- 出站请求不再包含历史 assistant 的 reasoning；本地会话记录仍完整保留。
- `read` 结果超过 300 行时截断，保留文件原始行号，并给出 `offset` 续读方法。
- `shell` 结果超过 8k 字符时截断，保留首尾两段，中间标注省略的字符数。
- 截断规则与请求时间无关：同一条结果在任何一次请求里截断结果完全相同。
- 同一上下文内完全重复的工具结果只保留首次出现的一份，之后的重复位置替换为指向它的可见指针；重复判定用工具结果原文。
- 本改动不额外造成缓存前缀失效：同口径窗口内未缓存输入 token 总量不高于基线。
- 同口径窗口的账单相对基线下降 ≥15%。
- 既有测试套件全部通过，作为"任务质量不下降"的可观测代理。
- `/fast-compact` 在有活跃任务的主会话中，把会话压缩为固定摘要（task、status、command、路径、Goal），不产生模型调用、不改变状态、不发送后续消息。
- `/fast-compact` 在没有活跃任务、在子会话、或在计划 Goal 仍是模板占位符时拒绝执行，并给出下一步。
- 讨论阶段确认 `## Open decisions` 时，当前相互独立的待决项在同一条消息里一次列出（各带选项），只有后一项依赖前一项答案时才逐条确认；答案含糊或引入新信息时仍停留在该项上继续确认。
- `/plan-sediment` 把待确认项（含知识候选）先写成计划的 `## Open decisions` 条目（候选带 content → 目的地、why code and tests cannot stop it、about N lines），再在同一条消息里批量确认；`--conservative` 只改候选阈值，确认流程相同。
- review 报告不复述 `## Open decisions` 的内容，只给结论并指向计划文件。
- footer 显示当前主会话最近一次 waypoint 固定摘要压缩（含 `/fast-compact` 与各处交接压缩）的回本进度；没有这种压缩或在子会话时不显示。
- footer 用一个 `CPB` 徽标表示回本进度：底色随轮次从灰渐变到绿，累计节省覆盖压缩代价时稳定为绿色；不显示百分比。
- 回本进度用会话里各轮模型自带的价目计算，不写死单价：换模型或价格调整后自动跟随；取不到价目时不显示。
- README 的命令表与注册顺序保持一致。

## Approach

改动分五块：出站上下文预算、`/fast-compact`、讨论确认规则、`/plan-sediment` 与 review 报告规则、footer 的 `CPB` 徽标。

一个出站变换统一实现三件事：删除历史 reasoning、按固定尺寸截断工具结果、去掉重复工具结果；只改这次请求的 `messages`，不写回会话历史。变换必须幂等且与时间无关：同一条消息在任何一次请求里都得到相同结果。去重只把后出现的那一份换成指针，已出现的旧位置永不改变；截断在去重之后对保留的原文执行，不改内置工具实现；行号取自工具结果原文，不重新编号。

`/fast-compact` 复用交接压缩的"写 marker + 排队压缩"路径和同一个固定摘要，不引入新的摘要来源，命令本身不产生模型回合。守卫在命令入口一次判定：活跃任务、主会话、Goal 非占位，判据复用现有的任务解析与 Goal 提取。命令不带参数，只压缩、不改状态。

批量确认只改讨论规则里强制"一次一项"的那一条，把独立项并成一批、依赖项仍逐条；写回、删项、`- None` 等收敛规则不变。

`/plan-sediment` 的待确认项先作为条目写进计划的 `## Open decisions`，再按计划约定的确认规则批量确认（只引用规则，不复述），候选的三项信息随条目进计划文件，对话里不再重复。review 报告不复述 `## Open decisions` 内容这条规则由各 review 模式共享，只在 `global/prompts/review-conclusion-common.md` 定义一次，两个 mode 提示词删掉各自的复述并改为引用。

footer 的回本进度由一个纯函数从会话消息算出：取最近一次固定摘要压缩（`summary` 含 `Triggering command: /`），用压缩前最后一条助手消息的 prompt 当尺子，压缩后每条助手消息按 `max(0, 压缩前 − 当前)` 累计节省，除以压缩后首条消息的未缓存 token × 未缓存单价；单价从 TUI 的模型目录按该轮所用模型取（`cost` 按上下文档位选）。TUI 只把结果渲染成 footer 里一个 `CPB` 徽标：底色在灰 `#9ca3af` 与绿 `#22c55e` 之间按进度插值，文字固定黑色。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不引入第三方上下文压缩插件，不做旧内容剪枝 |
| 2 | 不改模型、推理预算，也不改自动 compaction 策略与摘要来源 |
| 3 | 不改本地的会话存储格式 |
| 4 | 不改 footer 里其它插件（内置 footer、cny-cost）的顺序与内容 |

**Touch points**

| Path | What to do |
|---|---|
| `global/hooks.ts` | 在 `context` 钩子里接入出站预算变换 |
| `global/context-budget.ts` | 新增：reasoning 移除、截断、去重 |
| `global/context-budget.test.ts` | 新增：幂等性、行号保真、缓存前缀稳定 |
| `global/commands.ts` | 新增 `/fast-compact` 与守卫 |
| `global/index.ts` | 注册新命令 |
| `README.md` | 命令表增加一行；新增 CPB 说明一节 |
| `global/readme-tables.test.ts` | 命令顺序加入新命令 |
| `global/index.test.ts` | 新命令的行为与拒绝分支 |
| `global/prompts/plan-start-conventions.md` | 改写 `## Open decisions` 的确认规则 |
| `global/prompts/plan-sediment.md` | 待确认项写进 `## Open decisions`，确认流程引用计划约定 |
| `global/prompts/plan-sediment-conservative.md` | 与上一行相同，只改候选阈值 |
| `global/prompts/review-conclusion-common.md` | 新增"报告不复述 `## Open decisions` 内容"的共享规则 |
| `global/prompts/plan-review.md` | 删掉复述该规则的句子，改为引用 |
| `global/prompts/code-review.md` | 删掉复述该规则的句子，改为引用 |
| `global/compact-maturity.ts` | 新增：回本进度与着色 |
| `global/compact-maturity.test.ts` | 新增：进度单调、封顶、无压缩时隐藏 |
| `global/tui.tsx` | 新增：footer 回本区块 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | API（发给模型的请求） | 历史 reasoning 随请求回灌；工具结果原文入上下文 | 历史 reasoning 不发送；工具结果截断并标注；重复结果只保留首次出现 | 模型提供方 | 兼容 |
| C2 | tool·CLI（模型看到的工具结果） | `read` 返回全量行 | 超上限时截断，行号为原文件行号，附续读提示 | Agent 循环 | 兼容 |
| C3 | tool·CLI（用户命令） | 无此命令 | `/fast-compact` 在主会话中把上下文压缩为固定摘要 | 使用者 | added |
| C4 | page（TUI footer） | footer 无回本信息 | 追加一个 `CPB` 徽标，底色灰→绿 | 使用者 | added |

## Follow-ups

- None
