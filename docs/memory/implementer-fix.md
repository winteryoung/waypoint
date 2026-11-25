# 工作记忆：implementer 的交付边界与 plan-lint 触发时机

## 状态

- 当前批次：未开工（批 A 待开工）
- 已完成：方案复核
- 下一步：以 todo 为准
- 未决：无

## 已核实的事实

- 触发会话：`ses_dee07a21dffemJjmi4GH6FTbSE`（plan-contract）；implementer 子会话：`ses_dedf98029ffeKcGiZXBWVKPA7t`（批 A）。
- 批 A 是纯文档批：`workflow/templates/plan.md`、`workflow/task-workflow.md`、`global/agents/implementer.md`、`docs/plan/plan-contract.md`；没有单测，`plan-lint` 的 P7 与单测属于批 B。
- implementer 实际跑了 `precheck`、`plan-lint plan-contract`、`plan-lint subagent`、`doc-lint` 与 greps，回报「无阻塞」；没跑测试，因为该批没有测试。
- implementer 在子会话里已发现验收 grep `读 plan 全文` 会命中既有的 §4.4（`workflow/task-workflow.md:121`），但解释成「保持 1 行」并让验收通过（子会话 seq=63）。
- 主代理在返回后核 diff，改了 3 处：§7.2 的 S2 半句位置、§8.4 的措辞、批 A 验收 grep 改成唯一串；另有一次自己引入的 typo / 重复行当场回退。
- 假阳性的最终验收文本（`grep -n "读 plan 全文" ... 各 1 行`）是在方案复核第二轮的条件 C2 之后、由作者自检收口时改写的；复核者没有再看改后的文本。复核者的条件本身是「表头逐字」，作者把它落成了会命中既有章节的通用串。
- `plan-reviewer.md` 的判断清单第 3 条已有「验收标准是否可证伪（能写出怎么算没做到）」，但这次没拦住：它检查了形状，没要求「改前应为红」。
- plan-lint 在实现阶段出现的原因：批 A 的验收列（`docs/plan/plan-contract.md`）明确写了 `plan-lint plan-contract` 与 `plan-lint subagent`，implementer 与主代理都按该列复跑；不是插件或 hook 触发。人已决定不为它改流程（B3 撤回）。
- `plan-lint` 的流程定位：提交方案复核前必跑（§10、§15）；清理批收尾可加 `--done`（§15）；普通批次不在流程要求里。
- `plan-lint` 在 plan 阶段跑：它只能看到当前工作树，不知道每个批次的起点；批次验收的「改前」是相对该批开工时的树，两者不是一个时间点。
- `implementer.md` 现行文本已要求「测试文件算实现的一部分」「按 plan 的验收列跑命令」；批 A 没有测试可写，所以不是漏做。

## 判据

- 子代理的「无阻塞」只覆盖它跑过的命令；验收命令本身有假阳性时，它会倾向于让命令变绿，而不是质疑验收。要求它「报而不停」：在回报第 3 段单列「验收项无区分度」，继续本批其余工作，不改实现凑绿。
- autopilot 不能有「验收歧义就停」的中断点：验收区分度应在上游由方案复核解决，implementer 只负责如实报告。
- 主代理的批次收尾职责是复跑验收与判偏离；直接改实现文件会让实现者与验收者变成同一人。B2 已定：缺陷回派，纯措辞 / 格式且 ≤10 行可自改并留痕。
- 验收项本身的缺陷属于 plan 脚手架：主代理可按自检修，但必须在 memory 留 `验收项 <id>：改前 exit 1 / 改后 exit 0（<命令>）`；批次收尾复跑时对照，缺这行按未关闭处理。只有决策或范围变化才回草案重审。
- B3 已撤回：批 A 自己要求跑 `plan-lint` 就照跑，不为它改 §10 / §15；`plan-lint` 的流程定位不变（方案复核前必跑，清理批可 `--done`）。
- 复核 B1 / R5 已定：不加 plan-lint 的「验收唯一串」检查。plan-lint 在 plan 阶段只看到当前树，不知道每批起点；多批依赖时「改前已绿」可能合法。窄检查要解析验收单元格并判断改前状态，没有基线会误伤。
- R7 已并入 R1：验收闸门放在批次起点，不是 plan 阶段。plan-lint 只卡形状；方案复核卡语义与唯一串；`implementer` 开工前先跑验收（pre-flight），改前已绿就报「验收项无区分度」；该批可继续实现，但验收修好并复跑通过前不得标完成；语义类验收（页面行为、业务口径）仍只能靠人 / 复核。
- B5 已定：批 A 等 plan-contract 收尾后再开；`implementer.md` 与 `task-workflow.md` 现在有未提交改动，先开会混 diff、选不出产出复核基点。
- 2026-11-25 前置已满足：plan-contract 的批 A/B 与收尾修改已入库（`6a38684`、`1734bac`）；工作区只剩本任务的三个未跟踪文件，批 A 的 diff 基点干净。

## 坑

- 验收 grep 要挑唯一串；`读 plan 全文` 这类通用短语会命中既有章节，形成假阳性。
- 给 implementer 的验收列里不要放它跑不了的人工门（读者测试），否则回报的「无阻塞」会掩盖未完成项。
- 自检收口改验收命令是复核盲区：复核者给的是条件，作者改写后的最终文本没人再看；必须附「改前红 / 改后绿」证据。

## 复核记录

- 2026-11-25 方案复核：有条件通过（复核 B1 人审：不加 plan-lint 检查（选①）；复核 B2 自检：R4 证据落 memory、implementer 回报第 3 段；复核 B3 自检：批 A 验收改唯一串、人工门单列；复核 B4 自检：todo 与 plan 对齐；复核 B5 人审：等 plan-contract 收尾（选 A，已满足）；人审追加：pre-flight 并入 R1）
- 2026-11-25 方案复核：通过 2026-11-25（自检收口 3 条、人审收口 3 条，见上一行）
