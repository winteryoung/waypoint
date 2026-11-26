# 工作记忆：plan-close

<!-- 工作记忆是 AI 的临时缓存，用来跨 session 保留执行中值得记住的东西。
     只写 Plan 里没有的东西。 -->

## 2026-11-26 方案讨论

- 旧 `global/commands/close-task.md`（`fd7da39` 删除）有完整关闭清单：任务定位顺序、沉淀分类、`git ls-files` 入库校验、删除前确认、`git rm` 后提交；用 `git show fd7da39^:global/commands/close-task.md` 取回。
- 插件当前只有 `/plan-start`。交接用 `ctx.session.prompt`（整段成为可见用户消息）；`ctx.session.synthetic` 是独立消息类型，payload 有 `text` / `description` / `metadata`，可尝试用 `description` 只显示一行，全文仍交给模型。
- 本仓 `docs/` 当前未入库（`git status` 为 `?? docs/`）。历史 `a133cc6` 提交过 plan 状态，`7422a0e` 统一删除。
- 插件没有单测，只有 `scripts/install.test.mjs`；若要测关闭逻辑，需把纯函数从 `index.ts` 拆出。
- `scripts/install.mjs` 的 `listFiles` 已递归，`templates/` 子目录不用改安装脚本；但 `install.test.mjs` 的 `sourceFiles()` / `expectDestMatchesSource()` 假设根目录全是文件，移入子目录后必须改成递归比较。
- 2026-11-26 讨论结论：`## 验收` 判为鸡肋——可执行部分（测试）在编码时自然完成，其余属于 `实现约定`；`/plan-close` 与实现复核都不跑它。本 plan 已删除该节，模板删除列入后续待办。
- 2026-11-26 子代理审查：`session.synthetic` 的 `description` 已核实是界面短标签，`resume: true` 才唤醒模型；`install.mjs` 已递归，`install.test.mjs` 会 `EISDIR`。
- 审查后补充：调用 `/plan-close` 即授权门禁与两次本地提交（写进 `rules.md`）；`待决策`/`后续待办` 逐条处置，可转 backlog；删除前不再确认；激活标记由插件惰性清理。
- 实现坑位：`ctx.storage` 模型不可用；提交 1 必须同时 add plan 与 memory，否则 `git rm` 失败；git 用 `git -C <root>` + `git commit --only`；状态改写要保留 EOL/BOM/冒号样式。
