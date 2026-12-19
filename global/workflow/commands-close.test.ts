import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeTask } from "./commands-close.ts";
import { TASK, PLAN, MEMORY } from "../testing/fixtures.ts";

describe("closeTask", () => {
  let root: string;

  function git(...args: string[]): string {
    return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  }

  function planText(status: string): string {
    return [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      `> Workflow status: ${status}`,
      "",
      "## Open decisions",
      "",
      "- None",
      "",
      "## Follow-ups",
      "",
      "- None",
      "",
    ].join("\n");
  }

  function makeContext(options: { active?: unknown; prompt?: string } = {}) {
    const removed: string[] = [];
    const synthetic: Array<{ text: string; resume?: boolean }> = [];
    const active = Object.hasOwn(options, "active")
      ? options.active
      : {
          task: TASK,
          plan: path.join(root, PLAN),
          memory: path.join(root, MEMORY),
        };
    const ctx = {
      session: {
        get: async () => ({ location: { directory: root } }),
        synthetic: async (input: { text: string; resume?: boolean }) => {
          synthetic.push(input);
        },
      },
      storage: {
        get: async () => active,
        remove: async (key: string) => {
          removed.push(key);
        },
      },
    } as unknown as Parameters<typeof closeTask>[0];
    const input = {
      sessionID: "ses_test",
      prompt: { text: options.prompt ?? "" },
      delivery: undefined,
    } as unknown as Parameters<typeof closeTask>[1];
    return { ctx, input, removed, synthetic };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-index-"));
    git("init", "-q");
    git("config", "user.name", "Waypoint Test");
    git("config", "user.email", "waypoint@example.com");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("reports a never-tracked task and clears the marker", async () => {
    const { ctx, input, removed, synthetic } = makeContext();

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();

    expect(removed).toEqual(["active/ses_test"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].text).toContain("No task files found");
    expect(synthetic[0].text).toContain("The activation marker has been cleared");
  });

  it("closes a task whose memory is already missing", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("Implementation approved"));
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const { ctx, input, removed, synthetic } = makeContext();

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(root, PLAN))).toBe(false);
    expect(removed).toEqual(["active/ses_test"]);
    expect(synthetic[0].text).toContain("Deleted");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("keeps the marker when the status gate stops", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    const { ctx, input, removed } = makeContext();

    await expect(closeTask(ctx, input)).rejects.toThrow("only");

    expect(removed).toEqual([]);
    expect(fs.existsSync(path.join(root, PLAN))).toBe(true);
  });

  it("closes a task at any status with --force and counts repeated switches once", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const { ctx, input, removed, synthetic } = makeContext({
      prompt: "--force --force",
    });

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(root, PLAN))).toBe(false);
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(false);
    expect(removed).toEqual(["active/ses_test"]);
    expect(synthetic[0].text).toContain("Deleted");
    expect(git("status", "--porcelain")).toContain(` D ${PLAN}`);
    expect(git("status", "--porcelain")).toContain(` D ${MEMORY}`);
  });

  it("closes a task whose status line is missing with --force", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    const content = [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      "",
      "## Open decisions",
      "",
      "- None",
      "",
      "## Follow-ups",
      "",
      "- None",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(root, PLAN), content);
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const { ctx, input, removed } = makeContext({ prompt: "--force" });

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(root, PLAN))).toBe(false);
    expect(removed).toEqual(["active/ses_test"]);
    expect(git("status", "--porcelain")).toContain(` D ${PLAN}`);
  });

  it("still refuses --force when a section is not cleared", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(
      path.join(root, PLAN),
      planText("Implementing").replace(
        "## Open decisions\n\n- None",
        "## Open decisions\n\n- Decide later",
      ),
    );
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const { ctx, input, removed } = makeContext({ prompt: "--force" });

    await expect(closeTask(ctx, input)).rejects.toThrow("not cleared");

    expect(fs.existsSync(path.join(root, PLAN))).toBe(true);
    expect(removed).toEqual([]);
  });

  it("closes with --force when the worktree is dirty and leaves other changes alone", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    fs.writeFileSync(path.join(root, "untracked.txt"), "dirty\n");
    const head = git("rev-parse", "HEAD");
    const { ctx, input, removed, synthetic } = makeContext({
      prompt: "--force",
    });

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(root, PLAN))).toBe(false);
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(false);
    expect(fs.readFileSync(path.join(root, "untracked.txt"), "utf8")).toBe(
      "dirty\n",
    );
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(removed).toEqual(["active/ses_test"]);
    expect(synthetic[0].text).toContain("No commit was made");
  });

  it("reports --force as closed on a repeat even when the worktree is dirty", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    fs.renameSync(path.join(root, PLAN), path.join(root, "plan.bak"));
    fs.writeFileSync(path.join(root, "untracked.txt"), "dirty\n");
    const { ctx, input, removed, synthetic } = makeContext({
      prompt: "--force",
    });

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();
    expect(removed).toEqual(["active/ses_test"]);
    expect(synthetic[0].text).toContain("Recovered close with `--force`");
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(false);

    const repeat = makeContext({ prompt: "--force" });
    await expect(closeTask(repeat.ctx, repeat.input)).resolves.toBeUndefined();
    expect(repeat.removed).toEqual(["active/ses_test"]);
    expect(repeat.synthetic[0].text).toContain("Task already closed");
  });

  it("deletes untracked plan and memory with --force", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("Discussing"));
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    const { ctx, input, removed } = makeContext({ prompt: "--force" });

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(root, PLAN))).toBe(false);
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(false);
    expect(removed).toEqual(["active/ses_test"]);
  });

  it("rejects an unknown switch before deleting anything", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    const { ctx, input, removed, synthetic } = makeContext({ prompt: "--strict" });

    await expect(closeTask(ctx, input)).rejects.toThrow("Unknown argument");

    expect(removed).toEqual([]);
    expect(synthetic).toEqual([]);
    expect(fs.existsSync(path.join(root, PLAN))).toBe(true);
  });

  it("still reports success when clearing the marker fails", async () => {
    const { ctx, input, synthetic } = makeContext();
    (ctx as unknown as { storage: { remove: () => Promise<void> } }).storage.remove =
      async () => {
        throw new Error("storage down");
      };

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(closeTask(ctx, input)).resolves.toBeUndefined();
      expect(synthetic).toHaveLength(1);
      expect(synthetic[0].text).toContain("not cleared");
      expect(synthetic[0].text).toContain("only be reclaimed when the session is deleted");
      expect(synthetic[0].text).not.toContain("next request");
    } finally {
      logged.mockRestore();
    }
  });

  it("does not throw when the success report fails", async () => {
    const { ctx, input } = makeContext();
    (ctx as unknown as { session: { synthetic: () => Promise<void> } }).session.synthetic =
      async () => {
        throw new Error("synthetic down");
      };

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(closeTask(ctx, input)).resolves.toBeUndefined();
    } finally {
      logged.mockRestore();
    }
  });

  it("rejects a task argument and points to /plan-start", async () => {
    const { ctx, input, removed, synthetic } = makeContext({ prompt: TASK });

    await expect(closeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(removed).toEqual([]);
    expect(synthetic).toEqual([]);
  });

  it("points to /plan-start when no task is active", async () => {
    const { ctx, input, removed, synthetic } = makeContext({ active: null });

    await expect(closeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(removed).toEqual([]);
    expect(synthetic).toEqual([]);
  });
});
