# Working memory: workspace

## Research findings

- baseline 的唯一用途是给审阅划定起点，见 `global/prompts/code-review.md:18-23`（读 baseline、`git rev-parse --verify`、`git diff <value>` + `git status` 未跟踪文件、排除任务文件）。
- `/code` 侧：`missingBaselineMessage`（`global/workflow/commands.ts:333-343`）与 `ensureReviewBaseline`（`352-390`）；后者在有 `HEAD` 时把 `HEAD` 写回，无 `HEAD` 时抛 `StopError`。
- 现有断言：`global/workflow/commands.test.ts:264-280`（"stops with the git commands when the repository has no HEAD"，同时断言计划未改写、无 synthetic、无存储写入）需要反向改写。
- 快速审阅：`global/prompts/code-review-fast.md:14`（范围同完整审阅）与 `:22`（baseline 不可解析时"不结论、升级为完整审阅"）需要改为空基线照常处理。
- 实测（临时目录 `git init` 后未提交）：`git diff 4b825dc642cb6eb9a060e54bf8d69288fbee4904` 在无提交仓库里可用且不报错；但它**不包含未跟踪文件**，`git add -A` 后才出现在 diff 里。所以空基线的范围仍是"空树 diff + `git status` 未跟踪文件"，与现有规则同形。
- `git diff` 在没有仓库的目录里无法运行（这正是 O1 要处理的边界）。
- 实测 `git cat-file -t 4b825dc642cb6eb9a060e54bf8d69288fbee4904` 在无提交的新仓库里就返回 `tree`，`git diff <empty-tree>` 可用；同一个 id 做 `git rev-parse --verify "…^{commit}"` 会报 `expected commit type, but the object dereferences to tree type`。所以 prompt 必须写明原样使用、不做 commit 校验。
- `global/host/hooks.ts:181-219` 把 `plan-start-conventions.md` 作为 system 文本块注入每次请求，所以改它对全部阶段生效、不受压缩影响，但必须保持静态以符合 cache prefix 约束。
- `global/workflow/status.ts:239-274`：`decideCodeReview` 在 `Implementing` 正是合法继续点，插件分不出人类还是模型发起，只能在提示层约束。
- `global/prompts/code-auto-review.md:16` 已有 "do not ... start a review"，与新常驻规则重复，需收回。
- `docs/waypoint-design.md:23` 现文写着"无 `HEAD` 时 `/code` 停下并打印三条命令；插件从不自己执行"，整句要按新语义重写。

## Phase ownership rule

- 一句话放进 `plan-start-conventions.md` 新增的 `## Phase ownership` 小节：`Run a waypoint command only when the human asks; finishing a step never starts the next one.`
- 不写 `--auto-review` 例外（那时由插件推进，模型并未跑命令）；不写"报告后停下"（`code.md` 已要求）。

## Decision log

- 放弃 `/init-baseline` 方向（先做过参数版、再做过独立命令版）。理由：没有 baseline 就意味着没有提交，基线本就是空的；审阅只需要相对空树的 diff，不需要为了 baseline 去 `git init` / `git commit`。这也保住了"插件从不执行 git 写操作"的原则。
- 因此 `/code` 的 baseline 检查降级为不阻塞：只补行、只在有 `HEAD` 时写回。
- 空树常量与用法集中到 `code-review-common.md`（完整与快速审阅都追加该文件），两个主 prompt 只引用"appended empty-tree rule"，不重复常量与"原样使用"的说明。
- O1 定为 G1：无仓库时完整审阅把工作区里除任务文件外的所有文件视为新增；快速审阅在无 diff 可用时升级为完整审阅（否则"全部新增"会让快速模式失去意义）。

## Open questions

- 无。
