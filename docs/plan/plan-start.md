# 方案：工作流起点命令

> 记忆：`docs/memory/plan-start.md`

## 现状

> 工作流状态：方案讨论

### 待决策

- 节点怎么切：方案讨论 → 方案门禁 → 执行中 → 实现门禁 → 收尾门禁 → 完成？（倾向这套；门禁由人控制）
- 节点与 agent 的对应：每个节点由人调用哪个 agent 推进？（旧 agents 有 implementer / plan-reviewer / code-reviewer，新工作流是否沿用？）
- 没有 Plan 时，`/plan-start <task>` 是否从模板创建 `docs/plan/<task>.md` 和 `docs/memory/<task>.md`？（倾向是）
- 安装方式：先在本仓 `.opencode/commands/` 与 `.opencode/skills/` 项目级验证，通过后再复制到 `~/.config/opencode/commands/` 与 `~/.config/opencode/skills/`；安装脚本另开任务？（倾向是）

### 后续待办

- 方案门禁 / 实现门禁 / 收尾门禁的独立命令
- agent 提示词（implementer / reviewer）
- 安装脚本
- 在 `AGENTS.md` 登记起点命令入口
- 旧工作流文件的去留
- 旧 `global/commands/*`（`plan-review` / `review` / `close-task`）与新命令的替换关系
- 让 `workflow/templates/plan.md` 与 skill 内嵌骨架保持同源（生成或 lint）

## 范围

<!-- 只写边界，不写理由：做 / 不做 / 落点。
     「不做」若是被否的真实备选，理由进 `## 决策`，这里只留结论或指针。
     落点是编码 agent 的边界：只改列出的文件，测试算实现的一部分。 -->

- 做：工作流起点命令：人运行 `/plan-start` 后，经 `workflow` skill 把工作流规则、节点定义（含每个节点由人调用哪个 agent 推进）、当前 Plan 与 Memory 加载到当前会话；能定位任务 Plan 并报告当前节点。skill 自包含（见 R7）。
- 不做：不做其他门禁命令、agent 提示词、安装脚本；不改旧工作流文件；不改 `global/commands/` 下的旧命令；不改 `AGENTS.md`（入口登记见「后续待办」）；不引入 `instructions`；不写插件。
- 落点：
  - `global/commands/plan-start.md`（新建）— 命令体：加载 `workflow` skill、要求复述节点清单、透传参数；不含规则正文
  - `global/skills/workflow/SKILL.md`（新建）— 工作流定义：节点、门禁、agent 对应、Plan/Memory 处理、参数与退化分支；内嵌 Plan 骨架，不引用本仓路径

## 决策

<!-- 只收有真实备选、选错有代价的岔路口；显然的范围外不进表。
     一条一行；被否选项写理由，回退写代价。 -->

