# Working memory: work

## Human rationale and revised assessment

- Human: idle plan check exists because prompt-level constraints repeatedly failed in practice — code size rule in `/code` / `/code-review` often did not take effect, and plan section (Requirements/Approach) size rules in `plan-start-conventions.md` still let blocks bloat during discussion. So keeping size limits enforced by the host, not by prompt alone, is deliberate.
- Verified mechanism: `global/host/idle-plan.ts` runs `checkPlanContract` + `planSectionSizeIssues` (mechanical, Requirement/Approach >= 800 visible chars) on every changed plan in a `Discussing` session after a user turn; the semantic judge only fires when `planNeedsSemanticCheck` is true (i.e. the 800-char signal already tripped), and auto-fix is capped by `MAX_AUTO_FIX_ROUNDS`, skipped for unchanged plan hash, and cached by `planHash`. So the earlier "policing prose on every idle" framing was inaccurate; this is a bounded host enforcement responding to a real compliance failure. Decision: keep idle check; dropped from `Open decisions`.
- Code size rule currently has no host-side mechanical check; only prompt text (`global/prompts/code-size.md`, appended in `commands-code.ts` and `commands-review.ts`). Human confirmed this prompt-level handling is good enough for now; no follow-up item.

## Decisions and evidence

- T1–T8: human decided to extract the decision routing into an on-demand skill; resident `plan-start-conventions.md` keeps only a short general principle and pointer. Plan/模板/测试 must stay consistent (`global/plan-start-conventions.test.ts` binds template and conventions).
- CPB: human decided to remove it entirely. Current code lives in `global/cpb/compact-maturity.ts` and `global/cpb/tui.tsx`, option parsing is `options.cpb` (see `docs/options.md`), off by default, and relies on hardcoded per-million token pricing.
- Final answers: language = A (keep), Review baseline = A (keep the line in the plan), auto review default = A (keep default on). No behavior change for these three.
- AGENTS.md layering reminder: human chose A — add a 2–3 line resident principle to repo `D:\code\waypoint\AGENTS.md` (per-task constraints in waypoint code/resident prompts; reusable multi-step methods in on-demand skills; do not grow resident prompts with situational craft). Rationale: repo AGENTS.md is dev-facing and injected every waypoint-dev request; runtime prompts are user-project facing and must not carry this.
- Language: no functional bug. Its only cost is scope/ownership: the plugin option `language` resolves in `global/host/language.ts`, and when non-default `global/host/hooks.ts` (`registerContextHook`) appends the rendered `global/prompts/interaction-language.md` to `event.system` on every request (deduped by exact text); `bin/waypoint.mjs` also provides a CLI that reads/writes `options.language` in the global OpenCode config. That makes a workflow plugin also own a host-wide preference and edit user config, which is convenience rather than workflow governance; keep/remove is still open.

## Current-state findings

- Idle 自动查 plan：`global/host/idle-plan.ts` 在 `Discussing` 会话空闲后先做机械检查，再用模型做语义判断（`judgePlan`），失败时自动注入修复指令，并可能发出 discussion confirmation；相关状态与接线在 `global/host/idle-state.ts`、`idle-followup.ts`、`idle-events.ts`。
- T1–T8 决策路由：位于 `global/prompts/plan-start-conventions.md`（总计约 10.5 KB），是常驻 prompt 约束，带有金额结算、生产数据模型、权限隐私、已定稿流程等领域触发器和默认关闭标注格式；`global/plan-start-conventions.test.ts` 绑定模板与约定的一致性。
- CPB badge：`global/cpb/compact-maturity.ts` 与 `global/cpb/tui.tsx`，由 `options.cpb` 开启（默认关闭），内含硬编码的每百万 token 定价与回本计算。
- language：选项说明见 `docs/options.md`，`opencode-waypoint language` CLI 会改写 OpenCode 全局配置。
- Review baseline：`docs/waypoint-design.md` 的 Review baseline 节定义 plan 中的 `> Review baseline:` 行及其缺失/不可解析时的行为。
- 自动 review：`global/workflow/commands-code.ts` 与 `global/prompts/code-auto-review.md`；`/code` 收到 `auto-review.result` 的 `ok` 后自动进入实现评审并推进状态，`--no-review` 可关闭。
