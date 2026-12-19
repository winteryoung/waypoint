# Working memory: work

## Requirement source

- `docs/Waypoint-OpenDecisions-自动化方案.md`：缩减 `## Open decisions` 范围，区分阻断决策与决策记录。
- 用户补充：先确认目的；需求文档偏长，需要判断哪些可落地（核心机制与可延后项）。

## Discussion decisions

- User view (2026-12-19): Open decisions must not be layered; a decision closed by a default is no longer open and becomes part of Requirements, reviewable after the fact.
- Two tiers only: needs human review vs does not; "auto vs review" split is rejected.
- Concern: the requirement's dimensions (rework scope, discovery delay, reversibility) and their scoring are subjective model judgments; deterministic rules can only consume model-produced scores/fields and apply thresholds, unless inputs are mechanically derived from repository facts.
- Open: keep weighted multi-dimension scoring at all, or only hard triggers + unknown escalation.

## Clarifications

- Minimal routing = single-item gates (pass/fail per trigger), no composite score; any item flagged yes/unknown/incomplete keeps the decision in `## Open decisions`.
- Evidence = concrete, checkable repository facts backing each "no/yes" answer (file:line, symbols, callers, tests, contract files), not narrative; Plan Review verifies the facts, not the verdict.

## Subagent simulation of past tasks (read-only, ses_d73256436ffeRPjnxhtDsYTPFt)

- Overall: rule too strict; it gates on "touches external-visible surface" rather than risk. 31/168 commits touch `global/prompts|templates`, 19 are feat/fix, so几乎任何提示词/行为改动都命中"已发布行为".
- Simulated tasks: workspace (`22c49fc`) block, risk med; close-bugfix `--force` (`34264f0`, `global/workflow/close-force.ts:2-3,49`) block, risk high; close-bugfix plan-discussion/idle confirm (C2) block but low risk = over-blocked; close-bugfix function-size (`global/prompts/code-size.md:5`) block, mild over; idle-loop auto turn (`35e1237`) block, justified; idle-loop `experimental.idle` (`671a0a0`, `global/host/idle-events.ts:117-155`) auto-passed with `External contracts` absent/`Open decisions - None` despite reversing prior `Not doing #4` = missed; plan-start-force `--force` (`a4ebe61`) block, high; code-context one extra compression (`b5e99f7`) block, over; split-oversized-files (`33e811f`) auto, correct; plan-idle-compression (`a3645ec` / `671a0a0:docs/plan/plan-idle-compression.md`) genuine A/B fork, block correct.
- Trigger health: ④ pricing 0 hits; ⑥ schema mostly N/A in plugin repo; ③ 0 hits in sample; ⑤ "已发布行为" overly broad; ① overlaps with contract table and ambiguous for internal host APIs (`experimental.idle` argued as "no").
- Verifiable mechanically: contract table vs changed files consistency, deletion paths (`close-force.ts`, `tasks-force`), new `experimental.` hooks. ⑤⑦ not falsifiable; model self-report "否" gameable. `idle-loop` "true if session.generate carries history" is model-resolvable by experiment, wrongly blocked as unknown.
- Subagent suggestions: drop ④; merge ⑥ into "data/persistence change"; contract rule blocks only `breaking`; narrow ⑤ to changing existing command/state/trigger/review gate; path-level mechanical checks (diff hits `close-force*`, `tasks-force*`, deletion calls, storage cleanup, write-gate/permission files, new `experimental.*`, removing a plan `Not doing` line or conflicting with prior recorded decision); split unknown into experimentally-resolvable (Approach assumption) vs human value/private info (Open decisions); default-close pure refactor/tests/prompt wording/compatible-added without data deletion or permission change.
- Commands run: `git show <commit>:docs/plan/<task>.md` for listed tasks; `git show --stat`; `git show <commit> -- path`; `git log --all --oneline -- global/prompts global/templates` (31/168).

