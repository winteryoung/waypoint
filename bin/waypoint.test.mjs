import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import jsoncParser from "jsonc-parser";

const { parse } = jsoncParser;

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(REPO, "bin", "waypoint.mjs");

/** @type {string} */
let root;
/** @type {string} */
let configDirectory;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-cli-"));
  configDirectory = path.join(root, "opencode");
  fs.mkdirSync(configDirectory, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/**
 * @param {string[]} args
 */
function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, OPENCODE_CONFIG_DIR: configDirectory },
  });
}

/**
 * @param {string} [name]
 */
function configFile(name = "opencode.json") {
  return path.join(configDirectory, name);
}

/**
 * @param {string} file
 * @returns {any}
 */
function readConfig(file) {
  return parse(fs.readFileSync(file, "utf8"), [], { allowTrailingComma: true });
}

/**
 * @param {unknown[]} plugins
 */
function waypointEntries(plugins) {
  return plugins.filter((entry) => {
    if (typeof entry === "string") return entry.includes("opencode-waypoint");
    return (
      entry !== null &&
      typeof entry === "object" &&
      typeof entry.package === "string" &&
      entry.package.includes("opencode-waypoint")
    );
  });
}

describe("opencode-waypoint language", () => {
  it("prints (not set) and does not create a config when none exists", () => {
    const result = run(["language"]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe("(not set)");
    expect(fs.readdirSync(configDirectory)).toEqual([]);
  });

  it("adds a package entry when the config has no plugins field", () => {
    fs.writeFileSync(configFile(), `${JSON.stringify({ mcp: {} }, null, 2)}\n`);

    const result = run(["language", "Chinese"]);

    expect(result.status, result.stderr).toBe(0);
    const config = readConfig(configFile());
    expect(config.mcp).toEqual({});
    expect(config.plugins).toEqual([
      { package: "opencode-waypoint", options: { language: "Chinese" } },
    ]);
    expect(run(["language"]).stdout.trim()).toBe("Chinese");
  });

  it("converts a string entry and keeps neighbouring entries", () => {
    fs.writeFileSync(
      configFile(),
      JSON.stringify({ plugins: ["other-plugin", "opencode-waypoint"] }, null, 2),
    );

    const result = run(["language", "Japanese"]);

    expect(result.status, result.stderr).toBe(0);
    const config = readConfig(configFile());
    expect(config.plugins[0]).toBe("other-plugin");
    expect(config.plugins[1]).toEqual({
      package: "opencode-waypoint",
      options: { language: "Japanese" },
    });
  });

  it("keeps the object entry package and other options", () => {
    fs.writeFileSync(
      configFile(),
      JSON.stringify(
        {
          plugins: [
            { package: "opencode-waypoint", options: { language: "Chinese", model: "test-model" } },
          ],
        },
        null,
        2,
      ),
    );

    const result = run(["language", "Korean"]);

    expect(result.status, result.stderr).toBe(0);
    const config = readConfig(configFile());
    expect(config.plugins).toHaveLength(1);
    expect(config.plugins[0]).toEqual({
      package: "opencode-waypoint",
      options: { language: "Korean", model: "test-model" },
    });
  });

  it("keeps the package value of a local clone entry", () => {
    fs.writeFileSync(
      configFile(),
      JSON.stringify({ plugins: [{ package: "./plugins/opencode-waypoint" }] }, null, 2),
    );

    const result = run(["language", "German"]);

    expect(result.status, result.stderr).toBe(0);
    const config = readConfig(configFile());
    expect(config.plugins).toEqual([
      { package: "./plugins/opencode-waypoint", options: { language: "German" } },
    ]);
  });

  it("adds a local entry when the plugin directory exists", () => {
    fs.mkdirSync(path.join(configDirectory, "plugins", "opencode-waypoint"), { recursive: true });

    const result = run(["language", "German"]);

    expect(result.status, result.stderr).toBe(0);
    const config = readConfig(configFile());
    expect(config.plugins).toEqual([
      { package: "./plugins/opencode-waypoint", options: { language: "German" } },
    ]);
  });

  it("creates the config directory and file when both are missing", () => {
    fs.rmSync(configDirectory, { recursive: true, force: true });

    const result = run(["language", "Italian"]);

    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(configDirectory)).toBe(true);
    expect(readConfig(configFile()).plugins).toEqual([
      { package: "opencode-waypoint", options: { language: "Italian" } },
    ]);
  });

  it("edits opencode.jsonc when it is the only config file", () => {
    fs.writeFileSync(configFile("opencode.jsonc"), '{ "mcp": {} }\n');

    const result = run(["language", "French"]);

    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(configFile())).toBe(false);
    const config = readConfig(configFile("opencode.jsonc"));
    expect(config.mcp).toEqual({});
    expect(config.plugins).toEqual([
      { package: "opencode-waypoint", options: { language: "French" } },
    ]);
  });

  it("prefers the file that already contains a waypoint entry", () => {
    const jsonc = configFile("opencode.jsonc");
    const json = configFile("opencode.json");
    fs.writeFileSync(jsonc, '{ "mcp": {} }\n');
    fs.writeFileSync(
      json,
      JSON.stringify({ plugins: [{ package: "opencode-waypoint" }] }, null, 2),
    );

    const result = run(["language", "Spanish"]);

    expect(result.status, result.stderr).toBe(0);
    expect(fs.readFileSync(jsonc, "utf8")).toBe('{ "mcp": {} }\n');
    expect(readConfig(json).plugins).toEqual([
      { package: "opencode-waypoint", options: { language: "Spanish" } },
    ]);
  });

  it("prefers opencode.jsonc when neither file has a waypoint entry", () => {
    const jsonc = configFile("opencode.jsonc");
    const json = configFile("opencode.json");
    fs.writeFileSync(jsonc, '{ "mcp": {} }\n');
    fs.writeFileSync(json, '{ "mcp": {} }\n');

    const result = run(["language", "Spanish"]);

    expect(result.status, result.stderr).toBe(0);
    expect(readConfig(jsonc).plugins).toEqual([
      { package: "opencode-waypoint", options: { language: "Spanish" } },
    ]);
    expect(fs.readFileSync(json, "utf8")).toBe('{ "mcp": {} }\n');
  });

  it("preserves comments, trailing commas and unrelated settings", () => {
    const jsonc = configFile("opencode.jsonc");
    const original = `{
  // keep this comment
  "plugins": [
    {
      "package": "opencode-waypoint", // the waypoint entry
      "options": { "language": "Chinese" },
    },
  ],
  "mcp": {},
}
`;
    fs.writeFileSync(jsonc, original);

    const result = run(["language", "Portuguese"]);

    expect(result.status, result.stderr).toBe(0);
    const text = fs.readFileSync(jsonc, "utf8");
    expect(text).toContain("// keep this comment");
    expect(text).toContain("// the waypoint entry");
    expect(text).toMatch(/},\s*\]/);
    expect(text).toContain('"mcp": {}');
    expect(readConfig(jsonc).plugins[0].options.language).toBe("Portuguese");
  });

  it("is idempotent and never duplicates the entry", () => {
    fs.writeFileSync(configFile(), `${JSON.stringify({ mcp: {} }, null, 2)}\n`);
    expect(run(["language", "Chinese"]).status).toBe(0);
    const first = fs.readFileSync(configFile(), "utf8");

    const second = run(["language", "Chinese"]);

    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toContain("already set");
    expect(fs.readFileSync(configFile(), "utf8")).toBe(first);
    expect(waypointEntries(readConfig(configFile()).plugins)).toHaveLength(1);
  });

  it("rejects a blank language without touching the config", () => {
    const original = '{ "mcp": {} }\n';
    fs.writeFileSync(configFile(), original);

    const blank = run(["language", "   "]);
    const empty = run(["language", ""]);

    expect(blank.status).toBe(1);
    expect(blank.stderr).toContain("must not be empty");
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain("must not be empty");
    expect(fs.readFileSync(configFile(), "utf8")).toBe(original);
  });

  it("rejects unknown commands and extra arguments", () => {
    const unknown = run(["bogus"]);
    const extra = run(["language", "Chinese", "Japanese"]);

    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("unknown command");
    expect(extra.status).toBe(1);
    expect(extra.stderr).toContain("unexpected argument");
  });

  it("fails on unparsable config without modifying it", () => {
    const original = '{ "plugins": [ }\n';
    fs.writeFileSync(configFile(), original);

    const result = run(["language", "Chinese"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("cannot parse");
    expect(fs.readFileSync(configFile(), "utf8")).toBe(original);
  });

  it("prints usage for --help", () => {
    const result = run(["--help"]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Usage: opencode-waypoint language");
  });
});
