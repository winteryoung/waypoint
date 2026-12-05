import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import plugin from "../index.ts";
import { fillSkeleton } from "../lib/plugin-files.ts";
import { MISSING_BASELINE } from "./tasks.ts";
import { CLOSE_STATUS, PLAN_DISCUSSION_STATUS } from "./status.ts";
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

  function templatePlan(
    baseline = git("rev-parse", "HEAD").trim(),
  ): string {
    return fillSkeleton(
      fs.readFileSync(path.join(TEMPLATES_DIR, "plan.md"), "utf8"),
      { task: TASK, status: PLAN_DISCUSSION_STATUS, baseline },
    );
  }

  function templateMemory(): string {
    return fillSkeleton(
      fs.readFileSync(path.join(TEMPLATES_DIR, "memory.md"), "utf8"),
      { task: TASK },
    );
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

  function compactionValue(stored: Array<[string, unknown]>) {
    return stored.find(([key]) => key === "compaction/ses_test")?.[1];
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-start-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("creates task files for a Chinese task name", async () => {
    const harness = await makeStartContext({ active: undefined });
    const task = "修复登录";

    await harness.execute(task);

    const plan = path.join(root, "docs", "plan", `${task}.md`);
    const memory = path.join(root, "docs", "memory", `${task}.md`);
    expect(fs.readFileSync(plan, "utf8")).toContain(`# Plan: ${task}`);
    expect(fs.readFileSync(memory, "utf8")).toContain(
      `# Working memory: ${task}`,
    );
    expect(activeKeyValue(harness.stored)).toMatchObject({
      task,
      plan,
      memory,
    });
    expect(harness.synthetic[0].text).toContain(plan);
    expect(harness.synthetic[0].text).toContain(memory);
  });

  it("passes the delivery through and never compacts", async () => {
    const { execute, synthetic, compacted, stored, delivery } =
      await makeStartContext({ active: undefined });

    await execute(TASK);

    expect(compacted).toEqual([]);
    expect(stored.map(([key]) => key)).toEqual(["active/ses_test"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe(delivery);
    expect(fs.existsSync(path.join(root, PLAN))).toBe(true);
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(true);
  });

  it("resets a `Knowledge captured` task to a new round with no argument", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext();

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(activeKeyValue(harness.stored)).toMatchObject({
      task: TASK,
      plan: absolute(PLAN),
      memory: absolute(MEMORY),
    });
    expect(compactionValue(harness.stored)).toMatchObject({
      task: TASK,
      command: "plan-start",
    });
    // Activation marker → compaction marker → compaction → handoff.
    expect(harness.order).toEqual(["set", "set", "compact", "synthetic"]);
    expect(harness.compacted).toEqual([
      { sessionID: "ses_test", delivery: "queue" },
    ]);
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0].delivery).toBe("queue");
    expect(harness.synthetic[0].text).toContain(absolute(PLAN));
    expect(harness.synthetic[0].text).toContain(absolute(MEMORY));
  });

  it("resets an explicit `Knowledge captured` task the same way", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext();

    await harness.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(harness.compacted).toEqual([
      { sessionID: "ses_test", delivery: "queue" },
    ]);
    expect(harness.synthetic[0].delivery).toBe("queue");
  });

  it("skips compaction in a session with no messages when resetting", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext({ messages: [] });

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(harness.compacted).toEqual([]);
    expect(harness.stored.map(([key]) => key)).toEqual(["active/ses_test"]);
    expect(harness.order).toEqual(["set", "synthetic"]);
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0].delivery).toBe("queue");
  });

  it("makes the no-argument and explicit forms produce the same result", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const firstBaseline = git("rev-parse", "HEAD").trim();
    const noArgument = await makeStartContext();
    await noArgument.execute("");
    const noArgumentResult = {
      plan: fs.readFileSync(absolute(PLAN), "utf8"),
      memory: fs.readFileSync(absolute(MEMORY), "utf8"),
      text: noArgument.synthetic[0].text,
    };
    expect(noArgumentResult.plan).toBe(templatePlan(firstBaseline));

    // The reset left a new round; put the task back to its previous state and commit again.
    writeTask(CLOSE_STATUS);
    commitAll();
    const secondBaseline = git("rev-parse", "HEAD").trim();
    const explicit = await makeStartContext();
    await explicit.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      templatePlan(secondBaseline),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(
      noArgumentResult.memory,
    );
    expect(explicit.synthetic[0].text).toBe(noArgumentResult.text);
  });

  it("writes the starting commit into a new plan's baseline line", async () => {
    initRepo();
    commitAll();
    const baseline = git("rev-parse", "HEAD").trim();
    const harness = await makeStartContext({ active: undefined });

    await harness.execute(TASK);

    const plan = fs.readFileSync(absolute(PLAN), "utf8");
    expect(plan).toContain(`> Review baseline: ${baseline}`);
    expect(plan).not.toContain("<baseline>");
  });

  it("records a missing baseline instead of failing outside a git repository", async () => {
    const harness = await makeStartContext({ active: undefined });

    await harness.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toContain(
      `> Review baseline: ${MISSING_BASELINE}`,
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
  });

  it("loads a task in another status read-only without compacting", async () => {
    initRepo();
    writeTask("Implementing", "Keep this round's content.");
    commitAll();
    const harness = await makeStartContext();

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      planText("Implementing", "Keep this round's content."),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe("# Memory\n");
    expect(harness.compacted).toEqual([]);
    expect(harness.order).toEqual(["set", "synthetic"]);
    expect(harness.synthetic[0].delivery).toBe(harness.delivery);
  });

  it("resets even when a task file has uncommitted changes", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const dirty = planText(CLOSE_STATUS, "Uncommitted edit.");
    fs.writeFileSync(absolute(PLAN), dirty);
    const harness = await makeStartContext();

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(harness.stored.map(([key]) => key)).toEqual([
      "active/ses_test",
      "compaction/ses_test",
    ]);
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.compacted).toHaveLength(1);
  });

  it("resets even when a task file is untracked", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    const harness = await makeStartContext();

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      templatePlan(MISSING_BASELINE),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(harness.stored.map(([key]) => key)).toEqual([
      "active/ses_test",
      "compaction/ses_test",
    ]);
    expect(harness.synthetic).toHaveLength(1);
  });

  it("resets outside a git repository", async () => {
    writeTask(CLOSE_STATUS);
    const harness = await makeStartContext();

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      templatePlan(MISSING_BASELINE),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(harness.stored.map(([key]) => key)).toEqual([
      "active/ses_test",
      "compaction/ses_test",
    ]);
    expect(harness.synthetic).toHaveLength(1);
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
});
