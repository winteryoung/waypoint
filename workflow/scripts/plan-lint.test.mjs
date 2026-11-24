import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "plan-lint.mjs");

let root;

const write = (rel, text) => {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};

const run = (...args) =>
  spawnSync(process.execPath, [script, "--root", root, ...args], { encoding: "utf8" });

const plan = (opts = {}) => {
  const {
    decision = "| R1 | 做 | 因为 | 不做 | 低 |",
    changes = "| `a.md` | 文件 | 改 | A |",
    tokens = "| `oldName` | `newName` | B |",
    assumptions = "| 假设1 | `npm test` | A |",
    batches = "| A | 做 | `npm test` 通过 | 1 文件 |\n| B | 清 | 旧 token 为 0 | 1 文件 |",
  } = opts;
  return [
    "# 方案：x",
    "",
    "> 状态：草案",
    "> todo：`todo-x.md` ｜ 记忆：`docs/memory/x.md`",
    "",
    "## 决策",
    "",
    "| # | 结论 | 理由 | 被否选项 | 回退代价 |",
    "|---|---|---|---|---|",
    decision,
    "",
    "## 变更清单",
    "",
    "| 物件 | 类型 | 改动 | 批次 |",
    "|---|---|---|---|",
    changes,
    "",
    "## 旧 token",
    "",
    "| 旧 token | 新值 | 清理批 |",
    "|---|---|---|",
    tokens,
    "",
    "## 未验证假设",
    "",
    "| 假设 | 验证方式 | 触发批 |",
    "|---|---|---|",
    assumptions,
    "",
    "## 批次",
    "",
    "| 批 | 目标 | 验收标准（可证伪） | 预估 |",
    "|---|---|---|---|",
    batches,
    "",
  ].join("\n");
};

