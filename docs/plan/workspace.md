# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured

## Goal

让 `/plan-sediment` 提供一个保守模式：默认不沉淀，只有较强的理由才落地，使未来的 autopilot 在没有人类逐个筛选时也不会把噪声写进 `AGENTS.md` 和 `docs/`。

## Open decisions

- None

## Requirements

- `/plan-sediment --conservative` 启用保守模式；不带参数时，`plan-sediment.md` 的文本、候选扫描、逐条确认与报告的行为与当前版本完全一致。
- 保守模式默认结论是「不沉淀」：候选只有同时通过现有五问和强理由门槛，才进入候选列表；其余候选不列出、不询问。
- 强理由门槛是可观察的判定，不是措辞偏好：候选必须对应本任务中真实发生过的错误，或人类在本任务中明确表达过的规则，二者取其一且五问全过。
- 保守模式下，进入列表的强候选仍逐条交给人类确认，确认前的任何写入规则与标准模式相同。
- 两种模式共用「处理 open items」与「报告」两步，这两步的文本只有一份。
- `README.md` 的命令表与命令描述能看出该参数的存在与作用；未知的 `--` 参数仍报错。

## Approach

- 模式选择放在 `sedimentTask`：解析参数后决定是否附带保守规则文件，与 `--fast` 选择 `plan-review-fast.md` / `code-review-fast.md` 的方式一致。
- 保守规则单独成文并追加在 `plan-sediment.md` 之后，由该文件自己声明它只替换「扫描候选」这一步的门槛与「不确定也照样列出」这条默认，共享步骤不复制；`plan-sediment.md` 本身不出现任何指向该文件的文字。
- 强理由门槛写成两个并列条件（本任务真实发生过的错误 / 人类明确表达过的规则），任一满足且五问全过才进入候选列表。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不实现 autopilot 本身，也不改任何自动流转的状态机 |
| 2 | 不改标准模式的落地标准、状态名与提交约定 |
| 3 | 不改 `docs/backlog.md`，包括本次被提升的那条 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-sediment-conservative.md` | 新增：保守模式的强理由门槛与「默认不沉淀」的询问规则 |
| `global/commands.ts` | 解析参数并选择是否追加保守规则文件 |
| `global/index.ts` | 命令描述补上该参数 |
| `README.md` | 命令表补上该参数 |
| `global/index.test.ts` | 覆盖参数解析、模式选择与拒绝未知参数 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI `/plan-sediment` | 不接受任何参数，非空文本参数报错并指向 `/plan-start` | 接受 `--conservative`（重复视为一次）；其余 `--` 参数报错，非空文本参数保持原报错 | 终端用户、未来的 autopilot | added |

## Follow-ups

- None
