/**
 * Shared session and command capabilities: command types, activation/compaction
 * markers, project-root resolution, file reads, the message tool name (shared by
 * registration and per-session hiding), and forwarding to the parent session.
 *
 * Depends on `errors` and `paths`; tasks, commands and hooks only reference this
 * module in one direction.
 */

import type { Plugin } from "@opencode/plugin";
import { lstat, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { PLUGIN_ID, StopError, describeFsError, errorMessage, isErrno } from "../lib/errors.ts";
import { TASK_ID_PATTERN, isAbsolutePath } from "../lib/paths.ts";

export const STORAGE_PREFIX = "active/";
export const COMPACTION_PREFIX = "compaction/";
export const AUTO_FAST_PREFIX = "auto-fast/";
export const CONTEXT_CHECKPOINT_PREFIX = "checkpoint/";
/** The tool name is used both for registration and for per-session visibility control. */
export const MESSAGE_TOOL_NAME = "waypoint_message";
/**
 * Compaction is a one-shot action: the marker only distinguishes "compaction
 * queued by waypoint before a handoff" from a user's manual `/compact`. A command
 * puts compaction in the inbox and returns; the hook runs in another callback, and
 * the two only share storage. A marker left over after a process restart has no
 * matching compaction and is treated as absent once expired.
 */
const COMPACTION_MARKER_TTL_MS = 2 * 60 * 1000;

export type SyntheticInput = Parameters<Plugin.Context["session"]["synthetic"]>[0];

export type CommandInput = {
  readonly sessionID: string;
  readonly prompt: { readonly text: string };
  readonly delivery: SyntheticInput["delivery"];
};

export type WaypointCommand = {
  readonly name: string;
  readonly description: string;
  readonly execute: (input: CommandInput) => Promise<void>;
};

export function storageKey(sessionID: string): string {
  return `${STORAGE_PREFIX}${sessionID}`;
}

/** Compaction and activation markers are named separately: their lifetimes and failure handling differ. */
export function compactionKey(sessionID: string): string {
  return `${COMPACTION_PREFIX}${sessionID}`;
}

/**
 * The auto fast review marker is named after the main session and only lives
 * from "`/code --auto-fast-review` handed off" to "the `ok` of `auto-review.result`
 * arrived"; a failure, the next `/code`, and session deletion all clear it.
 */
export function autoFastKey(sessionID: string): string {
  return `${AUTO_FAST_PREFIX}${sessionID}`;
}

/**
 * The context checkpoint marker stores which context segment (the latest
 * compaction's id, or `""` when none) has already been reported, so a segment is
 * reported once and a compaction re-arms the next one.
 */
export function contextCheckpointKey(sessionID: string): string {
  return `${CONTEXT_CHECKPOINT_PREFIX}${sessionID}`;
}

export type ContextCheckpointMarker = {
  segment: string;
};

export function contextCheckpointMarkerFrom(
  value: unknown,
): ContextCheckpointMarker | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const segment = (value as { segment?: unknown }).segment;
  if (typeof segment !== "string") return undefined;
  return { segment };
}

