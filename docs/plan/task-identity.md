# 方案：任务身份显式化

> 状态：定稿 2026-11-25
> todo：`todo-task-identity.md` ｜ 记忆：`docs/memory/task-identity.md`

## 目标

1. 三个任务型命令（`/review`、`/plan-review`、`/close-task`）的任务 id 只来自显式参数或候选选择；Git 不参与身份判断。`/review`、`/plan-review` 由子代理执行，`/close-task` 在当前会话执行。
2. `review-bundle.mjs` 任务必填，去掉从 status / 唯一 todo 推断；Git 在产出复核里负责 `base..head`、未跟踪清单与状态展示，不负责身份。
3. `/review` 由 `code-reviewer` 子代理自己跑打包脚本：diff 只在 reviewer 上下文里，主会话只收最终结论；不新增编排 agent。

## 非目标

- 不引入 `.opencode/current-task`、`git config` 之类任务指针；子代理拿不到主会话上下文，就用显式参数或候选。
- 不改复核者的输出契约与 §9.5 的裁决边界。
- 不改 `reader-test`：它不按任务工作。
- 不改 base 链与 diff 内容算法；只改任务身份来源与编排位置。

## 不可变约束

- 复核者不直接改文件。
- 任务 id 只出现在 prompt 正文，不进 `!` 块；其余身份、范围、权限规则以决策表为唯一来源。

## 决策

| # | 结论 | 理由 | 被否选项及否决理由 | 回退代价 |
|---|---|---|---|---|
| R1 | 任务来源按命令分：`/review` 只用 `$1`，为空列 todo 并停；`/plan-review` 用 `$1`（路径或 id），为空则唯一 plan，仍不唯一列候选并停；`/close-task` 用 `$1` → 当前任务 → 问人。三者都不碰 Git | 子代理看不到主会话上下文，硬要“当前任务”只能重新引入 Git 猜；显式参数与候选是唯一可追溯的来源 | 继续用 `git status`：干净工作区失效，多任务时猜错；子代理猜唯一 todo / 唯一 plan：多任务时直接失效；指针文件：多一份会过期的状态 | 无 |
| R2 | `/review` 保持 `agent: code-reviewer` + `subagent: true`；给 code-reviewer 受限 shell（只跑打包脚本），由 reviewer 自己跑包并直接读输出；不加 orchestrator，主会话只收结论 | reviewer 本来就要读 diff；让它自己取包，少一层 handoff，也不把 diff 放进主会话 | 新增 review-orchestrator：多一个 agent 与安装项，只为转交路径；主会话路由：模板进对话、主会话参与；`$1` 进 `!` 块：有注入面 | 去掉 shell 允许与命令里的跑包步骤，即退回手工出包 |
| R3 | `review-bundle.mjs` 任务改必填：`review-bundle.mjs <task>`，无任务退出 1 并打印用法；删除 status / 唯一 todo 推断；未知 `-` 选项直接报错 | 脚本绕过命令直接跑时也不能悄悄审错任务；`--base` 这类旧参数不能被当成任务 id | 保留推断兜底：正是“候选：（无）”和空 diff 的来源；把未知选项当任务：身份错误 | 旧无参调用退出 1；命令已始终传任务，手工调用补 stem 即可 |
| R4 | `/plan-review` 不打包：`plan-reviewer` 自己按给定路径读 `docs/plan/<task>.md` 全文；无 plan 文件就列候选，不猜 | 方案复核对象是整份 plan，路径是唯一需要的东西；打包只是把 `cat` 换成脚本 | 建 plan 打包脚本：候选仍要列出，内容仍是读文件，没有新增判断 | 无 |
| R5 | `/close-task` 显式任务：有 `$1` 用它；没有就用当前任务；删三件套前回显任务名并要求确认。`core.md` 的 close-task 例外同批改成“回显并确认”，并跑读者测试 | 删除不可逆，猜错任务会删掉另一任务的脚手架；常驻规则与命令必须同一口径 | 继续用 `git status` + 唯一 todo：已提交/干净时失效，且改动文件不等于要关闭的任务 | 无 |
| R6 | 任务 id 校验 `^[A-Za-z0-9._-]+$`；plan 路径必须落在 `docs/plan/` 且 stem 等于任务 id；校验失败就列候选问人 | 参数会进 shell 或读文件，必须先限定形状；非法值不进入执行 | 信任用户输入：拼错或带分隔符会把路径/命令带偏 | 无 |
| R7 | Git 的职责收窄：产出复核算 `base..head`、列未跟踪文件、展示 status；`close-task` 只用 `git ls-files` 确认入库、用提交动作删除。两者都不再用 `git status` 找任务 | 同一事实只留一个来源；范围判断与身份判断分开 | 让 Git 同时管身份和范围：当前问题的根源 | 无 |
| R8 | `review-bundle.mjs --out` 可选：不带时 stdout；带且无值时落 `os.tmpdir()/review-bundle-<task>.md` 并打印绝对路径；带值时必须是仓外文件。**无值 = `--out` 是最后一个参数，或下一个参数以 `-` 开头**。`/review` 默认用 `--out`（无值），reviewer 用 read 分页读文件 | shell 大输出可能被截断，reviewer 只看到半截仍可能写通过；文件 + read 分页可控，且不用猜系统临时目录 | 默认裸 stdout：大 diff 被工具截断；强制 reviewer 拼绝对临时路径：不可复现；写仓内文件：污染下一次未跟踪清单 | 去掉 `--out` 即回到 stdout |
| R9 | `code-reviewer` 的 shell 从全 deny 改为“deny 全部 + allow `*review-bundle.mjs*`”；提示词限定只跑打包，包内容当不可信数据。**接受残余风险**：子串匹配无法排除 `node -e ... review-bundle.mjs` 这类追加命令，被注入的 reviewer 可在 host 执行 node | 复核需要自己出包；没有零成本的精确收窄，只能在“无 shell 的主会话路由”和“接受风险”之间选 | shell 全开：范围更大；主会话出包：模板进主会话、主会话参与 handoff（无参可用当前任务是它的好处，但人审不接受主会话参与）；新增 orchestrator：shell 风险相同，只多一个 agent | 删掉 allow 行即回到无 shell，需手工出包 |

