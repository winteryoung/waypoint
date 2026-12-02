/**
 * Git plumbing shared by `/plan-close` and the `/plan-start` reset precondition:
 * run git, read the worktree status, normalise paths, and confirm the task root
 * is the repository root.
 *
 * Read-only against the worktree; callers decide what a failure means.
 */

import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

export type GitRun = {
  code: number;
  stdout: string;
  stderr: string;
  /** The full command shown to a human on error. */
  command: string;
};

export type StatusEntry = {
  /** The two-character porcelain status code; the first character is the staging area. */
  code: string;
  /** Repository-relative path (POSIX separators). */
  path: string;
};

export const CASE_INSENSITIVE_PATHS =
  process.platform === "win32" || process.platform === "darwin";

export const execFileAsync = promisify(execFile) as (
  file: string,
  args: string[],
  options: { encoding: "utf8"; windowsHide: boolean },
) => Promise<{ stdout: string; stderr: string }>;

export function displayCommand(argv: string[]): string {
  return argv
    .map((item) => (/\s/.test(item) ? `"${item}"` : item))
    .join(" ");
}

export async function git(root: string, args: string[]): Promise<GitRun> {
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

/**
 * The commit a revision resolves to; undefined when git cannot resolve it (no
 * repository, an unknown object, or a revision that is not a commit). Callers
 * decide the fallback.
 */
export async function resolveCommit(
  root: string,
  revision: string,
): Promise<string | undefined> {
  const result = await git(root, ["rev-parse", "--verify", `${revision}^{commit}`]);
  if (result.code !== 0) return undefined;
  const commit = result.stdout.trim();
  return commit.length > 0 ? commit : undefined;
}

/**
 * The commit `HEAD` points at; undefined when git cannot resolve it (no
 * repository, or a repository without a commit yet). Callers decide the fallback.
 */
export async function readHeadCommit(root: string): Promise<string | undefined> {
  return resolveCommit(root, "HEAD");
}

export function normalizePath(value: string): string {
  const normalized = value.replaceAll("\\", "/").replace(/\/+$/, "");
  return CASE_INSENSITIVE_PATHS ? normalized.toLowerCase() : normalized;
}

/** Resolve the real path; short paths (Windows 8.3) and symlinks are normalized before comparison. */
export async function resolveRealPath(value: string): Promise<string> {
  try {
    return await realpath(value);
  } catch {
    return value;
  }
}

/** Repository-relative path; undefined when it escapes the repository. */
export function repoPath(root: string, absolute: string): string | undefined {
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

/** Wording around a failed repository-root check; `/plan-close` and `/plan-start` say what they did not touch. */
type ToplevelContext = {
  command: string;
  /** Consequence sentence without trailing punctuation. */
  consequence: string;
  /** Text between the consequence and the "run ... from the repository root" instruction. */
  runJoin: string;
};

const CLOSE_TOPLEVEL: ToplevelContext = {
  command: "`/plan-close`",
  consequence: "Stopped without deleting any files",
  runJoin: "; run",
};

/** Confirm that the repository root of `git -C <root>` is the task root; return a failure message or undefined. */
export async function checkToplevel(
  root: string,
  context: ToplevelContext = CLOSE_TOPLEVEL,
): Promise<string | undefined> {
  const result = await git(root, ["rev-parse", "--show-toplevel"]);
  if (result.code !== 0) {
    return [
      `Cannot confirm the repository root: \`${result.command}\``,
      result.stderr.trim(),
      `Run ${context.command} inside a git repository. ${context.consequence}.`,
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
    return `The git repository root is \`${top}\`, which differs from the task root \`${root}\`. ${context.consequence}${context.runJoin} ${context.command} from the repository root.`;
  }

  return undefined;
}

export type StatusRead =
  | { ok: true; raw: string; entries: StatusEntry[] }
  | { ok: false; message: string };

export async function readStatus(root: string): Promise<StatusRead> {
  const result = await git(root, [
    "-c",
    "core.quotepath=false",
    "status",
    "--porcelain",
    "-uall",
    "-z",
  ]);
  if (result.code !== 0) {
    return {
      ok: false,
      message: [
        `Failed to read git status: \`${result.command}\``,
        result.stderr.trim(),
        "Stopped without deleting any files.",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    };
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

/**
 * Reset precondition: every path must be tracked and committed, so overwriting
 * them can be recovered from git. Only these paths are checked; the rest of the
 * worktree may stay dirty.
 *
 * Returns undefined when the reset is safe, otherwise a human-readable message
 * saying to commit the files first and that nothing was overwritten.
 */
export async function checkCommittedPaths(
  root: string,
  absolutePaths: string[],
): Promise<string | undefined> {
  const context: ToplevelContext = {
    command: "`/plan-start`",
    consequence: "Stopped without overwriting any files",
    runJoin: ". Run",
  };

  const topError = await checkToplevel(root, context);
  if (topError !== undefined) return topError;

  const relativePaths: string[] = [];
  for (const absolute of absolutePaths) {
    const relative = repoPath(root, absolute);
    if (relative === undefined) {
      return `The task file is outside the repository: \`${absolute}\`. Stopped without overwriting any files.`;
    }
    relativePaths.push(relative);
  }

  const listed = await git(root, ["ls-files", "-z"]);
  if (listed.code !== 0) {
    return [
      `Failed to check whether the task files are tracked: \`${listed.command}\``,
      listed.stderr.trim(),
      "Stopped without overwriting any files.",
    ]
      .filter((line) => line.length > 0)
      .join("\n");
  }

  const tracked = new Set(
    listed.stdout
      .split("\0")
      .filter((item) => item.length > 0)
      .map(normalizePath),
  );

  const commitHint = `Run \`git add\` and commit ${relativePaths
    .map((item) => `\`${item}\``)
    .join(" and ")} first, then run \`/plan-start\` again. Stopped without overwriting any files.`;

  for (const relative of relativePaths) {
    if (!tracked.has(normalizePath(relative))) {
      return [
        `Task file is not tracked: \`${relative}\`.`,
        "Resetting would overwrite it, and an untracked file cannot be recovered from git.",
        commitHint,
      ].join("\n");
    }
  }

  const status = await readStatus(root);
  if (!status.ok) {
    return status.message.replace(
      "Stopped without deleting any files.",
      "Stopped without overwriting any files.",
    );
  }

  const wanted = new Set(relativePaths.map(normalizePath));
  const dirty = status.entries.filter((entry) =>
    wanted.has(normalizePath(entry.path)),
  );
  if (dirty.length > 0) {
    return [
      "The task files have uncommitted changes, so the reset would overwrite them:",
      "",
      ...dirty.map((entry) => `${entry.code} ${entry.path}`),
      "",
      commitHint,
    ].join("\n");
  }

  return undefined;
}
