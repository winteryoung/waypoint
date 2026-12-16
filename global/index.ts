import { Plugin } from "@opencode/plugin";
import {
  CLOSE_COMMAND,
  CODE_COMMAND,
  CODE_REVIEW_COMMAND,
  FAST_COMPACT_COMMAND,
  PLAN_REVIEW_COMMAND,
  SEDIMENT_COMMAND,
  START_COMMAND,
  closeTask,
  codeReviewTask,
  codeTask,
  fastCompactTask,
  makeCommand,
  planReviewTask,
  sedimentTask,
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

/**
 * waypoint: workflow start, plan review, coding, implementation review, knowledge
 * capture, and closing.
 */

export { StopError, handleCommandFailure };
export {
  closeTask,
  codeReviewTask,
  codeTask,
  fastCompactTask,
  planReviewTask,
  sedimentTask,
  registerCompactionHook,
  registerContextHook,
  registerIdleLoop,
  registerWriteGate,
  startIdleLoopWatch,
  startMarkerCleanupWatch,
};

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    await ctx.command.transform((editor) => {
      editor.add(
        makeCommand(
          ctx,
          START_COMMAND,
          "Load the plan conventions, prepare the task's plan and memory, then have the current session read and report their status; with no argument it uses the active task, a `Knowledge captured` task is reset to a new round, and `--force` resets a task in any status",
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
          "Check for plan approval or coding, then hand coding and testing to the current session; the former advances the status to coding; `--skip-plan-review` also starts coding from `Discussing` or `Plan review`; after `Implementation approved`, make a small change directly and run `/code-review` to re-open review",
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
          SEDIMENT_COMMAND,
          "Check that implementation review passed, then hand the knowledge capture checklist to the current session; `--conservative` lists only candidates backed by an error that happened in this task or a rule the human stated; a human commits the capture",
          sedimentTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          CLOSE_COMMAND,
          "Check that knowledge was captured, then have code delete plan and memory and commit, without handing off to the model; `--force` skips the status check and git checks, deleting plan and memory directly without a commit",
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

    await registerMessageTool(ctx);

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
