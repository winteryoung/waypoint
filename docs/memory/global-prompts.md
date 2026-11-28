# 工作记忆：global-prompts

## 现状（调研，2026-11-28）

- `global/prompts/` 已存在，但只有 `handoff-summary.md`；要迁的 8 个文件仍在 `global/` 根：`plan-start.md`、`plan-review.md`、`code.md`、`code-review.md`、`plan-sediment.md`、`code-auto-review.md`、`message-tool-description.md`、`plan-start-conventions.md`。
- `global/index.ts` 2068 行（非空 1865）、`global/index.test.ts` 2117 行（非空 1837）。提示词读取点：`step.promptFile` 经第 1122 与 1129 行的 `path.join(pluginDirectory(), …)` 覆盖 plan-review / code / code-auto-review / code-review；直接读取点还有 1021（plan-start）、1249（plan-sediment）、1963（message-tool-description）。实现取「收口到 `plugin-files.ts` 的 `readPrompt` 单一函数」：上述读取点与 `prompts/handoff-summary.md` 都经它拼 `prompts/`，保留短文件名与错误文案；`templates/` 与 `message-tool-schema.json` 仍走无前缀的 `readPluginFile`。
- `index.test.ts` 的提示词路径读取在第 574（summary helper）、591、628–629、650、727 行；727 是模块加载期的 `plan-sediment.md` 读取，漏改会在导入阶段失败。
- `handoff-summary.md` 已经在 `prompts/` 下，是本次迁移的形状样板（`index.ts` 548 行处 `path.join(pluginDirectory(), "prompts", ...)`）。
- `global/plan-start-conventions.md` 也在根目录，被 `index.ts` 364 行读取、1802–1817 行注入 `event.system`，属于模型可见文案；已决定纳入迁移，引用点：`AGENTS.md:27`、`plan-start-conventions.test.ts:27/65/72`、`install.test.mjs:115`。
- `global/message-tool-schema.json` 的 `description` 也会进模型（`index.ts` 1971–1979）；已决定留在根目录，作为 AGENTS 原则里写明的例外。
- `scripts/install.mjs` 只做目录同步，不含提示词路径字面量；`scripts/install.test.mjs` 第 80 行的 `listFiles(dest())` 自动跟随源目录，83–94 行的测试标题与断言需改为 `prompts/`；第 115 行 fixture 改到 `prompts/plan-start-conventions.md` 并断言恢复，否则该用例只测到「删 stale」而测不到「恢复漂移」。
- `docs/waypoint-design.md` 第 25 行仍写 `global/message-tool-description.md`（落点已含），第 19 行已是 `prompts/handoff-summary.md`。

## 大小控制决策（上一轮待决策的消化记录）

- 结论：规则文案并入本任务（当时不含拆 `index.ts`；拆分是后续追加，见下节）。
- 现状：`code-review.md` 判据 12「规模与抽象」已有函数级阈值（约 50 行）与「触发检查、给理由否则阻塞、不机械判罚」的句式；缺的是文件级阈值。`code.md` 只有一句让子代理按 plan 编码，没有大小要求。
- 落法：判定与阈值只放复核侧 `code-review.md` 判据 12，理由写进复核结论、人可见；`code.md` 纯迁移，不加执行要求——执行阶段无人验证规则，且两处阈值会漂移（违反仓库单一事实源原则）。
- 阈值建议 400 行（按非空行统计；同一批文件按物理行是 index.ts 2068、index.test.ts 2117、close.ts 539、close.test.ts 368、status.test.ts 400、status.ts 289、install.mjs 175）：非空行分布为 index.ts 1865、index.test.ts 1837、close.ts 477、close.test.ts 313、status.test.ts 350、status.ts 244、install.mjs 153；400 落在「比 `close.ts` 略紧、比其余宽松」处；300 会让一碰 `close.ts` 就得拆。`code-review.md` 判据 12 要写明「非空行」，否则与物理行口径混淆（`status.test.ts` 物理行恰为 400）。
- 被否备选：本任务内一并拆 `index.ts`（范围膨胀）；移出为后续待办（希望规则尽早生效）；只写「关注过大」不给数字（不可判定）；列出具体扩展名（不够通用，用户要求）；`code.md` 也加执行要求（无人验证、与复核侧阈值漂移）。

