# 方案：工作流起点命令

> 记忆：`docs/memory/plan-start.md`

## 现状

> 工作流状态：实现复核中

### 待决策

- 无

### 后续待办

- 方案复核 / 实现复核的独立门禁命令（各自带期望状态与通过后状态）
- agent 提示词（各节点由该命令调用的 agent 做什么）
- 安装脚本

## 范围

<!-- 只写边界，不写理由：做 / 不做 / 落点。
     「不做」若是被否的真实备选，理由进 `## 决策`，这里只留结论或指针。
     落点是编码 agent 的边界：只改列出的文件，测试算实现的一部分。 -->

- 做：工作流起点命令：人运行 `/plan-start` 后，全局插件从插件目录读取工作流总则并注入当前会话的**系统提示词**（system）；从调用会话所属项目解析项目根，确保任务 Plan 与 Memory 存在，缺哪份就用插件目录里的模板补哪份，最后把解析后的路径交给当前会话，让它实际读取并报告当前状态。插件目录自包含（见 R7），不依赖 skill（见 R12）。状态名以 `AGENTS.md` 为唯一定稿。删除 `workflow/templates/`，Plan / Memory 骨架以插件目录为唯一源。
- 不做：不做其他门禁命令、agent 提示词、安装脚本；不改 `AGENTS.md` 的其余内容（只补状态名、入口与「单一事实源」原则）；不引入 `instructions`；不使用 skill；不使用 primary agent 承载规则；不使用 `instructions.entry`（experimental）；不做主动或定时的规则卸载（激活标记只随会话删除回收，见 R20）。
- 落点：
  - `AGENTS.md`（改）— 登记五个工作流状态名（方案讨论 / 方案复核中 / 执行中 / 实现复核中 / 完成；定稿即冻结，人写文档与 AI 写代码的依据）与入口命令；把「单一事实源」写成一句原则（同一规则只在一处定义，其余位置只引用、不复述）
  - `global/plugins/waypoint/index.ts`（新建）— `Plugin.define({ id: "waypoint" })`；`setup` 注册 `/plan-start` 命令与 `context` hook，并订阅 `session.deleted` 回收激活标记。命令：归一化参数与路径（反斜杠统一为 `/`，`docs/plan/` 直用，裸相对路径落到 `docs/plan/`，绝对路径必须在该目录下，拒绝 `..`、子目录与非 `.md`），从调用会话所属项目解析项目根（取不到就报错停，不用 `ctx.location` / 服务 cwd / 插件目录兜底），按 `sessionID` 写 `ctx.storage` 激活标记，运行时从同目录读 `plan.md` / `memory.md`，缺哪份用对应模板补哪份（排他写，已存在只读；模板缺失或不可读就说明并停），返回带解析后 Plan / Memory 路径的交接 prompt（要求实际读取并原样报告状态行）。Hook：用 `event.sessionID` 查标记，只对激活会话把总则 push 进 `event.system`，同一请求只推一份。总则运行时从同目录读 `rules.md`（Plan 是唯一接口、门禁由人控制、状态只从 Plan 读、写状态前重读）；创建时只替换 `<任务名>`、`<task>`、`<当前节点名>`；不含节点枚举与流转规则，每条命令只写自己那条边的字面量。
  - `global/plugins/waypoint/rules.md`（新建）— 工作流总则正文；`index.ts` 运行时读取，不内嵌。
  - `global/plugins/waypoint/plan.md`（新建）— Plan 骨架唯一源，插件运行时读取；不再维护 `workflow/templates/` 副本。
  - `global/plugins/waypoint/memory.md`（新建）— Memory 骨架唯一源，插件运行时读取；不再维护 `workflow/templates/` 副本。
  - `workflow/templates/`（删除）— 不再维护第二份骨架；Plan / Memory 以插件目录为准。
  - `package.json`（改）— 加 devDependencies `@opencode/plugin@2.4.2` / `typescript` / `@types/node`，只用于本地类型检查，不影响插件运行
  - `package-lock.json`（更新）— `npm install` 生成
  - `tsconfig.json`（新建）— strict / noEmit，只 include `global/plugins/waypoint/index.ts`
  - `global/commands/`、`global/agents/`、`workflow/`、`.opencode/commands/reader-test.md`（删除）— 旧流程残留，本轮一次性清掉（见 R19）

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
| R7 | 工作流按全局使用设计：插件以目录自包含（`index.ts` + `rules.md` + `plan.md` + `memory.md`），总则与模板都运行时从同目录读取，不引用本仓路径 | 目标位置是 `~/.config/opencode/plugins/waypoint/`，在别的项目 / 机器上直接可用；总则和模板作为文件跟插件走，既能读文件，又不会依赖本仓或当前项目 | 单文件内嵌总则 / 模板：与仓库副本容易漂移，用户已否；读当前项目模板：别的项目没有；读本仓绝对路径：换机器就断 |
| R8 | 状态名以 `AGENTS.md` 为唯一定稿，命令自带“期望的当前状态 / 通过后写入的状态”，必须与之一致；状态不符就停并问人 | 名字冻结，命令里的字面量不会漂移，改名成本也不再是问题；守卫让错误状态当场可见，不会静默写坏 | 只在命令之间约定、不在 `AGENTS.md` 落定：AI 缺唯一依据，新命令容易自造状态名；不设守卫：错误状态也能触发 |
| R9 | 状态分档更新，且只由当前节点的 agent 改；唯一例外是入口命令创建 Plan 时写 `方案讨论`。非门禁状态（`方案讨论` / `执行中`）与进入门禁可自写并在回复里说明；门禁出口必须人说“通过”才写，人说“返工”就写回该门禁的入口工作态（方案复核中→方案讨论，实现复核中→执行中）；没人说“通过”时不得写 `完成` | 状态是交接信号，写错比晚写代价大；门禁由人控制，授权应落在人说“通过”这一步，而不是逼人手工编辑；入口创建是初始化，不是流转；两个门禁的入口工作态不同，返工不能统一回 `执行中`；旧流程就是主代理改状态、改前和人交互 | 任何状态变更都要人明确指令：进执行中也要等点头，摩擦大；agent 全自判：门禁变成 agent 判定，与 R4 冲突；人手工编辑：不可接受 |
| R10 | `/plan-start <task>` 确保 `docs/plan/<task>.md` 与 `docs/memory/<task>.md` 都存在：缺哪份用插件目录模板补哪份，补 Plan 时初始状态写 `方案讨论`；已存在的文件只读，不覆盖 | 两份文件是任务的地基，入口先把地基铺好；Plan 与 Memory 独立判断，缺哪份补哪份，后续节点命令不用各自处理“文件不存在”；新任务从一句命令开始 | 只读加停止：入口最薄，但新任务每次要人手工复制模板；只补 Plan 不补 Memory（或反过来）：留下半套地基；交给后续命令创建：职责散落，谁创建谁负责不明确 |
| R11 | 本轮 `global/plugins/waypoint/` 作为仓库源，手动复制整个目录到 `~/.config/opencode/plugins/waypoint/` 后验收；安装脚本另开任务 | 旧装法就是手动复制，`install.ps1` 已删除；安装脚本是独立任务，别混进命令设计；全局插件目录自动发现，不需要改 `opencode.json` | 直接在本仓 `.opencode/plugins/` 验证：快，但引入第三份拷贝且不是最终形态；本轮写安装脚本：范围膨胀 |
| R12 | 不再需要 skill ID / 项目标识防护：规则与命令同属全局插件，不存在项目级同名 skill 顶替；插件未加载且项目没有同名 `.md` 命令时 `/plan-start` 不存在，不会静默加载别人的规则 | skill 载体已移除；项目标识是为 skill 设计的，留着只会增加无效契约；插件是代码，规则与命令同源 | 保留项目标识：没有 skill 载体可校验；把规则拆成独立文件再校验标识：多一层路径与版本问题，规则与命令不同源 |
| R13 | 插件目录的 `plan.md` / `memory.md` 是 Plan / Memory 骨架的唯一源；`/plan-start` 运行时读同目录模板，创建文件时只替换 `<任务名>`、`<task>`、`<当前节点名>`，注释、示例行与空表行原样保留 | 模板作为文件随插件安装，运行时读取；只保留一份，不再维护 `workflow/templates/` 副本，避免两处漂移；生成规则仍只有三处替换 | 保留 `workflow/templates/` 再同步：多一份副本和生成 / lint；内嵌常量：用户已否；生成干净骨架：要额外定义删哪些注释 / 示例 / 空行，规则更多；读当前项目模板：别的项目没有 |
| R14 | 项目根从调用会话所属项目解析；取不到就报错停，不用 `ctx.location`、服务 cwd 或插件目录兜底 | 全局插件会在多个项目里运行；`ctx.location` 文档明确是插件位置，不是会话所属项目；用错根会把文件写到别的项目，宁可停下也不猜 | 用 `ctx.location`：会把插件位置当项目根；用 `process.cwd()`：可能是服务启动目录；用插件目录：必然写错 |
| R15 | 同一会话重复运行 `/plan-start` 始终以参数为准：同一 task 只重新定位并报告，不重复注入；显式传入不同 task 就切换并重新报告 | 任务身份只从参数来（R3）；锁定任务会让显式换 task 被静默忽略；注入按会话标记去重，同一 task 重复运行不应叠加规则 | 同一会话锁定第一个 task：显式换 task 会失效；每次运行都追加一份总则：system 会重复 |
| R16 | 旧 `global/commands/*` 不迁移、不在总则加“勿用”提示；项目收尾时全删 | 旧命令尚未装到全局（全局 `commands/` 只剩 `.bak`），当前风险低；迁移会扩大本轮范围；收尾统一删除最干净 | 在总则加“旧命令勿用”：多一条会过期的规则；本轮逐个改旧命令：范围膨胀，且它们本来就要删 |
| R17 | 项目自己定义 `.opencode/commands/plan-start.md` 视为显式覆盖：按项目命令执行，插件不检测、不报错；R12 的“不会静默加载”以项目没有同名命令为前提 | 同名 `.md` 一旦覆盖，插件 handler 根本不会执行，运行时检测不可行；项目显式放同名命令属于项目自己的选择，全局插件只服务没有同名命令的项目 | 插件运行时检测并停：被覆盖时检测不到；改命令名避开：会推翻 R6 |
| R18 | 工作流总则单独放 `global/plugins/waypoint/rules.md`，`index.ts` 运行时读取，不再内嵌 | 用户要求总则也读文件；文件可直接审阅 / 修改，插件目录自包含；与模板同一加载方式 | 内嵌总则：用户已否；读本仓路径：换项目断；读当前项目规则：别的项目没有 |
| R19 | 旧流程残留（`global/commands/*`、`global/agents/*`、`workflow/`、`.opencode/commands/reader-test.md`）本轮直接删除，不等项目收尾；R16 的删除时机由本条覆盖 | 新流程不再引用它们，留着只会让复核与后续命令反复读到旧口径（`todo-` / 批次 / `{{CORE}}`）；R16 担心的“迁移扩大范围”不成立，删除是纯减法；工作区未提交，可回滚 | 等收尾再删：旧口径持续干扰；只加“勿用”标记：多一条会过期的规则；只删 commands 保留 agents / workflow：引用仍断，`{{CORE}}` 与 `todo-` 没有对象 |
| R20 | 激活标记在会话删除时回收：`setup` 订阅 `session.deleted`，按 `data.sessionID` 调 `ctx.storage.remove`，并返回 `AbortController.abort` 作为 cleanup | `ctx.storage` 是插件级 durable 键值，没有 TTL，只写不删会随历史会话线性增长；会话删除是标记唯一的精确终点 | 不清理：永不回收；用 TTL：会误杀长期存活的会话，规则静默失效；写进 `session.metadata`：子会话与 fork 会继承，且 `update` 整段替换、需自行合并，风险更大 |