const setup = (text = plan(), files = { "a.md": "# a\n", "notes.txt": "oldName 还在这里\n" }) => {
  write("docs/plan/x.md", text);
  for (const [rel, body] of Object.entries(files)) write(rel, body);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plan-lint-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("plan-lint", () => {
  it("全绿：六条都过，退出 0", () => {
    setup();
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("全部通过");
    expect(r.stdout).toContain("P1 批次闭环");
    expect(r.stdout).toContain("P6 假设有形");
  });

  it("不传 target：取唯一的 todo 对应的 plan", () => {
    setup();
    write("todo-x.md", "# x\n");
    const r = run();
    expect(r.status).toBe(0);
  });

  it("不传 target 且有多个 todo：退出 1", () => {
    setup();
    write("todo-x.md", "# x\n");
    write("todo-y.md", "# y\n");
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("必须只有一个 todo");
  });

  it("显式 plan 路径：可检查 docs/plan 之外的文件", () => {
    write("custom/plan.md", plan());
    write("a.md", "# a\n");
    write("notes.txt", "oldName\n");
    const r = run("custom/plan.md");
    expect(r.status).toBe(0);
  });

  it("缺 plan：退出 1", () => {
    const r = run("nope");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("找不到 plan");
  });

  // ---- P1 ----
  it("P1：变更清单批号不在批次表 → 阻塞", () => {
    setup(plan({ changes: "| `a.md` | 文件 | 改 | D |" }));
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("P1 批次闭环");
    expect(r.stdout).toContain("D");
  });

  it("P1：旧 token 的清理批不在批次表 → 阻塞", () => {
    setup(plan({ tokens: "| `oldName` | `newName` | Z |" }));
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Z");
  });

  // ---- P2 ----
  it("P2：文件不存在且无标记 → 阻塞", () => {
    setup(plan({ changes: "| `missing.md` | 文件 | 改 | A |" }));
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("missing.md");
  });

  it("P2：标了 (new) 但已存在 → 建议，不阻塞", () => {
    setup(plan({ changes: "| `a.md` (new) | 文件 | 新建 | A |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("(new) 但已存在");
  });

  it("P2：标了 (deleted-by:B) 但文件仍在 → 建议，不阻塞", () => {
    setup(plan({ changes: "| `a.md` (deleted-by:B) | 文件 | 删 | B |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("文件仍在");
  });

  it("P2：类型不在四类内 → 建议，不静默", () => {
    setup(plan({ changes: "| `missing.md` | 文档 | 改 | A |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("不在 文件/接口/数据/配置");
  });

  it("P2：类型写「文件（改）」仍按文件查", () => {
    setup(plan({ changes: "| `missing.md` | 文件（改） | 改 | A |" }));
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("missing.md");
  });

  it("P2：物件仍是占位 → 建议，不静默", () => {
    setup(plan({ changes: "| `<路径>` | 文件 | <做什么> | A |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("物件未填");
  });

  // ---- P3 ----
  it("P3：复核前命中属预期，不报", () => {
    setup();
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("仍命中");
    expect(r.stdout).toContain("✓ P3 旧 token — 1 条，无阻塞");
  });

  it("P3：--done 后仍命中 → 阻塞", () => {
    setup();
    const r = run("x", "--done", "B");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("仍命中");
  });

  it("P3：token 已查不到 → 建议，不阻塞", () => {
    setup(plan({ tokens: "| `ghostToken` | `x` | B |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("已查不到");
  });

  it("P3：多段 token 用字面匹配，子路径也算命中", () => {
    setup(plan({ tokens: "| `scripts/x.mjs` | `scripts/y.mjs` | B |" }), {
      "a.md": "# a\n",
      "notes.txt": "see workflow/scripts/x.mjs\n",
    });
    const r = run("x", "--done", "B");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("仍命中");
  });

  it("P3：单段 token 用裸匹配，不误命中更长路径", () => {
    setup(plan({ tokens: "| `templates/` | `tpl/` | B |" }), {
      "a.md": "# a\n",
      "notes.txt": "see workflow/templates/a.md\n",
    });
    const r = run("x", "--done", "B");
    expect(r.status).toBe(0);
  });

  it("P3：清理批写「A、C」时也能匹配 --done", () => {
    setup(
      plan({
        tokens: "| `oldName` | `newName` | A、C |",
        batches:
          "| A | 做 | `npm test` 通过 | 1 文件 |\n| B | 清 | 旧 token 为 0 | 1 文件 |\n| C | 清 | `npm test` | 1 文件 |",
      }),
    );
    const r = run("x", "--done", "C");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("仍命中");
  });

  // ---- P4 ----
  it("P4：验收为空 → 建议，不阻塞", () => {
    setup(
      plan({ batches: "| A | 做 | | 1 文件 |\n| B | 清 | 旧 token 为 0 | 1 文件 |" }),
    );
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("验收为空");
  });

  it("P4：验收没有命令 / 路径 / 数字 → 建议，不阻塞", () => {
    setup(
      plan({ batches: "| A | 做 | 跑通测试 | 1 文件 |\n| B | 清 | 旧 token 为 0 | 1 文件 |" }),
    );
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("缺可核对信号");
  });

  it("P4：结论不变缺基线 → 建议，不阻塞", () => {
    setup(
      plan({
        batches: "| A | 做 | `npm test`，结论不变 | 1 文件 |\n| B | 清 | 旧 token 为 0 | 1 文件 |",
      }),
    );
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("缺基线");
  });

  // ---- P5 ----
  it("P5：决策表出现 TBD → 阻塞", () => {
    setup(plan({ decision: "| R1 | TBD | 因为 | 不做 | 低 |" }));
    const r = run("x");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("TBD");
  });

  it("P5：指向 todo 的指针不算占位", () => {
    setup(plan({ decision: "| R1 | 见 `todo-x.md` 的记录 | 因为 | 不做 | 低 |" }));
    const r = run("x");
    expect(r.status).toBe(0);
  });

  it("P5：只扫三处，非目标里的「以后处理」不报", () => {
    const text = plan().replace("## 决策", "## 非目标\n\n- 以后处理\n\n## 决策");
    setup(text);
    const r = run("x");
    expect(r.status).toBe(0);
  });

  // ---- P6 ----
  it("P6：假设缺验证方式 → 建议，不阻塞", () => {
    setup(plan({ assumptions: "| 假设1 | | A |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("验证方式");
  });

  // ---- 单元格里的竖线 ----
  it("转义竖线：不拆列，按一个单元格解析", () => {
    setup(plan({ changes: "| `a.md` | 文件 | 说明含 A\\|B | A |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("全部通过");
  });

  it("双反斜杠后的竖线：按反斜杠 + 分隔符处理", () => {
    setup(plan({ changes: "| `a.md` | 文件 | 反斜杠\\\\|A | A |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("表格宽度");
  });

  it("多列行：只出 suggest，退出码仍 0", () => {
    setup(plan({ assumptions: "| 假设1 | `npm test` | A | 多余 |" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("表格宽度");
  });

  // ---- 缺块 ----
  it("空 plan（表体全空）：0 阻塞", () => {
    setup(plan({ decision: "", changes: "", tokens: "", assumptions: "", batches: "" }));
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("全部通过");
  });

  it("块在但表格不可解析：警告，不静默", () => {
    const text = plan().replace(
      /## 变更清单\n\n[\s\S]*?\n\n## 旧 token/,
      "## 变更清单\n\n一段说明。\n\n## 旧 token",
    );
    setup(text);
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("没有可解析的表格");
  });

  it("块写「无」：不警告没有表格", () => {
    const text = plan().replace(
      /## 变更清单\n\n[\s\S]*?\n\n## 旧 token/,
      "## 变更清单\n\n- 无\n\n## 旧 token",
    );
    setup(text);
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("「变更清单」没有可解析的表格");
  });

  it("缺「决策」：警告，P5 不静默", () => {
    const text = plan().replace(/## 决策\n\n[\s\S]*?\n\n## 变更清单/, "## 变更清单");
    setup(text);
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("缺「决策」");
  });

  it("缺「变更清单」：警告，不阻塞", () => {
    const text = plan().replace(/## 变更清单\n\n[\s\S]*?\n\n## 旧 token/, "## 旧 token");
    setup(text);
    const r = run("x");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("缺「变更清单」");
  });
});