## index.ts 拆分决策（2026-11-28 追加）

- 现状：`global/index.ts` 2068 行（非空 1865），按现有小节可整段搬移；`status.ts`、`close.ts` 不 import `index.ts`，新模块之间按下方单向依赖排列。
- 结论：拆生产代码，不拆 `index.test.ts`。理由：用例经 `plugin.setup()` 公共入口，天然跨模块；共享 `ContextEvent`、`make*Context`、`readFileHook` 夹具，拆开要么复制要么抽测试工具（再增一次重构）；本次 diff 已含迁移、拆分与规则文案；`index.ts` re-export 后测试零改动，可作为拆分前后行为等价的对照网（测试拆分留后续）。
- 模块边界（按非空行估算）：`errors` 81、`paths` 125、`plugin-files` 40、`session` 约 170（命令公共类型/标记/压缩/项目解析）、`tasks` 约 333（建文件/激活/目标校验 + `startTask`）、`commands` 约 360（推进例程 + 五条命令 + `makeCommand` + `/code` 参数）、`message-tool` 320、`hooks` 约 320（hook + 交接摘要 + 标记清理）、`index` 约 90。`message-tool` 与 `hooks` 合并会超过 400 阈值，故单列，最终是 8 个新模块。
- 依赖方向（单向，禁止反向导入）：`errors → paths → plugin-files → session → tasks → commands → message-tool`；`hooks` 只依赖 `session`/`tasks` 及更下层；`index` 依赖全部。
- 常量与类型归属：`PLUGIN_ID`、错误收口 → `errors`；`TASK_ID_PATTERN`、路径常量、`Target`/`Parsed`、`parseTarget` → `paths`（`session`/`tasks` 只单向引用）；`SyntheticInput`/`CommandInput`/`WaypointCommand` → `session`（原「会话与命令的公共能力」小节）；`NO_FILES_CREATED`/`INITIAL_STATUS` → `tasks`；`CODE_AUTO_REVIEW_FLAG`、命令名、`parseCodeArguments` → `commands`（flag 与解析必须同模块）；topic 与复核结果配置 → `message-tool`；`GOAL_HEADING`/`DECISIONS_HEADING`/`SUMMARY_SECTION_PATTERN` → `hooks`。不设 `constants.ts` 这类杂物抽屉。
- 交接摘要（`extractSection`/`renderHandoffSummary`/`buildHandoffSummary`）放 `hooks` 而非 `session`：它经 `targetFromMarker` 依赖 `tasks`，放 `session` 会形成 `session ↔ tasks` 环。同理 `paths` 不得引用 `session`。
- 对外：`index.ts` 仍是插件入口，re-export 现有 10 个命名导出——`StopError`、`handleCommandFailure`、`planReviewTask`、`codeTask`、`codeReviewTask`、`sedimentTask`、`closeTask`、`registerContextHook`、`registerCompactionHook`、`startMarkerCleanupWatch`；`startTask` 当前未导出，不新增导出。`index.test.ts` 的 import 不变。

## 复核记录

- 轮次：第 1 轮
- 结论：不通过
- 阻塞项：
  1. 漏迁 `global/plan-start-conventions.md`：它是模型可见文案，迁移后根目录仍有文案，目标被目录检查证伪；且新增 AGENTS 原则会与现状冲突。改法：纳入迁移并同步 `index.ts`、`plan-start-conventions.test.ts`、`AGENTS.md`、`install.test.mjs`，或在「不做」中豁免并收窄目标。
  2. memory 路径事实不准：`index.test.ts` 实为 574/591/628–629/650/727（727 在导入期读），`index.ts` 读取点分散在 364/1021/1122/1129/1249/1963；计划也未定死「join 处加前缀」还是「逐字面量改」。改法：定机制并补全读取点。
  3. 缺 `## 对外契约`：安装产物从 `plugins/waypoint/*.md` 变为 `plugins/waypoint/prompts/*.md`，属破坏性外部资源变化，未写兼容性与迁移/回退。
  4. 400 行数据口径未注明：memory 的统计是非空行，按物理行时 `status.test.ts` 恰为 400、`close.ts` 为 539，原表述不成立。改法：写明「非空行」。
