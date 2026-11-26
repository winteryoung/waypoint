# 方案：enhance-plan-template

> 记忆：`docs/memory/enhance-plan-template.md`

## 目标

把 plan 的写法约定从模板注释收敛到一份独立的约定文件，并把 `rules.md` 从工作流总则重新定位为 plan 的约定；模板只留骨架。

## 现状

> 工作流状态：执行中

- 模板文件：`global/plugins/waypoint/templates/plan.md`。`/plan-start` 新建任务时读取它，替换 `<任务名>`、`<task>`、`<当前节点名>` 后写入 `docs/plan/<task>.md`；模板随插件安装到全局目录（`scripts/install.mjs` 递归复制）。
- 现行模板结构：`目标` → `现状`（含 `待决策`、`后续待办`）→ `范围` → `实现思路` → `决策` → `实现约定` → `对外契约`；每节带一段 HTML 注释，解释该节收什么。
- 注释随每个新建 plan 复制，主要给 planning 阶段的 AI 看；coder 子代理读填好的 plan 即可，不需要写法说明。`rules.md` 又重复了 plan/memory 角色与状态纪律，两处事实源。
- `rules.md` 现状五条：plan 唯一接口、门禁由人控制、状态只从状态行读取、写状态前重读、Git 提交由人做。插件只在激活会话里把它注入 system；各节点命令自己处理前置与后置（`plan-start` 校验文件与状态行，`plan-close` 有 `decideClose` 与提交/删除步骤）。
- `Git 提交由人做` 与 `plan-close.md` 要求 AI 提交冲突，且仓库策略不属于 plan 的约定；该条已从 `AGENTS.md` 移除。
- 本任务的五条模板改动来自已关闭的 `plan-close` 任务「后续待办」，现已转入本 plan。
- 安装测试 `scripts/install.test.mjs` 只比较文件列表与字节，不断言模板各节内容；改模板不需要同步测试。
- 改模板只影响之后由 `/plan-start` 新建的任务，不改已有的 `docs/plan/*.md`。

### 待决策

- 无

### 后续待办

- 无

## 范围

- 不做：不改五态状态机（仍由 `AGENTS.md` 定义）；不改 `status.ts`；不改 `plan-start.md` / `plan-close.md` 提示词；不引入 todo；不改其他任务的 `docs/plan/*.md`；不自动安装到全局目录。
- 落点：
  - `global/plugins/waypoint/templates/plan.md` — 删除全部注释，只留骨架、占位符与空表格
  - `global/plugins/waypoint/templates/memory.md` — 删除注释，角色约定移入约定文件
  - `global/plugins/waypoint/plan-conventions.md` — 新增：plan 的约定，替代 `rules.md`
  - `global/plugins/waypoint/rules.md` — 删除
  - `global/plugins/waypoint/index.ts` — 读取新文件名，术语「总则」改为「约定」
  - `global/plugins/waypoint/conventions.test.ts` — 新增：断言模板标题与「各节职责」一一对应且顺序一致
  - `scripts/install.test.mjs` — 漂移用例改用 `plan-conventions.md`
  - `docs/plan/enhance-plan-template.md` — 本 plan

## 实现思路

- 新建 `plan-conventions.md`，标题 `# plan 的约定`，三节：文件与角色（plan 唯一接口、memory 只给 AI 读、路径与任务 id）、状态行（原样读取、人拍板推进、改写前重读）、各节职责（每节一句话，跨节规则写在对应条目下：待决策结论进决策、被否备选的理由进决策、AI 自定做法进实现约定）。
- 约定文件只写 plan 自身的约定，不写五态列表、命令流程或 Git 策略。
- `templates/plan.md` 删掉所有 `<!-- -->`，保留标题、`> 记忆`、`> 工作流状态`、`待决策` / `后续待办` 的 `- 无`、`不做` / `落点`、表格结构与 `<...>` 占位符。
- `templates/memory.md` 删掉注释，只留标题。
- 删除 `rules.md`；`index.ts` 里 `readRules` 改为读 `plan-conventions.md`，`kind`、报错文案、启动命令描述与注释中的「总则」统一改为「约定」。
- 安装测试里拿 `rules.md` 做漂移样例的用例改用 `plan-conventions.md`。
- 新增 `conventions.test.ts`：从模板提取 `##` / `###` 标题，与约定文件「各节职责」里反引号标出的标题按顺序全等比较，锁住结构漂移。

## 决策

| # | 结论 | 理由 | 被否选项 |
|---|---|---|---|
| R1 | `rules.md` 重定位为 plan 的约定，门禁留在各节点命令 | 节点自带前后置，全局总则只会与命令重复并漂移 | 保留「工作流总则」：没有它独有的内容 |
| R2 | 写法说明从模板移到约定文件，模板不留注释 | 注释随每个 plan 复制，且与约定文件构成两份事实源；coder 只需要填好的内容 | 注释留在模板：在子代理与 coder 场景没有收益 |
| R3 | 删除 Git 提交规则，不再记录 | 提交只发生在 `plan-close` 内，由该命令自己授权；仓库策略不属于 plan | 留在约定文件或各项目 `AGENTS.md`：两处都不需要 |

## 实现约定

- 文件名用 `plan-conventions.md`，标题与环境说明统一用小写 `plan`。
- `index.ts` 术语统一为「约定」，不保留「总则」字样。
- 约定文件与模板不写具体任务内容。
- 改完运行 `npx vitest run` 与 `npx tsc --noEmit`。
- 是否需要安装到全局目录由人决定；本任务只改仓库内文件。
