# Waypoint plan conventions

## File roles

- The plan is the only human interface and the handoff surface for coding agents; memory is for AI only.
- The plan always lives at `docs/plan/<task>.md`, and memory at `docs/memory/<task>.md`. One task is one pair; the file name without `.md` is the task id.
- Memory is a temporary cache during execution and holds only what the plan does not: AI research results (code locations, line numbers, command behavior, test lists, measured conclusions), and facts that would change a human's judgment or constrain scope are all current-state content and go into memory, not the plan; if one of them needs a human decision, turn it into an entry under `## Open decisions`. It is deleted with the plan when the task closes.

## Section responsibilities

- `## Goal`: one sentence on what this task must achieve; no method.
- `## Open decisions`: only decisions that still need a human decision; during discussion, write it into this section first and then continue, do not only ask in the conversation; when resolving, list the currently independent items together in one message, each with its options, and confirm an item on its own only when it depends on an earlier answer; if the answer is vague or adds new information, stay on that item and keep confirming; after an answer, change the conclusion directly in the affected sections and delete the item here; drop items that are not a real fork; a decision matched by any trigger under `## Decision routing`, or whose impact or evidence is unknown, missing, or unsupported, stays here; when there are none, write `- None`.
- `## Requirements`: write the task requirements as concrete, acceptance-checkable conditions, each mapping to one observable result described from the user's side — who, under which condition, sees what change; commands, statuses and files the user can observe may be named. A decision closed by a default is written here carrying the template's tentative, rollback, reopen, and review annotation and its chosen default. Implementation mechanism, call path and reuse belong to `## Approach`; the goal is only a one-sentence conclusion, and undecided questions still go to `## Open decisions`; like the approach, it must be readable in 2 minutes and lists conditions only, not background.
- `## Approach`: only the skeleton of the change: a one-sentence overview plus one or two sentences of conclusion per mechanism (a judgment or constraint that can be described on its own; one mechanism spanning several files counts as one place, defined in A and only referenced in B). Implementation mechanism, call path and reuse belong to this section. Do not explain reasons, do not restate the current state, do not list details or steps, and keep it readable in 2 minutes; reasons and rejected options go to memory, and content unrelated to this section is not written.
- `## Scope`: boundaries only (not doing / touch points), no reasons; a table per part.
  - Not doing: what this task explicitly will not touch, one per line; if it is a real rejected alternative, write the reason in memory.
  - Touch points: expected places to change, one file per line; the list is neither complete nor binding — a listed file may stay unchanged, and a requirement may need changes outside the list; tests are part of the implementation.
- `## External contracts`: optional section; delete it entirely when no external shape is touched; write each shape once; surface ∈ API / page / data / external resource / tool·CLI / configuration, compatibility ∈ compatible / added / breaking; a breaking change states its migration or rollback path.
- `## Follow-ups`: outside this plan, to be discussed after execution; one per line, not promised and not in scope; when there are none, write `- None`.

## Decision routing

`## Open decisions` only holds unclosed questions; a default-closed decision is no longer open and moves into `## Requirements`.

Record each decision's trigger judgments and repo-checkable evidence in the memory file; the plan carries only the routing result: an open item in `## Open decisions` or an annotated default-closed decision in `## Requirements`.

For each decision or independently reversible subitem, answer every trigger below as `yes`, `no`, or `unknown` with repo-checkable evidence:

