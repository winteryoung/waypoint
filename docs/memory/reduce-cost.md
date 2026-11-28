# 工作记忆：reduce-cost

## 数据来源与口径

- 库：`~/.local/share/opencode/opencode.db`。`session_v2` 有 `cost`、`tokens_input`、`tokens_cache_read`、`tokens_output`；`session_message.data` 有逐回合 `tokens`。
- prompt 口径 = 每回合 `tokens.input + tokens.cache.read`，即该回合重发的完整上下文。「放大倍数」= 会话累计 prompt ÷ 最后一回合上下文。
- 采样范围 2026-11-24 ~ 11-28，覆盖 waypoint、elec-water-bill、agent-workflow。统计脚本没入库，数字可从上述两张表复算。

## 实测结论

### 主会话（大头）

- 全库 152 个根会话：12941 回合、20.6 亿 prompt、$14.21（prompt 按逐回合 `session_message.data.tokens` 累加；`session_v2` 的 `tokens_input + tokens_cache_read` 合计约 19.07 亿，差异来自计量口径）。
- 其中 13 个有 waypoint 交接的会话：1757 回合、2.65 亿 prompt、平均上下文 15.1 万；**66.6% 的 prompt 花在上下文已超过 16 万的回合**。
- 封顶模拟（每回合按 `min(实际, 上限)` 计）：上限 10 万省 44.8%，8 万省 53.4%，6 万省 63.4%，4 万省 74.6%。
- 分阶段（同 13 个会话）：讨论 21.8%（均值 8.5 万）、方案复核 27.5%（14.5 万）、编码 21.5%（22.8 万）、实现复核 11.6%（20.5 万）、沉淀 17.7%（26.0 万）。
- 典型任务 error-union：进入实现复核时主会话上下文 23 万；报告回来后 18 个回合共 441 万 prompt，是复核子代理（157 万）的 2.8 倍。
- 18 个带交接的根会话连同子代理：主会话 3.62 亿 prompt（78.8%）/ $3.28（64.1%），复核 4708 万（10.2%）/ $1.40（27.3%），编码 5036 万（11.0%）/ $0.44（8.6%）。主代理是唯一能「省一半」的杠杆，复核按钱算是第二大的敞口。

### 复核子代理

- 120 次：1917 回合、8542 万 prompt、$2.81。中位 14–26 回合、最终上下文 5.2–8.3 万、放大 8.6–14.9 倍。
- 两类复核拆开（按会话标题与首条提示词分类，合计 119 次，差 1 次是实现会话误入）：方案复核 73 次、1098 回合、4654 万 prompt、$1.76，每次 63.8 万 prompt / $0.024；实现复核 46 次、777 回合、3654 万 prompt、$1.02，每次 79.4 万 prompt / $0.022。方案复核对得多、单次轻；实现复核对得少、单次重。
- 只看带 waypoint 交接的 18 个根会话：复核共 42 次、$1.40；方案复核 28 次、2800 万 prompt、$0.99（70%），实现复核 14 次、1911 万 prompt、$0.41（30%）。单次：方案 99.9 万 prompt / $0.035，实现 136.5 万 prompt / $0.029。
- 成本占比比 token 占比高：全库口径复核占 4.1% prompt、15.1% 成本；只看 18 个带 waypoint 交接的根会话及其子代理，复核占 10.2% prompt、27.3% 成本。每百万 prompt 的实际花费：主会话 $0.0075、编码子代理 $0.0156、复核子代理 $0.0329（短会话缓存复用差、未命中输入占比高）。
- 最贵一次：kotlin-cutover2 代码复核，53 回合、376 万、放大 31.5 倍。
- 工具输出 971 万字符：read 725 万（75%）、grep 110 万、shell 91 万。
- read 调用 1996 次里只有 434 次（21.7%）带 offset/limit，其余整读；整读 1562 次、578 万字符，占 read 字符的 80%。按文件行数：≤100 行 1166 次 / 191 万字符，101–200 行 243 次 / 142 万，201–400 行 62 次 / 60 万，>400 行 91 次 / **184 万（32%）**。
- 方案复核整读 751 次 / 276 万字符，实现复核 811 次 / 301 万；方案复核读的多是 plan、memory、约定这类小文档，行区间收益小，真正的杠杆是「只读 plan 点名的文件」和「跨轮不重读」。行区间的收益集中在 >400 行的源码。
- 「整文件读要写理由」不可执行：没有消费者、无法校验，还会给 1166 次小文件整读制造噪音。改为经验阈值——超过 300 行按符号取区间，小文件允许整读。
- 每次读文件中位 14 个、最多 62 个。跨复核重复读同一文件：`global/index.ts` 89 次、`index.test.ts` 70 次、`workflow/task-workflow.md` 60 次（该文件已在 `fd7da39` 删除，读取数来自删除前的样本）。
- 依赖与构建产物只占读取的 2.5%，问题不是读了垃圾文件，是每次整文件重读源文件。
- 增量对照：`第 N 轮复核 review-cost` 6–13 回合、6.4 万–40 万 prompt，比首轮便宜 3–8 倍。

