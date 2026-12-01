# Working memory: workspace

## 现状与口径

- 数据库 `C:/Users/Administrator/.local/share/opencode/opencode.db`，表 `session_v2` / `session_message`（`type`、`seq`、`data` JSON）/ `session_part`（`type` ∈ `tool` / `text` / `reasoning`，`data` JSON）。
- 分析窗口：`directory` 含 `waypoint`、`session_message.time_created >= 1795880121000`（docs/compaction.md 的分界点）；助手 turn 共 3,507 个、56 个会话、实际账单 $2.90。
- token 与成本口径沿用 docs/compaction.md §4：prompt = `tokens.input + tokens.cache.read`；单价由回归得 $0.15/M 未缓存输入、$0.003/M 缓存读、$0.60/M 输出+推理（未缓存:缓存 = 50:1）。
- 计费拆分（实测）：prompt 50.3%（其中未缓存 28.7%、缓存读 21.8%）、推理 30.2%、非推理输出 19.5%。

## 关键测量

### 成本结构（窗口内 $2.90）
| 项 | 占比 |
|---|---|
| 缓存读 prompt | 21.8% |
| 未缓存 prompt | 28.7% |
| 推理输出 | 30.2% |
| 非推理输出 | 19.5% |

- 缓存命中率 97.4%，未缓存只占 token 的 2.6% 却占账单 28.7%；任何打破前缀缓存的改动都按 50 倍计价。
- 每条 turn 中位 prompt 19,049 tokens、p90 60,650；输出+推理中位 208、p90 2,431。

### prompt 成分（compaction 之后的活跃窗口）
- 按字符：工具输出 47.9%、工具输入 8.2%、助手文本 2.4%、推理 41.5%。
- **推理会被回灌**：相邻 turn 的 prompt 增量 ≈ 上一 turn 的 `reasoning` 字符 / 3.5（含推理回归 r²=0.93，不含 r²=0.64；样本对 3,092 个，只取两次助手调用之间没有 user/synthetic/compaction 的对）。
- 结论：历史 reasoning 是 prompt 里最大的一块可无损去掉的内容。

### 工具输出分布（窗口内 4,517 次调用、9.67M 字符）
| 工具 | 输出字符 | 调用 | 均值 | 最大 |
|---|---|---|---|---|
| read | 11.2M（全历史） | 3,095 | 3,628 | 59,084 |
| shell | 5.9M | 2,355 | 2,509 | 51,379 |
| grep | 1.3M | 830 | 1,581 | 16,009 |
| webfetch | 0.53M | 32 | 16,536 | 51,357 |
| execute | 0.36M | 162 | 2,234 | 51,243 |

- 精确重复调用（同 name + 同 input）365 次 = 8.1% 调用、1.10M 字符 = 11.4% 输出字符；几乎全是重复 read 同一文件。
- 长时间 idle 后恢复不造成缓存穿透：>30 分钟间隔的 turn 只有 5 个，未缓存 0.00M。

### 场景模拟（窗口内，以实际 $2.90 为分母）
模型：每块内容首次按 0.15/M 读入，之后按 0.003/M 随 turn 携带，携带到下一次 compaction 或会话结束；字符/token = 3.5。

| 手段 | 节省 |
|---|---|
| 工具输出全部消失（理论上限） | 23.2% |
| 字符上限 16k / 8k / 4k / 2k / 1k（按单次调用） | 2.4% / 5.5% / 9.9% / 14.2% / 17.7% |
| 行数上限 500 / 300 / 200 / 100（全部工具） | 1.0% / 2.6% / 4.5% / 8.1% |
| 不再回灌任何历史 reasoning | 13.1% |
| 只保留最近 2 个 turn 的 reasoning | 12.6%（但见下，不可用） |
| 去掉全部重复工具调用 | ~2.6% |
| 组合：不回灌 reasoning + 工具输出 300 行 / 8k 字符 | ~18% |

