# Working memory: code-context

## 现状证据（正文行号即当前代码）

- `/code` 的过渡配置写死 `compact: false`：`global/workflow/commands.ts:452-463`。
- `TransitionCommand.compact` 注释为"默认 true，`/code` 与完整实现评审选择关闭"：`global/workflow/commands.ts:224-226`；求值与使用在 `runTransitionCommand`：`global/workflow/commands.ts:307-313`，失败清理标记在 `:328-330`。
- 另一处显式 `compact`：`codeReviewHandoff(fast)` 返回 `compact: fast`：`global/workflow/commands.ts:483-491`；注释称"压缩规则集中在一处"：`:478-482`。
- `/plan-review` 走默认压缩：`global/workflow/commands.ts:346-357`。
- skip 闸门：`decideCode` 在 `skipPlanReview` 且状态为 `Discussing` 或 `Plan review` 时 continue 并写 `Implementing`：`global/workflow/status.ts:288-308`；`Implementing` 直接 continue：`:314`。
- 压缩即"固定摘要"：`global/host/session.ts:195-240`；摘要字段只有 task/status/command/plan/memory/goal：`global/prompts/handoff-summary.md:1-11`。
- plan-review 的重活放在只读 subagent：`global/prompts/plan-review.md:12-14`；评审记录写入 memory：`:23-32`。
- `/plan-sediment` 不压缩（末轮，无需缩小上下文）：`global/workflow/commands.ts:542-557`。
- `/plan-start` 只有 reset/`Knowledge captured` 路径压缩：`global/workflow/tasks.ts:543-552`，`:592-593`。
- README 仅说明 `/fast-compact`：`README.md:42`。

## 测试现状

- `/code` 不压缩的断言：`global/workflow/commands.test.ts:157-182`（`:176-177` 明确写"neither compacts nor writes a compaction marker"）。
- "压缩会失败也照常 handoff"用例（状态 `Plan approved`）：`global/workflow/commands.test.ts:184-200`。
- `Implementing` 重跑不改文件字节：`global/workflow/commands.test.ts:202-211`。
- 完整实现评审不压缩、fast 压缩：`global/host/message-tool.test.ts:363-378`、`:388-405`。
- plan-start reset 压缩、非 reset 不压缩：`global/workflow/tasks.test.ts:230-265`、`:360-372`。

## 判定与取舍

- 只有 `Discussing` 是"从未压缩"的入口：到达 `Plan review` 必然跑过 `/plan-review`，而它在 handoff 前压缩（`status.ts:305` + `plan-review` 默认 compact），所以从 `Plan review` skip 进编码时不必再压。
- `Implementing` 不是流程上的"第二次编码阶段"（瀑布流里编码只发生一次）；但 `decideCode` 明确允许在 `Implementing` 时 continue（`status.ts:314`），且 `decidePlanReview` 的停止提示让用户"Run `/code` to continue"（`status.ts:198-202`），测试也覆盖了该路径（`commands.test.ts:202-211`）。它的用途是继续实现/重新下发指令（例如会话被压缩或 handoff 丢失后），所以不能压：会丢实现进度。
- 拒绝"无条件压缩"：`Plan approved` 进场只剩固定摘要+评审轮，其中含已核实的仓库事实（review record 只记 blockers/scope，`plan-review.md:25-31`），收益小、损失真实；且编码是最长阶段，条件压缩一次即可。
- 拒绝"在 `codeTask` 里读状态算布尔再传入"：`runTransitionCommand` 会再读一次状态，判定与实际状态可能分叉；改为判定函数也顺带让"压缩规则定义在命令配置里"这一约定成立（呼应 `:478-482` 的注释意图）。