### 编码子代理

- 88 次：1457 回合、1.03 亿 prompt、$1.60。本次不处理。

## 能力核对

- `ctx.session.compact` 存在：`@opencode/plugin/dist/promise/session.d.ts:214` 的 `SessionDomain` Pick 里有 `compact`；`dist/promise/adapter.js:513` 转发到 `session.compact`。入参 `{ sessionID, id?, delivery? }`，见 `@opencode/client/dist/promise/generated/types.d.ts:4586`。
- `session.hook("context", …)` 的 event 是 `SessionContext`，含可变的 `messages: SessionRequestMessage[]` 与 `system`（`session.d.ts:33-34`）。现有 hook 已改 `event.system`（`global/index.ts:1611-1616`），裁消息在 API 上可行。
- compact 走 inbox，返回入队项而非完成结果。官方文档给出了顺序保证（见下节），不构成不可解竞态；context hook 裁消息同步生效，但要保持 tool_call / tool_result 配对。
- `ctx.vcs` 已在 `Plugin.Context` 里（`plugin.d.ts:58`）。`ctx.vcs.status()` 返回 `{ location, data: VcsFileStatus[] }`，条目含 `file`、`status: "added" | "deleted" | "modified"`（`types.d.ts:558`、`6163`）；`ctx.vcs.diff({ mode, base, context, untracked })` 支持 `working` / `branch` / `committed`、base 与 `untracked: "files" | "folders"`（`types.d.ts:6178`，schema 注释：`untracked` 决定未跟踪文件逐个列还是按目录列）。本任务未采用，调研结论留给后续的越界检查。
- 现有交接走 `runTransitionCommand`（`global/index.ts:921`）与 `sedimentTask`（`1045`）；编码子代理 ok 后由 `handleAutoReviewResult` 复用 `runTransitionCommand` 进实现复核（`1339`，该处本来就传 `delivery: "queue"`）。压缩放进这两个共用路径才能覆盖自动复核入口。
- 四个命令目前把 `input.delivery` 透传给 synthetic（`973`、`1076`），测试绑定在 `index.test.ts:489/744`；自动复核路径的 queue 断言在 `1166`（`1037` 是 `waypoint_message` 转父会话的 queue 断言）。

## 压缩机制与抢跑调研（官方文档 + 库内证据）

- 官方插件文档（`https://opencode.ai/docs/build/plugins/server`，Sessions 节）原文：`compact`「returns the admitted inbox item, not a completed summary; compaction runs at the next step boundary by default. Pass `delivery: "queue"` to preserve queue order instead.」
  → 结论：用 `compact({ sessionID, delivery: "queue" })` 保证它排在随后入队的交接之前；默认的 steer 语义不保证顺序。
- 同一文档 Hooks 节：`compaction` hook 在摘要生成前触发，`messages` 是待摘要的 transcript；「Set `result` to record the compaction yourself and skip the model call」。
  → 结论：插件自写摘要可以做到零模型调用；只在对我们自己触发的压缩里给 `result`，否则用户手动 `/compact` 也会被我们的摘要覆盖。
- `context` hook「Changes affect only the outgoing model call, not persisted history」；`compaction` 是持久替换（落一条 compaction 消息）。
- `ctx.session.wait({ sessionID })` 存在（`SessionDomain` 的 `Pick<ExperimentalSessionApi, "wait">`），可等会话空闲。
- 事件流里有 `session.compaction.started` / `ended` / `failed`，以及 `session.inbox.enqueued` / `delivered`，可作为最严的完成屏障。
- 库内实测：压缩过的会话（`ses_df3651190ffe…ylaxdj8t`）里，`session_message` 共 1081 条、seq 4–9093，compaction 在 seq 4349，原消息**没有被删**；压缩消息带 `metadata.keepID`；压缩后下一回合上下文从 450580 掉到 42016。
  → 结论：压缩是「模型窗口折叠」，不是删数据，回看历史在库里仍有。
