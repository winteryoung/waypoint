import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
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
let outDir;
let baseSha;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "review-bundle-"));
  outDir = mkdtempSync(join(tmpdir(), "review-out-"));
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
  rmSync(outDir, { recursive: true, force: true });
  rmSync(join(tmpdir(), "review-bundle-alpha.md"), { force: true });
});

describe("review-bundle", () => {
  it("干净工作区：显式任务，diff 为空且不报通过", () => {
    const r = run(repo, "alpha");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("任务：alpha");
    expect(r.stdout).toContain("基点：HEAD");
    expect(r.stdout).toContain("（空——没有可复核的改动）");
  });

  it("未暂存的改动出现在 diff 里", () => {
    write(repo, "README.md", "initial\nunstaged-change\n");
    const r = run(repo, "alpha");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("+unstaged-change");
  });

  it("已暂存但未提交的改动也出现在 diff 里（回归：git diff 看不见暂存区）", () => {
    write(repo, "README.md", "initial\nstaged-change\n");
    git(repo, "add", "README.md");
    const r = run(repo, "alpha");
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

    const r = run(repo, "alpha");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`基点：${baseSha}`);
    expect(r.stdout).toContain("取自 memory 最后一条");
    expect(r.stdout).toContain("+committed-after-baseline");
  });

  it("无任务：退出 1 并打印用法（不再从 git status / 唯一 todo 推断）", () => {
    write(repo, "docs/memory/alpha.md", "# alpha\n\nchanged\n");
    write(repo, "todo-beta.md", "# beta\n");

    const r = run(repo);
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("用法");
    expect(r.stdout).not.toContain("任务：alpha");
    expect(r.stdout).not.toContain("任务：beta");
  });

  it("任务 id 非法：退出 1 并打印用法", () => {
    const r = run(repo, "bad/id");
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("用法");
    expect(r.stdout + r.stderr).toContain("非法");
  });

  it("未知选项：退出 1，不把 --base 当成任务 id", () => {
    const r = run(repo, "--base", "HEAD");
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("未知选项");
    expect(r.stdout).not.toContain("任务：--base");
  });

  it("有多个 todo 时仍只输出给定任务，不读取它们", () => {
    write(repo, "todo-beta.md", "# beta\n");
    commitAll(repo, "add second task");
    write(repo, "docs/memory/alpha.md", "# alpha\n\nchanged\n");

    const r = run(repo, "alpha");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("任务：alpha");
    expect(r.stdout).not.toContain("beta");
    expect(r.stdout).not.toContain("无法确定");
  });

  it("未跟踪文件单独列出，提醒逐个读全文", () => {
    write(repo, "notes.txt", "untracked\n");
    const r = run(repo, "alpha");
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
    const r = run(repo, "alpha");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("基点：HEAD");
    expect(r.stdout).toContain("已不存在");
  });

  it("--out 摘要带出基点失效回退，不只显示 HEAD", () => {
    write(
      repo,
      "docs/memory/alpha.md",
      "# 工作记忆：alpha\n\n- 产出复核：通过（基点 0000000）\n",
    );
    const outFile = join(outDir, "invalid-base.txt");
    const r = run(repo, "alpha", "--out", outFile);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("已不存在");
    expect(r.stdout).toContain("范围：HEAD（");
  });

  it("--out 写仓外文件：stdout 只给摘要，文件首行与 stdout 首行一致", () => {
    write(repo, "README.md", "initial\nout-change\n");
    const outFile = join(outDir, "bundle.txt");

    const r = run(repo, "alpha", "--out", outFile);
    expect(r.status).toBe(0);

    const stdoutLines = r.stdout.trimEnd().split("\n");
    expect(stdoutLines[0]).toBe("任务：alpha");
    expect(r.stdout).toContain("范围：HEAD..工作区");
    expect(r.stdout).toContain(`包：${outFile}`);
    expect(r.stdout).not.toContain("+out-change");

    expect(existsSync(outFile)).toBe(true);
    const bundleLines = readFileSync(outFile, "utf8").split("\n");
    expect(bundleLines[0]).toBe(stdoutLines[0]);
    expect(bundleLines.join("\n")).toContain("+out-change");
  });

  it("--out 无值（末尾）：落 os.tmpdir() 下，stdout 给绝对路径，文件完整", () => {
    write(repo, "README.md", "initial\nauto-out-change\n");
    write(repo, "notes.txt", "untracked-auto\n");

    const r = run(repo, "alpha", "--out");
    expect(r.status).toBe(0);

    const autoPath = join(tmpdir(), "review-bundle-alpha.md");
    expect(r.stdout).toContain(`包：${autoPath}`);
    expect(r.stdout).toContain("范围：HEAD..工作区");
    expect(r.stdout).not.toContain("+auto-out-change");

    expect(existsSync(autoPath)).toBe(true);
    const bundle = readFileSync(autoPath, "utf8");
    expect(bundle).toContain("任务：alpha");
    expect(bundle).toContain("+auto-out-change");
    expect(bundle).toContain("notes.txt");
  });

  it("--out 后接 --root 时不把 --root 当成文件名", () => {
    write(repo, "README.md", "initial\nflag-out-change\n");

    const r = run(repo, "alpha", "--out", "--root", repo);
    expect(r.status).toBe(0);

    const autoPath = join(tmpdir(), "review-bundle-alpha.md");
    expect(r.stdout).toContain(`包：${autoPath}`);
    expect(r.stdout).not.toContain("包：--root");
    expect(existsSync(autoPath)).toBe(true);
    expect(readFileSync(autoPath, "utf8")).toContain("+flag-out-change");
  });

  it("--out 指向仓内：退出 1 并打印用法", () => {
    const r = run(repo, "alpha", "--out", join(repo, "bundle.txt"));
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("用法");
    expect(existsSync(join(repo, "bundle.txt"))).toBe(false);
  });

  it("--out 指向仓内以 .. 开头的目录也拒绝（回归：startsWith('..') 过宽）", () => {
    const r = run(repo, "alpha", "--out", join(repo, "..foo", "bundle.txt"));
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("仓外");
    expect(existsSync(join(repo, "..foo", "bundle.txt"))).toBe(false);
  });
});
