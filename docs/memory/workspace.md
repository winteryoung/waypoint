# Working memory: workspace

## Research

- `context` hook 现状：`global/hooks.ts:163-242`；主会话注入 conventions 与语言指令，子代理经 `parentHasActiveMarker` 处理；system 注入先做同文本去重（`global/hooks.ts:225-240`）。
- outbound 预算在 hook 内应用：`global/hooks.ts:190`（子代理）与 `global/hooks.ts:196`（主会话），实现在 `global/context-budget.ts:216-225`。
- 交接摘要的语言指令拼接：`buildHandoffSummary` 在 `global/hooks.ts:129-140`（`resolveLanguage` + `readPrompt("interaction-language.md")` + `renderLanguageInstruction`）；`DEFAULT_LANGUAGE`/`renderLanguageInstruction` 仍被 `context` hook（`global/hooks.ts:211-216`）使用，删除拼接后 import 不能整行去掉。
- 交接摘要语言指令的既有用例：`global/index.test.ts:492-508`（非默认语言会追加）、`:510-522`（默认语言不追加）、`:524-548`（语言提示读失败时保留摘要）；拆分后归 `host/hooks.test.ts`，需一并删除。
- 文档描述：`docs/compaction.md:11` 写着“配置非默认语言时追加与 `context` hook 相同的语言指令”，需删该分句；`docs/waypoint-design.md` 无此表述。
- hook 事件形状：`SessionContext extends SessionRequest`，含 `model`、`system`、`messages`、`tools`（`node_modules/@opencode/plugin/dist/promise/session.d.ts:26-43`）。
- 会话消息：`ctx.session.context({ sessionID })`（`node_modules/@opencode/client/dist/promise/generated/client.d.ts:290`），返回 `SessionMessageInfo[]`（同目录 `types.d.ts:3974`），其中包含 `SessionMessageCompaction`，assistant 消息带 `tokens`（`types.d.ts:3881-3908`）。
- 提示 token 计算先例：`promptTokens = tokens.input + tokens.cache.read`（`global/cpb/compact-maturity.ts:71-73`）；同一模块演示了“只在最近一次压缩之后取 assistant”（`global/cpb/compact-maturity.ts:75-86,100-109`）。
- 现有 `registerContextHook` 测试桩只提供 `session.hook`、`session.get` 与 `storage.get`（`global/index.test.ts:88-132`），新增测量需要扩展测试桩。
- 标记与清理先例：`storageKey` / `compactionKey` / `autoFastKey`（`global/session.ts:16-59`）；`session.deleted` 清理（`global/hooks.ts:335-372`）。
- 模型窗口（`Model.Info.limit.context`，`node_modules/@opencode/schema/dist/model.d.ts:535-536`）本方案不需要读取。
- 实现完成（路径已随整理变化）：源码在 `global/lib`、`global/workflow`、`global/host`，资源根在 `global/plugin-root.ts`；`global/index.test.ts` 只留入口 setup 与 sediment prompt 用例（13 个），其余拆到 `global/host/*.test.ts`、`global/lib/errors.test.ts`、`global/workflow/*.test.ts`，共享夹具在 `global/testing/fixtures.ts`。`npx tsc --noEmit` 通过，`npx vitest run` 为 19 个文件 382 个用例全过；`npm pack --dry-run` 确认 `global/testing` 与测试文件不随包发布。
- 检查点接线：`global/host/hooks.ts` 的 `contextCheckpoint()` 用 `ctx.session.context({ sessionID })` 取消息，段 id 为最新 compaction 消息的 `id`（无压缩时 `""`），提示 token 为最近一条 assistant 的 `input + cache.read`；状态键 `checkpoint/<sessionID>` 存 `{ segment: string }`，`session.deleted` 时与其它标记一起清理。阈值解析/测量/渲染的纯函数在 `global/host/context-checkpoint.ts`，`DEFAULT_CONTEXT_CHECKPOINT = 50000`。
- 检查点只接入 `ownActive` 主会话分支：普通会话与子代理在 hook 前半段就返回，不会注入也不会写标记。
- 现有插件配置项共三个：`language`（`global/language.ts:1-23`，CLI 写 `options.language`，`bin/waypoint.mjs:5-6`）、`cpb`（`global/cpb/compact-maturity.ts:154-164`，`docs/waypoint-design.md:39-41` 记录语义）、新增 `contextCheckpoint`。
- README 目前只写语言命令（`README.md:30-38`），没有配置项清单；`docs/options.md` 将成为唯一的使用者配置项清单。
- 整理盘点：`global/` 现有 20 个非测试源码文件，依赖已分层（`errors`/`paths`/`status`/`git`/`context-budget` 为叶子，`session` → `tasks` → `close`/`commands`，再由 `hooks`/`message-tool`/`write-gate` 与 `index` 组合）。
- 资源定位陷阱：`pluginDirectory()` 用 `plugin-files.ts` 自己的位置（`global/plugin-files.ts:54`），被 `commands.ts:509`、`message-tool.ts:368`、`tasks.ts:126` 使用；文件一移动，`prompts/`、`templates/`、`message-tool-schema.json` 全部解析失败。解法是新增固定在 `global/` 根的定位模块。
- 打包约束：`package.json` 的 `exports` 只指向 `global/index.ts` 与 `global/cpb/tui.tsx`，`files` 是 `global` 加 `!global/**/*.test.ts`；共享测试夹具若叫普通 `.ts` 会被发布，需要在 `files` 里加排除。
- 测试拆分依据：`global/index.test.ts` 共 3548 行，顶层有 `vi.hoisted` 加 `vi.mock("node:fs/promises")`（`:8-26`），`vi.mock` 按文件提升、不能跨文件复用；共享辅助是 `makeSetupContext`（`:739`）与 `describeReviewCommand`（`:1979`）。
- 测试拆分建议映射：`handleCommandFailure` → `lib/errors.test.ts`；`registerContextHook`/`registerCompactionHook`/`startMarkerCleanupWatch` → `host/hooks.test.ts`；`plugin setup` 留在缩小后的 `global/index.test.ts`；`startTask` → `workflow/tasks.test.ts`；`codeTask`/`fastCompactTask`/`sedimentTask`/`closeTask` → `workflow/commands.test.ts`；`waypoint_message` → `host/message-tool.test.ts`。`plan-start-conventions.test.ts`（模板与 conventions 一致性）和 `readme-tables.test.ts`（README 安装命令）不针对单个模块，留在 `global/` 根上，因此 `AGENTS.md:35` 的路径引用仍然有效，不需要改 `AGENTS.md`。

