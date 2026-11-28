# 方案：fast-plan-review

> 记忆：`docs/memory/fast-plan-review.md`

> 工作流状态：知识已沉淀

## 目标

简单需求的方案复核与实现复核都有低耗时、低 token 的 fast 模式，以「不启子代理、单轮、禁止事实核验、检查项固定为 F1-F3」验收；实现复核可由 `/code --auto-fast-review` 自动进入，结论与状态机仍走现有通道。

## 待决策

- 无

## 实现思路

新增两个快复核入口，复用现有门禁与上报通道；两个 fast 都不启子代理、单轮、不写复核记录，fast 与完整各维护自己的检查表，共享收尾抽到 common。

- 参数入口：`/plan-review` 与 `/code-review` 各接受 `--fast`；`/code` 接受 `--auto-review` 与 `--auto-fast-review`，后者隐含自动复核，两者同时出现报错。
- 检查表：fast 与完整各一张，不做核心/扩展嵌套。fast 自包含并内联定义自己的检查项；完整判据编号只作对应关系标注，不作为 fast 的定义来源，也不要求 fast 读完整版提示词。
  - plan fast 只查 F1 目标/范围、F2 逻辑可执行、F3 规范/契约（对应完整判据 1/2/4/5），不查 3/6。
  - plan fast 的读取范围：plan、memory，以及判据直接指向的规范文本（项目内的 `AGENTS.md`、已注入的 plan 约定、仓库内已有的设计文档）；禁止读实现源码、构建配置或脚本文件，跑命令或搜索。
  - code fast 只查 F1 范围/契约、F2 diff 局部正确性、F3 测试覆盖（对应完整判据 1/2/3/5/11），不查 4、6-10、12-14。
  - code fast 的读取范围：`git diff`、未跟踪的新文件、plan 的 `## 范围` 与 `## 对外契约`、memory；禁止读未改动的实现源码、追调用链、做全仓搜索。diff 不足以判断就停并升级完整复核。
  - 两边共同的「禁止事实核验」指不拿仓库实现去反证 plan/diff 的自述；读 plan、memory 与规范文本不在禁止范围内。
- 修复策略：plan fast 直接修 plan 的可自决项；code fast 直接修代码的可自决项，只跑相关测试，不跑全量；两者修完只复查改动段，涉及目标/范围/契约的交人。
- 输出：fast 只报结论与阻塞项，不列普通建议和已检查项；最终报告格式留在各自的 fast/完整提示词里，common 不定义报告格式。
- 共享收尾：方案用 `plan-review-common.md`，实现用 `code-review-common.md`，各自只定义状态值、topic/payload、上报模板（pass/fail 的判定仍由各提示词的判据决定）、不手改状态行、不 git；插件在交接时把对应 common 追加到完整版或 fast 提示词，完整版与 fast 自身不再复制这些规则。
- 自动复核：两个自动开关都追加同一份 `code-auto-review.md` 完成契约；`/code --auto-fast-review` 另在交接前写入按父会话标识的临时标记，`auto-review.result` 的 `ok` 读取标记并选择 `code-review-fast.md` 加 `code-review-common.md`，随后删除。失败与回退：标记写入失败则停止交接；`runTransitionCommand` 抛错时清掉刚写的标记；标记读取失败或 task 不匹配按完整复核处理并清理；`fail`、下一次 `/code` 与会话删除都清理标记。
- 状态与上报：沿用 `decidePlanReview`、`decideCodeReview`、交接前压缩与既有 topic，不新增状态值或 topic。
- 规范同步：`docs/waypoint-design.md` 的状态与命令表补三个新入口；`global/index.ts` 头部复述命令与 hook 行为的注释块删除，不随之更新。
- 沉淀交接：`/plan-sediment` 的提示词不再写源码仓库的 `global/templates/plan.md`，改由插件在交接时把安装目录下模板的绝对路径填进 `<template>`。

## 范围

**不做**

| # | 内容 |
|---|---|
| 1 | 不改状态值与状态机，不新增 `waypoint_message` 的 topic 或 payload 字段 |
| 2 | 不改 `/plan-review`、`/code`、`/code-review` 不带开关时的参数解析与状态推进；提示词内容按 common 重组，兼容性见 C5 |
| 3 | 不做「需求是否简单」的自动判定，由人决定是否带开关 |
| 4 | 不把 fast 模式写进 plan 或 memory；自动入口的标记只存于会话存储，复核启动即删 |
| 5 | 不负责 `global-prompts` 的迁移本身；按现有 `global/prompts/` 布局实施 |
| 6 | 不改变完整复核的判据语义与编号；只把状态值、topic/payload、不手改状态行、不 git 移入对应 common，完整版保留复核协议、读取纪律、增量复核、判据、输出与交付前自检 |
| 7 | plan fast 禁止事实核验：不读实现源码、不跑命令、不搜索；允许读 plan、memory 与规范文本 |
| 8 | code fast 禁止事实核验：只读 diff、未跟踪新文件、plan 范围/契约、memory；不读未改动的实现源码、不追调用链、不做全仓一致性、并发、资源、安全、平台或规模审查 |
| 9 | code fast 不跑全量测试；修完只跑与改动直接相关的测试 |
| 10 | fast 不写复核记录、不做增量复核，也不列普通建议或已检查项 |

