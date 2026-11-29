/**
 * The deletion implementation behind `/plan-close`: every decision goes through
 * git; no files other than plan / memory content are read or written.
 *
 * This module only returns `{ ok, message }`; it does not create StopError and
 * does not import `index.ts`. The caller decides whether to throw a failure to the
 * host or report success to the user. The commit message text is defined only here.
 */

import { execFile } from "node:child_process";
import { realpath, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

export type CloseResult =
  | { ok: true; message: string }
  | { ok: false; message: string };

type GitRun = {
  code: number;
  stdout: string;
  stderr: string;
  /** The full command shown to a human on error. */
  command: string;
};

type StatusEntry = {
  /** The two-character porcelain status code; the first character is the staging area. */
  code: string;
  /** Repository-relative path (POSIX separators). */
  path: string;
};

const CASE_INSENSITIVE_PATHS =
  process.platform === "win32" || process.platform === "darwin";

const execFileAsync = promisify(execFile) as (
  file: string,
  args: string[],
  options: { encoding: "utf8"; windowsHide: boolean },
) => Promise<{ stdout: string; stderr: string }>;

function displayCommand(argv: string[]): string {
  return argv
    .map((item) => (/\s/.test(item) ? `"${item}"` : item))
    .join(" ");
}

async function git(root: string, args: string[]): Promise<GitRun> {
  const argv = ["git", "-C", root, ...args];
  try {
    const { stdout, stderr } = await execFileAsync(
      "git",
      ["-C", root, ...args],
      { encoding: "utf8", windowsHide: true },
    );
    return { code: 0, stdout, stderr, command: displayCommand(argv) };
  } catch (error) {
    const record = error as {
      code?: unknown;
      stdout?: unknown;
      stderr?: unknown;
      message?: unknown;
    };
    return {
      code: typeof record.code === "number" ? record.code : 1,
      stdout: typeof record.stdout === "string" ? record.stdout : "",
      stderr:
        typeof record.stderr === "string" && record.stderr.length > 0
          ? record.stderr
          : String(record.message ?? error),
      command: displayCommand(argv),
    };
  }
}

function normalizePath(value: string): string {
  const normalized = value.replaceAll("\\", "/").replace(/\/+$/, "");
  return CASE_INSENSITIVE_PATHS ? normalized.toLowerCase() : normalized;
}

/** Resolve the real path; short paths (Windows 8.3) and symlinks are normalized before comparison. */
async function resolveRealPath(value: string): Promise<string> {
  try {
    return await realpath(value);
  } catch {
    return value;
  }
}

/** Repository-relative path; undefined when it escapes the repository. */
function repoPath(root: string, absolute: string): string | undefined {
  const relative = path.relative(root, absolute);
  if (
    relative.length === 0 ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return undefined;
  }
  return relative.split(path.sep).join("/");
}

function failure(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

/** Confirm that the repository root of `git -C <root>` is the task root; return a failure message or undefined. */
async function checkToplevel(root: string): Promise<string | undefined> {
  const result = await git(root, ["rev-parse", "--show-toplevel"]);
  if (result.code !== 0) {
    return [
      `Cannot confirm the repository root: \`${result.command}\``,
      result.stderr.trim(),
      "Run `/plan-close` inside a git repository. Stopped without deleting any files.",
    ]
      .filter((line) => line.length > 0)
      .join("\n");
  }

  const top = result.stdout.trim();
  const [realTop, realRoot] = await Promise.all([
    resolveRealPath(top),
    resolveRealPath(root),
  ]);
  if (normalizePath(realTop) !== normalizePath(realRoot)) {
    return `The git repository root is \`${top}\`, which differs from the task root \`${root}\`. Stopped without deleting any files; run \`/plan-close\` from the repository root.`;
  }

  return undefined;
}

function sectionBody(content: string, heading: string): string | undefined {
  const lines = content.split(/\r?\n/);
  const index = lines.findIndex((line) => line.trim() === heading);
  if (index === -1) return undefined;

  let end = lines.length;
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    if (/^#{2,3}\s/.test(lines[cursor])) {
      end = cursor;
      break;
    }
  }

  return lines.slice(index + 1, end).join("\n");
}

/** A section counts as cleared only when, after removing comments and blank lines, exactly `- None` remains; missing sections, `- None.`, or leftover items all count as not cleared. */
function isClearedSection(body: string | undefined): boolean {
  if (body === undefined) return false;

  const lines = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return lines.length === 1 && lines[0] === "- None";
}

export function sectionsCleared(content: string): boolean {
  return (
    isClearedSection(sectionBody(content, "## Open decisions")) &&
    isClearedSection(sectionBody(content, "## Follow-ups"))
  );
}

type StatusRead =
  | { ok: true; raw: string; entries: StatusEntry[] }
  | { ok: false; message: string };

async function readStatus(root: string): Promise<StatusRead> {
  const result = await git(root, [
    "-c",
    "core.quotepath=false",
    "status",
    "--porcelain",
    "-uall",
    "-z",
  ]);
  if (result.code !== 0) {
    return failure(
      [
        `Failed to read git status: \`${result.command}\``,
        result.stderr.trim(),
        "Stopped without deleting any files.",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  // With `-z`, entries are NUL-separated: `XY <path>`; renames/copies are `R  new\0old\0`, where the second field must be swallowed.
  const fields = result.stdout.split("\0");
  const entries: StatusEntry[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const entry = fields[index];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    entries.push({ code, path: entry.slice(3) });
    if (code[0] === "R" || code[0] === "C") index += 1;
  }

  return { ok: true, raw: result.stdout, entries };
}

function commitSubject(relativePlan: string): string {
  const task = path.posix.basename(relativePlan, ".md");
  return `chore(docs): close ${task} task`;
}

/** Commit only the given paths' deletions; on failure nothing is rolled back, and rerunning can take the catch-up commit branch. */
async function commitDeletes(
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

async function removePaths(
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
async function canonicalPaths(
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

type TaskPathState =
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
async function classifyTaskPaths(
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
async function removeIgnoredPaths(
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
    return failure(
      [
        "The plan's `## Open decisions` / `## Follow-ups` are not cleared: after removing comments and blank lines, each section must be exactly `- None`.",
        "Run `/plan-sediment` first to resolve the follow-ups and set both sections to `- None`, then run `/plan-close`. Stopped without deleting any files.",
      ].join("\n"),
    );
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
