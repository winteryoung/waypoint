/**
 * Shared status-transition flow: re-read before rewriting the status line,
 * compact when required, and hand the assembled prompt to the current session.
 */

import type { Plugin } from "@opencode/plugin";
import { writeFile } from "node:fs/promises";
import { StopError, describeFsError, errorMessage } from "../lib/errors.ts";
import type { Target } from "../lib/paths.ts";
import { fillPrompt, readPrompt, summarizePrompt } from "../lib/plugin-files.ts";
import {
  clearCompactionMarker,
  compactBeforeHandoff,
} from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";
import { readPlanOrStop, resolveTaskContext } from "./tasks.ts";
import {
  locateStatus,
  replaceStatus,
} from "./status.ts";
import type { CodeDecision } from "./status.ts";

export type TransitionCommand = {
  /** Command name (without `/`), used in failure text for "run it again". */
  command: string;
  /** Prompt file name under the plugin directory. */
  promptFile: string;
  /** Optional appended prompts; read after the main prompt and concatenated in order. */
  appendPromptFiles?: readonly string[];
  /** Already resolved and validated target; the handler pins the task with it instead of reading the active marker again. */
  target?: Target;
  /** Gate decision; when it returns `next`, this routine advances the status. */
  decide: (status: string | undefined) => CodeDecision;
  /**
   * Compact before the handoff, judged from the status read before the gate;
   * defaults to always compacting.
   */
  compact?: (status: string | undefined) => boolean;
};

/**
 * Re-read once after read→decide to confirm the status was not changed by a human
 * or another session, then replace only the status value. Review-result `pass` and
 * every command share this step so concurrent changes stop instead of being overwritten.
 */
export async function rewriteStatusAfterReread(
  target: Target,
  originalStatus: string | undefined,
  next: string,
  command: string,
): Promise<void> {
  const latestPlan = await readPlanOrStop(target.planAbsolute);
  const latestLocation = locateStatus(latestPlan);
  if (
    latestLocation === undefined ||
    latestLocation.status !== originalStatus
  ) {
    throw new StopError(
      `The plan status changed after it was read (now \`${
        latestLocation?.status ?? "missing"
      }\`). Stopped without writing any files; confirm and rerun \`/${command}\`.`,
    );
  }

  try {
    await writeFile(
      target.planAbsolute,
      replaceStatus(latestPlan, latestLocation, next),
      "utf8",
    );
  } catch (error) {
    throw new StopError(
      `Failed to write the plan status: \`${target.planAbsolute}\` (${describeFsError(
        error,
        "writing the file",
      )}). Stopped; the status is unchanged.`,
    );
  }
}

/** The handoff sees one document: each part trimmed at the end and joined by a blank line. */
export function joinPromptParts(parts: readonly string[]): string {
  return parts.map((part) => part.replace(/\s+$/, "")).join("\n\n");
}

/** After the gate passes, rewrite the status line only when advancing; stop if the prompt is unreadable, before changing the status. */
export async function runTransitionCommand(
  ctx: Plugin.Context,
  input: CommandInput,
  step: TransitionCommand,
): Promise<void> {
  const { target } =
    step.target !== undefined
      ? { target: step.target }
      : await resolveTaskContext(ctx, input);

  const originalPlan = await readPlanOrStop(target.planAbsolute);
  const originalStatus = locateStatus(originalPlan)?.status;
  const decision = step.decide(originalStatus);
  if (decision.action === "stop") throw new StopError(decision.reason);

  const mainTemplate = await readPrompt(step.promptFile, "prompt");
  const appended = await Promise.all(
    (step.appendPromptFiles ?? []).map((file) => readPrompt(file, "prompt")),
  );
  const template = joinPromptParts([mainTemplate, ...appended]);

  let advancedStatus: string | undefined;
  if (decision.next !== undefined) {
    // The conventions require a re-read before rewriting: the plan may have changed in between.
    await rewriteStatusAfterReread(
      target,
      originalStatus,
      decision.next,
      step.command,
    );
    advancedStatus = decision.next;
  }

  // Compact before the handoff, so the summary can carry the status just written.
  // Judged from the status read before the gate, so the whole transition uses one
  // status value; commands that keep the session's context opt out here.
  const compact = (step.compact ?? (() => true))(originalStatus);
  if (compact) {
    await compactBeforeHandoff(ctx, input.sessionID, target.task, step.command);
  }

  try {
    await ctx.session.synthetic({
      sessionID: input.sessionID,
      text: fillPrompt(template, {
        task: target.task,
        plan: target.planAbsolute,
        memory: target.memoryAbsolute,
      }),
      description: summarizePrompt(template),
      resume: true,
      delivery: "queue",
    });
  } catch (error) {
    if (compact) {
      await clearCompactionMarker(ctx, input.sessionID);
    }
    throw new StopError(
      advancedStatus !== undefined
        ? `The status was written as \`${advancedStatus}\`, but the handoff was not sent (${errorMessage(
            error,
          )}). Stopped; rerun \`/${step.command}\` to resend, no status change needed.`
        : `The handoff was not sent (${errorMessage(error)}). Stopped; the status is unchanged.`,
    );
  }
}
