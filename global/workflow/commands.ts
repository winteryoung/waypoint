/**
 * Commands entry point: shared argument parsing, transition flow and each
 * command live in sibling modules; this file re-exports them and provides the
 * shared shell for command registration.
 *
 * Depends on `tasks` and below; `message-tool` reuses the gate advancement here,
 * and the commands themselves do not reference the message tool.
 */

import type { Plugin } from "@opencode/plugin";
import { handleCommandFailure } from "../lib/errors.ts";
import { beginCommandHandoff } from "../host/idle-loop.ts";
import type { CommandInput, WaypointCommand } from "../host/session.ts";

export {
  START_COMMAND,
  PLAN_REVIEW_COMMAND,
  CODE_COMMAND,
  CODE_REVIEW_COMMAND,
  SEDIMENT_COMMAND,
  CLOSE_COMMAND,
  FAST_COMPACT_COMMAND,
  CODE_AUTO_REVIEW_FLAG,
  CODE_AUTO_FAST_REVIEW_FLAG,
  CODE_SKIP_PLAN_REVIEW_FLAG,
  CLOSE_FORCE_FLAG,
  FAST_REVIEW_FLAG,
  SEDIMENT_CONSERVATIVE_FLAG,
} from "./commands-args.ts";
export {
  rewriteStatusAfterReread,
  runTransitionCommand,
} from "./commands-transition.ts";
export { codeTask } from "./commands-code.ts";
export {
  planReviewTask,
  codeReviewHandoff,
  codeReviewTask,
} from "./commands-review.ts";
export { sedimentTask } from "./commands-sediment.ts";
export { fastCompactTask } from "./commands-fast-compact.ts";
export { closeTask } from "./commands-close.ts";

// ---------------------------------------------------------------------------
// The shared shell for command registration.
// ---------------------------------------------------------------------------

/** Every command shares one layer: catch task errors and hand them to `handleCommandFailure`. */
export function makeCommand(
  ctx: Plugin.Context,
  name: string,
  description: string,
  run: (ctx: Plugin.Context, input: CommandInput) => Promise<void>,
): WaypointCommand {
  return {
    name,
    description,
    async execute(input) {
      const handoff = await beginCommandHandoff(ctx, input.sessionID);
      let succeeded = false;
      try {
        await run(handoff.ctx, input);
        succeeded = true;
      } catch (error) {
        handleCommandFailure(name, error);
      } finally {
        await handoff.end(succeeded);
      }
    },
  };
}
