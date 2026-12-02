# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 910b7f6dc7e572257b2e956f585bbfa7a31515e0

## Goal

把 CPB（compaction payback 徽章）改成默认关闭、只能通过插件配置开启，并把 CPB 相关代码集中到 `global/cpb/` 下。

## Open decisions

- None

## Requirements

- 插件配置里没有 `options.cpb`，或它的值不是 `true` 时，任何会话的 prompt footer 都不出现 `CPB` 徽章，也不执行 payback 计算。
- `options.cpb` 为 `true` 时，CPB 行为与当前版本一致：只在主会话显示，只统计最近一次 waypoint compaction，颜色与完成边框规则不变。
- CPB 的源码与测试都位于 `global/cpb/`；`package.json` 的 `./tui` 导出指向 `global/cpb/tui.tsx`，相关导入路径同步更新。
- `docs/waypoint-design.md` 记录开关本身：键名、取值、缺省关闭；不提供命令行入口。
- README 不再把 CPB 描述成默认出现的行为（删除该小节），仓库外不新增开关说明。
- `npm test` 与 TypeScript 类型检查全部通过。

## Approach

- 开关判定收成一个纯函数放在 CPB 模块里：只有 `options.cpb === true` 才算开启；TUI 入口在 `setup` 里据此提前返回，关闭时连 `prompt.footer` slot 都不注册。
- `compact-maturity.ts` 及其测试、`tui.tsx` 整体移入 `global/cpb/`；`package.json` 的 `./tui` 导出改指新路径，入口内相对导入保持不变。
- 开关文档写进 `docs/waypoint-design.md` 的独立小节；README 的 CPB 小节整段移除。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改变 payback 的计价模型、颜色插值与完成判定。 |
| 2 | 不改变哪些 compaction 计入统计，也不改变徽章外观。 |
| 3 | 不新增 `opencode-waypoint` 子命令，`bin/waypoint.mjs` 不动。 |

**Touch points**

| Path | What to do |
|---|---|
| `global/compact-maturity.ts` → `global/cpb/compact-maturity.ts` | 移入，并新增开关判定函数 |
| `global/compact-maturity.test.ts` → `global/cpb/compact-maturity.test.ts` | 移入、更新导入，补开关判定用例 |
| `global/tui.tsx` → `global/cpb/tui.tsx` | 移入，关闭时提前返回 |
| `package.json` | `./tui` 导出指向新入口 |
| `docs/waypoint-design.md` | 新增 CPB 开关小节 |
| `README.md` | 删除 CPB 小节 |

## External contracts

| ID | Surface | Before | After | Consumers | Compatibility |
|---|---|---|---|---|---|
| C1 | configuration `plugins[].options` | 无 `cpb` 键 | 新增可选键 `cpb: true` 开启；缺省或非 `true` 关闭 | 插件加载器、TUI 入口 | added |
| C2 | API `package.json` exports `./tui` | 目标 `./global/tui.tsx` | 目标 `./global/cpb/tui.tsx`，导出名不变 | OpenCode 插件解析 | compatible |

## Follow-ups

- None
