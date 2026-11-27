# 方案：tool-opti

> 记忆：`docs/memory/tool-opti.md`

> 工作流状态：知识已沉淀

## 目标

把复核通过/不通过的状态推进改为由 `waypoint_message` 的结构化结论驱动，收窄该工具的可见范围，并把“讨论期待决策点同步进 plan”写进约定提示词。

## 待决策

- 无

## 实现思路

需求 1 的盘点结论是：方案复核与实现复核目前都由主代理读完子代理的自然语言结论后自己改状态行；编码结果在 `/code --auto-review` 下已经走 `auto-review.result`，普通 `/code` 的汇报不承载状态推进。因此新增 `plan-review.result` 与 `code-review.result` 两个 topic，由主代理在复核收尾时分别调用，payload 都是 `{task, conclusion: "pass" | "fail"}`；插件校验调用方就是当前激活会话、`task` 与激活标记一致后，按 topic 决定要写回的状态值。编码结果沿用现有 `auto-review.result`，不改变其形状与自动推进语义。

两个 topic 的 `pass` 只接受各自对应的复核态（`方案复核中` / `实现复核中`），复用现有“重读确认状态未变、只替换状态值”的那一段，分别写 `方案复核通过` 与 `实现复核通过`；不要直接调用整个 `runTransitionCommand`，它会再次 synthetic 投递复核提示，造成重复。已经是目标通过态时幂等返回成功，其它状态返回工具错误且不写文件。`fail` 只校验当前仍在对应复核态，返回成功但不改状态。主代理只在“可以落通过态”时调用 `pass`；如果复核结论是通过但需要改行为、本轮不能落通过态，就不调用工具，保持复核中并报告建议重跑。并发改状态时与现有命令一样停下报错，不覆盖，这样“通过”不再依赖模型手改 plan，状态推进与既有门禁共用同一套原子写。

两个复核提示词的 intro、复核协议、主代理处理与交付前自检里，所有“由本提示词写回”“写状态行”“重读状态行”都改成“由插件按 topic 写入”；保留 `方案复核通过` / `实现复核通过` 等状态值字面量，以维持“状态值写死在本提示词里”的表述。结论确定后调用 `waypoint_message`，`topic` 与当前复核一致（`plan-review.result` 或 `code-review.result`），通过传 `conclusion: "pass"`、不通过传 `"fail"`；需要改行为而本轮不能落通过态时不调用工具，保持复核中并建议重跑。原有“通过后只修非语义项、代码有改动先重跑测试”的先后顺序保持不变，上报发生在这些判断之后。

需求 2 在 `context` hook 开头做可见性判定，唯一依据是会话标记：`/plan-start` 往 `active/<sessionID>` 写入，`/plan-close` 删除，`session.deleted` 兜底。分支只有四种：本会话有标记 → 注入约定并保留工具；本会话无、父会话有 → 只保留工具、不注入约定；两边都无 → `delete event.tools["waypoint_message"]`；父会话查询或父标记读取失败 → 只保留工具（fail open）。本会话标记读取失败沿用现有行为停止本次请求。父会话只查一层，与 auto-review 处理器解析调用方父会话的现有语义一致。判定只读标记与 `session.get` 的元数据，不再 stat plan/memory；关闭时删标记失败不会在下一次请求重试，只在会话删除时再清，手动删任务文件同理。工具描述与 schema 合计 541 字符，粗估每次请求多 300–400 tokens；收窄后只有激活任务期间的主会话及其子代理需要支付，关闭并清理标记后自动恢复隐藏，工具仍全局注册，不在请求组装之外新增存储或开关。

约定提示词的「各节职责」里给 `## 待决策` 补一句：讨论中一出现需要人拍板的分岔，先写进本节再继续，不要只在对话里问；答完后仍按现有规则改到要动的那几节并删除。这样讨论期的岔路在 plan 文件里始终可见，人不必回翻对话。

## 范围

**不做**

