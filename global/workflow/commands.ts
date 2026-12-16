/**
 * Commands: the shared status-advance routine, the four handoff commands,
 * `/plan-close`, and the shared shell for command registration.
 *
 * Depends on `tasks` and below; `message-tool` reuses the gate advancement here,
 * and the commands themselves do not reference the message tool.
 */

import type { Plugin } from "@opencode/plugin";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  deleteTaskFiles,
  deleteTaskFilesForce,
  finishClosedTask,
  finishClosedTaskForce,
  recoverPartialClose,
  recoverPartialCloseForce,
} from "./close.ts";
import type { CloseResult } from "./close.ts";
import {
  PLUGIN_ID,
  StopError,
  describeFsError,
  errorMessage,
  handleCommandFailure,
} from "../lib/errors.ts";
import { readHeadCommit, resolveCommit } from "../lib/git.ts";
import type { Target } from "../lib/paths.ts";
import {
  fillPrompt,
  readPluginFile,
  readPrompt,
  summarizePrompt,
} from "../lib/plugin-files.ts";
import { pluginDirectory } from "../plugin-root.ts";
import { extractSection, isPlaceholderGoal } from "../host/hooks.ts";
import { beginCommandHandoff } from "../host/idle-loop.ts";
import {
  autoReviewKey,
  clearAutoReviewMarker,
  clearCompactionMarker,
  compactBeforeHandoff,
  entryKind,
  resolveProjectRoot,
  storageKey,
} from "../host/session.ts";
import type { CommandInput, WaypointCommand } from "../host/session.ts";
import { MISSING_BASELINE, readPlanOrStop, resolveTaskContext } from "./tasks.ts";
import {
  PLAN_DISCUSSION_STATUS,
  SEDIMENT_STATUS,
  decideClose,
  decideCode,
  decideCodeReview,
  decidePlanReview,
  decideSediment,
  insertBaselineAfterStatus,
  locateBaseline,
  locateStatus,
  replaceBaseline,
  replaceStatus,
} from "./status.ts";
import type { CodeDecision, StatusLocation } from "./status.ts";
import { isClearedSection, sectionBody } from "./plan-sections.ts";

export const START_COMMAND = "plan-start";
export const PLAN_REVIEW_COMMAND = "plan-review";
export const CODE_COMMAND = "code";
export const CODE_REVIEW_COMMAND = "code-review";
export const SEDIMENT_COMMAND = "plan-sediment";
export const CLOSE_COMMAND = "plan-close";
export const FAST_COMPACT_COMMAND = "fast-compact";
export const CODE_AUTO_REVIEW_FLAG = "--auto-review";
export const CODE_AUTO_FAST_REVIEW_FLAG = "--auto-fast-review";
export const CODE_SKIP_PLAN_REVIEW_FLAG = "--skip-plan-review";
export const CLOSE_FORCE_FLAG = "--force";
export const FAST_REVIEW_FLAG = "--fast";
export const SEDIMENT_CONSERVATIVE_FLAG = "--conservative";

/** Commands without switches accept no remaining text; the error points at `/plan-start`. */
function rejectTaskArgument(command: string, raw: string): void {
  const value = raw.trim();
  if (value.length === 0) return;
  throw new StopError(
    `\`/${command}\` does not accept a task argument (received \`${value}\`); it only uses the current session's active task. Run \`/plan-start <task>\` to activate a task, then run \`/${command}\`.`,
  );
}

type CodeArguments =
  | {
      ok: true;
      autoReview: boolean;
      autoFastReview: boolean;
      skipPlanReview: boolean;
    }
  | { ok: false; reason: string };

/**
 * `/code` only accepts standalone `--auto-review`, `--auto-fast-review` and
 * `--skip-plan-review`; the auto flags cannot appear together. Other text or
 * unknown `--` arguments error out, and repeating the same switch counts once.
 */
function parseCodeArguments(raw: string): CodeArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let autoReview = false;
  let autoFastReview = false;
  let skipPlanReview = false;

  for (const token of tokens) {
    if (token === CODE_AUTO_REVIEW_FLAG) {
      autoReview = true;
      continue;
    }
    if (token === CODE_AUTO_FAST_REVIEW_FLAG) {
      autoFastReview = true;
      continue;
    }
    if (token === CODE_SKIP_PLAN_REVIEW_FLAG) {
      skipPlanReview = true;
      continue;
    }
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `Unknown argument \`${token}\`; only \`${CODE_AUTO_REVIEW_FLAG}\`, \`${CODE_AUTO_FAST_REVIEW_FLAG}\` and \`${CODE_SKIP_PLAN_REVIEW_FLAG}\` are supported.`,
      };
    }
    return {
      ok: false,
      reason: `Does not accept a task argument (received \`${token}\`); it only uses the current session's active task.`,
    };
  }

  if (autoReview && autoFastReview) {
    return {
      ok: false,
      reason: `\`${CODE_AUTO_REVIEW_FLAG}\` and \`${CODE_AUTO_FAST_REVIEW_FLAG}\` cannot be used together; pick one.`,
    };
  }

  return { ok: true, autoReview, autoFastReview, skipPlanReview };
}

