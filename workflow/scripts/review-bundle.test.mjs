import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "review-bundle.mjs");

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const write = (root, rel, text) => {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};

const run = (root, ...args) =>
  spawnSync(process.execPath, [script, "--root", root, ...args], { encoding: "utf8" });

const commitAll = (root, message) => {
  git(root, "add", "-A");
  git(root, "-c", "commit.gpgsign=false", "commit", "-qm", message);
};

let repo;
let baseSha;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "review-bundle-"));
  git(repo, "init", "-q");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "test");
  git(repo, "config", "commit.gpgsign", "false");

  write(repo, "README.md", "initial\n");
  write(repo, "todo-alpha.md", "# alpha\n\n> 状态：进行中\n");
  write(repo, "docs/plan/alpha.md", "# alpha plan\n");
  write(repo, "docs/memory/alpha.md", "# 工作记忆：alpha\n\n## 状态\n\n- 当前批次：A\n");
  commitAll(repo, "scaffold");
  baseSha = git(repo, "rev-parse", "HEAD");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("review-bundle", () => {
  it("干净工作区：识别任务，diff 为空且不报通过", () => {
    const r = run(repo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("任务：alpha");
    expect(r.stdout).toContain("基点：HEAD");
    expect(r.stdout).toContain("（空——没有可复核的改动）");
  });

  it("未暂存的改动出现在 diff 里", () => {
    write(repo, "README.md", "initial\nunstaged-change\n");
    const r = run(repo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("+unstaged-change");
  });

  it("已暂存但未提交的改动也出现在 diff 里（回归：git diff 看不见暂存区）", () => {
    write(repo, "README.md", "initial\nstaged-change\n");
    git(repo, "add", "README.md");
    const r = run(repo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("+staged-change");
  });

  it("memory 里有「基点 <sha>」时，从该 sha 起算，覆盖已提交的改动", () => {
    write(repo, "README.md", "initial\ncommitted-after-baseline\n");
    commitAll(repo, "after baseline");
    write(
      repo,
      "docs/memory/alpha.md",
      `# 工作记忆：alpha\n\n## 复核记录\n\n- 2026-11-24 批次A 产出复核：通过（基点 ${baseSha}）\n`,
    );

    const r = run(repo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`基点：${baseSha}`);
    expect(r.stdout).toContain("取自 memory 最后一条");
    expect(r.stdout).toContain("+committed-after-baseline");
  });

  it("多个任务同时改动：拒绝猜测，列候选并退出 1", () => {
    write(repo, "docs/memory/alpha.md", "# alpha\n\nchanged\n");
    write(repo, "todo-beta.md", "# beta\n");

    const r = run(repo);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("无法确定");
    expect(r.stdout).toContain("alpha");
    expect(r.stdout).toContain("beta");
  });

  it("显式传 task 可以消除歧义", () => {
    write(repo, "docs/memory/alpha.md", "# alpha\n\nchanged\n");
    write(repo, "todo-beta.md", "# beta\n");

    const r = run(repo, "alpha");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("任务：alpha");
  });

  it("未跟踪文件单独列出，提醒逐个读全文", () => {
    write(repo, "notes.txt", "untracked\n");
    const r = run(repo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("未跟踪文件");
    expect(r.stdout).toContain("notes.txt");
  });

  it("memory 里的基点失效时回退 HEAD", () => {
    write(
      repo,
      "docs/memory/alpha.md",
      "# 工作记忆：alpha\n\n- 产出复核：通过（基点 0000000）\n",
    );
    const r = run(repo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("基点：HEAD");
    expect(r.stdout).toContain("已不存在");
  });
});
