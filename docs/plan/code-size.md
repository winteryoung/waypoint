# Plan: code-size

> Memory: `docs/memory/code-size.md`

> Workflow status: Knowledge captured
> Review baseline: 429e1da64abd1c0f018d64684cc4f565346dfef6

## Goal

让编码模型和快速审查在遇到明显不合适的代码文件或函数时主动要求拆分，而不是只在报告里解释。

## Open decisions

- None

## Requirements

- 编码模型新增或修改代码文件时，能在文件明显不合适的当场判断并拆分，而不是等到审查阶段被拦住。
- 文件明显不合适的判断不只看行数：一个有具体不拆理由的单一职责文件可以保留，职责混杂且能自然分块的文件必须拆。
- 拆分保持行为不变，相关测试随代码一起移动并通过。
- 快速审查与完整审查都能拦住两类问题：本次新增或修改的代码文件中明显不合适的文件，以及本次新增或修改的函数超过函数尺寸阈值且无具体理由。
- 快速审查即使不读整份文件，也能拿到范围内文件的大小证据并据此判定，无法判定时升级为完整审查而不是猜。
- 审查中因拆分本次任务涉及的超限文件而产生的结构调整，不被判为 Scope creep 或无关改动。
- 尺寸检查范围只限本次新增或修改的代码文件及其中的函数，不检查任务中顺带读到的其他文件。

## Approach

总体是「编码时主动拆 + 快速审查兜底」两层，共用同一份尺寸规则，避免多处各写一套阈值。

- 共享尺寸规则文件（`global/prompts/code-size.md`，取代 `function-size.md`）承载函数阈值与文件阈值，`/code`、完整 `/code-review`、快速 `/code-review --fast` 都追加它。
- 文件阈值分两档：超过约 400 非空行即触发检查；触发后若存在多个可独立命名的职责块则判定为明显不合适并必须拆，否则可用具体理由保留；函数阈值保持现状。
- `/code` 自检要求编码模型对本次涉及文件及其中新增或修改的函数给出体量和处理结论，明显不合适的在报告前拆完。
- 快速审查新增一条尺寸检查项：允许用行数统计和符号清单获取范围内文件的证据，不读无关全文；检查本次新增或修改的函数和文件，明显不合适或超阈值无具体理由记 blocker，证据不足时升级完整审查。
- 完整审查第 12 条改为引用共享尺寸规则并保留相同判定；明确拆分本次任务涉及的文件不属于无关改动。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不在本任务中顺带重构库里现有的超限文件 |
| 2 | 不改变函数行数、嵌套深度、局部变量数的现有阈值 |
| 3 | 不检查本次任务未新增或未修改的代码文件 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/function-size.md` | 替换为承载函数与文件两套规则的 `code-size.md` |
| `global/prompts/code.md` | 要求编码自检覆盖本次涉及文件及函数并当场拆分明显不合适的文件 |
| `global/prompts/code-review.md` | 第 12 条引用共享规则并明确 blocker 与 scope 例外 |
| `global/prompts/code-review-fast.md` | 新增尺寸检查项，允许轻量取证并规定升级条件 |
| `global/workflow/commands.ts` | `/code`、完整审查、快速审查都追加 `code-size.md` |
| `global/workflow/commands.test.ts` | 校验三条交接追加的规则文件与提示词内容一致 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI | `/code` 与完整审查追加 `function-size.md`，快速审查不追加 | 三者都追加 `code-size.md`，快速审查含尺寸检查项 | 编码会话、快速审查会话、完整审查会话 | added |

## Follow-ups

- None