## Settled rule adjustments (2026-12-19)

- Adopt: contract table blocks only `breaking`; narrow 已发布行为 to changes to existing command/state/trigger timing/review gate (pure prompt wording defaults closed).
- Keep pricing/收费/退款 and cross-data-model triggers (business repos involve them).
- Diff/path-level mechanical checks are implementation-review level, moved to Follow-ups.
- Unknown split accepted: fact unknowns resolvable by reading code/experiment go to Approach as assumptions with verification steps; only value judgments/private info go to Open decisions.

## Subagent re-simulation of waypoint under revised rules (ses_d731c0580ffeJKhCgef10HeOjf)

- Overall still slightly strict and keeps one leak. Revised rule 4/6 work: workspace `22c49fc` Open decisions (breaking, `commands-code.ts:47`), close-bugfix C3 pure prompt closes, idle-loop `35e1237` blocks and session.generate unknown is now an Approach assumption, split-oversized-files `33e811f` closes, plan-idle-compression `a3645ec` blocks correctly.
- Still over-blocks: code-context `b5e99f7` (C1 compatible closes, but rule 5 "changed existing command" catches `/code` now compressing in Discussing, `b5e99f7 -- global/workflow/commands.ts`); close-bugfix C2 new idle confirmation if counted as trigger.
- Still leaks: bugfix `671a0a0` introducing `experimental.idle` reversing idle-loop `Not doing #4`; plan `Open decisions - None`, no `## External contracts` (`671a0a0:docs/plan/bugfix.md`, `global/host/idle-events.ts:154,175`); `plan-contract.ts:319-321` only checks table shape, missing section not flagged.
- plan-start-force `a4ebe61` triggers 2 catches it despite C1/C2 `added` (compatible rule 4 alone would pass).
- Suggestions: rule 5 clarify includes new/replaced auto-trigger hooks and new review blockers; add trigger "switch to `experimental.*` or overturn prior Not doing"; Plan Review mechanical cross-check: diff/touch points touching `experimental.`, hook registration, delete/force paths, command args, review blockers must map to a "yes" or checkable evidence; clarify compatible only closes contract item, not behavior change; exclude reversible internal side effects of existing commands from rule 5.

## Subagent simulation of essay-to-word (read-only, ses_d731c057fffe16XxCGZ3UDR0mr)

- Repo D:\code\essay-to-word, git, 20 commits (2026-12-16..18); past plans in `docs/plan/` mostly deleted, recoverable via `git show <commit>:docs/plan/work.md`. Most plans write `Open decisions: None`.
- Overall: strict on process, loose at key spots.
- 802286d prd-check refactor: internal script path change only, low risk, over-blocked by 已发布行为.
- 4b4fdf0 purchase entry/modal tidy: price ¥3.90/篇 and payment unchanged (`prototypes/src/js/overlays.js:34-46`; `actions.js:68-82`), over-blocked by word 收费.
- 822d3d3 quota ledger move: closes correctly; added page contract (`docs/plan/work.md:52`), tests `scripts/prototype-promo.test.mjs:221-233`.
- e932ee3 promo codes/referral rewards: high risk; entitlements/limits/privacy (`promo.js:2-6,27-33,60-70`; `core.js:74-76`), block correct, but plan wrote Open decisions None (business rules treated as fixed requirement).
- 5815e4d/273d7ef mvp-user/mvp-backend: high risk, block correct (401/404, JWT, temp cleanup, 7-day export; `docs/plan/mvp-backend.md:18-25,31-36,67-86`); temp artifact cleanup misclassified as deleting real data.
- 3c88f1e export default filename change (`prototypes/src/js/core.js:21,40,85`): changed from `标题.docx` to `{签名行}-{标题}.docx`, contradicting prior doc `8b15846:docs/plan/work.md`; would auto-close if model says added/compatible = leak, because 导出默认值 not in trigger list.
- Fixes: ① include Word export format/style/default filename/naming rules, HTTP API, CLI, page routes/params; changing existing default output is breaking; ② exclude temp artifact cleanup; ④ only price/billing/refund/entitlement grant-deduct rules, not UI entry tidy; ⑤ persistent state machine, existing user-facing command/entry removal or default change, new/replaced auto-trigger hooks, new review blocker; exclude page moves/purchase entry tidy; ⑥ only persistent production data model + migration/backfill, not prototype fields; add ⑧ experimental.* or overturning prior Not doing/recorded decision; ⑦ value judgments (reward recipients, caps, whether keep feature, default naming) must stay Open decisions even if stated in requirement, not downgraded to Approach assumption.

