# Plan decision routing

Use this skill when discussing or reviewing a Waypoint plan and deciding whether a choice stays in `## Open decisions` or closes by default into `## Requirements`.

## Routing result

`## Open decisions` only holds unclosed questions; a default-closed decision is no longer open and moves into `## Requirements`.

Record each decision's trigger judgments and repo-checkable evidence in the task's memory file; the plan carries only the routing result: an open item in `## Open decisions` or an annotated default-closed decision in `## Requirements`.

## Triggers

For each decision or independently reversible subitem, answer every trigger below as `yes`, `no`, or `unknown` with repo-checkable evidence:

- `T1` External contract or existing default output: changes an external interface, command line, UI entry or parameters, export format, default filename, or naming rule; `added` and `compatible` close only this trigger item, and every other trigger is still answered item by item.
- `T2` Real user data: deletes, migrates, overwrites, or writes back real user data, or adds a persistent write path; temporary artifacts and repository task or plan documents do not count.
- `T3` Access and privacy: adds or changes who can access or operate what (role, subject, object, data scope), or exposes private data; ordinary CRUD by the same user does not count.
- `T4` Amount rules: changes amount calculation, settlement, or quota rules, or auto-inference changes amount calculation inputs, displayed amounts, or stored results; display, entry, or copy-only changes do not count.
- `T5` Finalized behavior: changes interaction or entry behavior, a persistent state machine, automatic triggering mechanisms, or forced checks in a flow already published or finalized (in production or confirmed by the human; the directory does not define finalized); unfixed interaction tweaks, prompt wording only, and behavior-preserving refactors do not count.
- `T6` Production data model: changes a persistent production data model or its migration or backfill; prototypes and temporary fields do not count.
- `T7` Experimental or reversal: depends on experimental or unstable interfaces (such as `experimental.*`), or overturns an existing explicit exclusion or recorded decision.
- `T8` Human-only information or value judgment: needs information only the human has, or involves stakeholder business rules or value judgments the model inferred or has not confirmed (beneficiary, cap, whether to keep a feature, external default filename or business naming, and so on); a rule the human already stated explicitly in the requirements counts as answered `no` for this trigger and is recorded with its annotation.

## Global rules

- System-internal runtime state (counters, caches, and other non-behavioral, non-business state) is not a basis for any trigger.
- A factual unknown solvable by reading code or running an experiment becomes an `## Approach` assumption with a verification step and does not block; a trigger or impact that remains unknown, or evidence that is missing or unsupported, keeps the decision in `## Open decisions`.
- Interaction changes are judged by whether the flow is published or finalized, not by directory: unfixed interaction changes default-close; changes to a published or finalized flow are finalized-behavior changes.
- A default-closed decision states whether it is tentative, how to roll it back (its rollback path), when to reopen it, and whether it needs human review; write it in the plan template's annotation form under `## Requirements`.
