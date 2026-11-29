#!/usr/bin/env node
// Install global/ into the OpenCode global plugin directory.
// Installation only: overwrite differing files at the same path and delete files
// in the target that the source does not have; idempotent.
//
// Usage:
//   node scripts/install.mjs                    # installs to ~/.config/opencode/plugins/opencode-waypoint
//   node scripts/install.mjs --target <dir>     # installs to <dir>/plugins/opencode-waypoint (for tests)
//
// Run by hand; do not wire it into npm lifecycle scripts (the script must not be named install).

import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import crypto from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(HERE, "..", "global");
const PLUGIN_DIRECTORY_NAME = "opencode-waypoint";
const DEFAULT_TARGET = path.join(os.homedir(), ".config", "opencode");

const USAGE = `Usage: node scripts/install.mjs [--target <dir>]

Mirror global/ into <dir>/plugins/${PLUGIN_DIRECTORY_NAME}/.
The directory defaults to ~/.config/opencode; --target points at a temporary directory for tests.
Installation overwrites differing files and deletes files in the target that the source does not have (that directory belongs to this plugin exclusively).
`;

/** @param {string} value */
function expandHome(value) {
  if (value === "~") return os.homedir();
  if (/^~[/\\]/.test(value)) return path.join(os.homedir(), value.slice(2));
  return path.resolve(value);
}

/** @param {string[]} argv */
function parseArgs(argv) {
  let target = DEFAULT_TARGET;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--target" || arg === "-t") {
      const value = argv[i + 1];
      if (!value || value.startsWith("-")) throw new Error("--target needs a directory");
      target = expandHome(value);
      i += 1;
    } else if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (!value) throw new Error("--target needs a directory");
      target = expandHome(value);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }

  return { target, help };
}

/**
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
      files.push(path.relative(base, full));
    } else {
      throw new Error(`unsupported entry type: ${full}`);
    }
  }
  return files.sort();
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function sameBytes(a, b) {
  if (!fs.existsSync(b)) return false;
  return fs.readFileSync(a).equals(fs.readFileSync(b));
}

/**
 * @param {string} source
 * @param {string} target
 */
function install(source, target) {
  const dest = path.join(target, "plugins", PLUGIN_DIRECTORY_NAME);

  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error(`source directory does not exist: ${source}`);
  }
  if (!fs.existsSync(path.join(source, "index.ts"))) {
    throw new Error(`source directory is missing index.ts: ${source}`);
  }
  if (fs.existsSync(target) && !fs.statSync(target).isDirectory()) {
    throw new Error(`target is not a directory: ${target}`);
  }
  if (fs.existsSync(dest) && !fs.statSync(dest).isDirectory()) {
    throw new Error(`target is not a directory: ${dest}`);
  }

  const sourceFiles = listFiles(source);
  const destFiles = fs.existsSync(dest) ? listFiles(dest) : [];
  const sourceSet = new Set(sourceFiles);

  const writes = sourceFiles.filter((rel) => !sameBytes(path.join(source, rel), path.join(dest, rel)));
  const removes = destFiles.filter((rel) => !sourceSet.has(rel));

  console.log(`waypoint: ${source} -> ${dest}`);

  if (writes.length === 0 && removes.length === 0) {
    console.log(`unchanged: ${sourceFiles.length} files`);
    return;
  }

  // Stage into a temporary directory first, then swap it in wholesale; on failure the target stays as it was, with no half-written plugin directory.
  const stage = `${dest}.stage-${process.pid}-${crypto.randomUUID()}`;
  const old = `${dest}.old-${process.pid}-${crypto.randomUUID()}`;
  let parked = false;

  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    for (const rel of sourceFiles) {
      const to = path.join(stage, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(source, rel), to);
    }
    if (fs.existsSync(dest)) {
      fs.renameSync(dest, old);
      parked = true;
    }
    fs.renameSync(stage, dest);
  } catch (err) {
    fs.rmSync(stage, { recursive: true, force: true });
    if (parked) {
      try {
        fs.renameSync(old, dest);
      } catch {
        // When restoring fails, keep the old directory so the scene can be inspected.
      }
    }
    throw err;
  }

  if (parked) fs.rmSync(old, { recursive: true, force: true });

  for (const rel of writes) console.log(`  + ${rel.split(path.sep).join("/")}`);
  for (const rel of removes) console.log(`  - ${rel.split(path.sep).join("/")}`);
  console.log(`installed: ${sourceFiles.length} files (${writes.length} written, ${removes.length} removed)`);
}

function main() {
  const { target, help } = parseArgs(process.argv.slice(2));
  if (help) {
    console.log(USAGE);
    return;
  }
  install(SOURCE, target);
}

try {
  main();
} catch (err) {
  console.error(`install: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
