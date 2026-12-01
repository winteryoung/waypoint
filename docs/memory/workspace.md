# Working memory: workspace

## Research: CPB badge rendering

- Payback 计算全在 `global/compact-maturity.ts`（135 行，纯函数）：`isHandoffCompaction` :54 用 `HANDOFF_SUMMARY_MARKER = "Triggering command: /"` :16 识别交接压缩；`promptTokens` :63 = `input + cache.read`；`computePayback` :88–124 取最后一条交接压缩，基线为压缩前最近 assistant 的 prompt（`lastAssistantPrompt` :67），分母是压缩后第一轮 `input × input 价`（:115–117），分子是之后每轮 `max(0, baseline - prompt) × cacheRead 价`（:118–119），最后 `Math.min(1, saved / cost)`（:123）封顶。所以"100%"就等于返回值 `=== 1`，不需要新阈值。
- 颜色：`paybackColor` :127 从 `GRAY #9ca3af` 到 `GREEN #22c55e` 线性插值，输入先 clamp 到 [0,1]。
- 徽章常量：`PAYBACK_BADGE_TEXT = "CPB"` :19；文字色 `BADGE_TEXT_COLOR = "#000000"` 在 `global/tui.tsx:16`，注释说明黑字在全灰→绿区间对比度 ≥8:1——说明本项目习惯用固定色而非主题色。
- 渲染：`global/tui.tsx:87` `Plugin.define` → `context.ui.slot({ append: "prompt.footer", render })`；`render` 里 `progress()` 先判 `props.sessionID` 与 `session.parentID`（子会话不显示），再取 `data.location.model.list()` 作为价格表；DOM 是 `<Show when={progress() !== undefined}><text fg=... bg=...> CPB </text></Show>`（:114–121）。价格表取档在 `pricesFor` `tui.tsx:49–77`：同 provider/model 行，取 `tier.size <= promptTokens` 里最大的档，否则无 tier 那行；查不到返 undefined。
- 槽位契约：`node_modules/@opencode/plugin/dist/tui/context.d.ts:136-181`，`prompt.footer` 输入为 `{ sessionID?, mode, showDetails }`；`SlotClaim` 支持 `prepend/append/before/after/replace`（:203-235）。除 `text` 外宿主还注册了 `box`：`node_modules/@opentui/solid/src/elements/catalogue.d.ts:31-54` 的 `baseComponents` 里有 `box`、`text`、`span` 等。
- 边框 API：`BoxRenderable`（`node_modules/@opentui/core/renderables/Box.d.ts:7-24`）支持 `border?: boolean | ("top"|"right"|"bottom"|"left")[]`、`borderStyle?: "single"|"double"|"rounded"|"heavy"`、`borderColor?: string | RGBA`、`padding`（`Renderable.d.ts:63-69`）。只给左右两侧可实现单行竖线框，整圈会给徽章加 2 行高度。
- 主题：`context.theme: ResolvedTheme` / `themeMode: "dark" | "light"` 可用（`context.d.ts:491-492`），但 `@opencode/theme` 本身未安装到 node_modules，无法在类型/测试里直接引用其字段名；取色只能走 `context.theme` 的已知字段，风险未验证。
- 测试：`global/compact-maturity.test.ts`（144 行）覆盖 computePayback 的 6 个场景、paybackColor 端点与单调性、`PAYBACK_BADGE_TEXT` 字面值（:140-143）。`tui.tsx` 没有单测（vitest 只跑 `*.test.ts`，`package.json` `test: vitest run`）。
- 文档：`README.md:49-53` 有 "Compaction payback (CPB)" 段，描述灰→绿与显示条件；`docs/compaction.md`/`docs/waypoint-design.md` 未提及徽章。

## Research: pre-compaction payback breakeven (background only, not implemented)

