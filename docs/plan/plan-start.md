# 方案：工作流起点命令

> 记忆：`docs/memory/plan-start.md`

## 现状

> 工作流状态：方案讨论

### 待决策

- 没有 Plan 时，`/plan-start <task>` 是否从模板创建 `docs/plan/<task>.md` 和 `docs/memory/<task>.md`？（倾向是）
- 安装方式：先在本仓 `.opencode/commands/` 与 `.opencode/skills/` 项目级验证，通过后再复制到 `~/.config/opencode/commands/` 与 `~/.config/opencode/skills/`；安装脚本另开任务？（倾向是）

### 后续待办

- 方案门禁 / 实现门禁的独立命令（各自带期望状态与通过后状态）
- agent 提示词（各节点由该命令调用的 agent 做什么）
- 安装脚本
- 在 `AGENTS.md` 登记起点命令入口与节点顺序图
- 旧工作流文件的去留
- 旧 `global/commands/*`（`plan-review` / `review` / `close-task`）与新命令的替换关系
- 让 `workflow/templates/plan.md` 与 skill 内嵌骨架保持同源（生成或 lint）

## 范围

<!-- 只写边界，不写理由：做 / 不做 / 落点。
     「不做」若是被否的真实备选，理由进 `## 决策`，这里只留结论或指针。
     落点是编码 agent 的边界：只改列出的文件，测试算实现的一部分。 -->

- 做：工作流起点命令：人运行 `/plan-start` 后，经 `workflow` skill 把工作流总则、当前 Plan 与 Memory 加载到当前会话；能定位任务 Plan 并报告当前节点。skill 自包含（见 R7）。
- 不做：不做其他门禁命令、agent 提示词、安装脚本；不改旧工作流文件（`workflow/templates/plan.md` 例外，只改决策表表头）；不改 `global/commands/` 下的旧命令；不改 `AGENTS.md`（入口登记见「后续待办」）；不引入 `instructions`；不写插件。
- 落点：
  - `global/commands/plan-start.md`（新建）— 命令体：加载 `workflow` skill、按其总则处理参数；加载失败就说明并停；不含规则正文
  - `global/skills/workflow/SKILL.md`（新建）— 工作流总则（Plan 是唯一接口、门禁由人控制、状态只从 Plan 读）、Plan/Memory 处理、参数与退化分支；内嵌 Plan 骨架，不引用本仓路径；不含节点枚举与流转规则（骨架里的初始状态值除外）
  - `workflow/templates/plan.md`（改）— 决策表删「回退」列，注释改口径

## 决策

<!-- 只收有真实备选、选错有代价的岔路口；显然的范围外不进表。
     一条一行；被否选项写理由。决策即定论，回退另开一条决策。 -->

