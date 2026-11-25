#!/usr/bin/env node
/**
 * 产出复核的输入包：任务 id、基点、从基点到工作区的 diff、未跟踪文件。
 *
 * 任务 id 必须显式传入：身份只来自人给的参数（或 `/review` 的 `$1`），
 * 不从 `git status` / 唯一 todo 推断。Git 在这里只负责范围（base..工作区）、
 * 未跟踪清单与状态展示。
 *
 * 用法：node workflow/scripts/review-bundle.mjs <task> [--root <dir>] [--out [file]]
 *   --root  消费仓根（缺省为当前目录）。
 *   --out   把包全文写到仓外文件，stdout 只打印摘要（任务 / 范围 / 包路径）。
 *           不带值（末尾，或下一个参数以 `-` 开头）时落
 *           `os.tmpdir()/review-bundle-<task>.md`。
 * 退出码：0 正常（即使 diff 为空）；1 缺任务 / 任务非法 / 未知选项 / --out 指向仓内。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const usage = (message) => {
  if (message) console.log(`错误：${message}`);
  console.log(
    `用法：node "${scriptPath}" <task> [--root <dir>] [--out [file]]\n` +
      "  <task>  必填，任务 id，须匹配 ^[A-Za-z0-9._-]+$\n" +
      "  --root  消费仓根（缺省为当前目录）\n" +
      "  --out   包写仓外文件；stdout 只打印摘要（任务 / 范围 / 包路径）\n" +
      "          不带值时落 os.tmpdir()/review-bundle-<task>.md",
  );
  process.exit(1);
};

const argv = process.argv.slice(2);
const opts = { root: process.cwd(), out: null, outAuto: false };
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "--root") {
    const value = argv[i + 1];
    if (!value || value.startsWith("-")) usage("--root 缺少值");
    opts.root = value;
    i++;
  } else if (arg === "--out") {
    const value = argv[i + 1];
    // 无值 = 末尾，或下一个参数是另一个选项（如 `--out --root .`）。
    if (value === undefined || value.startsWith("-")) {
      opts.outAuto = true;
    } else {
      opts.out = value;
      i++;
    }
  } else if (arg.startsWith("-")) {
    usage(`未知选项：${arg}`);
  } else {
    positional.push(arg);
  }
}

const task = positional[0];
if (!task) usage("缺少任务 id");
if (!/^[A-Za-z0-9._-]+$/.test(task)) {
  usage(`任务 id 非法：${task}（只允许字母、数字、点、下划线、连字符）`);
}

const rootAbs = resolve(opts.root);
const outAbs = opts.outAuto
  ? join(tmpdir(), `review-bundle-${task}.md`)
  : opts.out
    ? resolve(opts.out)
    : null;
if (outAbs) {
  const rel = relative(rootAbs, outAbs);
  const outside = rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  if (rel === "" || !outside) {
    usage(`--out 必须指向仓外文件：${outAbs} 在 ${rootAbs} 内`);
  }
}

const gitRaw = (args) => {
  try {
    return execFileSync("git", args, { cwd: opts.root, encoding: "utf8" });
  } catch {
    return "";
  }
};
const git = (args) => gitRaw(args).trim();

// 1. 基点：memory 里最近一条「基点 <sha>」，校验存在；否则 HEAD
const memoryPath = join(opts.root, "docs", "memory", `${task}.md`);
let base = "HEAD";
let baseNote = "memory 里没有「基点」记录，用 HEAD（只覆盖未提交部分）";
if (existsSync(memoryPath)) {
  const text = readFileSync(memoryPath, "utf8");
  const matches = [...text.matchAll(/基点\s+([0-9a-f]{7,40})/g)];
  if (matches.length) {
    const sha = matches[matches.length - 1][1];
    try {
      execFileSync("git", ["cat-file", "-e", `${sha}^{commit}`], {
        cwd: opts.root,
        stdio: "ignore",
      });
      base = sha;
      baseNote = `取自 memory 最后一条「基点 ${sha}」`;
    } catch {
      baseNote = `memory 里的基点 ${sha} 已不存在，回退 HEAD`;
    }
  }
}

const headSubject = git(["log", "-1", "--format=%h %s", base === "HEAD" ? "HEAD" : base]);

// 2. 包全文
const lines = [
  `任务：${task}`,
  `基点：${base}（${baseNote}）`,
  `基点 commit：${headSubject || "（无法解析）"}`,
  "",
  "=== git status ===",
  git(["status", "--short"]) || "（干净）",
];

const diff = git(["diff", base]);
lines.push("", `=== diff（${base}..工作区，含已暂存） ===`);
lines.push(diff || "（空——没有可复核的改动）");

const untracked = git(["ls-files", "--others", "--exclude-standard"]);
lines.push("", "=== 未跟踪文件（必须逐个 read 全文） ===");
lines.push(untracked || "（无）");
lines.push("", `复核结论第一行按 §9.4：模式：批次 / 收尾 ｜ 范围：${base}..工作区`);

const bundle = `${lines.join("\n")}\n`;

// 3. 输出：默认全文走 stdout；带 --out 时写文件并只打印摘要
if (!outAbs) {
  process.stdout.write(bundle);
} else {
  mkdirSync(dirname(outAbs), { recursive: true });
  writeFileSync(outAbs, bundle);
  const shownBase = baseNote.includes("回退") ? `${base}（${baseNote}）` : base;
  process.stdout.write(
    `任务：${task}\n` + `范围：${shownBase}..工作区\n` + `包：${outAbs}\n`,
  );
}
