# Working memory: workspace

## Research evidence

### 出站上下文预算的现状（`10d0119`）

- `global/context-budget.ts` 是唯一的出站变换入口，导出 `applyContextBudget`，由 `global/hooks.ts:171`（子代理路径）与 `global/hooks.ts:177`（主会话路径）调用；只影响 waypoint 会话及其子代理。
- 三项行为及其定义位置：
  - 删除推理：`context-budget.ts:147` `if (record.type === "reasoning" && role === "assistant") return REMOVED;`——无条件全删，无保留窗口。
  - `read` 截断：`READ_MAX_LINES = 300`（`context-budget.ts:16`），超出后在第 300 个编号行后截断并提示 `offset=<下一行>`。
  - `shell` 截断：`SHELL_MAX_CHARS = 8_000`（`context-budget.ts:18`），头尾各留 3900 字符。
  - 重复结果去重：`firstSeen` Map 按 payload 全文比对，第二次起替换为指针（`context-budget.ts:156-163`）。
- 受影响的测试：
  - `context-budget.test.ts:33` 断言 assistant 的 reasoning 被删除；`:50` 断言非 assistant 的 reasoning 被保留。
  - `context-budget.test.ts:129`、`:144` 的幂等性用例把 reasoning 当作会被移除的输入。
  - `index.test.ts:321` 断言主会话历史推理被删；`:344` 断言子代理推理被删（期望 `content` 变为 `[]`）。
- `README.md` 与 `docs/` 均未描述"删除历史推理"这一行为，只有 `docs/compaction.md` 把 reasoning 当作输出 token 统计口径提及，与本次改动无关。

### 本地会话数据（`C:\Users\Administrator\.local\share\opencode\opencode.db`，475 个会话）

量化动机：判定"简单任务变贵"到底由哪一项预算造成。

- `10d0119` 于本地 2026-12-01 19:37 提交，分界点取该时刻。
- 截断前后主会话对比（分母统一为 assistant 轮数与工具调用数）：

| 会话 | 轮数 | 工具 | 工具/轮 | 上下文/轮 | $/轮 (m$) | $/工具 (m$) |
|---|---|---|---|---|---|---|
| 11-30 从 coding 回讨论 | 192 | 237 | 1.23 | 78k | 1.01 | 0.82 |
| 11-30 插件约定与提交禁令 | 269 | 313 | 1.16 | 30k | 0.64 | 0.55 |
| 11-30 Worktree 基线 | 112 | 144 | 1.29 | 50k | 0.73 | 0.57 |
| 12-01 上下文截断对比（改该功能时） | 594 | 663 | 1.12 | 98k | 0.93 | 0.83 |
| 12-01 CPB 计算方式（"简单任务"） | 331 | 376 | 1.15 | 59k | 0.65 | 0.56 |

- 截断前区间（`cost>0.02` 的 waypoint 主会话，`10d0119` 之前）平均：$0.971/轮、$0.852/工具。截断后唯一可比样本 CPB 会话：$0.646/轮、$0.563/工具。**单价确实下降**，与用户"花费上升"的直觉不一致。
- 成本上升来自轮数：CPB 会话两次提交合计约 100 行改动（`compact-maturity.ts`、`.test.ts`、`tui.tsx`，其余为 plan+memory），却消耗 331 轮、376 次工具。
- 截断本身在该会话几乎未触发：`read` 超 300 行仅 1 次，`shell` 超 8000 字符仅 2 次。**"限制工具输出"基本可排除为变慢主因。**
- 行为侧信号：CPB 会话 74% 的轮次只有 1 个工具（20% 多工具并行），对照组 11-30 Worktree 为 57% 单工具、35% 多工具，多工具并行比例接近腰斩。同文件同范围重复 `read` 17/89 次，其中 `workspace.md` 被读 15 次（部分因 plan 在两次读取之间被更新，不能全部算冗余）。
- 该会话无子代理（`children: 0`），全部 331 轮都在主会话，故子代理不是成本来源。

## Decisions (resolved with the human)

- 恢复历史推理上下文，其余三项预算（`read` 截断、`shell` 截断、重复结果去重）保持不变：用户判定"不用太复杂，直接恢复推理的上下文"，不接受"只保留最近 N 条推理"的可配置方案，也不先做 A/B 再改。
- 归因保留：数据只证明截断单价下降、成本由轮数抬升，未证明"删除推理导致轮数上升"；本次按用户判断先恢复推理，验证留作 follow-up。

## Rejected / not pursued

- 仅保留最近 1–2 轮推理：会随轮次移动缓存前缀的稳定段，破坏部分 cache 命中，把省下的 input token 吐回去；用户选择整体恢复。
- 收紧"探索型工具调用"的 prompt（禁止为确认像素/视觉去翻 `node_modules`、禁止重复读同一范围）：能直接压缩轮数，但属于行为约束而非上下文预算，范围更大且未获确认。
- 先做严格 A/B 再决定：用户明确要求"不用太复杂"，放弃。
