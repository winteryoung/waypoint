# 方案：工作流起点命令

> 记忆：`docs/memory/plan-start.md`

## 现状

> 工作流状态：方案讨论

### 待决策

- 无

### 后续待办

- 方案门禁 / 实现门禁的独立命令（各自带期望状态与通过后状态）
- agent 提示词（各节点由该命令调用的 agent 做什么）
- 安装脚本
- 旧工作流文件的去留
- 旧 `global/commands/*`（`plan-review` / `review` / `close-task`）与新命令的替换关系
- 让 `workflow/templates/plan.md`、`memory.md` 与插件内嵌骨架保持同源（生成或 lint）
- 修 `workflow/scripts/plan-lint.mjs`：它认的仍是旧骨架（批次 / 变更清单 / 旧 token / 未验证假设）

## 范围

<!-- 只写边界，不写理由：做 / 不做 / 落点。
     「不做」若是被否的真实备选，理由进 `## 决策`，这里只留结论或指针。
     落点是编码 agent 的边界：只改列出的文件，测试算实现的一部分。 -->

- 做：工作流起点命令：人运行 `/plan-start` 后，全局插件把工作流总则注入当前会话的**系统提示词**（system）；确保任务 Plan 与 Memory 存在，缺哪份就用内嵌骨架补哪份，最后让当前会话读取并报告当前状态。插件自包含（见 R7），不依赖 skill（见 R12）。状态名以 `AGENTS.md` 为唯一定稿。
- 不做：不做其他门禁命令、agent 提示词、安装脚本；不改 `workflow/` 下的旧流程文档与脚本（`workflow/templates/*` 属本项目范围，不在此列）；不改 `global/commands/` 下的旧命令；不改 `AGENTS.md` 的其余内容（只补状态名与入口）；不引入 `instructions`；不使用 skill；不使用 primary agent 承载规则；不使用 `instructions.entry`（experimental）；不做规则卸载 / 会话清理。
- 落点：
  - `AGENTS.md`（改）— 登记五个工作流状态名（方案讨论 / 方案门禁 / 执行中 / 实现门禁 / 完成；定稿即冻结，人写文档与 AI 写代码的依据）与入口命令
  - `global/plugins/waypoint.ts`（新建）— `Plugin.define({ id: "waypoint" })`；`setup` 注册 `/plan-start` 命令与 `context` hook；内嵌工作流总则（Plan 是唯一接口、门禁由人控制、状态只从 Plan 读、写状态前重读）与 Plan / Memory 骨架（分别以 `workflow/templates/plan.md`、`memory.md` 为准）；命令实现参数判定、确保 Plan / Memory 存在（缺哪份补哪份）、`ctx.storage` 激活标记；hook 只对激活会话把总则 push 进 `event.system`，先检查标记避免重复；不含节点枚举与流转规则
  - `workflow/templates/plan.md`（已改，`89a2818`）— 本项目骨架，删除「回退」列；插件内嵌副本以它为准

## 决策

<!-- 只收有真实备选、选错有代价的岔路口；显然的范围外不进表。
     一条一行；被否选项写理由。决策即定论，回退另开一条决策。 -->

