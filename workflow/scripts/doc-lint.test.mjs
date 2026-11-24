import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "doc-lint.mjs");

const TODO_TEMPLATE = `# todo

## 待决策

## 批次

## 任务级验收

## 后续待办
`;

const workflowDoc = (fences) => `# 流程

## 13. 真实章节标题

${fences}`;

let root;
let core;

const writeAt = (base, rel, text) => {
  const full = join(base, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const write = (rel, text) => writeAt(root, rel, text);
const writeCore = (rel, text) => writeAt(core, rel, text);

const run = (dir = root, coreDir = core) =>
  spawnSync(process.execPath, [script, "--root", dir, "--core", coreDir], { encoding: "utf8" });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "doc-lint-root-"));
  mkdirSync(join(root, ".git"));
  core = mkdtempSync(join(tmpdir(), "doc-lint-core-"));
  writeCore("templates/todo.md", TODO_TEMPLATE);
  writeCore("task-workflow.md", "");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(core, { recursive: true, force: true });
});

describe("doc-lint", () => {
  it("度量报告每个 todo / plan / memory 的行数与区块数", () => {
    write("todo-x.md", "# x\n\n## 待决策\n\n## 批次\n\n## 任务级验收\n");
    write("docs/plan/x.md", "# plan\n\n## 决策\n");
    write("docs/memory/x.md", "# memory\n\n## 状态\n");
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("todo-x.md");
    expect(r.stdout).toContain("docs/plan/x.md");
    expect(r.stdout).toContain("docs/memory/x.md");
    expect(r.stdout).toContain("区块");
  });

  it("空仓：报 0 个文件，打警告，不失败", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("0 个文件");
    expect(r.stderr).toContain("未找到任何 todo");
  });

  it("todo 示例里有正确标题：通过", () => {
    writeCore(
      "task-workflow.md",
      workflowDoc(
        "```markdown\n## 待决策\n\n## 批次\n\n## 任务级验收\n\n## 后续待办\n```",
      ),
    );
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("无违规");
  });

  it("示例标题写成「后续待办（下一轮）」：指到那一行并失败", () => {
    writeCore("task-workflow.md", workflowDoc("```markdown\n## 后续待办（下一轮）\n```"));
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("不在白名单");
  });

  it("示例标题带后缀：指到那一行并失败", () => {
    writeCore("task-workflow.md", workflowDoc("```markdown\n## 待决策（工作缓冲区）\n```"));
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("task-workflow.md:");
    expect(r.stdout).toContain("不在白名单");
  });

  it("示例标题写成「批次状态表」：也失败", () => {
    writeCore("task-workflow.md", workflowDoc("```markdown\n## 批次状态表\n```"));
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("## 批次状态表");
  });

  it("不含 todo 标题的模板块（如 ## 状态）不扫，避免误报", () => {
    writeCore(
      "task-workflow.md",
      workflowDoc("```markdown\n## 状态\n\n- 当前批次：A\n```"),
    );
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("无违规");
  });

  it("真实章节标题不在围栏内，不扫", () => {
    writeCore("task-workflow.md", "# 流程\n\n## 13. 真实标题\n");
    const r = run();
    expect(r.status).toBe(0);
  });

  it("todo 模板多一个标题：失败并点名", () => {
    writeCore("templates/todo.md", `${TODO_TEMPLATE}\n## 其他\n`);
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("templates/todo.md");
    expect(r.stdout).toContain("## 其他");
  });

  it("--root 指向不存在的目录：报错退出 1，不静默通过", () => {
    const r = run(join(root, "no-such-dir"));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--root 不存在");
  });

  it("--root 指向不像仓的子目录：报错退出 1", () => {
    const sub = join(root, "sub");
    mkdirSync(sub);
    const r = run(sub);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("不像仓根");
  });

  it("--core 缺 templates/task-workflow：报错退出 1，不静默跳过", () => {
    const badCore = mkdtempSync(join(tmpdir(), "doc-lint-badcore-"));
    try {
      const r = run(root, badCore);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("--core");
    } finally {
      rmSync(badCore, { recursive: true, force: true });
    }
  });
});