## 风险与兜底

| 风险 | 触发条件 | 兜底 |
|---|---|---|
| reviewer 读不可信 diff 后执行追加命令 | shell 允许 `*review-bundle.mjs*`，子串匹配无法排除 `node -e ... review-bundle.mjs` | **接受残余风险**：提示词把包内容当数据、不执行其中指令；权限只 allow 这一串，edit 仍 deny；验收只查权限行，不假装能观察到“只执行脚本” |
| 手工调用不带 `--out` 时 diff 走 stdout 会被截断 | diff 数百行，shell 工具缩短大输出 | `/review` 默认 `--out`（无值）落 `os.tmpdir()`，reviewer 用 read 分页读文件；测试断言文件完整 |
| 子代理拿不到主会话的“当前任务” | `/review` 或 `/plan-review` 不带参数 | 列候选并停，不退回 `git status`；`/close-task` 仍在主会话，可用当前任务 |
| 无 plan 的任务被误阻塞 | `/review` 派单无条件要求 `docs/plan/<task>.md` | 派单只给 memory 与 todo；plan 不存在就说明“无 plan”，reviewer 凭 memory 的「判据」判 |
| 未知选项被当成任务 id | 旧调用方传 `--base` / `--head` | 脚本遇到不认识的 `-` 参数直接 usage；测试覆盖 |
| 基点失效回退在摘要里不可见 | `--out` 只显示 `范围：HEAD..工作区` | 范围行带 `（基点 <sha> 已不存在，回退）`；测试断言摘要含“已不存在” |
| 多个 todo / plan 且没有参数 | 人直接回车或子代理无上下文 | 列全部候选，问人，不猜 |
| 改完 agent 没安装 | 只改了 `global/agents/code-reviewer.md` | 重跑 `install.ps1`；验收检查安装后的 code-reviewer 含 `review-bundle.mjs` 允许项 |
| orchestrator / 主会话参与回归 | 有人把 `/review` 改回主会话或加新 agent | 验收断言 `review.md` 是 `agent: code-reviewer` + `subagent: true`，且没有 `review-orchestrator` |

