// ---------------------------------------------------------------------------
// /plan-review and /code-review: review gates, advance the status, and give
// the review protocol to the current session.
// ---------------------------------------------------------------------------

import type { Plugin } from "@opencode/plugin";
import type { CommandInput } from "../host/session.ts";
import { decideCodeReview, decidePlanReview } from "./status.ts";
import {
  CODE_REVIEW_COMMAND,
  PLAN_REVIEW_COMMAND,
  parseFastArgumentsOrStop,
} from "./commands-args.ts";
import { runTransitionCommand } from "./commands-transition.ts";
import type { TransitionCommand } from "./commands-transition.ts";

export async function planReviewTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const fast = parseFastArgumentsOrStop(PLAN_REVIEW_COMMAND, input.prompt.text);
  await runTransitionCommand(ctx, input, {
    command: PLAN_REVIEW_COMMAND,
    promptFile: fast ? "plan-review-fast.md" : "plan-review.md",
    appendPromptFiles: ["review-conclusion-common.md", "plan-review-common.md"],
    decide: decidePlanReview,
  });
}

/**
 * The implementation review handoff, shared by the command and the automatic
 * review so the compaction rule lives in one place: fast review compacts before
 * the handoff, full review keeps the session that already holds the implementation.
 */
export function codeReviewHandoff(fast: boolean): TransitionCommand {
  return {
    command: CODE_REVIEW_COMMAND,
    promptFile: fast ? "code-review-fast.md" : "code-review.md",
    appendPromptFiles: [
      "code-size.md",
      "review-conclusion-common.md",
      "code-review-common.md",
    ],
    decide: decideCodeReview,
    compact: () => fast,
  };
}

export async function codeReviewTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const fast = parseFastArgumentsOrStop(CODE_REVIEW_COMMAND, input.prompt.text);
  await runTransitionCommand(ctx, input, codeReviewHandoff(fast));
}
