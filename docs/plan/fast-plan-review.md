# 方案：fast-plan-review

> 记忆：`docs/memory/fast-plan-review.md`

> 工作流状态：方案复核中

## 目标

简单需求的方案复核有一个低耗时、低 token 的 fast 模式，结论与状态机仍走现有通道。

## 实现思路

新增一条可选的快模式，复用现有门禁与上报通道，只换复核主体与提示词；落点按 `global-prompts` 迁移后的布局。

- 参数入口：`/plan-review` 增加 `--fast` 单开关解析，与 `/code` 的 `--auto-review` 共用同一套单开关解析；不带参数时行为完全不变。
- 提示词：带 `--fast` 时把 `promptFile` 换成 `plan-review-fast.md`；fast 版只写与完整版的差异（不启子代理、单轮、不写复核记录），判据与收尾引用完整版对应小节，子代理相关表述按主代理理解，不复制规则。
- 状态与上报：沿用 `decidePlanReview`、交接前压缩与 `plan-review.result`，不新增状态值或 topic。
- 规范同步：`AGENTS.md` 的「命令参数」写明命令开关不属于任务参数，`/plan-review --fast` 与 `/code --auto-review` 并列。

## 待决策

- D1 新需求（实现复核 fast + `/code --auto-fast-review`）并入当前任务，还是另开任务？
  - 甲：并入当前 `fast-plan-review`，目标改为覆盖方案复核与实现复核的 fast 模式；保留现有 plan/memory 文件名与任务 id。
  - 乙：当前任务只做方案复核 fast，先完成；另开 `fast-code-review` 做实现复核 fast 与 `/code --auto-fast-review`。

## 范围

**不做**

| # | 内容 |
|---|---|
| 1 | 不改状态值、状态机与 `waypoint_message` 的 topic，快慢模式的通过态一致 |
| 2 | 不改 `/code`、`/code-review`、`/plan-sediment` 的行为 |
| 3 | 不做「需求是否简单」的自动判定，由人决定是否带 `--fast` |
| 4 | 不把模式持久化到 plan 或 memory，重跑由人决定是否再带参数 |
| 5 | 不负责 `global-prompts` 的迁移本身；本任务在该任务完成后按迁移后的 `global/prompts/` 布局实施 |
| 6 | 不修改完整版 `plan-review.md` 的复核协议与判据 |

**落点**

| 路径 | 做什么 |
|---|---|
| `global/commands.ts` | 抽出共用的单开关解析，`/plan-review` 认 `--fast`；按开关选择 `plan-review-fast.md` 或 `plan-review.md` |
| `global/prompts/plan-review-fast.md` | 新增快模式协议：只写不启子代理、单轮、不写复核记录的差异，判据与收尾引用完整版对应小节 |
| `global/index.test.ts` | 覆盖 `--fast` 的解析、提示词选择、状态推进与拒绝未知参数/多余文本；断言快模式提示词不出现起子代理指令、不复制判据正文，并引用完整版判据 |
| `AGENTS.md` | 「命令参数」补充命令开关不属于任务参数 |
| `docs/waypoint-design.md` | 「状态与命令」表补 `/plan-review --fast` |

## 对外契约

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | `/plan-review` 不接受任何参数文本 | 额外接受 `--fast`；不带参数与原来一致 | 使用工作流命令的人 | 新增 |
| C2 | 外部资源（安装产物） | `plugins/waypoint/prompts/` 没有快模式提示词 | 新增 `plugins/waypoint/prompts/plan-review-fast.md` | 安装脚本、直接引用安装目录文件的用户 | 新增 |

## 后续待办

- 无
