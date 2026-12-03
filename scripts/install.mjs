#!/usr/bin/env node
// Install global/ into the OpenCode global plugin directory.
// Installation only: overwrite differing files at the same path and delete files
// in the target that the source does not have; idempotent.
//
// The target directory is mirrored in place, one file at a time, instead of being
// renamed wholesale: a running OpenCode keeps handles on the plugin directory (and
// its subdirectories) on Windows, so the directory itself cannot be renamed or
// deleted while it is loaded. Individual files can still be replaced atomically.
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
 * Replace a file through a temporary sibling, so the destination is never
 * observed half-written; renaming a file works even when its directory is held
 * open by another process.
 * @param {string} from
 * @param {string} to
 */
function replaceFile(from, to) {
  const temporary = `${to}.${process.pid}-${crypto.randomUUID()}.tmp`;
  try {
    fs.copyFileSync(from, temporary);
    fs.renameSync(temporary, to);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

/**
 * @param {string} dir
 * @param {string} [base]
 * @returns {string[]}
 */
function listDirectories(dir, base = dir) {
  const directories = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    directories.push(path.relative(base, full));
    directories.push(...listDirectories(full, base));
  }
  return directories;
}

/**
 * Remove directories the source does not have, deepest first. A directory still
 * held open by the host is left in place: it is empty and harmless.
 * @param {string} dest
 * @param {Set<string>} keep
 */
function pruneDirectories(dest, keep) {
  const removable = listDirectories(dest)
    .sort((a, b) => b.split(path.sep).length - a.split(path.sep).length)
    .filter((rel) => !keep.has(rel));

  for (const rel of removable) {
    try {
      fs.rmdirSync(path.join(dest, rel));
    } catch (err) {
      const code = /** @type {NodeJS.ErrnoException} */ (err).code;
      if (code === "ENOTEMPTY" || code === "EEXIST" || code === "ENOENT") continue;
      if (code === "EPERM" || code === "EACCES" || code === "EBUSY") continue;
      throw err;
    }
  }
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

  // Stage the complete new tree first, so a missing source or a copy error never
  // touches the target; then mirror the staged files into the target in place.
  const stage = `${dest}.stage-${process.pid}-${crypto.randomUUID()}`;
  const keepDirectories = new Set(
    sourceFiles.map((rel) => path.dirname(rel)).filter((rel) => rel !== "."),
  );

  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    for (const rel of sourceFiles) {
      const to = path.join(stage, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(source, rel), to);
    }

    fs.mkdirSync(dest, { recursive: true });
    for (const rel of writes) {
      const to = path.join(dest, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      replaceFile(path.join(stage, rel), to);
    }
    for (const rel of removes) fs.rmSync(path.join(dest, rel), { force: true });
    pruneDirectories(dest, keepDirectories);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }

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
