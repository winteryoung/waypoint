import { Plugin } from "@opencode/plugin";
import {
  CLOSE_COMMAND,
  CODE_COMMAND,
  CODE_REVIEW_COMMAND,
  FAST_COMPACT_COMMAND,
  PLAN_REVIEW_COMMAND,
  START_COMMAND,
  closeTask,
  codeReviewTask,
  codeTask,
  fastCompactTask,
  makeCommand,
  planReviewTask,
} from "./workflow/commands.ts";
import { PLUGIN_ID, StopError, handleCommandFailure } from "./lib/errors.ts";
import {
  registerCompactionHook,
  registerContextHook,
  startMarkerCleanupWatch,
} from "./host/hooks.ts";
import { registerMessageTool } from "./host/message-tool.ts";
import {
  registerIdleLoop,
  startIdleLoopWatch,
} from "./host/idle-loop.ts";
import { startTask } from "./workflow/tasks.ts";
import { registerWriteGate } from "./host/write-gate.ts";
import { registerDecisionRoutingSkill } from "./host/skills.ts";

/**
 * waypoint: workflow start, plan review, coding, implementation review, and
 * closing.
 */

export { StopError, handleCommandFailure };
export {
  closeTask,
  codeReviewTask,
  codeTask,
  fastCompactTask,
  planReviewTask,
  registerCompactionHook,
  registerContextHook,
  registerDecisionRoutingSkill,
  registerIdleLoop,
  registerWriteGate,
  startIdleLoopWatch,
  startMarkerCleanupWatch,
};

/** Register the workflow commands and their descriptions. */
async function registerCommands(ctx: Plugin.Context): Promise<void> {
  await ctx.command.transform((editor) => {
    editor.add(
      makeCommand(
        ctx,
        START_COMMAND,
        "Load the plan conventions, prepare the task's plan and memory, then have the current session read and report their status; requires a task name or plan path, and existing task files are loaded without overwriting",
        startTask,
      ),
    );
    editor.add(
      makeCommand(
        ctx,
        PLAN_REVIEW_COMMAND,
        // Matches the first line of prompts/plan-review.md; bound by index.test.ts.
        "Plan review",
        planReviewTask,
      ),
    );
    editor.add(
      makeCommand(
        ctx,
        CODE_COMMAND,
        "Check for plan approval or coding, then hand coding and testing to the current session; the former advances the status to coding; auto review is enabled by default and enters implementation review after the coding session reports ok, and `--no-review` disables it; `--skip-plan-review` also starts coding from `Discussing` or `Plan review`; after `Implementation approved`, make a small change directly and run `/code-review` to re-open review",
        codeTask,
      ),
    );
    editor.add(
      makeCommand(
        ctx,
        CODE_REVIEW_COMMAND,
        // Matches the first line of prompts/code-review.md; bound by index.test.ts.
        "Implementation review",
        codeReviewTask,
      ),
    );
    editor.add(
      makeCommand(
        ctx,
        CLOSE_COMMAND,
        "Check that implementation review passed, then have code delete plan and memory and commit, without handing off to the model; `--force` skips the status check and git checks, deleting plan and memory directly without a commit",
        closeTask,
      ),
    );
    editor.add(
      makeCommand(
        ctx,
        FAST_COMPACT_COMMAND,
        "Compact the main session with the fixed handoff summary instead of a model-written one: no model call and no status change; requires an active task, the main session, and a written plan Goal",
        fastCompactTask,
      ),
    );
  });
}

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    await registerCommands(ctx);
    await registerMessageTool(ctx);
    await registerDecisionRoutingSkill(ctx);

    await registerContextHook(ctx);
    await registerCompactionHook(ctx);
    await registerWriteGate(ctx);
    await registerIdleLoop(ctx);

    const stopMarkerWatch = startMarkerCleanupWatch(ctx);
    const stopIdleWatch = startIdleLoopWatch(ctx);
    return () => {
      stopMarkerWatch();
      stopIdleWatch();
    };
  },
});
