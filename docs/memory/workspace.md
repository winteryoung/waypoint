# Working memory: workspace

## Research

### Write gate

- `global/write-gate.ts:149` `registerWriteGate` 在 `execute.before` 读取 `active/<sessionID>`，用 `resolveProjectRoot`（`global/session.ts:206`，返回 `session.location.directory`）得到项目根，然后仅用 `equalsPath` 豁免 plan 与 memory（`:197-204`）。
- 拦截条件里没有任何“目标是否在工作区内”的判断：`global/write-gate.ts:200` 的 `blocked` 是“所有不等于 plan/memory 的绝对路径”，所以 `~/opencode-memory/` 这类工作区外路径也被拦。
- 路径解析：`resolveTargetPath`（`global/write-gate.ts:118`）把相对路径按项目根解析；`isInside` 已在 `global/paths.ts:48` 提供“严格位于目录内”的判定，可直接复用。
- 测试：`global/write-gate.test.ts:103-186` 明确断言“plan/memory 之外的写入在 Discussing/Plan review/Plan approved 被拒绝”，而且这些路径本来就在临时工作区内；没有工作区外路径的用例。新增用例应使用 `os.tmpdir()` 外的路径或 `root` 的兄弟目录。

### Baseline

- 计划行：`global/templates/plan.md:6` `> Review baseline: <baseline>`；创建与重置时由 `global/tasks.ts:145` `resolveBaseline` 用 `readHeadCommit`（`global/git.ts:76`）写 `HEAD`，无仓库/无提交写 `MISSING_BASELINE = "unavailable"`（`global/tasks.ts:52`）。
- 现状：`/code` 完全不看 baseline（`global/commands.ts:327` `codeTask` 只解析参数并 `runTransitionCommand`）；`global/prompts/code.md` 也没有相关内容。
- 消费方：`global/prompts/code-review.md:18-23` 与 `global/prompts/code-review-fast.md:14,22` 要求基线可被 `git rev-parse --verify` 解析，否则停下并要求人类处理。
- `global/status.ts` 只有 status 行的定位器；baseline 行没有解析/替换器，需要新增（或放在 `global/git.ts`）。
- 设计约束：`docs/waypoint-design.md:23` 写明“reset requires both files tracked and committed, and the plugin never commits on the user's behalf”；D1 选 B 会与这条冲突，需要同时改文档或明确例外。
- README：`README.md:13-27` “From zero to a closed task”；`global/readme-tables.test.ts:28-48` 只校验 fenced 代码块里 `opencode plugin add` 的那一行，新增 `git init` 不影响该测试。

### Plan conventions wording

- `global/prompts/plan-start-conventions.md` 的 `## Requirements` 一句现在包含 "each mapping to one observable result" 与 "Implementation mechanism, call path and reuse belong to `## Approach`"。
- `global/plan-start-conventions.test.ts:91-118` 精确断言这两段措辞（`:114` 是 `"each mapping to one observable result"`，`:110` 是 `"Implementation mechanism, call path and reuse"`，`:115` 禁止 Requirements 复述完整的 Approach 句）。改写时保留这两段原文即可不改该测试，只需补一条“使用者视角”的断言。
- conventions 由 `global/hooks.ts:181` 每轮注入 system prompt，改一处会影响每个 waypoint 会话与其子会话；`global/index.test.ts:970-976` 只断言 touch points 相关的三句，不涉及 Requirements 这句。
- `global/index.test.ts:987` 断言快审 prompt 用 "the goal and requirements can be judged by observable results"，改写时不要换成“业务语言”之类不可判定的词。

### Compaction failure (this session)

- 本地库 `~/.local/share/opencode/opencode.db`，本会话 `ses_dc8a7b341ffeYd6sjP0EjdjFEX`：`session_message` 的 `seq=5` 是 `type=compaction`，`data.status=failed`，`data.error.type=compaction.unavailable`，`message="Nothing to compact yet"`；同一会话 `seq<5` 没有任何消息。`seq=8` 才是 `# Task files are ready` 的 synthetic 交接。
- 查询全部 failed compaction（20 条里最近 6 条）：全部是 `seq=5`、`seq<5` 无任何消息，错误相同，说明触发条件是“排队 compaction 时会话还没有消息”，不是 plan 内容或 hook 逻辑。
- 代码路径：`/plan-start` 重置分支 `global/tasks.ts:532-551` → `handOffNewRound`（`:485`）→ `compactBeforeHandoff`（`global/session.ts:174`）无条件 `ctx.session.compact({ delivery: "queue" })`；`/plan-review`、`/code-review --fast`、`/fast-compact` 也共用它。
- 插件 API：`SessionDomain` 暴露 `context`（`node_modules/@opencode/plugin/dist/promise/session.d.ts:214`），`context({ sessionID })` 返回 `SessionMessageInfo[]`（`node_modules/@opencode/client/dist/promise/generated/client.d.ts:290`），可作为“会话是否已有消息”的判定；现有测试 mock 的 `ctx.session` 没有该方法，需要补。
- 现有测试 `global/index.test.ts:1241-1269` 断言重置顺序为 `set,set,compact,synthetic` 并检查 compaction marker；空会话跳过 compaction 需要新增用例并保留“有消息时仍压缩”的断言语义。

## Decisions

- D1：选 A。`/code` 不在用户仓库执行任何 git 命令；基线不可解析且没有 `HEAD` 时停下给命令，重跑时把 `HEAD` 写回。`docs/waypoint-design.md:23` 的“plugin never commits”约束保持不变。
- D2：选 A。README 只加一行 `git init`。
- D3：把“需求用使用者视角、实现细节归 Approach”的强调合并进 `## Requirements` 现有句子，不新增独立条目，`## Approach` 与 `## Scope` 不动。依据：现有句子已把 mechanism/call path/reuse 归 Approach，Scope 的 touch points 本来就是路径清单；新增一条会重复，且 conventions 每轮注入。
- D4：`global/prompts/plan-start-conventions.md:23` 的 write gate 条款写着“host rejects a write/edit/patch call that targets any other path”，与本次“只拦工作区内目标”直接冲突；该条属于模型可见的规则说明，所以做法是同步改写它，而不是只改代码。`AGENTS.md` 没有这条 gate 规则（其 Single source of truth 只约束规则定义唯一），无需改。
- D5：`/code` 新增“无 `HEAD` 即停下”改变了既有命令结果，`## External contracts` 的 C2 因此标 `breaking` 并写明迁移与回滚；纯列为 `added` 会低估兼容影响。