## Stage-sensitive rule note

- Interaction change is major only after the flow is implemented/published; prototype-phase uncommitted interaction tweaks default-close. Stakeholder-affecting business rules always go to Open decisions regardless of stage.

## Mechanism details moved out of plan Requirements

- Each trigger item is a single pass/fail gate with 是/否/未知 + checkable evidence; no composite scoring.
- Evidence must be concrete repo-checkable facts (file:line, callers, contracts, tests), not risk-size narrative.
- Plan Review verifies "no" evidence item by item and cross-checks touch points touching export defaults, CLI/command args, hooks, delete/force paths, review blockers; `External contracts` `added`/`compatible` closes only the contract item, not behavior change.
- Template, prompts, `/code` and close checks must share one convention.

## Final re-validation across both repos (ses_d7312f560ffeI1EGC3zTLfR35M)

- Overall basically suitable; earlier over-blocks resolved: waypoint code-context (`docs/plan/code-context.md:42`, b5e99f7) not blocked, split-oversized-files fine, plan-start-force C1/C2 added covered by Plan Review force check; essay prd-check (802286d), purchase entry tidy (4b4fdf0) and ledger move (822d3d3) close.
- Blocks catch: workspace C1 breaking (22c49fc `workspace.md:46`); close-bugfix C1 breaking + force deletes (34264f0 `close-bugfix.md:58`); idle-loop hook missing contract (35e1237 `idle-loop.md:11-13,32`); experimental.idle now caught via "experimental/overturn prior Not doing" (671a0a0 `bugfix.md:20` vs `idle-loop.md:32`).
- Export default filename leak now covered (8b15846 `core.js:21`; 3c88f1e `core.js:32-40` had no docs/plan = process bypass, not rule gap).
- Remaining over-block: f1cd555/e932ee3/5815e4d rules already fixed in plans with `Open decisions: None` (e.g. `work.md:11-17`) would be reopened if "even if written in requirement" is absolute; d84a6fe/3c88f1e later changed default naming, so value of human confirmation real but blanket reopening too strict.
- Two ambiguities: (1) stage boundary should be published/finalized, not whether in prototype dir (essay says prototype is product, 8b15846); (2) business rules already confirmed by human with basis should close (record source/rollback), only model-inferred/unconfirmed stay Open.
- Also: real user data excludes repository task docs; force risk covered by Plan Review cross-check.

## Accepted clarifications

- Stage boundary: published/finalized, not directory. Business rules confirmed by human with source basis can close; only model-inferred/unconfirmed stay Open.
- Accepted option A: real user data excludes repo task docs (`docs/plan`, `docs/memory`); `--force` deletion risk in waypoint (`global/workflow/close-force.ts:2-3,49` deletes plan/memory directly without git checks/commit) is covered by Plan Review mandatory cross-check of force/delete path evidence.

## Three-repo final regression (ses_d73069e68ffe1x3EcJ135XpAlP)

