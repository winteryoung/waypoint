import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deleteTaskFiles,
  deleteTaskFilesForce,
  finishClosedTask,
  finishClosedTaskForce,
  recoverPartialClose,
  recoverPartialCloseForce,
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
  pending = "- None",
  backlog = "- None",
  status = "Knowledge captured",
): string {
  return [
    `# Plan: ${TASK}`,
    "",
    `> Memory: \`docs/memory/${TASK}.md\``,
    `> Workflow status: ${status}`,
    "",
    "## Open decisions",
    "",
    pending,
    "",
    "## Follow-ups",
    "",
    backlog,
    "",
  ].join("\n");
}

function writeTask(plan = planText(), memory = "# Memory\n"): void {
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
  it("accepts an exact `- None` in both sections", () => {
    expect(sectionsCleared(planText())).toBe(true);
  });

  it("ignores blank lines and comments", () => {
    const plan = planText("<!-- resolved -->\n\n- None", "\n- None\n");
    expect(sectionsCleared(plan)).toBe(true);
  });

  it("rejects a trailing period, extra items and a missing section", () => {
    expect(sectionsCleared(planText("- None."))).toBe(false);
    expect(sectionsCleared(planText("- None\n- one more"))).toBe(false);
    expect(
      sectionsCleared("## Open decisions\n\n- None\n\n## Scope\n"),
    ).toBe(false);
  });

  it("ends a section at a level-three heading, as before", () => {
    const plan = [
      "## Open decisions",
      "",
      "- None",
      "",
      "### Notes",
      "",
      "- not part of the section",
      "",
      "## Follow-ups",
      "",
      "- None",
    ].join("\n");
    expect(sectionsCleared(plan)).toBe(true);
  });
});

describe("deleteTaskFiles", () => {
  it("stops before deleting when either section is not cleared", async () => {
    writeTask(planText("- None", "- one follow-up"));
    commitAll();

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText("- None", "- one follow-up"),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("not cleared");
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
    if (!result.ok) expect(result.message).toContain("worktree is not clean");
    expect(fs.existsSync(planAbsolute())).toBe(true);
  });

  it("deletes ignored task files directly without a commit", async () => {
    writeTask();
    fs.writeFileSync(
      path.join(root, ".gitignore"),
      `${PLAN}\n${MEMORY}\n`,
    );
    git("add", ".gitignore");
    git("commit", "-q", "-m", "ignore task files");
    const head = git("rev-parse", "HEAD");

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.message).toContain("Deleted from disk");
      expect(result.message).toContain("No commit was made");
    }
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("rev-parse", "HEAD")).toBe(head);
  });

  it("deletes an ignored plan with no memory and makes no commit", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText());
    fs.writeFileSync(path.join(root, ".gitignore"), `${PLAN}\n`);
    git("add", ".gitignore");
    git("commit", "-q", "-m", "ignore the plan");
    const head = git("rev-parse", "HEAD");

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      undefined,
      planText(),
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toContain("Deleted from disk");
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("rev-parse", "HEAD")).toBe(head);
  });

  it("commits the tracked file and deletes the ignored one directly", async () => {
    writeTask();
    fs.writeFileSync(path.join(root, ".gitignore"), `${MEMORY}\n`);
    git("add", ".gitignore", PLAN);
    git("commit", "-q", "-m", "init");
    const head = git("rev-parse", "HEAD");

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.message).toContain("Committed deletions");
      expect(result.message).toContain("Deleted from disk");
    }
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("rev-parse", "HEAD")).not.toBe(head);
    expect(git("log", "-1", "--format=%s").trim()).toBe(
      "chore(docs): close demo task",
    );
    expect(git("show", "--name-only", "--format=", "HEAD").trim()).toBe(PLAN);
  });

  it("stops when a task file is untracked and not ignored", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText());
    git("add", "-A");
    git("commit", "-q", "-m", "init");

    // The memory path was never created and is not covered by .gitignore: not in the index, not ignored.
    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("not tracked");
    expect(fs.existsSync(planAbsolute())).toBe(true);
  });

  it("stops when an untracked and not ignored task file makes the worktree dirty", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText());
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");

    const result = await deleteTaskFiles(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("worktree is not clean");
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
    if (result.ok) expect(result.message).toContain("Committed deletions");
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("log", "-1", "--format=%s").trim()).toBe(
      "chore(docs): close demo task",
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
    if (!first.ok) expect(first.message).toContain("Failed to commit deletions");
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
      "chore(docs): close demo task",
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
      "chore(docs): close demo task",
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
    if (!result.ok) expect(result.message).toContain("Plan not found");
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
      expect(result.message).toContain("worktree is not clean");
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
    if (result.ok) expect(result.message).toContain("Task already closed");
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
      "chore(docs): close demo task",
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
      expect(result.message).toContain("worktree is not clean");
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
    if (!result.ok) expect(result.message).toContain("worktree is not clean");
  });
});

describe("--force close helpers", () => {
  it("deletes task files in a dirty worktree without a commit", async () => {
    writeTask();
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.writeFileSync(path.join(root, "docs", "plan", "other.md"), "draft\n");

    const result = await deleteTaskFilesForce(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.message).toContain("Deleted");
      expect(result.message).toContain("No commit was made");
    }
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
    expect(fs.readFileSync(path.join(root, "docs", "plan", "other.md"), "utf8")).toBe(
      "draft\n",
    );
  });

  it("deletes untracked and ignored task files directly", async () => {
    writeTask();
    fs.writeFileSync(path.join(root, ".gitignore"), `${PLAN}\n`);
    git("add", ".gitignore");
    git("commit", "-q", "-m", "ignore plan");

    const result = await deleteTaskFilesForce(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText(),
    );

    expect(result.ok).toBe(true);
    expect(fs.existsSync(planAbsolute())).toBe(false);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
  });

  it("still refuses when a section is not cleared", async () => {
    writeTask(planText("- None", "- later"), "# Memory\n");
    const result = await deleteTaskFilesForce(
      root,
      planAbsolute(),
      memoryAbsolute(),
      planText("- None", "- later"),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("not cleared");
    expect(fs.existsSync(planAbsolute())).toBe(true);
  });

  it("reports repeated and partial closes without git", async () => {
    writeTask();
    fs.writeFileSync(path.join(root, "unrelated.txt"), "x");

    const partial = await recoverPartialCloseForce(
      root,
      planAbsolute(),
      memoryAbsolute(),
    );
    expect(partial.ok).toBe(true);
    expect(fs.existsSync(memoryAbsolute())).toBe(false);
    expect(fs.existsSync(path.join(root, "unrelated.txt"))).toBe(true);

    const repeated = finishClosedTaskForce(planAbsolute(), memoryAbsolute());
    expect(repeated.ok).toBe(true);
    if (repeated.ok) expect(repeated.message).toContain("Task already closed");
  });
});
