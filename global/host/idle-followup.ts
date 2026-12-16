/**
 * Idle loop model interactions: the semantic judge request and the synthetic
 * fix / discussion follow-up messages.
 */

import type { Plugin } from "@opencode/plugin";
import { PLUGIN_ID } from "../lib/errors.ts";
import { fillPrompt, readConventions, readPrompt } from "../lib/plugin-files.ts";
import {
  parseJudgeResponse,
  planJudgeContract,
} from "../workflow/plan-contract.ts";
import type { PlanJudgeSections, PlanJudgeVerdict } from "../workflow/plan-contract.ts";
import {
  IDLE_DISCUSS_DESCRIPTION,
  IDLE_FIX_DESCRIPTION,
  PLAN_JUDGE_MARKER,
} from "./idle-state.ts";

export async function judgePlan(
  ctx: Plugin.Context,
  sessionID: string,
  sections: PlanJudgeSections,
): Promise<PlanJudgeVerdict> {
  const [template, conventions] = await Promise.all([
    readPrompt("plan-idle-judge.md", "prompt"),
    readConventions(),
  ]);
  const prompt = `${PLAN_JUDGE_MARKER}\n${fillPrompt(template, {
    conventions: planJudgeContract(conventions),
    goal: sections.goal,
    requirements: sections.requirements,
    approach: sections.approach,
  })}`;
  const result = await ctx.session.generate({ sessionID, prompt });
  const verdict = parseJudgeResponse(
    typeof result?.text === "string" ? result.text : "",
  );
  if (verdict === undefined) {
    throw new Error(
      `Unrecognized semantic judge response: ${JSON.stringify(result?.text ?? "")}`,
    );
  }
  return verdict;
}

async function sendPlanFollowUp(
  ctx: Plugin.Context,
  sessionID: string,
  description: string,
  planAbsolute: string,
  memoryAbsolute: string,
  details: string,
  instruction: string,
  guidance = "",
): Promise<boolean> {
  try {
    const template = await readPrompt("plan-idle-fix.md", "prompt");
    const text = fillPrompt(template, {
      plan: planAbsolute,
      memory: memoryAbsolute,
      details,
      instruction,
      guidance,
    });
    await ctx.session.synthetic({
      sessionID,
      text,
      description,
      resume: true,
      delivery: "queue",
    });
    return true;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to send the plan follow-up (session ${sessionID}):`,
      error,
    );
    return false;
  }
}

export async function sendFixInstruction(
  ctx: Plugin.Context,
  sessionID: string,
  planAbsolute: string,
  memoryAbsolute: string,
  issues: readonly string[],
): Promise<boolean> {
  return sendPlanFollowUp(
    ctx,
    sessionID,
    IDLE_FIX_DESCRIPTION,
    planAbsolute,
    memoryAbsolute,
    `Problems:\n\n${issues.map((issue) => `- ${issue}`).join("\n")}`,
    [
      "Fix the plan now:",
      "",
      "1. Read the plan file above, then edit only that plan file to resolve every problem listed.",
      "2. Keep the plan's `> Workflow status` line unchanged and preserve every valid section and item that is not listed as a problem.",
      "3. Do not modify other files, do not run workflow commands, and do not call `waypoint_message`.",
      "4. Reply briefly with what you changed, then wait for the automatic re-check.",
    ].join("\n"),
    "When a section is over the length limit, keep only its acceptance-checkable conditions (Requirements) or the skeleton of the change (Approach). Move reasons, rejected options, implementation details, and test enumerations into the memory file above. Do not delete acceptance conditions that still belong to this task.",
  );
}

export async function sendDiscussConfirmation(
  ctx: Plugin.Context,
  sessionID: string,
  planAbsolute: string,
  memoryAbsolute: string,
): Promise<boolean> {
  return sendPlanFollowUp(
    ctx,
    sessionID,
    IDLE_DISCUSS_DESCRIPTION,
    planAbsolute,
    memoryAbsolute,
    "This turn's discussion did not change the plan. Re-check whether the discussion produced anything that must be recorded in the plan: open questions belong in `## Open decisions`, settled conclusions in the matching sections.",
    [
      "Check the plan now:",
      "",
      "1. Read the plan file above.",
      "2. If the discussion produced something to record, edit only the plan file to add it and keep the `> Workflow status` line unchanged.",
      "3. If nothing needs recording, do not modify any files.",
      "4. Do not run workflow commands and do not call `waypoint_message`.",
      "5. Reply briefly with what you changed, or confirm that no plan change is needed.",
    ].join("\n"),
  );
}
