# 工作记忆：fast-plan-review

## 现状（调研结论）

- `global-prompts` 已完成并关闭（提交 `1f87c99`，迁移在 `b64f7a2`）：提示词已在 `global/prompts/`，`global/index.ts` 已按职责拆分；`docs/plan/global-prompts.md` 不存在。本任务直接按现有布局实施，无前置任务。
- `/plan-review`：`global/commands.ts` 的 `planReviewTask` 先 `rejectTaskArgument`，再 `runTransitionCommand`，`promptFile: "plan-review.md"`；`readPrompt` 统一拼 `prompts/` 前缀（`global/plugin-files.ts`）。
- `/code-review`：`codeReviewTask` 先 `rejectTaskArgument`，再 `runTransitionCommand`，`promptFile: "code-review.md"`；门禁为 `decideCodeReview`，从 `执行中` 推进到 `实现复核中`。
- `/code`：`codeTask` 用 `parseCodeArguments` 只认 `--auto-review`，通过 `appendPromptFile: "code-auto-review.md"` 在编码提示词后追加完成契约；未知 `--` 参数报错，多余文本报「不接受任务参数」。
- 自动复核链路：编码子代理按契约调用 `waypoint_message` 的 `auto-review.result`，payload 为 `{status:"ok"|"fail", task}`；`global/message-tool.ts` 的 `handleAutoReviewResult` 从子会话取父会话与激活任务，`ok` 时复用 `runTransitionCommand` 以 `code-review.md` + `decideCodeReview` 推进，`fail` 不改状态。
- 会话存储：`global/session.ts` 有 `active/` 与 `compaction/` 两套 key；`global/hooks.ts` 的 `startMarkerCleanupWatch` 在 `session.deleted` 清理 active 与 compaction，在压缩结束/失败清理 compaction。新增标记应沿用这套生命周期。
- 压缩：`compactBeforeHandoff` 每次交接前 `ctx.session.compact({delivery:"queue"})`；摘要由插件拼字符串、不调模型。fast 保持压缩。
- 规范：本任务不改 `AGENTS.md`（用户决定），命令开关的说明只留在代码与提示词；`AGENTS.md:25-27` 已写「模型可见提示词放 `global/prompts/`」。`docs/waypoint-design.md:10` 未写 `/plan-review --fast`，第 12-13 行已写 `/code --auto-review`。
- 提示词规模：`global/prompts/plan-review.md` 65 行；`global/prompts/code-review.md` 76 行，含取改动范围、读取纪律、增量复核、14 条实现复核判据、输出、主代理处理。
- 测试绑定点：`global/index.test.ts` 绑定命令注册名与顺序；`plan-review` 的 description 等于 `prompts/plan-review.md` 首行；`describeReviewCommand` 的「拒绝任务参数」用例传入普通文本，仍会被新解析拒绝，不需改，只需新增 fast 用例；`startMarkerCleanupWatch` 的删除列表与顺序有精确断言，新增 key 要同步。
- 安装：`scripts/install.mjs` 整目录镜像；`scripts/install.test.mjs` 用源目录递归比对，新增两个 `prompts/*-fast.md` 不用改安装脚本或测试。

## 被否与理由