| # | 结论 | 理由 | 被否选项 |
|---|---|---|---|
| R1 | 规则由人运行命令、经全局插件以系统提示词注入，不用 `instructions` 常驻 | 用户要显式控制加载时机；常驻规则会过期、占上下文；插件只在命令后激活当前会话 | 保留 `instructions`：会话一开始就注入，但无法按任务卸载 |
| R2 | 命令跑在当前会话，不带 `agent` / `subagent` | 只有当前会话才叫“注入”；subagent 拿到的是另一个上下文；插件注册的命令默认在当前会话执行 | 用 subagent：命令输出看不到、也不是当前会话 |
| R3 | 任务身份只从参数来；无参数时列 `docs/plan/*.md` 并停 | 不猜任务，避免改错 Plan | 从 git 状态 / 最近改动推断：会选错 |
| R4 | 工作流状态是 Plan 里的当前节点名；状态名在 `AGENTS.md` 定稿并冻结（人写文档、AI 写代码都以此为准）；插件不重复枚举；每个节点由一条命令触发，命令里写死期望状态与通过后状态，必须与 `AGENTS.md` 一致 | Plan 只记“在哪”；名字冻结后命令里重复写不会漂移；流转贴着命令走，一条边一个文件；状态变更由人触发，不自动流转 | 在插件里维护枚举：入口跟着节点变；只在命令之间约定、不在 `AGENTS.md` 落定：AI 写代码没有唯一依据；把门禁表写进 Plan：两处定义会漂移；命令自动流转：人失去控制 |
| R5 | 规则正文放全局插件；`/plan-start` 由插件注册；规则通过 `ctx.session.hook("context")` 注入当前会话的系统提示词（system），激活状态用 `ctx.storage` 记录 | 命令模板会展开成 user prompt；skill 正文经工具结果进入会话，不是系统级；`instructions.entry` 仍是 experimental；`context` hook 是文档公开的请求扩展点（官方示例就是 `event.system.push`），spike 已验证进入实际请求的 system；`ctx.storage` 是 durable 状态，服务重启后 hook 重新注册即可恢复 | 命令体自包含：展开成 user prompt；skill 承载：不是系统级；primary agent 承载：替换 build 基础提示且整会话切换；`instructions` 常驻：不能按命令加载；`instructions.entry`：experimental，不作为地基；`read` 规则文件：跨项目定位要硬编码路径 |
| R6 | 命令名 `/plan-start`，插件 ID `waypoint` | 命令名用名词前缀，让后续 `/plan-gate`、`/impl-gate` 能按 `plan` / `impl` 归组，`/` 列表里好筛；名字含 Plan 且避开 plan agent 与 plan 模式的语义混淆；插件 ID 用 `waypoint`（状态即航点、门禁是进入下一个航点），短、好记、不跟命令撞 | `/plan`：会被读成切 plan 模式，与实际行为不符；`/start-plan`：读着顺，但后续门禁命令按动词排会散掉；`/flow`：名字里没有 Plan，要额外解释；插件 ID 用 `workflow`：太泛，容易撞名；用 `plan-workflow`：描述性够，但不够个性化 |
| R7 | 工作流按全局使用设计：插件自包含，内嵌总则、Plan 与 Memory 骨架，不引用本仓路径 | 目标位置是 `~/.config/opencode/plugins/waypoint.ts`，就是在别的项目里用；依赖本仓文件会在换项目 / 换机器时直接失效。骨架很小，复制成本低于让每个项目先拉本仓 | 项目级插件（`.opencode/plugins/`）：只在本仓可用，跨项目失效；插件里写绝对路径读本仓模板：换机器就断 |
| R8 | 状态名以 `AGENTS.md` 为唯一定稿，命令自带“期望的当前状态 / 通过后写入的状态”，必须与之一致；状态不符就停并问人 | 名字冻结，命令里的字面量不会漂移，改名成本也不再是问题；守卫让错误状态当场可见，不会静默写坏 | 只在命令之间约定、不在 `AGENTS.md` 落定：AI 缺唯一依据，新命令容易自造状态名；不设守卫：错误状态也能触发 |
| R9 | 状态分档更新，且只由当前节点的 agent 改：工作态（执行中）与进入门禁可自写并在回复里说明；门禁出口必须人说“通过”才写，人说“返工”就写回工作态；没人说“通过”时不得写 `完成` | 状态是交接信号，写错比晚写代价大；门禁由人控制，授权应落在人说“通过”这一步，而不是逼人手工编辑；旧流程就是主代理改状态、改前和人交互 | 任何状态变更都要人明确指令：进执行中也要等点头，摩擦大；agent 全自判：门禁变成 agent 判定，与 R4 冲突；人手工编辑：不可接受 |
| R10 | `/plan-start <task>` 确保 `docs/plan/<task>.md` 与 `docs/memory/<task>.md` 都存在：缺哪份用内嵌骨架补哪份，补 Plan 时初始状态写 `方案讨论`；已存在的文件只读，不覆盖 | 两份文件是任务的地基，入口先把地基铺好；Plan 与 Memory 独立判断，缺哪份补哪份，后续节点命令不用各自处理“文件不存在”；新任务从一句命令开始 | 只读加停止：入口最薄，但新任务每次要人手工复制模板；只补 Plan 不补 Memory（或反过来）：留下半套地基；交给后续命令创建：职责散落，谁创建谁负责不明确 |
| R11 | 本轮 `global/` 作为仓库源，手动复制到 `~/.config/opencode/plugins/waypoint.ts` 后验收；安装脚本另开任务 | 旧装法就是手动复制，`install.ps1` 已删除；安装脚本是独立任务，别混进命令设计；全局插件目录自动发现，不需要改 `opencode.json` | 直接在本仓 `.opencode/plugins/` 验证：快，但引入第三份拷贝且不是最终形态；本轮写安装脚本：范围膨胀 |
| R12 | 不再需要 skill ID / 项目标识防护：规则与命令同属全局插件，不存在项目级同名 skill 顶替；插件未加载时 `/plan-start` 不存在，不会静默加载别人的规则 | skill 载体已移除；项目标识是为 skill 设计的，留着只会增加无效契约；插件是代码，规则与命令同源 | 保留项目标识：没有 skill 载体可校验；把规则拆成独立文件再校验标识：多一层路径与版本问题，规则与命令不同源 |

