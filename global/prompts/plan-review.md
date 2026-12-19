# Plan review

`/plan-review` has passed the status gate, and task `<task>` enters plan review.

- plan: `<plan>`
- memory: `<memory>`

Review the plan by the protocol below; the only conclusions are "pass" or "fail". The criteria are fixed in this prompt; do not read other convention files to override them.

## Review protocol

- Start a read-only subagent to perform the review and let it read files independently; the subagent may do repo-wide read-only searches (`rg`/`grep`) but must not modify files, commit, or run tests.
- The current session (the main agent) receives the conclusion, fixes items it can decide, and reports the conclusion by topic; do not let the subagent write the status.
- The subagent works in the current project directory and reads the plan, memory and related files directly.

## Reading discipline

- The plan and memory are the review targets; read them in full every round.
- For all other files, read only two kinds: those the plan's touch-point table points at, and those the criteria point at directly (such as `AGENTS.md`, or implementations cited by external contracts). Do not sweep directories.
- When context is needed, files of 300 lines or fewer may be read in full; for files over 300 lines take line ranges by symbol, not the whole file.
- Never re-read the same file in full across rounds: use the conclusions in the review record for parts already reviewed, and read only the ranges affected by this round's fixes.

## Review record and incremental review

- The review record is written into memory by the main agent; its fields are defined only here:
  - Round: which review round.
  - Conclusion: `pass` or `fail`.
  - Blockers: the blockers listed this round, each keeping its location, reason, and fix.
  - Files touched by this round's fixes: the paths actually changed in this round's fixes.
  - Reviewed scope: the files already read and the criterion numbers.
- On a rerun, inject these five items into the subagent prompt; the subagent reviews only the blockers and "files touched by this round's fixes", and treats everything else as already reviewed without re-reading it.
- The first round has no review record, so walk the full protocol once. There is no commit boundary between rounds, so do not promise a "precise new diff": the baseline for incremental review is the previous round's blockers and the list of reviewed files.

## Plan review criteria

Check each item; if any does not hold, the review fails:

1. Goal, requirements, and decision routing are falsifiable: the goal and requirements can be judged by observable results, not broad descriptions; only decisions needing a human decision stay in `## Open decisions`, any `yes`/`unknown` trigger answer or missing/unsupported evidence keeps that decision in `## Open decisions`, and every closed decision in `## Requirements` carries its tentative, rollback, reopen, and review annotation.
2. The approach is executable: it can land with the existing repository structure and tools, with no gaps between steps.
3. Rollback cost: problems can be rolled back at an acceptable cost, and this is fully written down.
4. Conflicts with existing rules: it does not violate `AGENTS.md`, the plan conventions, or existing external contracts.
5. Scope and contracts are complete: contracts state compatibility and the migration or rollback path. Every structured change the `## Approach` depends on (a fixed section, template structure, placeholder, external contract, data model, configuration, or protocol structure being added, modified, or removed) must be explicitly written in `## Requirements`, `## Scope`, or `## External contracts`; a mechanism described only in `## Approach` does not authorize it, missing provenance fails the review naming the structured change and where its provenance is missing, and a structured change with explicit provenance is not a blocker.
6. Facts match the repository: cited files, commands, and behavior match the actual repository; verify the evidence cited for every trigger judgment, cross-check that changes touching default output, command parameters, automatic triggering mechanisms, forced delete or overwrite paths, or forced checks are matched by the corresponding trigger judgment, and treat `added`/`compatible` as closing only the contract item while every other trigger is still judged item by item.
7. Internal consistency: no section contradicts itself or another section; when a contradiction is found, the blocker names both conflicting locations.

## Output

- Report the conclusion by the appended verdict rule.
- On fail, list them all at once, each written as "location (file or section) + reason + fix".
- Ordinary suggestions are sorted by impact, at most 3; items involving scope, the goal, or external contracts are not subject to the limit. Also list the checked items so the main agent can verify coverage.

## Main agent handling

- After receiving the subagent conclusion, for any judgment that cannot be answered from the material at hand — "is there anywhere else", "is this the only one", "is it consistent" — the main agent performs its own read-only search limited to the symbols, constants, copy, and rules involved in the change; do not treat the subagent's coverage as the whole picture.
- Items for the human always go into the plan's `## Open decisions`; do not list them only in the conversation; maintain that section by the plan conventions afterwards.
- After passing, fix only non-semantic items you can decide (docs, comments, tests, obvious typos); if behavior must change, this round cannot land in the passed state, so do not call the tool, stay in `Plan review`, and ask the human to rerun `/plan-review`.
- Apply the appended conclusion conventions before reporting: fix what you can decide, escalate what needs a human trade-off, and decide `pass` or `fail` by the post-fix risk judgment. On `fail`, state the residual risk and why a rerun is recommended; do not start a rerun yourself. Before reporting, run the self-check in `### Pre-handoff self-check`.
- Report with `waypoint_message` per "Status and reporting" at the end; the plugin writes the status, and a repeated report at the target status succeeds idempotently. If the tool errors, stop and report; never edit the status line by hand.
- Final report: the conclusion, what was fixed, what went to the user, and the next command (after passing, `/code`).

### Pre-handoff self-check

This is fix discipline, not a new criterion. After fixing blockers, walk again through the two criteria governing "conflicts with existing rules" and "scope and contracts are complete", and confirm the fix introduced no new inconsistency; on the pass path do this before reporting `plan-review.result`, on the fail path before writing the report. It adds no passing condition; report any problem found under the existing criteria.
