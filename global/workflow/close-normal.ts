/**
 * Normal close paths: delete files through git, finish a repeated close, and
 * recover a partial close whose commit failed.
 */

import {
  checkToplevel,
  git,
  normalizePath,
  readStatus,
  repoPath,
} from "../lib/git.ts";
import {
  canonicalPaths,
  classifyTaskPaths,
  commitDeletes,
  failure,
  removeIgnoredPaths,
  removePaths,
  sectionsCleared,
  sectionsNotClearedMessage,
} from "./close-common.ts";
import type { CloseResult, TaskPathState } from "./close-common.ts";

/**
 * Normal deletion: both sections cleared → worktree clean → each task file classified
 * as tracked / ignored / untracked → tracked files `git rm` + `commit --only`, ignored
 * files removed from disk directly, untracked files stop the close. `planContent` is
 * read by the caller after the status gate passes; this function only checks plain text.
 */
export async function deleteTaskFiles(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string | undefined,
  planContent: string,
): Promise<CloseResult> {
  const topError = await checkToplevel(root);
  if (topError !== undefined) return failure(topError);

  const plan = repoPath(root, planAbsolute);
  if (plan === undefined) {
    return failure(
      `The plan is outside the repository: \`${planAbsolute}\`. Stopped without deleting any files.`,
    );
  }

  let memory: string | undefined;
  if (memoryAbsolute !== undefined) {
    memory = repoPath(root, memoryAbsolute);
    if (memory === undefined) {
      return failure(
        `The memory is outside the repository: \`${memoryAbsolute}\`. Stopped without deleting any files.`,
      );
    }
  }

  if (!sectionsCleared(planContent)) {
    return failure(sectionsNotClearedMessage());
  }

  const status = await readStatus(root);
  if (!status.ok) return status;
  if (status.raw.length > 0) {
    return failure(
      [
        "The worktree is not clean, so task files cannot be deleted. Stopped without deleting any files; commit or handle the changes below and rerun:",
        "",
        status.raw.split("\0").filter((item) => item.length > 0).join("\n"),
      ].join("\n"),
    );
  }

  const paths = memory === undefined ? [plan] : [plan, memory];
  const classified = await classifyTaskPaths(root, paths);
  if (!classified.ok) return classified;

  const untracked = classified.entries.find((entry) => entry.kind === "untracked");
  if (untracked !== undefined) {
    return failure(
      [
        `Task file is not tracked: \`${untracked.path}\`.`,
        "Deleting an untracked file cannot be recovered from git.",
        "Run `git add` and commit that file first, then run `/plan-close`. Stopped without deleting any files.",
      ].join("\n"),
    );
  }

  const trackedPaths = classified.entries
    .filter((entry): entry is Extract<TaskPathState, { kind: "tracked" }> => entry.kind === "tracked")
    .map((entry) => entry.indexPath);
  const ignoredPaths = classified.entries
    .filter((entry): entry is Extract<TaskPathState, { kind: "ignored" }> => entry.kind === "ignored")
    .map((entry) => entry.path);

  const absoluteByPath = new Map<string, string>([[plan, planAbsolute]]);
  if (memory !== undefined && memoryAbsolute !== undefined) {
    absoluteByPath.set(memory, memoryAbsolute);
  }

  // Delete ignored files first: if the tracked commit then fails, both files are
  // already gone, so a rerun takes the repeated-close recovery branch instead of
  // getting stuck on an ignored file that `canonicalPaths` cannot handle.
  let directRemoved: string[] = [];
  let directMissing: string[] = [];
  if (ignoredPaths.length > 0) {
    const direct = await removeIgnoredPaths(absoluteByPath, ignoredPaths);
    if (!direct.ok) return direct;
    directRemoved = direct.removed;
    directMissing = direct.missing;
  }

  const lines: string[] = [];
  if (trackedPaths.length > 0) {
    const removed = await removePaths(root, trackedPaths);
    if (!removed.ok) return removed;

    const commit = await commitDeletes(root, trackedPaths);
    if (!commit.ok) return commit;

    lines.push(`Deleted: ${trackedPaths.map((item) => `\`${item}\``).join(", ")}`);
    lines.push(commit.message);
  }

  if (directRemoved.length > 0) {
    lines.push(
      `Deleted from disk (ignored by \`.gitignore\`): ${directRemoved.map((item) => `\`${item}\``).join(", ")}`,
    );
  }
  if (directMissing.length > 0) {
    lines.push(
      `Already missing: ${directMissing.map((item) => `\`${item}\``).join(", ")}`,
    );
  }
  if (trackedPaths.length === 0) {
    lines.push(
      "No commit was made: ignored task files are not tracked by git.",
    );
  }

  return { ok: true, message: lines.join("\n") };
}

/**
 * Repeated close: both plan and memory are gone. Only when the previous `git rm`
 * succeeded but its commit failed does the index keep `D `, which needs one more
 * commit; otherwise nothing is committed and the task is simply reported as closed.
 */
export async function finishClosedTask(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string,
): Promise<CloseResult> {
  const topError = await checkToplevel(root);
  if (topError !== undefined) return failure(topError);

  const plan = repoPath(root, planAbsolute);
  const memory = repoPath(root, memoryAbsolute);
  if (plan === undefined || memory === undefined) {
    return failure(
      `The task files are outside the repository: \`${planAbsolute}\` / \`${memoryAbsolute}\`. Stopped.`,
    );
  }

  const status = await readStatus(root);
  if (!status.ok) return status;

  // The only R9 exception: besides staged deletions of plan / memory, the worktree must have no other change.
  const allowed = new Set([plan, memory].map(normalizePath));
  const stray = status.entries.filter(
    (entry) => !(entry.code === "D " && allowed.has(normalizePath(entry.path))),
  );
  if (stray.length > 0) {
    return failure(
      [
        "The worktree is not clean, so the close cannot be committed. Stopped without committing or clearing the activation marker; handle the changes below and rerun:",
        "",
        ...stray.map((entry) => `${entry.code} ${entry.path}`),
      ].join("\n"),
    );
  }

  // Commit with the spelling from the index; the input path's case may differ from what git recorded.
  const pending = status.entries
    .filter(
      (entry) =>
        entry.code === "D " && allowed.has(normalizePath(entry.path)),
    )
    .map((entry) => entry.path);

  const report = [
    `Task already closed:`,
    `- plan: \`${planAbsolute}\` (missing)`,
    `- memory: \`${memoryAbsolute}\` (missing)`,
  ];

  if (pending.length === 0) {
    const history = await git(root, [
      "log",
      "--all",
      "--format=%h",
      "-1",
      "--",
      plan,
      memory,
    ]);
    const neverTracked =
      history.code === 0 && history.stdout.trim().length === 0;
    return {
      ok: true,
      message: neverTracked
        ? [
            "No task files found, and git has no record of them:",
            `- plan: \`${planAbsolute}\``,
            `- memory: \`${memoryAbsolute}\``,
            "",
            "Treated as already cleaned up; nothing was committed.",
          ].join("\n")
        : report.join("\n"),
    };
  }

  const commit = await commitDeletes(root, pending);
  if (!commit.ok) return commit;

  return { ok: true, message: [...report, "", commit.message].join("\n") };
}

