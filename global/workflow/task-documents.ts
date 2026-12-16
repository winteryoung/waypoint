/**
 * Task document preparation for `/plan-start`: templates, baseline resolution,
 * creation of missing plan / memory files, and the reset branch.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { StopError, describeFsError, isErrno } from "../lib/errors.ts";
import { readHeadCommit } from "../lib/git.ts";
import type { Target } from "../lib/paths.ts";
import { fillSkeleton, readPluginFile } from "../lib/plugin-files.ts";
import { pluginDirectory } from "../plugin-root.ts";
import { readExisting } from "../host/session.ts";
import { PLAN_DISCUSSION_STATUS, locateStatus } from "./status.ts";

export const NO_FILES_CREATED = "Stopped without creating any task files.";

/**
 * Written into the plan's `> Review baseline:` line when git cannot resolve a
 * commit at task start; the review prompts read it as the empty tree.
 */
export const MISSING_BASELINE = "unavailable";

const INITIAL_STATUS = PLAN_DISCUSSION_STATUS;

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

export type Templates = {
  plan: string;
  memory: string;
};

/** Read both templates before any task file is created or overwritten. */
export async function readTemplates(): Promise<Templates> {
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

export async function ensureDocuments(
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
export async function resetDocuments(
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
