# Working memory: workspace

## Evidence (2026-12-01)

- Compaction at a handoff defaults on: `runTransitionCommand` uses `step.compact ?? true` and calls `compactBeforeHandoff` before the synthetic handoff (`global/commands.ts:270-275`); `/code` is the only caller that passes `compact: false` (`global/commands.ts:367`).
- `/code-review` does not opt out (`global/commands.ts:388-393`), and the auto review path also uses the default (`global/message-tool.ts:134-151`), so both the command and the message entry compact.
- `/plan-sediment` was re-implemented without compaction because it is the round's last handoff, so nothing downstream inherits the smaller context (`global/commands.ts:437-438`).
- Full review starts a read-only subagent and leaves fixes, test reruns and reporting to the main agent (`global/prompts/code-review.md:12-14`, `:65-72`); fast review starts no subagent and finishes in one round (`global/prompts/code-review-fast.md:8`).
- CPB measures token payback only (`global/compact-maturity.ts:1-12`); it does not measure review value.
- Stale-on-change spots: the `TransitionCommand.compact` comment says only `/code` opts out (`global/commands.ts:187-188`), and `README.md:51` lists `/code-review` among the compacting handoffs.
- Tests that hard-assert compaction for every review: `describeReviewCommand` asserts `compacted` and `["compact", "synthetic"]` for the full prompt (`global/index.test.ts:1908-1911`) and reentry (`:1946`); the auto-review test does the same (`:2452-2455`); the fast paths assert neither.

## Implementation notes

- `codeReviewHandoff(fast)` in `global/commands.ts` owns the review handoff config and sets `compact: fast`; `codeReviewTask` and `handleAutoReviewResult` both spread it (the message entry adds `target`).
- `describeReviewCommand` takes `fullCompacts` to parameterize the full-handoff compaction assertions and marker cleanup; the fast test asserts one compaction for both commands.
- Design docs updated for consistency: `docs/waypoint-design.md` and `docs/compaction.md` now list the full implementation review as a non-compacting handoff.

## Decisions

- Chosen: A — split by mode. Full review keeps the main session's implementation context (the subagent supplies the fresh eyes, and the main agent still fixes blockers, reruns tests and reports afterwards, `code-review.md:65-72`); fast review compacts because the main agent is the implementer and compaction is the only mechanism that yields a fresh view. CPB measures token payback only (`compact-maturity.ts:1-12`), so it cannot arbitrate a review handoff; not repaying is a consequence, not the reason.
- Rejected B (cancel both by CPB): treats review value as token savings and makes `--fast` a self-review.
- Rejected C (status quo): full review would discard the context its own follow-up work needs.
- Keep compaction in fast mode is a deliberate quality spend; its justification must not be attributed to CPB.

