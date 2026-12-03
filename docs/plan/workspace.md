# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Discussing
> Review baseline: 9e25c3b87146d8e4a9cc50d3e65b062836689ace

## Goal

增加可选的 autopilot：单任务自动跑完计划复核、编码、实现复核和知识沉淀，阻塞即终止并邮件通知；并按人工排序串行执行 `Plan approved` 队列。

## Open decisions

- 通知邮箱：A. QQ Mail SMTP（推荐，国内网络稳）；B. Gmail SMTP；C. 通用 webhook 推送。
- 队列与关闭的衔接：A. `/plan-close` 成功后自动开始下一任务（推荐）；B. 人再运行 `/queue-run`。
- 队列文件位置：A. 项目内忽略的 `.waypoint/queue.md`（推荐，不弄脏工作区）；B. 跟踪的 `docs/queue.md`；C. 插件存储 + 队列命令。
- 队列在阻塞时的行为：A. 整队停止，等人处理（推荐；串行共享工作区）；B. 跳过阻塞任务继续下一任务（需要隔离或丢弃改动）。

## Requirements

- 人运行 `/plan-review --autopilot` 后，单任务不再需要输入命令，状态依次自动经过 `Plan review`、`Plan approved`、`Implementing`、`Implementation review`、`Implementation approved`、`Knowledge captured`；两个复核用 fast，沉淀用 `--conservative`。
- 每个 autopilot 阶段都以一条 `waypoint_message` 报告结束；会话空闲却没有报告时按阻塞处理；超时未完成的运行被中断。
- 失败、阻塞、超时：需要决定时先把问题与选项写入 plan 的 `## Open decisions`，再发通知并终止本轮；不在对话里等待回答。重跑当前门命令即可恢复。
- 通知通过邮件（QQ Mail 或 Gmail SMTP）发送，内容含任务、状态、原因、下一步命令；发送失败只记日志，不改变状态、不阻塞、不重复。
- `/queue-run` 按人工排序的队列逐条执行 `Plan approved` 任务；不并行、不推断依赖、不做预算。
- 队列复用同一会话；切换任务前压缩，旧上下文不累积（现有 `/plan-start` 只在 `Knowledge captured` 重置时压缩，切换到另一个任务不压缩）。
- 队列在 `Knowledge captured` 停下，等人提交并运行 `/plan-close`；关闭成功后继续下一任务（按 Open decisions）。
- 队列遇到阻塞、失败或超时即停队并通知；默认不跳过。
- 不自动执行 `git add`、`git commit`、`git push` 或 `/plan-close`；close 仍由人运行。

## Approach

autopilot 是插件内的链式推进：复核 `pass` 的处理器在写回状态后直接调用下一个 transition，复用现有的 `runTransitionCommand` 和各命令入口，不新增状态、不改七个状态的顺序。开关随会话存储，失败或链结束时清理；不写入 system prompt，保护缓存前缀。

每个 autopilot 交接追加同一份完成契约：阶段必须以一条报告结束；需要人类决定时先写 `## Open decisions`，再上报 `autopilot.blocked`，不得在对话里提问等待。插件在 `experimental.idle` hook 上兜底：autopilot 活跃、会话空闲但本轮没有终止报告时按阻塞处理；仍在运行但超过阶段时限的会话用 `session.interrupt` 中断。两种情况都只终止本轮、发通知，不清除状态和 plan 里的问题。

通知是独立模块：以 SMTP 发送纯文本邮件，配置来自插件选项与环境变量；失败、阻塞、超时、完成各触发一次，按任务与事件去重，发送失败只记录日志。

队列是插件内的串行调度：`/queue-run` 读取人工维护的队列文件，校验队首任务是 `Plan approved`，用 `/plan-start <task>` 在同一会话建立任务上下文并压缩旧上下文，随后交给现有 autopilot 链；任务以 `autopilot.done` 结束时停队并通知，`/plan-close` 成功后按 Open decisions 取下一任务。阻塞时整队停止，保留下一个任务的入口。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不新增或重排工作流状态 |
| 2 | 不自动执行 `git add`、`git commit`、`git push` 或 `/plan-close` |
| 3 | 不在 autopilot 内运行完整复核或非 conservative 的沉淀 |
| 4 | 不自动生成讨论内容或替人类定稿 plan |
| 5 | 不做并行、依赖推断、预算或 worktree 隔离 |
| 6 | 不保留“停在对话里等人回答”的暂停方式；阻塞一律终止本轮 |
| 7 | 不在队列里自动跳过阻塞任务 |

**Touch points**

| Path | What to do |
|---|---|
| `global/host/message-tool.ts` | 复核 `pass` 与 `auto-review ok` 后串起下一步；处理 `autopilot.blocked` / `autopilot.done` |
| `global/workflow/commands.ts` | 可复用的 code／sediment 入口、`/plan-review --autopilot` 开关 |
| `global/workflow/queue.ts` | 新增：队列文件解析、队首校验、下一任务与关闭后的衔接 |
| `global/host/session.ts` | autopilot 标记、队列标记、阶段时限的存取与清理 |
| `global/host/hooks.ts` | 空闲兜底与超时中断 |
| `global/notify.ts` | 新增：SMTP 发信、事件去重、失败只记日志 |
| `global/prompts/autopilot-contract.md` | 新增：阶段报告与“不等待”契约 |
| `global/prompts/plan-review*.md` | 声明 autopilot 下的固定模式与交接 |
| `global/prompts/plan-sediment.md` | 需要决定时写 `## Open decisions` 并上报 `blocked`，完成时上报 `done` |
| `docs/options.md` | 记录邮件与阶段时限的配置项及默认值 |
| `.gitignore` | 若队列文件选 A，加入 `.waypoint/` |
| `global/*.test.ts` | 覆盖链式推进、空闲兜底、超时中断、队列顺序、关闭衔接、通知去重与失败 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | Command `/plan-review` | only `--fast` | adds `--autopilot`, which implies `--fast` | users, plugin | added |
| C2 | Command `/queue-run` and its queue file | absent | starts the first `Plan approved` task and stops at `Knowledge captured` | users, plugin | added |
| C3 | Plugin options | `language`, `cpb` | adds SMTP host/port/user/from/to and phase timeout | users, plugin | added |

## Follow-ups

- None
