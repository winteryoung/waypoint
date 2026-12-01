# Conservative knowledge capture

This run defaults to "do not capture". These rules change only two things inside step 2 ("Scan for knowledge"): the threshold a candidate must meet before it is listed, and the instruction that an uncertain candidate is still listed. Everything else in the checklist, including the five landing questions in "Landing criteria" and the confirmation rule of the plan's `## Open decisions` section, stays as written and is not repeated here.

## Strong-reason threshold

A candidate enters the candidate list only when it passes all five landing questions and satisfies at least one of these two observable conditions:

- an error actually happened while working on this task, and this candidate is what keeps it from happening again
- the human explicitly stated this rule during this task

A preference of yours, a general best practice, or something merely useful to know satisfies neither condition. When no error happened and the human stated no rule during this task, the conclusion is "do not capture".

## Default: do not capture

- Every candidate that fails the threshold is neither listed nor asked about; do not explain why it was dropped.
- The "when unsure, still list it" default does not apply in this mode: when unsure whether a condition holds, treat it as not met.
- A candidate that passes the threshold is still only a candidate: write it into the plan's `## Open decisions` and confirm it exactly as the checklist requires, with "content → proposed destination", "why code and tests cannot stop it", and "about N lines", and write nothing before the user confirms. A cancel still counts as a clear answer for the whole candidate list.
- If no candidate passes the threshold, state that nothing met the conservative threshold, go straight to the report step, and still change the status line as usual.
