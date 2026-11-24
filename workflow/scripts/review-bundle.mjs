#!/usr/bin/env node
/**
 * 产出复核的输入包：任务 id、基点、从基点到工作区的 diff、未跟踪文件。
 *
 * 为什么需要它：code-reviewer 没有 shell，diff 必须在命令展开时算好注入；
 * 而"基点"要看任务 memory 里的「基点 <sha>」记录，不能靠 diff 自己判断。
 *
 * 用法：node workflow/scripts/review-bundle.mjs [task] [--root <dir>]
 *   --root  消费仓根（缺省为当前目录）。
 * 退出码：0 正常（即使 diff 为空）；1 无法确定任务且没有唯一 todo。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);

const argv = process.argv.slice(2);
const rootIndex = argv.indexOf("--root");
const root =
  rootIndex >= 0 && argv[rootIndex + 1]
    ? argv[rootIndex + 1]
    : process.cwd();
const rest =
  rootIndex >= 0 ? argv.filter((_, i) => i !== rootIndex && i !== rootIndex + 1) : argv;
const gitRaw = (args) => {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" });
  } catch {
    return "";
  }
};
const git = (args) => gitRaw(args).trim();

const stemOf = (p) => {
  let m = p.match(/(?:^|\/)todo-(.+)\.md$/);
  if (m) return m[1];
  m = p.match(/(?:^|\/)docs\/(?:plan|memory)\/(.+)\.md$/);
  if (m) return m[1];
  return null;
};

// 1. 任务：优先取本批改动里的 stem；否则取唯一的 todo
// Reason: 不能用 trim 过的输出——status 第一行的状态列以空格开头，trim 会把路径切错。
const changed = gitRaw(["status", "--porcelain"])
  .split("\n")
  .map((line) => line.slice(3).trim())
  .filter(Boolean);
const stems = [...new Set(changed.map(stemOf).filter(Boolean))];
let task = rest[0] ?? null;
if (!task && stems.length === 1) task = stems[0];

if (!task) {
  const todos = readdirSync(root).filter((f) => /^todo-.+\.md$/.test(f));
  if (todos.length === 1) task = todos[0].replace(/^todo-|\.md$/g, "");
}

if (!task) {
  console.log("任务：无法确定（改动涉及多个任务）");
  console.log(`候选：${stems.join("、") || "（无）"}`);
  console.log(`请改用 \`node "${scriptPath}" <task> --root .\`，或在命令里指定。`);
  process.exit(1);
}

// 2. 基点：memory 里最近一条「基点 <sha>」，校验存在；否则 HEAD
const memoryPath = join(root, "docs", "memory", `${task}.md`);
let base = "HEAD";
let baseNote = "memory 里没有「基点」记录，用 HEAD（只覆盖未提交部分）";
if (existsSync(memoryPath)) {
  const text = readFileSync(memoryPath, "utf8");
  const matches = [...text.matchAll(/基点\s+([0-9a-f]{7,40})/g)];
  if (matches.length) {
    const sha = matches[matches.length - 1][1];
    try {
      execFileSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: root, stdio: "ignore" });
      base = sha;
      baseNote = `取自 memory 最后一条「基点 ${sha}」`;
    } catch {
      baseNote = `memory 里的基点 ${sha} 已不存在，回退 HEAD`;
    }
  }
}

const headSubject = git(["log", "-1", "--format=%h %s", base === "HEAD" ? "HEAD" : base]);
console.log(`任务：${task}`);
console.log(`基点：${base}（${baseNote}）`);
console.log(`基点 commit：${headSubject || "（无法解析）"}`);

// 3. diff 与未跟踪文件
console.log("\n=== git status ===");
console.log(git(["status", "--short"]) || "（干净）");

const diff = git(["diff", base]);
console.log(`\n=== diff（${base}..工作区，含已暂存） ===`);
console.log(diff || "（空——没有可复核的改动）");

const untracked = git(["ls-files", "--others", "--exclude-standard"]);
console.log("\n=== 未跟踪文件（必须逐个 read 全文） ===");
console.log(untracked || "（无）");

console.log("\n复核结论第一行必须写明：范围：%s..工作区", base);
