#!/usr/bin/env node
// Release entry point: one linear run from a clean `main` checkout to a pushed tag.
//
// Usage:
//   node scripts/release.mjs <version>
//
// The version must be a full numeric `major.minor.patch` higher than the current
// package.json version. Steps, in order: update package.json and package-lock.json,
// commit them, create the annotated tag v<version>, publish to npm, push with tags.
// Any failing step stops the release and reports the steps already completed; nothing
// is rolled back. This script never edits the README.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const USAGE = `Usage: node scripts/release.mjs <version>

<version> must be a full numeric version (major.minor.patch), higher than the current
package.json version. The script requires a clean worktree on main and then runs:
update package.json and package-lock.json, commit, tag v<version>, publish to npm,
push with tags. Any failing step stops the release without rolling back.
`;

/** Steps in execution order; a failure reports the prefix that already completed. */
export const STEPS = ["version", "commit", "tag", "publish", "push"];

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * @typedef {{ major: number, minor: number, patch: number }} Version
 * @typedef {{ code: number, stdout: string, stderr: string }} RunResult
 * @typedef {(command: string, args: string[], options: { cwd: string }) => RunResult} CommandRunner
 * @typedef {{ ok: true, version: string, steps: string[] }} ReleaseSuccess
 * @typedef {{ ok: false, steps: string[], error: string }} ReleaseFailure
 * @typedef {ReleaseSuccess | ReleaseFailure} ReleaseResult
 */

/**
 * Parse a strict numeric `major.minor.patch` version.
 * @param {unknown} value
 * @returns {Version | undefined}
 */
export function parseVersion(value) {
  if (typeof value !== "string") return undefined;
  const match = VERSION_PATTERN.exec(value);
  if (match === null) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/**
 * Compare two parsed versions; returns -1, 0, or 1.
 * @param {Version} a
 * @param {Version} b
 * @returns {number}
 */
export function compareVersions(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}

/**
 * Default runner: synchronously spawn a command and capture its result.
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd: string }} options
 * @returns {RunResult}
 */
export function defaultRun(command, args, options) {
  let file = command;
  let argv = args;

  // Node cannot spawn a `.cmd` shim (npm on Windows) directly; go through the shell
  // with arguments that were already validated, so no quoting is involved.
  if (
    process.platform === "win32" &&
    (command === "npm" || command === "npx")
  ) {
    file = process.env.ComSpec || "cmd.exe";
    argv = ["/d", "/s", "/c", command, ...args];
  }

  const result = spawnSync(file, argv, {
    cwd: options.cwd,
    encoding: "utf8",
    windowsHide: true,
  });

  return {
    code: typeof result.status === "number" ? result.status : 1,
    stdout: result.stdout ?? "",
    stderr:
      result.stderr ?? (result.error ? String(result.error.message) : ""),
  };
}

/**
 * @param {string} cwd
 * @returns {{ ok: true, version: string } | { ok: false, error: string }}
 */
function readCurrentVersion(cwd) {
  const file = path.join(cwd, "package.json");
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return {
      ok: false,
      error: `Cannot read package.json at \`${file}\`: ${error instanceof Error ? error.message : String(error)}.`,
    };
  }

  const version = parsed?.version;
  if (parseVersion(version) === undefined) {
    return {
      ok: false,
      error: `package.json has no valid numeric version: \`${String(version)}\`.`,
    };
  }
  return { ok: true, version };
}

/**
 * @param {string} step
 * @param {string} command
 * @param {RunResult} result
 * @param {string[]} completed
 * @returns {ReleaseFailure}
 */
function stepFailure(step, command, result, completed) {
  const detail = [result.stderr.trim(), result.stdout.trim()]
    .filter((line) => line.length > 0)
    .join("\n");
  const done =
    completed.length > 0
      ? `\nCompleted steps: ${completed.join(", ")}.`
      : "\nNo step completed.";
  return {
    ok: false,
    steps: [...completed],
    error: [
      `Step "${step}" failed: \`${command}\` exited with code ${result.code}.`,
      detail,
      `The release stopped and nothing was rolled back.${done}`,
    ]
      .filter((line) => line.length > 0)
      .join("\n"),
  };
}

