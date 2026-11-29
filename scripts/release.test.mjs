import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  compareVersions,
  parseVersion,
  runRelease,
} from "./release.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(REPO, "scripts", "release.mjs");

/** @type {string} */
let root;
/** @type {string} */
let origin;
/** @type {string} */
let repo;

/**
 * @param {string} version
 * @returns {string}
 */
function packageJson(version) {
  return `${JSON.stringify(
    {
      name: "waypoint-release-fixture",
      version,
      type: "module",
      scripts: { test: "true" },
    },
    null,
    2,
  )}\n`;
}

/**
 * @param {string} version
 * @returns {string}
 */
function packageLock(version) {
  return `${JSON.stringify(
    {
      name: "waypoint-release-fixture",
      version,
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": {
          name: "waypoint-release-fixture",
          version,
        },
      },
    },
    null,
    2,
  )}\n`;
}

/**
 * @param {string} cwd
 * @param {string} command
 * @param {string[]} args
 * @returns {string}
 */
function sh(cwd, command, args) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed: ${result.stderr ?? ""}`,
    );
  }
  return result.stdout ?? "";
}

/**
 * @param {string} cwd
 * @param {...string} args
 * @returns {string}
 */
function git(cwd, ...args) {
  return sh(cwd, "git", args);
}

/**
 * @param {string} file
 * @returns {any}
 */
function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(repo, file), "utf8"));
}

/**
 * @param {string} file
 * @returns {string}
 */
function readText(file) {
  return fs.readFileSync(path.join(repo, file), "utf8");
}

/** Everything a rejected release must leave untouched. */
function snapshot() {
  return JSON.stringify({
    packageJson: readText("package.json"),
    packageLock: readText("package-lock.json"),
    head: git(repo, "rev-parse", "HEAD").trim(),
    status: git(repo, "status", "--porcelain", "-uall"),
    tags: git(repo, "tag").trim(),
  });
}

function headSubject() {
  return git(repo, "log", "-1", "--format=%s").trim();
}

function headFiles() {
  return git(repo, "show", "--name-only", "--format=", "HEAD")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort();
}

/**
 * Runner that fakes npm (except `publish`, which never runs against the registry)
 * and delegates git to the real binary, so commit / tag / push are genuine.
 *
 * @param {{ publishFails?: boolean }} [options]
 * @returns {(command: string, args: string[], options: { cwd: string }) => { code: number, stdout: string, stderr: string }}
 */
function makeRunner(options = {}) {
  return (command, args, { cwd }) => {
    if (command === "npm") {
      if (args[0] === "version") {
        const version = args[1];
        fs.writeFileSync(path.join(cwd, "package.json"), packageJson(version));
        fs.writeFileSync(
          path.join(cwd, "package-lock.json"),
          packageLock(version),
        );
        return { code: 0, stdout: `v${version}\n`, stderr: "" };
      }
      if (args[0] === "publish") {
        if (options.publishFails === true) {
          return { code: 1, stdout: "", stderr: "npm ERR! publish failed\n" };
        }
        return { code: 0, stdout: "published\n", stderr: "" };
      }
      throw new Error(`unexpected npm arguments: ${args.join(" ")}`);
    }

    const result = spawnSync(command, args, { cwd, encoding: "utf8" });
    return {
      code: typeof result.status === "number" ? result.status : 1,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    };
  };
}

/**
 * @param {string | undefined} version
 * @param {{ publishFails?: boolean }} [options]
 * @returns {{ ok: true, version: string, steps: string[] } | { ok: false, steps: string[], error: string }}
 */
function release(version, options = {}) {
  return runRelease({ version, cwd: repo, run: makeRunner(options) });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-release-"));
  repo = path.join(root, "repo");
  origin = path.join(root, "origin.git");

  fs.mkdirSync(repo);
  git(root, "init", "-q", "--bare", origin);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Waypoint Test");
  git(repo, "config", "user.email", "waypoint@example.com");

  fs.writeFileSync(path.join(repo, "package.json"), packageJson("0.1.0"));
  fs.writeFileSync(
    path.join(repo, "package-lock.json"),
    packageLock("0.1.0"),
  );
  fs.writeFileSync(path.join(repo, "README.md"), "# fixture\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "-u", "origin", "main");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("version helpers", () => {
  it("parses only strict numeric major.minor.patch", () => {
    expect(parseVersion("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseVersion("1.2")).toBeUndefined();
    expect(parseVersion("banana")).toBeUndefined();
    expect(parseVersion("1.2.3-beta.1")).toBeUndefined();
    expect(parseVersion("01.2.3")).toBeUndefined();
    expect(parseVersion(undefined)).toBeUndefined();
  });

  it("compares versions numerically", () => {
    /**
     * @param {string} value
     * @returns {{ major: number, minor: number, patch: number }}
     */
    const version = (value) => {
      const parsed = parseVersion(value);
      if (parsed === undefined) throw new Error(`unexpected version: ${value}`);
      return parsed;
    };

    expect(compareVersions(version("1.2.3"), version("1.2.3"))).toBe(0);
    expect(compareVersions(version("1.2.4"), version("1.2.3"))).toBe(1);
    expect(compareVersions(version("1.10.0"), version("1.9.9"))).toBe(1);
    expect(compareVersions(version("0.9.9"), version("1.0.0"))).toBe(-1);
  });
});

describe("runRelease rejections", () => {
  it("rejects a missing version without touching files", () => {
    const before = snapshot();

    const result = release(undefined);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.steps).toEqual([]);
      expect(result.error).toContain("Missing <version>");
      expect(result.error).toContain("Usage:");
    }
    expect(snapshot()).toBe(before);
  });

  it("rejects malformed versions without touching files", () => {
    for (const value of ["1.2", "banana", "1.2.3-beta.1", "01.2.3"]) {
      const before = snapshot();

      const result = release(value);

      expect(result.ok, value).toBe(false);
      expect(snapshot(), value).toBe(before);
    }
  });

  it("rejects a version that is not higher than the current one", () => {
    for (const value of ["0.0.9", "0.1.0"]) {
      const before = snapshot();

      const result = release(value);

      expect(result.ok, value).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain("not higher");
        expect(result.error).toContain("Usage:");
      }
      expect(snapshot(), value).toBe(before);
    }
  });

  it("stops on a dirty worktree before changing anything", () => {
    fs.writeFileSync(path.join(repo, "dirty.txt"), "draft\n");
    const before = snapshot();

    const result = release("0.2.0");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.steps).toEqual([]);
      expect(result.error).toContain("worktree is not clean");
    }
    expect(snapshot()).toBe(before);
  });

  it("stops on a branch other than main before changing anything", () => {
    git(repo, "checkout", "-q", "-b", "feature");
    const before = snapshot();

    const result = release("0.2.0");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.steps).toEqual([]);
      expect(result.error).toContain("not `main`");
    }
    expect(snapshot()).toBe(before);
  });

  it("exits non-zero from the CLI with no version and modifies nothing", () => {
    const before = snapshot();

    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd: repo,
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Usage:");
    expect(snapshot()).toBe(before);
  });
});

describe("runRelease happy path", () => {
  it("updates both version files, commits them, tags, and pushes", () => {
    const result = release("0.2.0");

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.steps).toEqual(["version", "commit", "tag", "publish", "push"]);

    expect(readJson("package.json").version).toBe("0.2.0");
    expect(readJson("package-lock.json").version).toBe("0.2.0");
    expect(headSubject()).toBe("chore(release): v0.2.0");
    expect(headFiles()).toEqual(["package-lock.json", "package.json"]);

    expect(git(repo, "cat-file", "-t", "v0.2.0").trim()).toBe("tag");
    expect(git(repo, "status", "--porcelain")).toBe("");

    expect(git(origin, "rev-parse", "refs/heads/main").trim()).toBe(
      git(repo, "rev-parse", "HEAD").trim(),
    );
    expect(git(origin, "cat-file", "-t", "v0.2.0").trim()).toBe("tag");
  });

  it("commits only the two version files", () => {
    const head = git(repo, "rev-parse", "HEAD").trim();

    expect(release("0.2.0").ok).toBe(true);

    expect(git(repo, "rev-parse", "HEAD").trim()).not.toBe(head);
    expect(headFiles()).toEqual(["package-lock.json", "package.json"]);
    expect(git(repo, "diff", "--name-only", head, "HEAD").trim().split(/\r?\n/).sort()).toEqual([
      "package-lock.json",
      "package.json",
    ]);
  });
});

describe("runRelease failure handling", () => {
  it("stops at publish, reports completed steps, and does not roll back", () => {
    const result = release("0.2.0", { publishFails: true });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.steps).toEqual(["version", "commit", "tag"]);
      expect(result.error).toContain('Step "publish" failed');
      expect(result.error).toContain("Completed steps: version, commit, tag");
    }

    // Nothing rolled back: the version files, commit, and tag are still there.
    expect(readJson("package.json").version).toBe("0.2.0");
    expect(readJson("package-lock.json").version).toBe("0.2.0");
    expect(headSubject()).toBe("chore(release): v0.2.0");
    expect(git(repo, "cat-file", "-t", "v0.2.0").trim()).toBe("tag");

    // The push never ran, so the origin has no tag and no new commit.
    expect(git(origin, "tag").trim()).toBe("");
    expect(git(origin, "rev-parse", "refs/heads/main").trim()).toBe(
      git(repo, "rev-parse", "HEAD~1").trim(),
    );
  });
});
