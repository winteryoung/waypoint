# AGENTS.md

## Workflow states

There are only the following states, written in the plan's `> Workflow status` line; once settled they are never renamed. The expected state in a node command, the state written on entering a gate, and the state written after passing or reworking must match these literally; AI-written code follows the same rule.

1. Discussing
2. Plan review
3. Plan approved
4. Implementing
5. Implementation review
6. Implementation approved

Their order is the node order. Which command triggers each node and what counts as passing is defined in each command, not repeated here.

## Cache prefix

The design must protect the prompt-cache prefix: after `/plan-start`, a session's system prompt must not change. Anything that must reach the model dynamically goes into messages, never into `system`.

## Command arguments

Only `/plan-start` accepts a task argument; every other command uses the current active task, and non-empty text is an error pointing at `/plan-start`.

## Single source of truth

In this project a rule is defined in exactly one place; everywhere else references it instead of restating it, so the two cannot drift. The concrete shape of a template (table headers, placeholders, and so on) is defined only in the template; the conventions next to it describe semantics only, and a test binds whether the two agree, so the conventions do not restate template details.

## Prompts and tool descriptions

Model-visible prompts and tool descriptions live in `global/prompts/`; code only reads them and fills placeholders, so copy changes do not touch code. Exceptions: `global/message-tool-schema.json`, the document skeletons under `global/templates/`, and error messages and command descriptions inside code.

Model-visible prompts must be self-contained: they must not reference an intermediate concept that only exists after concatenation (such as an inlined "common" file name), and must not name relative paths from the plugin source repository; external file paths in the installed artifact are filled from absolute-path placeholders by code.

Rules shared by reviews live in `global/prompts/review-conclusion-common.md`; every review prompt and the automatic review handoff inject it at run time, and no review prompt restates those rules.

## Plan template and conventions

When changing the heading structure of `global/templates/plan.md`, update the "Section responsibilities" of `global/prompts/plan-start-conventions.md` at the same time; `global/plan-start-conventions.test.ts` checks both sides.

When adding a fixed plan section, extend the plan review criteria to cover it (F1); tests only check the section order of the template and conventions, and criteria coverage is found by review.

## Where a rule lives

- A constraint that must hold on every task goes in waypoint code or its resident prompts; a reusable multi-step method goes in an on-demand skill.
- Do not grow resident prompts with situational craft: when adding a rule, name which layer it belongs to.

## Manual installation

While working on this project, do not automatically write to the OpenCode global configuration. Run the install script only with the user's consent.
