# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: b4da1a9445c09fd8108e4655072c7d1880a032b6

## Goal

缩减 `## Open decisions` 的范围：只保留真正需要人拍板的问题，模型可用默认方案关闭的决定写入 Requirements 并留痕、可事后推翻。

## Open decisions

- None

## Requirements

- 只有仍需人拍板的决定留在 `## Open decisions`，`/code` 在该节清空为 `- None` 后才开始实现。
- 模型用默认方案关闭的决定写入 Requirements，标明是否暂定、如何撤销、何时需要重开，并区分“需要人审 / 不需要人审”。
- 命中以下任一情形的决定留在 Open decisions：
  - 改变对外契约或既有默认输出（对外接口、命令行、界面入口与参数、导出格式/默认文件名与命名规则）；`added`/`compatible` 默认关闭。
  - 删除、迁移、覆盖或回写真实用户数据，或新增持久化写入路径；不含临时产物、仓库内的任务/计划文档。
  - 新增或改变谁能访问/操作什么（角色、主体、对象、数据范围），或暴露隐私数据；同一用户普通增删改查不算。
  - 改变金额计算、结算或额度规则，或自动推算变化导致金额计算输入、展示金额或存储结果变化；仅展示、入口或文案调整不算。
  - 改变已发布或已固化（生产在用或人已确认，目录不代表固化）流程中的交互/入口行为、持久化状态机、新增自动触发机制或强制检查项；未固化交互调整、纯提示词措辞、行为不变的重构不算。
  - 改变持久化生产数据模型及其迁移/回填，不含原型或临时字段。
  - 依赖实验性/不稳定接口（如 `experimental.*`），或推翻既有明确排除项/已记录决定。
  - 缺少只有人掌握的信息，或涉及利益相关方、模型自行推断/尚未确认的业务规则与价值判断（利益归属、上限、是否保留功能、对外默认文件名或业务命名等）；人在需求里已明确的直接关闭并标注。
- 系统内部运行状态（计数、缓存等不影响行为、非业务的状态）不作为任何触发项的依据。
- 触发项或影响面为“未知”、证据缺失或不成立即进 Open decisions；可读码或实验解决的事实未知作假设，不阻断。

## Approach

`## Open decisions` 只表示未关闭问题，不内部分层；默认关闭的决定回到 Requirements，附暂定/回滚/重开与两档标注。每项触发项按是/否/未知逐项判定并附可在仓库核对的事实证据（文件/行号、调用方、契约、测试），单项卡点，任一为是/未知、证据缺失或不成立即留在 Open decisions，不做综合打分；`## External contracts` 含 `breaking` 即阻断。模型给默认方案与证据，独立评审只核证据并做交叉检查（触及默认输出、命令参数、自动触发机制、强制删除/覆盖路径、强制检查项须有对应触发项回答），契约标 `added`/`compatible` 只关闭契约项本身，其他触发项仍逐项判定。事实型未知写成带验证步骤的假设，价值判断/私有信息留 Open decisions。交互改动按是否已发布/已固化判断（不按目录）：未固化的交互默认关闭，已发布或已固化流程的交互变更属已发布行为。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不做“该做什么需求”的发现与优先级排序 |
| 2 | 不新增独立裁决“是否需要人类介入”的模型 Agent |
| 3 | 不在 Open decisions 内再分阻断与记录两层 |
| 4 | 不采用三档路由（不区分自动记录与事后审阅） |
| 5 | 不做模型对子项的多维主观打分、加权求和或分数阈值 |
| 6 | 不在本任务实现 diff 路径级机械判定（属实现后评审阶段） |

**Touch points**

| Path | What to do |
|---|---|
| `global/templates/plan.md` | 明确 Open decisions 仅放未关闭问题 |
| `global/prompts/plan-start-conventions.md` | 更新决策已关闭后的落点与标注口径 |
| `global/workflow/plan-contract.ts`、`global/workflow/plan-sections.ts` | 校验口径与新约定一致 |
| `global/workflow/commands-code.ts` | 门禁保持仅检查 Open decisions 清空 |
| `global/workflow/close-common.ts` | 关闭校验与新约定对齐 |
| `global/prompts/plan-start.md`、`global/prompts/plan-review*.md` | 补充必答触发项清单、默认决定记录、证据核验与两档标注 |
| `global/workflow/*.test.ts`、`global/plan-start-conventions.test.ts` | 覆盖新约定 |

## Follow-ups

- None
