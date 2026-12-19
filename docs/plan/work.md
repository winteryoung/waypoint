# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: eec1c5125f39a6786969f7d0a07ff027692a6aa5

## Goal

让 Waypoint 的职责边界回到合理范围：把 T1–T8 决策路由下沉为按需 skill，并移除与流程治理无关的 CPB badge。

## Open decisions

- None

## Requirements

- T1–T8 决策路由与默认关闭标注从常驻 `plan-start-conventions.md` 移出，做成按需加载的 skill；常驻约定只保留简短通用原则和指向该 skill 的说明，plan 模板、约定与测试保持一致。
- CPB 完全移除：`options.cpb` 不再生效，TUI 不注册 footer badge，压缩回本计算、相关代码与文档删除。
- `language` 选项与 CLI、plan 里的 `> Review baseline:` 行、自动 review 默认开启这三项行为保持不变。
- 仓库 `AGENTS.md` 增加一条 2–3 行的常驻原则：每次任务都成立的约束放 waypoint 代码或常驻提示词，可复用的多步骤方法放按需 skill，不把情境性的手艺内容写进常驻提示词。
- 每次改动都有对应测试通过，且不改变状态机六状态顺序与写门禁边界。

## Approach

- 只做收敛：T1–T8 下沉为按需 skill，CPB 整体移除，并在仓库 `AGENTS.md` 补一条分层原则；不新增命令或其他功能。
- 决策路由：把 T1–T8 从 `plan-start-conventions.md` 拆成独立的按需 skill，常驻约定引用它，模板与测试同步。
- CPB：从 `global/cpb/` 实现、选项解析与文档中整体删除。
- 分层提醒：在 `AGENTS.md` 写明常驻与 skill 的归属判断，不重述 skill 内容。
- `language`、Review baseline、自动 review 保持现有实现不变。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不新增 Waypoint 功能、命令或配置项 |
| 2 | 不改变 `language` 选项与 CLI、`> Review baseline:` 行、自动 review 默认行为 |
| 3 | 不移除 idle 自动检查（含 800 字触发的语义判断与自动修复链） |
| 4 | 不改变状态机顺序、写门禁和评审协议 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-start-conventions.md`、`global/plan-start-conventions.test.ts`、T1–T8 按需 skill（新增） | 把 T1–T8 决策路由拆成 skill，常驻约定只留原则和指路 |
| `global/cpb/`、`docs/options.md`、相关测试 | 整体删除 CPB badge、`options.cpb` 及其文档与测试 |
| `AGENTS.md` | 增加 2–3 行“规则该进常驻提示词还是按需 skill”的分层原则 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | configuration（`options.cpb`） | 设为 `true` 时在 TUI footer 显示压缩回本 badge | 选项与 badge 移除，配置该值不再产生效果 | 启用该选项的用户 | breaking，需在 README 说明移除该配置 |

## Follow-ups

- 代码大小规则目前仍主要靠 prompt 约束（`code.md`、`code-review.md` 与 `code-size.md`），未像 plan 区块大小那样有宿主检查；可另开任务讨论是否改为宿主机检查或证据化门禁。
