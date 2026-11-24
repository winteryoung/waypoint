import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "precheck.mjs");

const PLAN_DRAFT = `# 方案：x

> 状态：草案
> todo：\`todo-x.md\` ｜ 记忆：\`docs/memory/x.md\`
`;

const PLAN_FINAL = `# 方案：x

> 状态：定稿 2026-11-24
> todo：\`todo-x.md\` ｜ 记忆：\`docs/memory/x.md\`
`;

const todo = (planState, extraSection = "") => `# x

> 方案：\`docs/plan/x.md\`（${planState}）
> 记忆：\`docs/memory/x.md\` — 开工前读状态段
> 状态：批次 A
> 下一步：做 A

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A | 待开工 |

## 任务级验收

- 一条

## 后续待办

- 无
${extraSection}`;

const memory = (review) => `# 工作记忆：x

## 状态

- 当前批次：A

## 复核记录

${review === true ? "- 2026-11-24 方案复核：通过" : review === false || review == null ? "" : `- ${review}`}
`;

let root;

const write = (rel, text) => {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};

const run = (...args) =>
  spawnSync(process.execPath, [script, "--root", root, ...args], { encoding: "utf8" });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "precheck-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const scaffold = ({ plan = PLAN_DRAFT, todoText = todo("草案"), review = false } = {}) => {
  write("docs/plan/x.md", plan);
  write("todo-x.md", todoText);
  write("docs/memory/x.md", memory(review));
};

describe("precheck", () => {
  it("骨架齐全、两边都是草案：通过", () => {
    scaffold();
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("全部通过");
  });

  it("缺 plan：报骨架存在，其余跳过，退出 1", () => {
    write("todo-x.md", todo("草案"));
    write("docs/memory/x.md", memory(false));
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("骨架存在");
    expect(r.stdout).toContain("跳过");
  });

  it("缺 plan 时仍检查 todo 区块，不提前退出", () => {
    write("todo-x.md", todo("草案", "\n## 方案\n\n- 不该在这\n"));
    write("docs/memory/x.md", memory(false));
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("骨架存在");
    expect(r.stdout).toContain("todo 区块");
    expect(r.stdout).toContain("多出");
  });

  it("两边都是定稿且有「方案复核：通过」：通过", () => {
    scaffold({ plan: PLAN_FINAL, todoText: todo("定稿 2026-11-24"), review: true });
    const r = run("x");
    expect(r.status).toBe(0);
  });

  it("定稿行带收口后缀：仍判已复核", () => {
    scaffold({
      plan: PLAN_FINAL,
      todoText: todo("定稿 2026-11-24"),
      review: "2026-11-24 方案复核：通过（自检收口 0 条、人审收口 3 条，见上一行）",
    });
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("两边都是定稿");
  });

  it("只有「有条件通过」没有定稿行：仍报未通过", () => {
    scaffold({
      plan: PLAN_FINAL,
      todoText: todo("定稿 2026-11-24"),
      review: "2026-11-24 方案复核：有条件通过（B1 自检：§7.2 补指针）",
    });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("没有「方案复核：通过」");
  });

  it("两边都是定稿但 memory 没有通过记录：退出 1", () => {
    scaffold({ plan: PLAN_FINAL, todoText: todo("定稿 2026-11-24"), review: false });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("没有「方案复核：通过」");
  });

  it("todo 多出白名单外的区块：退出 1 并点名", () => {
    scaffold({ todoText: todo("草案", "\n## 方案\n\n- 决策\n") });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("多出");
    expect(r.stdout).toContain("方案");
  });

  it("todo 缺 `## 后续待办`：退出 1 并点名", () => {
    scaffold({ todoText: todo("草案").replace(/\n## 后续待办[\s\S]*$/, "\n") });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("缺");
    expect(r.stdout).toContain("后续待办");
  });

  it("todo 把 `## 后续待办` 写成 `## 待办`：退出 1", () => {
    scaffold({ todoText: todo("草案").replace("## 后续待办", "## 待办") });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("「待办」");
  });

  it("todo 没指向 plan：指针闭环失败", () => {
    scaffold({
      todoText: todo("草案").replace("`docs/plan/x.md`", "`docs/plan/other.md`"),
    });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("todo 没指向 plan");
  });

  it("plan 草案而 todo 写定稿：状态不一致", () => {
    scaffold({ plan: PLAN_DRAFT, todoText: todo("定稿 2026-11-24") });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("状态一致");
  });

  it("plan 状态写成第三种词：直接报 plan 状态非法", () => {
    scaffold({ plan: PLAN_DRAFT.replace("> 状态：草案", "> 状态：待复核") });
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("plan 状态");
  });

  it("不传 task 时自动取唯一的 todo", () => {
    scaffold();
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("todo ↔ docs/plan/x.md");
  });

  it("不传 task 且有多个 todo：退出 1，列出候选", () => {
    scaffold();
    write("todo-y.md", "# y\n");
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("必须只有一个 todo");
    expect(r.stderr).toContain("x");
    expect(r.stderr).toContain("y");
  });

  it("--root 指向不像仓的子目录：报错退出 1", () => {
    const sub = join(root, "sub");
    mkdirSync(sub);
    const r = spawnSync(process.execPath, [script, "--root", sub], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("不像仓根");
  });
});
