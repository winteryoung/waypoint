/**
 * Task files: create plan / memory, write the activation marker, restore and
 * validate the current task, and `/plan-start`.
 *
 * Depends on `session` and below; commands and hooks take task locations from here
 * and are never referenced back.
 */

import type { Plugin } from "@opencode/plugin";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { StopError, describeFsError, errorMessage, isErrno } from "../lib/errors.ts";
import { readHeadCommit } from "../lib/git.ts";
import {
  TASK_ID_PATTERN,
  equalsPath,
  isAbsolutePath,
  isInside,
  parseTarget,
} from "../lib/paths.ts";
import type { Target } from "../lib/paths.ts";
import {
  fillPrompt,
  fillSkeleton,
  readConventions,
  readPluginFile,
  readPrompt,
  summarizePrompt,
} from "../lib/plugin-files.ts";
import { pluginDirectory } from "../plugin-root.ts";
import {
  compactBeforeHandoff,
  clearCompactionMarker,
  describePlanCandidates,
  readExisting,
  resolveProjectRoot,
  storageKey,
} from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";
import {
  CLOSE_STATUS,
  PLAN_DISCUSSION_STATUS,
  locateStatus,
} from "./status.ts";

export const NO_FILES_CREATED = "Stopped without creating any task files.";

/** `/plan-start --force` resets a task in any status to a fresh round. */
export const FORCE_START_FLAG = "--force";

/**
 * Written into the plan's `> Review baseline:` line when git cannot resolve a
 * commit at task start; the review prompts read it as the empty tree.
 */
export const MISSING_BASELINE = "unavailable";

const INITIAL_STATUS = PLAN_DISCUSSION_STATUS;

/** Validate that the resolved target still sits inside the project's plan / memory directories. */
export function assertTargetLayout(projectRoot: string, target: Target): void {
  if (!isInside(target.planAbsolute, path.join(projectRoot, "docs", "plan"))) {
    throw new StopError(
      `The plan path is not inside this project's \`docs/plan/\`: \`${target.planAbsolute}\`. Stopped.`,
    );
  }
  if (
    !isInside(target.memoryAbsolute, path.join(projectRoot, "docs", "memory"))
  ) {
    throw new StopError(
      `The memory path is not inside this project's \`docs/memory/\`: \`${target.memoryAbsolute}\`. Stopped.`,
    );
  }
}

