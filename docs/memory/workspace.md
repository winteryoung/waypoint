# Working memory: workspace

## Research

- `global/status.ts:114-129`：`decidePlanReview` 当前对 `Plan approved` 返回 stop，理由指向 `/code`；`status.ts:107-113` 的注释同样写着该状态会停下。
- `global/commands.ts:298-309`：`planReviewTask` 直接把 `decidePlanReview` 交给 `runTransitionCommand`；`commands.ts:254-264` 在交接前按 `decision.next` 写状态。
- `global/message-tool.ts:269-285`：`fail` 只允许在 reviewing 状态上报，`pass` 只允许从 reviewing 写到 passed，已在 passed 时幂等；因此重审期间必须是 `Plan review`。
- `global/status.test.ts:186-193`：现有测试断言 `Plan approved` 时 stop 并指向 `/code`，需要随门禁一起更新。
- `global/index.test.ts:1980-1992`：计划评审命令测试的入口状态是 `Discussing`；`2472-2489` 覆盖从 `Plan review` 通过后写 `Plan approved`。
- `README.md:40` 命令表写 `/plan-review` 的入口是 `Discussing`；`README.md:53-54` 状态表写 `Plan approved` 的下一步是 `/code`。
- `docs/waypoint-design.md:9-14`：状态表也描述各状态的起点与下一步。
- `global/prompts/plan-review-common.md:18` 已声明在 `Plan approved` 重复上报 `pass` 是幂等的；提示词不需要为新入口改文案。

## Decisions

- 重审开始时把 `Plan approved` 写回 `Plan review`：这样评审期间的“进行中”语义与现有提示词一致，`fail` 写回合法，且 `/code` 不会在评审期间被放行。
- 拒绝“重审期间保持 `Plan approved`”的方案：`fail` 只能在 reviewing 状态上报，保持 approved 会迫使 `message-tool` 额外放宽规则，并让 `/code` 在评审期间仍可启动。
