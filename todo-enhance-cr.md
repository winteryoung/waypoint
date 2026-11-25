# 精简 code-reviewer 的仓库定制

> 方案：无 plan（阈值未达）
> 记忆：`docs/memory/enhance-cr.md` — 开工前读判据与已核实事实
> 状态：批次 A 完成 / 任务待收尾
> 下一步：`/close-task`

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A 去掉 agent 的 `workflow/`、`global/` 定制与收尾复核概念 | 完成 |

## 任务级验收

- `global/agents/code-reviewer.md` 不再出现 `workflow/`、`global/` 路径，也不再分批次 / 收尾两种模式。
- `收尾复核` 从流程文档、命令与脚本中移除；关闭清单只核对“有没有调用过产出复核”。
- 读者测试记录格式不再带 `扫查` 字段；`task-workflow.md`、`reader-test-card.md`、`review-bundle.mjs` 口径一致。
- `npx vitest run` 退出 0。

## 后续待办

- 无
