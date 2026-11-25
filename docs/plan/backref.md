# 方案：单向引用（backref）

> 状态：定稿 2026-11-25
> todo：`todo-backref.md` ｜ 记忆：`docs/memory/backref.md`

## 目标

1. 控制文件与叶子分工能用一句话判：`task-workflow.md` 只写门槛、时机、顺序、指针；输出模板、关闭清单、打包命令、判定口径归叶子。
2. 叶子（`global/agents/*.md`、`global/commands/*.md`、`workflow/` 下除 `task-workflow.md` 与 `core.md` 的流程文档）不再回指 task-workflow；`core.md` 作为上游，只允许文件级指路；除 `task-workflow.md` 自身外，流程文档不出现 `§`。文件级由作者与产出复核守，机械只抓 `§`；共享契约只有一个 owner。
3. 有机械检查能拦住：叶子提到 `task-workflow`、流程文档出现 `§`；本仓退出 0，fixture 退出 1。
4. 读者测试改成控制层 / 路由测试，作为搬家后的门：被测会话仍只读 `core.md` 与 `task-workflow.md`，能说清门在哪、下一步读哪个文件。
5. 禁止双写：同一条事实只写一处，第二处出现时改成指针；粒度不同不算（policy vs procedure），执行者是产出复核的接手三问。

## 非目标

- 不改复核效力：方案复核仍是 plan 定稿的硬前提，产出复核仍由人决定做不做。
- 不改 todo / plan / memory 骨架与 todo 区块、内容迁移规则。
- 不改 `install.ps1` 的安装清单：`review-contract.md` 不安装，仍由 `{{CORE}}` 指过去。
- 不改 `/reader-test` 的调用方式与记录字段：只换题库与评分要点，记录仍是 `读者测试：通过（…）` 一行。
- 不把 `task-workflow.md` 拆成多本小册子：文档级指针的整篇读成本先接受，拆分列入后续待办。
- 不顺手重写 `task-workflow.md` 全文，只做增量搬移与收缩。

## 不可变约束

- 改流程文档后读者测试是门，且由人发起。
- 文档更新用增量编辑，不整篇重写。
- 三个日常命令的对外行为不变：`/plan-review` 仍做方案复核、`/review` 仍出产出复核包、`/close-task` 仍确认后删三件套；本任务只改细则出处。`/reader-test` 的题库按 R5 改，基线重来。
- 不自动提交。

## 决策

| # | 结论 | 理由 | 被否选项及否决理由 | 回退代价 |
|---|---|---|---|---|
| R1 | 目标写成「无回边 + 单一 owner」的 DAG（已拍板 2026-11-25） | 共享评审契约天然有两个父节点，树形做不到 | 严格树：共享契约只能抄两份，必漂移 | 规则措辞回收，改动面小 |
| R2 | 评审契约留 core 仓一份：新建 `workflow/review-contract.md`，两个 reviewer 指它；只放共享输出规则、关闭方式与读者测试记录，不重开决策 / 接手三问 / 产出模板归 `code-reviewer`（用户 2026-11-25 修正）；不做安装副本自足（已拍板 2026-11-25） | 本地使用，指向 core 仓可接受；抽文件才既单向又不重复；共享文档不放只有一方用的规则 | 分别内联共享规则：两份漂移；把 code-review 独有规则塞进共享契约：另一方读不到，且叶子成环；装到 `~/.config`：多一套路径规则，收益为零 | 删文件，段落并回两个 agent |
| R3 | §14.1 关闭清单归 `close-task.md`，§13 判定口径归 `reader-test-card.md`，task-workflow 只留门与触发（已拍板 2026-11-25） | 两处已各自写了一半，收口成本最低 | 保持双写：改一次要动三处 | 恢复原段落，删叶子新增部分 |
| R4 | no-backref 检查放进 `doc-lint.mjs`：扫 `global/agents/*.md`、`global/commands/*.md`、`workflow/*.md`；`task-workflow` 字符串检查排除 task-workflow 自身与 `core.md`（上游允许指流程），`§` 检查只排除 task-workflow 自身；跳过围栏代码块；`backref-ok` 必须同行带理由；core 仓缺 `global/` 退 1，消费仓跳过并打印一行（已拍板 2026-11-25） | 已有 lint 在批次收尾跑，不新增入口；两类违规都能机械判；静默报 0 比报错更危险 | 新脚本：多一个入口与文档；靠人记：无执行者，会被静默忽略 | 删检查与用例 |
| R5 | 读者测试改题库：四问只考控制层与路由，细节题删除；旧记录只作历史（已拍板 2026-11-25） | 细则搬走后，被测会话只读两页纸答不出细节题；总控职责变了，测试目标跟着变 | 扩读集：每加叶子就改测试说明；在总控留摘要：与叶子详细版漂移 | 恢复旧题库与旧评分卡，基线再重来一次 |
| R6 | 禁止双写规则全文放 `task-workflow.md` 的文档质量一节，`core.md` 只留半句常驻；`AGENTS.md` 只登记门禁，不放规则；执行者是产出复核的接手三问（已拍板 2026-11-25） | 规则只该有一个家；语义重复 lint 抓不到，只有接手三问能判 | 写进 AGENTS.md：违反“事实与门禁”定位，且只管本仓；三处各写一遍：规则自己先双写 | 收回半句与门禁行，规则留在原文 |
| R7 | 跨文件引用只到文件级；机械可判的部分收窄为「除 `task-workflow.md` 自身外，流程文档不出现 `§`」；文件级由作者与产出复核守；脚本不在扫描范围，只顺手清掉指向文档的那条注释（已拍板 2026-11-25） | 文件边界稳定，章节是易变的内部结构；读者不用先有一张目录地图；节名词表误报难调 | 章节级指针：看不懂、重排即坏；文件 + 章节名：仍是章节级；加节名词表：噪声大 | 规则回收，指针改回章节级（不推荐） |

