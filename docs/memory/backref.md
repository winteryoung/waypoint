# 工作记忆：单向引用（backref）

## 状态

- 当前批次：无（A 完成，产出复核通过；B 待开工）
- 已完成：R1–R7 拍板；方案复核通过；批 A 实现 + 两轮返工；读者测试通过；A 产出复核通过（2 建议）
- 下一步：以 todo 为准，这里不重复
- 未决：A 的 reviewer dry-run 假设未跑；5 条文本建议是否并入 B（见「待办」）

## 已核实的事实

- 现状是 V 形，不是环：`core.md` → `task-workflow.md` ← 5 个叶子文件。
- 回指清单（2026-11-25）：`plan-review.md` §9.1/§9.4；`review.md` 裸 §9.4；`close-task.md` 裸 §14.1；`plan-reviewer.md` §9.1/§9.4；`code-reviewer.md` §9.4/§9.5/§11；`reader-test-card.md` §13/§9.4。
- 双写例子：产出复核建议线（§9.2、§15、core.md 第 9 条、reader-test-card Q2）；todo 四区块名（`allowed-sections.mjs`、core.md、§4.1、doc-lint 测试）。
- 本仓无 CI；`package.json` 只有 `test: vitest run`。
- 批 A 终态：`review-contract` 19 行，只放共享输出规则 / 关闭方式 / 读者测试记录；`code-reviewer` 自含不重开决策、接手三问、产出模板；`review-contract` 不反向指 agent。
- 批 A 机械验收（2026-11-25）：`npm test` 94 passed；`precheck` / `plan-lint` / `doc-lint` 全绿；叶子 `task-workflow` / `§` 扫描 0 命中；task-workflow 内部 § 引用无悬空。

## 判据（给下个 session 复述用）

- 目标不是严格树，是「无回边 + 单一 owner」；共享契约可以有多个父节点。
- 只禁回指不搬家，会把叶子掏空或留下双份漂移。
- 规则必须有执行者：no-backref 检查进 doc-lint，否则会被静默忽略。
- 白名单四类：task-workflow 自身、core.md（上游）、reader-test 的被测对象声明、脚本机械读文件。
- 指向 core 仓可接受（本地使用）；不做安装副本自足，避免两份契约。
- 读者测试改成控制层 / 路由测试：被测会话仍只读 core + task-workflow，题目只问门与下家。
- 禁止双写的规则全文只住在 task-workflow 的文档质量一节；core.md 只留半句；AGENTS.md 只登记门禁；执行者是产出复核的接手三问。
- 跨文件引用只到文件级；叶子一律不出现 `§`；task-workflow 内部可以用 `§` 导航。
- `review-contract` 只放两个 reviewer 共用的规则；不重开决策、接手三问、产出模板归 `code-reviewer`；叶子之间不反向指，保持无环。
- 共享文档不要放只有一方用的规则：另一方读不到，还会逼出反向指针。

## 复核记录

- 2026-11-25 方案复核：有条件通过（B1 人审：`plan-review` / `review` 改指并入 A，已确认；B2 自检：目标 2 排除 `core.md`；B3 自检：A 加读者测试门、题库入 plan、Q4 去掉接手三问；B4 自检：doc-lint 描述与目录守卫；B5 人审：R7 收窄到 `§`，已确认）
- 方案复核：通过 2026-11-25（自检收口 3 条、人审收口 2 条，见上一行）
- 2026-11-25 定稿后所有权修正（用户）：不重开决策与接手三问从 `review-contract` 移到 `code-reviewer`，产出模板随三问一起归 code-reviewer；R2 的共享范围收窄，不改批次与验收。
- 2026-11-25 读者测试：通过（四问必中全中；自报疑点 2 条）
- 2026-11-25 批次A 产出复核：通过（2 建议）（基点 HEAD）

## 待办

- 读者测试自报疑点 1：`§6.1`「方案讨论留在对话里」与 `§4.1` / `§7.2`「结论进 memory」措辞易混；可补一句「过程留对话，结论进 memory」。
- 读者测试自报疑点 2：`§11`「看数 + 人判断」没写清判断由谁做；建议 B 改 `§11` 时写成「agent 跑 doc-lint 报数，人看汇报判断」。
- 产出复核建议 1（并入 B）：`task-workflow.md` §12.1 的「复核行见 code-reviewer 的产出模板」不准；改成「复核行格式见本节模板；已做分支取值见 code-reviewer」，并改窄 §9.2 那半句。
- 产出复核建议 2（并入 B）：`AGENTS.md` 门禁的「`workflow/` 里的流程文档」比 §13 的四文件清单宽；改成「触发清单见 `task-workflow.md`」。
- 接手三问（并入 B）：`task-workflow.md` 的「复核：未做」与 §9.2、`core.md` 重复；B 改 §11 时顺手收口。

## 坑

- 节号重排会先打坏常驻的 core.md 指针；批 A 必须同批改完。
- 安装副本靠 `{{CORE}}` 解析；改 `global/` 不重装等于没改。
- 题库一改，旧读者测试记录不可比；记录要标「基线 2026-11-25（改题库）」。
- 文档级指针的代价是读整篇；控制文件要在指针旁写清触发条件，否则等于没指。
- 禁止双写规则自己别双写：全文在 task-workflow 的文档质量一节，core 只留半句，AGENTS.md 只报门。
- doc-lint 在消费仓没有 `global/`；守卫要按 core 仓特征判断（有 `workflow/task-workflow.md` 才查），不能一律退 1。
- 共享文档别放只有一方用的规则：`review-contract` 曾误收 code-review 的两节，导致 code-reviewer 与契约互相指，差点成环。
