# 方案：global-prompts

> 记忆：`docs/memory/global-prompts.md`

> 工作流状态：知识已沉淀

## 目标

把模型可见的提示词与工具描述从 `global/` 根迁进 `global/prompts/`，把 `index.ts` 按职责拆成小模块，并把「文案放独立文件、代码只读取填充」写成 `AGENTS.md` 原则、「代码文件与函数过大就拆分」写成复核判据。

## 待决策

- 无

## 实现思路

总览：按功能分目录，`prompts/` 放模型可见文案，`templates/` 留文档骨架。`global/` 根下的 8 个文案文件迁入 `prompts/`（含 `plan-start-conventions.md`），提示词读取收口到 `plugin-files.ts` 的单一函数（只服务 `prompts/` 下的文案，含已在其中的 `handoff-summary.md`）并统一带 `prompts/` 前缀；`templates/` 与 `message-tool-schema.json` 留在原位，错误文案保留短文件名。`AGENTS.md` 增加「提示词与工具描述」原则：`global/prompts/` 放模型可见的提示词与工具描述、代码只读取填充；`message-tool-schema.json`、`templates/` 骨架与代码内报错/命令描述不在本条范围内。阈值只引用 `code-review.md` 判据 12，不复述。

拆分：`index.ts` 只留 `Plugin.define` 与注册，按现有小节整体搬移成 `errors`、`paths`、`plugin-files`、`session`、`tasks`、`commands`、`message-tool`、`hooks` 八个模块，行为与文案不变；模块按单向依赖排列（`errors → paths → plugin-files → session → tasks → commands → message-tool`，`hooks` 只依赖下层），共享类型与常量按此方向归位，不反向导入。`index.ts` re-export 现有对外符号，`index.test.ts` 只改提示词路径、不拆。

大小控制：判定只在 `code-review.md` 判据 12——沿用其「触发检查 + 给理由」句式，补文件级经验阈值（按非空行约 400 行），函数沿用既有的约 50 行；确实不该拆的理由由复核人写进复核结论。阈值只针对代码文件，文档与模板不卡。

## 范围

**不做**

| # | 内容 |
|---|---|
| 1 | 不按节点分目录 |
| 2 | 不移动 `status.ts`、`close.ts` 及其测试的位置（`index.ts` 的拆分见落点） |
| 3 | 不改 `templates/` 里的 plan/memory 骨架 |
| 4 | 不拆分 `index.test.ts`、`close.ts` 等其它存量代码文件；本次只拆 `index.ts` |
| 5 | `message-tool-schema.json` 留在 `global/` 根，作为「提示词与工具描述」原则的明文例外 |

**落点**

| 路径 | 做什么 |
|---|---|
| `global/prompts/plan-start.md` | 从 `global/` 根迁入 |
| `global/prompts/plan-review.md` | 从 `global/` 根迁入 |
| `global/prompts/code.md` | 从 `global/` 根迁入 |
| `global/prompts/code-review.md` | 从 `global/` 根迁入，判据 12 补文件级阈值 |
| `global/prompts/plan-sediment.md` | 从 `global/` 根迁入 |
| `global/prompts/code-auto-review.md` | 从 `global/` 根迁入 |
| `global/prompts/message-tool-description.md` | 从 `global/` 根迁入 |
| `global/prompts/plan-start-conventions.md` | 从 `global/` 根迁入 |
| `global/index.ts` | 只留 `Plugin.define` 与注册，re-export 现有对外符号；同步提示词路径注释 |
| `global/errors.ts` | 新建：`StopError`、文件错误描述、命令失败收口 |
| `global/paths.ts` | 新建：目标类型、路径校验、`parseTarget`、任务 id 正则 |
| `global/plugin-files.ts` | 新建：插件目录读取与占位符填充；提示词读取统一带 `prompts/` |
| `global/session.ts` | 新建：命令公共类型、激活与压缩标记、项目与会话解析 |
| `global/tasks.ts` | 新建：任务文件创建、激活标记、目标校验与 `startTask` |
| `global/commands.ts` | 新建：状态推进例程、五条命令、`makeCommand`、`/code` 参数解析 |
| `global/message-tool.ts` | 新建：`waypoint_message` 分发、结果处理与工具注册 |
| `global/hooks.ts` | 新建：context/compaction hook、交接摘要与标记清理 |
| `global/index.test.ts` | 提示词路径同步（读取点加 `prompts/`，不动 `HERE` 基址）；不拆 |
| `global/plan-start-conventions.test.ts` | 约定文件路径同步（不动 `read()` 基址） |
| `scripts/install.test.mjs` | 安装后的文件位置断言、测试标题与第 115 行漂移 fixture 路径同步 |
| `docs/waypoint-design.md` | 路径与门禁来源说明同步（第 3、25 行） |
| `AGENTS.md` | 新增「提示词与工具描述」原则（含例外边界），并同步 `plan-start-conventions.md` 路径引用 |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 外部资源（安装产物） | `plugins/waypoint/{plan-start,plan-review,code,code-review,plan-sediment,code-auto-review,message-tool-description,plan-start-conventions}.md` | 同一组文件位于 `plugins/waypoint/prompts/` | 安装脚本、直接引用安装目录文件的用户脚本 | 破坏 |

迁移：重跑 `scripts/install.mjs`，镜像安装会删除旧根目录文件并写入 `prompts/`。回退：回退版本后重跑安装脚本，恢复根目录布局。

## 后续待办

- 无
