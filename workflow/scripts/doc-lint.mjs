#!/usr/bin/env node
/**
 * 文档度量 + 示例一致性。
 *
 * 度量只报数，不设限（防止"精简"退化成"压行数"）。
 * 示例一致性会失败：todo 骨架里的标题必须逐字是 §4.1 的四个。
 *
 * 用法：node workflow/scripts/doc-lint.mjs [--root <消费仓>] [--core <core 仓的 workflow/>]
 *   --root  消费仓根（缺省为当前目录）；只读 todo / plan / memory / AGENTS.md。
 *   --core  core 的 workflow 目录（缺省为脚本上一级）；读 templates/ 与 task-workflow.md。
 * 退出码：0 无违规；1 有示例一致性违规或根不像仓。
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { TODO_SECTIONS } from "./allowed-sections.mjs";

const argv = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const root = argOf("--root", process.cwd());
const core = argOf("--core", join(dirname(fileURLToPath(import.meta.url)), ".."));

// Reason: 根打错时静默报 0 会被当成"检查通过"，比报错更危险。
if (!existsSync(root)) {
  console.error(`✗ --root 不存在：${root}`);
  process.exit(1);
}
const looksLikeRepo =
  existsSync(join(root, ".git")) ||
  existsSync(join(root, "docs")) ||
  readdirSync(root).some((f) => /^todo-.*\.md$/.test(f));
if (!looksLikeRepo) {
  console.error(`✗ --root 不像仓根（无 .git / docs / todo-*.md）：${root}`);
  process.exit(1);
}
for (const rel of ["templates/todo.md", "task-workflow.md"]) {
  if (!existsSync(join(core, rel))) {
    console.error(`✗ --core 不像 core 仓的 workflow 目录（缺 ${rel}）：${core}`);
    process.exit(1);
  }
}

const ALLOWED = TODO_SECTIONS.map((h) => `## ${h}`);

const list = (dir, match) => {
  const full = join(root, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full)
    .filter((f) => match(f) && statSync(join(full, f)).isFile())
    .sort()
    .map((f) => (dir === "." ? f : `${dir}/${f}`));
};

const readFrom = (base, rel) => {
  const full = join(base, rel);
  return existsSync(full) ? readFileSync(full, "utf8").replace(/\r\n/g, "\n") : null;
};
const read = (rel) => readFrom(root, rel);
const readCore = (rel) => readFrom(core, rel);

const toLines = (text) => (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
const headings = (text) => toLines(text).filter((l) => /^## /.test(l));

// ---- 度量：报告行数与区块数，不做判断 ----
const targets = [
  ...list(".", (f) => /^todo-.*\.md$/.test(f)),
  ...list("docs/plan", (f) => f.endsWith(".md")),
  ...list("docs/memory", (f) => f.endsWith(".md")),
];

console.log("文档度量（只报数，不设限）");
if (targets.length === 0) {
  console.log("  （0 个文件）");
  // Reason: 0 个文件可能是合法的空仓，也可能是 --root 指错了子目录；留一条警告。
  console.warn("⚠ 未找到任何 todo / plan / memory；确认 --root 指向仓根");
}
for (const rel of targets) {
  const text = read(rel);
  const lineCount = toLines(text).length;
  console.log(`  ${rel}  ${lineCount} 行 / ${headings(text).length} 区块`);
}

// ---- 示例一致性：todo 骨架的标题必须逐字命中白名单 ----
const violations = [];
const report = (rel, line, text) =>
  violations.push(`${rel}:${line} 「${text.trim()}」不在白名单`);

// 1. todo 模板：整个文件的真实标题都要对
const todoTemplate = readCore("templates/todo.md");
toLines(todoTemplate).forEach((text, i) => {
  if (/^## /.test(text) && !ALLOWED.includes(text.trim())) report("templates/todo.md", i + 1, text);
});

// 2. 正文里的 todo 示例：只看"含 todo 标题"的围栏块，其它模板块不碰
const isTodoHeading = (text) => ALLOWED.some((a) => text.trim().startsWith(a));
const scanFences = (readFn, label) => {
  const text = readFn();
  if (!text) return;
  let inFence = false;
  let block = [];
  toLines(text).forEach((line, i) => {
    if (/^```/.test(line)) {
      if (!inFence) {
        inFence = true;
        block = [];
      } else {
        // Reason: 只有块内出现 todo 标题时才校验整块，§4.3/§12.1 的模板（## 状态 / ## 结果）不误报。
        if (block.some((b) => isTodoHeading(b.text))) {
          block.filter((b) => /^## /.test(b.text)).forEach((b) => {
            if (!ALLOWED.includes(b.text.trim())) report(label, b.line, b.text);
          });
        }
        inFence = false;
      }
      return;
    }
    if (inFence) block.push({ line: i + 1, text: line });
  });
};
scanFences(() => readCore("task-workflow.md"), "task-workflow.md");
scanFences(() => read("AGENTS.md"), "AGENTS.md");

console.log("示例一致性（todo 骨架标题逐字匹配 §4.1）");
if (violations.length === 0) {
  console.log("  ✓ 无违规");
} else {
  for (const v of violations) console.log(`  ✗ ${v}`);
  console.log(`\n${violations.length} 处违规`);
}
process.exit(violations.length === 0 ? 0 : 1);
