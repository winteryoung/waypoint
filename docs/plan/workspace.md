# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured

## Goal

让插件约定里的「不提交」重新对齐它的初衷——防止 AI 自作主张提交，而不是拒绝人类的提交指令。

## Open decisions

- None

## Requirements

- 阶段约定里约束主会话自身是否提交的文案，都写成「默认不 `git add`/`commit`/`push`；人类当面要求时执行」，不再出现无条件的 never/do-not 提交措辞。
- 同一句里写明三件事：授权只覆盖那次提交、不改变后续默认；只暂存请求点名的路径；路径不明先问。
- `/plan-close` 回执是例外：四个禁止动作全部保留，只限定到「转述这一次」，不能改写成「人类要求就提交」。
- `/plan-sediment` 保留「提交永不自动发生」：人类要求时才代提交，且只暂存两个任务文件，不把它当收尾动作。
- 约束子代理只读的文案保持禁止语气。
- 改动后 `npm test`（即 `vitest run`）全绿，`global/plan-start-conventions.test.ts` 的断言与新文案一致。
- `docs/backlog.md` 不再包含这条本轮已落地的条目。

## Approach

- 统一句式：主会话三处提交约束共用一句，同时承载「默认值、单次授权、只碰点名路径」三点；约束本身保留，只把触发条件和授权范围写明。
- `/plan-sediment`：把「never runs add or commit」拆成「提交永不自动发生」和「被要求时代为提交、且只碰两个任务文件」；「用户自己提交」那句补上「或让你提交」。
- `/plan-close` 的回执把那串禁止动作限定到「转述这一步」：约束一条不减，只是不再让人读成对人类后续指令也成立。
- 状态行与子代理文案不在本次改动内。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改约束子代理只读的文案（`plan-start-conventions.md:32`、`plan-review.md:12`、`code-review.md:12`、`code-auto-review.md:16`） |
| 2 | 不改 `global/close.ts` 的插件提交行为和 `/plan-close` 的 clean-worktree 前置检查 |
| 3 | 不把提交约束抽到 `review-conclusion-common.md` |
| 4 | 不改 `docs/waypoint-design.md` |
| 5 | 不改状态行措辞（`never edit the status line by hand` 保持原样） |

**Touch points**

| Path | What to do |
|---|---|
| `global/prompts/plan-sediment.md` | 改写 10、60、61、66、67 行的提交措辞 |
| `global/prompts/plan-start-conventions.md` | 第 23 行改成默认 + 人类要求时提交 |
| `global/prompts/plan-review-common.md` | 第 23 行同改 |
| `global/prompts/code-review-common.md` | 第 23 行同改 |
| `global/commands.ts` | 第 438 行回执把禁止动作限定到转述这一步 |
| `global/plan-start-conventions.test.ts` | 断言随新文案调整 |
| `docs/backlog.md` | 删掉第 9 行已落地条目 |

## Follow-ups

- None