## Decisions

- 范围：只作用于有活动任务的主会话；子代理不注入。
- 频率：每段上下文只提醒一次，以最近一次压缩为界重新武装。
- 落盘：汇报前必须先把已得到结论写进本任务 memory。
- 阈值形态：纯绝对值，插件配置 `contextCheckpoint`，默认 50000 token；不按窗口百分比触发。
- 用户经验：用 DeepSeek 时 50k 已算多；此前手动打断模型几次，结果都不错，因此早停可接受。
- 拒绝的方案：百分比阈值。理由是同一阈值会随窗口漂移，1M 窗口下与用户的“很多”体感脱节。
- 拒绝的方案：token 预算加窗口百分比上限。用户明确选择纯绝对值；小窗口模型可能永远触发不了的代价已被接受。
- 拒绝的方案：每次超阈值都注入。理由是对人类的重复打断。
- 文档：新增 `docs/options.md`，列出全部配置项；配置语义只写在这里，`docs/waypoint-design.md` 中现有的 `cpb` 配置语义随之移入并改为引用；按人类要求又整节删除了 `Compaction payback (CPB)` 与 `Context checkpoint`，不迁移到 `docs/options.md`，设计稿只留模块路径与其它设计约束。
- 交接摘要去掉语言指令：用户报告 `buildHandoffSummary` 追加的语言提示未生效、交接摘要仍是英文，要求删掉拼接。摘要因此恒为模板英文；语言只由 `context` hook 注入主会话。摘要变短且不再依赖 `interaction-language.md` 的读取。
- 顺序：整理并入本任务，不另起任务；Goal 明写两件事，Requirements 仍只写检查点的人类可见行为。实施顺序是先 `git mv` 纯移动、再单独拆分测试、最后做检查点，共三个 commit，便于单独回滚。
- 整理约束：纯移动不改行为；`index.ts` 与 `cpb` 的包导出不变；不做模块合并、改名或断言改写。
- 整理目录：`lib/`（errors、paths、git、plugin-files）、`workflow/`（status、tasks、close、commands）、`host/`（session、hooks、message-tool、write-gate、language、context-budget）；根上只留 `index.ts` 与新的 `plugin-root.ts`；`prompts/`、`templates/`、`cpb/` 不动。
- 测试拆分：共享夹具集中在 `global/testing/`，并在 `package.json` 的 `files` 里排除该目录；每个新测试文件自行保留需要的 `vi.mock`，不强行共享。
- commands 拆分：保持单文件。`commands.ts` 里共享运行时约 260 行、节点处理器约 400 行，且 `/plan-review` 12 行、`/code-review` 22 行等拆出来只是空壳；节点逻辑还分散在 `status.ts`、`message-tool.ts`、`prompts/`，按节点拆只能拆一层；`close.ts` 已占用名字。
- 拒绝的方案：按节点拆 `commands.ts`。理由是文件数增加、导航收益有限，且需要重命名或制造空壳；若以后命令模块继续长大，再按“共享运行时 vs 节点接线”拆成 2 到 3 个文件。
- 拒绝读取模型窗口（`ctx.model.get`）：纯绝对值方案不需要，少一个失败源。
- 检查点阶段范围：按已批准的 Requirements，只区分“有活动任务的主会话”与其它会话，不按工作流阶段限制；`docs/backlog.md` 里“只在方案讨论阶段检测”的旧想法没有进入本任务。
- 交接摘要不再追加语言指令：语言只由 `context` hook 注入主会话；摘要恒为模板英文，也少一个 `interaction-language.md` 读取失败分支。
- 整理不改名：`plugin-files.ts` 里不再定义 `pluginDirectory`，改由 `global/plugin-root.ts` 固定资源根；`package.json` 的 `files` 增加 `!global/testing` 与 `!global/testing/**`。
