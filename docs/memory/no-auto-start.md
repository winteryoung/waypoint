# 工作记忆：no-auto-start

## 调研：现状

- 门禁只在命令内生效：`/plan-review`、`/code` 等由 `global/status.ts` 的 `decide*` 判定，`global/commands.ts` 的 `runTransitionCommand`（L208-267）推进状态。模型不运行命令就没有任何拦截，`方案讨论` 态下讨论完可直接调用写文件工具改代码，状态仍停在 `方案讨论`。
- 每轮注入的只有 `global/prompts/plan-start-conventions.md`（`global/hooks.ts` 的 `registerContextHook`，L114-155），内容只讲文件角色与各节职责，没有阶段写权限约束。`global/prompts/plan-start.md` 的“报告后等待”只覆盖 `/plan-start` 那一轮。
- `方案复核中` 由 `/plan-review` 写入；`global/prompts/plan-review.md` L57 允许主代理修文档、注释、测试与明显笔误，硬拦截若覆盖该状态会与之冲突。
- 插件可挂 `ctx.tool.hook("execute.before")`，回调抛错即拒绝该次调用（`node_modules/@opencode/plugin/dist/promise/adapter.js` L188-190：“Only execute.before may reject a call; a rejection fails that call alone”）。事件带 tool 名、input、sessionID、agent。
- 子代理绕过：写保护若只看本会话激活标记，主代理可起子代理改代码。`global/hooks.ts` 的 `parentHasActiveMarker`（L161-189）可复用作“祖先有激活标记”判定。

## 决策记录

- 2026-11-29：不引入工具级写保护。理由（用户判定）：模型会直接手改 plan 的状态行再写代码，工具拦不住；此外 bash、子代理也能绕过。被否备选：`execute.before` 拒绝 `方案讨论` 态下写 plan/memory 之外的文件。
- 2026-11-29：只加静态约定，不做每轮按状态注入。用户已知「只加静态约定」的弱点（不指向当前状态），仍选它。被否备选：约定 + context hook 每轮读状态注入一行。
- 2026-11-29：规则范围仅 `方案讨论`。`方案复核中` 不动，保持 `plan-review.md` L57 的修复范围。

## 待核对

- opencode 写文件工具名与 input 字段（`filePath` 等）以当前 opencode 版本为准，本仓库测试未覆盖。
