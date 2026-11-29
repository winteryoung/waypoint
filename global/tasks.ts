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
import { StopError, describeFsError, errorMessage, isErrno } from "./errors.ts";
import {
  TASK_ID_PATTERN,
  equalsPath,
  isAbsolutePath,
  isInside,
  parseTarget,
} from "./paths.ts";
import type { Target } from "./paths.ts";
import {
  fillPrompt,
  fillSkeleton,
  pluginDirectory,
  readConventions,
  readPluginFile,
  readPrompt,
  summarizePrompt,
} from "./plugin-files.ts";
import {
  describePlanCandidates,
  readExisting,
  resolveProjectRoot,
  storageKey,
} from "./session.ts";
import type { CommandInput } from "./session.ts";
import { PLAN_DISCUSSION_STATUS, locateStatus } from "./status.ts";

export const NO_FILES_CREATED = "Stopped without creating any task files.";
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

async function ensureDocuments(target: Target): Promise<void> {
  // Read both templates first: if either is missing or unreadable, stop before creating any task file.
  const templateDirectory = path.join(
    pluginDirectory(NO_FILES_CREATED),
    "templates",
  );
  const planTemplate = await readPluginFile(
    path.join(templateDirectory, "plan.md"),
    "templates/plan.md",
    "template",
    NO_FILES_CREATED,
  );
  const memoryTemplate = await readPluginFile(
    path.join(templateDirectory, "memory.md"),
    "templates/memory.md",
    "template",
    NO_FILES_CREATED,
  );

  const planContent = fillSkeleton(planTemplate, {
    task: target.task,
    status: INITIAL_STATUS,
  });

  // Check the plan first: an existing plan is read-only, and its status line must be readable.
  const existingPlan = await readExisting(target.planAbsolute, "plan");
  let planCreated = false;

  if (existingPlan === undefined) {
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
      const memoryContent = fillSkeleton(memoryTemplate, {
        task: target.task,
      });
      await createExclusive(target.memoryAbsolute, memoryContent, "memory");
    } catch (error) {
      throw annotateMemoryFailure(error, target, planCreated);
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

/** Take the current task only from `active/<sessionID>`; task arguments are accepted only by `/plan-start`. */
async function resolveTaskTarget(
  ctx: Plugin.Context,
  sessionID: string,
  projectRoot: string,
): Promise<TaskTarget> {
  let active: unknown;
  try {
    active = await ctx.storage.get(storageKey(sessionID));
  } catch (error) {
    throw new StopError(
      `Cannot read the activation marker (session ${sessionID}): ${errorMessage(error)}. Stopped.`,
    );
  }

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

/**
 * `/plan-start`: prepare the task files and hand off.
 *
 * Only runs in the current session: resolve the project root and task argument,
 * create the missing plan / memory, write the activation marker, then use a
 * synthetic message to make the current session actually read both files.
 */
export async function startTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const { sessionID } = input;
  const projectRoot = await resolveProjectRoot(ctx, sessionID);
  const raw = input.prompt.text.trim();

  if (raw.length === 0) {
    const candidates = await describePlanCandidates(projectRoot);
    throw new StopError(
      [
        "No task specified. Pass a task name or plan path, for example `/plan-start my-task`.",
        "",
        candidates,
      ].join("\n"),
    );
  }

  const parsed = parseTarget(projectRoot, raw);
  if (!parsed.ok) {
    const candidates = await describePlanCandidates(projectRoot);
    throw new StopError(
      [
        `Cannot parse the task argument \`${raw}\`: ${parsed.reason}.`,
        "",
        candidates,
      ].join("\n"),
    );
  }

  const { target } = parsed;

  // Validate the conventions and the handoff prompt before creating any task file; if unreadable, stop without writing the activation marker.
  await readConventions(NO_FILES_CREATED);
  const handoffTemplate = await readPrompt(
    "plan-start.md",
    "prompt",
    NO_FILES_CREATED,
  );

  await ensureDocuments(target);

  await ctx.storage.set(storageKey(sessionID), {
    task: target.task,
    plan: target.planAbsolute,
    memory: target.memoryAbsolute,
  });

  // synthetic: the full text reaches the model; the UI only shows the first-line summary.
  await ctx.session.synthetic({
    sessionID,
    text: fillPrompt(handoffTemplate, {
      plan: target.planAbsolute,
      memory: target.memoryAbsolute,
    }),
    description: summarizePrompt(handoffTemplate),
    resume: true,
    delivery: input.delivery,
  });
}
