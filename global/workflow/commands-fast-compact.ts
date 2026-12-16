// ---------------------------------------------------------------------------
// /fast-compact: rewrite the main session with the fixed handoff summary, with
// no model turn and no status change. Guards run once at the entry.
// ---------------------------------------------------------------------------

import type { Plugin } from "@opencode/plugin";
import { StopError, errorMessage } from "../lib/errors.ts";
import { extractSection, isPlaceholderGoal } from "../host/hooks.ts";
import { compactBeforeHandoff } from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";
import { readPlanOrStop, resolveTaskContext } from "./tasks.ts";
import { FAST_COMPACT_COMMAND, rejectTaskArgument } from "./commands-args.ts";

/** The plan's Goal section must carry real content, not the template placeholder. */
function compactGoalProblem(goal: string | undefined): string | undefined {
  if (goal === undefined) return "is missing";
  if (goal.length === 0 || isPlaceholderGoal(goal)) {
    return "is still the template placeholder";
  }
  return undefined;
}

/**
 * `/fast-compact` shares the handoff compaction path and summary but has no
 * handoff: it only queues compaction. It refuses to run in a sub-session (the
 * fixed summary would drop the task's goal) and while the plan's Goal is
 * unwritten, and it never writes files or changes the status.
 */
export async function fastCompactTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  rejectTaskArgument(FAST_COMPACT_COMMAND, input.prompt.text);

  // Check the session before the task: a sub-session usually has no activation
  // marker, and "no active task" would point at the wrong fix.
  let session: { parentID?: unknown } | undefined;
  try {
    session = await ctx.session.get({ sessionID: input.sessionID });
  } catch (error) {
    throw new StopError(
      `Cannot read the current session (session.get failed): ${errorMessage(
        error,
      )}. Stopped; nothing was compacted.`,
    );
  }
  if (typeof session?.parentID === "string" && session.parentID.length > 0) {
    throw new StopError(
      `\`/${FAST_COMPACT_COMMAND}\` only runs in the main session; a sub-session has no handoff summary to compact around. Run it from the main session. Stopped; nothing was compacted.`,
    );
  }

  const { target } = await resolveTaskContext(ctx, input);
  const plan = await readPlanOrStop(target.planAbsolute);
  const problem = compactGoalProblem(extractSection(plan, "Goal"));
  if (problem !== undefined) {
    throw new StopError(
      `The plan's \`## Goal\` ${problem}; compacting now would drop the task's goal from the session. Write the Goal in \`${target.planAbsolute}\` (or run \`/plan-start <task>\` for a new round), then run \`/${FAST_COMPACT_COMMAND}\` again. Stopped; nothing was compacted.`,
    );
  }

  const outcome = await compactBeforeHandoff(
    ctx,
    input.sessionID,
    target.task,
    FAST_COMPACT_COMMAND,
  );
  if (outcome === "failed") {
    throw new StopError(
      `\`/${FAST_COMPACT_COMMAND}\` could not queue a compaction for this session. Stopped; the session is unchanged. Rerun \`/${FAST_COMPACT_COMMAND}\` to try again.`,
    );
  }
}
