#!/usr/bin/env node
// 把 global/plugins/waypoint/ 安装到 opencode 全局插件目录。
// 只做安装：同路径覆盖不同文件、删除目标里源没有的文件；幂等。
//
// 用法：
//   node scripts/install.mjs                    # 装到 ~/.config/opencode/plugins/waypoint
//   node scripts/install.mjs --target <目录>    # 装到 <目录>/plugins/waypoint（测试用）
//
// 由人手动运行；不要接进 npm 生命周期（脚本名不能叫 install）。

import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import crypto from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(HERE, "..", "global", "plugins", "waypoint");
const DEFAULT_TARGET = path.join(os.homedir(), ".config", "opencode");

const USAGE = `用法: node scripts/install.mjs [--target <目录>]

把 global/plugins/waypoint/ 镜像到 <目录>/plugins/waypoint/。
目录默认是 ~/.config/opencode；--target 用来指向临时目录做测试。
安装会覆盖不同文件、删除目标里源没有的文件（该目录归本插件独占）。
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
      if (!value || value.startsWith("-")) throw new Error("--target 需要一个目录");
      target = expandHome(value);
      i += 1;
    } else if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (!value) throw new Error("--target 需要一个目录");
      target = expandHome(value);
    } else {
      throw new Error(`未知参数：${arg}`);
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
      throw new Error(`不支持的文件类型：${full}`);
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
  const dest = path.join(target, "plugins", "waypoint");

  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error(`源目录不存在：${source}`);
  }
  if (!fs.existsSync(path.join(source, "index.ts"))) {
    throw new Error(`源目录缺少 index.ts：${source}`);
  }
  if (fs.existsSync(target) && !fs.statSync(target).isDirectory()) {
    throw new Error(`目标不是目录：${target}`);
  }
  if (fs.existsSync(dest) && !fs.statSync(dest).isDirectory()) {
    throw new Error(`目标不是目录：${dest}`);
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

  // 先拼到临时目录，再整体换位；中途失败时目标保持原样，不留下半个插件目录。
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
        // 恢复失败时保留 old 目录，让现场可查。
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
