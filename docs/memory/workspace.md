# Working memory: workspace

## CPB 口径下的交接压缩回本测量（2026-12-01 快照）

数据源 `~/.local/share/opencode/opencode.db`，只读。按 `global/compact-maturity.ts` 的同一公式重算：成本 = 压缩后第一轮 `input` × 输入价；收益 = 之后每轮 `max(0, 压缩前 prompt − 当前 prompt)` × cache-read 价；上限 1。价格用库内 24,349 条 deepseek 轮次回归确认：$0.15 / $0.003 / $0.60 每百万，无分档。

- 每段测量的终点取"下一次压缩"，因为下一次压缩会把上下文重置，之后的阶段不继承上一段的小上下文。
- `/plan-sediment` 共 28 次：完全回本 7 次（25%），回本中位数 0.70，四分为 0.21 / 0.70 / 1.00，净额合计 ≈ −$0.008。
- 中位压缩前 prompt 39,153，压缩后首轮 17,072，中位 15 轮后即遇下一次压缩或会话结束。
- 其它交接：`/plan-start` 回本中位 1.00（7/13 回本），`/plan-review` 0.52（9/32），`/code-review` 0.10（5/29）。
- 沉淀压缩之后：16 次会话结束，10 次接下一轮的 `/plan-start`（该处还会再压缩），2 次是短暂重跑。没有任何阶段继承它的小上下文。

## 结论与取舍

- 盈亏平衡轮数 ≈ 50 × c / (b − c)，c≈17k、b≈39k 时约需 39 轮，实际中位 15 轮；只有压缩前上下文很大（≈90k）或沉淀阶段很长时才回本。
- 取消沉淀压缩的代价：每轮约多花 $0.001（15 轮 × 22k token × cache-read 价），远小于收益差异，整体是几厘钱级别的权衡。真正的理由是：这是本轮最后一次压缩，没有下游受益者，而它的灰色徽章会一直留在轮末。
- 被否的选项：按压缩前大小设阈值——会留下"有时绿有时灰"的状态依赖，且仍需解释；直接改 CPB 口径——等于隐藏测量结果。

## 已定范围

- 只关 `/plan-sediment` 的压缩；`/code-review` 的回本问题留作 follow-up，不在本任务内。
- 不引入阈值判断：压缩点仍是固定的交接点。
- 去重修复并入本任务：只对 `read`/`shell` 且 payload ≥ 1,000 字符生效。

## 工具输出去重的事实

近两天 waypoint 会话里完全相同的 payload（同一会话内第二次出现起计）：

- `edit | Edited docs/plan/workspace.md (1 replacement)` 111 次、`docs/memory/workspace.md` 47 次、`global/index.test.ts` 42 次、`docs/compaction.md` 30 次……
- `shell | (no output)` 31 次、`grep | No matches found` 15 次、`write | Wrote file successfully` 11 次
- 真正重复读取同一文件的内容型结果只有 25 次。

指针约 250 字符（含两个 call id），而 edit 回执约 47 字符：对短回执去重反而让请求变大。本次会话已两次触发该问题（两次 edit 后第二个回执被替换，只能回读 plan 确认；最后写 plan 的回执同样被替换）。

`global/context-budget.test.ts:168` 的用例名写着 "files that are not read/shell" 不去重，但实现对所有非空 payload 去重，用例只用了空串所以没暴露——实现与预期不一致，修复时应把这条断言补实。


## 代码位置

- `global/commands.ts:437` `sedimentTask` 直接调 `compactBeforeHandoff`（不走 `runTransitionCommand`）；`:459-462` 失败时清标记。
- `global/index.test.ts:3072` "compacts the session before handing the sediment checklist over" 需要翻转。
- 文档口径：`docs/compaction.md:9`、`docs/waypoint-design.md:19`、`README.md:51`、`README.md:95`。
