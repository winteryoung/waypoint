# Working memory: workspace

## Where the rule lives

- `global/prompts/plan-sediment.md:16` 三个去处之一写作 `explicitly decide not to do it with a reason`；`:17` 逐条呈现时要求「不做时给出理由」。
- 只有新建 plan 与追加 `docs/backlog.md` 带写入动作（`:20`）；`:22` 随后把 `## Open decisions` / `## Follow-ups` 清成 `- None`，`/plan-close` 再删掉 plan 与 memory，所以理由从未落盘，只存在于对话里。
- 仓库内除 `docs/backlog.md:7`（待议项本身）外没有其他文档描述这条规则；`global/index.test.ts:1310-1329` 的 sediment prompt 测试只断言逐条确认等短语，不涉及理由，文案改动不会破坏测试。
- 同类规则见 `global/prompts/plan-start-conventions.md:16`：`## Scope / Not doing` 里真实被否的替代方案，理由写进 memory（任务结束同样删除）。本次决定不碰它。

## Decision

- 人已选择：删掉「给理由」，不为理由安排任何落点。
- 复审时确认：`docs/backlog.md:7` 的「sediment 增加一个保守模式。默认」是人工新增并保留，不属于本次实现。