- Waypoint & essay-to-word basically suitable: waypoint 22c49fc/34264f0/35e1237/671a0a0 block, 33e811f closes; essay 802286d/46e1f05 close, 5815e4d/f1cd555/8b15846 block; 3c88f1e no plan = process bypass.
- elec-water-bill gaps: `4d72ce2` adds `/api/monthly-bill/save` writing real bills to server (`prototypes/src/lib/components/monthly-bill/monthly-bill.svelte:35-74`), no delete/migrate/schema/formula change, `added` so current rules may close it though risk high. `1ede512` reading estimation/disable input affecting fee/save (`docs/plan/workspace.md:10,19-22`, C1 added) block correct; `221d56e` permission boundary block; `a6108fa` drizzle schema/migrate block; `320873f` type refactor closes.
- Proposals: widen real-data item to "删除、迁移、覆盖或回写真实生产数据（账单/读数/余额）以及新增持久化写入路径"; clarify 计费 includes utility unit price, reading allocation/estimation, bill amounts, and changing saved amounts isn't mere display; clarify 固化 = published/in production or human-confirmed in plan with verifiable source (prototype dir not automatically fixed); permission boundary = role/subject/actionable object/data scope change (ordinary CRUD for same user not permission, covered by data write); source must record who/when/quote/commit, model self-claim not enough; clipboard copy text counts as export format; repo dev scripts not external CLI.

## Regression follow-up decisions

- Agreed: 固化 = 已发布/生产在用或人已确认且来源可核; directory does not define it. Billing rule generalized (no industry nouns).
- Dropped as not worth rule text: clipboard vs export format (calculator app, not serious business; external contract covers user-visible outputs generically); repo dev scripts not external CLI.
- Accepted: real-data widen to persistent write paths; permission boundary = who can access/operate what (role/subject/object/data scope), ordinary same-user CRUD not permission. Source-verifiability dropped as unlandable: human is present in Discussing; business rules always stay Open decisions and human answers them directly; no "already confirmed" exemption.

## Final regression — waypoint (ses_d72f8da0cffeQyfSOHAVY66Rfo)

- Blocks correctly: workspace `22c49fc` (`f900d6f^:docs/plan/workspace.md` C1 breaking), idle-loop `35e1237` (writes idle/<sessionID> state, auto trigger hook; later 2502eac/671a0a0 issues), close-bugfix `34264f0` (C1 breaking, C3 new review blocker), code-context `b5e99f7` (behavior change despite compatible).
- Over-block: bugfix `2502eac` (`429e1da^:docs/plan/bugfix.md`) moves suppression into session persistent store; trigger 2 literally flags it though it is a pure fix with no business risk.
- split-oversized-files `33e811f` closes correctly.
- Suggestions: 1) T2/T6 "persistent" = cross-session recoverable business/user data; plugin internal scheduling state should only check state loss/new keys, avoid blocking pure fixes; 2) T1 breaking proposed by user themselves should count as already decided, annotate Requirements only (tension with user's latest "human present, all business rules stay Open decisions"); 3) Not doing review belongs at Plan Review.

## Final regression — essay-to-word (ses_d72f8da0bffe8Yd7oXR4L2Snn3)

- Blocks correctly: 5815e4d (user DB/auth/privacy/new write paths), f1cd555 (reward rules/privacy/overturn backlog), 8b15846 (export default naming vs scripts/build_docx.py:36-37,72).
- Over-block: 4b4fdf0 (quota entry jump/overlay tidy; changes prototype routes and removes secondary share entry, overturns f1cd555 clause; low risk). 822d3d3 closes correctly.
- Leak is implementation-level: 822d3d3 commit also deletes failure-flow retry/feedback entries in actions.js not mentioned in plan; check plan coverage during review (diff vs plan), not a new trigger.
- Suggestions: 1) T1 "yes" should distinguish human-decided-in-requirement (closed into body) vs model default (Open/tentative) — tension with user's latest "human present, all business rules stay Open"; 2) T7 allow current human instruction to override old decision, require recording; 3) add plan-coverage check in review; 4) compatibility self-rating needs evidence (`8b15846` script/doc mismatch).

## Final regression — elec-water-bill (ses_d72f8d9edffeEg2bUJUajCQ1Rm)

