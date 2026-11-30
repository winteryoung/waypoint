# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured

## Goal

让 `/code` 由当前主会话直接完成编码，自动复核改为主会话自报，去掉为跨会话交接而生的那一层手续。

## Open decisions

- None

## Requirements

- 执行 `/code` 后，交接内容要求当前会话直接实现与测试，不再指示另起子代理。
- `/code --auto-review` 与 `/code --auto-fast-review` 仍在编码完成后一步进入实现复核，且分别进入全量复核与 fast 复核。
- 主会话自己上报 `auto-review.result` 可以推进到实现复核；子会话上报不再被当作主会话的报告，报错指向 `/plan-start`。
- 非法的 `--auto-review` 参数组合（与 `--auto-fast-review` 同时出现、附带多余文本）保持现有拒绝行为与文案。
- `/code` 不再压缩主会话；进入实现复核的交接仍按现有规则压缩。
- README 与设计文档中"编码交给子代理"的相关表述同步为当前会话。
- 设计文档的"交接前压缩"一节写明 `/code` 不压缩、进入实现复核的交接仍压缩。
- 全量测试通过。

## Approach

总览：把 `/code` 的交接对象从子会话改回当前会话，`auto-review.result` 改由持有激活标记的会话自报，门禁、状态推进与复核链保持原样。

- 报告归属：`auto-review.result` 直接用调用者会话自身的激活标记定位任务，父会话反查随之下线。
- 压缩时机：交接例程增加"是否压缩"的开关，`/code` 关闭，实现复核交接保持开启；设计文档的交接前压缩约束同步记录这一例外。
- 提示词：`code.md` 与 `code-auto-review.md` 的交接措辞与完成契约由"子代理"改为当前会话。
- 讲法与用例：README 与设计文档的状态表同步，相关用例把调用会话改为主会话。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不动 `--fast` 的单轮复核规则 |
| 2 | 不动 `/plan-review` 的复核子代理模式 |
| 3 | 不改 `waypoint_message` 的 schema 与已注册 topic 列表 |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/code.md` | 交接改为当前会话直接编码 |
| `global/prompts/code-auto-review.md` | 完成契约改为当前会话自报 |
| `global/message-tool.ts` | 自动复核改为解析调用者自身的激活标记 |
| `global/commands.ts` | `/code` 交接不压缩;交接例程增加压缩开关 |
| `global/session.ts` | 父会话反查若无人使用则移除 |
| `global/index.test.ts` | 自动复核与 `/code` 用例改为主会话调用 |
| `README.md` | 命令表与状态表同步 |
| `docs/waypoint-design.md` | 状态表与交接前压缩约束同步 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI | `auto-review.result` 由主会话的子会话上报，插件经父会话定位任务 | 由持有激活标记的会话自己上报，插件直接定位任务 | 运行 `/code --auto-review`、`/code --auto-fast-review` 的编码会话 | breaking，迁移路径：`code-auto-review.md` 的完成契约同步改为自报；旧式子会话上报会得到指向 `/plan-start` 的报错，不会写错状态 |
| C2 | tool·CLI | 每次 `/code` 先压缩主会话再交接 | `/code` 不再压缩，进入实现复核时仍压缩 | 使用 `/code` 的会话 | compatible |

## Follow-ups

- None
