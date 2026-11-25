# 方案：任务身份显式化

> 状态：定稿 2026-11-25
> todo：`todo-task-identity.md` ｜ 记忆：`docs/memory/task-identity.md`

## 目标

1. 三个任务型命令（`/review`、`/plan-review`、`/close-task`）的任务 id 只来自：人给的参数 > 主 Agent 当前任务 > 问人；不再从 `git status` 推断。
2. `review-bundle.mjs` 任务必填，去掉从 status / 唯一 todo 推断；Git 在产出复核里负责 `base..head`、未跟踪清单与状态展示，不负责身份。
3. 复核子代理仍新开，只接收显式任务 id、plan 路径或包文件，不自己推断。

## 非目标

- 不引入 `.opencode/current-task`、`git config` 之类任务指针；主 Agent 已在上下文里，再落一份状态会过期。
- 不改复核者的输出契约与 §9.5 的裁决边界。
- 不改 `reader-test`：它不按任务工作。
- 不改 base 链与 diff 内容算法；只改任务身份来源。

## 不可变约束

- `/review`、`/plan-review` 的命令文件不含 `!` 块：任务 id 只出现在 prompt 正文，主 Agent 校验后用 shell 工具运行脚本或读文件。
- 任务 id 先校验 `^[A-Za-z0-9._-]+$` 再进 shell；plan 路径只接受 `docs/plan/<task>.md`。
- `close-task` 删除前任务必须唯一；任务来自上下文而非显式参数时，删前先回显并确认。
- 复核子代理没有 shell，只读主 Agent 交付的包文件或 plan 路径，不自己推断任务。
- 复核包写到仓外临时文件，避免污染下一次的 `git status` 与未跟踪清单。

## 决策

| # | 结论 | 理由 | 被否选项及否决理由 | 回退代价 |
|---|---|---|---|---|
| R1 | 任务身份按顺序：人给的 `$1` → 主 Agent 当前任务 → 列 `todo-*.md` 问人。Git 不参与 | 主 Agent 本来就知道自己在做哪个任务；显式输入可追溯，猜错代价从“审错”到“删错”不等 | 继续用 `git status`：干净工作区失效，多个任务时猜错；用唯一 todo / 唯一 plan：多任务时直接失效；用任务指针文件：多一份会过期的状态 | 无 |
| R2 | `/review`、`/plan-review` 从 `subagent: true` 改为当前会话执行：主 Agent 定任务、跑包或传路径，再开新的复核子代理 | 子会话看不到主会话上下文，只能靠 Git 补；当前会话有上下文，且复核仍由新子会话完成，不共享执行者上下文 | 保留子会话 + `$1` 进 `!` 块：OpenCode 先展开参数再执行，有注入面；用指针文件：见 R1 | 无 |
| R3 | `review-bundle.mjs` 任务改必填：`review-bundle.mjs <task>`，无任务退出 1 并打印用法；删除 status / 唯一 todo 推断 | 脚本绕过命令直接跑时也不能悄悄审错任务；任务来源只有一个 | 保留推断兜底：正是“候选：（无）”和空 diff 的来源 | 旧无参调用退出 1；命令已始终传任务，手工调用补 stem 即可 |
| R4 | `/plan-review` 不打包：主 Agent 把 `docs/plan/<task>.md` 交给 plan-reviewer，reviewer 自己读全文 | 方案复核对象是整份 plan，路径是唯一需要的东西；打包只是把 `cat` 换成脚本 | 建 plan 打包脚本：候选仍要列出，内容仍是读文件，没有新增判断 | 无 |
| R5 | `/close-task` 显式任务：有 `$1` 用它；没有就用当前任务；删三件套前回显任务名并要求确认 | 删除不可逆，猜错任务会删掉另一任务的脚手架 | 继续用 `git status` + 唯一 todo：已提交/干净时失效，且改动文件不等于要关闭的任务 | 无 |
| R6 | 任务 id 校验 `^[A-Za-z0-9._-]+$`；plan 路径必须落在 `docs/plan/` 且 stem 等于任务 id；校验失败就列候选问人 | 参数会进 shell 或读文件，必须先限定形状；非法值不进入执行 | 信任用户输入：拼错或带分隔符会把路径/命令带偏 | 无 |
| R7 | Git 的职责收窄：产出复核算 `base..head`、列未跟踪文件、展示 status；`close-task` 只用 `git ls-files` 确认入库、用提交动作删除。两者都不再用 `git status` 找任务 | 同一事实只留一个来源；范围判断与身份判断分开 | 让 Git 同时管身份和范围：当前问题的根源 | 无 |
| R8 | `review-bundle.mjs --out <file>`：包全文写仓外临时文件，stdout 只打印摘要（任务 / 范围 / 包路径）；`/review` 把绝对路径交给 code-reviewer，reviewer 先读文件全文 | diff 不进主 Agent 与派单 prompt，避免两倍上下文与污染仓内 status；reviewer 有读权限 | 主 Agent 把包贴进 prompt：与 §8.4“不把 diff 文本塞进 prompt”相斥；写仓内文件：污染下一次未跟踪清单 | 去掉 `--out` 即回到 stdout |

