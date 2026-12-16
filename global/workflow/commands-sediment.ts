// ---------------------------------------------------------------------------
// /plan-sediment: knowledge capture gate, hand off the capture checklist. The
// command writes no files and commits nothing.
// ---------------------------------------------------------------------------

import type { Plugin } from "@opencode/plugin";
import path from "node:path";
import { StopError } from "../lib/errors.ts";
import {
  fillPrompt,
  readPluginFile,
  readPrompt,
  summarizePrompt,
} from "../lib/plugin-files.ts";
import { pluginDirectory } from "../plugin-root.ts";
import type { CommandInput } from "../host/session.ts";
import { readPlanOrStop, resolveTaskContext } from "./tasks.ts";
import {
  SEDIMENT_STATUS,
  decideSediment,
  locateStatus,
} from "./status.ts";
import {
  SEDIMENT_COMMAND,
  SEDIMENT_CONSERVATIVE_FLAG,
  parseSingleFlag,
  rejectTaskArgument,
} from "./commands-args.ts";
import { joinPromptParts } from "./commands-transition.ts";

export async function sedimentTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const parsed = parseSingleFlag(input.prompt.text, SEDIMENT_CONSERVATIVE_FLAG);
  if (!parsed.ok && parsed.kind === "text") {
    rejectTaskArgument(SEDIMENT_COMMAND, input.prompt.text);
  }
  if (!parsed.ok) {
    throw new StopError(
      `\`/${SEDIMENT_COMMAND}\` Unknown argument \`${parsed.token}\`; only \`${SEDIMENT_CONSERVATIVE_FLAG}\` is supported. Run \`/plan-start <task>\` to activate a task, then run \`/${SEDIMENT_COMMAND}\`.`,
    );
  }
  const conservative = parsed.enabled;
  const { projectRoot, target } = await resolveTaskContext(ctx, input);

  const originalPlan = await readPlanOrStop(target.planAbsolute);

  const decision = decideSediment(locateStatus(originalPlan)?.status);
  if (decision.action === "stop") {
    throw new StopError(decision.reason);
  }

  const sedimentTemplate = await readPrompt("plan-sediment.md", "prompt");
  const appended = conservative
    ? [await readPrompt("plan-sediment-conservative.md", "prompt")]
    : [];
  const template = joinPromptParts([sedimentTemplate, ...appended]);
  // The template ships with the plugin; the handoff gives an absolute path so the model can read it inside the user's project.
  const planTemplatePath = path.join(
    pluginDirectory(),
    "templates",
    "plan.md",
  );
  await readPluginFile(planTemplatePath, "templates/plan.md", "template");

  // No compaction: the sediment handoff is the round's last one, so nothing
  // downstream inherits its smaller context and the badge would stay grey.
  await ctx.session.synthetic({
    sessionID: input.sessionID,
    text: fillPrompt(template, {
      task: target.task,
      plan: target.planAbsolute,
      memory: target.memoryAbsolute,
      root: projectRoot,
      template: planTemplatePath,
      status: SEDIMENT_STATUS,
    }),
    description: summarizePrompt(template),
    resume: true,
    delivery: "queue",
  });
}
