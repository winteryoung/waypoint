# 单向引用（backref）

> 方案：`docs/plan/backref.md`（定稿 2026-11-25）
> 记忆：`docs/memory/backref.md` — 定稿前读「判据」；每批开工前读「状态」
> 状态：批次 A 完成（读者测试 + 产出复核通过）；B 待开工
> 下一步：确认 dry-run 与 5 条文本建议并入 B → 开 B

## 待决策

- A 的 reviewer dry-run 假设没跑：现在补跑，还是移到 B 收尾？（倾向移 B，B 还会改文档）
- 5 条文本建议（2 读者测试疑点 + 2 产出复核建议 + 1 接手三问重复）并入 B？（倾向是；B 本来就改这些文件）

## 批次

| 批 | 状态 |
|---|---|
| A 搬家 + 文档级指针 + 读者测试题库 | 完成（读者测试 + 产出复核通过） |
| B 双写规则 + no-backref / `§` 检查 + 门禁 | 待开工 |

## 任务级验收

- 叶子（`global/agents`、`global/commands`、`workflow` 下除 task-workflow / core）不含 `task-workflow` 回指、不含 `§`
- no-backref / `§` 检查退出 0；违规 fixture 退出 1
- `npm test` 退出 0；本仓 `doc-lint` 退出 0；消费仓 `doc-lint` 跳过引用检查且不误报
- 各批验收通过（含 A / B 的读者测试记录；四问必中全中）

## 后续待办

- 把 `task-workflow.md` 拆成流程总控 / 复核 / 收尾几本小册子，降低文档级指针的整篇读成本（下一轮再议）
