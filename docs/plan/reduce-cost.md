# 方案：reduce-cost

> 记忆：`docs/memory/reduce-cost.md`

> 工作流状态：知识已沉淀

## 目标

把工作流的模型 token 成本降下来：四个交接点之后主会话只从摘要继续，复核从 diff 或 plan 结构出发、不再无差别整文件重读。

## 待决策

- 无

## 实现思路

总览：四个交接点压缩主会话历史，复核按 diff 定点读并增量重跑。

- 主会话上下文：压缩放在 `runTransitionCommand` 与 `sedimentTask` 两个共用路径，覆盖四个命令与编码子代理 ok 后的自动复核；压缩与交接都用 `delivery: "queue"`，压缩在前。摘要由插件按任务、状态、触发命令、plan/memory 路径与 plan 的「目标」「待决策」拼出。一次性标记记 `{ task, command, createdAt }`：`compaction` hook 只在标记存在且未过期时写 `result` 并在 `finally` 删除；过期、摘要抛错、压缩失败或结束（`session.compaction.failed` / `ended`）、命令抛错、`session.deleted` 都清标记并回落默认摘要。hook 事件里没有 `inputID`，无法按 inbox 项精确关联，残余风险写进契约。
- 复核读取：`code-review.md` 从 diff 出发，改动涉及的文件超过 300 行时按符号取行区间，不整读；`plan-review.md` 整读 plan 与 memory（它们是复核对象），其余只读落点表点名或判据直接指向的文件，同一文件跨轮不重复整读。
- 复核回合：主代理在 memory 的复核记录里写轮次、结论、阻塞项、本轮修复涉及的文件与已复核范围，重跑时把这五项注入子代理提示词，只复核阻塞项与修复涉及的文件；字段与写入职责只在 `plan-review.md` 定义，`code-review.md` 引用。实现复核首轮从 `git diff` 取范围；两轮之间没有提交边界，重跑不承诺「精确新增 diff」，方案复核以「上一轮阻塞项 + 被复核文件清单」为基线。

## 范围

**不做**

| # | 内容 |
|---|---|
| 1 | 不换模型、不做模型分级 |
| 2 | 不改编码子代理的读取方式 |
| 3 | 不跨任务复用复核产物 |
| 4 | 不改 `read` / `grep` 工具实现 |

**落点**

| 路径 | 做什么 |
|---|---|
| `global/index.ts` | 交接前的历史压缩与一次性标记、`compaction` hook |
| `global/plan-review.md` | 读取纪律、增量复核 |
| `global/code-review.md` | 读取纪律、增量复核 |
| `global/index.test.ts` | 断言：`compact` 与交接的调用参数及先后、标记命中写 `result` / 未命中不写、标记过期与 `compaction.ended` / `failed` 清标记、手动压缩不被覆盖、摘要含状态与目标、`sedimentTask` 与自动复核入口的压缩、交接 delivery、两份提示词的读取纪律 |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | 四个交接命令只改状态行并下发提示词，投递方式透传 `input.delivery` | 交接前先压缩会话历史；压缩与交接都固定 `queue`、压缩在前（`/plan-start` 不压缩，仍透传）；原始消息仍保留。残余风险：入队到该次压缩结束之间若有他处压缩抢先，会拿到固定摘要（其余情况未命中即回落默认摘要）。回退为 revert 插件代码后开新会话 | 工作流使用者 | 兼容（状态语义不变；交接投递由透传改为 queue） |

## 后续待办

- 无
