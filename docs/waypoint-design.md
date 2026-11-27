# waypoint 工作流设计

> 记录跨任务稳定的设计约束。具体门禁判定与文案以 `global/status.ts`、`global/index.ts` 与各提示词为准，本文不复述实现细节。

## 状态与命令

| 状态 | 怎么进入 | 下一步 |
|---|---|---|
| 方案讨论 | `/plan-start` 创建任务 | `/plan-review` |
| 方案复核中 | `/plan-review` 启动 | 复核通过后写回，或重跑 |
| 方案复核通过 | 方案复核通过时由提示词写回 | `/code` |
| 执行中 | `/code` 启动 | `/code-review` |
| 实现复核中 | `/code-review` 启动 | 复核通过后写回，或重跑 |
| 实现复核通过 | 实现复核通过时由提示词写回 | `/plan-sediment` |
| 知识已沉淀 | 沉淀收尾由提示词写回 | `/plan-close` |

