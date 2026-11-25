#!/usr/bin/env node
/**
 * plan 的覆盖闭环自检（plan-lint）。
 *
 * 只查「写下来的东西自洽」，不查「覆盖完整」：清单或 token 写「无」，
 * 对应检查直接绿。语义判断仍归方案复核。
 *
 * 用法：
 *   node workflow/scripts/plan-lint.mjs [task | <plan 路径>] [--root <dir>] [--done A,C]
 *   --root  仓根（缺省为当前目录）；显式路径相对它解析
 *   --done  已完成清理的批次；只对该批的旧 token 判阻塞（清理批收尾时用）
 * 退出码：0 无阻塞；1 有阻塞。
 */
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, isAbsolute, relative, dirname } from "node:path";
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
let root = process.cwd();
let doneArg = "";
const rest = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--root") {
    root = argv[++i] ?? root;
    continue;
  }
  if (argv[i] === "--done") {
    doneArg = argv[++i] ?? "";
    continue;
  }
  rest.push(argv[i]);
}

if (!existsSync(root)) {
  console.error(`✗ --root 不存在：${root}`);
  process.exit(1);
}

const resolvePlan = () => {
  const arg = rest[0];
  if (arg && (arg.endsWith(".md") || /[\\/]/.test(arg))) {
    return isAbsolute(arg) ? arg : join(root, arg);
  }
  if (arg) return join(root, "docs/plan", `${arg}.md`);
  const todos = readdirSync(root).filter((f) => /^todo-.+\.md$/.test(f));
  if (todos.length !== 1) {
    console.error(
      todos.length
        ? `✗ 不传 target 时必须只有一个 todo，实际有：${todos.join("、")}`
        : "✗ 不传 target 时必须有一个 todo 或显式 plan 路径",
    );
    process.exit(1);
  }
  return join(root, "docs/plan", `${todos[0].replace(/^todo-|\.md$/g, "")}.md`);
};

const planFile = resolvePlan();
if (!existsSync(planFile)) {
  console.error(`✗ 找不到 plan：${planFile}`);
  process.exit(1);
}
const planText = readFileSync(planFile, "utf8").replace(/\r\n/g, "\n");
const done = new Set(doneArg.split(/[,\s]+/).filter(Boolean));

const results = [];
const add = (level, name, detail = "") => results.push({ level, name, detail });

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const section = (text, name) => {
  const re = new RegExp(`^## ${escapeRe(name)}[ \\t]*$`, "m");
  const m = re.exec(text);
  if (!m) return null;
  const start = m.index + m[0].length;
  const body = text.slice(start);
  const next = body.search(/^## /m);
  return next < 0 ? body : body.slice(0, next);
};

// Reason: GFM 先按未转义竖线切列、再解析单元格内容，所以 `\|` 是内容里的竖线，裸写竖线就是分隔符。
const splitRow = (line) => {
  const s = line.trim();
  const cells = [];
  let cur = "";
  let sep = false; // 上一个字符是不是未转义的分隔竖线
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== "|") {
      cur += ch;
      sep = false;
      continue;
    }
    const n = (cur.match(/\\+$/) ?? [""])[0].length;
    if (n % 2 === 1) {
      // 奇数个反斜杠：最后一个转义了竖线，属于单元格内容
      cur = `${cur.slice(0, -1)}|`;
      sep = false;
      continue;
    }
    if (n >= 2) cur = cur.slice(0, -1); // `\\|`：反斜杠 + 分隔符
    cells.push(cur.trim());
    cur = "";
    sep = true;
  }
  cells.push(cur.trim());
  if (s.startsWith("|") && cells.length > 1) cells.shift();
  if (sep) cells.pop();
  return cells;
};
const isSeparator = (line) => /^\|?[\s:|-]+\|?$/.test(line.trim()) && line.includes("-");
const table = (s) => {
  if (s == null) return null;
  const rows = s.split("\n").filter((l) => l.trim().startsWith("|"));
  if (rows.length < 2) return null;
  return {
    header: splitRow(rows[0]),
    body: rows.slice(1).filter((l) => !isSeparator(l)).map(splitRow),
  };
};

const norm = (s) => s.replace(/\s+/g, "");
const findCol = (header, ...names) =>
  header.findIndex((h) => names.some((n) => norm(h).startsWith(norm(n))));