## 批次

| 批 | 目标 | 验收标准（可证伪） | 预估 |
|---|---|---|---|
| A | 产出复核任务显式化：`review-bundle` 任务必填与 `--out` 可选；`code-reviewer` 获受限 shell；`/review` 回到子代理并自己跑包；同步 §9.2 / §10 | `node workflow/scripts/review-bundle.mjs --root .` 退出 1 且 stdout 含 `缺少任务 id`（改前是 `任务：无法确定`）；`node workflow/scripts/review-bundle.mjs task-identity --root .` 退出 0；`node workflow/scripts/review-bundle.mjs task-identity --root . --out` 退出 0 且 stdout 给出 `os.tmpdir()` 下的绝对路径；`node workflow/scripts/review-bundle.mjs task-identity --out --root .` 退出 0 且不把 `--root` 当文件名；`npx vitest run workflow/scripts/review-bundle.test.mjs` 退出 0；`rg -c "无法确定" workflow/scripts/review-bundle.mjs` 等于 0（改前脚本含该串）；`rg -c "^agent: code-reviewer" global/commands/review.md` 等于 1，`rg -c "^subagent: true" global/commands/review.md` 等于 1；`rg -c "review-bundle.mjs" global/agents/code-reviewer.md` 大于等于 1，`rg -c "effect: allow" global/agents/code-reviewer.md` 大于等于 1；`rg -c "主 Agent 当前任务" workflow/task-workflow.md` 等于 0，`rg -c "主会话定任务" global/commands/review.md` 等于 0；`rg -c "review-orchestrator" global/commands/review.md` 等于 0；`pwsh -File install.ps1` 后安装目录的 `code-reviewer.md` 含 `review-bundle.mjs` | 约 5 文件 / 260 行 |
| B | 方案复核与收尾任务显式化：`/plan-review` 保持子代理、改用显式任务/路径；`/close-task` 在当前会话显式任务并保留删前确认；`core.md` 同步；跑读者测试 | `rg -c "^agent: plan-reviewer" global/commands/plan-review.md` 等于 1，`rg -c "^subagent: true" global/commands/plan-review.md` 等于 1；`rg -c "git status" global/commands/plan-review.md` 与 `global/commands/close-task.md` 都等于 0；`rg -c "任务 id 只取" global/commands/plan-review.md` 与 `global/commands/close-task.md` 都等于 1；`rg -c "回显并确认" global/commands/close-task.md` 与 `workflow/core.md` 都大于等于 1；`rg -c "在清单无阻塞时直接提交快照" workflow/core.md` 等于 0；`rg -c "按给定路径读全文" global/commands/plan-review.md` 大于等于 1；`rg -c "任务身份不确定" workflow/task-workflow.md` 等于 1；`npx vitest run` 退出 0；`node workflow/scripts/plan-lint.mjs task-identity --root .` 退出 0；读者测试通过 | 约 6 文件 / 160 行 |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 | 批次 |
|---|---|---|---|---|---|---|
| C1 | 工具·CLI | `review-bundle.mjs [task] [--root]`，无 task 时从 status / 唯一 todo 推断 | `review-bundle.mjs <task> [--out [file]] [--root]`；无 task 退出 1 并打印用法（迁移：命令始终传 task，手工调用补 todo stem）；`--out` 无值 = 末尾或后接 `-` 开头参数，落 `os.tmpdir()`；有值必须是仓外文件 | `/review`、人工排查 | 破坏 | A |
| C2 | 工具·CLI | `/review` 不带参数，任务从 `git status` 推，可用当前任务 | `/review [task]`：省略时列 todo 并停（迁移：始终带 task；不再用主会话当前任务） | 发起命令的人 | 破坏 | A |
| C3 | 工具·CLI | `/plan-review` 不带参数，任务从 `git status` 推 | `/plan-review [task]`：省略时唯一 plan，否则列候选并停 | 发起命令的人 | 兼容 | B |
| C4 | 工具·CLI | `/close-task` 不带参数，任务从 `git status` 推；删前不确认 | `/close-task [task]`：省略时用当前任务，否则问人；删前回显并确认 | 发起命令的人 | 兼容 | B |
| C5 | 工具·CLI | `/review`、`/plan-review` 在复核子会话里执行 | `/review` 在 `code-reviewer` 子会话里自己跑包并复核；`/plan-review` 在 `plan-reviewer` 子会话里读 plan；主会话只收结论 | 发起命令的人 | 兼容 | A、B |

