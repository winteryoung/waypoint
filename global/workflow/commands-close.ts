// ---------------------------------------------------------------------------
// /plan-close: pure deletion. After the status gate, code decides and executes
// everything.
// ---------------------------------------------------------------------------

import type { Plugin } from "@opencode/plugin";
import {
  deleteTaskFiles,
  deleteTaskFilesForce,
  finishClosedTask,
  finishClosedTaskForce,
  recoverPartialClose,
  recoverPartialCloseForce,
} from "./close.ts";
import type { CloseResult } from "./close.ts";
import { PLUGIN_ID, StopError } from "../lib/errors.ts";
import { summarizePrompt } from "../lib/plugin-files.ts";
import { entryKind, storageKey } from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";
import { readPlanOrStop, resolveTaskContext } from "./tasks.ts";
import { decideClose, locateStatus } from "./status.ts";
import { CLOSE_COMMAND, parseCloseArguments } from "./commands-args.ts";

/** Success report: the command has no return channel, so let the model relay the conclusion once. */
async function reportCloseSuccess(
  ctx: Plugin.Context,
  input: CommandInput,
  message: string,
): Promise<void> {
  await ctx.session.synthetic({
    sessionID: input.sessionID,
    text: [
      message,
      "",
      "The above is the result of `/plan-close`. Relay only these facts to the user; as part of this report, do not read, modify, commit, or delete any files.",
    ].join("\n"),
    description: summarizePrompt(message),
    resume: true,
    delivery: input.delivery,
  });
}

/** Cleanup after deletion already succeeded: neither a marker-cleanup nor a report failure may turn the result into "close failed". */
async function finishCloseReport(
  ctx: Plugin.Context,
  input: CommandInput,
  message: string,
): Promise<void> {
  let cleaned = true;
  try {
    await ctx.storage.remove(storageKey(input.sessionID));
  } catch (error) {
    cleaned = false;
    console.error(
      `[${PLUGIN_ID}] failed to clear the activation marker after a successful close (session ${input.sessionID}):`,
      error,
    );
  }

  const text = [
    message,
    "",
    cleaned
      ? "The activation marker has been cleared; no more files will be written or deleted."
      : "The activation marker was not cleared; it will only be reclaimed when the session is deleted.",
  ].join("\n");

  try {
    await reportCloseSuccess(ctx, input, text);
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] the close completed but the report could not be sent. Result:\n${text}`,
      error,
    );
  }
}

async function closeMissingTask(
  ctx: Plugin.Context,
  input: CommandInput,
  projectRoot: string,
  target: { planAbsolute: string; memoryAbsolute: string },
  memoryMissing: boolean,
  force: boolean,
): Promise<void> {
  const result = memoryMissing
    ? force
      ? finishClosedTaskForce(target.planAbsolute, target.memoryAbsolute)
      : await finishClosedTask(
          projectRoot,
          target.planAbsolute,
          target.memoryAbsolute,
        )
    : force
      ? await recoverPartialCloseForce(
          projectRoot,
          target.planAbsolute,
          target.memoryAbsolute,
        )
      : await recoverPartialClose(
          projectRoot,
          target.planAbsolute,
          target.memoryAbsolute,
        );
  if (!result.ok) throw new StopError(result.message);
  await finishCloseReport(ctx, input, result.message);
}

async function deleteClosedTaskFiles(
  projectRoot: string,
  target: { planAbsolute: string; memoryAbsolute: string },
  memoryKind: string,
  originalPlan: string,
  force: boolean,
): Promise<CloseResult> {
  const memoryPath =
    memoryKind === "file" ? target.memoryAbsolute : undefined;
  return force
    ? deleteTaskFilesForce(
        projectRoot,
        target.planAbsolute,
        memoryPath,
        originalPlan,
      )
    : deleteTaskFiles(
        projectRoot,
        target.planAbsolute,
        memoryPath,
        originalPlan,
      );
}

export async function closeTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const parsed = parseCloseArguments(input.prompt.text);
  if (!parsed.ok) {
    throw new StopError(
      `\`/${CLOSE_COMMAND}\` ${parsed.reason} Run \`/plan-start <task>\` to activate a task, then run \`/${CLOSE_COMMAND}\`.`,
    );
  }

  const { projectRoot, target } = await resolveTaskContext(ctx, input);

  const planKind = await entryKind(target.planAbsolute, "plan");
  const memoryKind = await entryKind(target.memoryAbsolute, "memory");

  // A half-finished or repeated close must be judged before the status gate, or it would be misreported as "not tracked".
  if (planKind === "missing") {
    await closeMissingTask(
      ctx,
      input,
      projectRoot,
      target,
      memoryKind === "missing",
      parsed.force,
    );
    return;
  }

  const originalPlan = await readPlanOrStop(target.planAbsolute);

  // `--force` skips the status gate and every git check: it still requires both
  // plan sections to be cleared, then deletes plan / memory directly.
  if (!parsed.force) {
    const decision = decideClose(locateStatus(originalPlan)?.status);
    if (decision.action === "stop") {
      throw new StopError(decision.reason);
    }
  }

  const result = await deleteClosedTaskFiles(
    projectRoot,
    target,
    memoryKind,
    originalPlan,
    parsed.force,
  );
  if (!result.ok) throw new StopError(result.message);

  await finishCloseReport(ctx, input, result.message);
}
