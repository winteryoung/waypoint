# 工作记忆：plan-close

<!-- 工作记忆是 AI 的临时缓存，用来跨 session 保留执行中值得记住的东西。
     只写 Plan 里没有的东西。 -->

## 2026-11-26 方案讨论

- 旧 `global/commands/close-task.md`（`fd7da39` 删除）有完整关闭清单：任务定位顺序、沉淀分类、`git ls-files` 入库校验、删除前确认、`git rm` 后提交；用 `git show fd7da39^:global/commands/close-task.md` 取回。
- 插件当前只有 `/plan-start`。交接用 `ctx.session.prompt`（整段成为可见用户消息）；`ctx.session.synthetic` 是独立消息类型，payload 有 `text` / `description` / `metadata`，可尝试用 `description` 只显示一行，全文仍交给模型。
- 本仓 `docs/` 当前未入库（`git status` 为 `?? docs/`）。历史 `a133cc6` 提交过 plan 状态，`7422a0e` 统一删除。
- 插件没有单测，只有 `scripts/install.test.mjs`；若要测关闭逻辑，需把纯函数从 `index.ts` 拆出。
- `scripts/install.mjs` 的 `listFiles` 已递归，`templates/` 子目录不用改安装脚本；但 `install.test.mjs` 的 `sourceFiles()` / `expectDestMatchesSource()` 假设根目录全是文件，移入子目录后必须改成递归比较。
- 2026-11-26 讨论结论：`## 验收` 判为鸡肋——可执行部分（测试）在编码时自然完成，其余属于 `实现约定`；`/plan-close` 与实现复核都不跑它。本 plan 已删除该节，模板删除列入后续待办。
- 2026-11-26 子代理审查：`session.synthetic` 的 `description` 已核实是界面短标签，`resume: true` 才唤醒模型；`install.mjs` 已递归，`install.test.mjs` 会 `EISDIR`。
- 审查后补充：调用 `/plan-close` 即授权门禁与两次本地提交（写进 `rules.md`）；`待决策`/`后续待办` 逐条处置，可转 backlog；删除前不再确认；激活标记由插件惰性清理。
- 实现坑位：`ctx.storage` 模型不可用；提交 1 必须同时 add plan 与 memory，否则 `git rm` 失败；git 用 `git -C <root>` + `git commit --only`；状态改写要保留 EOL/BOM/冒号样式。

## 2026-11-26 实现

- `status.ts` 已落地 `locateStatus` / `replaceStatus` / `decideClose`；状态值只按偏移替换，行前缀、冒号样式、空白、BOM 与行尾原样保留。
- `index.ts` 用 `./status.ts` 显式扩展名导入（运行时靠 Node 类型剥离）；`tsconfig.json` 因此增加 `allowImportingTsExtensions`。
- 两条命令都走 `resolveProjectRoot` + `parseTarget`；`/plan-close` 额外复核激活标记里的绝对路径，并按 `lstat` 校验普通文件。
- 交接与错误报告都用 `ctx.session.synthetic`：交接 `resume: true` 并透传 `delivery`，界面摘要取提示词首行去 `#` 截 80 字符；错误报告 `resume: false`。（错误报告部分已由下方“停止报告静默修复”取代。）
- 提示词放插件根（`plan-start.md`、`plan-close.md`），模板移到 `templates/`；`install.test.mjs` 改为递归比较并断言目录结构。
- 验证：`npx tsc --noEmit` 通过；`npx vitest run` 32 例通过（status 22、install 10）。

## 2026-11-26 子代理审查与修正