/** Cleanup failures are only logged: a leftover marker is reclaimed on the next session deletion. */
export async function clearContextCheckpointMarker(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<void> {
  try {
    await ctx.storage.remove(contextCheckpointKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to clear the context checkpoint marker (session ${sessionID}):`,
      error,
    );
  }
}

export type AutoFastMarker = {
  task: string;
};

export function autoFastMarkerFrom(value: unknown): AutoFastMarker | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const task = (value as { task?: unknown }).task;
  if (typeof task !== "string" || !TASK_ID_PATTERN.test(task)) return undefined;
  return { task };
}

/** Cleanup failures are only logged: a leftover marker is reclaimed at the latest on session deletion. */
export async function clearAutoFastMarker(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<void> {
  try {
    await ctx.storage.remove(autoFastKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to clear the auto fast review marker (session ${sessionID}):`,
      error,
    );
  }
}

/**
 * Read and consume the auto fast review marker, returning whether it points at
 * the current task. It is cleared either way; a read failure is treated as "no
 * marker" so the caller falls back to the full review.
 */
export async function consumeAutoFastMarker(
  ctx: Plugin.Context,
  sessionID: string,
  task: string,
): Promise<boolean> {
  let matched = false;
  try {
    const stored = await ctx.storage.get(autoFastKey(sessionID));
    const marker = autoFastMarkerFrom(stored);
    matched = marker !== undefined && marker.task === task;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the auto fast review marker, using the full review (session ${sessionID}):`,
      error,
    );
  } finally {
    await clearAutoFastMarker(ctx, sessionID);
  }
  return matched;
}

export type CompactionMarker = {
  task: string;
  command: string;
  createdAt: number;
};

export function compactionMarkerFrom(
  value: unknown,
): CompactionMarker | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as {
    task?: unknown;
    command?: unknown;
    createdAt?: unknown;
  };
  const { task, command, createdAt } = record;
  if (
    typeof task !== "string" ||
    !TASK_ID_PATTERN.test(task) ||
    typeof command !== "string" ||
    command.length === 0 ||
    typeof createdAt !== "number" ||
    !Number.isFinite(createdAt)
  ) {
    return undefined;
  }
  return { task, command, createdAt };
}

/** A clock rollback or a process restart both make the old marker stale; fall back to the default summary. */
export function isFreshMarker(marker: CompactionMarker, now: number): boolean {
  const age = now - marker.createdAt;
  return age >= 0 && age <= COMPACTION_MARKER_TTL_MS;
}

/** Cleanup failures are only logged: a leftover marker is eventually reclaimed by the compaction event or expiry. */
export async function clearCompactionMarker(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<void> {
  try {
    await ctx.storage.remove(compactionKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to clear the compaction marker (session ${sessionID}):`,
      error,
    );
  }
}

/**
 * Whether the session already holds at least one message; undefined when that
 * cannot be read. An empty session has nothing to compact, and asking the host
 * to compact it only records a `compaction.unavailable` failure.
 */
async function sessionHasMessages(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<boolean | undefined> {
  try {
    const messages = await ctx.session.context({ sessionID });
    if (!Array.isArray(messages)) return undefined;
    return messages.length > 0;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the session's messages; queueing compaction anyway (session ${sessionID}):`,
      error,
    );
    return undefined;
  }
}

/** How a handoff compaction ended: queued, skipped because the session is empty, or failed. */
export type CompactionOutcome = "queued" | "empty" | "failed";

/**
 * Compact the main session history before a handoff. Both compaction and handoff
 * are fixed to `queue`, and the caller guarantees compaction is queued first.
 *
 * A session with no messages yet is skipped before anything is written or
 * queued: there is nothing to compact, and the host would only fail the request.
 *
 * No failure blocks the handoff: if the marker cannot be written, fall back to the
 * default summary; if `compact` is not queued, clear the marker and keep handing
 * off, so a leftover marker does not give the next manual compaction a fixed summary.
 * Returns the outcome, so `/fast-compact`, which has nothing to hand off, can
 * report a real failure instead of silently doing nothing.
 */
export async function compactBeforeHandoff(
  ctx: Plugin.Context,
  sessionID: string,
  task: string,
  command: string,
): Promise<CompactionOutcome> {
  if ((await sessionHasMessages(ctx, sessionID)) === false) return "empty";

  try {
    await ctx.storage.set(compactionKey(sessionID), {
      task,
      command,
      createdAt: Date.now(),
    });
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to write the compaction marker; this compaction will use the default summary (session ${sessionID}):`,
      error,
    );
  }

  try {
    await ctx.session.compact({ sessionID, delivery: "queue" });
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to queue compaction before the handoff; continuing the handoff (session ${sessionID}):`,
      error,
    );
    await clearCompactionMarker(ctx, sessionID);
    return "failed";
  }
  return "queued";
}