**落点**

| 路径 | 做什么 |
|---|---|
| `global/commands.ts` | 单开关解析与 `/code` 双开关冲突；三个命令按开关选提示词并把对应 common 追加到交接文本；自动快复核标记的写入与清理；`/plan-sediment` 填入 plan 模板绝对路径 |
| `global/session.ts` | 自动快复核标记的 key、校验与读写清理 |
| `global/message-tool.ts` | `auto-review.result` 的 `ok` 读取标记并选择快/完整提示词，追加对应 common，随后清理 |
| `global/hooks.ts` | 会话删除时清理自动快复核标记 |
| `global/prompts/plan-review-common.md` | 新建：方案复核的状态值、`plan-review.result` 的 topic/payload 与上报模板、不手改状态行、不 git；不写报告格式与判据 |
| `global/prompts/code-review-common.md` | 新建：实现复核的状态值、`code-review.result` 的 topic/payload 与上报模板、不手改状态行、不 git；不写报告格式与判据 |
| `global/prompts/plan-review.md` | 判据与流程不动；把第 8 行的状态声明、第 59 行的 topic/payload、第 61 行的 git 禁令移入 common，开头不提 common；状态与上报由文末内联段定义 |
| `global/prompts/plan-review-fast.md` | 方案 fast 自包含检查表：内联 F1/F2/F3，标号只标注对应完整判据；读取范围与禁止项按实现思路；直接修可自决项；报告格式写在本提示词 |
| `global/prompts/code-review.md` | 判据与流程不动；把第 3 行的状态声明、第 8 行的状态声明、第 73 行的 topic/payload、第 76 行的 git 禁令移入 common，开头不提 common；状态与上报由文末内联段定义 |
| `global/prompts/code-review-fast.md` | 实现 fast 自包含检查表：内联 F1/F2/F3，标号只标注对应完整判据；读取范围与禁止项按实现思路 |
| `global/prompts/plan-sediment.md` | 把 `global/templates/plan.md` 换成 `<template>` 占位符，由交接填入安装目录的绝对路径 |
| `global/index.test.ts` | 新增三个入口的解析、冲突、提示词选择、状态推进、标记生命周期与清理；同步既有断言：命令 description 改为「提示词首行」、第 587-605 行的状态/topic 文本改断言「完整版 + common 交接文本」；断言两份 common 各自定义本模式的状态与 topic、fast 检查表自包含且标号只作对应、提示词正文不引用 common、禁止事实核验、不启子代理/不写记录、只跑相关测试；补 fast 提示词首行摘要断言 |
| `global/index.ts` | 删除头部 25-71 行的重复说明注释块：命令行为、参数、状态与 hook 语义以 `commands.ts`、状态模块、`prompts/` 与 `docs/waypoint-design.md` 为准，注释不再复述 |
| `docs/waypoint-design.md` | 「状态与命令」表补三个新入口 |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | `/plan-review` 不接受任何参数文本 | 额外接受 `--fast`；不带参数与原来一致 | 使用工作流命令的人 | 新增 |
| C2 | 工具·CLI | `/code-review` 不接受任何参数文本 | 额外接受 `--fast`；不带参数与原来一致 | 使用工作流命令的人 | 新增 |
| C3 | 工具·CLI | `/code` 只接受 `--auto-review` | 增加 `--auto-fast-review`，它隐含自动复核；与 `--auto-review` 同时出现报错 | 使用工作流命令的人 | 新增 |
| C4 | 外部资源（安装产物） | `plugins/waypoint/prompts/` 没有 common 与快模式提示词 | 新增 `plan-review-common.md`、`code-review-common.md`、`plan-review-fast.md`、`code-review-fast.md` | 安装脚本、直接引用安装目录文件的用户 | 新增 |
| C5 | 外部资源（提示词内容） | `plan-review.md`、`code-review.md` 自包含状态值与 topic/payload，交接只读单个提示词 | 两份完整版把状态值与 topic/payload 移入对应 common，交接时由插件追加；无开关路径新增对 common 文件的依赖 | 直接引用安装目录提示词的用户、安装脚本 | 破坏 | 迁移：安装产物同时分发两份 common，命令交接自动追加，缺失直接报错，不做兼容与重装提示；回退：把状态与上报文本恢复回两份完整版并停止追加 common |
| C6 | 外部资源（提示词内容） | `plan-sediment.md` 写死源码仓库路径 `global/templates/plan.md` | 改为 `<template>` 占位符，由 `/plan-sediment` 交接时填入安装目录的绝对路径 | 直接引用安装目录提示词的用户、安装脚本 | 破坏 | 迁移：命令交接自动填充；回退：恢复写死路径（安装后会指向不存在的文件） |

## 后续待办

- 无
