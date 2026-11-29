#!/usr/bin/env node
// Set or print the waypoint interaction language in the global OpenCode config.
//
// Usage:
//   opencode-waypoint language              # print the configured language
//   opencode-waypoint language <language>   # write options.language on the plugin entry
//
// The config directory defaults to ~/.config/opencode and can be overridden with
// OPENCODE_CONFIG_DIR, which the tests use to run against a temporary directory.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import jsoncParser from "jsonc-parser";

const { applyEdits, modify, parse } = jsoncParser;

const PLUGIN_NAME = "opencode-waypoint";
const PLUGINS_KEY = "plugins";
const JSONC_FILE = "opencode.jsonc";
const JSON_FILE = "opencode.json";
const NOT_SET = "(not set)";

const USAGE = `Usage: opencode-waypoint language [<language>]

Without a language, print the configured interaction language, or "${NOT_SET}".
With a language, write it to the waypoint plugin entry's options.language in the
global OpenCode config. The value is used verbatim; quote it when it contains spaces.

The config directory defaults to ~/.config/opencode. Set OPENCODE_CONFIG_DIR to
use another directory.
`;

class UsageError extends Error {}

/** @param {string} value */
function expandHome(value) {
  if (value === "~") return os.homedir();
  if (/^~[/\\]/.test(value)) return path.join(os.homedir(), value.slice(2));
  return path.resolve(value);
}

function configDirectory() {
  const override = process.env.OPENCODE_CONFIG_DIR;
  if (override !== undefined && override.trim() !== "") return expandHome(override);
  return path.join(os.homedir(), ".config", "opencode");
}

/**
 * A package value points at waypoint when it is the npm name or a path whose
 * trailing segment is the plugin directory name.
 * @param {unknown} value
 */
function isWaypointPackage(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value === PLUGIN_NAME) return true;
  const segments = value
    .split(/[\\/]/)
    .filter((segment) => segment !== "" && segment !== ".");
  return segments.length > 0 && segments[segments.length - 1] === PLUGIN_NAME;
}

/**
 * @param {string} file
 * @returns {{ file: string, text: string, value: Record<string, unknown> }}
 */
