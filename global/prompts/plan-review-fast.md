# Fast plan review

`/plan-review --fast` has passed the status gate, and task `<task>` enters fast plan review.

- plan: `<plan>`
- memory: `<memory>`

The conventions appended at the end define the conclusion, status, and reporting. This mode starts no subagent and finishes in a single round; the only conclusions are "pass" or "fail". The checklist below is self-contained; its labels only point at the corresponding full criteria and do not reference the full text.

## Reading scope (no fact verification)

Read only:

- the plan and memory
- normative text in the project: `AGENTS.md`, the injected plan conventions, and existing design documents in the repository (if any)

Forbidden:

- Do not read implementation source, build config, or script files
- run commands, tests, or searches
- use the repository implementation to disprove the plan's self-description

Reading the plan, memory, and normative text is not forbidden fact verification.

## Fast review checklist

- F1 Goal/scope (including requirements): the goal and requirements can be judged by observable results; decisions are routed consistently between `## Open decisions` and annotated closed decisions in `## Requirements`; every structured change the `## Approach` depends on (a fixed section, template structure, placeholder, external contract, data model, configuration, or protocol structure being added, modified, or removed) must be explicitly written in `## Requirements`, `## Scope`, or `## External contracts`; a mechanism described only in `## Approach` does not authorize it, missing provenance is a blocker naming the structured change and where its provenance is missing, and a structured change with explicit provenance is not a blocker; the scope introduces no out-of-scope behavior. (maps to full criteria 1 and 5)
- F2 Logic is executable: it can land with the existing repository structure and tools, with no gaps between steps. (maps to full criterion 2)
- F3 Rules/contracts: it does not violate `AGENTS.md`, the plan conventions, or existing external contracts; contracts state compatibility and the migration or rollback path, and `added`/`compatible` closes only the contract item rather than other triggers. (maps to full criterion 4)
- F4 Internal consistency: no section of the plan contradicts itself or another section; a contradiction is a blocker naming both conflicting locations. (maps to full criterion 7)

Full criteria 3 and 6 are not checked; this mode writes no review record and does no incremental review.

## Output

Report only the conclusion and blockers:

- Report the conclusion by the appended verdict rule.
- On fail, list all blockers at once, each written as "location (file or section) + reason + fix".
- This mode lists no ordinary suggestions and no checked items.
- Report `pass` or `fail` per the status conventions at the end; on fail say whether a rerun is recommended and why.
