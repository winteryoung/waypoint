# waypoint 工作流设计

> 记录跨任务稳定的设计约束。具体门禁判定与文案以 `global/status.ts`、`global/close.ts`、拆分后的 `global/commands.ts`、`global/tasks.ts`、`global/message-tool.ts`、`global/hooks.ts` 与 `global/prompts/` 为准，本文不复述实现细节。

## 状态与命令

| 状态 | 怎么进入 | 下一步 |
|---|---|---|
| 方案讨论 | `/plan-start` 创建任务 | `/plan-review` |
| 方案复核中 | `/plan-review` 或 `/plan-review --fast` 启动 | 复核通过后由插件按 `plan-review.result` 写回，或重跑 |
| 方案复核通过 | `plan-review.result` 的 `pass` 写入 | `/code` |
| 执行中 | `/code` 启动；`/code --auto-review` 或 `/code --auto-fast-review` 会在编码子代理上报 `ok` 后自动进入实现复核，后者进入快复核 | `/code-review` |
| 实现复核中 | `/code-review` 或 `/code-review --fast` 启动，或自动复核收到 `ok` 上报后由插件推进 | 复核通过后由插件按 `code-review.result` 写回，或重跑 |
| 实现复核通过 | `code-review.result` 的 `pass` 写入 | `/plan-sediment` |
| 知识已沉淀 | 沉淀收尾由提示词写回 | `/plan-close` |

## 交接前压缩

交接前先 `compact(queue)` 再交接，摘要由插件读 `prompts/handoff-summary.md` 拼出、不调模型。`compaction` hook 拿不到 inbox `inputID`，只能靠一次性标记 + 2 分钟 TTL + `ended` / `failed` 清理区分；窗口内若有他处压缩抢先，抢先的那次会拿到固定摘要，我们这次回落默认摘要。

## 工具声明文件

`waypoint_message` 是代理把结构化小结果交给插件处理器、或转发给父会话的通道。

`global/prompts/message-tool-description.md` 是工具描述，`global/message-tool-schema.json` 是 input schema；插件 `setup` 读取两者，填入占位后注册。

