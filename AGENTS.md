# AGENTS.md

本仓正在原地搭一套「精简工作流」：规则不通过 `instructions` 常驻，由用户显式运行命令加载到当前会话；旧工作流已经卸载，旧文件只作历史，不再作为新流程的依据。工作流通过人来调用指定的agents来推进状态变更。

## Plan 的定位

Plan 是这个工作流唯一的人机接口，也是编码 agent 的交接面（Memory 只给 AI 读）；没有 Todo、没有批次，任务 Plan 放 `docs/plan/<task>.md`，骨架与格式以 `workflow/templates/plan.md` 为准。
