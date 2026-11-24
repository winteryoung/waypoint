#!/usr/bin/env node
/**
 * 方案与脚手架的机械自检（v2：审批基准只有"一个状态"）。
 *
 * 只查可数的一致性；判断类问题（设计是否成立、验收是否可证伪）不归这里管。
 *
 * 用法：node workflow/scripts/precheck.mjs [task] [--root <dir>]
 *   --root  消费仓根（缺省为当前目录）；脚本从 core 仓全局调用时必须显式传。
 * 退出码：0 全部通过；1 有失败项。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { TODO_SECTIONS, REQUIRED_TODO_SECTIONS } from "./allowed-sections.mjs";

const argv = process.argv.slice(2);
let root = process.cwd();
const rest = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--root") {
    root = argv[++i] ?? root;
    continue;
  }
  rest.push(argv[i]);
}

// Reason: --root 打错（例如指向子目录）时会把"缺骨架"误报成通过，先确认它像个仓根。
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

let task = rest[0] ?? null;
if (!task) {
  const todos = readdirSync(root)
    .filter((f) => /^todo-.+\.md$/.test(f))
    .map((f) => f.replace(/^todo-|\.md$/g, ""));
  if (todos.length === 1) {
    task = todos[0];
  } else {
    console.error(
      todos.length
        ? `✗ 不传 task 时必须只有一个 todo，实际有：${todos.join("、")}`
        : "✗ 不传 task 时必须有一个 todo，当前没有",
    );
    process.exit(1);
  }
}

const results = [];
const pass = (name, detail = "") => results.push({ ok: true, name, detail });
const fail = (name, detail = "") => results.push({ ok: false, name, detail });
const skip = (name, detail = "") => results.push({ ok: true, skip: true, name, detail });

const read = (p) => {
  const full = join(root, p);
  if (!existsSync(full)) return null;
  return readFileSync(full, "utf8").replace(/\r\n/g, "\n");
};

const section = (text, heading) => {
  const start = text.indexOf(heading);
  if (start < 0) return "";
  const rest = text.slice(start + heading.length);
  const end = rest.indexOf("\n## ");
  return end < 0 ? rest : rest.slice(0, end);
};

const planPath = `docs/plan/${task}.md`;
const todoPath = `todo-${task}.md`;
const memoryPath = `docs/memory/${task}.md`;

const plan = read(planPath);
const todo = read(todoPath);
const memory = read(memoryPath);

const missing = [!plan && planPath, !todo && todoPath, !memory && memoryPath].filter(Boolean);
if (missing.length) {
  // 不提前退出：缺骨架时仍把能查的查完，一次报全，避免"修一个红一个"来回跑。
  fail("骨架存在", `缺少 ${missing.join("、")}`);
}

// 1. 指针闭环：todo ↔ plan 互相指向，且文件存在
if (!plan || !todo) {
  skip("指针闭环", "缺骨架，跳过");
} else {
  const todoPoints = new RegExp(`docs/plan/${task}\\.md`).test(todo);
  const planPointsBack = /todo-/.test(plan.split("\n").slice(0, 5).join("\n"));
  if (todoPoints && planPointsBack) {
    pass("指针闭环", `todo ↔ ${planPath}`);
  } else {
    fail("指针闭环", `${!todoPoints ? "todo 没指向 plan" : ""}${!planPointsBack ? "plan 头部没指向 todo" : ""}`);
  }
}

// 2. 状态：只有"草案 / 定稿"两个词；定稿必须有"方案复核：通过"的记录
if (!plan || !todo) {
  skip("状态一致", "缺骨架，跳过");
} else {
  const planHead = plan.split("\n").filter((l) => l.startsWith("> ")).join("\n");
  const planState = (planHead.match(/状态：\s*([^｜\n]+)/)?.[1] ?? "").trim();
  const planSettled = /^定稿/.test(planState);
  const planDraft = /^草案/.test(planState);
  if (!planSettled && !planDraft) {
    fail("plan 状态", `状态应是"草案"或"定稿"，实际是「${planState || "未写"}」`);
  } else {
    // todo 的方案行必须标同一个状态
    const todoState = (todo.match(/`docs\/plan\/[^\n]*?（([^）]*)）/)?.[1] ?? "").trim();
    const todoMatches = planSettled ? /定稿/.test(todoState) : /草案/.test(todoState);
    if (!todoMatches) {
      fail("状态一致", `plan 是「${planState}」，todo 方案行写的是「${todoState || "未写"}」`);
    } else if (!planSettled) {
      pass("状态一致", "两边都是草案");
    } else {
      const reviewLog = section(memory ?? "", "## 复核记录");
      if (/方案复核：通过/.test(reviewLog)) {
        pass("状态一致", "两边都是定稿，且复核记录里有「方案复核：通过」");
      } else {
        fail("状态一致", "plan 标了定稿，但 memory 复核记录里没有「方案复核：通过」");
      }
    }
  }
}

// 3. todo 的区块白名单：多出即失败；`## 后续待办` 强制存在（空着写 `- 无`）
if (!todo) {
  skip("todo 区块", "缺 todo，跳过");
} else {
  const headings = [...todo.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
  const extra = headings.filter((h) => !TODO_SECTIONS.includes(h));
  const absent = REQUIRED_TODO_SECTIONS.filter((h) => !headings.includes(h));
  const problems = [];
  if (extra.length) {
    problems.push(`多出 ${extra.map((h) => `「${h}」`).join("、")} —— 方案内容该归 plan §7.2`);
  }
  if (absent.length) {
    problems.push(`缺 ${absent.map((h) => `「${h}」`).join("、")} —— 空着写 - 无（§7.3）`);
  }
  if (problems.length) {
    fail("todo 区块", problems.join("；"));
  } else {
    pass("todo 区块", headings.join(" / "));
  }
}

report();

function report() {
  for (const r of results) {
    const mark = r.ok ? (r.skip ? "–" : "✓") : "✗";
    console.log(`${mark} ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  }
  const bad = results.filter((r) => !r.ok).length;
  const skipped = results.filter((r) => r.skip).length;
  const notes = skipped ? `${skipped} 项跳过` : "";
  console.log(
    bad === 0
      ? `\n全部通过${notes ? `（${notes}）` : ""}`
      : `\n${bad} 项未通过${notes ? `，${notes}` : ""}`,
  );
  process.exit(bad === 0 ? 0 : 1);
}
