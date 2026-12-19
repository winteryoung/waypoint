/**
 * Write gate before implementation: while the workflow is still discussing or
 * reviewing the plan, the main session may write only the active task's plan and
 * memory and the project backlog (`docs/backlog.md`) inside its workspace. Every
 * other `write` / `edit` / `patch` call that
 * targets a path inside the workspace is rejected for that call alone, so a
 * documentation task cannot slip past `/code` either; paths outside the workspace
 * are not gated.
 *
 * Only the session that owns an activation marker is gated; a subagent has no
 * marker and keeps its write access. Every read failure (marker, session root,
 * plan, status) fails open: the gate never blocks a call it cannot judge.
 */

import type { Plugin } from "@opencode/plugin";
import path from "node:path";
import { PLUGIN_ID } from "../lib/errors.ts";
import { equalsPath, isAbsolutePath, isInside } from "../lib/paths.ts";
import { readExisting, resolveProjectRoot, storageKey } from "./session.ts";
import {
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
  locateStatus,
} from "../workflow/status.ts";
import { targetFromMarker } from "../workflow/tasks.ts";

/** Statuses in which the write gate applies: everything before `/code` writes `Implementing`. */
export const GATED_STATUSES: readonly string[] = [
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
];

const FILE_PATH_TOOLS = new Set(["write", "edit"]);
const PATCH_TOOL = "patch";
const BACKLOG_RELATIVE_PATH = path.join("docs", "backlog.md");

/** Patch hunk headers that name a file; a `*** Move to:` line names the destination too. */
const PATCH_HEADERS = [
  "*** Add File: ",
  "*** Update File: ",
  "*** Delete File: ",
  "*** Move to: ",
];

function recordFrom(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** The patch body is the first string field that looks like a patch; older and newer hosts name it differently. */
function patchTextFrom(input: unknown): string | undefined {
  const record = recordFrom(input);
  if (record === undefined) return undefined;

  for (const key of ["patchText", "patch", "input", "text"]) {
    const value = nonEmptyString(record[key]);
    if (value !== undefined && looksLikePatch(value)) return value;
  }
  for (const value of Object.values(record)) {
    if (typeof value === "string" && looksLikePatch(value)) return value;
  }
  return undefined;
}

function looksLikePatch(value: string): boolean {
  return (
    value.includes("*** Begin Patch") ||
    PATCH_HEADERS.some((header) => value.includes(header))
  );
}

/** Every path named by a patch body; added content lines start with `+` and never match a header. */
export function patchTargetPaths(patchText: string): string[] {
  const paths: string[] = [];
  for (const line of patchText.split(/\r?\n/)) {
    const header = line.trim();
    for (const prefix of PATCH_HEADERS) {
      if (!header.startsWith(prefix)) continue;
      const value = header.slice(prefix.length).trim();
      if (value.length > 0) paths.push(value);
      break;
    }
  }
  return paths;
}

/** The effective name may be namespaced by the host (`opencode.tool.write`); compare the last segment. */
function baseToolName(tool: string): string {
  const lastDot = tool.lastIndexOf(".");
  return lastDot === -1 ? tool : tool.slice(lastDot + 1);
}

/**
 * Paths the call would create, change or delete; an empty list means "nothing to
 * judge, allow". Unknown tools and shapes are not gated.
 */
export function writeTargetPaths(tool: string, input: unknown): string[] {
  const base = baseToolName(tool);
  if (FILE_PATH_TOOLS.has(base)) {
    const record = recordFrom(input);
    if (record === undefined) return [];
    const filePath =
      nonEmptyString(record.filePath) ?? nonEmptyString(record.path);
    return filePath === undefined ? [] : [filePath];
  }

  if (base === PATCH_TOOL) {
    const patchText = patchTextFrom(input);
    return patchText === undefined ? [] : patchTargetPaths(patchText);
  }

  return [];
}

/** Resolve a tool path against the project root; the host may pass either an absolute or a relative path. */
function resolveTargetPath(projectRoot: string, raw: string): string {
  return isAbsolutePath(raw)
    ? path.resolve(raw)
    : path.resolve(projectRoot, raw);
}

function formatPath(projectRoot: string, absolute: string): string {
  const relative = path.relative(projectRoot, absolute);
  return `\`${relative.length > 0 ? relative : absolute}\``;
}

function blockedMessage(
  status: string,
  projectRoot: string,
  blocked: readonly string[],
): string {
  const listed = blocked.map((absolute) => formatPath(projectRoot, absolute));
  return [
    `The workflow status is \`${status}\`; before implementation only this task's plan and memory and \`${BACKLOG_RELATIVE_PATH.replaceAll("\\", "/")}\` may be written inside this workspace.`,
    `Blocked path${blocked.length === 1 ? "" : "s"}: ${listed.join(", ")}.`,
    "Any file creation or modification counts as implementation, including documentation, README, configuration, prompts, scripts and data.",
    "Temporary research files may be written outside the workspace, or produced by a shell command.",
    "To start implementation, finish the plan flow and run `/code`.",
    "This call alone was rejected and the session continues; report the current status and `/code` to the user and do not retry this write another way.",
  ].join(" ");
}

/**
 * `tool.execute.before` hook: reject a main-session write outside the active
 * task's plan and memory and the project backlog while the status is still
 * before implementation.
 * A rejection fails only the current call; every read failure allows it.
 */
export async function registerWriteGate(ctx: Plugin.Context): Promise<void> {
  await ctx.tool.hook("execute.before", async (event) => {
    const rawPaths = writeTargetPaths(event.tool, event.input);
    if (rawPaths.length === 0) return;

    let active: unknown;
    try {
      active = await ctx.storage.get(storageKey(event.sessionID));
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] write gate skipped, allowing the call (session ${event.sessionID}):`,
        error,
      );
      return;
    }
    // A subagent has no marker of its own; only the main session is gated.
    if (active === undefined || active === null) return;

    let projectRoot: string;
    try {
      projectRoot = await resolveProjectRoot(ctx, event.sessionID);
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] write gate skipped, allowing the call (session ${event.sessionID}):`,
        error,
      );
      return;
    }

    const target = targetFromMarker(projectRoot, active);
    if (target === undefined) return;

    let planText: string | undefined;
    try {
      planText = await readExisting(target.planAbsolute, "plan");
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] write gate skipped, allowing the call (session ${event.sessionID}):`,
        error,
      );
      return;
    }
    if (planText === undefined) return;

    const status = locateStatus(planText)?.status;
    if (status === undefined || status.length === 0) return;
    if (!GATED_STATUSES.includes(status)) return;

    const absolutePaths = rawPaths.map((raw) =>
      resolveTargetPath(projectRoot, raw),
    );
    // Only workspace paths are gated; a write outside the workspace belongs to
    // another project or to the user's own notes and is not this task's business.
    const backlogAbsolute = path.resolve(projectRoot, BACKLOG_RELATIVE_PATH);
    const blocked = absolutePaths.filter(
      (absolute) =>
        isInside(absolute, projectRoot) &&
        !equalsPath(absolute, target.planAbsolute) &&
        !equalsPath(absolute, target.memoryAbsolute) &&
        !equalsPath(absolute, backlogAbsolute),
    );
    if (blocked.length === 0) return;

    throw new Error(blockedMessage(status, projectRoot, blocked));
  });
}