> R6 半句样例：`core.md` 的文档行写「同一条事实只写一处，另处写指针。」；全文与粒度说明留 task-workflow。
> R7 改写样例：`core.md` 的「逐字见 §4.1」改成「逐字见 `task-workflow.md` 的 todo 固定头部（四个 `##` 名）」；可 grep 的字段名不算章节名。

## 风险与兜底

| 风险 | 触发条件 | 兜底 |
|---|---|---|
| 文档级指针要求读整篇，关键段可能漏读 | 叶子变长或 task-workflow 继续膨胀 | 指针旁写触发条件与关键词；叶子保持短；task-workflow 拆分进后续待办 |
| 文件改名或拆分打坏文档级指针 | 有人重命名 `review-contract.md` 等叶子 | 文件名视为稳定接口；拆文件同批全局搜旧名改指针 |
| 搬家丢规则（只删没搬） | 删段前没登记新 owner | 先建 owner 段落再删原文，按变更清单逐项核对 |
| 两份评审契约漂移 | 有人把模板又抄进 agent 提示词 | 模板只存 `review-contract.md`；agent 只写「读它」，复核时抽查 |
| 评分卡与 §13 对触发条件双写 | 卡里又列"改哪些文件后跑" | 触发只在 task-workflow 的读者测试一节；卡只写评分与记录 |
| 白名单变成摆设 | `backref-ok` 随意增加 | lint 要求同行带理由 `backref-ok：<理由>`，无理由即红；复核时数条数，超过 3 条按阻塞处理 |

## 批次

| 批 | 目标 | 验收标准（可证伪） | 预估 |
|---|---|---|---|
| A | 搬家 + 文档级指针 + 读者测试题库：评审细则 → review-contract；不重开决策 / 接手三问 → code-reviewer；关闭清单 → close-task；判定与题库 → reader-test-card / `/reader-test`；`plan-review` / `review` 来源段改指；core.md 与叶子去掉 `§` | `rg -n "task-workflow" global/agents global/commands workflow/*.md` 去掉白名单为空；`rg -n "§" global/agents global/commands workflow/*.md` 只命中 task-workflow 自身；`npm test` 退出 0；每个叶子能指出自己 owner 的规则且不含 `task-workflow` / `§`；读者测试通过（人发起、按新题库、四问必中全中） | 约 10 文件 / 230 行 |
| B | 双写规则 + no-backref / `§` 检查 + 门禁：task-workflow 文档质量一节加规则、§10/§11/§15 的 doc-lint 描述改成「度量 + 引用方向」，core.md 加半句，doc-lint 加扫描与守卫，AGENTS.md 登记门禁 | 新增 4 用例（`task-workflow` 命中红 / `§` 命中红 / 带理由 `backref-ok` 绿 / core 仓缺 `global/` 红）；本仓 `doc-lint` 退出 0 且 `core.md` 无 `§`；消费仓 `doc-lint` 跳过引用检查并退出 0；AGENTS.md 门禁行存在；读者测试通过（人发起；B 也改流程文档） | 约 5 文件 / 80 行 |