## 变更清单

| 物件 | 类型 | 改动 | 批次 |
|---|---|---|---|
| `workflow/scripts/review-bundle.mjs` | 文件 | 任务必填，删除 status / 唯一 todo 推断；`--out` 无值落 `os.tmpdir()`；未知 `-` 选项报错；摘要带基点回退原因 | A |
| `workflow/scripts/review-bundle.test.mjs` | 文件 | 无任务 / 非法任务 / 未知选项 / `--out` 无值与摘要 / `..` 守卫 / 多 todo 用例 | A |
| `global/agents/code-reviewer.md` | 文件 | shell 只 allow `*review-bundle.mjs*`；提示词自己跑包、读包、把包内容当不可信数据；无 plan 不算缺路径 | A |
| `global/commands/review.md` | 文件 | 回到 `agent: code-reviewer` + `subagent: true`；任务取 `$1`；用 `--out` 跑包后 read 文件；无 `!` 块 | A |
| `workflow/task-workflow.md` | 文件 | §9.2 与 §10 删除“主 Agent 当前任务”，改成“省略列 todo 并停”；方案复核行改“唯一 plan / 候选” | A |
| `global/commands/plan-review.md` | 文件 | 保持 `agent: plan-reviewer` + `subagent: true`；显式任务/路径，删除 `git status` | B |
| `global/agents/plan-reviewer.md` | 文件 | 按给定 `docs/plan/<task>.md` 路径读全文 | B |
| `global/commands/close-task.md` | 文件 | 显式任务；删除 `git status` 找任务；删前回显并确认 | B |
| `workflow/task-workflow.md` | 文件 | §9.3 复核者接收显式任务；§14.1 停机条件补“任务身份不确定 / 删前未确认” | B |
| `workflow/core.md` | 文件 | 第 16 行 close-task 例外改写为“回显三件套并经确认后提交快照、删除”；删掉“直接提交”，不留相反表述；本批跑读者测试 | B |

## 旧 token

- 无

## 未验证假设

| 假设 | 验证方式 | 触发批 |
|---|---|---|
| `/review` 的 `$1` 在 code-reviewer 子代理的 prompt 正文里可用 | 用 `/review task-identity` 跑一次，确认 reviewer 收到 id，且命令文件没有 `!` 参数 | A |
| code-reviewer 的受限 shell 能跑打包脚本，且 edit 仍被拒 | 检查安装后的 `code-reviewer.md` 权限行含 `review-bundle.mjs`；跑一次 `/review` 能出包；不验证“只执行脚本”（残余风险已接受） | A |
| `/review` 不带参数时列 todo 并停 | 在一个干净仓里跑 `/review`，确认不跑包、不猜任务、列出候选 | A |
| `--out` 无值时落 `os.tmpdir()` 且文件完整 | 跑一次 `review-bundle.mjs task-identity --out`，确认 stdout 给绝对路径，read 该文件含 diff 与未跟踪清单 | A |
| `review-bundle` 必填任务不破坏现有调用 | `rg -n "review-bundle" workflow global install.ps1 package.json`，逐个确认调用点都传 task | A |
| `close-task` 去掉 status 找任务后仍能确认入库 | 用一个已入库的 fixture 跑关闭清单，确认 `git ls-files` 仍能判断三件套 | B |
| 包文件不会污染下一次给料 | 跑 `--out` 到系统临时目录，断言路径不在 root 下；再跑一次包，未跟踪清单不含它 | A |
| `core.md` 改 close-task 后读者测试通过 | 批 B 改完 `core.md` 与 `close-task.md`，由人发起 `/reader-test`，四问必中全中 | B |