- 因此手动 `/compact` 与我们触发的压缩可以叠加：后一次压缩覆盖前一次，互不冲突。

### 「跳过模型调用」指的是哪一段

- compaction 实际分两步：① 生成摘要文本；② 内核记录 compaction 消息、按 `keepID` 折叠后续请求的窗口。② 永远由内核做，跟 hook 无关。
- 默认的①会发起一次模型请求（把 transcript 交给模型总结）。`compaction` hook 的 `event.result` 只跳过①：插件给 `result.summary`，内核直接把它当摘要记下来，不再发那次请求。
- 所以「摘要自己写」= **插件代码拼字符串**，不是人写也不是模型写。素材是 active 标记里的任务、plan 状态行、plan/memory 路径，以及 plan 的「目标」「待决策」原文——与 `fillPrompt` 同类，确定性、可测。
- 代价要说清：它不是对讨论的总结，而是「把权威状态重述一遍」。写在 plan/memory 之外的内容会彻底丢失，这也是为什么摘要要带 plan 的目标与待决策。

### 一次性标记

- 目的：区分「waypoint 在节点边界触发的压缩」和「用户手动 `/compact`」或「上下文满时的自动压缩」。没有标记就无法区分，会把手动压缩也覆盖成固定摘要。
- 形态：插件 storage 里的一个键（按 sessionID），值为 `{ task, command, createdAt }`，在调用 `compact` 之前写入。
- 消费：`compaction` hook 命中未过期的标记 → 给 `result` → `finally` 删除标记（`ctx.storage.remove`）。下一次压缩没有标记，回落到默认摘要。
- 关联能力：`compaction` hook 的 event 是 `SessionContext`（`session.d.ts:51`），只有 `sessionID`、`messages`、`system` 等，**没有 `inputID`**。`inputID` 只出现在 `session.compaction.started` 事件流（`types.d.ts:2327` 附近），与 hook 之间没有顺序保证，因此无法按 inbox 项 id 精确关联，只能靠标记 + 过期时间 + `ended` 清理。
- 清理与风险：标记带 `createdAt`，hook 只在未过期（约 2 分钟）时给 `result`；`session.compaction.failed` / `ended`、命令抛错、`session.deleted` 都清标记。这样进程重启后的残留只会因过期被丢弃。残余风险：入队后第一个执行的压缩若不是我们这次（用户已排在队首的手动压缩、抢跑的自动压缩），它会拿到固定摘要；窗口只到该次压缩结束。不能把残留写成「最坏多压一次」——那次可能是用户的手动压缩。
- 为什么不能用本地变量代替标记：`compact()` 是把项放进 inbox 就返回，真正执行在下一个 step 边界，hook 是另一个回调、另一段时间，命令处理函数的局部变量到那时已经没了；storage 是两段代码唯一共享的地方。
- 被否的替代：① 永远给 `result` —— 用户手动 `/compact` 也会被换成固定摘要，讨论内容丢失；② 在 hook 里靠 `event.messages` 末条是不是 waypoint 交接来猜 —— 用户压缩点恰好落在交接之后就会误判，且是隐式耦合。

### 落地要点（方案复核后补充）

