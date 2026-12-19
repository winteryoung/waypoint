# Plan: work

> Memory: `docs/memory/work.md`

> Workflow status: Implementation approved
> Review baseline: db456c61be34756c03be7d65fd4fe2613c1a1faf

## Goal

整理 README：删除迁移说明，并用简洁语言说明 fast compaction 对审查上下文隔离的作用。

## Open decisions

- None

## Requirements

- 读者打开 README 时不再看到 `Migration from earlier versions:` 段落及其中的命令移除、`cpb` 选项移除说明。
- README 中用一两句简洁的话说明：审查 handoff 前会用固定摘要压缩会话，使审查在隔离了实现对话的上下文中进行。
- 除上述新增说明外，README 其余内容（安装、流程、交互语言、任务名复用中的既有说明、限制、许可证）及章节顺序保持不变。

## Approach

删除迁移段落；在 README 已有的 `/fast-compact` 说明处补充审查前压缩与上下文隔离的简述。

## Scope

**Not doing**

| # | Item |
|---|---|
| 1 | 不修改代码、提示词、模板或其他文档 |
| 2 | 不补充替代性的迁移说明 |
| 3 | 不展开压缩的内部实现细节 |

**Touch points**

| Path | What to do |
|---|---|
| `README.md` | 删除迁移段落，并补充 fast compaction 对审查上下文隔离的简述 |

## Follow-ups

- None
