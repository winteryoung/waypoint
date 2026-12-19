# Working memory: work

## Research findings

- `/code` 参数解析在 `global/workflow/commands-args.ts:14` 定义 `CODE_AUTO_REVIEW_FLAG = "--auto-review"`；`:40-67` 的 `parseCodeArguments` 默认 `autoReview = false`、`skipPlanReview = false`，只接受 `--auto-review` 与 `--skip-plan-review`，未知 `--` 参数错误提示列出这两个开关。
- `/code` 主体在 `global/workflow/commands-code.ts:124` 调用解析；`:134-135` 每次先清理上一次的 auto review 标记；`:150-152` 仅在 `parsed.autoReview` 时写标记 `autoReviewKey(sessionID)`；`:158-160` 仅在 `parsed.autoReview` 时追加 `code-auto-review.md`；`:167-171` handoff 失败时若开启则清理标记。
- 标记与提示契约：`global/host/session.ts:18,53-115` 定义 `auto-review/` 前缀、`autoReviewKey`、`clearAutoReviewMarker`、`consumeAutoReviewMarker`（读取后无论匹配与否都清除；读取失败按无标记处理）；`global/host/hooks.ts:345` 在 session 删除时清理标记，`global/host/hooks-cleanup.test.ts:43` 断言该清理。
- 报告处理：`global/host/message-tool.ts:13` 引入旧 `CODE_AUTO_REVIEW_FLAG`，`:119-160` 的 `handleAutoReviewResult` 要求一次性标记，`:134` 的拒绝提示写“只有 `/code --auto-review` 后才接受”；`ok` 复用 `codeReviewHandoff()` 推进到 `Implementation review`，`fail` 只清标记不改状态。
- 开关 re-export 在 `global/workflow/commands.ts:22-24`；`/code` 命令描述在 `global/index.ts:74`，目前未提及自动 review 或 `--no-review`。
- 现有测试涉及旧行为：`global/workflow/commands-code-auto-review.test.ts` 全部围绕 `--auto-review`（含空白、重复、标记写入/失败/清理、组合 `--skip-plan-review`）；`global/workflow/commands-code-handoff.test.ts:36-47` 断言默认无 `waypoint_message`、`stored` 为空，`:48-49` 断言仍清理旧标记，`:67` 也断言清理；`global/host/message-tool-autoreview.test.ts:222,243,314` 与 `global/host/message-tool-routing.test.ts:350` 断言无标记拒绝文案“No auto review was requested”；`global/index.test.ts:85-87` 注释说明完成契约只由旧 flag 注入。
- 文档旧描述：`README.md:26,29` 与 `docs/waypoint-design.md:12,16` 说明 `--auto-review` 可选启用及迁移；`global/prompts/code-auto-review.md` 不含开关名，无需改文案。
- 测试入口为 `npm test`（`package.json:39-41`，`vitest run`）。

## Decision routing

- 用户已明确要求：`/code` 默认即自动 review，去掉 `--auto-review`，增加 `--no-review` 显式屏蔽自动 review。无待决项。
- C1（`/code` 参数与默认行为）— T1 yes：改动外部命令接口、默认行为与错误提示；由用户明确要求决定。T2 no：不改真实用户数据或新增持久化写路径（计划文件写入属任务文档，标记属运行期状态）。T3 no：不改变访问与隐私范围。T4 no：不涉及金额规则。T5 yes：改变已发布命令的默认交互/入口行为，由用户明确要求决定。T6 no：不改变生产数据模型。T7 yes：移除既有 `--auto-review` 开关，推翻旧决定，由用户明确要求决定。T8 no：规则由用户明确给出并已记录于此。
- 无模型默认关闭的决策，不需要 tentative/rollback/reopen/review 注解。
