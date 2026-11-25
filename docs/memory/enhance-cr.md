# 工作记忆：enhance-cr

## 状态

- 当前批次：A 完成
- 已完成：A
- 下一步：`/close-task`
- 未决：无

## 已核实的事实

- 改前列号：`global/agents/code-reviewer.md` 第 30 / 33 / 66 行是 `workflow/`、`global/` 定制；`task-workflow.md` §9.2 / §9.4 / §11 / §12.1 / §13 / §14.1、`reader-test-card.md`、`close-task.md`、`review-bundle.mjs` 都有收尾复核或扫查口径。
- `install.ps1` 已重跑：`code-reviewer`、`review`、`close-task` 已复制到 `~/.config/opencode`；`plan-reviewer`、`implementer`、`instructions` 未变。
- `precheck` 对无 plan 任务仍要求 `docs/plan/<task>.md`，本任务验收不拿它当门。
- `review-bundle.mjs` 的测试没有断言模式首行；改文案不影响既有测试。

## 判据

- 人拍板：收尾复核整个删掉，code-reviewer 只做批次复核。
- 人拍板：关闭任务时只核对“有没有调用过产出复核”，不要求特定模式，未做也不阻断关闭。
- 收尾复核删除后，跨文件机械漏改仍由 §11 “改一个被多处引用的词就 grep 一遍”兜；语义矛盾不单独设门。
- 读者测试的 `扫查` 字段随收尾复核一并删除，记录只留四问结论。

## 复核记录

- 2026-11-25 读者测试：通过（四问必中全中）；自报疑点 3 条；基线 2026-11-25（本批记录格式去掉扫查）。

## 读者测试自报疑点

- §1.1 的 todo 触发含“不可逆操作”，§6.1 的 plan 阈值只写“对外契约或数据写入”；单批、只涉不可逆操作时是否必建 plan 未写死。
- §9.2 “单文件小修”建议不做，与必评清单“删代码或删公开导出”可能同时命中，未写优先级。
- §11 的“看数 + 人判断”与 §10 的“跑不跑不由人决定”里的“人”是否同一角色未写死。

## 坑

- 删概念要连记录字段一起删，否则会留下永远写“未做”的死字段。
- 只改 agent 正文、忘了 `review.md` 或 `reader-test-card.md` 的引用，会留下跨文件口径冲突。