- 阻塞已修：`plan-close.md` 改为「`git diff --cached --name-only` 每条输出都落在预期集合内」，空输出才跳过提交；`rev-parse --show-toplevel` 先统一分隔符与大小写再比（Windows 下 git 输出 `/`）；路径一律加引号，并加 `-c core.quotepath=false`。
- 应修：开头「不改任何文件」改为允许步骤 1、2 写入；步骤 1、2 新写的路径也计入提交 1；先读 `plan-close.md` 再写 `完成`，避免留下「已完成但流程没开始」；`summarizePrompt` 去掉 BOM；`plan-start.md` 删掉模板没提供的「任务 id」要求。
- 未采纳：为 `fillPrompt` / `summarizePrompt` 单独加测试会新增落点外文件；注册项 dispose 属旧行为，交给宿主回收。空状态带空白的插入位置已补测试与注释。
- 后续调整（用户判断）：`/plan-start` 交接去掉 `<planState>` / `<memoryState>`（模型反正要读文件，新建/覆盖只是回执）；`rules.md` 的 `/plan-close` 提交授权句删除（与 `plan-close.md` 重复，违背单一事实源）。两处均偏离原方案，plan 文档未改。

## 2026-11-26 停止报告静默修复

- 现象：`/plan-close` 在 `方案讨论` 等不能关闭的状态下“什么都不做”。实际是 `report()` 用 `resume: false` 写了一条 synthetic；消息只进 inbox，命令本身不产生模型回合，空闲会话里界面永远不显示。
- 证据：会话 `ses_de7a3385dffeMmJsERb3gGM75Q`（Commit plan-close changes）的 inbox 里有两条一直未投递的 `[/plan-close] 未指定任务...`。
- 为什么之前用 `resume: false`：这是从 `/plan-start` 的 `report()` 继承的。原设计把出口分成“成功路径用 `session.prompt` 唤醒模型，失败路径用 `synthetic(resume: false)` 只通知、不唤醒”，参照了 core 的 shell 启动失败提示；计划文档里没有单独论证。
- `/plan-start` 的实现复核其实已提过“pending synthetic 可能不可见”，但当时按“命令很快返回、用户来不及切会话”处理，没有验证界面展示。
- 本次方案复核确认 `resume: true` 才会唤醒模型、`description` 是界面短标签；但只给交接固定了 `resume: true`，错误报告仍写“继续 `resume: false`”，把问题带进了 `/plan-close`。
- 修复：用户否掉“`resume: true` + 只转述”的软约束，改走方案 1。所有停止/错误路径直接抛 `StopError`；`handleCommandFailure` 原样重抛 `StopError`，其它错误记录后包成 `StopError`，由宿主的 `CommandExecutionError` 展示，不唤醒模型、不留 pending inbox。成功关闭的状态附注并入关闭清单；新增 `failure.test.ts` 锁定抛出与包装。`npx tsc --noEmit` 与 35 例测试通过。

## 2026-11-27 context hook fail-closed

- 用户决定：`context` hook 读不到激活标记、无法判断任务文件是否存在、或读不到总则时直接抛错，停止本次请求。日志 + 跳过会让模型在没有总则的情况下裸跑，等于静默撤掉工作流护栏。
- `pathMissing` 改为只对 `ENOENT` 返回 `true`；其它 `lstat` 错误抛 `StopError`，由 `context` hook 捕获并包成“无法判断任务文件是否已关闭”再抛，调用方决定兜底。
- 唯一保留“记日志 + 跳过”的是：已确认任务关闭后清理激活标记失败。它不影响本次是否注入总则，没必要因此打断请求。
- `failure.test.ts` 增加 `registerContextHook` 在激活标记读取失败时拒绝的测试；`npx tsc --noEmit` 与 36 例测试通过。

## 2026-11-27 后续待办转移

- 五条模板调整已转入 `docs/plan/enhance-plan-template.md`，本 plan 的「后续待办」已清空；关闭时步骤 1 只需确认 `待决策` 与 `后续待办` 都是 `- 无`。
- 关闭门禁：状态必须是 `实现复核中`（改写为 `完成`）或 `完成`（直接续跑）；当前是 `方案讨论`，直接跑 `/plan-close` 会停。