**保留最近 N 轮 reasoning 不可用**：缓存只认从第一个 token 起的最长公共前缀。删除点在第 t−N 轮（靠近尾部，不是前部），但删除点之后的全部内容都会前移，于是每轮都要重算最后 N 轮那一段。实测每轮该段为：最后 2 轮 3,354 tokens、最后 3 轮 4,971 tokens；按 0.15/M 计，整个窗口重写成本 $1.62–$2.31，而 keep-2 省下的只有 $0.37，净亏 4–6 倍。只有"从不发送 reasoning"时序列才稳定。两者只差 0.5 个百分点。

**工具上限实测分布（read，1,476 次）**：行数 p50=51、p90=192、p99=557、最大 1,586；超过 2,000 行的调用 0 次，所以 2,000 行上限节省为 0。

### DCP 类"剪旧输出"的缓存经济学
- 剪掉旧内容省下的是缓存读价 0.003/M；每次剪枝要让剪点之后的前缀按 0.15/M 重写一次 = 同一块内容 50 个 turn 的缓存读成本。
- 窗口内每个阶段平均 62 个 turn（3,507 / 56），一条输出从"被剪"到阶段结束通常只剩 20–40 个 turn，因此逐轮滚动剪枝在该定价下净收益 ≈ 0 或为负。
- 源码依据：`node_modules/@opencode/ai/dist/schema/options.d.ts:93` 有 `ReasoningEfforts`；`schema/messages.d.ts:233` 的 `ReasoningPart` 就是 `context` 钩子里可以删掉的部分；waypoint 已有 `global/hooks.ts:137` 的 `ctx.session.hook("context", ...)`，可直接改 `event.messages`。
- **确定性截断不破坏缓存**：只要同一条工具结果在每次请求里都截到同样长度（与时间、轮次无关），出站序列的前缀就稳定，因此截断可以在 `context` 钩子里做，无须改内置工具；反之任何"超过 K 步就剪"的规则都会移动删除点。
- DCP 官方自述缓存命中 90%→85%（[README](https://github.com/Opencode-DCP/opencode-dynamic-context-pruning)）；本机命中率 97.4%，相对损失更大。

## 插件调研（2026-12 快照）
- `@tarquinen/opencode-dcp`（DCP）：模型驱动的 `compress` + 去重 + 错误清理；只改出站请求，不改历史。发展重心已转向 Sleev。
- `@skybluejacket/opencode-context-compress`：每轮把最新 10 步之外的旧工具输出替换成 stub，无模型调用；README 明确按"重读成本 ≥ 2/3 重写成本"才剪。
- `opencode-compaction-plugin`、`fast-jev-opencode`、`opencode-cache-compact` 属同一族：改写出站请求 / 增强 compaction。
- 对本项目的意义：DCP 的收益上限就是上表"工具输出全部消失"的 23.2%，且真实实现要付缓存重写与模型调用成本；而"不回灌 reasoning"这一块 DCP 不做，收益 13.1% 且无缓存代价。

## 剩余空间（本轮之后）

- 本轮预计省 18%–20%（reasoning 13.1% + 截断约 5% + 去重约 2.6%，有重叠）。
- **effort 已经是 low**：窗口内 7,496 个 turn 全部 `variant=low`，推理仍占输出 token 的 58%，占账单 30.2%。按阶段拆（占原始账单）：Discussing 18.3%、Plan review 6.2%、Implementation review 2.9%、Capture 1.5%、Coding 1.3%。
- 各阶段成本：Discussing 58.3%、Plan review 17.4%、Implementation review 11.3%、Capture 7.1%、Coding 5.9%。
- turn 数：二次而非指数（docs/compaction.md §1）。阶段内第 1–10 轮平均 prompt 25,364、第 70+ 轮 163,542；prompt 成本/轮从 $0.000076 升到 $0.000491。
- 主动 compaction 回本估算：压缩一次约 $0.003（摘要调用 + 新前缀重写），中段压缩省下的后半段约 $0.0045，基本打平，不建议。
- 未缓存爆发（>10k 的 turn 共 75 个、占账单 10.4%）：只有 26 个（2.9 个点）紧跟 compaction；其余 49 个（7.5 个点）是大工具结果/大输入，正是截断的对象。"waypoint 注入破坏缓存"的判断不成立。
- 子代理：26.4% 的子会话成本来自历史任务的实现子会话；改为不使用子代理后此项自然消失，不作为降本项。
- 修正后的判断：不碰 discussing 推理，本轮后再拿 5% 左右（累计约 23%）；discussing 也用 `none` 才到 40% 左右，但那是拿质量换钱。

## `/fast-compact` 设计与代价

- 复用 `global/session.ts:172` 的 `compactBeforeHandoff`（写 marker + `ctx.session.compact({delivery:"queue"})`），摘要沿用 `prompts/handoff-summary.md`，无模型调用。
- 实测一次压缩的固定代价：压缩后首轮未缓存 9,676 tokens ≈ $0.00145（另有 9,120 tokens 命中缓存）；回本约 8–10 轮，阶段还剩 30 轮时净省约 $0.004；每阶段用一次约值窗口账单的 7.5%。
- 风险：固定摘要只带 task/status/command/路径/Goal，其余全丢。`plan-start-conventions.md` 要求讨论阶段持续更新 plan/memory，实施阶段以 plan/memory 为唯一事实来源，因此手工压缩的前提成立；仍保留三道守卫：有活跃任务、主会话、Goal 非模板占位符。
- 命令不产生模型回合、不改状态；注册排在状态命令之后，README 命令表与 `readme-tables.test.ts` 的 `COMMAND_SEQUENCE` 必须同步。

## 评审修正（fast plan review）

- **缓存命中率比值不能当验收**：命中率 = 缓存读 / prompt token。本改动去掉 reasoning 后 prompt 缩小约四成，而每轮新产生的未缓存输入不变，比值按构造就会从 97.4% 掉到约 95.6%，与"前缀是否被破坏"无关。改为"同口径窗口内未缓存输入 token 总量不高于基线"，它直接度量前缀失效（前缀坏一次就会在未缓存侧体现）。
- **去重必须保留首次出现**：原"只保留最新一份"意味着每来一个新的重复，旧位置就从原文变成指针，删除点在第 p 条且其后的全部内容前移，该次请求从 p 起重写一次（尾部 20–60k token ≈ $0.003–0.009/次，365 次重复远超去重省下的 $0.075）。保留首次出现时，指针只加在尾部新位置，旧消息永不改变。
- **去重按原文判定、截断在去重之后**：否则两条不同的大结果截断到同一前缀会被误判为重复，丢掉真实内容。
- **Scope 措辞**：新增 `/fast-compact` 会触发压缩，原"不改 compaction 策略"容易被读成自相矛盾，改为"不改自动 compaction 策略与摘要来源"。

## 范围追加（Plan approved 之后）

- 合并"串行确认的轮次成本"：讨论阶段对 `## Open decisions` 的逐条确认是唯一强制多轮次的规则；阶段内第 70+ 轮平均 prompt 163,542，每多一轮约 $0.0009。
- 改动面只有 `global/prompts/plan-start-conventions.md:12` 一条：独立项一批、依赖项逐条，含糊答案仍停留原项；写回、删项、`- None` 等收敛规则不变。
- 不扩散到 `plan-sediment`：它的逐条是逐项判断"why code and tests cannot stop it"并逐项记录，语义不同。
- review 提示词（`plan-review.md:54`、`code-review.md:68`）只引用 conventions，不重复定义，改一处即可。
- 计划当前状态为 `Plan approved`（评审报告写入），本追加需要重跑 `/plan-review` 才会重新批准。

## 范围追加（第二轮：sediment、报告复述、footer）

- **sediment 也批量化**：`global/prompts/plan-sediment.md:16-18` 与 `:49-52`、`plan-sediment-conservative.md:18` 是除讨论规则外唯一强制逐条确认的地方；候选的 content → 目的地、why code and tests cannot stop it、about N lines 正好是人在计划文件里需要看的信息，所以把待确认项写进 `## Open decisions` 再一批确认，对话里不再复述。
- **报告不复述待决项**：`plan-review.md:54` 与 `code-review.md:68` 都写着 "list them in the report too"；改成只指向计划文件。
- **footer 可行**：本机已有同构先例 `~/.config/opencode/plugins/opencode-cny-cost/`，同目录 `index.ts` + `tui.tsx` 即可被加载；`tui.tsx:51-67` 用 `context.ui.slot({ append: "prompt.footer" })`。
- TUI 可用数据：`@opencode/plugin/dist/tui/context.d.ts:38-72` 的 `context.data.session.message.list(sessionID)` 与 `cost(sessionID)`，`:480` 的 `context.ui.slot`；`@opencode/client/.../types.d.ts:3881-3908` 助手消息带 `tokens`（input / cache.read），`:1471-1487` 压缩消息带 `summary` / `reason` / `cost` / `tokens`。
- **压缩来源可区分**：`global/prompts/handoff-summary.md:7` 的固定摘要含 `Triggering command: /<command>`；fast-compact 与各处交接压缩都会带这一行，自动压缩与用户手动 `/compact` 用模型摘要，不带。
- **回本口径**：用压缩前最后一条助手消息的 prompt 当尺子，压缩后逐轮按 `max(0, 压缩前 − 当前)` 累计节省（缓存单价 0.003/M），除以压缩代价（压缩后首条消息的未缓存 token × 0.15/M）。压缩后的 prompt 会重新长大，用压缩后的值当尺子等于自比，永远 0；用压缩前的值只会低估、不会虚报。下一次压缩会重置基线，所以跨压缩累计没有意义——这也是 D1 的由来。
- **价格不写死**：`ModelInfo.cost`（`@opencode/client/.../types.d.ts:3313-3346, 1054-1065`）带 `input` / `output` / `cache.read` / `cache.write` 每 M 单价和可选的上下文档位；TUI 的 `context.data.model`（`@opencode/plugin/dist/tui/context.d.ts:110`）可取到。各轮的单价按该轮 `message.model` 查，换模型后自动跟随；查不到就隐藏区块，不猜。
- 之前记的 0.15 / 0.003 每 M 只是本窗口的回归值，只用于上面那些全局估算，不进入 footer 的实现。
- **D1 定为 A**：每一次 waypoint 固定摘要压缩都付同样的"重建新前缀"成本、也都按同一规则省，进度就该跟着最近一次压缩重置；只算 `/fast-compact` 会让每次阶段交接后 footer 变空，容易被当成坏了。
- **CPB = compaction payback**，只显示徽标不显示百分比（footer 在竖排终端里已经很挤）；底色 `#9ca3af` → `#22c55e` 线性插值，文字黑色：黑字对两端底色的对比度约 8.3:1 与 9.2:1，白字只有 2.5:1 与 2.3:1，所以只能黑字。README 单独加一节解释，不能塞进 `## Commands` 的表（`readme-tables.test.ts:101` 要求表的第一列恰好等于注册顺序）。
- 安装脚本镜像整个 `global/`，`tui.tsx` 会随包发布；`tsconfig.json` 已 include `global/**/*.tsx` 并设 `jsx: react-jsx` + `jsxImportSource: @opentui/solid`，`solid-js` 与 `@opentui/solid` 作为 devDependencies 只用于本地类型检查（与 cny-cost 的 tsconfig 同构），运行时仍由宿主解析。
- 假设宿主按入口同目录找 `tui.tsx`（cny-cost 是"根入口 + 根 tui.tsx"的同一形态，waypoint 是"`global/index.ts` + `global/tui.tsx`"）；若宿主实际按包根查找，需要调整放置位置，实现时先用一个最小改动验证。

## 评审修正（fast plan review 第二轮）

- **共享规则只能定义一次**：`AGENTS.md` 要求各 review 模式共享的规则放在 `global/prompts/review-conclusion-common.md`，mode 提示词不得复述。原计划把"报告不复述 `## Open decisions`"分别写进 `plan-review.md` 与 `code-review.md`，等于同一规则定义两处；本轮改为在共享文件定义一次，两个 mode 删掉各自的复述句并引用。
- **sediment 只写条目、不复制确认规则**：`## Open decisions` 的确认规则只有 `plan-start-conventions.md` 一处定义，`plan-sediment.md` 只负责把候选写进该节并引用规则。实现时需确认 `/plan-sediment` 的提示词在运行时是否带上了这份约定；没带上就用占位符注入同一份文本，不复制规则内容。
- **Approach 去掉理由**：删掉"前缀才能保持稳定"与"用压缩前的值只会低估、不会虚报"两句（理由留在 memory `回本口径` 条）；补了一句改动分块的概述，符合 `## Approach` 的写法约定。

## 实现记录（coding）

- 出站预算落在 `global/context-budget.ts`（纯函数）与 `global/hooks.ts` 的 `context` 钩子；只在"本会话有激活标记"或"父会话有激活标记"时改写，普通 OpenCode 会话保持原样（钩子注释里写明）。
- 幂等靠三处：去重指针带 `[waypoint] duplicate` 前缀并在下一轮跳过；`read` 截断后编号行仍为 300 行，第二轮不再变化；`shell` 头尾各 3,900 字符 + 标记 < 8,000，第二轮不再触发。
- 去重键是工具结果原文（`text` / `error` / `content` 拼接 / `json` 序列化）；命中后把该位置换成一行的 text 指针，指向首次出现的 tool call id。截断在去重之后执行，且只改 `read` / `shell` 的单段文本。
- `/fast-compact` 复用 `compactBeforeHandoff`；该函数改为返回"是否成功排队 compaction"，交接路径忽略返回值，`/fast-compact` 在未排队时抛错，避免用户点了命令却毫无反馈。
- **宿主 TUI 入口解析**：`node_modules/@opencode/plugin/dist/host.js:6-42` 显示，本地目录若 `package.json` 同时有 `name` 和 `exports`，按 `name/tui` 经 exports 解析；否则回退到目录根的 `tui`。因此 `package.json` 必须新增 `"./tui": "./global/tui.tsx"`，否则 npm 安装的包找不到 TUI 入口（本地镜像目录没有 package.json，回退到 `tui.tsx` 仍可用）。
- `global/tui.tsx` 已在 `tsconfig.json` 的 include 内，配合 devDependencies 的 `solid-js` / `@opentui/solid` 与 `jsx: react-jsx` / `jsxImportSource: @opentui/solid` 走完整类型检查；文件头的 pragma 也保留同一导入源。两包只用于开发期，运行时入口仍由宿主解析。
- 回本除数取压缩后首条有 tokens 的 assistant 消息的 `tokens.input`（未缓存）× 该消息模型的 `input` 单价；每轮节省取 `max(0, 压缩前 prompt − 当前 prompt) × cache.read`。任一轮缺模型或缺价目就返回 undefined（隐藏徽标）。
- 新增测试：`context-budget.test.ts`(11)、`compact-maturity.test.ts`(11)、`index.test.ts` 的钩子改写/fast-compact 用例；`vitest run` 315 通过，`tsc --noEmit`（含 `tui.tsx`）无错误。

## 复现
```sql
-- turn 成本与 token
select session_id, time_created, seq,
  json_extract(data,'$.tokens.input') inp, json_extract(data,'$.tokens.cache.read') cr,
  json_extract(data,'$.tokens.output') out, json_extract(data,'$.tokens.reasoning') rea,
  json_extract(data,'$.cost') cost
from session_message where type='assistant' and json_extract(data,'$.cost')>0;
-- 部件字符数
select sp.type, sum(length(sp.data)) from session_part sp group by sp.type;
```
模拟与回归脚本为一次性 Node 脚本（`node:sqlite`），口径见上；关键结论对字符/token 取 3.5 与单价回归斜率不敏感（±10% 内结论不变）。