## 风险与兜底

| 风险 | 触发条件 | 兜底 |
|---|---|---|
| 主 Agent 上下文里的“当前任务”已过期 | 会话恢复后切了任务但没重新确认 | 任务来自上下文而非 `$1` 时，`close-task` 删前回显并确认；`review` 跑包前在 stdout 回显任务，并与 todo 头部「下一步」对照，不对就停 |
| 用户参数带 shell 分隔符 | 人输入了非任务 id 的字符 | 先校验 `^[A-Za-z0-9._-]+$`；不合法就列候选，不执行，也不退回 git |
| `$1` 在当前 OpenCode 版本不可用 | 命令参数没有出现在 prompt 正文 | 一律列候选问人，不退回 `git status`；把这条写进命令的兜底句 |
| 包文件写进仓内污染下一次给料 | 临时文件放在仓库根目录 | 固定写到系统临时目录的绝对路径；`--out` 只接受仓外路径，测试断言包路径不在 root 下 |
| 复核者拿不到包内容 | 只传路径却没改 reviewer 提示词 | `code-reviewer.md` 写明“先读 <path> 全文”；派单 prompt 只放路径与规则指针，不贴 diff |
| 当前会话没有 shell 或 subagent 工具 | 命令被不合适的 agent 执行 | 命令 frontmatter 不指定 `agent` / `subagent`；第一步检查工具可用性，不可用就停，不降级去猜 |
| `review-bundle` 必填任务破坏旧调用 | 有人直接跑脚本不传 task | 退出 1 并打印用法；§10 命令表同步，记忆里记一条迁移 |
| 多个 todo / plan 且没有参数 | 人直接回车或上下文不明确 | 列全部候选，问人，不猜 |
| 复核者复用执行者上下文 | 为了省事让主 Agent 自己评审 | 主 Agent 只路由；复核仍由新开的 code-reviewer / plan-reviewer 完成 |

## 批次

