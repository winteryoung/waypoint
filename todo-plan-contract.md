# plan 增加对外契约节

> 方案：`docs/plan/plan-contract.md`（草案）
> 记忆：`docs/memory/plan-contract.md` — 开工前读状态；改模板或 plan-lint 前读字段口径
> 状态：未开工（批次 A 待开工）
> 下一步：按批 A 改模板与 §6.2 / §7.2

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A 模板与正文：新增节、改分流口径 | 待开工 |
| B plan-lint P7 与单测 | 待开工 |

## 任务级验收

- 模板、§6.2、§7.2 对「对外契约」的字段名与取值一致
- `plan-lint` 对缺节、批次悬空、兼容性非法、表形不符各有对应提示，且有单测
- 两个 open plan（subagent、plan-contract）都 0 阻塞
- 读者测试四问全中（改的是 core 仓 `workflow/`）

## 后续待办

- 用一个真实的对外契约批次（API 或 DB 变更）检验这节的填写成本
