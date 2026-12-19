import path from "node:path";
import type { Plugin, Skill } from "@opencode/plugin";
import { readPrompt } from "../lib/plugin-files.ts";
import { pluginDirectory } from "../plugin-root.ts";

export const DECISION_ROUTING_SKILL_ID = "waypoint-plan-decision-routing";
const DECISION_ROUTING_SKILL_FILE = "plan-decision-routing-skill.md";

/**
 * Register the on-demand decision-routing skill. Its body lives in prompts/ like
 * every other model-visible asset; the host lists the skill by description and
 * loads the content only when the model invokes it.
 */
export async function registerDecisionRoutingSkill(
  ctx: Plugin.Context,
): Promise<void> {
  const [description, content] = await Promise.all([
    readPrompt("plan-decision-routing-skill-description.md", "prompt"),
    readPrompt(DECISION_ROUTING_SKILL_FILE, "prompt"),
  ]);
  const skill = {
    id: DECISION_ROUTING_SKILL_ID,
    name: DECISION_ROUTING_SKILL_ID,
    description: description.trim(),
    path: path.join(pluginDirectory(), "prompts", DECISION_ROUTING_SKILL_FILE),
    content,
  } as unknown as Skill.Info;

  await ctx.skill.transform((editor) => {
    editor.add(skill);
  });
}
