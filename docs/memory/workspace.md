# Working memory: workspace

## Decisions

- 开关形态：A，`/plan-review --autopilot` 隐含 `--fast`。
- 队列范围：B，本轮做顺序队列；不并行、不推断 `Depends on`、不做预算。顺序由人维护。
- 队列入口：`Plan approved`，因此队列不跑 plan-review，链路从 `/code --auto-fast-review` 开始。
- 阻塞恢复：A，重跑当前门的命令，保留 autopilot 标记。
- 关闭：A，不纳入自动化；队列在 `Knowledge captured` 停下，等人提交并运行 `/plan-close`。
- 通知：用户倾向邮件；QQ Mail 或 Gmail 的免费 SMTP 均可。

## Research

- 七个状态的顺序是硬约束，定义在 `global/workflow/status.ts:11-19`；`decideSediment` 只接受 `Implementation approved`（`status.ts:333-350`），所以把沉淀前置到 plan-review 之前需要改状态顺序，或增加一个不改状态的旁路。
- 复核结论的处理在 `global/host/message-tool.ts`：`plan-review.result` / `code-review.result` 的 `pass` 写回下一状态（`233-288`），`auto-review.result` 的 `ok` 复用 `codeReviewHandoff` 把 `Implementing` 推进到 `Implementation review`（`117-151`）。
- `runTransitionCommand` 是共享的门禁、状态写回、可选压缩和 synthetic 交接入口（`global/workflow/commands.ts:242-307`），链式推进可直接复用它。
- `/code` 在当前会话内运行且不压缩（`commands.ts:380-432`）；auto-fast marker 只从 `/code --auto-fast-review` 存活到 `ok` 报告（`global/host/session.ts:53-112`）。
- “下一阶段命令只由人类运行”写在 `global/prompts/plan-start-conventions.md:30`；自动快复核已经是插件内部推进（`message-tool.ts`），autopilot 也必须由插件驱动，模型不得自行调用命令。
- `/plan-close` 只接受 `Knowledge captured`（`status.ts:356-373`），且要求工作区已提交、插件从不提交（`commands.ts:646-697`、`global/workflow/close.ts`）；因此 close 不能放进自动化链。
- 插件选项通过 `ctx.options` 读取（`global/host/hooks.ts:194`、`global/cpb/compact-maturity.ts:160-164`），选项型 autopilot 可沿用该模式；选项文档在 `docs/options.md`。
- 沉淀第 1 步要处理 `## Open decisions` 和 `## Follow-ups`（`global/prompts/plan-sediment.md:12-23`），这是最可能的人类暂停点；conservative 只在“本任务真实发生过错误”或“人类在本任务中明确说过规则”时列候选（`plan-sediment-conservative.md:5-18`），前置会丢掉“实现期错误”这个证据源。
- 现有测试面：`global/host/message-tool.test.ts`、`global/workflow/commands.test.ts`、`global/index.test.ts`。

## Industry patterns (web research, 2026-12)

- Claude Code 的 auto mode（2026-08 起成为默认）：逐工具调用过风险分类器，安全动作放行、危险动作拦截；连续 3 次或单会话 20 次拦截后回退人工审批；数据外泄等设为 hard deny。来源：`https://claude.com/resources/articles/auto-mode-default-in-claude-code`。
- 同一来源的数据：权限提示的批准率约 97%，而计划审批的拒绝率约 39%；说明人对“有上下文的计划/决策”会认真看，对逐个动作提示容易疲劳式放行。
- 运营型 agent 的 HITL 设计：按风险分层（读自动、可逆写自动、不可逆/对外必须审批）；审批前展示动作、依据和理由；等待时持久化状态、可数小时后恢复；失败带上下文升级而不是无限重试；限制步数/调用/花费；保留审计。来源：`https://vantion.co/insights/ai-agents-human-in-the-loop`。
- 自主编码代理的常见终点是 PR：Adobe、Nuro 让 agent 夜间运行，早上交 PR 给人评审，不直接合主干；Codex 用沙箱与审批模式（默认禁网/工作区写），Devin 先交互式定计划、卡住时求助。
- 映射：我们的三个判据门（plan review、code、code review）都在可逆的工作区范围内，适合自动；沉淀把任务知识写进 `AGENTS.md`/`docs`，等价于“合并到主干”，业界会放在人工审批或 PR 评审之后；commit/close 是不可逆边界，留给人。

## Autopilot chain and notification research

