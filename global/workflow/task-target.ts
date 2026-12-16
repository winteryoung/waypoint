/**
 * Active task resolution: restore and validate the task from the activation
 * marker, resolve the current session's task context, and read the plan.
 */

import type { Plugin } from "@opencode/plugin";
import path from "node:path";
import { StopError, errorMessage } from "../lib/errors.ts";
import {
  TASK_ID_PATTERN,
  equalsPath,
  isAbsolutePath,
  isInside,
} from "../lib/paths.ts";
import type { Target } from "../lib/paths.ts";
import {
  describePlanCandidates,
  readExisting,
  resolveProjectRoot,
  storageKey,
} from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";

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
export async function readActiveMarker(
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
