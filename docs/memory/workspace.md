# Working memory: workspace

## Research: `/plan-close` 的清空判定

- `global/workflow/close.ts:28` `sectionBody(content, heading)`：按行找 `line.trim() === heading`，到下一个 `#{2,3}` 开头的行或文件末尾结束；节缺失返回 `undefined`。
- `global/workflow/close.ts:44` `isClearedSection(body)`：去掉 `<!-- -->` 注释与空行后，必须恰好一行 `- None`；`undefined`（节缺失）、`- None.`、残留条目都算未清空。
- `global/workflow/close.ts:57` `sectionsCleared(content)`：对 `## Open decisions` 与 `## Follow-ups` 同时调用；`isClearedSection`、`sectionBody` 目前未导出。
- `global/workflow/close.ts:313` 在 `deleteTaskFiles` 里检查，失败返回 `{ ok: false, message }`；`global/workflow/commands.ts` 侧据此抛 `StopError`（见 `close.ts:316` 文案）。
- `--force` 也绕不过此检查：`commands.test.ts:1555` 已有用例。

## Research: `/code` 入口与既有结构

- `global/workflow/commands.ts:417` `codeTask`：先解析参数 → `resolveTaskContext` → `clearAutoReviewMarker` → `ensureReviewBaseline` → 写 auto review 标记 → `runTransitionCommand`（内含 `decide` 状态门、`rewriteStatusAfterReread` 写状态、压缩、handoff）。
- `global/workflow/commands.ts:376` `ensureReviewBaseline` 自己用 `readPlanOrStop` 读 plan，并用 `decideCode(status, skipPlanReview).action !== "continue"` 直接返回；即「门不通过就不动文件」的现有模式。
- `global/workflow/status.ts:296` `decideCode`：`Plan approved` → `Implementing`；`Implementing` 继续；`--skip-plan-review` 时 `Discussing`/`Plan review` 也可 → `Implementing`；其余状态返回 stop 理由。
- `global/host/hooks.ts:50` `extractSection(text, heading)` 以 `## xxx` 分组、遇下一个二级标题截止；与 `close.ts` 的 `sectionBody`（还会被 `###` 截止）语义不同，不能直接替代。
- 提示文案放在 `global/prompts/` 是 `AGENTS.md` 的规则，但错误文案属于代码内例外；新增停写文案写在 `commands.ts` 即可。

## Research: 测试影响面

- `global/workflow/commands.test.ts:66` `codeTask` 的 `planText(status)` 夹具目前**不含** `## Open decisions` 节。若「缺失算未清空」，这些既有用例会全部开始报错，需要给夹具补 `## Open decisions\n\n- None`，并另加未清空用例。
- `global/workflow/close.test.ts:23` `planText(pending, backlog, status)` 已参数化两节内容；迁移判定后保持其行为即可，可加一条对 `sectionCleared` 的直接单测。
- `commands.test.ts:573`/`593` 覆盖 `--skip-plan-review` 从 `Discussing`、`Plan review` 起步；检查应同样生效，需要一个对应拒绝用例。
- `commands.test.ts:350`/`361`/`372` 覆盖状态门先停的用例，用于验证「状态门优先、不报该节问题」。

## 决定与理由（不在 plan 中）

- 只查 `## Open decisions`：`## Follow-ups` 的本义是「本 plan 之外、执行后再谈」，编码阶段未清空是正常状态，若在 `/code` 也要求清空会把正在进行的任务卡死。
- 缺失节也算未清空：用户要求「跟 plan-close 的方式一样」，plan-close 即如此；且模板一定含该节，缺失意味着被人删改。
- 检查放在 `ensureReviewBaseline` 之前：先停就不该补写 `> Review baseline`，否则被拒绝的运行也会改 plan 字节。
