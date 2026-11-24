# plan-review 的通过标准与关闭方式

> 方案：`docs/plan/plan-review-verification.md`（定稿 2026-11-25）
> 记忆：`docs/memory/plan-review-verification.md` — 复核前读判据；批 A 开工前读已核实的事实
> 状态：未开工（方案定稿）
> 下一步：开批 A：§9.1/§9.4 收口口径 + 记录格式 + 两份提示词（约 4 文件 / 约 80 行）

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A 通过标准 + 关闭方式：正文与两份提示词 | 待开工 |
| B 落盘三问：§6.2 + plan 模板 + core 指针 | 待开工 |

## 任务级验收

- [ ] §9.1 / §9.4 能查到：三类关闭方式的判据（是否改决策表）、各自是否需要再开轮、如何算定稿
- [ ] 结论要求一致：每条阻塞/条件都带 `关闭方式：自检 / 人审`；只有"结论不成立"才走打回
- [ ] 三处 grep「关闭方式」均命中：`workflow/task-workflow.md`、`global/agents/plan-reviewer.md`、`global/commands/plan-review.md`
- [ ] 自举：拿本任务的方案复核当样例，结论能归入三类，且不再默认"修完再跑一轮"
- [ ] 自检收口的记录行可分辨：`templates/memory.md` 有示例，`precheck` 对带后缀的样例判通过
- [ ] 两处 grep「落盘自查」命中（`workflow/task-workflow.md` §6.2、`workflow/core.md`）；`plan-reviewer.md` 含三问点名
- [ ] 白名单外一律人审、满足条件不算改结论，两条口径在 §9.1/§9.4 能查到
- [ ] 读者测试通过（各问必中要点全中，阻塞级 0）——本批改流程文档，§13 是门

## 后续待办

- 无