## 对外契约

<!-- 按需节：不触碰对外形状就整节删掉。同一形状只在这里写一次。
     面 ∈ API / 页面 / 数据 / 外部资源 / 工具·CLI / 配置；兼容性 ∈ 兼容 / 新增 / 破坏。
     「破坏」行在「变更后」或「消费者」写迁移或回退去向。 -->

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | 无工作流起点命令 | `/plan-start [task]`：全局插件注册，在当前会话注入系统提示词级的工作流总则，定位或创建 Plan 与 Memory，让当前会话读取并报告当前状态 | 使用者 | 新增 |
| C2 | 配置 | 无全局插件 | 全局插件 ID `waypoint`，以目录安装到 `~/.config/opencode/plugins/waypoint/`（`index.ts` + `rules.md` + `plan.md` + `memory.md`），自动发现；规则、命令、注入逻辑同源，不依赖 skill / `instructions` | 使用者 / 所有项目 | 新增 |

## 验收

<!-- 收尾逐条核对；没有命令就写人工清单。 -->

**前置 spike（已完成）**

- spike 已在临时项目跑过，代码已删。已确认：`context` hook 的 `event.system.push` 进入实际请求的 system（parts 4→5）；`ctx.storage` 在后续请求保留激活标记；插件命令出现在 `/` 列表并能拿到参数。插件目录解析已从 `@opencode/plugin` 加载器源码确认：Node 加载器给入口 URL 加 `__opencode_reload` 查询参数，`fileURLToPath` 会剥离；Bun 加载器直接加载入口文件，`import.meta.url` 指向插件目录；安装后仍做一次 smoke test。参数原文形态、项目根按客户端首次运行确认；命令优先级按 R17 处理。与假设不符就停下回报，不静默降级。