/**
 * Run the whole release. Every command goes through `run`, so tests can replace npm
 * while still using real git. Nothing is modified before all arguments and
 * preconditions pass.
 *
 * @param {{
 *   version?: string,
 *   cwd?: string,
 *   run?: CommandRunner,
 * }} input
 * @returns {ReleaseResult}
 */
export function runRelease(input = {}) {
  const { version, cwd = process.cwd(), run = defaultRun } = input;

  if (version === undefined || version === "") {
    return {
      ok: false,
      steps: [],
      error: `Missing <version> argument.\n\n${USAGE}`,
    };
  }

  const target = parseVersion(version);
  if (target === undefined) {
    return {
      ok: false,
      steps: [],
      error: `Invalid version: \`${String(version)}\`. Expected a full numeric version such as 1.2.3.\n\n${USAGE}`,
    };
  }

  const currentRead = readCurrentVersion(cwd);
  if (!currentRead.ok) {
    return { ok: false, steps: [], error: currentRead.error };
  }
  const current = parseVersion(currentRead.version);
  if (current === undefined) {
    return {
      ok: false,
      steps: [],
      error: `package.json has no valid numeric version: \`${currentRead.version}\`.`,
    };
  }
  if (compareVersions(target, current) <= 0) {
    return {
      ok: false,
      steps: [],
      error: `Version \`${version}\` is not higher than the current package.json version \`${currentRead.version}\`.\n\n${USAGE}`,
    };
  }

  const status = run("git", ["status", "--porcelain", "-uall"], { cwd });
  if (status.code !== 0) {
    return stepFailure("precondition", "git status --porcelain -uall", status, []);
  }
  if ((status.stdout ?? "").trim().length > 0) {
    return {
      ok: false,
      steps: [],
      error: [
        "The worktree is not clean; commit or remove the changes before releasing:",
        "",
        (status.stdout ?? "").trimEnd(),
      ].join("\n"),
    };
  }

  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd });
  if (branch.code !== 0) {
    return stepFailure("precondition", "git rev-parse --abbrev-ref HEAD", branch, []);
  }
  if ((branch.stdout ?? "").trim() !== "main") {
    return {
      ok: false,
      steps: [],
      error: `This branch is \`${(branch.stdout ?? "").trim()}\`, not \`main\`. Switch to main before releasing.`,
    };
  }

  /** @type {string[]} */
  const completed = [];

  const versionStep = run(
    "npm",
    ["version", version, "--no-git-tag-version"],
    { cwd },
  );
  if (versionStep.code !== 0) {
    return stepFailure(
      "version",
      `npm version ${version} --no-git-tag-version`,
      versionStep,
      completed,
    );
  }
  completed.push("version");

  const subject = `chore(release): v${version}`;
  const commitStep = run(
    "git",
    [
      "commit",
      "--only",
      "-m",
      subject,
      "--",
      "package.json",
      "package-lock.json",
    ],
    { cwd },
  );
  if (commitStep.code !== 0) {
    return stepFailure(
      "commit",
      `git commit --only -m "${subject}" -- package.json package-lock.json`,
      commitStep,
      completed,
    );
  }
  completed.push("commit");

  const tag = `v${version}`;
  const tagStep = run("git", ["tag", "-a", tag, "-m", tag], { cwd });
  if (tagStep.code !== 0) {
    return stepFailure("tag", `git tag -a ${tag} -m ${tag}`, tagStep, completed);
  }
  completed.push("tag");

  const publishStep = run("npm", ["publish"], { cwd });
  if (publishStep.code !== 0) {
    return stepFailure("publish", "npm publish", publishStep, completed);
  }
  completed.push("publish");

  const pushStep = run("git", ["push", "--follow-tags"], { cwd });
  if (pushStep.code !== 0) {
    return stepFailure(
      "push",
      "git push --follow-tags",
      pushStep,
      completed,
    );
  }
  completed.push("push");

  return { ok: true, version, steps: completed };
}

function isMainModule() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return (
      path.resolve(entry).toLowerCase() ===
      fileURLToPath(import.meta.url).toLowerCase()
    );
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const argv = process.argv.slice(2);
  if (argv.length > 1) {
    console.error(`Expected exactly one version argument.\n\n${USAGE}`);
    process.exitCode = 1;
  } else {
    const result = runRelease({ version: argv[0] });
    if (!result.ok) {
      console.error(result.error);
      process.exitCode = 1;
    } else {
      console.log(`Released v${result.version}.`);
    }
  }
}
