/**
 * Shared helpers for the close paths: result shape, section check, git delete
 * and commit primitives, path classification and direct disk removal.
 */

import { rm } from "node:fs/promises";
import path from "node:path";
import {
  git,
  normalizePath,
} from "../lib/git.ts";
import { isClearedSection, sectionBody } from "./plan-sections.ts";

export type CloseResult =
  | { ok: true; message: string }
  | { ok: false; message: string };

export function failure(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

export function sectionsCleared(content: string): boolean {
  return (
    isClearedSection(sectionBody(content, "## Open decisions")) &&
    isClearedSection(sectionBody(content, "## Follow-ups"))
  );
}

export function sectionsNotClearedMessage(): string {
  return [
    "The plan's `## Open decisions` / `## Follow-ups` are not cleared: after removing comments and blank lines, each section must be exactly `- None`.",
    "Run `/plan-sediment` first to resolve the follow-ups and set both sections to `- None`, then run `/plan-close`. Stopped without deleting any files.",
  ].join("\n");
}

function commitSubject(relativePlan: string): string {
  const task = path.posix.basename(relativePlan, ".md");
  return `chore(docs): close ${task} task`;
}

/** Commit only the given paths' deletions; on failure nothing is rolled back, and rerunning can take the catch-up commit branch. */
export async function commitDeletes(
  root: string,
  paths: string[],
): Promise<CloseResult> {
  const subject = commitSubject(paths[0]);
  const result = await git(root, [
    "commit",
    "--only",
    "-m",
    subject,
    "--",
    ...paths,
  ]);

  if (result.code !== 0) {
    return failure(
      [
        `Failed to commit deletions: \`${result.command}\``,
        result.stderr.trim(),
        "The deletions are staged and were not rolled back; rerun `/plan-close` after fixing this to commit them.",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  const head = await git(root, ["rev-parse", "--short", "HEAD"]);
  const hash = head.code === 0 ? head.stdout.trim() : "";
  return {
    ok: true,
    message:
      hash.length > 0
        ? `Committed deletions: \`${hash}\` (${subject})`
        : `Committed deletions (${subject}).`,
  };
}

export async function removePaths(
  root: string,
  paths: string[],
): Promise<CloseResult> {
  const result = await git(root, ["rm", "--", ...paths]);
  if (result.code !== 0) {
    return failure(
      [
        `Failed to delete the task files: \`${result.command}\``,
        result.stderr.trim(),
        "Stopped without committing or rolling back; inspect the worktree and rerun.",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }
  return { ok: true, message: "" };
}

/**
 * Map repository-relative paths back to the exact spelling in the git index.
 * Windows / macOS filesystems are case-insensitive, but `git rm` pathspecs are
 * case-sensitive, so deleting `demo.md` with `Demo.md` fails with
 * `pathspec did not match`.
 */
export async function canonicalPaths(
  root: string,
  paths: string[],
): Promise<{ ok: true; paths: string[] } | { ok: false; message: string }> {
  const listed = await git(root, ["ls-files", "-z"]);
  if (listed.code !== 0) {
    return failure(
      [
        `Failed to check whether the files are tracked: \`${listed.command}\``,
        listed.stderr.trim(),
        "Stopped without deleting any files.",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  const tracked = new Map(
    listed.stdout
      .split("\0")
      .filter((item) => item.length > 0)
      .map((item) => [normalizePath(item), item]),
  );

  const resolved: string[] = [];
  for (const item of paths) {
    const actual = tracked.get(normalizePath(item));
    if (actual === undefined) {
      return failure(
        [
          `Task file is not tracked: \`${item}\`.`,
          "Deleting an untracked file cannot be recovered from git, and it may be ignored by `.gitignore`.",
          "Run `git add` and commit that file first, then run `/plan-close`. Stopped without deleting any files.",
        ].join("\n"),
      );
    }
    resolved.push(actual);
  }

  return { ok: true, paths: resolved };
}

export type TaskPathState =
  | { kind: "tracked"; path: string; indexPath: string }
  | { kind: "ignored"; path: string }
  | { kind: "untracked"; path: string };

/**
 * Classify each task file as tracked (with its exact index spelling), ignored by
 * `.gitignore`, or untracked but not ignored. Only the ignored state may be deleted
 * from disk directly; tracked files go through `git rm`, and untracked files stop the
 * close. `git check-ignore -q` exits 0 for ignored, 1 for not ignored, and anything
 * else is a failure.
 */
export async function classifyTaskPaths(
  root: string,
  paths: string[],
): Promise<{ ok: true; entries: TaskPathState[] } | { ok: false; message: string }> {
  const listed = await git(root, ["ls-files", "-z"]);
  if (listed.code !== 0) {
    return failure(
      [
        `Failed to check whether the files are tracked: \`${listed.command}\``,
        listed.stderr.trim(),
        "Stopped without deleting any files.",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  const tracked = new Map(
    listed.stdout
      .split("\0")
      .filter((item) => item.length > 0)
      .map((item) => [normalizePath(item), item]),
  );

  const entries: TaskPathState[] = [];
  for (const item of paths) {
    const actual = tracked.get(normalizePath(item));
    if (actual !== undefined) {
      entries.push({ kind: "tracked", path: item, indexPath: actual });
      continue;
    }

    const ignored = await git(root, ["check-ignore", "-q", "--", item]);
    if (ignored.code === 0) {
      entries.push({ kind: "ignored", path: item });
      continue;
    }
    if (ignored.code !== 1) {
      return failure(
        [
          `Failed to check whether the file is ignored: \`${ignored.command}\``,
          ignored.stderr.trim(),
          "Stopped without deleting any files.",
        ]
          .filter((line) => line.length > 0)
          .join("\n"),
      );
    }

    entries.push({ kind: "untracked", path: item });
  }

  return { ok: true, entries };
}

/**
 * Delete files that `.gitignore` excludes from git; they were never in the index, so
 * `git rm` would fail. A missing file is reported as already missing instead of an error.
 */
export async function removeIgnoredPaths(
  absoluteByPath: Map<string, string>,
  paths: string[],
): Promise<
  | { ok: true; removed: string[]; missing: string[] }
  | { ok: false; message: string }
> {
  const removed: string[] = [];
  const missing: string[] = [];
  for (const item of paths) {
    const absolute = absoluteByPath.get(item);
    if (absolute === undefined) {
      return failure(
        `Cannot resolve the path for \`${item}\`. Stopped without deleting any files.`,
      );
    }
    try {
      await rm(absolute);
      removed.push(item);
    } catch (error) {
      if ((error as { code?: unknown }).code === "ENOENT") {
        missing.push(item);
        continue;
      }
      return failure(
        [
          `Failed to delete the ignored task file: \`${item}\``,
          String((error as { message?: unknown }).message ?? error),
          "Stopped without deleting the remaining files.",
        ].join("\n"),
      );
    }
  }
  return { ok: true, removed, missing };
}

export type DirectRemoval = {
  ok: true;
  removed: string[];
  missing: string[];
};

/** Remove files from disk directly; a missing file is reported instead of treated as an error. */
export async function removeDirectFiles(
  entries: Array<{ path: string; absolute: string }>,
): Promise<DirectRemoval | { ok: false; message: string }> {
  const removed: string[] = [];
  const missing: string[] = [];
  for (const entry of entries) {
    try {
      await rm(entry.absolute);
      removed.push(entry.path);
    } catch (error) {
      if ((error as { code?: unknown }).code === "ENOENT") {
        missing.push(entry.path);
        continue;
      }
      return failure(
        [
          `Failed to delete the task file: \`${entry.path}\``,
          String((error as { message?: unknown }).message ?? error),
          "Stopped without deleting the remaining files.",
        ].join("\n"),
      );
    }
  }
  return { ok: true, removed, missing };
}
