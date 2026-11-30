# Plan: plan-fast-review

> Memory: `docs/memory/plan-fast-review.md`

> Workflow status: Implementation approved

## Goal

复核在检出 blocker 后由主代理修复，并对修复后的真实风险做一次中立判断，据此决定 `pass` / `fail`，而不是“修完没有剩余 blocker 即 pass”；这套判定逻辑只在共享模板里定义一次。

## Open decisions

- None

## Requirements

- 快复核与正常复核（plan 与 code 两种）都在给出结论前，先一次性修完自己能决定的 blocker，包括明显该调整的 goal、scope 或 external contracts。
- 只有存在真实分叉、需要人类取舍时才写入 `## Open decisions` 并计为 blocker；明显、低风险的决定由主代理自行拍板。
- `pass` 的判据不是“无剩余 blocker”，而是主代理对修复后的内容做中立风险判断：修复是否改变行为、scope 或外部契约，是否有本轮阅读范围内无法验证的部分，是否引入新的不一致；风险可接受才 `pass`，否则 `fail` 并说明残余风险与建议重跑的理由。
- 正常模式下，主代理在 subagent 给出 `fail` 后修完 blocker，可依据上面的风险判断自行报 `pass`，并在报告中说明修了哪些 blocker 及风险判断依据；风险不可接受时仍报 `fail` 并说明残余风险。
- 上述修复与判定逻辑只在新共享模板 `global/prompts/review-conclusion-common.md` 中定义一次，四种复核都以附加段注入它；四个主 prompt 不再复述，只保留各自的阅读范围、清单、审查记录与输出格式。
- `global/index.test.ts` 断言共享模板被四种复核及自动快复核的 handoff 注入，且四个主 prompt 不重复这些规则，防止逻辑再次分散。

## Approach

只改一处机制：新增共享复核结论模板，把「先修、真分叉才升级、按修复后风险判定」集中定义；handoff 由单文件附加改为按顺序附加「共享结论模板 + 各自的状态上报 common」，四个主 prompt 只保留模式相关内容。subagent 协议、状态机、判据与 `waypoint_message` 上报格式不动。

## Scope

**Not doing**

- 复核判据本身的增删（F1-F3 与完整判据 1-14 保持原样）
- subagent 委派方式、增量复核记录字段、状态值与 `waypoint_message` 上报格式
- 快复核的阅读范围与「不做事实核验」约束

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/review-conclusion-common.md` | 新建：只在处定义「先修后判、真分叉才升级、风险判定」 |
| `global/prompts/plan-review-fast.md` | 删除重复的 `## Fixes` 与结论规则，保留阅读范围、清单、输出格式 |
| `global/prompts/code-review-fast.md` | 同上，保留「只跑相关测试」与「diff 不足升级完整复核」 |
| `global/prompts/plan-review.md` | 删去重复的修复/结论规则，主代理处理段改为引用共享模板 |
| `global/prompts/code-review.md` | 同上，保留「改代码即重跑测试」 |
| `global/commands.ts` | `appendPromptFile` 改为多文件附加，plan/code 复核按序注入共享模板与各自 common |
| `global/message-tool.ts` | 自动快复核的 handoff 同样注入共享模板 |
| `global/index.test.ts` | 绑定共享模板的注入、单一定义与新的判定规则 |

## Follow-ups

- None
