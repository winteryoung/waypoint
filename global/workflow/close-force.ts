/**
 * `--force` close paths: delete task files directly without git checks or
 * commits, and report repeated / partial closes without reading git.
 */

import { repoPath } from "../lib/git.ts";
import {
  failure,
  removeDirectFiles,
  sectionsCleared,
  sectionsNotClearedMessage,
} from "./close-common.ts";
import type { CloseResult } from "./close-common.ts";

/**
 * `--force` deletion: both sections cleared → delete existing plan / memory from
 * disk directly. It reads no git status and makes no commit, so a dirty worktree
 * or untracked / ignored task files never block the close.
 */
export async function deleteTaskFilesForce(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string | undefined,
  planContent: string,
): Promise<CloseResult> {
  const plan = repoPath(root, planAbsolute);
  if (plan === undefined) {
    return failure(
      `The plan is outside the repository: \`${planAbsolute}\`. Stopped without deleting any files.`,
    );
  }
  const entries: Array<{ path: string; absolute: string }> = [
    { path: plan, absolute: planAbsolute },
  ];
  if (memoryAbsolute !== undefined) {
    const memory = repoPath(root, memoryAbsolute);
    if (memory === undefined) {
      return failure(
        `The memory is outside the repository: \`${memoryAbsolute}\`. Stopped without deleting any files.`,
      );
    }
    entries.push({ path: memory, absolute: memoryAbsolute });
  }

  if (!sectionsCleared(planContent)) {
    return failure(sectionsNotClearedMessage());
  }

  const removal = await removeDirectFiles(entries);
  if (!removal.ok) return removal;

  const lines: string[] = [];
  if (removal.removed.length > 0) {
    lines.push(`Deleted: ${removal.removed.map((item) => `\`${item}\``).join(", ")}`);
  }
  if (removal.missing.length > 0) {
    lines.push(`Already missing: ${removal.missing.map((item) => `\`${item}\``).join(", ")}`);
  }
  lines.push(
    "No commit was made: `--force` deletes plan and memory directly without git status checks.",
  );
  return { ok: true, message: lines.join("\n") };
}

/** `--force` repeated close: both files are gone, so report the closed task without reading git. */
export function finishClosedTaskForce(
  planAbsolute: string,
  memoryAbsolute: string,
): CloseResult {
  return {
    ok: true,
    message: [
      "Task already closed:",
      `- plan: \`${planAbsolute}\` (missing)`,
      `- memory: \`${memoryAbsolute}\` (missing)`,
      "",
      "No commit was made: `--force` deletes plan and memory directly without git status checks.",
    ].join("\n"),
  };
}

/** `--force` partial close: the plan is already gone, so delete the remaining memory directly. */
export async function recoverPartialCloseForce(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string,
): Promise<CloseResult> {
  const memory = repoPath(root, memoryAbsolute);
  if (memory === undefined) {
    return failure(
      `The memory is outside the repository: \`${memoryAbsolute}\`. Stopped without deleting any files.`,
    );
  }
  const removal = await removeDirectFiles([
    { path: memory, absolute: memoryAbsolute },
  ]);
  if (!removal.ok) return removal;

  const removedLine =
    removal.removed.length > 0
      ? `Deleted: \`${memory}\``
      : `Already missing: \`${memory}\``;
  return {
    ok: true,
    message: [
      "Recovered close with `--force`:",
      `- plan: \`${planAbsolute}\` (missing)`,
      `- memory: \`${memoryAbsolute}\``,
      removedLine,
      "No commit was made: `--force` deletes plan and memory directly without git status checks.",
    ].join("\n"),
  };
}