| 批 | 目标 | 验收标准（可证伪） | 预估 |
|---|---|---|---|
| A | 产出复核任务显式化：`review-bundle` 任务必填、`/review` 改当前会话编排、同步 §9.2 / §10 | `node workflow/scripts/review-bundle.mjs --root .` 退出 1 且 stdout 含用法；`node workflow/scripts/review-bundle.mjs task-identity --root .` 退出 0；`npx vitest run workflow/scripts/review-bundle.test.mjs` 退出 0；`rg -c -- "--porcelain" workflow/scripts/review-bundle.mjs` 等于 0，`rg -c "无法确定" workflow/scripts/review-bundle.mjs` 等于 0；`rg -c "^agent:" global/commands/review.md` 与 `rg -c "^subagent:"` 都等于 0；`rg -c "code-reviewer"` 与 `rg -c "复核包"` 都大于等于 1；`rg -c "复核包" global/agents/code-reviewer.md` 大于等于 1 | 约 5 文件 / 260 行 |
| B | 方案复核与收尾任务显式化：`/plan-review`、`/close-task` 改显式任务，同步 §9.3 / §10 / §14.1 | `rg -c "git status" global/commands/plan-review.md` 与 `global/commands/close-task.md` 都等于 0；两个文件都含 `任务 id`；`rg -c "回显" global/commands/close-task.md` 大于等于 1；`rg -c "docs/plan/" global/commands/plan-review.md` 大于等于 1；`rg -c "任务身份" workflow/task-workflow.md` 大于等于 1；`npx vitest run` 退出 0；`node workflow/scripts/plan-lint.mjs task-identity --root .` 退出 0 | 约 3 文件 / 130 行 |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 | 批次 |
|---|---|---|---|---|---|---|
| C1 | 工具·CLI | `review-bundle.mjs [task] [--root]`，无 task 时从 status / 唯一 todo 推断 | `review-bundle.mjs <task> [--base] [--head] [--out <file>] [--root]`；无 task 退出 1 并打印用法（迁移：命令始终传 task，手工调用补 todo stem）；带 `--out` 时包写仓外文件，stdout 只给摘要与路径 | `/review`、人工排查 | 破坏 | A |
| C2 | 工具·CLI | `/review`、`/plan-review`、`/close-task` 不带参数，任务从 `git status` 推 | 三个命令都接受可选任务 id：`/review [task]` 等；省略时用主 Agent 当前任务，仍不确定就问人 | 发起命令的人 | 兼容 | A、B |
| C3 | 工具·CLI | `/review`、`/plan-review` 在复核子会话里执行 | 两个命令在当前会话执行路由，命令文件不含 `!` 块；复核仍由新开的子代理完成，子代理只读给定路径 | 发起命令的人 | 兼容 | A、B |

## 变更清单

| 物件 | 类型 | 改动 | 批次 |
|---|---|---|---|
| `workflow/scripts/review-bundle.mjs` | 文件 | 任务必填，删除 status / 唯一 todo 推断；新增 `--out` 写仓外文件 | A |
| `workflow/scripts/review-bundle.test.mjs` | 文件 | 改为无任务退出 1；保留混合状态、基点、未跟踪用例；补 `--out` 摘要与文件首行一致 | A |
| `global/commands/review.md` | 文件 | 当前会话编排：显式任务、跑包到临时文件、把路径交 code-reviewer | A |
| `global/agents/code-reviewer.md` | 文件 | 写明“先读复核包路径全文”，不再假设 diff 已在 prompt | A |
| `global/commands/plan-review.md` | 文件 | 当前会话编排：显式任务/路径、交 plan-reviewer；删除 `git status` | B |
| `global/agents/plan-reviewer.md` | 文件 | 写明按给定 `docs/plan/<task>.md` 路径读全文 | B |
| `global/commands/close-task.md` | 文件 | 显式任务；删除 `git status` 找任务；删前回显并确认 | B |
| `workflow/task-workflow.md` | 文件 | §9.2 输入包任务必填；§10 命令表改成可选任务 id | A |
| `workflow/task-workflow.md` | 文件 | §9.3 复核者接收显式任务；§14.1 停机条件补“任务身份不确定 / 删前未确认” | B |

## 旧 token

- 无

## 未验证假设

| 假设 | 验证方式 | 触发批 |
|---|---|---|
| `$1` 在 prompt 正文里可用，且不会进入 shell 块 | 用 `/review task-identity` 和 `/plan-review task-identity` 各跑一次，确认主 Agent 收到 id 且命令文件没有 `!` 参数；若无 `$1`，一律问人，不退回 git | A、B |
| 当前会话的 agent 有 shell 与 subagent 工具 | 检查 `opencode.json` 的权限与 agent 配置；跑一次 `/review` 路由 | A |
| 主 Agent 在正常使用时知道当前任务 | 连续做一批后直接 `/review`，不传参数，确认 stdout 回显的任务正确 | A |
| `review-bundle` 必填任务不破坏现有调用 | `rg -n "review-bundle" workflow global install.ps1 package.json`，逐个确认调用点都传 task | A |
| `close-task` 去掉 status 找任务后仍能确认入库 | 用一个已入库的 fixture 跑关闭清单，确认 `git ls-files` 仍能判断三件套 | B |
| 包文件不会污染下一次给料 | 跑 `--out` 到系统临时目录，断言路径不在 root 下；再跑一次包，未跟踪清单不含它 | A |
| code-reviewer 能读到包文件 | 派单 prompt 只给绝对路径；reviewer 用 read 工具读全文并答三问 | A |