| # | 结论 | 理由 | 被否选项 | 回退 |
|---|---|---|---|---|
| R1 | 规则由人运行命令、经 `workflow` skill 加载，不用 `instructions` 常驻 | 用户要显式控制加载时机；常驻规则会过期、占上下文 | 保留 `instructions`：会话一开始就注入，但无法按任务卸载 | 重新加回 `instructions` |
| R2 | 命令跑在当前会话，不带 `agent` / `subagent` | 只有当前会话才叫“注入”；subagent 拿到的是另一个上下文 | 用 subagent：命令输出看不到、也不是当前会话 | 改成 subagent 命令，但失去注入语义 |
| R3 | 任务身份只从参数来；无参数时列 `docs/plan/*.md` 并停 | 不猜任务，避免改错 Plan | 从 git 状态 / 最近改动推断：会选错 | 改回推断，但风险自担 |
| R4 | 工作流状态是 Plan 里的当前节点名；节点与门禁由 `workflow` 定义，人通过调用指定的 agents 推进状态变更 | Plan 只记“在哪”，不重复定义工作流；状态变更由人触发，不自动流转 | 把门禁表写进 Plan：两处定义会漂移；命令自动流转：人失去控制 | 把门禁表加回 Plan / 改回自动流转 |
| R5 | 规则正文放 `workflow` skill，`/plan-start` 命令体只留两三行加载指令 | 命令模板必然展开成一条 user prompt，V2 没有折叠开关；skill 经工具进入会话、结果默认折叠，且正是“按需加载一段规则”的官方机制（`opencode/autoinvoke: false` 保证只被显式加载） | 命令体自包含：每次运行展开一整页，规则与入口焊死；`read` 规则文件：跨项目定位要硬编码路径；primary agent 承载：等于 instruction 常驻并替换 build 基础提示；插件注入：维护与分发成本超范围 | 改回命令体自包含，代价是每次运行展开整页规则 |
| R6 | 命令名 `/plan-start`，规则 skill 名 `workflow` | 名词前缀让后续 `/plan-gate`、`/impl-gate` 能按 `plan` / `impl` 归组，`/` 列表里好筛；名字含 Plan 且避开 plan agent 与 plan 模式的语义混淆；skill 名保留描述性，不跟命令撞 | `/plan`：会被读成切 plan 模式，与实际行为不符；`/start-plan`：读着顺，但后续门禁命令按动词排会散掉；`/flow`：名字里没有 Plan，要额外解释 | 改回 `/plan`，代价是入口语义含糊、用户得靠文档记 |
| R7 | 工作流按全局使用设计：`workflow` skill 自包含，内嵌 Plan 骨架、不引用本仓路径 | 命令和 skill 的目标位置是 `~/.config/opencode/`，就是在别的项目里用；依赖本仓文件会在换项目/换机器时直接失效。骨架很小，复制成本低于让每个项目先拉本仓 | 项目级 skill（`.opencode/skills/`）：只在本仓可用，跨项目失效；skill 里写绝对路径读本仓模板：换机器就断 | 改成项目级 skill，代价是 `/plan-start` 退化为本仓专用 |

## 对外契约

<!-- 按需节：不触碰对外形状就整节删掉。同一形状只在这里写一次。
     面 ∈ API / 页面 / 数据 / 外部资源 / 工具·CLI / 配置；兼容性 ∈ 兼容 / 新增 / 破坏。
     「破坏」行在「变更后」或「消费者」写迁移或回退去向。 -->

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | 无工作流起点命令 | `/plan-start [task]`：命令加载 `workflow` skill（自包含，见 R7），由 skill 提供规则与节点，定位 Plan 与 Memory，报告当前节点 | 使用者 | 新增 |

## 验收

<!-- 收尾逐条核对；没有命令就写人工清单。 -->

- **前置验证**：先建一个临时隐藏 skill（`opencode/autoinvoke: false`），确认 `skill` 工具能按 ID 加载并拿到正文；不成立就按 R5 回退，不进入实现。
- 加载后可从会话看到“复述 skill 名 + 节点清单”这一步；对不上时先重试一次，仍失败则报错停止，不静默继续。
- 新会话未运行 `/plan-start` 时不加载新工作流规则；运行后能说出 Plan 定位、从 Memory 复述一条已核实事实（无 Memory 文件则说明没有）、当前节点。
- 运行 `/plan-start` 后，会话里的用户消息不超过 5 行，且不含节点清单、门禁表这类规则正文。
- `workflow` skill 设了 `opencode/autoinvoke: false`：未运行 `/plan-start` 时不会被模型自动选中。
- `/plan-start` 无参数时列出 `docs/plan/*.md` 候选并停；没有 `docs/plan/` 目录时说明并停，不擅自建目录。
- 带 task id 时只读 `docs/plan/<task>.md`；带路径时只读该路径。
- Plan 的 `> 工作流状态` 值不在节点清单里时，报告不一致并停，不改 Plan；重复运行只重新定位，不换任务。
- `/plan-start` 在当前会话执行，不产生 subagent 会话。
- `workflow` skill 正文能给出节点清单与“门禁由人控制”的规则；Plan 的 `> 工作流状态` 值来自该清单。
- `workflow` skill 正文能说明每个节点由人调用哪个 agent 推进；不自动流转。
- `opencode.json` 不新增 `instructions` 条目。
- 在本仓运行 `/plan-start` 并传入任务 `plan-start`，能读到本 Plan 并报告当前节点“方案讨论”。