| # | 结论 | 理由 | 被否选项 |
|---|---|---|---|
| R1 | 规则由人运行命令、经 `workflow` skill 加载，不用 `instructions` 常驻 | 用户要显式控制加载时机；常驻规则会过期、占上下文 | 保留 `instructions`：会话一开始就注入，但无法按任务卸载 |
| R2 | 命令跑在当前会话，不带 `agent` / `subagent` | 只有当前会话才叫“注入”；subagent 拿到的是另一个上下文 | 用 subagent：命令输出看不到、也不是当前会话 |
| R3 | 任务身份只从参数来；无参数时列 `docs/plan/*.md` 并停 | 不猜任务，避免改错 Plan | 从 git 状态 / 最近改动推断：会选错 |
| R4 | 工作流状态是 Plan 里的当前节点名；skill 只写总则，不定义节点枚举与流转；每个节点由一条命令触发，命令直接调 agent 并声明期望状态与通过后状态 | Plan 只记“在哪”，不重复定义工作流；流转贴着触发命令走，一条边一个文件；状态变更由人触发，不自动流转 | 在 skill 里集中维护枚举与流转：改一个节点要动入口，入口变成框架；把门禁表写进 Plan：两处定义会漂移；命令自动流转：人失去控制 |
| R5 | 规则正文放 `workflow` skill，`/plan-start` 命令体只留两三行加载指令 | 命令模板必然展开成一条 user prompt，V2 没有折叠开关；skill 经工具进入会话、结果默认折叠，且正是“按需加载一段规则”的官方机制（`opencode/autoinvoke: false` 保证只被显式加载） | 命令体自包含：每次运行展开一整页，规则与入口焊死；`read` 规则文件：跨项目定位要硬编码路径；primary agent 承载：等于 instruction 常驻并替换 build 基础提示；插件注入：维护与分发成本超范围 |
| R6 | 命令名 `/plan-start`，规则 skill 名 `workflow` | 名词前缀让后续 `/plan-gate`、`/impl-gate` 能按 `plan` / `impl` 归组，`/` 列表里好筛；名字含 Plan 且避开 plan agent 与 plan 模式的语义混淆；skill 名保留描述性，不跟命令撞 | `/plan`：会被读成切 plan 模式，与实际行为不符；`/start-plan`：读着顺，但后续门禁命令按动词排会散掉；`/flow`：名字里没有 Plan，要额外解释 |
| R7 | 工作流按全局使用设计：`workflow` skill 自包含，内嵌 Plan 骨架、不引用本仓路径 | 命令和 skill 的目标位置是 `~/.config/opencode/`，就是在别的项目里用；依赖本仓文件会在换项目/换机器时直接失效。骨架很小，复制成本低于让每个项目先拉本仓 | 项目级 skill（`.opencode/skills/`）：只在本仓可用，跨项目失效；skill 里写绝对路径读本仓模板：换机器就断 |
| R8 | 节点名不集中定义，由各节点命令自带“期望的当前状态 / 通过后写入的状态”；状态不符就停并问人 | 改名只影响引用它的命令与骨架初值，漏改会被守卫当场拦住，不会静默写错；每条命令读一个文件就能判断自己该不该跑 | 在 skill 里维护节点枚举：改一个节点要动入口，skill 变框架；不设守卫：命令可在错误状态下触发，写坏状态 |
| R9 | 状态分档更新，且只由当前节点的 agent 改：工作态（执行中）与进入门禁可自写并在回复里说明；门禁出口必须人说“通过”才写，人说“返工”就写回工作态；没人说“通过”时不得写 `完成` | 状态是交接信号，写错比晚写代价大；门禁由人控制，授权应落在人说“通过”这一步，而不是逼人手工编辑；旧流程就是主代理改状态、改前和人交互 | 任何状态变更都要人明确指令：进执行中也要等点头，摩擦大；agent 全自判：门禁变成 agent 判定，与 R4 冲突；人手工编辑：不可接受 |

## 对外契约

<!-- 按需节：不触碰对外形状就整节删掉。同一形状只在这里写一次。
     面 ∈ API / 页面 / 数据 / 外部资源 / 工具·CLI / 配置；兼容性 ∈ 兼容 / 新增 / 破坏。
     「破坏」行在「变更后」或「消费者」写迁移或回退去向。 -->

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | 无工作流起点命令 | `/plan-start [task]`：命令加载 `workflow` skill（自包含，见 R7），由 skill 提供总则，定位 Plan 与 Memory，报告当前节点 | 使用者 | 新增 |

## 验收

<!-- 收尾逐条核对；没有命令就写人工清单。 -->

- **前置验证**：先建一个临时隐藏 skill（`opencode/autoinvoke: false`），确认 `skill` 工具能按 ID 加载并拿到正文；不成立就按 R5 回退，不进入实现。
- skill 未生效时 `/plan-start` 说明并停，不凭对话记忆模拟执行；有 task 参数时，运行后必须看到读 Plan、报当前状态、读 Memory 这三个动作，缺任一步即视为未生效。
- 新会话未运行 `/plan-start` 时不加载新工作流规则；运行后能说出 Plan 定位、从 Memory 复述一条已核实事实（无 Memory 文件则说明没有）、当前节点。
- 运行 `/plan-start` 后，会话里的用户消息不超过 5 行，且不含 skill 正文（总则、Plan 骨架）。
- `workflow` skill 设了 `opencode/autoinvoke: false`：未运行 `/plan-start` 时不会被模型自动选中。
- `/plan-start` 无参数时列出 `docs/plan/*.md` 候选并停；没有 `docs/plan/` 目录时说明并停，不擅自建目录。
- 带 task id 时只读 `docs/plan/<task>.md`；带路径时只读该路径。
- Plan 的 `> 工作流状态` 缺失或为空时说明并停，不改 Plan；重复运行只重新定位，不换任务。
- 状态行只由当前节点的 agent 改：工作态与进入门禁可在产物齐了后自写并说明；门禁出口必须人说“通过”才写，没人说“通过”时不得出现 `完成`。
- `/plan-start` 在当前会话执行，不产生 subagent 会话。
- `workflow` skill 正文只给总则与入口动作，不含节点枚举；状态值原样从 Plan 读出并报告，不做白名单校验。
- 节点之间的流转只写在命令里（命令调 agent 并声明期望状态 / 通过后状态），skill 里没有任何“通过后进入 X”的规则。
- `opencode.json` 不新增 `instructions` 条目。
- 在本仓运行 `/plan-start` 并传入任务 `plan-start`，能读到本 Plan 并报告当前节点“方案讨论”。
