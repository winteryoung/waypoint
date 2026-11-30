# Capture knowledge

`/plan-sediment` has passed the status gate, and the knowledge capture phase begins. Task: `<task>`

- plan: `<plan>`
- memory: `<memory>`
- repository root: `<root>`
- plan template: `<template>`

Follow the order below; stop if a step is not finished and do not skip ahead. Except for the paths written in steps 1 and 2 and the status line in step 3, change no files. Default: do not `git add`, `git commit`, or `git push`. When the human asks you to commit, do it for that request only — it does not become your default afterwards — and stage only the paths the request covers; if those are unclear, ask first. Wrap every path argument in double quotes so a path containing spaces is not split.

## 1. Resolve open items

Read the plan and find `## Open decisions` and `## Follow-ups`.

- Resolve every item one by one; there are only three destinations: turn it into a new plan, move it into `docs/backlog.md`, or explicitly decide not to do it.
- present one item at a time: give the item's text and the proposed destination (a name when turning it into a new plan); never drop it silently; move to the next item only after the user gives a clear answer. If the answer is vague, changes the destination, or adds new information, stay on that item and keep confirming.
- When one answer covers several items, record it per item; items not covered still proceed one by one.
- As long as one item has no clear answer, stop here; keep the status `<status>`, do not move to the next step, and do not write anything early.
- After all items are confirmed, write everything once all items are confirmed: for a new plan create `docs/plan/<name>.md` (using the `<template>` skeleton, with the status `Discussing` and `<baseline>` filled with the current `HEAD` commit from `git rev-parse HEAD`); for the backlog append to `docs/backlog.md`.
- When both sections are `- None`, go straight to the next step.
- After writing, set each of the two sections to exactly one line `- None` (do not write `- None.`, and leave no items below it); `/plan-close` treats both sections being cleared as a hard precondition.

## 2. Scan for knowledge

### Landing criteria

Rules, conventions, and decisions that will come up again go into `AGENTS.md`; it is injected in full on every session, so the more candidates the more expensive. A candidate qualifies only if it passes all five questions:

1. It holds for all later tasks
2. Not writing it will lead to mistakes
3. Code and tests cannot stop it
4. It is a constraint, not a narrative
5. It fits in one sentence

The candidate list has one item per line, and each must carry "why code and tests cannot stop it" and "about N lines"; these two are information only, appear only in the candidate list, and are not written into the `AGENTS.md` entry. When unsure, do not add it.

`docs/`: facts, design notes, environment or legacy-system inventories go into the matching top-level document; when there is no matching document, propose creating `docs/<name>.md` and create it after confirmation; existing documents do not set the boundary.

Landing spots outside `AGENTS.md` and `docs/` (such as a pitfall that will recur, written as a comment next to the relevant code) are also judged in this step.

### Candidates

Find what is worth keeping from the conclusions of the plan's sections and from memory, and decide the destination by the "Landing criteria":

- Measurements and states valid only for this task → do not keep them; they are deleted with memory
- Memory is only refined, never archived

First give the candidates one by one: present them to the user one by one, write "content → proposed destination" clearly, and include the mandatory "why code and tests cannot stop it" and "about N lines" for each, then wait for the user to confirm; do not write files first.

- Anything you judge as "valid only for this task" is not listed and not mentioned; when unsure or when it involves rules or constraints, still list it.
- Move to the next item only after the user gives a clear answer; if the answer is vague or changes the destination, stay on that item and keep confirming. When one answer covers several items, record it per item, and items not covered still proceed one by one.
- After all candidates are confirmed, write all candidates only after they are all confirmed, then go to the report.
- If the user cancels knowledge capture on any item, that counts as a clear answer for the whole candidate list: write no knowledge content, go straight to the report, and still update the status line as usual.

## 3. Report

- Report: list the paths actually written and each piece of knowledge's destination (content → destination), plus anything unverified or left over; when the user cancels knowledge capture, state truthfully that no knowledge content was written.
- Change the plan's `> Workflow status` from `<status>` to `Knowledge captured`: change only the value on that line, leaving every other byte untouched. This step is a mechanical wrap-up; once done, knowledge capture counts as complete.
- Remind the user: after checking this change (knowledge capture + status line), commit it themselves, or tell you to commit for them. When they ask, stage only the plan and memory files and commit; that request covers that commit only. Committing never happens automatically as a wrap-up action; `/plan-sediment` never runs `add` or `commit` on its own initiative.
- After the commit (the user's own, or the one they asked you to make), run `/plan-close` to delete the task files; without a commit, `/plan-close` is stopped by the clean-worktree check.

## Stop and report

- If any write fails: stop immediately and print the full error and path; do not roll back automatically and do not continue to the next step.
- Do not commit knowledge capture on your own initiative: the user does `add` and `commit`, or asks you to stage the two task files and commit for that request only; otherwise you only write files and change the status line.
- Writing the status line as `Knowledge captured` is the wrap-up action, not something to do early; when the user has not committed, `/plan-close` refuses to delete, which is expected behavior, so do not work around it.
