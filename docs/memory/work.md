# Working memory: work

## Research: full vs fast review modes

### Plan review: full vs fast

- Full (`plan-review.md`):
  - starts a read-only subagent (`plan-review.md:12-14`); reads plan, memory, touch-point files and criteria-cited files in full per round (`plan-review.md:18-21`); supports incremental review via a review record in memory (`plan-review.md:25-31`).
  - criteria 1-7 (`plan-review.md:38-44`), including criterion 3 (rollback cost) and criterion 6 (facts match the repository, including verifying trigger-judgment evidence); lists up to 3 ordinary suggestions and checked items (`plan-review.md:50`).
- Fast (`plan-review-fast.md`):
  - no subagent, single round (`plan-review-fast.md:8`); reads only plan, memory, `AGENTS.md`, injected plan conventions, existing design docs (`plan-review-fast.md:10-15`).
  - forbidden: read implementation source/config/scripts, run commands/tests/searches, disprove the plan with implementation (`plan-review-fast.md:17-21`).
  - checks F1, F2, F3, F4 mapped to full criteria 1, 2, 4, 5, 7 (`plan-review-fast.md:27-30`); **full criteria 3 and 6 are not checked**; no review record, no incremental review, no suggestions or checked items (`plan-review-fast.md:32-40`).

### Implementation review: full vs fast

- Full (`code-review.md`):
  - starts a read-only subagent; may run `git status`, `git diff`, `git log` and repo-wide read-only search (`code-review.md:12`); scope from `> Review baseline:` (`code-review.md:16-24`).
  - 14 criteria (`code-review.md:40-57`): includes implicit assumptions (4), concurrency/state (6), memory/resources (7), security (8), platform/encoding (9), consistency with existing patterns incl. repo-wide duplicate search (10), readability (13), magic constants (14).
  - incremental review record in memory (`code-review.md:33-38`); main agent reruns tests on fixes (`code-review.md:72`); lists suggestions and checked items (`code-review.md:65`).
  - handoff keeps the implementation session, does not compact (`commands-review.ts:35-46`, `compact: () => fast` at line 45; `docs/compaction.md:9`).
- Fast (`code-review-fast.md`):
  - no subagent, single round (`code-review-fast.md:8`); reads only baseline diff + untracked files and plan `## Requirements`, `## Scope`, `## External contracts`, memory (`code-review-fast.md:12-15`).
  - forbidden: read unchanged implementation source, follow call chains, repo-wide search or consistency audit (`code-review-fast.md:17-20`); escalate to full review when diff is not enough (`code-review-fast.md:22`).
  - checks F1-F4 mapped to full criteria 1, 2, 3, 5, 11, 12 (`code-review-fast.md:26-29`); **full criteria 4, 6-10, 13-14 are not checked**; no review record/incremental review (`code-review-fast.md:31`); runs only directly related tests (`code-review-fast.md:33-35`); lists no suggestions/checked items (`code-review-fast.md:39-43`).
  - handoff compacts before review (`commands-review.ts:44-46`; `docs/compaction.md:9`).

### Command/flag surface

- `/plan-review` and `/code-review` accept only `--fast`; without it they run full mode (`commands-args.ts:128-156`; `commands-review.ts:17-28,49-55`).
- `/code` accepts `--auto-review` (full auto) and `--auto-fast-review` (fast auto), mutually exclusive (`commands-args.ts:29-82`; `commands-code.ts:134-139`; `message-tool.ts:112-161`).
- Docs: `README.md:25-26,47`; `docs/waypoint-design.md:10-13`.

### Maintenance surface coupled to both modes