**命令与注入**

- 本仓没有 `.opencode/commands/plan-start.md`；插件未加载时本仓 `/plan-start` 不存在，不存在普通 `.md` 命令作为兜底。
- 新会话未运行 `/plan-start` 时，实际请求的 system 不含总则；运行后 system 含且只含一份总则，user 消息 parts 不含规则正文。
- 同一会话重复运行不重复注入；两个会话分别运行只影响各自会话（按 `sessionID` 存键）。
- `/plan-start` 在当前会话执行，不产生 subagent 会话；命令出现在 `/` 列表。
- 项目根从调用会话所属项目解析；两个项目各自运行只写自己的 `docs/plan/`；取不到根时报错停，不写 `ctx.location`、服务 cwd 或插件目录。

**参数与路径**

- 空参：列出 `docs/plan/*.md` 候选并停；`docs/plan/` 不存在或为空时说明并停，不创建。
- 归一化：反斜杠统一为 `/`，去掉开头的 `./`；以 `docs/plan/` 开头的路径直接使用（大小写不敏感平台按平台规则匹配前缀）；裸相对路径（`x`、`x.md`、`./x.md`）解析到 `docs/plan/`；绝对路径必须位于项目 `docs/plan/` 下；含 `..`、越界、非 `.md`、`docs/plan/` 下含子目录（如 `docs/plan/sub/x.md`、`sub/x.md`）→ 列候选停。
- Plan 必须是 `docs/plan/` 下的单层 `<task>.md`，不支持子目录；任务 id 须匹配 `^[A-Za-z0-9._-]+$`，由文件名去掉 `.md` 得到；Memory 固定为 `docs/memory/<task>.md`。
- 合法参数：Plan 与 Memory 独立判断，缺哪份补哪份；补 Plan 时初始状态写 `方案讨论`；已存在只读，不覆盖。
- 只缺 Plan 时只补 Plan，只缺 Memory 时只补 Memory；两份都在时都不覆盖。
- 读失败 / 路径是目录 / 权限不足：说明并停；创建用排他写，已存在转只读；并发冲突报错不覆盖。
- 不额外拦截 Windows 保留设备名（如 `CON`、`NUL`）；写入失败时按文件错误说明并停，不静默降级。
- 插件目录的 `rules.md`、`plan.md` / `memory.md` 缺失或不可读：`/plan-start` 说明并停，不创建任何任务文件；hook 读不到总则时记录错误并跳过注入。
- 有参数时，交接 prompt 必须包含解析后的 Plan 与 Memory 路径，并要求当前会话实际读取两份文件、原样报告 `> 工作流状态`，不得凭参数或记忆猜；以会话中出现对应 read 调用为证。
- Plan 的 `> 工作流状态` 缺失或为空时说明并停；新建的 Plan 在写入前同样校验模板生成内容含可读状态行，不要求状态值等于 `方案讨论`（已有任务可能已处于中间状态）。
- 同一会话重复运行同一 task：只重新读取并报告，不重复注入；显式换 task：按新参数切换并重新报告，Plan / Memory 按新 task 处理。

