import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deleteTaskFiles,
  finishClosedTask,
  recoverPartialClose,
  sectionsCleared,
} from "./close.ts";

const TASK = "demo";
const PLAN = `docs/plan/${TASK}.md`;
const MEMORY = `docs/memory/${TASK}.md`;

let root: string;

function git(...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

function planText(
  pending = "- 无",
  backlog = "- 无",
  status = "知识已沉淀",
): string {
  return [
    `# 方案：${TASK}`,
    "",
    `> 记忆：\`docs/memory/${TASK}.md\``,
    `> 工作流状态：${status}`,
    "",
    "## 待决策",
    "",
    pending,
    "",
    "## 后续待办",
    "",
    backlog,
    "",
  ].join("\n");
}

function writeTask(plan = planText(), memory = "# 记忆\n"): void {
  fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
  fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
  fs.writeFileSync(path.join(root, PLAN), plan);
  fs.writeFileSync(path.join(root, MEMORY), memory);
}

function commitAll(message = "init"): void {
  git("add", "-A");
  git("commit", "-q", "-m", message);
}

function planAbsolute(): string {
  return path.join(root, PLAN);
}

function memoryAbsolute(): string {
  return path.join(root, MEMORY);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-close-"));
  git("init", "-q");
  git("config", "user.name", "Waypoint Test");
  git("config", "user.email", "waypoint@example.com");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("sectionsCleared", () => {
  it("accepts an exact `- 无` in both sections", () => {
    expect(sectionsCleared(planText())).toBe(true);
  });

  it("ignores blank lines and comments", () => {
    const plan = planText("<!-- 已处理 -->\n\n- 无", "\n- 无\n");
    expect(sectionsCleared(plan)).toBe(true);
  });

  it("rejects a full-width period, extra items and a missing section", () => {
    expect(sectionsCleared(planText("- 无。"))).toBe(false);
    expect(sectionsCleared(planText("- 无\n- 还有一条"))).toBe(false);
    expect(
      sectionsCleared("## 待决策\n\n- 无\n\n## 范围\n"),
    ).toBe(false);
  });
});

describe("deleteTaskFiles", () => {
  it("stops before deleting when either section is not cleared", async () => {
    writeTask(planText("- 无", "- 待办一件"));
    commitAll();

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText("- 无", "- 待办一件"),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("未清空");
    expect(fs.existsSync(planAbsolute())).toBe(true);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("stops when the worktree is dirty", async () => {
    writeTask();
    commitAll();
    fs.writeFileSync(path.join(root, "docs", "plan", "other.md"), "draft\n");

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("工作区不干净");
    expect(fs.existsSync(planAbsolute())).toBe(true);
  });

  it("stops when the task files are ignored and therefore not tracked", async () => {
    writeTask();
    fs.writeFileSync(
      path.join(root, ".gitignore"),
      `${PLAN}\n${MEMORY}\n`,
    );
    git("add", ".gitignore");
    git("commit", "-q", "-m", "ignore task files");

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("未入库");
    expect(fs.existsSync(planAbsolute())).toBe(true);
    expect(fs.existsSync(memoryAbsolute())).toBe(true);
  });

  it("deletes both files, commits, and reports the hash", async () => {
    writeTask();
    commitAll();

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toContain("已提交删除");
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("log", "-1", "--format=%s").trim()).toBe(
      "chore(docs): 关闭 demo 任务",
    );
  });

  it("deletes only the plan when memory is missing", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText());
    git("add", "-A");
    git("commit", "-q", "-m", "init");

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      undefined,
      planText(),
    );

    expect(result.ok).toBe(true);
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("matches tracked paths case-insensitively on case-insensitive filesystems", async () => {
    if (process.platform !== "win32" && process.platform !== "darwin") return;
    writeTask();
    commitAll();

    const result = await deleteTaskFiles(
      root,
      path.join(root, "docs", "plan", "DEMO.md"),
      path.join(root, "docs", "memory", "DEMO.md"),
      planText(),
    );

    expect(result.ok).toBe(true);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("recovers after a commit failure leaves the deletes staged", async () => {
    writeTask();
    commitAll();
    const hook = path.join(root, ".git", "hooks", "pre-commit");
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n");

    const first = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.message).toContain("提交删除失败");
    expect(fs.existsSync(planAbsolute())).toBe(false);

    fs.rmSync(hook, { force: true });
    const second = await finishClosedTask(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );
    expect(second.ok).toBe(true);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("log", "-1", "--format=%s").trim()).toBe(
      "chore(docs): 关闭 demo 任务",
    );
  });
});

describe("recoverPartialClose", () => {
  it("completes a staged plan deletion and removes memory", async () => {
    writeTask();
    commitAll();
    git("rm", "-q", PLAN);

    const result = await recoverPartialClose(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );

    expect(result.ok).toBe(true);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("log", "-1", "--format=%s").trim()).toBe(
      "chore(docs): 关闭 demo 任务",
    );
  });

  it("stops when the plan is missing but not staged for deletion", async () => {
    writeTask();
    commitAll();
    fs.rmSync(planAbsolute());

    const result = await recoverPartialClose(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("找不到 plan");
    expect(fs.existsSync(memoryAbsolute())).toBe(true);
  });

  it("stops when unrelated changes exist", async () => {
    writeTask();
    commitAll();
    git("rm", "-q", PLAN);
    fs.writeFileSync(path.join(root, "unrelated.txt"), "x");

    const result = await recoverPartialClose(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("工作区不干净");
      expect(result.message).toContain("unrelated.txt");
    }
    expect(fs.existsSync(memoryAbsolute())).toBe(true);
  });
});

describe("finishClosedTask", () => {
  it("reports an already closed task without committing", async () => {
    writeTask();
    commitAll();
    git("rm", "-q", PLAN, MEMORY);
    git("commit", "-q", "-m", "close by hand");
    const head = git("rev-parse", "HEAD");

    const result = await finishClosedTask(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toContain("任务已关闭");
    expect(git("rev-parse", "HEAD")).toBe(head);
  });

  it("commits staged deletes", async () => {
    writeTask();
    commitAll();
    git("rm", "-q", PLAN, MEMORY);
    const head = git("rev-parse", "HEAD");

    const result = await finishClosedTask(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );

    expect(result.ok).toBe(true);
    expect(git("rev-parse", "HEAD")).not.toBe(head);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("log", "-1", "--format=%s").trim()).toBe(
      "chore(docs): 关闭 demo 任务",
    );
  });

  it("stops when another staged change exists", async () => {
    writeTask();
    commitAll();
    git("rm", "-q", PLAN, MEMORY);
    fs.writeFileSync(path.join(root, "other.txt"), "x");
    git("add", "other.txt");

    const result = await finishClosedTask(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("工作区不干净");
      expect(result.message).toContain("other.txt");
    }
  });

  it("stops when the task files were deleted without staging", async () => {
    writeTask();
    commitAll();
    fs.rmSync(planAbsolute());
    fs.rmSync(memoryAbsolute());

    const result = await finishClosedTask(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("工作区不干净");
  });
});