- 用户已确认沉淀留在末尾、autopilot 内固定 `--conservative`（本轮不再讨论前置）。
- 邮件通道：QQ Mail 与 Gmail 的个人账号都提供免费 SMTP，但必须用“授权码/应用专用密码”，不是登录密码；QQ 需开启 SMTP 服务并生成授权码，Gmail 需开启两步验证后生成 App Password。两者都有每日收件人上限，对个人通知远够用。国内网络下 Gmail SMTP 可能不稳定，QQ 更稳。
- 代码侧没有内置 SMTP，需引入 `nodemailer`；主机、端口、账号、收件人放插件选项，密码从环境变量读取，避免写进仓库配置。
- 个人微信没有官方机器人 API；企业微信机器人最稳，Server酱／PushPlus／PushDeer 是个人微信推送的常见桥。邮件是用户本轮的选择。
- sediment 的“需要人类确认”对插件不可见（模型只是停在对话里）；要通知这个事件，prompt 必须显式上报一个 `waypoint_message` topic（如 `autopilot.blocked`），或在 `experimental.idle` hook 里推断，后者不可靠。
- 链上的失败插件能看到（`handleReviewResult` / `handleAutoReviewResult` / `runTransitionCommand` 抛错），完成事件则要 sediment 在写 `Knowledge captured` 后主动上报。

## Pool orchestration research

- 插件 API 具备跨会话能力：`ctx.session.create` / `ctx.session.command` / `ctx.session.prompt` / `ctx.session.get`，以及 `ctx.worktree` 域和 `ctx.event` 订阅；完整池在技术上可行，但不是在现有链上“串一下”。
- 用户选择顺序队列后，依赖元数据、worktree 隔离、并发上限和预算都不做；顺序由人维护。
- `/plan-start` 只在目标是 `Knowledge captured`、走重置分支时才压缩（`global/workflow/tasks.ts:532-551`）；切换到一个不同的 `Plan approved` 任务时走 `ensureDocuments`，不压缩（`tasks.ts:542-547`）。因此“复用会话”必须由队列在切换任务前显式压缩，否则旧任务上下文会累积。
- 串行共享同一工作区还有提交边界：上一个任务在 `Knowledge captured` 时改动尚未提交，直接开下一个任务会让它的 review diff 混入上一个任务的改动，且 `/plan-close` 要求干净工作区（`global/workflow/close.ts:317-332`）。所以每个任务结束必须由人提交并运行 `/plan-close`，队列才能继续；这不是“等人回答”，而是 git 的硬边界。
- 队列入口是 `Plan approved`：plan-review 已经通过，队列链路从 `/code --auto-fast-review` 开始；单任务的 `/plan-review --autopilot` 才跑 plan-review。
- 队列文件需要不弄脏工作区：可放在项目内被忽略的 `.waypoint/queue.md`，或插件存储；跟踪的 `docs/queue.md` 会在编辑后弄脏工作区并阻断 close。

## No-wait mechanism research

- 模型需要人类时并不是挂起进程，而是结束本轮、会话进入 idle；所以“等人回答”在机制上就是“空闲但链没有下一步”。要让自动化不等，必须把每个阶段的结束变成显式报告，而不是对话里的提问。
- `experimental.idle` hook 在会话进入空闲前触发，正好可以做兜底：autopilot 活跃、本轮没有终止报告时，按阻塞处理并通知；它也能覆盖模型忘记报告的情况。
- `ctx.session.interrupt({sessionID})` 可以中断仍在运行的会话；配合阶段起始时间和时限，可处理“模型还在生成但永远不结束”的挂起。进程重启会丢内存里的计时器，需要标记或启动时扫描补上。
- 阻塞不是状态：保持当前 `> Workflow status` 不变，把问题写进 plan 的 `## Open decisions`，终止本轮并通知；人类回答后重跑当前门命令即可。这样任务文件是可恢复的，也不新增第八个状态。
- 对任务池来说，这一点更关键：阻塞任务必须释放并发槽位，不能让一个等人的任务占住调度器。
- 阶段报告 topic 需要新增到 `waypoint_message` 的处理器；现有 `auto-review.result` 的 `ok`/`fail` 是同类契约，可复用其校验与任务匹配逻辑。

## Rejected options

- 沉淀前置到 plan-review 之前：破坏七个状态的固定顺序；conservative 依赖的实现期错误证据尚未产生；`## Follow-ups` 的语义本来就是“执行后再讨论”。
- 自动 commit / close：违反“插件从不提交”和 `/plan-close` 的干净工作区前提。
- 模型自行调用下一个命令：违反 `plan-start-conventions.md:30`，只能由插件内部推进。