/** Exclusive write; when it already exists the caller has treated it as read-only, so a write race (EEXIST) errors without overwriting. */
async function createExclusive(
  absolute: string,
  content: string,
  label: string,
): Promise<void> {
  try {
    await mkdir(path.dirname(absolute), { recursive: true });
  } catch (error) {
    throw new StopError(
      `Cannot create the directory for ${label}: \`${path.dirname(absolute)}\` (${describeFsError(
        error,
        "creating the directory",
      )}). Stopped.`,
    );
  }

  try {
    await writeFile(absolute, content, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (isErrno(error, "EEXIST")) {
      throw new StopError(
        `${label} was created concurrently before the write: \`${absolute}\`. Stopped without overwriting; retry or inspect that file.`,
      );
    }
    throw new StopError(
      `Failed to create ${label}: \`${absolute}\` (${describeFsError(
        error,
        "writing the file",
      )}). Stopped.`,
    );
  }
}

/** When memory fails, if the plan was created by this run, add the created state so the user does not think nothing happened. */
function annotateMemoryFailure(
  error: unknown,
  target: Target,
  planCreated: boolean,
): unknown {
  if (!planCreated || !(error instanceof StopError)) return error;
  return new StopError(
    `Created the plan: \`${target.planAbsolute}\`; handling memory failed: \`${target.memoryAbsolute}\`.\n${error.message}`,
  );
}

type Templates = {
  plan: string;
  memory: string;
};

/** Read both templates before any task file is created or overwritten. */
async function readTemplates(): Promise<Templates> {
  const templateDirectory = path.join(
    pluginDirectory(NO_FILES_CREATED),
    "templates",
  );
  const plan = await readPluginFile(
    path.join(templateDirectory, "plan.md"),
    "templates/plan.md",
    "template",
    NO_FILES_CREATED,
  );
  const memory = await readPluginFile(
    path.join(templateDirectory, "memory.md"),
    "templates/memory.md",
    "template",
    NO_FILES_CREATED,
  );
  return { plan, memory };
}

/** The commit the review starts from: `HEAD` when git resolves it, otherwise the missing marker. */
async function resolveBaseline(projectRoot: string): Promise<string> {
  return (await readHeadCommit(projectRoot)) ?? MISSING_BASELINE;
}

async function ensureDocuments(
  projectRoot: string,
  target: Target,
  templates: Templates,
): Promise<void> {
  // Check the plan first: an existing plan is read-only, and its status line must be readable.
  const existingPlan = await readExisting(target.planAbsolute, "plan");
  let planCreated = false;

  if (existingPlan === undefined) {
    const planContent = fillSkeleton(templates.plan, {
      task: target.task,
      status: INITIAL_STATUS,
      baseline: await resolveBaseline(projectRoot),
    });
    // A new plan must also produce a readable status line from the template; it need not equal the initial status.
    const createdStatus = locateStatus(planContent)?.status;
    if (createdStatus === undefined || createdStatus.length === 0) {
      throw new StopError(
        "templates/plan.md has no readable `> Workflow status` line. Stopped without creating any task files.",
      );
    }
    await createExclusive(target.planAbsolute, planContent, "plan");
    planCreated = true;
  } else {
    const status = locateStatus(existingPlan)?.status;
    if (status === undefined) {
      throw new StopError(
        `The plan is missing its \`> Workflow status\` line: \`${target.planAbsolute}\`. Stopped; add the line and run again.`,
      );
    }
    if (status.length === 0) {
      throw new StopError(
        `The plan's \`> Workflow status\` value is empty: \`${target.planAbsolute}\`. Stopped; write the current status and run again.`,
      );
    }
  }

  // Check memory separately; an existing one is read-only.
  let existingMemory: string | undefined;
  try {
    existingMemory = await readExisting(target.memoryAbsolute, "memory");
  } catch (error) {
    throw annotateMemoryFailure(error, target, planCreated);
  }

  if (existingMemory === undefined) {
    try {
      const memoryContent = fillSkeleton(templates.memory, {
        task: target.task,
      });
      await createExclusive(target.memoryAbsolute, memoryContent, "memory");
    } catch (error) {
      throw annotateMemoryFailure(error, target, planCreated);
    }
  }
}

/**
 * Reset branch: `--force`, or an existing plan at `Knowledge captured`. Both
 * files are overwritten with fresh templates; the target plan may be missing.
 * Templates are validated before any write; the previous round is overwritten
 * even when git cannot recover it, so the caller does not need a commit first.
 */
async function resetDocuments(
  projectRoot: string,
  target: Target,
  templates: Templates,
): Promise<void> {
  const planContent = fillSkeleton(templates.plan, {
    task: target.task,
    status: INITIAL_STATUS,
    baseline: await resolveBaseline(projectRoot),
  });
  const createdStatus = locateStatus(planContent)?.status;
  if (createdStatus === undefined || createdStatus.length === 0) {
    throw new StopError(
      "templates/plan.md has no readable `> Workflow status` line. Stopped without overwriting any files.",
    );
  }
  const memoryContent = fillSkeleton(templates.memory, {
    task: target.task,
  });

  for (const absolute of [target.planAbsolute, target.memoryAbsolute]) {
    try {
      await mkdir(path.dirname(absolute), { recursive: true });
    } catch (error) {
      throw new StopError(
        `Cannot create the directory for the reset files: \`${path.dirname(
          absolute,
        )}\` (${describeFsError(error, "creating the directory")}). Stopped.`,
      );
    }
  }

  for (const [absolute, content] of [
    [target.planAbsolute, planContent],
    [target.memoryAbsolute, memoryContent],
  ] as const) {
    try {
      await writeFile(absolute, content, { encoding: "utf8" });
    } catch (error) {
      throw new StopError(
        `Failed to reset the task files: \`${absolute}\` (${describeFsError(
          error,
          "writing the file",
        )}). Stopped.`,
      );
    }
  }
}

/** Restore the task from the activation marker; any shape or path mismatch returns undefined (marker discarded). */
export function targetFromMarker(
  projectRoot: string,
  active: unknown,
): Target | undefined {
  if (typeof active !== "object" || active === null) return undefined;
  const record = active as {
    task?: unknown;
    plan?: unknown;
    memory?: unknown;
  };

  const task = record.task;
  if (typeof task !== "string" || !TASK_ID_PATTERN.test(task)) {
    return undefined;
  }
  if (
    typeof record.plan !== "string" ||
    !isAbsolutePath(record.plan) ||
    typeof record.memory !== "string" ||
    !isAbsolutePath(record.memory)
  ) {
    return undefined;
  }

  const planAbsolute = path.resolve(
    projectRoot,
    "docs",
    "plan",
    `${task}.md`,
  );
  const memoryAbsolute = path.resolve(
    projectRoot,
    "docs",
    "memory",
    `${task}.md`,
  );

  if (!equalsPath(path.resolve(record.plan), planAbsolute)) return undefined;
  if (!equalsPath(path.resolve(record.memory), memoryAbsolute)) {
    return undefined;
  }

  return { task, planAbsolute, memoryAbsolute };
}

type TaskTarget =
  | { ok: true; target: Target }
  | { ok: false; message: string };

/** Read this session's activation marker; a storage failure stops the command. */
async function readActiveMarker(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<unknown> {
  try {
    return await ctx.storage.get(storageKey(sessionID));
  } catch (error) {
    throw new StopError(
      `Cannot read the activation marker (session ${sessionID}): ${errorMessage(error)}. Stopped.`,
    );
  }
}

/** Take the current task only from `active/<sessionID>`; task arguments are accepted only by `/plan-start`. */
async function resolveTaskTarget(
  ctx: Plugin.Context,
  sessionID: string,
  projectRoot: string,
): Promise<TaskTarget> {
  const active = await readActiveMarker(ctx, sessionID);
  const target = targetFromMarker(projectRoot, active);
  if (target === undefined) {
    const candidates = await describePlanCandidates(projectRoot);
    return {
      ok: false,
      message: [
        "This session has no active task. Run `/plan-start <task>` to activate a task, then run this command again.",
        "",
        candidates,
      ].join("\n"),
    };
  }

  return { ok: true, target };
}

/** Resolve and validate the current session's task; the shared first step of every gate command and `/plan-close`. */
export async function resolveTaskContext(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<{ projectRoot: string; target: Target }> {
  const projectRoot = await resolveProjectRoot(ctx, input.sessionID);
  const resolved = await resolveTaskTarget(
    ctx,
    input.sessionID,
    projectRoot,
  );
  if (!resolved.ok) throw new StopError(resolved.message);

  const { target } = resolved;
  assertTargetLayout(projectRoot, target);
  return { projectRoot, target };
}

/** Read the plan content; stop when it is missing or unreadable. */
export async function readPlanOrStop(absolute: string): Promise<string> {
  const content = await readExisting(absolute, "plan");
  if (content === undefined) {
    throw new StopError(
      `Plan not found: \`${absolute}\`. Stopped without writing or deleting any files.`,
    );
  }
  return content;
}

/** The task name to start: the explicit argument, or the active task's name when there is no argument. */
async function resolveStartName(
  ctx: Plugin.Context,
  projectRoot: string,
  sessionID: string,
  text: string,
): Promise<string> {
  const raw = text.trim();
  if (raw.length > 0) return raw;

  const activeTarget = targetFromMarker(
    projectRoot,
    await readActiveMarker(ctx, sessionID),
  );
  if (activeTarget !== undefined) return activeTarget.task;

  const candidates = await describePlanCandidates(projectRoot);
  throw new StopError(
    [
      "No task specified. Pass a task name or plan path, for example `/plan-start my-task`.",
      "",
      candidates,
    ].join("\n"),
  );
}

type StartArguments =
  | { ok: true; force: boolean; task: string }
  | { ok: false; reason: string };

/**
 * `/plan-start` takes at most one task name or plan path plus a standalone
 * `--force`; repeats of `--force` count once, and any other switch or extra
 * text fails before a task file is touched. A task named `--force` is still
 * reachable through its plan path, because only whole `--` tokens are switches.
 */
function parseStartArguments(raw: string): StartArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let force = false;
  let task = "";

  for (const token of tokens) {
    if (token === FORCE_START_FLAG) {
      force = true;
      continue;
    }
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `Unknown argument \`${token}\`; \`/plan-start\` only supports \`${FORCE_START_FLAG}\`. Stopped without writing any files.`,
      };
    }
    if (task.length > 0) {
      return {
        ok: false,
        reason: `\`/plan-start\` accepts one task name or plan path; received extra text \`${token}\` after \`${task}\`. Stopped without writing any files.`,
      };
    }
    task = token;
  }

  return { ok: true, force, task };
}

