# Fast plan review

`/plan-review` has passed the status gate, and task `<task>` enters fast plan review.

- plan: `<plan>`
- memory: `<memory>`

The conventions appended at the end define the conclusion, status, and reporting. This mode starts no subagent and finishes in a single round; the only conclusions are "pass" or "fail". The checklist below is self-contained.

## Reading scope

- Read the plan and memory in full.
- Also read normative text in the project: `AGENTS.md`, the injected plan conventions, and existing design documents in the repository (if any).
- When a check needs repository facts, read the relevant source files, follow call chains, and do related searches as needed; fact verification is optional.
- Start from the plan's touch-point files and the files the criteria point at; read only the relevant files and symbols instead of sweeping directories. When context is needed, files of 300 lines or fewer may be read in full; for files over 300 lines take line ranges by symbol.
- Do not run tests or builds.

## Fast review checklist

- F1 Goal/scope (including requirements): the goal and requirements can be judged by observable results; decisions are routed consistently between `## Open decisions` and annotated closed decisions in `## Requirements`; every structured change the `## Approach` depends on (a fixed section, template structure, placeholder, external contract, data model, configuration, or protocol structure being added, modified, or removed) must be explicitly written in `## Requirements`, `## Scope`, or `## External contracts`; a mechanism described only in `## Approach` does not authorize it, missing provenance is a blocker naming the structured change and where its provenance is missing, and a structured change with explicit provenance is not a blocker; the scope introduces no out-of-scope behavior.
- F2 Logic is executable: it can land with the existing repository structure and tools, with no gaps between steps.
- F3 Rules/contracts: it does not violate `AGENTS.md`, the plan conventions, or existing external contracts; contracts state compatibility and the migration or rollback path, and `added`/`compatible` closes only the contract item rather than other triggers.
- F4 Internal consistency: no section of the plan contradicts itself or another section; a contradiction is a blocker naming both conflicting locations.
- F5 Rollback cost: problems can be rolled back at an acceptable cost, and this is fully written down.

This mode writes no review record and does no incremental review.

## Output

Report only the conclusion and blockers:

- Report the conclusion by the appended verdict rule.
- On fail, list all blockers at once, each written as "location (file or section) + reason + fix".
- This mode lists no ordinary suggestions and no checked items.
- Report `pass` or `fail` per the status conventions at the end; on fail say whether a rerun is recommended and why.
