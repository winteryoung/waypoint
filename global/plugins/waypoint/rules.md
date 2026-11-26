# 工作流总则

- Plan 是唯一的人机接口，也是编码 agent 的交接面；Memory 只给 AI 读。任务 Plan 放项目的 `docs/plan/<task>.md`，工作记忆放 `docs/memory/<task>.md`。
- 门禁由人控制：AI 不自行判定门禁通过。
- 状态只从 Plan 的 `> 工作流状态` 行读取，原样使用，不猜测、不映射、不校验白名单。
- 写状态前先重读 Plan 的当前状态；状态不符就停下并问人。
- Git 提交由人做：AI 只改工作区，不自行 `git commit` / `git push`；人明确要求时才代为提交。