export async function resolveProjectRoot(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<string> {
  let session: { location?: { directory?: unknown } } | undefined;
  try {
    session = await ctx.session.get({ sessionID });
  } catch (error) {
    throw new StopError(
      `Cannot read the current session (session.get failed): ${errorMessage(error)}`,
    );
  }

  const directory = session?.location?.directory;
  if (typeof directory !== "string" || directory.trim().length === 0) {
    throw new StopError(
      "Cannot resolve the project root from the current session (session.location.directory is missing). Stopped without writing any files.",
    );
  }

  if (!isAbsolutePath(directory)) {
    throw new StopError(
      `The current session's project root is not an absolute path: \`${directory}\`. Stopped without writing any files; the server cwd is not used as a fallback.`,
    );
  }

  const projectRoot = path.resolve(directory);
  try {
    const info = await stat(projectRoot);
    if (!info.isDirectory()) {
      throw new StopError(
        `The resolved project root is not a directory: \`${projectRoot}\`. Stopped without writing any files.`,
      );
    }
  } catch (error) {
    if (error instanceof StopError) throw error;
    throw new StopError(
      `Cannot access the resolved project root: \`${projectRoot}\` (${describeFsError(
        error,
        "reading the project root",
      )}). Stopped without writing any files.`,
    );
  }

  return projectRoot;
}

/** Read the caller's parent session; when there is none this is a tool error. */
export async function callerParentID(
  ctx: Plugin.Context,
  callerSessionID: string,
): Promise<string> {
  let session: { parentID?: unknown } | undefined;
  try {
    session = await ctx.session.get({ sessionID: callerSessionID });
  } catch (error) {
    throw new Error(
      `Cannot read the caller session (session.get failed): ${errorMessage(error)}`,
    );
  }

  const parentID = session?.parentID;
  if (typeof parentID !== "string" || parentID.length === 0) {
    throw new Error(
      "The current session has no parent session; waypoint_message cannot locate the main session.",
    );
  }
  return parentID;
}

function renderParentMessage(
  from: string,
  topic: string,
  payload: unknown,
): string {
  const body =
    payload === undefined
      ? "(none)"
      : (JSON.stringify(payload, null, 2) ?? String(payload));
  return [
    "waypoint_message from a subagent session:",
    "",
    `- from: ${from}`,
    `- topic: ${topic}`,
    "",
    "payload:",
    "```json",
    body,
    "```",
  ].join("\n");
}

/** Forward the envelope to the parent session; the envelope and the child session id are passed through verbatim. */
export async function forwardToParent(
  ctx: Plugin.Context,
  callerSessionID: string,
  topic: string,
  payload: unknown,
): Promise<void> {
  const parentID = await callerParentID(ctx, callerSessionID);
  try {
    await ctx.session.synthetic({
      sessionID: parentID,
      text: renderParentMessage(callerSessionID, topic, payload),
      description: `waypoint_message: ${topic}`,
      resume: true,
      delivery: "queue",
    });
  } catch (error) {
    throw new Error(`Failed to forward to the parent session: ${errorMessage(error)}`);
  }
}

export async function describeCandidates(
  planDirectory: string,
): Promise<string> {
  let entries;
  try {
    entries = await readdir(planDirectory, { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return "`docs/plan/` does not exist.";
    }
    if (isErrno(error, "ENOTDIR")) {
      return "`docs/plan` is not a directory.";
    }
    return `Cannot read \`docs/plan/\`: ${describeFsError(error, "reading the directory")}`;
  }

  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));

  if (files.length === 0) {
    return "No `.md` candidates under `docs/plan/`.";
  }

  return [
    "Candidates under `docs/plan/`:",
    ...files.map((file) => `- \`docs/plan/${file}\``),
  ].join("\n");
}

export async function describePlanCandidates(
  projectRoot: string,
): Promise<string> {
  return describeCandidates(path.join(projectRoot, "docs", "plan"));
}

/** Read an existing file; return undefined when it does not exist. Other errors become a readable StopError. */
export async function readExisting(
  absolute: string,
  label: string,
): Promise<string | undefined> {
  try {
    return await readFile(absolute, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined;
    throw new StopError(
      `Failed to read ${label}: \`${absolute}\` (${describeFsError(
        error,
        "reading the file",
      )}). Stopped without overwriting any files.`,
    );
  }
}

/** Only regular files or missing entries are accepted; directories, symlinks and the like all stop. */
export async function entryKind(
  absolute: string,
  label: string,
): Promise<"file" | "missing"> {
  try {
    const info = await lstat(absolute);
    if (info.isFile()) return "file";
    throw new StopError(`${label} is not a regular file: \`${absolute}\`. Stopped.`);
  } catch (error) {
    if (error instanceof StopError) throw error;
    if (isErrno(error, "ENOENT")) return "missing";
    throw new StopError(
      `Cannot access ${label}: \`${absolute}\` (${describeFsError(
        error,
        "reading the file",
      )}). Stopped.`,
    );
  }
}