- `T1` External contract or existing default output: changes an external interface, command line, UI entry or parameters, export format, default filename, or naming rule; `added` and `compatible` close only this trigger item, and every other trigger is still answered item by item.
- `T2` Real user data: deletes, migrates, overwrites, or writes back real user data, or adds a persistent write path; temporary artifacts and repository task or plan documents do not count.
- `T3` Access and privacy: adds or changes who can access or operate what (role, subject, object, data scope), or exposes private data; ordinary CRUD by the same user does not count.
- `T4` Amount rules: changes amount calculation, settlement, or quota rules, or auto-inference changes amount calculation inputs, displayed amounts, or stored results; display, entry, or copy-only changes do not count.
- `T5` Finalized behavior: changes interaction or entry behavior, a persistent state machine, automatic triggering mechanisms, or forced checks in a flow already published or finalized (in production or confirmed by the human; the directory does not define finalized); unfixed interaction tweaks, prompt wording only, and behavior-preserving refactors do not count.
- `T6` Production data model: changes a persistent production data model or its migration or backfill; prototypes and temporary fields do not count.
- `T7` Experimental or reversal: depends on experimental or unstable interfaces (such as `experimental.*`), or overturns an existing explicit exclusion or recorded decision.
- `T8` Human-only information or value judgment: needs information only the human has, or involves stakeholder business rules or value judgments the model inferred or has not confirmed (beneficiary, cap, whether to keep a feature, external default filename or business naming, and so on); a rule the human already stated explicitly in the requirements counts as answered `no` for this trigger and is recorded with its annotation.

Global rules:

- System-internal runtime state (counters, caches, and other non-behavioral, non-business state) is not a basis for any trigger.
- A factual unknown solvable by reading code or running an experiment becomes an `## Approach` assumption with a verification step and does not block; a trigger or impact that remains unknown, or evidence that is missing or unsupported, keeps the decision in `## Open decisions`.
- Interaction changes are judged by whether the flow is published or finalized, not by directory: unfixed interaction changes default-close; changes to a published or finalized flow are finalized-behavior changes.
- A default-closed decision states whether it is tentative, how to roll it back, when to reopen it, and whether it needs human review.

## Write gate before implementation

- While the status is `Discussing`, `Plan review` or `Plan approved`, you may create or change only this task's plan and memory inside the session's workspace. The host rejects a `write`, `edit` or `patch` call that targets any other path inside that workspace, while paths outside the workspace are not gated; that call alone fails and the session continues. Shell commands are not gated.
- Any file creation or modification counts as implementation, whatever the artifact: code, documentation, README, configuration, prompts, scripts and data are all gated the same way. Before approval, a request to write a file is not a start instruction; implementation starts only from `/code`. Once the status is `Implementation approved`, a small change is made directly, and `/code-review` re-opens the implementation review.
- After a rejection, report the current status and the `/code` command to the user, and do not try another way to write the same path.
- A subagent session has no activation marker of its own and is not gated; its writes pass through as before.

## Phase ownership

- Run a waypoint command only when the human asks; finishing a step never starts the next one.

## Discussion phase

- Phase write permission: the write gate before implementation defines what may be written and when. Default: do not `git add`, `git commit`, or `git push`. When the human asks you to commit, do it for that request only — it does not become your default afterwards — and stage only the paths the request covers; if those are unclear, ask first.
- Status line ownership: `> Workflow status` is written only by commands and `waypoint_message` reports; the model must not edit it by hand.
- Start decision: during the discussion, words like "implement", "do", or "change" in the user's message are not a start instruction; whether to start depends only on commands, not inferred from context.
- Keep updating every plan section throughout the discussion: a section that still holds template placeholders is unfinished work, not a signal to wrap up.
- When the current turn's discussion produces something to record, update the plan before replying to the user: open questions go into `## Open decisions`, settled conclusions into the matching sections; when there is nothing to record, no plan change is required.
- Treat any plan or memory content you did not write as a human edit: never silently revert or rewrite it; confirm with the human first.

## Research routing

- Delegate when the raw material is much larger than the conclusion: about five files or about 20k tokens to read, with a conclusion that compresses to a dozen lines. Reading one or two files yourself costs less than any delegation.
- Send pure search and reading to the read-only `explore` subagent. When the answer needs a command or a test run, use `general` and tell it to stay read-only and not commit.
- Never delegate writing any plan section, the `## Open decisions` conversation with the human, or the direct reading of the one or two contract files that decide the `## Approach`; those stay in the main session.
- Require every delegated report to lead with its conclusions, cite `file:line` evidence and the commands actually executed, stay within a bounded length, and never paste whole files.
- Write each returned evidence block into the task's memory file as defined in File roles, so it survives handoff compaction and later review can still trace it to the repository.