## 读者测试新题库（A 交付）

- Q1 方案：`docs/plan/<task>.md` 放在哪；四条建 plan 阈值；不建时结论进哪。
- Q2 复核：方案复核何时做、谁发起、什么效力；产出复核何时做、谁发起、可选还是不选；不做时汇报写什么；产出复核能不能重开决策。
- Q3 恢复：新会话接手一个进行中的任务，按什么顺序读哪些文件；哪些是不做的。
- Q4 文档质量：三层分别由谁执行；度量层的判据是什么；接手者这一层什么时候运行；改流程文档后还要跑什么。
- 每题答案必须能在 `core.md` 或 `task-workflow.md` 找到原文；找不到就是题目或文本的缺陷。

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 | 批次 |
|---|---|---|---|---|---|---|
| C1 | 工具·CLI | `/reader-test` 四问考细节（模板、接手三问等） | 四问考控制层与路由；旧记录作历史（基线重来） | core 仓维护者 | 兼容 | A |

## 变更清单

| 物件 | 类型 | 改动 | 批次 |
|---|---|---|---|
| `workflow/task-workflow.md` | 文件 | 收缩评审、关闭、判定细则；文档质量一节加双写规则；§10 表 / §11 / §15 的 doc-lint 描述改成「度量 + 引用方向」；§12.1 复核行指 code-reviewer、读者测试行指 review-contract；目录结构加 `review-contract.md` | A、B |
| `workflow/review-contract.md` | 文件 | 新建：共享输出规则、关闭方式、读者测试记录 | A |
| `workflow/core.md` | 文件 | 去掉章节级指针，只留文件级；加双写半句 | A、B |
| `global/agents/plan-reviewer.md` | 文件 | 规则来源只指 review-contract（文件级），去掉 `§` 回指 | A |
| `global/agents/code-reviewer.md` | 文件 | 不重开决策、接手三问、产出模板自带；共享格式指 review-contract | A |
| `global/commands/close-task.md` | 文件 | 成为关闭清单 owner；裸章节号改成自包含步骤 | A |
| `workflow/reader-test-card.md` | 文件 | 成为判定 owner；不再列触发清单；评分卡删章节列，改文档级；被测对象声明用 `backref-ok` | A |
| `.opencode/commands/reader-test.md` | 文件 | 题库改为控制层 / 路由四问；依据只要求注文件（章节可选） | A |
| `global/commands/plan-review.md` | 文件 | 来源段只指 review-contract | A |
| `global/commands/review.md` | 文件 | 裸「§9.4」改为 review-contract 文件路径 | A |
| `workflow/scripts/doc-lint.mjs` | 文件 | 加 no-backref 与 `§` 扫描；core 仓目录守卫，消费仓跳过 | B |
| `workflow/scripts/doc-lint.test.mjs` | 文件 | 新增命中红 / 标记绿 / 缺目录红四用例 | B |
| `workflow/scripts/allowed-sections.mjs` | 文件 | 注释去掉章节级引用，改成文件级 | B |
| `AGENTS.md` | 文件 | A：读者测试判定指到评分卡；B：登记 no-backref / `§` 门禁；不放规则 | A、B |

## 旧 token

- 无

## 未验证假设

| 假设 | 验证方式 | 触发批 |
|---|---|---|
| 安装后的 agent 副本能通过 `{{CORE}}/workflow/review-contract.md` 读到契约 | 重装后在一个消费仓跑一次 `/review` 冒烟，看 reviewer 是否引用该路径 | B |
| 两个 reviewer 只读各自提示词 + `review-contract.md` 能产出正确格式 | 让两个子代理各自只读这两份写空报告，主代理对照格式 | A |
| 新题库能区分「看懂总控」和「没看懂」 | 由人按新题库跑一次，四问必中；答得含糊（例如指不出下一个文件）记 partial | A、B 收尾 |
| 消费仓的 `doc-lint` 不会因缺 `global/` 误报 | 在一个只有 `AGENTS.md` 与 todo 的临时仓跑一次，应打印「跳过引用检查」并退 0 | B |