| # | 内容 |
|---|---|
| 1 | 不迁移普通 `/code` 的编码子代理最终汇报（没有自动复核时由人手工运行 `/code-review`，不需要结构化上报） |
| 2 | 不改变 `auto-review.result` 的 payload，也不改变 `ok` 推进、`fail` 不改状态的语义 |
| 3 | 不按 agent id 或 agent mode 配置可见性，不新增可见性开关 |
| 4 | 不让复核子代理直接上报并写状态；结论由主代理在修完或判定后上报 |
| 5 | 不改复核判据、状态值、命令门禁与执行顺序 |
| 6 | 不新增插件自有存储、队列、重试或消息历史 |
| 7 | 不改存储 key 前缀 `active/`（storage 已按插件隔离） |
| 8 | 不把标记再按项目分层（session id 已全局唯一） |
| 9 | 不在 `context` hook 里检查 plan/memory 是否存在；标记由 `/plan-start` 写、`/plan-close` 删、`session.deleted` 兜底，关闭失败或手动删文件后不在下一次请求重试清理 |
| 10 | 不缩短工具描述来省成本（本任务用可见性裁剪） |
| 11 | 不迁移主代理给用户的最终自然语言报告 |

**落点**

| 路径 | 做什么 |
|---|---|
| `global/index.ts` | `context` hook 只按会话标记判定可见性；两个复核 topic 的处理器；复用状态重写的原子段；关闭失败提示与标记生命周期一致；头部注释改为插件写入；工具描述占位 |
| `global/message-tool-description.md` | 增加 `plan-review.result` 与 `code-review.result` 的 topic 与 payload 说明 |
| `global/message-tool-schema.json` | 同步 topic 与 payload 描述 |
| `global/plan-review.md` | intro、复核协议、主代理处理、交付前自检里所有写状态表述改为插件写入；通过/不通过改为 `plan-review.result` 上报 |
| `global/code-review.md` | intro、复核协议、主代理处理、交付前自检里所有写状态表述改为插件写入；通过/不通过改为 `code-review.result` 上报 |
| `global/index.test.ts` | 覆盖新 topic、幂等/错状态/错任务/无标记、可见性判定、提示词绑定、关闭失败提示 |
| `global/plan-start-conventions.md` | `## 待决策` 补“讨论中先写进本节”的规则 |
| `global/plan-start-conventions.test.ts` | 绑定 `## 待决策` 的讨论期规则 |
| `global/status.ts` | 两条状态注释改为“通过态由插件写入”，不动门禁逻辑 |
| `docs/waypoint-design.md` | 更新工具声明、可见范围与状态表中两条写回说明 |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | `waypoint_message` 的 topic 只有 `auto-review.result` | 新增 `plan-review.result` 与 `code-review.result`，payload 均为 `{task, conclusion: "pass"\|"fail"}`；`pass` 在对应复核态写通过态并幂等，`fail` 不改状态；需要改行为而本轮不能落通过态时不调用工具，保持复核中；`auto-review.result` 不变 | 执行复核的主代理（含 `--auto-review` 自动进入的复核） | 新增（回退：移除两个 topic 与提示词里的调用，恢复主代理手改状态行） |
| C2 | 工具·CLI | `waypoint_message` 对所有项目、所有 agent 可见 | 仅当前会话或其父会话存在 `/plan-start` 写入的 `active/<sessionID>` 标记时可见；`/plan-close` 删除标记后隐藏，`session.deleted` 兜底；不再因任务文件缺失自动清标记，关闭失败或手动删文件不会在下一次请求重试；其它请求从 `event.tools` 删除 | 所有使用 OpenCode 的会话 | 破坏（未 `plan-start` 的会话里不再可见；`to: "parent"` 在该场景不再可用，当前无消费者；回退：恢复含文件存在性清标记的旧 hook） |
| C3 | 工具·CLI | 复核通过后由主代理重读并只改状态值 | 由 `plan-review.result` / `code-review.result` 的 `pass` 在插件内完成同一改写 | 执行复核的主代理 | 兼容（状态值与门禁不变，仅写入通道改变；工具不可用或报错时停下报告，不手改） |

## 后续待办

- 无
