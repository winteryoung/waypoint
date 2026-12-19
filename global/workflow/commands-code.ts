// ---------------------------------------------------------------------------
// /code: coding gate, advance the status, and hand a short instruction to the
// current session.
// ---------------------------------------------------------------------------

import type { Plugin } from "@opencode/plugin";
import { writeFile } from "node:fs/promises";
import { StopError, describeFsError, errorMessage } from "../lib/errors.ts";
import { readHeadCommit, resolveCommit } from "../lib/git.ts";
import type { Target } from "../lib/paths.ts";
import {
  autoReviewKey,
  clearAutoReviewMarker,
  resolveProjectRoot,
} from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";
import {
  MISSING_BASELINE,
  readPlanOrStop,
  resolveTaskContext,
} from "./tasks.ts";
import {
  PLAN_DISCUSSION_STATUS,
  decideCode,
  insertBaselineAfterStatus,
  locateBaseline,
  locateStatus,
  replaceBaseline,
} from "./status.ts";
import type { StatusLocation } from "./status.ts";
import { isClearedSection, sectionBody } from "./plan-sections.ts";
import { CODE_COMMAND, parseCodeArguments } from "./commands-args.ts";
import { runTransitionCommand } from "./commands-transition.ts";

/**
 * `/code` starts coding only after the plan's `## Open decisions` is cleared; a
 * plan that the status gate stops reports only that gate, so the gate is checked
 * first and the section is skipped then.
 */
function assertOpenDecisionsCleared(
  plan: string,
  status: StatusLocation | undefined,
  skipPlanReview: boolean,
): void {
  if (status === undefined || status.status.length === 0) return;
  if (decideCode(status.status, skipPlanReview).action !== "continue") return;
  if (isClearedSection(sectionBody(plan, "## Open decisions"))) return;

  throw new StopError(
    "The plan's `## Open decisions` is not cleared: after removing comments and blank lines, it must be exactly `- None`. Resolve the open decisions and set that section to `- None`, then run `/code` again. Stopped without changing the plan or sending the coding handoff.",
  );
}

/**
 * Before `/code` changes the status, make the plan's `> Review baseline:` name a
 * commit when the repository has one: keep a resolvable value, rewrite a missing
 * or unresolvable one to `HEAD`. A repository without a commit has an empty
 * baseline, which the review reads as the empty tree, so `/code` keeps it and
 * continues; only a missing line is filled in then. Runs only when the coding
 * gate would otherwise continue, so a plan that stops earlier is never touched.
 * `plan` / `status` are the read `/code` already made for its entry checks.
 */
async function ensureReviewBaseline(
  ctx: Plugin.Context,
  sessionID: string,
  target: Target,
  plan: string,
  status: StatusLocation | undefined,
  skipPlanReview: boolean,
): Promise<void> {
  if (status === undefined || status.status.length === 0) return;
  if (decideCode(status.status, skipPlanReview).action !== "continue") return;

  const projectRoot = await resolveProjectRoot(ctx, sessionID);
  const location = locateBaseline(plan);
  if (location !== undefined && location.baseline.length > 0) {
    if ((await resolveCommit(projectRoot, location.baseline)) !== undefined) {
      return;
    }
  }

  const head = await readHeadCommit(projectRoot);
  // An existing line already reads as an empty baseline; only fill in a missing one.
  let next: string | undefined;
  if (location === undefined) {
    next = insertBaselineAfterStatus(plan, status, head ?? MISSING_BASELINE);
  } else if (head !== undefined) {
    next = replaceBaseline(plan, location, head);
  }
  if (next === undefined) return;

  try {
    await writeFile(target.planAbsolute, next, "utf8");
  } catch (error) {
    throw new StopError(
      `Failed to write the plan's review baseline: \`${target.planAbsolute}\` (${describeFsError(
        error,
        "writing the file",
      )}). Stopped without changing the status or sending the handoff.`,
    );
  }
}

async function writeAutoReviewMarker(
  ctx: Plugin.Context,
  sessionID: string,
  task: string,
): Promise<void> {
  try {
    await ctx.storage.set(autoReviewKey(sessionID), { task });
  } catch (error) {
    throw new StopError(
      `Failed to write the auto review marker (session ${sessionID}): ${errorMessage(
        error,
      )}. Stopped; no coding handoff was sent.`,
    );
  }
}

export async function codeTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const parsed = parseCodeArguments(input.prompt.text);
  if (!parsed.ok) {
    throw new StopError(
      `\`/${CODE_COMMAND}\` ${parsed.reason} Run \`/plan-start <task>\` to activate a task, then run \`/${CODE_COMMAND}\`.`,
    );
  }

  // Pin the target first: the marker and the handoff point at the same task even if the active marker changes in between.
  const { target } = await resolveTaskContext(ctx, input);

  // An auto review marker left by the previous `/code` must not affect this one.
  await clearAutoReviewMarker(ctx, input.sessionID);

  const plan = await readPlanOrStop(target.planAbsolute);
  const status = locateStatus(plan);
  assertOpenDecisionsCleared(plan, status, parsed.skipPlanReview);

  await ensureReviewBaseline(
    ctx,
    input.sessionID,
    target,
    plan,
    status,
    parsed.skipPlanReview,
  );

  const autoReview = !parsed.noReview;
  if (autoReview) {
    await writeAutoReviewMarker(ctx, input.sessionID, target.task);
  }

  try {
    await runTransitionCommand(ctx, input, {
      command: CODE_COMMAND,
      promptFile: "code.md",
      appendPromptFiles: autoReview
        ? ["code-size.md", "code-auto-review.md"]
        : ["code-size.md"],
      target,
      decide: (status) => decideCode(status, parsed.skipPlanReview),
      // Only the entry that never compacted before, Discussing, compacts here; every other
      // entry already ran or continued an implementation session and keeps its context.
      compact: (status) => status === PLAN_DISCUSSION_STATUS,
    });
  } catch (error) {
    // The handoff was not established, so the marker must not stay and mislead the next report.
    if (autoReview) {
      await clearAutoReviewMarker(ctx, input.sessionID);
    }
    throw error;
  }
}
