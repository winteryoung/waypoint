# plan-review 的通过标准与关闭方式

> 方案：`docs/plan/plan-review-verification.md`（定稿 2026-11-25）
> 记忆：`docs/memory/plan-review-verification.md` — 复核前读判据；批 A 开工前读已核实的事实
> 状态：批次 A / B 完成；任务级验收 8/8（第 8 条按 §13 止损处置）
> 下一步：可以收尾；跑 `/close-task` 前先确认是否要产出复核

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A 通过标准 + 关闭方式：正文与两份提示词 | 完成 |
| B 落盘自查一句：§6.2 + core 指针 | 完成（读者测试 3 次未清零，止损关闭） |

## 任务级验收

- [x] §9.1 / §9.4 能查到：三类关闭方式的判据（是否改决策表）、各自是否需要再开轮、如何算定稿
- [x] 结论要求一致：每条阻塞/条件都带 `关闭方式：自检 / 人审`；只有"结论不成立"才走打回
- [x] 三处 grep「关闭方式」均命中：`workflow/task-workflow.md`、`global/agents/plan-reviewer.md`、`global/commands/plan-review.md`
- [x] 自举：拿本任务的方案复核当样例，结论能归入三类，且不再默认"修完再跑一轮"
- [x] 自检收口的记录行可分辨：`templates/memory.md` 有示例，`precheck` 对带后缀的样例判通过
- [x] 两处 grep「落盘自查」命中（`workflow/task-workflow.md` §6.2、`workflow/core.md`）；`plan-reviewer.md` 含三问点名
- [x] 白名单外一律人审、满足条件不算改结论，两条口径在 §9.1/§9.4 能查到
- [x] 读者测试：已按 §13 止损处置（3 次，四问必中要点每轮全中；扫查阻塞级 1 / 3 / 2，逐轮同批修；末轮 2 条阻塞的修复未经第 4 次验证）。**原定"阻塞级 0"未达成**

## 后续待办

- 无
