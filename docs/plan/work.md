# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: 910816245d9df69f2d3843d1b56510e005ea8f16

## Goal

让 fast 复核成为唯一复核模式，并允许它在复核时按需读取仓库源码做核验。

## Open decisions

- None

## Requirements

- fast 复核保持单轮、不启子代理、不写复核记录，继续用 fast compaction 提供独立上下文。
- `/plan-review` 与 `/code-review` 直接进入 fast 复核且不再接受 `--fast`；`/code` 只保留 `--auto-review` 一个自动复核入口，删除 `--auto-fast-review`；旧调用方式按 breaking 在 README 与设计文档写明迁移。
- 完整模式删除后，复核仍使用现有状态值、topic/payload 与结论判定；除 README 与设计文档中的迁移说明外，不留下指向完整模式、旧参数或完整判据编号的提示词、测试或文档引用。
- 两个 fast 提示词不再禁止读取仓库源码；允许按需读源码、追调用链、做相关搜索，事实核验可选，保持从改动/touch-point 文件与判据出发的定向读取；方案 fast 不跑测试或构建，实现 fast 只跑直接相关的测试。被删禁令对应的测试断言与 README 限制说明同步更新。
- 原完整模式独有检查项中，方案回滚成本（原判据 3）、实现安全（原判据 8）、与现有模式的一致性（原判据 10）并入对应 fast 提示词并自包含定义；其余独有判据随完整模式删除。
- 实现 fast 复核新增资源清理检查（F7）：改动新增或调整的监听器、订阅、定时器、watcher、文件句柄、临时文件或目录、存储键、子进程在正常路径、失败路径和会话删除时释放；不做笼统的资源占用或性能审查。

## Approach

删除完整模式提示词与命令选择分支：`/plan-review`、`/code-review` 统一装配对应 fast 提示词与 common，`/code` 的自动复核只保留 `--auto-review`，并移除参数解析、自动复核标记与会话存储中的旧开关和 `fast` 字段。
改写两份 fast 提示词：去掉“无事实核验”与源码禁令，把并入的三项判据与实现侧新增的资源清理检查（F7）自包含写入清单，删除完整判据编号引用和升级完整复核说明；两个 fast 都允许按需读源码、追调用链和相关搜索，事实核验可选。
同步测试、README、设计文档、压缩文档与 `AGENTS.md` 中的双模式与判据覆盖描述。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改复核状态机、状态值、topic/payload 与 plan/memory 模板结构 |
| 2 | 不引入并发或子代理复核，不保留完整模式“实现复核不压缩会话”的策略 |
| 3 | 不并入其余完整模式独有判据（方案事实必查、实现隐式假设、并发状态、平台/编码、可读性、魔法常量），也不做资源占用或性能审查 |
| 4 | 不涉及具体业务项目的代码或数据 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-review.md`、`global/prompts/code-review.md` | 删除完整模式提示词 |
| `global/prompts/plan-review-fast.md`、`global/prompts/code-review-fast.md` | 移除事实核验禁令与完整判据引用，自包含并入判据 3/8/10，新增 F7 资源清理检查，调整读取范围与升级说明 |
| `global/workflow/commands-review.ts` | 统一使用 fast 提示词交接，始终按 fast 压缩 |
| `global/workflow/commands-args.ts` | 删除 `--fast` 与 `--auto-fast-review` 解析及错误文本 |
| `global/workflow/commands-code.ts` | 收拢自动复核开关与标记 |
| `global/host/message-tool.ts`、`global/host/session.ts` | 收拢自动复核标记，移除 `fast` 字段 |
| `global/review-prompts.test.ts`、`global/workflow/commands-review.test.ts`、`global/host/message-tool-autoreview.test.ts`、`global/workflow/commands-code-auto-review.test.ts` | 同步模式、参数与提示词断言 |
| `README.md`、`docs/waypoint-design.md`、`docs/compaction.md`、`AGENTS.md` | 同步命令、限制说明、压缩规则与判据覆盖要求 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | 复核命令与参数（`/plan-review`、`/code-review`、`/code` 的 `--auto-review` / `--auto-fast-review` / `--fast`） | 复核默认完整，`--fast` 进入 fast；`/code` 的 `--auto-review` 进完整复核、`--auto-fast-review` 进 fast 复核 | `/plan-review`、`/code-review` 直接走 fast 且不再接受 `--fast`；`/code` 只接受 `--auto-review`（进入 fast 复核），`--auto-fast-review` 视为未知参数 | waypoint 用户与自动复核流程 | breaking；迁移：去掉 `--fast`、把 `--auto-fast-review` 改为 `--auto-review`；README 与设计文档同步说明 |

## Follow-ups

- None