const SECTIONS = ["决策", "变更清单", "旧 token", "未验证假设", "批次", "对外契约"];
const sections = Object.fromEntries(SECTIONS.map((n) => [n, section(planText, n)]));

// 缺块是警告，不是跳过：模板里有，删了要补。
for (const name of SECTIONS) {
  if (sections[name] == null) add("suggest", "缺块", `缺「${name}」块（模板里有，删了要补）`);
}

const batchTable = table(sections["批次"]);
const changeTable = table(sections["变更清单"]);
const tokenTable = table(sections["旧 token"]);
const assumptionTable = table(sections["未验证假设"]);
const decisionTable = table(sections["决策"]);
const contractTable = table(sections["对外契约"]);

// 列数多于表头通常是裸写竖线：只提示，不改退出码（真多列与写错无法区分）。
for (const [name, t] of [
  ["决策", decisionTable],
  ["批次", batchTable],
  ["变更清单", changeTable],
  ["旧 token", tokenTable],
  ["未验证假设", assumptionTable],
]) {
  if (!t) continue;
  t.body.forEach((r, i) => {
    if (r.length > t.header.length) {
      add(
        "suggest",
        "表格宽度",
        `「${name}」第 ${i + 1} 行有 ${r.length} 列，多于表头 ${t.header.length} 列（单元格里可能有未转义的竖线）`,
      );
    }
  });
}

const batchIds = batchTable
  ? new Set(batchTable.body.map((r) => (r[0] ?? "").trim()).filter(Boolean))
  : null;

// 块在、表格不在：不能静默跳过，否则文字顶替表格也会全绿。
const bodyOf = (s) => (s == null ? null : s.replace(/<!--[\s\S]*?-->/g, "").trim());
const isNone = (s) => {
  const b = bodyOf(s);
  return b === "" || /^(?:-\s*)?无$/.test(b);
};
for (const [name, t] of [
  ["变更清单", changeTable],
  ["旧 token", tokenTable],
  ["未验证假设", assumptionTable],
]) {
  if (sections[name] != null && !t && !isNone(sections[name])) {
    add("suggest", "表格形状", `「${name}」没有可解析的表格`);
  }
}
if (sections["批次"] != null && !batchTable) add("suggest", "表格形状", "「批次」没有可解析的表格");
if (sections["决策"] != null && !decisionTable) add("suggest", "表格形状", "「决策」没有可解析的表格");

const splitBatches = (cell) => (cell ?? "").split(/[、,，/\s]+/).map((b) => b.trim()).filter(Boolean);

// ---- P1 批次闭环 ----
if (batchIds) {
  const before = results.length;
  const refs = [];
  if (changeTable) {
    const bi = findCol(changeTable.header, "批次");
    if (bi < 0) add("suggest", "P1 批次闭环", "变更清单缺「批次」列");
    else
      changeTable.body.forEach((r, i) =>
        splitBatches(r[bi]).forEach((b) => refs.push({ where: `变更清单第 ${i + 1} 行`, b })),
      );
  }
  if (tokenTable) {
    const ci = findCol(tokenTable.header, "清理批");
    if (ci < 0) add("suggest", "P1 批次闭环", "旧 token 表缺「清理批」列");
    else
      tokenTable.body.forEach((r, i) =>
        splitBatches(r[ci]).forEach((b) => refs.push({ where: `旧 token 第 ${i + 1} 行`, b })),
      );
  }
  for (const { where, b } of refs) {
    if (!batchIds.has(b)) add("block", "P1 批次闭环", `${where}批号「${b}」不在批次表`);
  }
  if (results.length === before) add("pass", "P1 批次闭环", `${refs.length} 处批次引用都在批次表`);
}

