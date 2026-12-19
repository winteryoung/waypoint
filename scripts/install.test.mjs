import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(REPO, "scripts", "install.mjs");
const SOURCE = path.join(REPO, "global");

/** @type {string} */
let root;
/** @type {string} */
let target;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-install-"));
  target = path.join(root, "opencode");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/**
 * @param {string[]} args
 * @param {string} [cwd]
 */
function run(args, cwd = root) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
}

function install() {
  return run(["--target", target]);
}

function dest() {
  return path.join(target, "plugins", "opencode-waypoint");
}

/**
 * Recursively list files and return POSIX relative paths.
 * @param {string} dir
 * @param {string} [base]
 * @returns {string[]}
 */
function listFiles(dir, base = dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(full, base));
    } else if (entry.isFile()) {
      files.push(path.relative(base, full).split(path.sep).join("/"));
    } else {
      throw new Error(`unsupported entry: ${full}`);
    }
  }
  return files.sort();
}

function sourceFiles() {
  return listFiles(SOURCE);
}

function expectDestMatchesSource() {
  for (const file of sourceFiles()) {
    expect(fs.readFileSync(path.join(dest(), file)).equals(fs.readFileSync(path.join(SOURCE, file))), file).toBe(true);
  }
}

describe("install.mjs", () => {
  it("installs every plugin file byte for byte", () => {
    const result = install();

    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(path.join(dest(), "index.ts"))).toBe(true);
    expectDestMatchesSource();
    expect(listFiles(dest())).toEqual(sourceFiles());
  });

  it("keeps prompts under prompts/ and templates under templates/", () => {
    const result = install();

    expect(result.status, result.stderr).toBe(0);
    expect(
      fs.existsSync(path.join(dest(), "prompts", "plan-start.md")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(dest(), "prompts", "plan-review-fast.md")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(dest(), "prompts", "code-review-fast.md")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(dest(), "prompts", "plan-review.md")),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(dest(), "prompts", "code-review.md")),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(dest(), "prompts", "plan-sediment.md")),
    ).toBe(false);
    expect(fs.existsSync(path.join(dest(), "plan-start.md"))).toBe(false);
    expect(fs.existsSync(path.join(dest(), "plan-review-fast.md"))).toBe(false);
    expect(fs.existsSync(path.join(dest(), "plan-close.md"))).toBe(false);
    expect(fs.existsSync(path.join(dest(), "plan.md"))).toBe(false);
    expect(fs.existsSync(path.join(dest(), "memory.md"))).toBe(false);
    expect(fs.existsSync(path.join(dest(), "templates", "plan.md"))).toBe(true);
    expect(fs.existsSync(path.join(dest(), "templates", "memory.md"))).toBe(
      true,
    );
  });

  it("is idempotent: second run writes nothing and keeps mtimes", () => {
    expect(install().status).toBe(0);
    const before = Object.fromEntries(
      sourceFiles().map((file) => [file, fs.statSync(path.join(dest(), file)).mtimeMs]),
    );

    const second = install();

    expect(second.status).toBe(0);
    expect(second.stdout).toContain("unchanged");
    for (const file of sourceFiles()) {
      expect(fs.statSync(path.join(dest(), file)).mtimeMs, file).toBe(before[file]);
    }
  });

  it("restores drifted files and removes files the source does not have", () => {
    expect(install().status).toBe(0);
    const untouched = fs.statSync(path.join(dest(), "index.ts")).mtimeMs;

    const conventions = path.join(dest(), "prompts", "plan-start-conventions.md");
    fs.writeFileSync(conventions, "local edit\n");
    fs.writeFileSync(path.join(dest(), "stale.md"), "leftover\n");
    fs.mkdirSync(path.join(dest(), "nested"));
    fs.writeFileSync(path.join(dest(), "nested", "old.ts"), "leftover\n");

    const result = install();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("- stale.md");
    expect(result.stdout).toContain("- nested/old.ts");
    expectDestMatchesSource();
    expect(fs.readFileSync(conventions, "utf8")).toBe(
      fs.readFileSync(path.join(SOURCE, "prompts", "plan-start-conventions.md"), "utf8"),
    );
    expect(fs.existsSync(path.join(dest(), "stale.md"))).toBe(false);
    expect(fs.existsSync(path.join(dest(), "nested"))).toBe(false);
    expect(fs.statSync(path.join(dest(), "index.ts")).mtimeMs).toBe(untouched);
  });

  it("leaves no staging or temporary files behind", () => {
    expect(install().status).toBe(0);

    expect(fs.readdirSync(path.join(target, "plugins"))).toEqual(["opencode-waypoint"]);
    expect(listFiles(dest()).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("leaves opencode.json and sibling plugins alone", () => {
    const config = path.join(target, "opencode.json");
    const sibling = path.join(target, "plugins", "other-plugin", "keep.txt");
    fs.mkdirSync(path.dirname(sibling), { recursive: true });
    fs.writeFileSync(config, '{ "mcp": {} }\n');
    fs.writeFileSync(sibling, "keep\n");

    expect(install().status).toBe(0);

    expect(fs.readFileSync(config, "utf8")).toBe('{ "mcp": {} }\n');
    expect(fs.readFileSync(sibling, "utf8")).toBe("keep\n");
  });

  it("works from any working directory", () => {
    const result = run(["--target", target], os.tmpdir());

    expect(result.status, result.stderr).toBe(0);
    expectDestMatchesSource();
  });

  it("fails without touching the target when the target is a file", () => {
    fs.writeFileSync(target, "not a directory\n");

    const result = install();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("target is not a directory");
    expect(fs.readFileSync(target, "utf8")).toBe("not a directory\n");
  });

  it("fails cleanly when the plugins path is occupied by a file", () => {
    fs.mkdirSync(target, { recursive: true });
    const plugins = path.join(target, "plugins");
    fs.writeFileSync(plugins, "occupied\n");

    const result = install();

    expect(result.status).toBe(1);
    expect(fs.readFileSync(plugins, "utf8")).toBe("occupied\n");
    expect(fs.readdirSync(root).filter((name) => name.includes("stage"))).toEqual([]);
  });

  it("fails when the source plugin directory is missing", () => {
    const scripts = path.join(root, "scripts");
    fs.mkdirSync(scripts, { recursive: true });
    const copy = path.join(scripts, "install.mjs");
    fs.copyFileSync(SCRIPT, copy);

    const result = spawnSync(process.execPath, [copy, "--target", target], { cwd: root, encoding: "utf8" });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("source directory does not exist");
    expect(fs.existsSync(dest())).toBe(false);
  });

  it("rejects unknown arguments", () => {
    const result = run(["--bogus"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("unknown argument");
  });
});