**总则与边界**

- 总则只含总则与入口动作，不含节点枚举；状态值原样从 Plan 读出并报告，不做白名单校验；总则正文在 `rules.md`，不在 `index.ts` 内嵌。
- 插件正文没有“通过后进入 X”这类规则：`rg -n "通过后进入|返工.*进入|→ *(方案|实现|执行|完成)" global/plugins/waypoint/index.ts` 无输出。
- 插件目录的 `plan.md` / `memory.md` 是唯一源；仓库不再有 `workflow/templates/` 目录；`index.ts` 不含 `PLAN_SKELETON` / `MEMORY_SKELETON` / `WORKFLOW_RULES` 常量，运行时从同目录读 `rules.md`、`plan.md`、`memory.md`；创建时只替换 `<任务名>`、`<task>`、`<当前节点名>`，注释、示例行与空表行原样保留。
- 项目自己定义同名 `.md` 命令视为显式覆盖，按项目命令执行，插件不检测也不报错。
- `opencode.json` 不新增 `instructions`；不使用 `instructions.entry`；不使用 primary agent 承载规则。
- `npx tsc --noEmit` 通过；VS Code 能解析 `@opencode/plugin`（devDependencies 已安装）。
- `AGENTS.md` 的五个状态名与命令字面量逐字一致；入口创建 Plan 时写 `方案讨论`（R9 的唯一例外），门禁命令的字面量与返工目标留后续验收。
- `AGENTS.md` 不承载 Plan 骨架；Plan / Memory 骨架只在 `global/plugins/waypoint/` 维护（当前 AGENTS.md 只登记状态名、入口命令与单一事实源原则）。
- `AGENTS.md` 的「单一事实源」是一句原则，不再指向不存在的 skill。
- 激活标记随会话删除回收：删掉一个激活过的会话后，`active/<sessionID>` 不再存在；插件重载时订阅随 cleanup 一起停止，不残留监听。
- 仓库不再有旧流程文件：`global/commands/`、`global/agents/`、`workflow/`、`.opencode/commands/reader-test.md` 均不存在；`npm test` 在无测试文件时退出码 0。
- 安装由用户手动复制整个 `global/plugins/waypoint/` 目录到 `~/.config/opencode/plugins/waypoint/`；实现 agent 不写全局目录。负向测试在临时环境执行并清理。
- 最后在本仓运行 `/plan-start plan-start`，报告的状态值与 `docs/plan/plan-start.md` 的 `> 工作流状态` 行完全一致。

**后续门禁（不属于本轮）**

- 门禁命令的期望状态 / 通过后状态、返工目标、节点 agent 的状态写入权，在门禁命令任务中验收。
