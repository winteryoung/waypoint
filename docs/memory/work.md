# Working memory: work

## Research evidence

- Write gate implementation: `global/host/write-gate.ts:28-32` defines `GATED_STATUSES` as `Discussing`, `Plan review`, `Plan approved`; `:205-210` only exempts `target.planAbsolute` and `target.memoryAbsolute`, blocking every other path inside the workspace.
- Existing backlog file: `docs/backlog.md:1-5` (`# Backlog`, description of changes outside the current task); no code currently references it.
- Gate conventions: `global/prompts/plan-start-conventions.md:27` states only this task's plan and memory may be written inside the workspace before implementation; `:28` says any file creation/modification counts as implementation.
- Design constraint: `docs/waypoint-design.md:18-20` defines the write gate boundary as plan/memory writable and any other workspace path rejected.
- Tests covering status matrix and exemptions: `global/host/write-gate.test.ts:102-150` and `:205-248`.
- Rejection copy and comments restating the allowed set: `global/host/write-gate.ts:1-11`, `:138`, `:148-149`; `global/plan-start-conventions.test.ts:269-275` asserts the old "only this task's plan and memory" wording and must be updated with the conventions.

## Decision routing

- Resolved decision: the Backlog exemption applies to all existing gated statuses (`Discussing`, `Plan review`, `Plan approved`), staying consistent with previous gate scope; human confirmed "跟之前保持一致".
- T1 external contract: yes — changes observable rejection behavior of `write`/`edit`/`patch` in existing statuses.
- T2 real user data: no — only permits editing a repository task document, no new persistent production write path.
- T3 access and privacy: no.
- T4 amount rules: no.
- T5 finalized behavior: yes — write gate is an existing published flow; changes its forced check.
- T6 production data model: no.
- T7 experimental or reversal: no.
- T8 human-only information/value judgment: no — the human confirmed the scope.
- Routing result: no open decisions; the confirmed scope is recorded in `## Requirements`.
