# 工作记忆：fast-plan-review

## 现状（调研结论）

- 仓库正在执行 `global-prompts`（`docs/plan/global-prompts.md`，状态 `执行中`）：提示词已迁到 `global/prompts/`，`global/index.ts` 拆出 `global/commands.ts` 等模块；本任务等它完成后实施。
- `/plan-review` 入口：`global/commands.ts` 的 `planReviewTask` 先 `rejectTaskArgument("plan-review", …)`（同文件），再 `runTransitionCommand`，`promptFile: "plan-review.md"`；`readPrompt` 统一拼 `prompts/` 前缀（`global/plugin-files.ts`）。
- 参数先例：`global/commands.ts` 的 `parseCodeArguments` 只认 `--auto-review`，未知 `--` 参数报错、多余文本报「不接受任务参数」；`codeTask` 通过 `runTransitionCommand` 的 `appendPromptFile` 拼接 `code-auto-review.md`。`--fast` 复用同一套单开关解析，但提示词走替换而非追加。
- 交接例程：`runTransitionCommand` 固定顺序为 门禁判定 → 改状态 → `compactBeforeHandoff` → synthetic（`delivery: "queue"`）。`promptFile` 已足够支持按开关换文件，不需要新增机制。
- 压缩：`compactBeforeHandoff` 每次交接前 `ctx.session.compact({delivery:"queue"})`；摘要由插件拼字符串、不调模型。fast 保持压缩。
- 规范：`AGENTS.md:19` 仍写「只有 `/plan-start` 接收任务参数；其余命令……非空文本报错」，要补「命令开关不算任务参数」；`AGENTS.md:25-27` 新增「模型可见提示词放 `global/prompts/`」原则。`docs/waypoint-design.md:12-13` 已写 `/code --auto-review`，第 10 行未写 `/plan-review --fast`。
- 测试绑定点：`global/index.test.ts` 绑定命令注册名与顺序；`plan-review` 的 description 等于 `prompts/plan-review.md` 首行；`describeReviewCommand` 的「拒绝任务参数」用例传入普通文本，仍会被新解析拒绝，不需改，只需新增 `--fast` 用例；文案断言同时扫 `plan-review.md` 与 `code-review.md`。
- 安装：`scripts/install.mjs` 整目录镜像；`scripts/install.test.mjs` 用源目录递归比对，新增 `prompts/plan-review-fast.md` 不用改安装脚本或测试。
- 提示词规模：`global/prompts/plan-review.md` 65 行，含子代理、读取纪律、复核记录、6 条判据、输出、主代理处理、交付前自检。

## 被否与理由

- D1 乙（并入 `global-prompts` 的落点）：被否。会扩大另一个执行中任务的范围；改为等其完成后按迁移后布局实施。
- D2 乙（不更新设计文档）：被否。表中已有 `/code --auto-review`，不补会让命令口径不一致。
- 跳过交接前压缩：被否。压缩摘要由插件拼字符串、不调模型，压缩本身不产生模型请求；跳过反而让后续回合上下文更长。
- 把模式记进 memory 自动沿用：被否。重跑应由人显式发起，模式不持久化，避免隐式行为。
- 提示词采用「追加」而非「替换」：被否。完整协议写死「起子代理」「写复核记录」，与 fast 冲突；改为 fast 时整份替换，提示词自包含。
- fast 提示词复制完整版 6 条判据与收尾规则：被否。`AGENTS.md` 单一事实源要求同一规则只在一处定义，其余位置引用；fast 只引用完整版对应小节，测试绑定引用关系与「不含子代理/复核记录」。

## 决定（已写入 plan）

- D1 等 `global-prompts` 完成后按迁移后的路径实施。
- D2 同步更新 `docs/waypoint-design.md` 的「状态与命令」表。
- 复核主体：fast 不启子代理，主代理直接复核。
- 模式只随当次命令传入，不持久化；保持交接前压缩。
- 单一事实源：fast 提示词引用 `plan-review.md` 的 `## 方案复核判据`、`## 输出`、`## 主代理处理`、`### 交付前自检`，不复制规则。

## 实现细节备注

- `planReviewTask` 改为解析单开关后，原有「plan-review 拒绝任何非空文本」测试仍适用（传入的是普通文本）；新增未知 `--` 参数与 `--fast` 用例。
- 单开关解析可把 `parseCodeArguments` 泛化成 `parseSingleFlag(raw, flag)`，`codeTask` 与 `planReviewTask` 各自传入自己的 flag 和命令名，错误文案仍带命令名。
- fast 提示词需明确「只读 `plan-review.md` 的上述四节，其余章节不适用」，避免与完整版子代理协议冲突；并写明失败路径保持 `方案复核中`、重跑不沿用模式、不手改状态行、不 `git`。

## 复核记录

- 轮次：第 1 轮
- 结论：不通过
- 阻塞项：
  1. 落点与 `global-prompts` 迁移后的布局冲突：原 `global/index.ts`、`global/plan-review.md` 已不是实现位置或已不存在。
  2. 新提示词复制完整版 6 条判据与收尾规则，违反 `AGENTS.md` 单一事实源。
- 本轮修复涉及的文件：`docs/plan/fast-plan-review.md`、`docs/memory/fast-plan-review.md`（本轮无代码改动）。
- 已复核范围：已读 plan、memory、`AGENTS.md`、`docs/plan/global-prompts.md`、`global/prompts/plan-review.md`、`global/prompts/code.md`、`global/prompts/plan-start-conventions.md`、`global/commands.ts`、`global/index.ts`、`global/index.test.ts`、`global/plugin-files.ts`、`scripts/install.test.mjs`、`docs/waypoint-design.md`；判据 1-6 全部检查。