- D1 另开 `fast-code-review` 任务：被否。方案复核与实现复核的 fast 形态同源，合并成一个任务评审与实现更省交接。
- D2 只加自动入口或只加手动入口：被否。自动复核失败后需要手动重跑快复核，两个入口共用同一提示词，缺一不可。
- D3 实现复核 fast 仍起子代理：被否。省 token 的大头是子代理整轮重复读 diff 与代码；只精简读取范围省得有限。
- D4 两个自动开关同时出现时 fast 优先或完整优先：被否。CLI 语义有歧义，改为直接报错，要求二选一。
- 核心 + 扩展：被否。fast 在证据范围、检查深度、停止条件、修复策略与输出上都不同；核心/扩展无法细致表达这些差异，还会让完整版背上 fast 的限定。
- 一个 common 文件放两节：被否。两份 common 分开更好读好查；通用句各写一次，用测试绑定避免漂移。
- 用新 `waypoint_message` topic 传递 fast 模式：被否。会扩大工具描述与 topic 契约；改为会话存储里的临时标记，topic 与 payload 不变。
- 把 fast 模式写进 active 标记：被否。`/code` 改写任务身份标记有并发覆盖风险；另用独立 key，并由会话删除统一清理。
- fast 提示词复制完整版判据与收尾规则：被否。`AGENTS.md` 单一事实源要求同一规则只在一处定义，其余位置引用；测试绑定引用关系与「不复制判据正文」。
- 提示词采用「追加」而非「替换」：被否。完整协议写死「起子代理」，与 fast 冲突；fast 时整份替换，fast 自包含检查表，只引用自己的 common。
- 保留并同步 `global/index.ts` 头部注释：被否。注释复述命令与 hook 行为，与代码/提示词/设计文档重复，按 SSOT 直接删除。

## 决定（已写入 plan）

- 新需求并入当前任务，任务 id 保留 `fast-plan-review`。
- `/plan-review --fast`、`/code-review --fast` 都支持；`/code --auto-fast-review` 自动进入实现复核 fast。
- 两个 fast 模式都不启子代理、单轮、不写复核记录；fast 与完整各维护独立检查表，不做核心/扩展嵌套。
- plan fast 自包含检查表 F1 目标/范围、F2 逻辑可执行、F3 规范/契约（标号只对应完整判据 1/2/4/5），不查 3/6；读 plan、memory 与规范文本（项目内的 `AGENTS.md`、已注入的 plan 约定、仓库内已有的设计文档），禁止读实现源码、跑命令、搜索；直接修 plan 可自决项，只复查改动段。
- code fast 自包含检查表 F1 范围/契约、F2 diff 局部正确性、F3 测试覆盖（标号只对应完整判据 1/2/3/5/11），不查 4、6-10、12-14；读 `git diff`、未跟踪新文件、plan 的范围/契约、memory，禁止读未改动实现源码、追调用链、全仓搜索；直接修可自决项，只跑相关测试，不跑全量。
- 共享收尾拆两个文件：`plan-review-common.md` 与 `code-review-common.md`，只放状态值、topic/payload、上报模板、不手改状态行、不 git；报告格式与 pass/fail 判定留在各提示词。插件在交接时把对应 common 追加到完整版或 fast 提示词。
- `--auto-fast-review` 隐含自动复核；与 `--auto-review` 同时出现报错；重复同一开关按一次处理。
- 自动快复核用独立临时标记：key 形如 `auto-fast/<父会话>`，值至少含 `task`；`/code` 非 fast 时清理旧标记，fast 时写入；`auto-review.result` 的 `ok` 读取后选择 `code-review-fast.md` 并删除；`fail`、下一次 `/code`、会话删除都清理。
- 标记读取失败按完整复核处理；标记写入失败则停止 `/code` 交接，避免用户以为会走 fast。
- 保持交接前压缩；不新增状态值、topic 或 payload 字段。
- fast 的验收按结构约束：不启子代理、单轮、禁止事实核验、检查项固定 F1-F3，不设耗时或 token 量化阈值。
- `global/index.ts` 头部 25-71 行注释块删除，不在本次同步更新；命令与 hook 语义以代码、prompts 与 `docs/waypoint-design.md` 为准。

## 实现细节备注

