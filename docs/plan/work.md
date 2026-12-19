# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: ba45a8644d8979853ec7931a984a62ef1d94a3c1

## Goal

把 `/code` 的自动 review 改为默认开启，并移除 `--auto-review`、新增 `--no-review` 作为显式关闭开关。

## Open decisions

- None

## Requirements

- 用户直接运行 `/code`（不带参数）时，按现有自动 review 流程执行：写入一次性自动 review 标记，并在给编码会话的提示中加入完成契约（`auto-review.result`）；编码会话报告 `ok` 后状态自动进入 `Implementation review`，报告 `fail` 不改变状态。
- 用户运行 `/code --no-review` 时，不写入自动 review 标记，也不注入完成契约；若会话仍报告 `auto-review.result`，插件拒绝且不改状态；`/code` 的其余状态门与 handoff 行为不变。
- `/code --auto-review` 作为未知参数被拒绝，不改变计划文件、不写入标记、不发送 handoff；错误提示只列出当前支持的开关。
- `--no-review` 可重复且只计一次，可与 `--skip-plan-review` 组合；`--skip-plan-review` 的现有行为不变；其他未知 `--` 参数与非参数文本仍按现有规则拒绝并指向 `/plan-start`。
- 自动 review 标记的现有生命周期保持不变：新一次 `/code` 先清理旧标记；默认模式下标记写入失败时在状态变更和 handoff 前停止；状态门拒绝或 handoff 失败时不留下误导性标记。
- `/code` 的命令描述、`README.md` 与 `docs/waypoint-design.md` 反映新默认行为、`--no-review` 开关及 `--auto-review` 的迁移说明。

## Approach

概述：将 `/code` 的自动 review 从显式开启改为默认开启，用 `--no-review` 作为唯一关闭开关，其余标记、完成契约和状态推进复用现有机制。

- 参数解析：从支持列表中移除 `--auto-review` 并按未知参数处理；新增 `--no-review`，使解析结果表示“是否关闭自动 review”，默认不关闭（即自动 review 默认开启）。
- `/code` 流程：默认路径沿用现有自动 review 分支写入一次性标记并追加 `code-auto-review.md`；`--no-review` 跳过这两步。清理旧标记、写入失败即停止、失败时清理标记的逻辑沿用现有路径。
- 报告处理：`auto-review.result` 仍以一次性标记为准；只更新无标记时的拒绝提示，使其不再引用已移除的 `--auto-review`；状态推进逻辑不变。
- 文档与命令描述：同步更新 `/code` 命令描述、README 及设计文档的状态表和迁移说明。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改变 `/plan-review`、`/code-review`、`/code --skip-plan-review` 的状态门和 handoff 逻辑 |
| 2 | 不改变 `auto-review.result` 的 `ok`/`fail` 处理方式及自动进入 implementation review 的转换流程 |
| 3 | 不新增其他 review 开关或交互命令 |

**Touch points**

| Path | What to do |
|---|---|
| `global/workflow/commands-args.ts` | 移除 `--auto-review` 常量与解析分支，新增 `--no-review`，更新解析结果和错误提示 |
| `global/workflow/commands-code.ts` | 默认启用自动 review，仅在 `--no-review` 时跳过标记与完成契约 |
| `global/workflow/commands.ts` | 更新开关常量的 re-export |
| `global/host/message-tool.ts` | 更新无标记拒绝提示中的开关说明 |
| `global/index.ts` | 更新 `/code` 命令描述 |
| `global/workflow/commands-code-auto-review.test.ts` | 覆盖默认开启、`--no-review`、拒绝 `--auto-review` 及组合开关 |
| `global/workflow/commands-code-handoff.test.ts` | 调整默认 handoff 对标记、完成契约和清理顺序的断言 |
| `global/host/message-tool-autoreview.test.ts`、`global/host/message-tool-routing.test.ts` | 如有拒绝文案断言则同步更新 |
| `global/index.test.ts` | 更新提及旧 `--auto-review` 的注释 |
| `README.md`、`docs/waypoint-design.md` | 更新使用说明、状态表和迁移说明 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | tool·CLI：`/code` 命令参数与默认行为 | 自动 review 默认关闭，需 `--auto-review` 开启；`--skip-plan-review` 可跳过方案复核 | 自动 review 默认开启；`--no-review` 显式关闭；`--auto-review` 作为未知参数拒绝；`--skip-plan-review` 不变。迁移：去掉 `--auto-review`，需要旧行为时加 `--no-review`；回滚：恢复 `--auto-review` 显式开启与默认关闭，并还原旧提示/文档 | 运行 `/code` 的用户与编码会话 | breaking |

## Follow-ups

- None