- 本轮修复涉及的文件：`docs/plan/global-prompts.md`、`docs/memory/global-prompts.md`。阻塞项 1、2（`index.ts`/测试落点部分）涉及范围与目标，已转成 plan 待决策 1、2 交人。
- 已复核范围：判据 1–6；已读 `AGENTS.md`、`global/index.ts`（330–379、1000–1139、1175–1264 等区段）、`global/index.test.ts`（560–669、700–744）、`global/plan-start-conventions.test.ts`（1–80）、`global/message-tool-schema.json`、`global/code-review.md`（判据 12）、`scripts/install.test.mjs`（70–129）、`docs/waypoint-design.md`（1–26）、`global/templates/plan.md`。
- 人工决议（第 1 轮后）：待决策 1 取 a——迁入 `plan-start-conventions.md`，落点与 C1 已补；待决策 2 取 b——`message-tool-schema.json` 留根目录，AGENTS 原则写明例外，并记入「不做」5。两节待决策已清空。
- 范围追加（第 1 轮后）：用户要求同时拆分 `index.ts`（见上节），目标、实现思路、不做 4、落点均已更新。第 2 轮按完整流程复核：新增的拆分段与 8 个新模块落点未被审过，不能只走增量。
- 轮次：第 2 轮
- 结论：不通过
- 阻塞项：
  1. 拆分后的模块依赖不闭环：`TASK_ID_PATTERN` 被 `parseTarget`/`compactionMarkerFrom`/`targetFromMarker` 共用，按原归属会成 `paths ↔ session` 环；`CommandInput` 等命令公共类型跨 `tasks`/`commands`，会成 `tasks ↔ commands` 环；`CODE_AUTO_REVIEW_FLAG` 与 `parseCodeArguments` 分属两模块也成环；交接摘要放 `session` 经 `targetFromMarker` 反向依赖 `tasks`。改法：补依赖方向与常量/类型归属，交接摘要移 `hooks`。
  2. `scripts/install.test.mjs:115` 的漂移 fixture 仍写根目录 `plan-start-conventions.md`，迁移后该文件变 stale，测试仍绿但失去「恢复漂移文件」覆盖。改法：fixture 改到 `prompts/` 并断言恢复。
  3. `AGENTS.md` 的「模型可见文案」原则范围过宽：代码内命令描述、报错文案、`templates/` 骨架都属模型可见，新原则写入当天即被现有代码违反。改法：收窄为「提示词与工具描述」并写明例外边界。
  4. `docs/waypoint-design.md:3` 仍把 `global/index.ts` 当门禁判定来源，拆分后失真；`index.ts:65` 注释「从本文件同目录读取」也不再准确。改法：落点写清第 3 行与注释同步。
- 本轮修复涉及的文件：`docs/plan/global-prompts.md`、`docs/memory/global-prompts.md`。阻塞项 1、2、3、4 已自修；目标里「仓库原则」措辞涉及目标，转 `## 待决策` 1。
- 已复核范围：第 2 轮整读 plan/memory，拆分段按完整流程复核。子代理覆盖 `index.ts` 全文分段、`index.test.ts` 1–60/130–179/540–759、`plan-start-conventions.test.ts` 1–128、`install.test.mjs` 1–192、`install.mjs` 1–175、`AGENTS.md`、`waypoint-design.md`、`code-review.md` 判据 12、8 个提示词文件、`status.ts`/`close.ts` 导入关系、全仓文件名引用与非空行统计；判据 1–6。建议项（`readPrompt` 边界、测试基址不动、两处小事实）已并入落点与本节。
- 人工决议（第 2 轮后）：待决策 1 取 b——目标改写为「文案原则进 `AGENTS.md`、尺寸规则进复核判据」，`## 待决策` 清空。无剩余交人项。
