# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Knowledge captured
> Review baseline: 66e4fbb6991c2e05338a0f3b9878f2bcd6a1fd27

## Goal

让自动 plan idle fix 在压缩计划时把从 plan 移出的实质内容保留到任务 memory，而不是只从 plan 中删除。

## Open decisions

- None

## Requirements

- 自动 plan check 注入的修复指令允许同时修改 plan 与 memory，并明确要求把从 plan 移出的原因、被拒方案、实现细节或测试枚举写入 memory；其他文件、workflow 命令和 `waypoint_message` 仍禁止。
- 一次修复后，plan 中仍保留属于本任务的验收条件，被压缩掉的实质内容能在对应 memory 文件中找到，而不是只从 plan 消失。
- 仅需改写 plan 表达、无需压缩时，修复指令不要求写 memory。
- 测试覆盖修复指令允许修改 memory 与迁移实质内容的要求，防止指令再次自相矛盾。

## Approach

修正 idle fix 的注入指令，让压缩 plan 与写 memory 同属一次修复的允许范围，并用测试锁定该契约。

- 修复指令把可编辑范围从仅 plan 改为 plan 与 memory，要求删除 plan 内容前先把实质信息移入 memory，其他文件与命令仍禁止。
- 更新 idle 指令测试，断言允许修改 memory、要求迁移实质内容，并保留禁止其他文件与命令的断言。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不改变 plan 长度上限、语义 judge 判定标准和自动修复轮数上限 |
| 2 | 不改变讨论确认、plan review、实现与关闭流程 |

**Touch points**

| Path | What to do |
|---|---|
| `global/host/idle-followup.ts` | 修正 fix 指令的可编辑范围与 memory 迁移要求 |
| `global/host/idle-loop.test.ts` | 更新指令文本断言，覆盖允许 memory 与禁止其他文件 |

## Follow-ups

- None