type CloseArguments =
  | { ok: true; force: boolean }
  | { ok: false; reason: string };

/** `/plan-close` only accepts a standalone `--force`; repeats count once. */
function parseCloseArguments(raw: string): CloseArguments {
  const parsed = parseSingleFlag(raw, CLOSE_FORCE_FLAG);
  if (parsed.ok) return { ok: true, force: parsed.enabled };
  if (parsed.kind === "unknown") {
    return {
      ok: false,
      reason: `Unknown argument \`${parsed.token}\`; only \`${CLOSE_FORCE_FLAG}\` is supported.`,
    };
  }
  return {
    ok: false,
    reason: `Does not accept a task argument (received \`${parsed.token}\`); it only uses the current session's active task.`,
  };
}

type SingleFlagArguments =
  | { ok: true; enabled: boolean }
  | { ok: false; kind: "unknown"; token: string }
  | { ok: false; kind: "text"; token: string };

/** Commands with one optional switch share this parser; repeats count once and the caller words the failures. */
function parseSingleFlag(raw: string, flag: string): SingleFlagArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let enabled = false;

  for (const token of tokens) {
    if (token === flag) {
      enabled = true;
      continue;
    }
    if (token.startsWith("--")) {
      return { ok: false, kind: "unknown", token };
    }
    return { ok: false, kind: "text", token };
  }

  return { ok: true, enabled };
}

type FastArguments =
  | { ok: true; fast: boolean }
  | { ok: false; reason: string };

/** `/plan-review` and `/code-review` only accept a standalone `--fast`; repeats count once. */
function parseFastArguments(raw: string): FastArguments {
  const parsed = parseSingleFlag(raw, FAST_REVIEW_FLAG);
  if (parsed.ok) return { ok: true, fast: parsed.enabled };
  if (parsed.kind === "unknown") {
    return {
      ok: false,
      reason: `Unknown argument \`${parsed.token}\`; only \`${FAST_REVIEW_FLAG}\` is supported.`,
    };
  }
  return {
    ok: false,
    reason: `Does not accept a task argument (received \`${parsed.token}\`); it only uses the current session's active task.`,
  };
}

/** Parse failures match the other commands: point at `/plan-start` and send no handoff. */
function parseFastArgumentsOrStop(command: string, raw: string): boolean {
  const parsed = parseFastArguments(raw);
  if (!parsed.ok) {
    throw new StopError(
      `\`/${command}\` ${parsed.reason} Run \`/plan-start <task>\` to activate a task, then run \`/${command}\`.`,
    );
  }
  return parsed.fast;
}

type TransitionCommand = {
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
function joinPromptParts(parts: readonly string[]): string {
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

// ---------------------------------------------------------------------------
// /plan-review: plan review gate, advance the status, and give the review
// protocol to the current session.
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// /code: coding gate, advance the status, and hand a short instruction to the
// current session.
// ---------------------------------------------------------------------------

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

  if (parsed.autoReview || parsed.autoFastReview) {
    try {
      await ctx.storage.set(autoReviewKey(input.sessionID), {
        task: target.task,
        fast: parsed.autoFastReview,
      });
    } catch (error) {
      throw new StopError(
        `Failed to write the auto review marker (session ${input.sessionID}): ${errorMessage(
          error,
        )}. Stopped; no coding handoff was sent.`,
      );
    }
  }

  try {
    await runTransitionCommand(ctx, input, {
      command: CODE_COMMAND,
      promptFile: "code.md",
      appendPromptFiles:
        parsed.autoReview || parsed.autoFastReview
          ? ["function-size.md", "code-auto-review.md"]
          : ["function-size.md"],
      target,
      decide: (status) => decideCode(status, parsed.skipPlanReview),
      // Only the entry that never compacted before, Discussing, compacts here; every other
      // entry already ran or continued an implementation session and keeps its context.
      compact: (status) => status === PLAN_DISCUSSION_STATUS,
    });
  } catch (error) {
    // The handoff was not established, so the marker must not stay and mislead the next report.
    if (parsed.autoReview || parsed.autoFastReview) {
      await clearAutoReviewMarker(ctx, input.sessionID);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// /code-review: implementation review gate, advance the status, and give the
// review protocol to the current session.
// ---------------------------------------------------------------------------

/**
 * The implementation review handoff, shared by the command and the automatic
 * review so the compaction rule lives in one place: fast review compacts before
 * the handoff, full review keeps the session that already holds the implementation.
 */
export function codeReviewHandoff(fast: boolean): TransitionCommand {
  return {
    command: CODE_REVIEW_COMMAND,
    promptFile: fast ? "code-review-fast.md" : "code-review.md",
    appendPromptFiles: fast
      ? ["review-conclusion-common.md", "code-review-common.md"]
      : [
          "function-size.md",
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

// ---------------------------------------------------------------------------
// /plan-sediment: knowledge capture gate, hand off the capture checklist. The
// command writes no files and commits nothing.
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// /fast-compact: rewrite the main session with the fixed handoff summary, with
// no model turn and no status change. Guards run once at the entry.
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// /plan-close: pure deletion. After the status gate, code decides and executes
// everything.
// ---------------------------------------------------------------------------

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
