# Working memory: plan-start-force

## Research

- `/plan-start` 的入口是 `global/workflow/tasks.ts:511-546`：先解析项目根与任务名，再 `isCapturedRound` 判断是否进入重置分支，否则 `ensureDocuments`；之后激活任务并发送交接。
- 重置分支 `resetDocuments`（`tasks.ts:212-259`）用模板重写 plan 与 memory，plan 状态固定为 `PLAN_DISCUSSION_STATUS`（`tasks.ts:54`），baseline 由 `resolveBaseline` 写入当前 HEAD 或 `MISSING_BASELINE`（`tasks.ts:145-147`）。已有测试确认重置可以覆盖未提交与未跟踪的任务文件（`tasks.test.ts:362-415`）。
- `isCapturedRound` 只把 `CLOSE_STATUS`（`Knowledge captured`）判为重置（`tasks.ts:438-442`）；其他状态走 `ensureDocuments`，已有的 plan 只读加载（`tasks.ts:149-205`），无参数时读取活动任务名（`tasks.ts:377-401`）。
- 重置后的交接统一走 `handOffNewRound`（`tasks.ts:478-499`）：写压缩标记、`compactBeforeHandoff`、再以 `delivery: "queue"` 发 synthetic 交接；普通新建/加载路径直接把调用方 delivery 透传且不压缩（`tasks.ts:535-545`）。`/plan-start` 的交接模板是 `global/prompts/plan-start.md`，只要求读文件、报状态、报路径、等待。
- 参数解析的现有风格：`/code` 的手写 token 解析（`global/workflow/commands.ts:85-124`）和单开关解析 `parseSingleFlag`（`commands.ts:126-148`，重复开关计一次）；`/plan-start` 目前把整段文本直接当任务名，不经任何开关解析。
- 任务名允许的字符是 `TASK_ID_PATTERN`（`global/lib/paths.ts:13`），不含空格；因此把参数 token 化不会误伤合法的任务名，但名为 `--force` 的任务会与开关冲突，可用 `docs/plan/--force.md` 这种路径形式消歧。
- 命令描述写在 `global/index.ts:50-57`；设计文档对重置的说明在 `docs/waypoint-design.md:31`；README 的 `/plan-start` 用法在 `README.md:23`。
- 测试面：`global/workflow/tasks.test.ts` 的 plan-start 用例（重置、无参数、未提交、未跟踪、非 git、交接失败），命令注册顺序断言在 `global/index.test.ts:62-78`。
- `docs/waypoint-design.md:31` 明确当前语义：只有 `Knowledge captured` 会被重置成模板，并且重置不需要旧文件已提交或跟踪；没有回滚能力。`--force` 会把这一句扩展为任意状态。
- 重置只改写 `docs/plan/<task>.md` 与 `docs/memory/<task>.md`，不会回退已实现的代码或其他工作区改动；规划期文档里需要把这一点说清楚，避免用户误以为任务回滚。
- `resetDocuments` 在任何写入前先校验模板与 conventions（`tasks.ts:524`、`readStartInputs` `tasks.ts:426-436`），所以强制重写在模板缺失时也不会留下半成品。
- 现有 `handOffNewRound` 在交接失败时清压缩标记并报“文件已重置但交接未发”，该半完成语义对 `--force` 同样适用。

## Decisions

- `--force` 允许省略任务名：与现有无参数行为一致，沿用活动任务；没有活动任务时仍报错。
- 目标 plan 不存在时按普通新建创建模板，不报错。
- 覆盖前不检查未提交改动，`--force` 即确认；与现有 `Knowledge captured` 重置行为一致。
- `docs/waypoint-design.md` 不改；用户只要求在 README 里补充 `--force`。
