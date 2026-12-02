# Working memory: workspace

## Research: cause and evidence

现象：配置 `language: "Chinese"` 时，每次 waypoint compaction 后的第一条助手回复先出现英文叙述（如 `I'll start by reading...`），同一轮稍后即恢复中文。结论标记为 B：语言指令一直在 system 中，但压缩后紧邻模型的内容（英文固定摘要、英文 handoff）缺少中文锚点，模型先被带偏。

- 代码侧：语言指令仅在 `context` hook 注入，见 `global/hooks.ts:192-221`；注入按文本完全相等去重，只对 primary 请求生效。摘要构建为 `renderHandoffSummary`（`global/hooks.ts:72-97`）与 `buildHandoffSummary`（`global/hooks.ts:100-123`）；`registerCompactionHook`（`global/hooks.ts:272` 起）只写 `event.result`，不注入语言。
- OpenCode 宿主（2.4.3）：`packages/core/src/session/model-request.ts:464-469`，`primary` 请求触发 `context` hook，`compaction` 请求只触发 `compaction` hook。未找到「压缩后第一条 primary 请求不触发 context」的路径，故排除 A（指令缺席）。
- 探针实验（临时目录已删除，实验中断）：为每条 `http.request` 读取 body，所有 primary 请求 body 均包含 `Interaction language: Chinese` 与 `Waypoint plan conventions`；`context` hook 看到的 `event.system` 不含注入文本（注入发生在 hook 返回前，符合预期）。
- 会话库审计（`C:/Users/Administrator/.local/share/opencode/opencode.db`）：`ses_dc8a7b341ffeYd6sjP0EjdjFEX` compaction seq 782 后第一条文本 seq 785 为英文 `I'll start by reading the plan, memory, and normative text.`，seq 969 同轮恢复中文；compaction seq 1918 后 seq 1921 为英文 `I'll read both files now.`，seq 1935 恢复中文。其他 waypoint 会话有同样模式。
- 本会话现场复现：`/plan-start` handoff 后第一条回复 `I'll read both files now.` 为英文，紧接着的汇报为中文；当前 system 中明确存在 `# Interaction language: Chinese`。

## Inventory: plugin options

- 只有 `language`（字符串，默认 `English`，见 `global/language.ts:5,15-23`）与 `cpb`（布尔，默认关闭，见 `global/cpb/compact-maturity.ts:155-163`）。没有其它可定制项。

## Research: compaction summary visibility

- TUI 始终把 compaction 消息的 summary 文本渲染在 `Compaction` 分隔线下方，见 OpenCode 源码 `packages/tui/src/routes/session/index.tsx:2345-2407`（`CompactionMessage`：`content()` 非空即渲染）。插件没有隐藏该消息的接口；summary 为空会让 TUI 不渲染正文，但同时会让模型失去压缩后的上下文，不可行。
- 因此「用户看不到摘要」无法由 waypoint 单方面实现，可做的是压缩 summary 的可见内容（删除元说明或改写成中性英文），以及把语言指令追加进去。

## Discussion decisions

- D1 = (a)：保留交接开场白；只修语言，不要求模型跳过开场白。
- D2 = (b)：删除摘要的元说明段（`This is the summary waypoint writes at a node handoff...`）；用户认为 (b)/(c) 效果等价，选择最短的删除。摘要保留字段需用户与模型都能直接读懂。
- 摘要整体隐藏不可行（见下节），因此只压缩可见内容。
- D3 = (a)：摘要开头不再说明上下文被截断，也不写替代说明。模型侧已有宿主 `<conversation-checkpoint>` 包装说明（`packages/core/src/session/runner/to-llm-message.ts:294-336`），用户侧 TUI 已有 `Compaction` 分隔线（`packages/tui/src/routes/session/index.tsx:2380-2385`）。

## Rejected alternatives

- A（压缩后第一条 primary 请求缺语言指令）：无源码路径支持，探针显示 primary 请求普遍带指令，排除。
- 在 compaction 请求或 `compaction` hook 的 system 注入语言：waypoint 的固定摘要不发起模型请求，注入改变不了压缩后第一条回复的锚点；且会改变压缩请求形状。
- 全文翻译摘要模板：成本高，且与「摘要非人类界面」的定位不符。
- subagent 语言继承：用户明确表示 subagent 用户看不见，无所谓，移出范围。
