# 工作记忆：enh-plan-close

<!-- 工作记忆是 AI 的临时缓存，用来跨 session 保留执行中值得记住的东西。只写 Plan 里没有的东西。 -->

## 现状与链路

- `AGENTS.md` 已是七态（方案讨论 / 方案复核中 / 方案复核通过 / 执行中 / 实现复核中 / 实现复核通过 / 知识已沉淀），本任务不再改它。
- 现有关闭链路：`index.ts:820 closeTask` → `index.ts:783 writeFinalStatus`（写入并落盘 `完成`）→ `readPluginFile("plan-close.md")`（约 875）→ `ctx.session.synthetic`（约 892）。前两步本任务拆除。
- `closeTask` 现有分支在 `index.ts:843-867`：两者都缺 → 清标记并抛 StopError 报「已关闭」；plan 缺 / memory 在 → 停；memory 缺 / plan 在 → 继续。改造后顺序见下。
- `status.ts` 导出：`REVIEW_STATUS` / `FINAL_STATUS` / `locateStatus` / `replaceStatus` / `decideClose`。`replaceStatus` 只有 `writeFinalStatus` 一个非测试调用方；`REVIEW_STATUS` 在新流程里没有消费者。改造后只留 `locateStatus` + 两个判定函数。
- `StopError` 在 `index.ts:41`，`handleCommandFailure` 靠 `instanceof` 原样抛出（`index.ts:336-340`）。`close.ts` 不自建同名类、不反向 import；照 `resolveCloseTarget` 返回 `{ ok, message }`，由 `closeTask` 抛。
- 命令没有返回值通道：`execute` 返回 `Promise<void>`；`handleCommandFailure` 的注释（`index.ts:329-335`）说明 `synthetic({resume:false})` 只进 inbox、空闲会话看不到，抛 StopError 会被渲染成失败。成功报告只能用 `synthetic({resume:true})`。
- `install.test.mjs:88` 断言 `plan-close.md` 存在，删文件要同步改成 `plan-sediment.md`；其余断言按源目录动态列举。
- `conventions.test.ts` 从「各节职责」截到下一个 `## `，`plan-conventions.md` 若新增 `##` 小节只能放文件末尾。

## 删除的分支顺序（照此实现）

1. 解析 target，`assertTargetLayout`。
2. `entryKind(plan)` / `entryKind(memory)`。
3. 两者都缺：先按 R9 校验——status 里只允许 plan / memory 的 `D ` 暂存删除，其余任何条目（含未暂存删除、无关改动）都停。通过后补一次 `commit --only`；没有待提交且 git 历史里也查不到这两个路径时报「未找到任务文件」。最后清激活标记并报告。
4. plan 缺、memory 在：只允许 plan 的 `D ` 暂存删除，其余条目一律停；通过后 `git rm` memory 并一起补提交，清标记、报告。plan 不是暂存删除时报「找不到 plan」。
5. plan 在：状态门禁 `decideClose` → 两节校验 → 干净校验 → 入库校验 → `git rm`（memory 缺就只删 plan）→ `commit --only` → 清标记 → synthetic 报告。

第 3、4 步必须在「状态门禁」之前，否则半成品会被误报成「未入库」或「已关闭但没提交」。删除成功后的 `storage.remove` 与 `synthetic` 失败只记日志、不改结论：标记没清就报「激活标记未清理」，报告发不出去就把完整结果写日志。

## 门禁与判定

- `decideSediment`：`实现复核通过` → 交接；`知识已沉淀` → 停并提示直接跑 `/plan-close`；其余 → 停并提示先到 `实现复核通过`。
- `decideClose`：`知识已沉淀` → 删除；`实现复核通过` → 停并提示先跑 `/plan-sediment`；其余 → 停。
- 两节已清：`### 待决策` 与 `### 后续待办` 各自去掉注释与空行后，内容必须恰好是 `- 无`。缺节、`- 无。`、下面还有条目，都算未清。
- 工作区干净：`git status --porcelain -uall` 必须为空。必须带 `-uall`，否则未跟踪目录折叠成 `?? docs/`；含中文路径加 `-c core.quotepath=false` 让报错可读。
- 入库：`git ls-files -z` 一次取全量，按 `normalizePath` 比较（Windows / macOS 不区分大小写，但 `git rm` 的 pathspec 区分）。命中后要用索引里的写法去 `git rm` / `commit`，否则 `Demo.md` 删 `demo.md` 会报 `pathspec did not match`。
- `git status --porcelain -uall -z` 的解析：`XY path`；`R` / `C` 条目后面多一个原路径字段，要吞掉。
- 被 `.gitignore` 忽略的 plan：`status` 为空、`ls-files` 为空、`git rm` 报 `pathspec did not match`，只能靠入库校验拦住。

## git 实测（Windows，git 2.49）

- `git commit --only -- <path>` 只提交指定路径，其他暂存改动原样保留；删除、修改、新增可同一次提交。
- `git rm -- <path>` 对「有未提交修改」的文件失败（`error: the following file has local modifications`），要 `-f`；干净前置条件下不会遇到。
- 已删文件的 `git rm` 报 `pathspec did not match`，重跑分支要先判断文件是否还在。
- 未跟踪新文件必须先 `git add`，否则 `commit --only` 报 `pathspec did not match`。

## 其它执行细节

- `plan-sediment.md` 必须含：处置待办 → 两节改成 `- 无` → 列沉淀候选 → 写文件 → 不 `add` 不 `commit` → 报告去向与遗留 → 把状态行改成 `知识已沉淀` 并提醒人提交。旧 `plan-close.md` 的「停止与报告」「用户取消沉淀」语义要改写保留。
- 不设 `plan-sediment.md` 行数上限：第 1、2 步加报告约 40–50 行。
- 提交行为由各命令自己负责，`plan-conventions.md` 不写提交规则：沉淀不提交写在 `plan-sediment.md`，删除提交与信息文本在 `close.ts`。
- `plan-conventions.md` 的「状态行」要写明例外：沉淀收尾由沉淀提示词写 `知识已沉淀`，其余推进由人拍板。
- `plan-sediment.md` 第 9 行的「不改任何文件」必须把步骤 3 的状态行排除在外，否则提示词自相矛盾。
- `templates/plan.md` 的 `## 实现思路` 用叙事占位符，不再写 `- <步骤>`，与 `plan-conventions.md` 的「不写成步骤清单」一致。
- `install.test.mjs` 同时断言 `plan-sediment.md` 存在、`plan-close.md` 不存在。
- 两个门禁常量都放 `status.ts`：`实现复核通过`、`知识已沉淀`。`CloseDecision` 的 `write` / `continue` 两态废弃。
- `status.test.ts` 23 例：`replaceStatus` 8 例全删，`decideClose` 的 write / continue 用例重写，补 `decideSediment` 与两个函数的停留文案。
- `failure.test.ts` 改名 `index.test.ts`，删硬编码旧文案（`failure.test.ts:19`），补 `closeTask` 的 both-missing / memory-missing / 清标记用例。
- `index.ts` 里要一起改的旧文案：顶部注释（22–23）、`:701` 的示例、`:933` 的命令描述。
- 失败即停、不回滚，沿用现有关闭清单的策略。
- 测试用临时仓库，`git init` 后设本地 `user.name` / `user.email`。
- 收尾跑 `npx vitest run` 与 `npx tsc --noEmit`。
- 环境：本机没有 `rg`，用 `git grep` 或 `Select-String`；PowerShell 输出中文会乱码，读文件用 read 工具。