- 投递顺序：用户已确认命令不需要插队，压缩与交接都固定 `delivery: "queue"`，压缩在前。2026-11-28 再确认：只改四个交接，`/plan-start` 不压缩、仍透传 `input.delivery`（`index.ts:859`）。
- 摘要生成失败必须 fail-open：不设 `result`、删标记，让内核走默认摘要；抛错会让用户这次压缩直接失败。
- 标记回收：一次性标记与 `active/<sessionID>` 分开命名，由 `startMarkerCleanupWatch`（原 `startSessionDeletionWatch`，`index.ts:1904`）在 `session.deleted` 时清掉两个标记；命令抛错、`compact` 失败、`session.compaction.ended` / `failed` 时也清，hook 内用 `finally` 删除，过期时间兜住进程重启后的残留。
- 增量复核的基线来源：上一轮报告不落盘，主代理收到结论后把「轮次、结论、阻塞项、本轮修复涉及的文件、已复核范围」写进 memory 的复核记录；重跑只复核阻塞项与这些文件。`code-auto-review.md:16` 与 `code-review.md` 都禁止提交，两轮之间没有提交边界，拿不到精确的「新增 diff」——曾考虑 `git stash create` 快照（不改工作区、不提交），但它是不可达对象、也不含未跟踪文件，收益不抵复杂度，因此改列文件清单，不承诺精确 delta。压缩后主会话只剩固定摘要，更不能依赖会话历史。
- 目标口径：用户选择不量化。验收改为结构式可观察项——四个交接点后都能在会话里看到 compaction 记录、下一回合只从摘要继续；两份复核提示词都以 diff / plan 结构为读取入口。基线与封顶模拟仍留在记忆里，作为后续回归参考，不写进目标。目标措辞为「不再无差别整文件重读」，≤300 行的小文件允许整读。
- 报告格式：已定不改。现有四段契约（结论、阻塞项、建议≤3、已检查项）保留；输出 token 只占复核 prompt 的 0.5%，缩短报告收益可忽略，且「交人项」是范围/目标/契约变更的正式通道。
- 越界检查（已移出本任务）：`ctx.vcs.diff({ mode: "working", untracked: "files" })` 在工作区干净时为空；届时沿用 `code-review.md` 现有的「主代理定基线」流程，判据 1 保留给这段，提示词里改为优先引用命令结论，避免两处各判一次。
- 回退口径：用户认为「方案失败的回滚」与「压缩后想撤销」都不必单独设计；C1 保留现行一句「revert 插件代码后开新会话」，不补细节，判据 3 按这一句视为已写清。
- 复核通过后追补（2026-11-28，用户要求）：把 `renderHandoffSummary` 的摘要文案抽到 `global/prompts/handoff-summary.md`，代码改为 `readPluginFile` + `fillPrompt`，占位符 `<task> <status> <command> <plan> <memory> <goal> <decisions>`；条件兜底仍由代码预渲染。另把 `setup` 里的工具声明与注册抽成 `registerMessageTool(ctx)`，topic 填充值只构造一次。这些不在 reduce-cost 落点；目录迁移（其余 7 个提示词）与 `AGENTS.md` 的「模型可见文案」原则留给后续任务。验证：`vitest` 182 通过、`tsc --noEmit` 通过。

## 子代理是否保留（已定：保留）

- 用户提出的问题：既然交接后主会话被压缩成新上下文，编码与复核改回主代理做，是否就不需要子代理了。
- 成本口径：waypoint 相关 prompt ≈ 主会话 2.65 亿 + 子代理 1.88 亿 = 4.53 亿；复核子代理 8542 万占 18.8%，编码子代理 1.03 亿占 22.7%。
- 关键判断：token ≈ 工作量 × 每回合上下文。合并不会让工作消失，只是换同一会话做；边界 compaction 之后，子代理「从零开始」的上下文优势已经不存在。真正的净省是交接回合、报告序列化、复核后重新读同一批文件；真正失去的是只读隔离与报告—修复分离。
- 复核后主代理的开销很大：error-union 报告回来后 18 回合 441 万 prompt，是复核子代理的 2.8 倍，其中相当一部分是重新读复核读过的文件；合并能吃掉这部分重复读取，但也会让「复核」变成边看边改。
- 结论：对成本是第二位的（个位数到十几个百分点），对体验与工程复杂度是第一位的；作为独立任务更合适，本任务先落 compaction，再用同一套口径量出各阶段真实占比。
- 已定（2026-11-28）：保留子代理，不合并。用户认可「报告—修复分离」的价值；合并若要做，单独立项。

## 被否与暂缓

- 「请求期裁消息（`context` hook）」：零调用但会引入请求期魔法；与手动 `/compact` 叠加时，按最近交接裁剪会把用户压缩出来的摘要一起裁掉；截断后首个消息可能以 assistant 开头，容易被模型误读。降为备选。
- 「先裁后压叠加」：只省下压缩后的少量溢出，收益与复杂度不成比例。
- 「节点间新会话」：要迁移 `active/<sessionID>` 标记与命令入口，用户还得切换会话，改动和体验代价都大。
- 「模型分级」：只降单价不降 token 量，和本次目标不是一回事，放后续。
- 「把判据 12–14 降为建议」：主要影响复核注意力与回合数，不减少读取量；输出 token 只占复核总 prompt 的 0.5%，收益小，等主会话与读取两项落地后再看。
- 「跨任务复用复核包 / 改 read 工具」：收益无法在本仓库内验证，暂缓。