## 对外契约

<!-- 按需节：不触碰对外形状就整节删掉。同一形状只在这里写一次。
     面 ∈ API / 页面 / 数据 / 外部资源 / 工具·CLI / 配置；兼容性 ∈ 兼容 / 新增 / 破坏。
     「破坏」行在「变更后」或「消费者」写迁移或回退去向。 -->

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | 无工作流起点命令 | `/plan-start [task]`：全局插件注册，在当前会话注入系统提示词级的工作流总则，定位或创建 Plan 与 Memory，让当前会话读取并报告当前状态 | 使用者 | 新增 |
| C2 | 配置 | 无全局插件 | 全局插件 ID `waypoint`，安装到 `~/.config/opencode/plugins/waypoint.ts`，自动发现；规则、命令、注入逻辑同源，不依赖 skill / `instructions` | 使用者 / 所有项目 | 新增 |

## 验收

<!-- 收尾逐条核对；没有命令就写人工清单。 -->

- **前置验证**：spike 已验证（临时项目，未入库）：`context` hook 的 `event.system.push` 进入实际请求的 system（parts 4→5），且 `ctx.storage` 在后续请求保留激活标记；插件注册的命令能出现在 `/` 列表并拿到参数，不成立就停，不进入实现。
- 插件未加载时 `/plan-start` 不存在；不存在用户提示词级的兜底命令（不得用普通 `.md` 命令模拟）。
- 新会话未运行 `/plan-start` 时 system 不含规则（用临时 `context` 日志或等价手段检查）；运行后 system 含规则，且用户消息里没有规则正文。
- `/plan-start` 在当前会话执行，不产生 subagent 会话；命令出现在 `/` 列表。
- `/plan-start` 无参数时列出 `docs/plan/*.md` 候选并停；候选为空时说明并停，不创建。
- 参数合法时，确保 `docs/plan/<task>.md` 与 `docs/memory/<task>.md` 都存在：缺哪份用内嵌骨架补哪份，补 Plan 时状态为 `方案讨论`；已存在的文件只读，不覆盖。输入是 task id 或 `docs/plan/` 下的路径都走这条。
- Plan 与 Memory 独立判断：只缺 Plan 时只补 Plan，只缺 Memory 时只补 Memory，另一份不动；两份都在时都不覆盖。
- 有 task 参数时，当前会话必须实际读取 Plan 与 Memory 并报告当前状态；不得凭参数或记忆猜状态。
- 参数判定：空参 → 列候选停。含 `/` 或以 `.md` 结尾 → 按路径处理：相对路径按 `docs/plan/` 解析，解析后的路径必须落在 `docs/plan/` 下并以 `.md` 结尾，否则列候选停；合法路径对应的 Plan 不存在时按该路径创建，不因不存在而停。其余 → 按任务 id 处理：须匹配 `^[A-Za-z0-9._-]+$`，否则列候选停；id 合法即任务身份，Plan / Memory 缺哪份补哪份。参数只有这两种合法形态；都不合法 → 列候选停。
- Plan 的 `> 工作流状态` 缺失或为空时说明并停（新建的 Plan 除外）；重复运行只重新定位，不换任务。
- 同一会话重复运行 `/plan-start` 不重复拼接规则；system 里只有一份总则。
- 状态行只由当前节点的 agent 改：工作态与进入门禁可在产物齐了后自写并说明；门禁出口必须人说“通过”才写，没人说“通过”时不得出现 `完成`。
- 规则正文只给总则与入口动作，不含节点枚举；状态值原样从 Plan 读出并报告，不做白名单校验。
- 节点之间的流转不写进插件；插件正文里没有“通过后进入 X”这类规则（可用 `rg` 在插件正文上检查）。
- 插件内嵌的 Plan 骨架与 `workflow/templates/plan.md` 逐字一致，Memory 骨架与 `workflow/templates/memory.md` 逐字一致（人工 diff 一次）。
- 在已有同名 `waypoint` skill 的项目里运行，`/plan-start` 仍按插件规则执行，不读取 skill 正文。
- `opencode.json` 不新增 `instructions` 条目；不使用 `instructions.entry`（experimental）；不使用 primary agent 承载规则。
- `AGENTS.md` 里的五个状态名与各节点命令的期望状态 / 通过后状态逐字一致；定稿后不改名。
- 先复制 `global/plugins/waypoint.ts` 到 `~/.config/opencode/plugins/waypoint.ts`，不改 `opencode.json`；再在本仓运行 `/plan-start plan-start`，报告的状态值与 Plan 的 `> 工作流状态` 行完全一致。