/**
 * Partial close catch-up: the plan was already `git rm`-ed but the commit failed
 * (index is `D `), and memory still exists. Any other shape stops here; no commit
 * is made on behalf of some other dirty state.
 */
export async function recoverPartialClose(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string,
): Promise<CloseResult> {
  const topError = await checkToplevel(root);
  if (topError !== undefined) return failure(topError);

  const plan = repoPath(root, planAbsolute);
  const memory = repoPath(root, memoryAbsolute);
  if (plan === undefined || memory === undefined) {
    return failure(
      `The task files are outside the repository: \`${planAbsolute}\` / \`${memoryAbsolute}\`. Stopped.`,
    );
  }

  const status = await readStatus(root);
  if (!status.ok) return status;

  const planKey = normalizePath(plan);
  const planEntry = status.entries.find(
    (entry) => entry.code[0] === "D" && normalizePath(entry.path) === planKey,
  );
  if (planEntry === undefined) {
    return failure(
      [
        `Plan not found: \`${planAbsolute}\`, but memory still exists.`,
        "This only completes a close when the plan is already staged for deletion (a previous `git rm` whose commit failed); otherwise check the task files first. Stopped without writing or deleting any files.",
      ].join("\n"),
    );
  }

  // R9: only the plan's staged deletion is allowed; memory is still in the worktree and must not appear in status.
  const stray = status.entries.filter(
    (entry) => !(entry.code === "D " && normalizePath(entry.path) === planKey),
  );
  if (stray.length > 0) {
    return failure(
      [
        "The worktree is not clean, so the close cannot be committed. Stopped without committing or clearing the activation marker; handle the changes below and rerun:",
        "",
        ...stray.map((entry) => `${entry.code} ${entry.path}`),
      ].join("\n"),
    );
  }

  const canonical = await canonicalPaths(root, [memory]);
  if (!canonical.ok) return canonical;

  const removed = await removePaths(root, canonical.paths);
  if (!removed.ok) return removed;

  const commit = await commitDeletes(root, [planEntry.path, ...canonical.paths]);
  if (!commit.ok) return commit;

  return {
    ok: true,
    message: [
      `Recovered and committed:`,
      `- plan: \`${planAbsolute}\` (already deleted)`,
      `- memory: \`${memoryAbsolute}\``,
      "",
      commit.message,
    ].join("\n"),
  };
}
