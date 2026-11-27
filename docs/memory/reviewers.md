# 工作记忆：reviewers

## 现状调研

- `global/status.ts`：`locateStatus` / `replaceStatus` 只改状态值；`decideCode` 返回 `{ action: "continue", next? }`，`/code` 据此推进。已有常量 `PLAN_APPROVED_STATUS`（方案复核通过）、`CODING_STATUS`（执行中）、`SEDIMENT_STATUS`（实现复核通过）、`CLOSE_STATUS`（知识已沉淀）；`实现复核中` 目前是私有 `REVIEWING_STATUS`。
- `global/index.ts`：`codeTask`（约 640 行起）是「读 plan → `decideCode` → 重读校验 → `writeFile` 只改状态 → `ctx.session.synthetic` 交接」的完整样例；命令注册在 `plugin.setup` 的 `command.transform`，顺序为 plan-start、code、plan-sediment、plan-close；提示词用 `readPluginFile(path.join(pluginDirectory(), "<name>.md"), "<name>.md", "提示词")`，`fillPrompt` 只替换 `<字母>` 占位符。
- `global/plan-start-conventions.md` 只服务 plan-start；用户已删除其中的「状态行」节，只保留文件角色与各节职责。后续节点的状态行为由各自提示词负责（R4）。
- 约定文件已从 `plan-conventions.md` 重命名为 `plan-start-conventions.md`，测试、`index.ts`、`AGENTS.md`、`scripts/install.test.mjs` 同步（R11）。
- `scripts/install.mjs` 整目录复制 `global/`，新增提示词无需改脚本。
- 测试：`status.test.ts` 按判定函数分组；`index.test.ts` 用 mkdtemp 造项目根、断言状态字节、synthetic 内容与描述；`plugin setup` 测试断言命令名数组，新增命令需同步。
- `code.md` 的界面摘要取首个非空行（`summarizePrompt`），提示词首行决定命令列表描述旁的摘要。
- `context` hook 只给写有激活标记的当前会话注入约定；复核子代理是新会话，拿不到 `plan-start-conventions.md`。最终不传约定：复核判据直接写进两份提示词，避免多一份规则副本。
- `fillPrompt` 单遍替换，只认 `<字母>`；复核提示词只用 `<task>`、`<plan>`、`<memory>`，状态值写死。
- 子代理与 `/code` 一样在项目目录工作，代码复核不需要额外的 `<root>`，直接 `git status` / `git diff HEAD`。
- 工作区干净时的基线：主代理结合本次会话与 `git log` 找唯一且对应本次编码会话的提交；有多个候选、无会话记录或 HEAD 前有无关提交时，报告候选与依据并问人（R8）。已提交场景用 `git diff <base>..HEAD` 或 `git log -p <base>..HEAD` 复核。
- 状态推进由 AI 判断：复核无阻塞、修完即推进到通过态；不通过且阻塞项可自修时，修完不自动重跑，停下等人（R9）。AI 不得自行决定重跑复核，重跑有成本（R10）。
- 历史资产（`git show fd7da39^:<path>`）：`workflow/review-contract.md`、`global/agents/plan-reviewer.md`、`global/agents/code-reviewer.md`、`global/commands/plan-review.md`、`global/commands/review.md`。旧 code-reviewer 明确「只判偏离与缺陷、不重开决策、不跑测试」；旧契约含「有条件通过 / 自检·人审关闭方式 / review-bundle / todo」，本仓库已无对应流程，不复用。
- 复核子代理无法做权限级只读：`scripts/install.mjs` 只镜像 `global/`，不安装 agent 配置；`@opencode/plugin` 的 `ctx.agent` 没有 `add`。
- `/code` 现有测试要求同步命令名数组（`index.test.ts` 按注册顺序断言）与既有字节不变行为。
- `git diff HEAD` 不含未跟踪文件；本任务新增的提示词在复核时通常还未跟踪，代码复核必须用 `git status` 补读；工作区干净时走 R8 的基线推断，不能直接判通过。
- 提示词里写死的状态字面值要在 `index.test.ts` 里用 `status.ts` 常量绑定；两个新命令的 `description` 由提示词首行决定，各加一条断言。
- 方案复核判据要写具体：目标可证伪、实现思路可执行、决策与被否理由是否成立、回退代价、与既有规范冲突、范围/契约完整、事实与仓库相符；不要只写四个抽象词。
- `codeTask` 的补发文案写死「重跑 `/code` 即可补发」，`index.test.ts` 有断言；共用例程需把命令名参数化，`/code` 文案保持不变。
- `global/plan-start-conventions.md` 与 `plan-start-conventions.test.ts` 已重命名，不再含状态行规则。
- 现有 `codeTask` 顺序是「读 plan → 判门禁 → 读提示词 → 重读校验 → 写状态 → 发交接」，提示词读取在门禁之后；共用例程不能调换。

## 提示词细节（plan 精简后留在此处）

- 复核输出：阻塞项 ≤5 条（定位 + 理由 + 改法），建议项 ≤3 条，另列已检查项；结论只有「通过 / 不通过」。
- 代码复核先 `git status`；工作区有改动读 `git diff HEAD` + 未跟踪文件；干净时走 R8 基线推断。
- 通过后修复限非语义项（文档、注释、测试、明显笔误）；改行为则不写通过态，提示重跑当前复核命令。没有阻塞项时不必再跑一轮，直接推进。代码改动后重跑测试；测试失败不写通过态、停在复核中。
- 不通过时修可自决的阻塞项，代码改动同样重跑测试；需人拍板的列出来，状态保持复核中。AI 不得自行重跑复核；报告里要给出是否建议重跑的推荐与理由，由人拍板。