// ---- P2 物件存在 ----
if (changeTable) {
  const before = results.length;
  const oi = findCol(changeTable.header, "物件");
  const ti = findCol(changeTable.header, "类型");
  if (oi < 0 || ti < 0) {
    add("suggest", "P2 物件存在", "变更清单缺「物件」或「类型」列");
  } else {
    changeTable.body.forEach((r, i) => {
      const type = (r[ti] ?? "").trim();
      if (!type) {
        add("suggest", "P2 物件存在", `第 ${i + 1} 行缺类型`);
        return;
      }
      const kind = ["文件", "接口", "数据", "配置"].find((k) => type.startsWith(k));
      if (!kind) {
        add("suggest", "P2 物件存在", `第 ${i + 1} 行类型「${type}」不在 文件/接口/数据/配置 内，未查路径`);
        return;
      }
      if (kind !== "文件") return;
      let cell = (r[oi] ?? "").replace(/`/g, "").trim();
      if (!cell || /[<>…]/.test(cell)) {
        add("suggest", "P2 物件存在", `第 ${i + 1} 行物件未填或仍是占位：${cell || "（空）"}`);
        return;
      }
      const marker = cell.match(/\((new|deleted-by:[^)]+)\)\s*$/);
      if (marker) cell = cell.slice(0, marker.index).trim();
      const exists = existsSync(isAbsolute(cell) ? cell : join(root, cell));
      if (marker) {
        if (marker[1] === "new" && exists) {
          add("suggest", "P2 物件存在", `第 ${i + 1} 行标了 (new) 但已存在：${cell}`);
        }
        if (marker[1].startsWith("deleted-by:") && exists) {
          add("suggest", "P2 物件存在", `第 ${i + 1} 行标了 ${marker[1]} 但文件仍在：${cell}`);
        }
      } else if (!exists) {
        add("block", "P2 物件存在", `第 ${i + 1} 行路径不存在：${cell}`);
      }
    });
    if (results.length === before) add("pass", "P2 物件存在", "文件物件都在");
  }
}

// ---- P3 旧 token ----
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  ".gradle",
  "coverage",
  ".next",
  ".nuxt",
  "vendor",
]);
const LOCK = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|composer\.lock|go\.sum)$/;
const isTaskPath = (rel) =>
  /^todo-[^/]+\.md$/.test(rel) || rel.startsWith("docs/plan/") || rel.startsWith("docs/memory/");

const walk = (dir, base, out) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full, base, out);
      continue;
    }
    if (e.isFile()) out.push(relative(base, full).replace(/\\/g, "/"));
  }
  return out;
};

const readText = (abs) => {
  try {
    const buf = readFileSync(abs);
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
};

let scope = null;
const loadScope = () => {
  if (scope) return scope;
  const git = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const rels = git.status === 0 ? git.stdout.split("\0").filter(Boolean) : walk(root, root, []);
  const relPlan = relative(root, planFile).replace(/\\/g, "/");
  scope = rels
    .filter((rel) => rel && rel !== relPlan && !isTaskPath(rel) && !LOCK.test(rel))
    .map((rel) => ({ rel, abs: join(root, rel) }))
    .filter(({ abs }) => {
      try {
        const st = statSync(abs);
        return st.isFile() && st.size <= 1024 * 1024;
      } catch {
        return false;
      }
    })
    .map(({ rel, abs }) => ({ rel, text: readText(abs) }))
    .filter((f) => f.text != null);
  return scope;
};

const findHit = (files, token) => {
  if (token.replace(/\/$/, "").includes("/")) {
    return files.find((f) => f.text.includes(token))?.rel ?? null;
  }
  const re = new RegExp(`(^|[^/])${escapeRe(token)}`, "m");
  return files.find((f) => re.test(f.text))?.rel ?? null;
};

if (tokenTable) {
  const before = results.length;
  const ti = findCol(tokenTable.header, "旧token");
  const ci = findCol(tokenTable.header, "清理批");
  if (ti < 0 || ci < 0) {
    add("suggest", "P3 旧 token", "旧 token 表缺「旧 token」或「清理批」列");
  } else {
    const files = loadScope();
    tokenTable.body.forEach((r, i) => {
      const token = (r[ti] ?? "").replace(/`/g, "").trim();
      if (!token || /[<>…]/.test(token)) return;
      const batch = (r[ci] ?? "").trim();
      const hit = findHit(files, token);
      if (!batch) {
        add("suggest", "P3 旧 token", `第 ${i + 1} 行缺清理批：${token}`);
        return;
      }
      const finished = splitBatches(batch).some((b) => done.has(b));
      if (finished) {
        if (hit) add("block", "P3 旧 token", `清理批 ${batch} 已完成，但 ${token} 仍命中 ${hit}`);
      } else if (!hit) {
        add("suggest", "P3 旧 token", `${token} 已查不到（清理批 ${batch} 未完成，确认这行是否还必要）`);
      }
    });
    if (results.length === before) add("pass", "P3 旧 token", `${tokenTable.body.length} 条，无阻塞`);
  }
}