- 参数解析：`/plan-review`、`/code-review` 用单开关解析，只认 `--fast`；`/code` 用双开关解析，认 `--auto-review`、`--auto-fast-review`，两者同时出现报错，未知 `--` 参数报错并列全支持项；重复同一开关不报错。
- `/code` 在设置标记前先解析目标（可复用 `resolveTaskContext` 并把 `target` 传给 `runTransitionCommand`，避免重复读）；`runTransitionCommand` 抛错时清掉刚写的标记。非 fast 的 `/code` 也清理旧标记。
- `handleAutoReviewResult` 先校验 payload 与 task，再读标记；标记 task 不匹配时忽略并清理，按完整复核。`ok` 读取标记后先清理再推进，推进失败时用户可手动 `/code-review --fast`。
- `startMarkerCleanupWatch` 的 `session.deleted` 分支增加 `auto-fast/` key；`global/index.test.ts` 的删除列表断言同步。
- `runTransitionCommand` 的 `appendPromptFile` 只支持一个文件：`/plan-review`、`/code-review` 用它追加各自 common；`/code` 仍只用它追加 `code-auto-review.md`。`handleAutoReviewResult` 的 `ok` 路径在 step 里同样传 `appendPromptFile: "code-review-common.md"`（fast 时主提示词换成 `code-review-fast.md`）。
- `plan-review-fast.md` 内联自包含 F1/F2/F3，标号只作对应完整判据的追溯；不查 3/6；提示词必须写死禁止项：不读实现源码、不跑命令、不搜索；允许读 plan、memory 与规范文本；发现可自决阻塞项直接改 plan，只复查改动段。
- `code-review-fast.md` 内联自包含 F1/F2/F3，标号只作对应完整判据的追溯；不查 4、6-10、12-14；提示词必须写死禁止项：不读未改动的实现源码、不追调用链、不全仓搜索；允许读 diff、未跟踪新文件、plan 的范围/契约、memory；发现可自决阻塞项直接改代码，只跑相关测试，不跑全量；修完只复查改动段。
- 两份 common 各自定义本模式的状态值、topic/payload、上报模板、不手改状态行、不 git；报告格式与 pass/fail 判定留在各提示词，避免 fast 的「只报结论与阻塞项」与完整版报告冲突。测试断言交接文本包含对应 common、提示词正文不引用 common，以及两份 common 的状态/topic 不混用。
- 完整版提示词需精确移出：`plan-review.md` 第 8 行的状态声明、第 59 行的 topic/payload、第 61 行的 git 禁令；`code-review.md` 第 3 行与第 8 行的状态声明、第 73 行的 topic/payload、第 76 行的 git 禁令。开头不再提 common；状态与上报由文末内联段定义；复核协议、读取纪律、增量复核、判据、输出、主代理处理其余部分与 `### 交付前自检` 保留。
- `global/index.test.ts` 需同步的既有断言：第 583-584 行 `description === 提示词首行`（交接文本变成提示词 + common，摘要取首行仍成立，但要补 fast 首行断言）；第 587-605 行直接读两份完整版并断言 `waypoint_message`、`不要手改状态行` 等（移入 common 后会失败，改断言「完整版 + common」）。
- `docs/waypoint-design.md` 第 10 行补 `/plan-review --fast`；第 12-13 行补 `/code-review --fast` 与 `/code --auto-fast-review`。
- `/plan-sediment` 交接：`commands.ts` 先读取并校验 `templates/plan.md`，再把安装目录下的绝对路径填进 `<template>`；`plan-sediment.md` 不再写 `global/templates/plan.md`。测试断言交接文本含该绝对路径、两种提示词正文都不含 `global/templates`。
- `global/index.ts` 第 25-71 行是复述命令、参数、状态与 hook 行为的注释块；本任务整块删除，不同步更新。

## 成本观测（2026-11-28，最近三天会话）

- 当前 fast-plan-review 首轮复核子代理：`ses_ddd1ce…`，$0.0236，200s，38 次工具调用（read 23、grep 9、shell 3、glob 3）；工具输出约 95k 字符（≈24k token），推理约 79k 字符（≈20k token），输出 4.6k token。读的内容里 plan+memory 仅约 4k 字符，其余约 90% 是仓库事实核验。
- 最近几次同类复核子代理：
  - `复核 enh-plan-close 方案`：$0.0297，217s，read 15、shell 17，工具输出 ≈22k token，推理 ≈26k token。
  - `代码复核 enh-plan-close`：$0.0350，221s，read 17、shell 14，工具输出 ≈34k token，推理 ≈31k token。
  - `轻量逻辑复核 auto-review 方案`：$0.0241，read 6、shell 0，工具输出仅 ≈4k token，但推理仍 ≈30k token。
  - `只读复核 auto-review 方案`：$0.0473，read 16、shell 26，工具输出 ≈54k token，推理 ≈41k token。
