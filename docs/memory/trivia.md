# 工作记忆：trivia

## 调研现状（实施前）

- 范围节调研时是 `global/templates/plan.md:19-23` 的 `- 不做：…` 加 `- 落点：` 子列表；约定用同样的列表语义描述。现已换成两张表（见「实施记录」）。
- `global/plan-conventions.test.ts` 原来只校验模板标题顺序、状态行位置、两节待办是否清空，不校验范围节正文，因此换表格无既有断言冲突，需要新增断言才能钉住形状。
- `global/close.ts:161-166` 的 `sectionsCleared` 只解析 `## 待决策` / `## 后续待办`，与范围节格式无关。
- 取消沉淀调研时：`global/plan-sediment.md` 步骤 2 写「停在这里，保留 plan 与 memory，不提交、不改状态；重跑 `/plan-sediment` 会从 `<status>` 继续」，与 backlog 要求冲突，改动点仅此一处提示词。现已按 R2 改掉。
- 相关门禁：`global/status.ts` 里 `decideSediment` 只认 `实现复核通过`，`decideClose` 只认 `知识已沉淀`；因此 R2 采用「取消即完成沉淀、写 `知识已沉淀`」才能顺接 `/plan-close`。
- `global/plan-sediment.md` 的待办处置（步骤 1）与取消沉淀（步骤 2）是两回事：待办没有明确去向时仍停在步骤 1。
- 测试命令：`npm test`（`vitest run`）。

## 其他

- `docs/backlog.md` 的两条已在 2026-11-27 移入本 plan 的范围，backlog 清空为 `- 无`。
- `docs/backlog.md` 在 HEAD 里还有第三条「记录 plan 的演进」，动手前工作区就已删除（本任务未碰）；是否提交该删除或恢复，需要人决定。
- 本机 shell 没有 `rg`，用内置 grep 工具替代。

## 实施记录

- 模板范围节改成 `**不做**` + `| # | 内容 |`、`**落点**` + `| 路径 | 做什么 |` 两段；用加粗标签而不是 `###` 子标题，避免改变 `templateSections()` 的期望列表。
- 约定「各节职责」的范围条目只写「两段各用一张表」，表头细节由模板承载，约定不复述；测试反向断言约定里不出现表头。
- `plan-conventions.test.ts` 新增 `sectionBody` / `labeledBlock` 辅助函数：「范围节用两张表」按段断言各自表头与分隔行、落点行含 `<路径>` 与 `<做什么>`，并禁止正文出现列表项；另断言约定里有「两段各用一张表」。
- `plan-sediment.md` 步骤 2 的取消分支改成直接进入步骤 3，步骤 3 的报告要求写明「未写入任何沉淀内容」。
- 实施后 `npm test`：5 个文件、67 个测试全部通过（新增 1 条约定断言）。
- 本 plan 自己的 `## 范围` 也换成了新表格式，避免活跃 plan 与模板不一致；其它任务的 plan 未动。