/** Parse the task name into a target; an invalid argument stops with the plan candidates. */
async function parseStartTarget(
  projectRoot: string,
  raw: string,
): Promise<Target> {
  const parsed = parseTarget(projectRoot, raw);
  if (parsed.ok) return parsed.target;

  const candidates = await describePlanCandidates(projectRoot);
  throw new StopError(
    [
      `Cannot parse the task argument \`${raw}\`: ${parsed.reason}.`,
      "",
      candidates,
    ].join("\n"),
  );
}

type StartInputs = {
  handoffTemplate: string;
  templates: Templates;
};

/** Validate the conventions, handoff prompt and both templates before any task file is written. */
async function readStartInputs(): Promise<StartInputs> {
  await readConventions(NO_FILES_CREATED);
  const handoffTemplate = await readPrompt(
    "plan-start.md",
    "prompt",
    NO_FILES_CREATED,
  );
  const templates = await readTemplates();
  return { handoffTemplate, templates };
}

/** A plan already at `Knowledge captured` starts a new round: its files are reset instead of loaded. */
async function isCapturedRound(target: Target): Promise<boolean> {
  const plan = await readExisting(target.planAbsolute, "plan");
  return plan !== undefined && locateStatus(plan)?.status === CLOSE_STATUS;
}

/** Pin the task to the session before handing off. */
async function activateTask(
  ctx: Plugin.Context,
  sessionID: string,
  target: Target,
): Promise<void> {
  await ctx.storage.set(storageKey(sessionID), {
    task: target.task,
    plan: target.planAbsolute,
    memory: target.memoryAbsolute,
  });
}

