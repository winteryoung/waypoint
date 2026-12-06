# Working memory: workspace

## 实现记录

- `global/workflow/status.ts`：`decideCodeReview` 在 `Implementation approved`（`SEDIMENT_STATUS`）下返回 `{ action: "continue", next: "Implementation review" }`；`decideCode` 把原来合并的 `Implementation review` / `Implementation approved` 分支拆开，前者保留「把状态改回 `Implementing`」文案，后者改成「直接小改后用 `/code-review` 重开，否则 `/plan-sediment`」。
- `global/prompts/code-review.md`：`## Incremental review` 增加一条：从 `Implementation approved` 重开算新一轮，不继承上一轮的 blockers 与已读范围，按 baseline 全量重审并重建本轮记录。
- `global/prompts/plan-start-conventions.md`：写入门禁段的实现起点限定为批准前并补重开入口；讨论阶段的启动判定限定为「讨论期间」。
- `global/index.ts`：`/code` 命令描述补重开入口。
- 文档：`docs/waypoint-design.md` 状态表 `Implementation approved` 行、`README.md` 步骤 4 补重开路径。
- 测试：`status.test.ts` 拆开 `decideCode` 文案断言并新增 `decideCodeReview` 重开断言；`commands.test.ts` 新增 `codeTask` 在 `Implementation approved` 的文案断言，`describeReviewCommand` 为 `codeReviewTask` 设 `reentryFrom`，重开测试的压缩顺序按 `fullCompacts` 判定；`plan-start-conventions.test.ts` 补作用域断言。
- 事实校正：plan 写的 `AGENTS.md` 里两处规则实际位于 `global/prompts/plan-start-conventions.md`（由 plan-start 注入的计划约定），已按实际文件实现并同步修正 plan 的 Requirements / Approach / touch points。
- 验证：`npm test` 19 个测试文件全通过；`npx tsc --noEmit -p tsconfig.json` 无输出。