- Rules basically fit. 4d72ce2 now blocked by T2 (save() POST `/api/monthly-bill/save`, 8 bills saved; `monthly-bill.svelte:35-64`) and T3 (logged-in only `:74`; later 71f2058 changed path; privilege only UI-level). 221d56e blocked T3 (EditOverallRoom/EditSubRooms permission; current save route only requireUser `src/routes/api/monthly-bill/+server.ts:10-14`, BillCollector no overall permission `src/lib/server/auth/privilege.ts:21-25`). 1ede512 blocked (T1 added doesn't exempt; behavior/T5/unknown; auto-inferred readings saved back; history months overwrite). a6108fa blocked T2/T6/T1 breaking/T8 (drizzle schema, prod migration; 352f35a auto-runs migrations on release contradicting confirm-before-execute). 320873f closes (type refactor; minor normalization not in plan).
- Suggestions: T4 tighten — algorithm unchanged but billing input/display amount/stored readings change via auto-inference also blocks (1ede512); T5 record human-confirmed evidence (contradicts user's rejection of source verification); external API contract unverifiable in repo = evidence missing, block.

## Final decisions after three-repo regression

- Human-stated rules in requirement count as already decided → closed into Requirements with annotation; only model-inferred/unconfirmed business rules stay Open decisions. (Consistent with human being present; no separate source verification needed.)
- Persistent data excludes system internal runtime state (markers, counters, caches); only cross-session business/user data and its new write paths trigger. Generic wording avoids domain terms.
- Billing: inference change that alters billing inputs/display amount/stored readings triggers even if formula unchanged.
- External contract unverifiable in repo = evidence missing → Open decisions (covered by existing evidence rule).
- Example 2502eac: `429e1da^:docs/plan/bugfix.md` moved idle suppression/state into session persistent state; excluded by system internal runtime state clause.

## Generalized-rule regression — elec-water-bill (ses_d72f2285dffeDDHil4pnJXaIHU)

- 4/5 block, 320873f (shared type refactor, fields/semantics/algorithms unchanged) closes. 1ede512 blocks via trigger 4 (auto inference changes billing input/display/saved result) + 5 (input interaction disabled); 4d72ce2 blocks via 2 (new POST save) + 5 + 4 (rounding to cents); a6108fa blocks via 6/2/5/7 (prod migration, rebuild, migrate-before-test, overturns schema.sql truth); 221d56e blocks via 3/5.
- No obvious over-block. Suggestions: trigger 8 "default naming" should mean external default filename/business naming, not internal type names; "only refactor without behavior change" doesn't trigger; trigger 5 keep unfixed-interaction exemption. (Industry-specific additions like 读数/用量/单价 rejected as domain-specific.)

## Generalized-rule regression — waypoint (ses_d72f22860ffeMGFdYXQXIjqaxc)

- 2502eac now closes: idle/<sessionID> suppression/turns/cache moved into plugin storage (bugfix.md:25,27; idle-loop.ts:40,229) = internal runtime state, not production data, no new user/business write. 22c49fc blocks (C1 breaking), 34264f0 blocks (force deletes plan/memory, C1 breaking; C2 idle auto-confirm conservative mis-block), 671a0a0 blocks (experimental.idle overturns idle-loop.md:42; plan section still wrote None, review must catch).
- Suggestions: move "system internal runtime state" out of trigger 2 into a global exclusion so trigger 5 "persistent state machine" doesn't catch 2502eac either; trigger 4 "计费" is a domain word, generalize to 计价/结算/金额/额度.

## Generalized-rule regression — essay-to-word (ses_d72f2285fffeLDtIoGMgi4r78k)

- 4b4fdf0 closes only if user's original words include both entry move and overlay tidy; commit alone is not human confirmation; price/amount unchanged. 5815e4d closes because memory records decided boundaries (no migration, no phone, session_key not stored), unfixed JWT TTL details marked tentative/review.
- f1cd555 blocks (reward credit REFERRAL_REWARD_CREDITS=1 in 3c88f1e:promo.js:7,94 not in requirement = business/amount input; promo demo values tentative).
- 8b15846 blocks (plan says default only 标题.docx and not changing export impl, but core.js:73,83 still has default signature 40 杨芷琦; conflicting fact/unknown).
- 3c88f1e blocks (no plan, removes format share fmt, changes fallback filename, overturns prior decisions without confirmation). 822d3d3/802286d close.

## Final-general regression — elec-water-bill (ses_d72ee8039ffekuKtPM4ZWrlrUG)

- 1ede512/4d72ce2/221d56e/a6108fa block; 320873f closes (pure type move; minor serialization diff: emptied input omitted→explicit null, plan wording "same request body" slightly off, should fix wording).
- Generic wording still covers amount/inference, write, permission, data model. Note: global exclusion word "标记" too broad could exempt business flags; restrict to "不影响行为、非业务状态".

## Final-general regression — essay-to-word (ses_d72ee8053ffe7C2ZxeSr74SS7X)

- f1cd555 blocks (business rules/privacy/export naming/persistent writes; plan wrote None = over-closed). 8b15846 blocks (export default naming changed in export.js:2-7 though plan said no export impl change; LLM cost & 300-char cap model defaults untagged). 3c88f1e blocks (no plan, changes business rules/export naming). 5815e4d blocks (Bearer auth/401, prod data model, openid privacy; decided items in memory can close but rest must list). 4b4fdf0 closes (user explicitly requested in febc028 plan:18-20,33; entry/copy only, unfixed). 802286d closes (docs/script path refactor).
- Note: plan writing model defaults + `None` hides open questions; independent review must cross-check hidden diffs like 3c88f1e/8b15846.

## Final-general regression — waypoint (ses_d72ee8056ffe1Euxelufyl44aI)

- closes: workspace 22c49fc (C1 added, C2 copy; user-explicit flow changes need annotation), 2502eac (internal state), code-context b5e99f7 (compatible, behavior change clarified by requirement), split 33e811f.
- blocks: close-bugfix 34264f0 (breaking CLI --force, new idle auto-confirm trigger, new forced checks; would close only if human explicitly accepted with annotation), 671a0a0 (experimental.idle registration + auto-trigger), plan-idle-compression (unresolved user-visible feedback A/B).
- Wording note: historical plans lack tentative/rollback/reopen & human-review annotations; added/compatible closes only contract item, not whole decision.

## Research findings

- Current `/code` gate: `global/workflow/commands-code.ts:36-50` requires `## Open decisions` to be exactly `- None`.
- Plan contract: `global/workflow/plan-contract.ts:12,25` fixes section order including `Open decisions`; `:183` checks it is `- None`.
- Close gate: `global/workflow/close-common.ts:24,31` requires both `## Open decisions` and `## Follow-ups` to be `- None`.
- Section clearing helper/comments: `global/workflow/plan-sections.ts:3-4`.
- Related prompts/tests: `global/prompts/plan-start-conventions.md`, `global/prompts/plan-review.md`, `global/prompts/plan-review-fast.md`, `global/workflow/commands-code-gate.test.ts`, `global/workflow/close.test.ts`, `global/workflow/commands-close.test.ts`, `global/plan-start-conventions.test.ts`.

## Scope correction: no decision-check table (2026-12-19)

- Earlier regression rounds used no table; subagents applied T1–T8 rules directly to historical plans/commits.
- Human decision: drop the implementation-added `## Decision checks` fixed section, table, and deterministic per-trigger script check; trigger routing is verified by plan review prompts only, with judgments/evidence recorded in memory.
- Reverted template/contract/fixture changes; removed `plan-decision-checks.ts`; kept closed-decision annotation in Requirements and routing rules in conventions/review prompts.
