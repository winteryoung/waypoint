# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: b26865acac910fff066641d984bd8853819bcc7b

## Goal

先把 `global/` 整理成按职责分组的目录并拆开过大的测试文件，再在整理后的结构里实现上下文用量检查点，并去掉交接摘要中的语言指令拼接。

## Open decisions

- None

## Requirements

- 整理阶段只有位置变化：整理完成后既有命令、钩子、提示与状态机的行为与整理前完全相同，完整测试套件通过，包的入口与导出（`global/index.ts`、`global/cpb/tui.tsx`）不变。
- 有活动任务的主会话在提示 token 达到阈值后的第一条回复里依次给出：已得到的结论（带证据）、仍想继续查的点及各自价值、是否继续的建议与请示；人类答复前不发起新的调研。
- 汇报前，已得到的结论已写进本任务 memory，因此随后的压缩不会让这些结论只留在会话里。
- 同一段上下文内只汇报一次；压缩后上下文再次升高时还会再次汇报。
- 阈值来自插件配置 `contextCheckpoint`：正整数 token 数，默认 50000；缺失或非法时按默认值处理。
- `docs/options.md` 从使用者视角列出插件全部配置项（`language`、`cpb`、`contextCheckpoint`），每项写明取值、默认值与非法值行为。
- 没有活动任务的普通 OpenCode 会话完全看不到该行为。
- 交接摘要在任何语言配置下都只含任务、状态、命令、计划与 memory 路径和计划 `## Goal`，不出现任何语言指令文本。
- 读不到会话消息或提醒状态时，请求照常完成，不因这项功能失败。

## Approach

整理先做纯移动、行为不变：`global/` 分为 `lib/`（错误、路径、git、文件加载）、`workflow/`（状态、任务、关闭、命令）、`host/`（会话、钩子、消息工具、写入门禁、语言、出站预算）；根上只留入口 `index.ts`、新增的 `plugin-root.ts`，以及不针对单个模块的仓库文档测试 `plan-start-conventions.test.ts`、`readme-tables.test.ts`；`prompts/`、`templates/`、`cpb/` 不动。`plugin-root.ts` 固定资源根，取代 `plugin-files.ts` 按自身位置推断目录的做法，保证提示、模板与工具 schema 移动后仍能解析；包导出与入口不变。

测试随后单独拆分：`global/index.test.ts` 按模块拆成 hooks、tasks、commands、message-tool、errors 几个测试文件，入口 setup 的用例留在缩小后的 `global/index.test.ts`；跨文件复用的夹具集中到 `global/testing/`，并从发布文件列表中排除。

文档按单一事实来源重排：`docs/options.md` 成为唯一的配置项说明，`docs/waypoint-design.md` 不再重复配置语义，也删掉 `Compaction payback (CPB)` 与 `Context checkpoint` 两节，只保留模块路径引用与其余设计约束。

交接摘要保持纯数据：`buildHandoffSummary` 只渲染模板里的任务、状态、命令、路径与 Goal，不再追加语言指令；语言指令只由 `context` hook 注入主会话。

检查点机制不变：`host` 的 `context` hook 在每次模型请求前，从会话消息里取最近一次压缩之后的最后一条 assistant 消息，按输入加缓存读算出提示 token；达到配置阈值时把 `prompts/context-checkpoint.md` 渲染进 system，要求模型先停下新调研、把结论写进本任务 memory、再汇报已得与待查并等待人类决定。提醒状态按会话存储、以最近一次压缩为界重新武装，随 `session.deleted` 清理；读取或写入失败一律跳过，保持 fail open。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不自动压缩、不改变工作流状态、不调用模型生成摘要 |
| 2 | 不改 `context-budget` 的截断与去重规则 |
| 3 | 不在达到阈值时强制中断请求或替换模型输出 |
| 4 | 不作用于子代理，也不为其新增任何工具 |
| 5 | 不按模型窗口百分比触发 |
| 6 | 整理阶段不改变任何命令、钩子、状态机或提示文案的行为；不做模块合并、改名或测试断言改写 |
| 7 | 不按工作流节点拆分 `commands.ts`，也不按节点重排 `status.ts` 的转换决策 |
| 8 | 不移除、也不改写 `context` hook 对主会话的语言指令注入，语言配置项本身不变 |

**Touch points**

| Path | What to do |
|---|---|
| `global/lib/` | 移入 `errors.ts`、`paths.ts`、`git.ts`、`plugin-files.ts` 及对应测试 |
| `global/workflow/` | 移入 `status.ts`、`tasks.ts`、`close.ts`、`commands.ts` 及对应测试 |
| `global/host/` | 移入 `session.ts`、`hooks.ts`、`message-tool.ts`、`write-gate.ts`、`language.ts`、`context-budget.ts` 及对应测试 |
| `global/plugin-root.ts` | 新增：固定在插件根的资产定位 |
| `global/index.ts` | 只改内部 import 路径，公开导出不变 |
| `global/index.test.ts` | 缩小为入口 setup 用例，其余拆往对应模块测试 |
| `global/testing/` | 新增：拆分测试用的共享夹具 |
| `global/host/context-checkpoint.ts` | 新增：阈值解析、用量测量、指令渲染的纯函数 |
| `global/host/context-checkpoint.test.ts` | 新增：上述纯函数与边界测试 |
| `global/prompts/context-checkpoint.md` | 新增：模型可见的检查点指令 |
| `global/host/hooks.ts` | 删除 `buildHandoffSummary` 里的语言指令拼接、随之失效的 import 与注释 |
| `global/host/hooks.test.ts` | 删除针对交接摘要语言指令的用例 |
| `package.json` | 发布文件列表排除 `global/testing` |
| `docs/options.md` | 新增：插件全部配置项的使用者文档，配置语义只写在这里 |
| `docs/compaction.md` | 删掉“交接摘要会追加语言指令”的表述 |
| `docs/waypoint-design.md` | 更新模块路径引用；删除 `Compaction payback (CPB)` 与 `Context checkpoint` 两节，配置语义只在 `docs/options.md` |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | configuration | no such option | plugin option `contextCheckpoint`: a positive integer token count, default 50000; missing or invalid uses the default | users editing OpenCode plugin options | added |

## Follow-ups

- None