// ---- P4 验收形状 ----
if (batchTable) {
  const before = results.length;
  const ai = findCol(batchTable.header, "验收");
  if (ai < 0) {
    add("suggest", "P4 验收形状", "批次表缺「验收标准」列");
  } else {
    batchTable.body.forEach((r, i) => {
      const cell = (r[ai] ?? "").trim();
      const batch = (r[0] ?? "").trim() || `第 ${i + 1} 行`;
      if (!cell || cell === "-" || cell === "—") {
        add("suggest", "P4 验收形状", `批次 ${batch} 验收为空`);
        return;
      }
      if (!/[`\d/§]/.test(cell.replace(/<[^>]*>/g, ""))) {
        add("suggest", "P4 验收形状", `批次 ${batch} 缺可核对信号（命令 / 路径 / 数字）`);
      }
      if (/结论不变/.test(cell) && !/(基线|旧|原|之前)/.test(cell)) {
        add("suggest", "P4 验收形状", `批次 ${batch}「结论不变」缺基线`);
      }
    });
    if (results.length === before) add("pass", "P4 验收形状", "都有可核对信号");
  }
}

// ---- P5 禁止占位 ----
const PLACEHOLDERS = [/TBD/i, /待定/, /见后批/, /以后处理/];
const POINTER = /(?:→|->|详见|见)?\s*`?todo-[^\s，。；;`]+`?/g;
const scanCells = [];
if (decisionTable) {
  decisionTable.body.forEach((r, i) =>
    r.forEach((cell) => scanCells.push({ where: `决策第 ${i + 1} 行`, cell })),
  );
}
if (batchTable) {
  const ai = findCol(batchTable.header, "验收");
  if (ai >= 0) {
    batchTable.body.forEach((r, i) =>
      scanCells.push({ where: `批次 ${(r[0] ?? "").trim() || i + 1} 验收`, cell: r[ai] ?? "" }),
    );
  }
}
if (changeTable) {
  changeTable.body.forEach((r, i) =>
    r.forEach((cell) => scanCells.push({ where: `变更清单第 ${i + 1} 行`, cell })),
  );
}
{
  const before = results.length;
  for (const { where, cell } of scanCells) {
    const cleaned = (cell ?? "").replace(POINTER, "");
    if (PLACEHOLDERS.some((re) => re.test(cleaned))) {
      add("block", "P5 禁止占位", `${where}：${(cell ?? "").trim()}`);
    }
  }
  if (results.length === before) add("pass", "P5 禁止占位", "无占位词");
}

// ---- P6 假设有形 ----
if (assumptionTable) {
  const before = results.length;
  const hi = findCol(assumptionTable.header, "假设");
  const vi = findCol(assumptionTable.header, "验证方式");
  const bi = findCol(assumptionTable.header, "触发批");
  if (hi < 0 || vi < 0 || bi < 0) {
    add("suggest", "P6 假设有形", "未验证假设表缺「假设」「验证方式」或「触发批」列");
  } else {
    assumptionTable.body.forEach((r, i) => {
      if (!(r[hi] ?? "").trim()) return;
      const missing = [];
      if (!(r[vi] ?? "").trim()) missing.push("验证方式");
      if (!(r[bi] ?? "").trim()) missing.push("触发批");
      if (missing.length) add("suggest", "P6 假设有形", `第 ${i + 1} 行缺${missing.join("、")}`);
    });
    if (results.length === before) add("pass", "P6 假设有形", "每行都有验证方式与触发批");
  }
}

// ---- P7 对外契约 ----
// 严重度：批次悬空与占位是阻塞（程序能证实的矛盾），其余（表形 / 编号 / 面 / 兼容性 / 破坏行去向）只建议。
const CONTRACT_HEADER = ["编号", "面", "变更前", "变更后", "消费者", "兼容性", "批次"];
const CONTRACT_FACES = ["API", "页面", "数据", "外部资源", "工具·CLI", "配置"];
const CONTRACT_COMPATS = ["兼容", "新增", "破坏"];
const CONTRACT_PLACEHOLDERS = [/TBD/i, /待定/, /以后处理/];
// Reason: 泛型（Map<string, Item>）与行内省略号是正常写法，只有「整格就是占位符」才算没填。
const CONTRACT_WHOLE_PLACEHOLDER = /^(?:<[^<>]*>|…+|\.\.\.)$/;
if (sections["对外契约"] != null && !isNone(sections["对外契约"])) {
  const before = results.length;
  if (!contractTable) {
    add("suggest", "P7 对外契约", "「对外契约」没有可解析的表格");
  } else {
    const headerOk =
      contractTable.header.length === CONTRACT_HEADER.length &&
      contractTable.header.every((h, k) => h === CONTRACT_HEADER[k]);
    if (!headerOk) {
      // 表头不符只报一条：列位不可信，后面依赖列的检查全跳过，免得级联误报。
      add(
        "suggest",
        "P7 对外契约",
        `表头须逐字是 ${CONTRACT_HEADER.join(" / ")}，实际是 ${contractTable.header.join(" / ")}`,
      );
    }
    const seenIds = new Set();
    if (contractTable.body.length === 0) {
      add("suggest", "P7 对外契约", "只有表头没有数据行；没有就写「- 无」");
    }
    contractTable.body.forEach((r, i) => {
      const at = `第 ${i + 1} 行`;
      if (r.every((cell) => !(cell ?? "").trim())) return; // 空行不报
      for (const cell of r) {
        const v = (cell ?? "").trim();
        if (
          CONTRACT_PLACEHOLDERS.some((re) => re.test(v)) ||
          CONTRACT_WHOLE_PLACEHOLDER.test(v)
        ) {
          add("block", "P7 对外契约", `${at}仍是占位：${v}`);
          break;
        }
      }
      if (!headerOk) return;
      if (r.length !== contractTable.header.length) {
        add("suggest", "P7 对外契约", `${at}有 ${r.length} 列，与表头 ${contractTable.header.length} 列不一致`);
        return;
      }
      const id = (r[0] ?? "").replace(/`/g, "").trim();
      if (!id) add("suggest", "P7 对外契约", `${at}编号为空`);
      else if (seenIds.has(id)) add("suggest", "P7 对外契约", `${at}编号「${id}」重复`);
      else seenIds.add(id);
      const face = (r[1] ?? "").trim();
      if (!CONTRACT_FACES.includes(face)) {
        add("suggest", "P7 对外契约", `${at}面「${face}」不在 ${CONTRACT_FACES.join(" / ")} 内`);
      }
      const compat = (r[5] ?? "").trim();
      if (!CONTRACT_COMPATS.includes(compat)) {
        const hint = /[（(]/.test(compat) ? "（带括号的写法按逐字取值）" : "";
        add(
          "suggest",
          "P7 对外契约",
          `${at}兼容性「${compat}」不在 ${CONTRACT_COMPATS.join(" / ")} 内${hint}`,
        );
      } else if (compat === "破坏" && !/迁移|回退/.test(`${r[3] ?? ""} ${r[4] ?? ""}`)) {
        add("suggest", "P7 对外契约", `${at}兼容性是「破坏」，「变更后」与「消费者」都没写迁移或回退去向`);
      }
      if (batchIds) {
        for (const b of splitBatches(r[6])) {
          if (!batchIds.has(b)) add("block", "P7 对外契约", `${at}批号「${b}」不在批次表`);
        }
      }
    });
  }
  if (results.length === before) {
    add("pass", "P7 对外契约", `${contractTable ? contractTable.body.length : 0} 项契约自洽`);
  }
}

for (const r of results) {
  const mark = r.level === "pass" ? "✓" : r.level === "block" ? "✗" : "!";
  console.log(`${mark} ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
}

const blocks = results.filter((r) => r.level === "block").length;
const suggests = results.filter((r) => r.level === "suggest").length;
if (blocks === 0) {
  console.log(`\n全部通过${suggests ? `（${suggests} 条建议）` : ""}`);
} else {
  console.log(`\n${blocks} 项阻塞${suggests ? `，${suggests} 条建议` : ""}`);
}
process.exit(blocks === 0 ? 0 : 1);
