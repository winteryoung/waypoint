# 方案：plan-close

> 记忆：`docs/memory/plan-close.md`

## 目标

新增 `/plan-close` 完成任务的收尾与文档清理，并让 `/plan-start` 的交接只显示一行摘要。

## 现状

> 工作流状态：完成

- 现有唯一命令 `/plan-start` 由插件 `global/plugins/waypoint/index.ts` 注册，没有收尾命令；交接文本内联在 `buildHandoff` 里。
- 插件的文件模板 `plan.md`、`memory.md` 目前与代码同放在插件根目录。
- 旧流程的 `global/commands/close-task.md` 已在 `fd7da39` 删除；它的沉淀分类、入库校验、删除前确认可作参考（`git show fd7da39^:global/commands/close-task.md`）。
- 任务文档的 git 轨迹有先例：`a133cc6` 提交过 plan/memory 的状态变更，`7422a0e` 才统一删除已完成的文档。
- 当前工作区 `docs/` 未入库（`git status` 显示 `?? docs/`）。
- 子代理审查已核实：`session.synthetic` 的 `description` 是界面短标签，`resume` 省略或为 `true` 才唤醒模型；`install.mjs` 已递归复制；`install.test.mjs` 的辅助函数非递归，移动模板后会 `EISDIR`。

### 待决策

- 无

### 后续待办

- 无

## 范围

- 实现思路：
  - 两条命令都调用现有的 `parseTarget` 解析任务，不各写一套路径规则。新增 `status.ts`，只放三个纯函数：定位 `> 工作流状态` 行、替换状态值、判断当前状态能否关闭。`index.ts` 保留 `parseTarget`，并负责注册命令、读取提示词、校验路径、清理激活标记。
  - `/plan-start` 从 `plan-start.md` 读交接正文，以 `session.synthetic` 送出：全文进模型，界面只显示首行摘要；模板改为从 `templates/` 读取。
  - `/plan-close` 先定位任务并判定状态，`实现复核中` 重读后单行改写为 `完成`，`完成` 直接续跑；随后把 `plan-close.md` 的清单交给模型，按“处置待办 → 扫沉淀 → 提交 1 → 删除 → 提交 2”执行。
  - 模板、提示词、代码分层：`templates/` 只放项目内生成的任务文件模板，插件根放两条命令的提示词；安装脚本已递归，安装测试同步改为递归比较。
- 不做：不改五态状态机；不改模板内容（只移位置）；不引入 todo；不恢复旧 `workflow/` 脚本；不 `git push`；不实现 synthetic 回退方案（触发时另开改动）。
- 落点：
  - `global/plugins/waypoint/index.ts` — 命令注册、流程编排、路径校验、标记清理
  - `global/plugins/waypoint/status.ts` — 状态行定位与改写、关闭判定
  - `global/plugins/waypoint/status.test.ts` — 状态行与关闭判定的测试
  - `global/plugins/waypoint/failure.test.ts` — 停止错误抛出、内部错误包装与 `context` hook 失败关闭的测试
  - `global/plugins/waypoint/plan-start.md` — `/plan-start` 交接文本
  - `global/plugins/waypoint/plan-close.md` — 关闭清单、占位符与两条提交信息
  - `global/plugins/waypoint/templates/plan.md` — 任务模板（移动）
  - `global/plugins/waypoint/templates/memory.md` — 记忆模板（移动）
  - `global/plugins/waypoint/rules.md` — 写明调用 `/plan-close` 即授权门禁与两次本地提交
  - `scripts/install.test.mjs` — 递归比较文件列表并断言目录结构
  - `AGENTS.md` — 不登记命令清单

## 决策

| # | 结论 | 理由 | 被否选项 |
|---|---|---|---|
| R1 | 关闭顺序：写 `完成` → 处置待办 → 扫沉淀 → 提交 1 → 删除 → 提交 2 | 先提交才能让 `完成` 进入历史 | 先删后提交：最终状态快照丢失 |
| R2 | `git commit` 由 AI 在流程内代提交，不 push | 关闭动作本身以提交为步骤，再让人插一次手会打断流程 | 人手动提交：多一次往返；插件直接跑 git：AI 看不到失败上下文 |
| R3 | 两次提交后只要求本次涉及的路径无未提交改动，不要求整个工作区干净 | 工作区可能已有无关改动，强行要求干净不可达 | 要求全仓干净：会裹挟或阻断无关工作 |
| R4 | 沉淀落点：规则/约定进 `AGENTS.md`，事实/设计文档进 `docs/` 顶层；memory 只提炼不归档 | 复用旧清单的分类，避免新建空目录 | 只写 AGENTS.md：事实型内容撑大规则文件 |
| R5 | 沉淀先列候选与建议落点，等人确认后才写、再提交 | 门禁由人控制 | 直接写入：关闭过程无人可拦 |
| R6 | `/plan-start` 交接改用 `session.synthetic`：全文进 `text`，界面只给一行 `description` | API 已核实可行；回退方案留待触发时另开 | 继续用 `session.prompt`：整段可见 |
| R7 | 调用 `/plan-close` 即视为人的门禁授权：可从 `实现复核中` 写 `完成`，并授权两次本地提交；该授权写进 `rules.md` | 命令调用本身就是人的动作，再问一次是重复确认 | 额外确认：多一次打断；只收尾不写状态：与关闭动作定义冲突 |
| R8 | 关闭时逐条处置 `待决策` 与 `后续待办`：转新 plan、写 `AGENTS.md` 或 `docs/` 顶层、转 `docs/plan/backlog.md`、或明确不做；未处置就停 | 避免待办随文件删除被静默丢弃 | 只报告不阻断：仍会丢；全转 backlog：堆积不消化 |
| R9 | 提交 1 之后、删除之前不再要确认 | 提交 1 已让两份文件可从历史恢复 | 删除前再确认：多一次打断；开头一次性确认：与分步执行不符 |
| R10 | 停止/错误报告直接抛 `StopError`，由宿主的 `CommandExecutionError` 展示 | 不唤醒模型、不留 pending inbox；`resume: false` 的 synthetic 只进 inbox，命令又不产生模型回合，界面永远不显示 | 保留 `resume: false`：静默失败；用 `resume: true` 的 synthetic：多一个模型回合，且“只转述”只是软约束 |
| R11 | `context` hook 读不到激活标记、无法判断任务文件是否存在、或读不到总则时直接抛错，停止本次请求 | 总则加载不到还让模型继续，等于静默撤掉工作流护栏，用户还以为在工作流里 | 日志 + 跳过：模型裸跑；推 system 警告：仍把护栏交给模型自觉 |

