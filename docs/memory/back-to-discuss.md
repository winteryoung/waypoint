# Working memory: back-to-discuss

## Research

- 工作流是瀑布式的：`global/status.ts:11` 的 `STATUS_SEQUENCE` 单向；每个 gate 只接受相邻/指定的状态；`plan-review.md:18` 每轮全量读 plan 与 memory。
- `global/prompts/plan-review.md:32` 明说没有提交边界、不承诺精确的新 diff：增量复核的基线只能是上一轮的记录。
- `global/prompts/code-review.md:42-43` 的范围与漏项判据都以 plan 为标尺；编码后改 plan 会让复核“自己批自己”。
- `global/prompts/plan-review.md:25` 复核记录（round / conclusion / blockers / files / reviewed scope）写在 memory，方案一变即失真。
- `global/prompts/code.md:8` 只有一句“按 plan 和 memory 实现变更和测试”：没有增量概念，子代理面对已改动的工作区只能自行推断。
- `global/close.ts:175` 已有 `git status --porcelain -uall` 的干净工作区检查，`-uall` 包含未跟踪文件，因此 plan 未提交时不算干净；可在 `/code` 前复用。
- `global/prompts/code-review.md:70`：复核通过后只允许改文档、注释、测试等非语义内容；要改行为不能停在通过态。

## Decisions

- 最终方向（人工）：waypoint 流程每轮仍完整走完（七个状态、只向前），但 `/plan-start` 复用当前文件：任务处于 `Knowledge captured` 时，`/plan-start` 把 plan/memory 重置为模板并作为下一轮的起点，同时压缩上下文。这样同一个文件、同一个会话可以流式地跑多轮。
- 由此不再需要：回退命令、循环门禁、delta 对照表、快照文件。历史留在提交和已沉淀的知识里；plan/memory 每轮不会变长。
- 重置的前置：上一轮沉淀已提交，工作区干净；否则重置会覆盖未提交内容。插件不提交。
- 基线仍由 `/code` 前的干净提交定义；方案复核全量读当前轮 plan；实现复核只看本轮 diff。
- 调用方式已定：无参数 `/plan-start` 作用于当前 active task；没有 active task 时保持现有的无参报错。实现上是从 marker 取任务名补成参数，复用带参分支。
- 约定层修复已纳入本任务：`## Requirements` 只写可观察验收条件，实现机制、调用路径、复用归 `## Approach`；在 `plan-start-conventions.md` 的这两条各补一句边界，测试绑定。复核判据 1 的“可观察结果”已覆盖，不复制第二份规则。
- 状态常量命名容易混：`global/status.ts:32` 的 `SEDIMENT_STATUS` 是“Implementation approved”（进入沉淀的门槛），`:34` 的 `CLOSE_STATUS` 才是“Knowledge captured”（重置条件）。实现时不要用错。
- 重置前必须确认 plan/memory 是已跟踪且已提交的文件（不要求整个工作区干净），否则会覆盖无法从 git 恢复的内容。
- 压缩摘要的 Goal 在重置后是模板占位符，摘要需要按“尚未填写”渲染（`global/hooks.ts:73` 逐字取 `## Goal`）。

## Abandoned

- `/plan-revise` 四态回退命令 + 回退提示 + 状态表外说明：因瀑布式结论放弃。
- 方案侧/代码侧 delta 对照表：没有稳定基线，中间任何编辑都会让它过期，放弃。
- 回退后按记录定义实现复核增量：记录不可信，放弃；增量改由提交边界定义。
