import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import plugin from "../index.ts";
import { fillSkeleton } from "../lib/plugin-files.ts";
import {
  CLOSE_STATUS,
  PLAN_DISCUSSION_STATUS,
} from "./status.ts";
import {
  TASK,
  PLAN,
  MEMORY,
  TEMPLATES_DIR,
  type RegisteredCommand,
} from "../testing/fixtures.ts";

describe("startTask", () => {
  let root: string;

  function absolute(relative: string): string {
    return path.join(root, ...relative.split("/"));
  }

  function planText(status: string, body = "Existing round."): string {
    return [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      `> Workflow status: ${status}`,
      "",
      "## Goal",
      "",
      body,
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

  function templatePlanFor(
    task: string,
    baseline = git("rev-parse", "HEAD").trim(),
  ): string {
    return fillSkeleton(
      fs.readFileSync(path.join(TEMPLATES_DIR, "plan.md"), "utf8"),
      { task, status: PLAN_DISCUSSION_STATUS, baseline },
    );
  }

  function templateMemoryFor(task: string): string {
    return fillSkeleton(
      fs.readFileSync(path.join(TEMPLATES_DIR, "memory.md"), "utf8"),
      { task },
    );
  }

  function templatePlan(
    baseline = git("rev-parse", "HEAD").trim(),
  ): string {
    return templatePlanFor(TASK, baseline);
  }

  function templateMemory(): string {
    return templateMemoryFor(TASK);
  }

  function writeTask(status: string, body?: string): void {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(absolute(PLAN), planText(status, body));
    fs.writeFileSync(absolute(MEMORY), "# Memory\n");
  }

  function git(...args: string[]): string {
    return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  }

  function initRepo(): void {
    git("init", "-q");
    git("config", "user.name", "Waypoint Test");
    git("config", "user.email", "waypoint@example.com");
  }

  function commitAll(): void {
    git("add", "-A");
    git("commit", "--allow-empty", "-q", "-m", "init");
  }

  function activeMarker() {
    return {
      task: TASK,
      plan: absolute(PLAN),
      memory: absolute(MEMORY),
    };
  }

  type StartSynthetic = {
    text: string;
    resume?: boolean;
    description?: string;
    delivery?: unknown;
  };

  async function makeStartContext(
    options: {
      active?: unknown;
      getThrows?: boolean;
      syntheticThrows?: boolean;
      messages?: unknown[];
    } = {},
  ) {
    const commands: RegisteredCommand[] = [];
    const synthetic: StartSynthetic[] = [];
    const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
    const stored: Array<[string, unknown]> = [];
    const removed: string[] = [];
    const order: string[] = [];
    const delivery = { kind: "test-delivery" };
    const active = Object.hasOwn(options, "active")
      ? options.active
      : activeMarker();

    const ctx = {
      command: {
        transform: async (
          edit: (editor: {
            add: (definition: RegisteredCommand) => void;
          }) => void,
        ) => {
          edit({ add: (definition) => commands.push(definition) });
        },
      },
      tool: { transform: async () => {}, hook: async () => {} },
      session: {
        hook: async () => {},
        get: async () => ({ location: { directory: root } }),
        context: async () => options.messages ?? [{ type: "user" }],
        synthetic: async (input: StartSynthetic) => {
          if (options.syntheticThrows) throw new Error("synthetic boom");
          order.push("synthetic");
          synthetic.push(input);
        },
        compact: async (input: { sessionID: string; delivery?: unknown }) => {
          order.push("compact");
          compacted.push(input);
        },
      },
      storage: {
        get: async (key: string) => {
          if (!key.startsWith("active/")) return undefined;
          if (options.getThrows) throw new Error("storage down");
          return active;
        },
        set: async (key: string, value: unknown) => {
          order.push("set");
          stored.push([key, value]);
        },
        remove: async (key: string) => {
          removed.push(key);
        },
      },
      event: { subscribe: async function* () {} },
    } as unknown as Parameters<typeof plugin.setup>[0];

    await plugin.setup(ctx);
    const start = commands.find((command) => command.name === "plan-start");
    if (start === undefined) throw new Error("/plan-start was not registered");

    return {
      execute: (text: string) =>
        start.execute({ sessionID: "ses_test", prompt: { text }, delivery }),
      synthetic,
      compacted,
      stored,
      removed,
      order,
      delivery,
    };
  }

  function activeKeyValue(stored: Array<[string, unknown]>) {
    return stored.find(([key]) => key === "active/ses_test")?.[1];
  }


  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-start-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("accepts --force in either position and counts repeats once", async () => {
    initRepo();
    writeTask("Implementing");
    commitAll();
    const harness = await makeStartContext();

    await harness.execute(`--force --force ${TASK}`);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(harness.compacted).toHaveLength(1);

    writeTask("Implementing");
    await harness.execute(`${TASK} --force`);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(harness.compacted).toHaveLength(2);
    expect(harness.synthetic).toHaveLength(2);
  });

  it("applies --force to the active task when no task is given", async () => {
    initRepo();
    writeTask("Plan approved");
    commitAll();
    const harness = await makeStartContext();

    await harness.execute("--force");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(activeKeyValue(harness.stored)).toMatchObject({
      task: TASK,
      plan: absolute(PLAN),
      memory: absolute(MEMORY),
    });
  });

  it("creates a missing task with --force like a plain new task", async () => {
    initRepo();
    commitAll();
    const harness = await makeStartContext({ active: undefined });

    await harness.execute(`--force ${TASK}`);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(harness.compacted).toEqual([
      { sessionID: "ses_test", delivery: "queue" },
    ]);
    expect(harness.synthetic[0].delivery).toBe("queue");
  });

  it("reaches a task named --force through its plan path", async () => {
    initRepo();
    const task = "--force";
    const plan = path.join(root, "docs", "plan", `${task}.md`);
    const memory = path.join(root, "docs", "memory", `${task}.md`);
    fs.mkdirSync(path.dirname(plan), { recursive: true });
    fs.mkdirSync(path.dirname(memory), { recursive: true });
    fs.writeFileSync(plan, planText("Implementing"));
    fs.writeFileSync(memory, "# Memory\n");
    commitAll();
    const harness = await makeStartContext({ active: undefined });

    await harness.execute(`--force docs/plan/${task}.md`);

    expect(fs.readFileSync(plan, "utf8")).toBe(templatePlanFor(task));
    expect(fs.readFileSync(memory, "utf8")).toBe(templateMemoryFor(task));
    expect(activeKeyValue(harness.stored)).toMatchObject({
      task,
      plan,
      memory,
    });
  });

  it("rejects an unknown switch before writing any files", async () => {
    const harness = await makeStartContext({ active: undefined });

    await expect(harness.execute(`--fast ${TASK}`)).rejects.toThrow(
      /Unknown argument `--fast`/,
    );
    expect(harness.stored).toEqual([]);
    expect(fs.existsSync(absolute(PLAN))).toBe(false);
  });

  it("rejects extra text before writing any files", async () => {
    const harness = await makeStartContext({ active: undefined });

    await expect(harness.execute(`${TASK} extra`)).rejects.toThrow(
      /accepts one task name or plan path/,
    );
    expect(harness.stored).toEqual([]);
    expect(fs.existsSync(absolute(PLAN))).toBe(false);
  });

  it("requires a task when --force has no target and no active task", async () => {
    const harness = await makeStartContext({ active: undefined });

    await expect(harness.execute("--force")).rejects.toThrow(
      /No task specified/,
    );
    expect(harness.stored).toEqual([]);
  });

  it("reports a clear error when there is no argument and no active task", async () => {
    const harness = await makeStartContext({ active: undefined });

    await expect(harness.execute("")).rejects.toThrow(/No task specified/);
    expect(harness.stored).toEqual([]);
    expect(harness.synthetic).toEqual([]);
  });

  it("stops when the activation marker cannot be read", async () => {
    const harness = await makeStartContext({ getThrows: true });

    await expect(harness.execute("")).rejects.toThrow(
      /Cannot read the activation marker/,
    );
  });

  it("clears the compaction marker when the reset handoff cannot be sent", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext({ syntheticThrows: true });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(harness.execute("")).rejects.toThrow(
        /reset to a new round, but the handoff was not sent/,
      );
    } finally {
      logged.mockRestore();
    }

    expect(harness.removed).toEqual(["compaction/ses_test"]);
  });

  it("clears the compaction marker when a forced reset handoff cannot be sent", async () => {
    initRepo();
    writeTask("Implementation review");
    commitAll();
    const harness = await makeStartContext({ syntheticThrows: true });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(harness.execute(`--force ${TASK}`)).rejects.toThrow(
        /reset to a new round, but the handoff was not sent/,
      );
    } finally {
      logged.mockRestore();
    }

    expect(harness.removed).toEqual(["compaction/ses_test"]);
  });
});