function buildHandoff(
  sessionID: string,
  target: Target,
  handoffTemplate: string,
): {
  sessionID: string;
  text: string;
  description: string;
  resume: true;
} {
  return {
    sessionID,
    text: fillPrompt(handoffTemplate, {
      plan: target.planAbsolute,
      memory: target.memoryAbsolute,
    }),
    description: summarizePrompt(handoffTemplate),
    resume: true,
  };
}

/** Reset handoff: queue compaction first; if the handoff fails, clear its marker and report the half-done reset. */
async function handOffNewRound(
  ctx: Plugin.Context,
  sessionID: string,
  task: string,
  handoff: ReturnType<typeof buildHandoff>,
): Promise<void> {
  await compactBeforeHandoff(ctx, sessionID, task, "plan-start");
  try {
    await ctx.session.synthetic({
      ...handoff,
      delivery: "queue",
    });
  } catch (error) {
    await clearCompactionMarker(ctx, sessionID);
    throw new StopError(
      `The task files were reset to a new round, but the handoff was not sent (${errorMessage(
        error,
      )}). Stopped; rerun \`/plan-start\` to resend.`,
    );
  }
}

/**
 * `/plan-start`: prepare the task files and hand off.
 *
 * Only runs in the current session: resolve the project root and arguments
 * (an optional `--force` plus one task name or plan path, falling back to the
 * active task when no task is given), validate the templates and prompts, then
 * either load an existing round read-only, create missing files, or reset to a
 * fresh round when `--force` is set or the task is `Knowledge captured`. A
 * reset compacts the session before the handoff; every other path keeps the
 * caller's delivery and never compacts.
 */
export async function startTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const { sessionID } = input;
  const projectRoot = await resolveProjectRoot(ctx, sessionID);
  const parsed = parseStartArguments(input.prompt.text);
  if (!parsed.ok) {
    const candidates = await describePlanCandidates(projectRoot);
    throw new StopError([parsed.reason, "", candidates].join("\n"));
  }
  const raw = await resolveStartName(
    ctx,
    projectRoot,
    sessionID,
    parsed.task,
  );
  const target = await parseStartTarget(projectRoot, raw);
  const { handoffTemplate, templates } = await readStartInputs();

  const reset = parsed.force || (await isCapturedRound(target));
  if (reset) {
    await resetDocuments(projectRoot, target, templates);
  } else {
    await ensureDocuments(projectRoot, target, templates);
  }

  await activateTask(ctx, sessionID, target);

  const handoff = buildHandoff(sessionID, target, handoffTemplate);
  if (!reset) {
    await ctx.session.synthetic({
      ...handoff,
      delivery: input.delivery,
    });
    return;
  }

  // A reset starts a new round: compact first, then hand off, mirroring the other transitions.
  await handOffNewRound(ctx, sessionID, target.task, handoff);
}
