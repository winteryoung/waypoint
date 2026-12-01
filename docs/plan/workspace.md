# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 16125d9643891f781d45216ad508907688029c70

## Goal

CPB 徽章在压缩成本付清后用深色竖线框起来，让人一眼看出"这次压缩已经回本"。

## Open decisions

- None

## Requirements

- 进度小于 100% 时，CPB 徽章外观与现状一致：文本 ` CPB `（前后各一空格）、背景按灰→绿插值、文字固定黑色、不出现边框。
- 进度达到 100% 时，徽章文本仍是 ` CPB `（前后各一空格），左右两条深绿色（`#15803d`）竖线紧贴在这两个空格之外，在黑色脚注背景上肉眼可辨；徽章宽度只增加 2 列，高度仍为 1 行，脚注不因此增高。
- 达到 100% 不改变 CPB 徽章的显示条件：仍只在主会话、最近一次交接压缩之后、模型价格可查时显示。
- 达到 100% 不新增百分比或任何其它文字。
- 进度不足 100%、无交接压缩、或价格不可查时，徽章行为与现状逐项一致。

## Approach

- "是否已付清"由 `global/compact-maturity.ts` 新增的纯函数判定，直接取 `computePayback` 的封顶结果，不引入第二套阈值。
- 深绿色边框色作为 `global/compact-maturity.ts` 的导出常量，与既有 `PAYBACK_BADGE_TEXT` 同一处定义；选色要求是在黑色脚注背景上对比度不低于 3:1，纯黑因此不可用。
- `global/tui.tsx` 用 opentui `box` 的左右两侧边框包住原有 `text`，未付清时不加边框。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改 CPB 的进度算法、基线取法或价格选档 |
| 2 | 不改徽章的显示条件与位置（提示词脚注、仅主会话） |
| 3 | 不引入新的配置项或开关 |
| 4 | 不做 `/fast-compact` 前的收益预判提示 |

**Touch points**

| Path | What to do |
|---|---|
| `global/compact-maturity.ts` | 新增已付清判定与深绿色边框色常量 |
| `global/compact-maturity.test.ts` | 覆盖新判定、常量字面值，以及边框色在黑底上的对比度 |
| `global/tui.tsx` | 100% 时用左右边框包住徽章 |
| `README.md` | CPB 段落补充 100% 的视觉变化 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | page（TUI 提示词脚注） | CPB 徽章只有底色灰→绿，没有边框 | 回本进度到 100% 时徽章左右各加一条深绿色 `#15803d` 竖线，宽度 +2 列、高度不变 | 使用者 | compatible |

## Follow-ups

- None
