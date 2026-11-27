# 工作记忆：review-cost

## 复盘数据（enh-sediment 4 轮复核，14 条阻塞）

- 轮次：4；阻塞数 5 / 3 / 2 / 4；第 3、4 轮各有 2 条是上一轮修法引入的新矛盾。
- 归类：同一规则多处表述导致不一致 5 条；事实用旧快照或凭记忆 3 条（`docs/backlog.md` 已被用户删除、`install.test.mjs` 路径、`summarizePrompt` 用途）；把用户一句话过度外推、丢掉既有硬约束 3 条（第 1 步砍去向漏「两节清空」、机制定义与 AGENTS.md 跨文件同步冲突、「一处」无单位）；契约没跟上实现思路 3 条。
- 次要诱因：复核中途加需求（`## 实现思路` 精化），plan 在同一轮里持续变形。

## 现状

- `global/plan-start-conventions.md` 的「各节职责」被 `plan-start-conventions.test.ts` 按「反引号标题序列 = 模板标题序列」绑定；`## 文件与角色` 之外可新增小节，不影响该测试。每条职责条目须保留 `` - `## 标题`： `` 前缀。
- `global/plan-review.md` 首行 `# 方案复核` 被 `index.test.ts` 第 140–171 行绑成命令描述，改动正文可以，首行不能动。
- 复核协议的主代理处理段落在 `global/plan-review.md` 末尾，现有「修可自决项 / 写状态行 / 报告」三步，自检清单应插在写状态行之前。
- 第 4 条判据「回退代价」与第 6 条「契约完整」是这次 3 条契约类阻塞的来源；判据 3 现只查「决策是否真实岔路、被否理由是否成立」，不查新增约束有没有决策行。
- 两份文件都靠 `scripts/install.mjs` 整目录镜像到全局插件目录，需用户同意后手动运行。
- 本任务用 `docs/plan/review-cost.md` 与 `docs/memory/review-cost.md`；enh-sediment 的 plan 仍留在 `docs/plan/enh-sediment.md`（状态 `方案复核通过`），不要动它。

## 复核轮次

- 待开始。
