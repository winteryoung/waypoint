# Working memory: workspace

## Repository evidence

- `global/commands.ts:371-420` — `sedimentTask`: calls `rejectTaskArgument` (line 375), reads `plan-sediment.md` (385), fills placeholders `task/plan/memory/root/template/status` (404-411). No parameter parsing exists for `/plan-sediment` today.
- `global/commands.ts:283-289`, `353-364` — the mode precedent: `parseFastArgumentsOrStop` picks `plan-review-fast.md` / `code-review-fast.md` and appends `review-conclusion-common.md` + `*-common.md`.
- `global/commands.ts:118-156` — `parseFastArguments` rejects non-flag text and unknown `--` arguments, repeats count once.
- `global/commands.ts:212-272` — `runTransitionCommand` does the same append-and-join for transition commands; `/plan-sediment` does not use it (its status check is a gate only, status is written by the prompt).
- `global/prompts/plan-sediment.md:26-54` — step 2: five landing questions (28-36), "When unsure, do not add it" (36), candidates mechanics (42-54), including "when unsure ... still list it" (51).
- `global/plugin-files.ts:93-105` — `readPrompt` resolves `prompts/<file>` and fills `<name>` placeholders in one pass (`fillPrompt`, 29-37).
- `global/index.ts:83-86` — sediment command description string (code-owned, allowed by AGENTS.md).
- `global/index.test.ts:1310-1320` — existing "sediment prompt" test reads `prompts/plan-sediment.md` directly; `global/index.test.ts:2665-2776` covers `sedimentTask` (argument rejection, compaction order, missing task).
- `README.md` commands table row for `plan-<sediment>`; `global/readme-tables.test.ts:24-31` asserts the command list only, not descriptions.
- `docs/backlog.md:7` — the promoted item: "sediment 增加一个保守模式。默认不沉淀。需要较强的理由才去沉淀。服务于未来的 autopilot 模式。"

## Decisions and rejected options

- Activation: explicit `--conservative`, not conservative-by-default. Rejected the default-on option because it silently changes the behavior every existing human run sees; autopilot can pass the parameter itself.
- Strong candidates still go to the human one by one in conservative mode. Rejected "model decides and writes directly" and "report only, never write": both move the unattended-write decision into this task, while the plan keeps that decision for the autopilot task and here only raises the bar and removes the interruption for weak candidates.
- Prompt shape: one additional appended file that overrides step 2's threshold. Rejected a full duplicate `plan-sediment-conservative.md` variant of the whole protocol (drift risk, matches nothing in this repo) and rejected moving the five questions into a second shared file (larger churn, no new single-source benefit).
- Plan review fix: `plan-sediment.md` is not edited at all. A pointer sentence there would (a) break the requirement that standard mode stays text-identical and (b) make the base prompt reference a file that is not appended in standard mode, against the self-contained-prompt rule in `AGENTS.md`; the appended conservative file states its own override scope instead. `docs/backlog.md` stays untouched and removing the promoted entry is a follow-up.
