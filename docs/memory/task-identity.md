# 工作记忆：task-identity

## 状态

- 当前批次：A 完成 / B 完成
- 已完成：A / B
- 下一步：跑任务级验收并 `/close-task`

## 判据

- 任务 id 是显式输入：人给的参数；`/close-task` 可退到当前任务，其余命令无参就列候选并停。Git 不参与身份判断。
- Git 在产出复核里负责 `base..head`、未跟踪清单与 status 展示；在 `close-task` 里只负责入库检查与提交，不负责找任务。

## 已核实的事实

- 2026-11-25 实测：仓库干净、有两个 todo 时，`review-bundle.mjs` 输出“任务：无法确定 / 候选：（无）”并退出 1。
- 2026-11-25 实测：已提交、工作区干净、无基点时，脚本从 HEAD 起算，diff 为空，给出假阴性。
- 2026-11-25 实测：基点失效时脚本静默回退 HEAD，同样给空 diff。
- `global/commands/plan-review.md` 仍是 `subagent: true`（批 B 改）；`review.md` 批 A 一度改为主会话路由，最终改为 `agent: code-reviewer` + `subagent: true`，由 reviewer 自己跑包；不新增 orchestrator。`close-task.md` 是 `subagent: false`，在主会话，但仍用 `git status` 找任务；猜错会删错三件套。

## 复核记录

- 2026-11-25 方案复核：有条件通过（B1 自检：命令删 `!` 块、任务只走 prompt 正文；B2 自检：`--out` 写仓外临时文件、code-reviewer 读路径；B3 自检：验收加区分度 grep；S1 自检：Git 职责改为范围 + 未跟踪 + status；S2 自检：无 `$1` 一律问人）
- 2026-11-25 S2 的“install.ps1 不存在”经 `Test-Path` 核对为误判（文件存在）；验证命令保留 `install.ps1`，另加 `package.json`。
- 2026-11-25 方案复核：通过 2026-11-25（自检收口 3 条、人审收口 0 条，见上一行）
- 2026-11-25 批 A 偏差收口：C1 去掉 `--base` / `--head`（本任务不改 base 链与 diff 算法），只保留 `--out`；实现与测试未涉及范围参数。
- 2026-11-25 读者测试：通过（四问必中全中）｜ 扫查：未做
- 2026-11-25 自报疑点 2 条：Q1 §1.1「涉及文件 ≥3 个」与 §6.1 建 plan 阈值的关系；Q4 问行数上限（§11 明确不设死预算）。只作线索，未整改。
- 2026-11-25 批次A 产出复核：打回（1 阻塞）（基点 HEAD）
- 2026-11-25 打回修复：`review.md` 派单补 `todo-<task>.md` 与 `AGENTS.md`；`code-reviewer.md` 输入枚举补 todo；`--out` 仓内守卫改为 `rel === ".."` 或 `..${sep}`；重复测试改为“多 todo 仍只输出给定任务”。测试 90 passed。
- 2026-11-25 复核疑问 5 自检：S2 的「无 `$1` 一律问人」只指 `$1` 展开失效；新的 R1 下 `/review` 无参数直接列 todo 并停。
- 2026-11-25 回草案：R2/C3 从“主会话路由”改为 `review-orchestrator` 子代理；子代理没有主会话上下文，`/review` 无参数改为列 todo 并停。方案待重审。
- 2026-11-25 回草案二：用户选“reviewer 自己跑包”，删除 `review-orchestrator` 与新 agent 安装项；`/review` 回到 `agent: code-reviewer` + `subagent: true`，给 reviewer 受限 shell 跑 `review-bundle.mjs`；`--out` 改为可选，默认 stdout。方案待重审。
- 2026-11-25 方案复核：有条件通过（R9 人审：接受 reviewer shell 子串匹配的残余风险；R5 人审：保留删前确认，`core.md` 进批 B 并跑读者测试；C1 自检：验收串换“无法确定”；C2 自检：`--out` 无值边界；C3 自检：`core.md` 改写“直接”句；S1/S2 自检：约束收缩、R9 措辞）
- 2026-11-25 方案复核：通过 2026-11-25（自检收口 3 条、人审收口 2 条，见上一行）
- 2026-11-25 批 A 实现（按定稿）：`review-bundle` 任务必填 / `--out` 无值落 `os.tmpdir()` / 未知 `-` 选项报错 / 摘要带基点回退；`code-reviewer` shell allow `*review-bundle.mjs*`，提示词自己跑包并 read 文件；`review.md` 回 `agent: code-reviewer` + `subagent: true`，任务取 `$1`；§9.2/§10 去掉“主 Agent 当前任务”。测试 94 passed，install 已同步。
- 2026-11-25 实现偏差修正：implementer 原写“命令的第一个参数”，已改回 `$1`，避免无 placeholder 时参数被追加到 prompt 末尾、身份解析不确定。
- 2026-11-25 读者测试：通过（四问必中全中）｜ 扫查：未做
- 2026-11-25 自报疑点 2 条：Q1 §1.1 启用阈值与 §6.1 建 plan 阈值对“不可逆操作”的口径；Q4 §11「缺一层就会漂移」与「不是每批都必须三层」的张力。只作线索，未整改。
- 2026-11-25 批次A 产出复核：通过（0 阻塞）（基点 HEAD）。建议 2 条同批修：包末首行改为 §9.4 固定字段；`code-reviewer.md` “这三节”改“这几节”。
- 2026-11-25 批 A 已提交 `d3cbbe4`；开批 B。
- 2026-11-25 批 B 实现：`/plan-review` 显式任务/路径、去掉 `git status`；`plan-reviewer` 按给定路径读全文；`/close-task` 显式任务 + 删前回显确认；`core.md` close-task 例外改写；§9.3/§14.1 补显式任务与停机条件。测试 94 passed，install 已同步。待读者测试。
- 2026-11-25 读者测试：通过（四问必中全中）｜ 扫查：未做
- 2026-11-25 自报疑点 4 条：Q1 core 仓自身骨架位置；Q2 §9.1 表格未提“不适用”；Q3 core.md 缺“有歧义先问”；Q4 §11 三层缺位口径。只作线索，未整改。
- 2026-11-25 批B 复核（review-effort A/B 测试）：打回（1 阻塞：close-task 先提交快照后确认，与 core/R5 顺序相反）。
- 2026-11-25 批B 打回修复：`close-task` 改成先回显确认，再确认入库/提交快照；`plan-review` 去掉“派单”口吻；memory 判据补“当前任务只对 close-task”。

## 坑

- 不要把任务 id 放进 `!` shell 块：OpenCode 先展开参数再执行，会有注入面。
- 不要把“最近改过的 todo/plan”当成“当前任务”；工作区干净时它什么也看不到。
- 改完 `global/commands` / `global/agents` 后必须重跑 `install.ps1`：`~/.config/opencode` 是副本，不是联接。2026-11-25 首次 `/review` 失败就是安装目录仍是旧命令，跑包缺 task；reviewer 按约定列候选并停，没有猜。
- `code-reviewer` 的 shell 是按命令文本子串匹配，`*review-bundle.mjs*` 挡不住 `node -e ... review-bundle.mjs`；残余风险已由人接受，提示词要求把包内容当数据。
- `/review` 的 `--out` 默认走 stdout 可能被 shell 截断；改用 `--out` 无值落 `os.tmpdir()`，reviewer 用 read 分页读。