function readConfig(file) {
  const text = fs.readFileSync(file, "utf8");
  const errors = [];
  const value = parse(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    throw new Error(`cannot parse ${file}: invalid JSONC at offset ${errors[0].offset}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`cannot use ${file}: the top level must be an object`);
  }
  return { file, text, value };
}

/**
 * @param {Record<string, unknown>} value
 * @param {string} file
 * @returns {unknown[] | undefined}
 */
function pluginsOf(value, file) {
  if (!Object.prototype.hasOwnProperty.call(value, PLUGINS_KEY)) return undefined;
  const plugins = value[PLUGINS_KEY];
  if (!Array.isArray(plugins)) {
    throw new Error(`cannot use ${file}: "${PLUGINS_KEY}" must be an array`);
  }
  return plugins;
}

/**
 * Find the waypoint entry and keep its original package value.
 * @param {Record<string, unknown>} value
 * @param {string} file
 * @returns {{ index: number, package: string, options: unknown } | null}
 */
function findWaypoint(value, file) {
  const plugins = pluginsOf(value, file);
  if (plugins === undefined) return null;

  for (let index = 0; index < plugins.length; index += 1) {
    const entry = plugins[index];
    if (typeof entry === "string") {
      if (isWaypointPackage(entry)) return { index, package: entry, options: undefined };
    } else if (
      entry !== null &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      typeof entry.package === "string" &&
      isWaypointPackage(entry.package)
    ) {
      return { index, package: entry.package, options: entry.options };
    }
  }
  return null;
}

/**
 * The configured language, or null when no waypoint entry sets one.
 * @param {Record<string, unknown>} value
 * @param {string} file
 */
function languageOf(value, file) {
  const found = findWaypoint(value, file);
  if (found === null) return null;
  const options = found.options;
  if (options === null || typeof options !== "object" || Array.isArray(options)) return null;
  const language = options.language;
  if (typeof language !== "string" || language.trim().length === 0) return null;
  return language;
}

/**
 * Pick the config file: a file that already has a waypoint entry wins, then
 * opencode.jsonc, then opencode.json, then a new opencode.json.
 * @param {string} directory
 * @returns {{ file: string, text: string, value: Record<string, unknown> }}
 */
function loadConfig(directory) {
  const candidates = [JSONC_FILE, JSON_FILE]
    .map((name) => path.join(directory, name))
    .filter((file) => fs.existsSync(file));

  const states = candidates.map((file) => {
    try {
      return { ...readConfig(file), error: undefined };
    } catch (error) {
      return { file, text: "", value: {}, error };
    }
  });

  for (const state of states) {
    if (state.error === undefined && findWaypoint(state.value, state.file) !== null) {
      return state;
    }
  }

  if (states.length > 0) {
    const preferred = states[0];
    if (preferred.error !== undefined) throw preferred.error;
    return preferred;
  }

  return { file: path.join(directory, JSON_FILE), text: "", value: {} };
}

/** Infer indentation and line endings so inserted JSON matches the file. */
function detectFormatting(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const match = text.match(/^([ \t]+)\S/m);
  const indent = match === null ? "  " : match[1];
  const insertSpaces = !indent.includes("\t");
  return { insertSpaces, tabSize: insertSpaces ? indent.length : 1, eol };
}

/**
 * @param {{ file: string, text: string, value: Record<string, unknown> }} config
 * @param {string} directory
 * @param {string} language
 * @returns {{ file: string, text: string }}
 */
function withLanguage(config, directory, language) {
  const { file, text, value } = config;
  const formatting = detectFormatting(text);
  const plugins = pluginsOf(value, file);
  const found = findWaypoint(value, file);

  if (found !== null) {
    const entry = plugins[found.index];

    if (typeof entry === "string") {
      const next = applyEdits(
        text,
        modify(text, [PLUGINS_KEY, found.index], { package: entry, options: { language } }, formatting),
      );
      return { file, text: next };
    }

    if (
      entry.options !== undefined &&
      (entry.options === null || typeof entry.options !== "object" || Array.isArray(entry.options))
    ) {
      throw new Error(`cannot use ${file}: "${PLUGINS_KEY}[${found.index}].options" must be an object`);
    }
    if (entry.options !== undefined && entry.options.language === language) {
      return { file, text };
    }

    const next = applyEdits(
      text,
      modify(text, [PLUGINS_KEY, found.index, "options", "language"], language, formatting),
    );
    return { file, text: next };
  }

  const localPlugin = path.join(directory, "plugins", PLUGIN_NAME);
  const packageName = fs.existsSync(localPlugin) ? `./plugins/${PLUGIN_NAME}` : PLUGIN_NAME;
  const entry = { package: packageName, options: { language } };

  const next =
    plugins === undefined
      ? applyEdits(text, modify(text, [PLUGINS_KEY], [entry], formatting))
      : applyEdits(text, modify(text, [PLUGINS_KEY, -1], entry, formatting));
  return { file, text: next };
}

/**
 * Write through a temporary file in the same directory, then replace the target.
 * @param {string} file
 * @param {string} text
 */
function writeAtomically(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${crypto.randomUUID()}.tmp`,
  );

  let mode;
  try {
    mode = fs.statSync(file).mode & 0o777;
  } catch {
    mode = undefined;
  }

  try {
    fs.writeFileSync(temp, text, mode === undefined ? undefined : { mode });
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

/** @param {string[]} argv */
function run(argv) {
  if (argv.length === 0) throw new UsageError("missing command");

  const [command, ...rest] = argv;
  if (command === "--help" || command === "-h") {
    console.log(USAGE.trimEnd());
    return;
  }
  if (command !== "language") throw new UsageError(`unknown command: ${command}`);
  if (rest.length > 1) throw new UsageError(`unexpected argument: ${rest[1]}`);

  if (rest.length === 1 && (rest[0] === "--help" || rest[0] === "-h")) {
    console.log(USAGE.trimEnd());
    return;
  }

  const language = rest[0];
  if (language !== undefined && language.startsWith("-")) {
    throw new UsageError(`unknown argument: ${language}`);
  }
  if (language !== undefined && language.trim().length === 0) {
    throw new UsageError("language must not be empty");
  }

  const directory = configDirectory();
  const config = loadConfig(directory);

  if (language === undefined) {
    console.log(languageOf(config.value, config.file) ?? NOT_SET);
    return;
  }

  const result = withLanguage(config, directory, language);
  if (result.text === config.text) {
    console.log(`language already set to ${language}`);
    return;
  }

  writeAtomically(result.file, result.text);
  console.log(`language set to ${language}`);
}

try {
  run(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`waypoint: ${message}`);
  if (error instanceof UsageError) console.error(USAGE.trimEnd());
  process.exitCode = 1;
}