- 最近一批 56 个复核类子会话：平均 $0.0468/次，平均 read 20.4 次、shell 12.8 次，工具输出约 31k token、推理约 30k token。
- 子代理沟通本身不是主要成本；成本主要在子代理自己的读取与推理。即便工具输出降到 4k token 的轻量复核，仍要 $0.024，说明“只看文件少”不够，判据/推理也要减。
- 多轮复核会累积成大头：`Plan review 一次通过` 父会话 $0.2684，7 轮方案复核 + 2 轮实现复核子会话合计 $0.2496，占父+子总成本 48.2%。
- 推论：换主代理只省一次往返/子代理固定开销，省不了读取与推理；fast 必须同时减少事实核验和检查项，并尽量一轮内修完，避免多轮复跑。

## 复核记录

- 轮次：第 1 轮
- 结论：不通过
- 阻塞项：
  1. 落点与 `global-prompts` 迁移后的布局冲突：原 `global/index.ts`、`global/plan-review.md` 已不是实现位置或已不存在。
  2. 新提示词复制完整版 6 条判据与收尾规则，违反 `AGENTS.md` 单一事实源。
- 本轮修复涉及的文件：`docs/plan/fast-plan-review.md`、`docs/memory/fast-plan-review.md`（本轮无代码改动）。
- 已复核范围：已读 plan、memory、`AGENTS.md`、`docs/plan/global-prompts.md`、`global/prompts/plan-review.md`、`global/prompts/code.md`、`global/prompts/code-review.md`、`global/prompts/code-auto-review.md`、`global/commands.ts`、`global/message-tool.ts`、`global/session.ts`、`global/hooks.ts`、`global/index.ts`、`global/index.test.ts`、`global/plugin-files.ts`、`scripts/install.test.mjs`、`docs/waypoint-design.md`；判据 1-6 全部检查。第 1 轮之后 plan 目标与范围已扩展，下一轮应按完整复核，不沿用本轮增量基线。

- 轮次：第 2 轮
- 结论：不通过
- 阻塞项：
  1. code fast 只读 diff 与「F1 范围/契约」矛盾：F1 需读 plan 的 `## 范围`、`## 对外契约`；已改为允许读 plan/memory/规范/common，禁止读未改动实现源码。
  2. plan fast「不读仓库文件」与「F3 规范/契约」矛盾：规范文件本身在仓库；已改为允许读规范文本，禁止读实现源码、跑命令、搜索。
  3. common 的「最终报告」与 fast「只报结论与阻塞项」矛盾：报告格式移回各提示词，common 只留状态/topic/上报模板/git 禁令。
  4. C4 未覆盖完整版提示词由自包含变为依赖 common 的破坏性变更：新增 C5，写兼容性=破坏与迁移/回退去向。
  5. 完整版删除共享收尾的落点不精确：落点与 memory 已点名移出 `plan-review.md` 第 8/59/61 行、`code-review.md` 第 3/8/73/76 行。
  6. memory 现状与仓库事实不符：`global-prompts` 已关闭（`1f87c99`），已改现状并删除「等它完成」。
- 本轮修复涉及的文件：`docs/plan/fast-plan-review.md`、`docs/memory/fast-plan-review.md`（本轮无代码改动）。
- 已复核范围：两位复核都完整读过 plan、memory；子代理另读 `AGENTS.md`、`docs/waypoint-design.md`、`plan-start-conventions.md`、`global/commands.ts`、`global/session.ts`、`global/message-tool.ts`、`global/hooks.ts`、`global/plugin-files.ts`、`global/index.ts`、`global/status.ts`、四份提示词、`global/index.test.ts` 相关区间、`scripts/install*.mjs`、`docs/plan/`、`git log`；判据 1-6 全部检查。主代理另核实 `runTransitionCommand` 仅支持单个 `appendPromptFile`、提示词实际行号与测试断言位置。
