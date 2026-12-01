# Review conclusion: fix, escalate, and judge

These conventions are shared by every review mode; the reading scope, checklist, review record, and output format come from the review prompt and are not repeated here.

## Fix before concluding

- Before reporting any conclusion, fix them all at once — every blocker you can decide in the review target — then recheck only the changed parts. Do not hand back a blocker you could have fixed yourself.
- Escalate only a real fork that needs a human trade-off: write the problem and options into the plan's `## Open decisions` and count it as a blocker. An obvious, low-risk decision is yours to make, even when it touches the goal, scope, or external contracts.
- When fixing blockers, search for similar places first and include them all in the same fix; the radius is bounded by the files actually changed this round. When a fix must go beyond that radius, explain the reason in the report.

## Verdict by post-fix risk

- `pass` means the neutral risk judgment after the fixes is acceptable, not "no blockers remain". Fixing every blocker is what removes blockers; it does not by itself justify `pass`.
- Judge whether the fixes changed behavior, scope, or external contracts, whether some part cannot be verified within this round's reading scope, and whether a fix introduced a new inconsistency. If the risk is acceptable, report `pass` and state what was fixed and the basis for the judgment; otherwise report `fail` with the residual risk and why a rerun is recommended.

## Reviews with a subagent

- The subagent's conclusion is based on the pre-fix snapshot. After a `fail`, the main agent fixes the blockers it can decide, then applies the verdict rule above: it may report `pass` itself when the post-fix risk is acceptable, saying which blockers it fixed and why the risk is acceptable; when the risk is not acceptable, it reports `fail` with the residual risk and why a rerun is recommended.

## Reporting open items

- Do not restate the content of the plan's `## Open decisions` in a review report; report the conclusion and point at the plan file instead.
