# 工作记忆：enhance-plan-template

<!-- 工作记忆是 AI 的临时缓存，用来跨 session 保留执行中值得记住的东西。
     只写 plan 里没有的东西。 -->

## 2026-11-27 背景

- 本任务由 `docs/plan/plan-close.md` 的「后续待办」转入；原任务关闭时该节已清空。
- 模板读取点在 `global/plugins/waypoint/index.ts` 的 `ensureDocuments`：从 `templates/plan.md` 读入后只替换 `<任务名>`、`<task>`、`<当前节点名>`。
- 安装测试 `scripts/install.test.mjs` 只比较文件列表与字节，不断言模板正文；改模板不需要同步测试。
- 全局目录 `~/.config/opencode/plugins/waypoint/templates/plan.md` 需要人手动跑 `scripts/install.mjs` 才会更新；本项目约定不自动写全局配置。