- 结论：本任务不做预判提示；以下为讨论中算出的账，留作日后需要时的起点。
- 盈亏平衡轮数 $N^* = S \cdot p_{in} / ((P - S) \cdot p_{cr})$。推导：压缩后第 $k$ 轮与不压缩的第 $k$ 轮 prompt 差恒为 $P - S$，每轮增长量 $g$ 两边同速累加而被消掉，故 省 $= N(P-S)p_{cr}$、付 $= S \cdot p_{in}$。与 `computePayback` 的分子分母同构（`global/compact-maturity.ts:115-123`），差别只是把"已发生轮数"换成"需要轮数"。
- 价格比 $p_{in}/p_{cr} = 0.15/0.003 = 50$（`docs/compaction.md:90` 的回归价），$S \approx 15{,}908$ 中位（`docs/compaction.md:69`），故 $N^* \approx 800{,}000/(P-16{,}000)$。
- 实测参照：$P$ = 32k→$N^*$ 50；48k→25；80k→12.5；160k→5.6；256k→3.3；320k→2.6。压缩前最大 prompt 305k（`docs/compaction.md:43`）⇒ 2.6 轮。即"$N^* \le 5$"这一档要求 $P \gtrsim 160k$。
- 数据可得性（无需新增统计）：$P$ 由 `data.session.message.list` 中最后一条 assistant 的 `tokens.input + tokens.cache.read` 得到，正是 `lastAssistantPrompt` 的取数（`compact-maturity.ts:67`）；价格经 `pricesFor` 按 $P$ 选档（`global/tui.tsx:49-77`）；$S$ 可用本会话上一次压缩后首轮实测，无历史时取 16k 常量。
- 前置条件耦合：`/fast-compact` 仅主会话、且要求 plan `## Goal` 非占位（`global/commands.ts:503-516`）；预判提示必须挂同样条件，否则会指向跑不起来的命令。
- 显示条件冲突：徽章现在只在存在交接压缩时出现（`computePayback` 无压缩即 `undefined`，`compact-maturity.ts:99`；`README.md:53` 明写 "only after a waypoint compaction"），压缩前提示必须改这个条件。
- 已识别副作用：$P$ 单调增长 ⇒ 越过阈值后提示会持续亮到压缩为止；`prompt.footer.status` 槽存在且输入同 `prompt.footer`（`node_modules/@opencode/plugin/dist/tui/context.d.ts:170`），可作为第二个挂载点。

## Decisions (resolved with the human)

- **预判徽章最终不做**：讨论到阈值时发现人肉盯上下文用量（80–90k 那个档）已够用，且人的判断能覆盖"是否新话题 / 还要跑几轮 / 是否准备走"徽章拿不到的信息。下面的预判决策作废，只留作记录。
- 边框形态选"左右竖线、单行"：脚注只有 1 行高，整圈会撑成 3 行并把提示词脚注推高；反白不算"框"。只画左右两侧，`BoxRenderable` 的 `border: ["left", "right"]` 即可，不改变高度。
- 颜色选固定深色常量：贴合 `BADGE_TEXT_COLOR = "#000000"` 的既有风格，实现零风险；`@opencode/theme` 未安装，走主题的字段名无法在编译期验证。
- 颜色从 `#000000` 改为深绿 `#15803d`（2026-12-01）：边框单元格显示的是脚注背景色，黑底上纯黑对比度只有 1.06:1，等于看不见，第一版等于没做。改用 green-700 后在 `#0a0a0a` 上是 3.95:1、在纯黑上 4.19:1，达到非文本图形 3:1 的可见下限，同时仍明显深于满格徽章的 `#22c55e`。green-900/800（`#14532d`/`#166534`）对比度仅 2.2/2.8，测过但不够，已否掉；测试里加了一条对比度断言，防止再退回不可见的颜色。
- 已付清判定不引入新阈值，直接复用 `computePayback` 的 `min(1, …)` 结果（`=== 1`），避免"两处定义 100%"漂移。

## Withdrawn decisions (pre-judgement badge, kept for record)

- ~~范围：`/fast-compact` 收益预判并入本任务，Goal 随之扩大~~
- ~~形态：另起一枚独立预判徽章挂在 `prompt.footer.status`~~
- ~~出现条件：只要 $N^*$ 达到阈值就亮~~
- ~~阈值：$N^* \le 5$（$P \gtrsim 160k$）~~
- ~~持续存在：越过阈值后一直亮到实际压缩~~
- 作废原因：$N^* \le 5$ 对应 $P \approx 160\text{k}$ ≈ 1M 窗口的 16%，而人肉盯的 80–90k 是 8–9%（约 11–12 轮），两档相差一倍多；说明该阈值离实际手感太远，做出来不会被使用。