- Prompts: `plan-review.md`, `plan-review-fast.md`, `code-review.md`, `code-review-fast.md`, plus `plan-review-common.md`, `code-review-common.md`, `review-conclusion-common.md`. Fast checklists reference full criterion labels (`plan-review-fast.md:27-32`; `code-review-fast.md:26-31`).
- Tests: `global/review-prompts.test.ts` asserts both modes and their criterion mapping (lines 53-140, 174-315); `commands-review.test.ts`, `message-tool-autoreview.test.ts`, `commands-code-auto-review.test.ts` cover both branches and flags.
- Rule in `AGENTS.md:40`: adding a fixed plan section requires extending full criterion 1 and fast-review F1 together.
- Recent commits repeatedly update both full and fast prompts: `7c231b1`, `eb0aae6`, `5fa3813`, `9cf6cad`.

### Trigger judgments: removing full mode

- T1 (external contract) yes: removes/renames user-facing commands, flags (`--fast`, `--auto-fast-review`, `--auto-review`) and changes default behavior of `/plan-review` and `/code-review`.
- T2 (real user data) no: only repo prompts/code/tests/docs and task plan/memory documents.
- T3 (access/privacy) no.
- T4 (amount rules) no.
- T5 (finalized behavior) yes/unknown: changes published workflow commands and automatic review triggering (README, design doc); treat as yes.
- T6 (production data model) no.
- T7 (experimental/reversal) no.
- T8 (human-only value judgment) yes: whether to keep an existing feature.

### Human direction (2026-12-19)

- Fast compaction already gives an independent context, so the subagent's main remaining advantage is gone; no need for concurrency. Fast compaction is sufficient for independent verification.
- Fact verification is not particularly needed in review: mainly plan review needs it, code review does not; plan review facts are mostly settled during Discussing with OpenCode, and the fast prompt already makes the model do some fact verification and read repo source despite the ban.
- Decision direction: remove full modes and make fast the only mode; remove the ban forbidding fast mode from reading repository source. The prompt-level ban cannot prevent probing anyway.
- Human forgot which requirement slightly conflicts with removing the ban.

### Conflicting requirements and places (evidence)

- Current task plan before this turn: `docs/plan/work.md` `## Requirements` line 25 said "fast 模式现有的单轮、不启子代理、无事实核验约束保持不变", and `## Scope / Not doing` item 2 said not changing fast's no-fact-verification constraint; that directly conflicts with removing the source-reading ban. Both were rewritten this turn.
- Original fast-plan-review task (deleted docs, available at `aae6039^:docs/plan/fast-plan-review.md`): Scope / Not doing #7 "plan fast 禁止事实核验：不读实现源码、不跑命令、不搜索；允许读 plan、memory 与规范文本", #8 "code fast 禁止事实核验：只读 diff、未跟踪新文件、plan 范围/契约、memory；不读未改动的实现源码、不追调用链、不做全仓一致性、并发、资源、安全、平台或规模审查".
- That task's review round 2 blocker 2 (`aae6039^:docs/memory/fast-plan-review.md`): "plan fast「不读仓库文件」与「F3 规范/契约」矛盾：规范文件本身在仓库；已改为允许读规范文本，禁止读实现源码、跑命令、搜索。"
- Current prompt text carries the conflict: `plan-review-fast.md:10-23` says "Reading scope (no fact verification)" and forbids implementation source/search while F2 (executable with existing repository structure and tools) and F3 (rules/contracts, normative text in repo) need repo facts; `code-review-fast.md:19-22` forbids unchanged source, call chains, repo-wide search, while F3 (test coverage) / F4 (size evidence) can need context outside the diff, and escalation says "escalate to full review" which points at a mode being deleted.
- Pinned tests/docs for the ban: `global/review-prompts.test.ts:53-102` requires fast prompts to contain "no fact verification", "Do not read implementation source", etc.; `:256-264` requires fast checklists to map to full criteria 1,2,4,5,7 and "Full criteria 3 and 6 are not checked"; `README.md:47` says fast reviews skip fact verification and points to full review; `AGENTS.md:40` requires adding fixed plan section criteria to full criterion 1 and fast F1; `docs/compaction.md:9` says full implementation review keeps the session.
- Full-only code criteria lost if full is removed without merging: 4 implicit assumptions, 6 concurrency/state, 7 memory/resources, 8 security, 9 platform/encoding, 10 consistency with existing patterns, 13 readability, 14 magic constants (`code-review.md:40-57`); full-only plan criterion 3 rollback cost (`plan-review.md:40`). Current fast checks F1-F4 only (`plan-review-fast.md:27-30`; `code-review-fast.md:26-29`).
- Other coupling to two modes: `global/workflow/commands-review.ts:17-55` selects prompt by `fast` and compacts only for fast; `commands-args.ts:14-18,29-82,128-156`; `commands-code.ts:134-139`; `global/host/message-tool.ts:112-161`; `global/host/session.ts:55-76` stores `fast` in the auto-review marker; `docs/waypoint-design.md:10-13`.
- Note: subagent cost measurement in `aae6039^:docs/memory/fast-plan-review.md` says cost was mainly reading/reasoning, not subagent fixed overhead; fast compaction addresses the context reset but not the removed 14 criteria/plan criterion 3 unless merged.

