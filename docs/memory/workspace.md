# Working memory: workspace

## Research: 编码子代理的机制位置

- `/code` 让主代理起子代理的唯一位置是提示词 `global/prompts/code.md:8`；插件本身不起子代理，只做状态门禁与交接。
- 自动复核的触发器耦合在子代理上：`global/message-tool.ts:59-87` 的 `resolveAutoReviewTarget` 用 `callerParentID` 由子会话反查主会话；`ok` 复用实现复核门禁把主会话推进到 Implementation review（`message-tool.ts:119-162`）。
- 两个 flag 与 marker 在 `global/commands.ts:330-364`；fast 走 `code-review-fast.md`，否则 `code-review.md`（`message-tool.ts:148`）。
- 每次 `/code` 都先压缩主会话再交接：`global/commands.ts:266-267` → `compactBeforeHandoff`。
- 主代理本来就会直接写码：`global/prompts/review-conclusion-common.md:18`（fail 后主代理修 blocker、重跑测试、可自判 pass）。
- 复核独立性不取决于谁写的码：全量复核另起只读子代理（`code-review.md:12`），fast 复核已不起子代理（`code-review-fast.md:8`）。
- 设计上压缩后靠 plan + memory 恢复，恢复面已具备：`docs/waypoint-design.md:17-23`。
- 代码面改动半径：`index.test.ts` 中 `auto-review` 相关断言集中在 1576-1683 与 2086-2488。
- 文档面需同步：`README.md:41,55,74`、`docs/waypoint-design.md:12-13`。
