# Plan: workspace

> Memory: `docs/memory/workspace.md`

> Workflow status: Knowledge captured
> Review baseline: 53faaaaf5676e0e8a9a5e06189f39740d6e0619c

## Goal

把 README 简化成一份让人快速上手的介绍，只讲工作流怎么用、怎么跑完一个任务。

## Open decisions

- None

## Requirements

- README 不再有独立的 `## Commands` 与 `## Workflow states` 两张表；除尾部一句 `/fast-compact` 提示外，命令和状态值只出现在「从零到关闭」的演练里。
- 小节顺序为：一句话说明 + 安装 + 从零跑完一个任务 + 交互语言 + 跨轮复用 + 限制 + License；原本独立的模型兼容说明并入「限制」的一句话。
- README 含一个指向 GitHub 仓库 `https://github.com/winteryoung/waypoint` 的链接，让 npm 上的读者能跳回仓库。
- 安装命令只用 `opencode plugin add opencode-waypoint`，并保留「不要装 `waypoint`」的提醒。
- 删掉的参考型细节（命令参数说明、状态表、跨轮重置规则）不在 README 中重述；状态表继续由 `docs/waypoint-design.md` 承载。
- 不在主线演练里的 `/fast-compact` 只在尾部留下一句话说明（手动压缩上下文），不展开参数。
- README 明显短于现在，读起来是一篇上手介绍而不是查表手册。
- 原先依赖 README 两张表的测试同步调整，`npm test` 通过。

## Approach

README 收成一条主线：一句话说明 + 安装 + 从零到关闭的一次完整演练，命令按出现顺序讲，状态只在演练里提到；交互语言、跨轮复用、限制依次后置到主线末尾。「模型兼容」折成限制里的一句话，`/fast-compact` 只在尾部留一句提示，README 顶部的 GitHub 链接承担 npm 引流。`global/readme-tables.test.ts` 里对两张表的断言随之删除，安装命令的断言保留。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改插件行为、命令、提示词与状态机 |
| 2 | 不改 `docs/waypoint-design.md` |
| 3 | 不在 README 保留命令参数清单或状态表 |

**Touch points**

| Path | What to do |
|---|---|
| `README.md` | 删表、重排、补 GitHub 链接，写成快速上手介绍 |
| `global/readme-tables.test.ts` | 去掉依赖两张表的断言，保留安装命令断言 |

## Follow-ups

- None