### Human decisions (2026-12-19)

- Decision 1 = A: delete `--fast` and `--auto-fast-review`; `/plan-review` and `/code-review` run fast directly; `/code` keeps only `--auto-review`; breaking change with migration in README and design doc.
- Decision 2 = B: selectively merge high-value full-only criteria into the fast checklists: plan rollback cost (old criterion 3), implementation security (old criterion 8), consistency with existing patterns (old criterion 10). Other full-only criteria are deleted with full mode: plan criterion 6 fact matching is not a mandatory check (fact verification optional per decision 3); code criteria 4 implicit assumptions, 6 concurrency/state, 7 memory/resources, 9 platform/encoding, 13 readability, 14 magic constants are dropped. Existing fast checks already cover the other dimensions: F1 maps to old 1/2/3, F2 to old 5, F3 to old 11, F4 to old 12.
- Decision 3 = undecided; human asked for analysis of the reading-permission options.

### Analysis for decision 3 (2026-12-19)

- Because decision 2 merges code criterion 10 (consistency with existing patterns), the fast code review must be able to check whether the same rule, constant, or copy is defined twice, with a repo-wide search when needed (`code-review.md:53`). Option B ("code fast stays diff-focused, only reads needed source") and option C ("still forbid call-chain following and repo-wide search") directly conflict with that criterion.
- Criterion 8 (security) checks path traversal, injection, sensitive information in logs or on disk, and permission boundaries (`code-review.md:51`); callers, entry points, config, or unchanged code may be needed, not just diff lines. Option C's ban on following call chains weakens this check; option B limits it.
- Option A (both fast reviews may read source, follow call chains, do related searches on demand; fact verification optional; single round and no subagent kept) is the only option coherent with decision 2. Recommendation: A, bounded by targeted reading rather than directory sweeps: start from changed/touched files and criteria, read relevant files/symbols, borrow the 300-line/line-range discipline from full review if needed. Plan fast still need not run tests/build commands; code fast still runs only directly related tests.
- Option A keeps the transparent prompt behavior acknowledged by the human: the model already reads repo source when it needs to; formalizing optional targeted verification avoids an unenforceable ban.
- Human confirmed Decision 3 = A (2026-12-19): both fast reviews may read source, follow call chains, and do related searches on demand; fact verification is optional; targeted reading from changed/touch-point files and criteria; plan fast runs no tests/build, code fast runs only directly related tests; single round, no subagent.

### Added check after approval (2026-12-19)

- Human asked whether code review should check resource leaks and directed to add it directly. Implementation fast review gains F7 Resource cleanup: listeners/subscriptions, timers, watchers, file handles, temporary files or directories, storage keys, and child processes must be released on the normal path, on failure, and on session deletion; broad resource-usage or performance review stays out of scope. This overrides the earlier exclusion of resources in Scope / Not doing #3; plan Requirements, Approach, and Scope updated.
