# Working memory: plan-fast-review

## Evidence

### Fast prompt's fix step is weak (2026-11-30)

- `global/prompts/plan-review-fast.md:33-36` 「## Fixes」只有两条：修可决定的 blocker、涉及 goal/scope/contracts 的给人类。没有写「在给结论之前修」「修好后不再算 blocker」。
- `global/prompts/plan-review-fast.md:38-45` 「## Output」只描述结论与 blocker 列表，读起来像「检出即上报」；fail 时还提示是否建议重跑。主代理容易把它当纯复核执行。
- `global/prompts/plan-review.md:51-59` 完整模式有独立的「## Main agent handling」段：收到 subagent 结论后主代理修可修项、给人类项写入 `## Open decisions`、再上报。快复核没有对应段落，这是两种模式行为差异的来源。
- `global/prompts/code-review-fast.md:32-36` 与 plan 快复核的 Fixes 段措辞同构（只把 “in the plan” 换成 “in the code”），存在同一缺陷。
- `global/commands.ts:282-288`：`--fast` 注入 `plan-review-fast.md` 并追加 `plan-review-common.md`；无其它代码分支影响修复行为。
- `global/index.test.ts:710-748` 已对快复核 prompt 做文本断言（F1-F3、starts no subagent、single round 等），但没有绑定「先修后判」。
- `global/index.test.ts:675-708` 断言 common 文件只承载状态与上报，不含 `## Output`、`F1`。
- `git log --oneline -8 -- global/prompts/plan-review-fast.md global/prompts/plan-review.md` 显示快复核 prompt 自 `fa12da1` 起未再改动，属长期存在的文案缺口，不是近期回归。

### Normal-mode verdict timing (2026-11-30)

- `global/prompts/plan-review.md:12` subagent 独立审查，只产出 pass/fail。
- `global/prompts/plan-review.md:47` 有 blocker 即 fail。
- `global/prompts/plan-review.md:54-56` 主代理在结论之后才修可修项、写人类项。
- `global/prompts/plan-review.md:59` fail 分支：修完保持状态、报 fail、等人类重跑，禁止主代理自行重跑。
- `global/prompts/plan-review.md:57` pass 后只允许非语义修改；要动行为就不上报、留在 `Plan review` 请人类重跑。
- 结论：正常模式判定基于修复前快照，修好不追认；快复核因无独立审查者、单轮完成，才按修复后状态判定。二者差异自洽。

### Normal-mode rerun recommendation (2026-11-30)

- `global/prompts/plan-review.md:59` 与 `global/prompts/code-review.md:74` 已要求主代理在 fail 报告中推荐是否需要重跑，给出行为/测试/残余风险理由，但决定权在人类。
- 状态层面：fail 后只有重跑得到 subagent 的 pass 才能写 `Plan approved`/`Implementation approved`；“建议无需重跑”目前没有落地路径。
- 人类倾向：两个极端（一律重跑 / 主代理一律自判）都不好，希望主代理做基于证据的中立判断后再决定是否 pass。

## Conclusions

- 根因在模型可见文案，不在代码路径：快复核的修复步骤缺少显式顺序与「修好即出局」的语义。
- D1 已定：修完后直接按修复后状态判定，无剩余 blocker 即报 pass，保持单轮。
- D2 已定：两个快复核一起改，`code-review-fast.md` 的同构段落一并重写。
- 人类放宽修复权限：明显决定由 AI 自做，只有真分叉才进 `## Open decisions`；不因触碰 goal/scope/external contracts 就一律 fail。快复核因此比完整复核更自主，属有意为之。
- 修复落点只限两个快复核 prompt 与 `global/index.test.ts`，不改状态、上报、subagent 机制。
- 人类已定：正常模式 `plan-review` 的判定时机不在本任务内，保持「独立审查快照决定结论、修完报 fail、人类重跑」；不绕过独立复核。**此条已被后续讨论推翻，以下为准。**
- 人类最终口径：两个极端都不好；`pass` 不能以「修完没有剩余 blocker」为判据（修完当然没有），要主代理对修复后的真实风险做中立判断，风险可接受才 `pass`。
- 正常模式也纳入：subagent 先给结论，主代理修完后按风险判断可自行报 `pass`，不再强制等重跑；正常 `plan-review` 与 `code-review` 一起改。
- 最终落点：`global/prompts/plan-review-fast.md`、`code-review-fast.md`、`plan-review.md`、`code-review.md`、`global/index.test.ts`；判据、状态机、上报、subagent 协议均不动。**此条已被“抽共享模板”的讨论改写，以下为准。**
- 人类要求：判定逻辑若四种复核一致，必须抽成 common 模板，不能复制四份。
- 现状机制：`global/commands.ts:158-169` 的 `TransitionCommand.appendPromptFile?: string` 只支持追加一个文件（`runTransitionCommand:227-232` 拼接）；自动快复核在 `global/message-tool.ts:139-153` 也走同一入口并追加 `code-review-common.md`。
- 设计：新增 `global/prompts/review-conclusion-common.md`，按序附加「共享结论模板 + 各自状态上报 common」；主 prompt 只留阅读范围、清单、审查记录、输出格式与模式专属检查（如代码侧测试）。
- 测试现状：`global/index.test.ts:675-708` 校验 mode common 只承载状态/上报；`:710-748` 校验快复核 prompt 自包含；`:750-774` 校验完整复核的 blocker/修复措辞（依赖旧文案，抽离后需同步改）。

## Commands run

- `git log --oneline -12`
- `git log --oneline -8 -- global/prompts/plan-review-fast.md global/prompts/plan-review.md`