## 实现约定

- 任务定位复用现有 `parseTarget`，参数规则与 `/plan-start` 相同；无参数时读会话激活标记，仍不唯一就列 `docs/plan/` 候选并停。
- 激活标记里的绝对路径必须按当前项目根复核为 `docs/plan/<task>.md` 与 `docs/memory/<task>.md`；不符或越界就丢弃标记、列候选并停。
- 状态门禁：`实现复核中` 写 `完成` 后继续；`完成` 跳过改写继续；两份文件都不存在则报告已关闭、清标记并退出；只缺 memory 继续并说明；只缺 plan 停；其它状态停且不写文件。
- `status.ts` 暴露 `locateStatus`、`replaceStatus(expected, next)`、`decideClose(status)`：只替换状态值 span，保留 `> 工作流状态` 前缀、冒号样式、空白、BOM 与 `\r\n`/`\n`；写前重读比对，内容变了就停。
- 测试覆盖：LF、CRLF、BOM、全角冒号、缺失、空值、多行、无尾换行、行尾空白；关闭判定覆盖五个状态、缺失与空值。
- 提示词文件放插件根（`plan-start.md`、`plan-close.md`），`templates/` 只放任务文件模板；代码按相对路径读取，不内联、不拼接正文；提交信息也只在 `plan-close.md` 定义一次。
- 占位符统一用 `<...>`，只做精确文本替换：模板用 `<任务名>`、`<task>`、`<当前节点名>`；`plan-start.md` 用 `<plan>`、`<memory>`、`<planState>`、`<memoryState>`；`plan-close.md` 用 `<task>`、`<plan>`、`<memory>`、`<root>`。
- `synthetic` 交接固定 `resume: true` 并透传命令的 `delivery`；摘要取提示词文件第一个非空行，去掉 `#` 并截到 80 字符，空文件用固定兜底。
- 停止/错误路径直接抛 `StopError`，不在插件内改发 synthetic；宿主的命令执行层会把抛出的错误转成 `CommandExecutionError` 交给界面。`handleCommandFailure` 原样重抛 `StopError`，其它错误记录后包成 `StopError`。成功关闭的状态附注并入关闭清单。
- 关闭清单执行顺序：列出 `待决策` 与 `后续待办` 逐条处置，未处置停 → 扫沉淀、列候选、等人确认，取消则停在 `完成`、不回滚，重跑续跑 → 提交 1 → 删除 → 提交 2。
- Git 一律用 `git -C <root>`，先 `rev-parse --show-toplevel` 核对仓库根；提交 1 只 add plan、memory 与本次沉淀路径（存在才加），`git diff --cached --name-only` 与预期集合不一致就停，提交用 `git commit --only -- <paths>`。
- 提交 1 无变化则跳过并说明；提交 2 用 `git rm` 删除两份文件后提交；任一 git 命令失败立即停，打印命令与 stderr，不自动回滚、不继续。
- 路径校验：解析出的 plan 与 memory 必须分别位于项目 `docs/plan/`、`docs/memory/`，且 `lstat` 为普通文件或不存在；删除只针对已入库（提交 1 后）的两份文件。
- 激活标记只能由插件清理：`/plan-close` 开始时若两份文件都不存在，清标记并报告已关闭；`context` hook 发现标记对应的两份文件都不存在时清标记并跳过注入。
- `context` hook 读取激活标记、用 `lstat` 判断文件是否存在、读取总则失败时都抛 `StopError`，停止本次请求；只有确认任务已关闭后清理标记失败仍记日志并跳过注入。
- `pathMissing` 只对 `ENOENT` 返回 `true`；其它 `lstat` 错误抛错，由调用方（`context` hook）决定兜底并停止请求。
- `install.test.mjs` 改为递归列出文件、按 POSIX 相对路径比较字节；断言根目录有 `plan-start.md`、`plan-close.md`，没有 `plan.md`、`memory.md`，且 `templates/` 下两份模板存在；`install.mjs` 不改。
- `status.test.ts` 会随安装复制进全局插件目录，但运行时不会加载；接受该冗余，不为此改安装脚本。
- `AGENTS.md` 不登记命令清单；命令由插件注册，`AGENTS.md` 只保留状态、原则与安装约定。

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | 只有 `/plan-start` | 新增 `/plan-close [task]`；无参数时用会话激活任务 | 使用工作流的会话 | 新增 |
| C2 | 工具·CLI·会话 | `/plan-start` 的交接全文作为用户消息可见 | 全文仍进模型，界面只显示一行摘要 | 使用 `/plan-start` 的会话 | 兼容（可观察行为变化） |
