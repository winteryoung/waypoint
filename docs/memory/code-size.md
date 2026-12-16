# Working memory: code-size

## Current state

- `global/prompts/function-size.md` 只有函数阈值（约 60 行、嵌套 3 层、7 个局部变量），无文件规则。
- `global/workflow/commands.ts:494-495` 在 `/code` 追加 `function-size.md`（自动审查时再加 `code-auto-review.md`）；`commands.ts:528` 在完整 `/code-review` 追加 `function-size.md`；快速审查 `commands.ts:525-526` 只追加 `review-conclusion-common.md` 与 `code-review-common.md`，不追加尺寸规则。
- `global/prompts/code-review.md:55` 第 12 条含文件软阈值（约 400 非空行），但措辞只是「触发同样的检查」，并允许不拆时给理由；第 44 行第 1 条把无关重构/顺手改动判为 Scope creep，两者会打架。
- `global/prompts/code-review-fast.md` 只查 F1–F3，第 30 行明确不查第 12 条。
- `global/prompts/code.md:10` 只要求函数自检，未要求文件大小自检。

## Measured sizes (non-blank lines, git-tracked, current worktree)

- `global/host/idle-loop.ts` 870
- `global/workflow/commands.ts` 788
- `global/workflow/close.ts` 603
- `global/workflow/tasks.ts` 543
- `global/workflow/commands.test.ts` 1548
- `global/host/idle-loop.test.ts` 829
- `global/host/message-tool.test.ts` 658
- `global/host/hooks.test.ts` 535
- `global/workflow/tasks.test.ts` 523
- `global/workflow/close.test.ts` 482
