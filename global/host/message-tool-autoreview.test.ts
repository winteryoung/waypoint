import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readFileHook = vi.hoisted(() => ({
  beforeRead: undefined as ((file: string) => void) | undefined,
}));

// Only to simulate a concurrent status change between the two plan reads; every other call passes through.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const readFile = actual.readFile as (
    file: string,
    options?: unknown,
  ) => Promise<unknown>;
  return {
    ...actual,
    readFile: async (file: string, options?: unknown) => {
      readFileHook.beforeRead?.(String(file));
      return readFile(file, options);
    },
  };
});
import plugin from "../index.ts";
import {
  TASK,
  PLAN,
  MEMORY,
  SHARED_CONCLUSION_MARKER,
  type RegisteredTool,
} from "../testing/fixtures.ts";

describe("waypoint_message", () => {
  let root: string;
  let planPath: string;

  type MessageSynthetic = {
    sessionID: string;
    text: string;
    description?: string;
    resume?: boolean;
    delivery?: unknown;
  };

  function planTextFor(task: string, status: string): string {
    return [
      `# Plan: ${task}`,
      "",
      `> Memory: \`docs/memory/${task}.md\``,
      `> Workflow status: ${status}`,
      "",
      "## Goal",
      "",
      "Get automatic review working.",
      "",
    ].join("\n");
  }

  function planText(status: string): string {
    return planTextFor(TASK, status);
  }

  function marker() {
    return {
      task: TASK,
      plan: path.join(root, PLAN),
      memory: path.join(root, MEMORY),
    };
  }

  async function makeHarness(
    options: {
      active?: unknown;
      activeSequence?: unknown[];
      parentID?: string | null;
      callerGetFails?: boolean;
      syntheticFails?: boolean;
      autoReview?: unknown;
      autoReviewReadFails?: boolean;
    } = {},
  ) {
    const tools: RegisteredTool[] = [];
    const synthetic: MessageSynthetic[] = [];
    const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
    const order: string[] = [];
    const removed: string[] = [];
    const sessions: Record<
      string,
      { parentID?: string; location: { directory: string } }
    > = {
      ses_child: { location: { directory: root } },
      ses_parent: { location: { directory: root } },
    };
    if (options.parentID !== null) {
      sessions.ses_child.parentID = options.parentID ?? "ses_parent";
    }

    const ctx = {
      command: { transform: async () => {} },
      tool: {
        transform: async (
          edit: (editor: { add: (definition: RegisteredTool) => void }) => void,
        ) => {
          edit({ add: (definition) => tools.push(definition) });
        },
        hook: async () => {},
      },
      session: {
        get: async ({ sessionID }: { sessionID: string }) => {
          if (options.callerGetFails && sessionID === "ses_parent") {
            throw new Error("session get boom");
          }
          const session = sessions[sessionID];
          if (session === undefined) throw new Error("session not found");
          return session;
        },
        context: async () => [{ type: "user" }],
        synthetic: async (input: MessageSynthetic) => {
          if (options.syntheticFails) throw new Error("synthetic boom");
          order.push("synthetic");
          synthetic.push(input);
        },
        compact: async (input: { sessionID: string; delivery?: unknown }) => {
          order.push("compact");
          compacted.push(input);
        },
        hook: async () => {},
      },
      storage: {
        get: async (key: string) => {
          if (key === "auto-review/ses_parent") {
            if (removed.includes(key)) return undefined;
            if (options.autoReviewReadFails) throw new Error("storage down");
            return options.autoReview;
          }
          if (key !== "active/ses_parent") return undefined;
          if (options.activeSequence !== undefined) {
            return options.activeSequence.shift();
          }
          return Object.hasOwn(options, "active")
            ? options.active
            : marker();
        },
        set: async () => {},
        remove: async (key: string) => {
          removed.push(key);
        },
      },
      event: { subscribe: async function* () {} },
    } as unknown as Parameters<typeof plugin.setup>[0];

    await plugin.setup(ctx);
    const tool = tools.find((item) => item.name === "waypoint_message");
    if (tool === undefined) throw new Error("waypoint_message was not registered");
    return { tool, synthetic, compacted, order, removed };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-message-"));
    planPath = path.join(root, PLAN);
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    fs.writeFileSync(planPath, planText("Implementing"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("advances to implementation review on ok through the existing gate without compacting", async () => {
    const { tool, synthetic, compacted, order } = await makeHarness({
      autoReview: { task: TASK, fast: false },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("Implementation review");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementation review"));
    expect(compacted).toEqual([]);
    expect(order).toEqual(["synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].sessionID).toBe("ses_parent");
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).toContain("Implementation review");
  });

  it("uses the fast review prompt and compacts when the auto review marker asks for it", async () => {
    const { tool, synthetic, compacted, order, removed } = await makeHarness({
      autoReview: { task: TASK, fast: true },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("Implementation review");
    expect(compacted).toEqual([
      { sessionID: "ses_parent", delivery: "queue" },
    ]);
    expect(order).toEqual(["compact", "synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("Fast implementation review");
    expect(synthetic[0].text).toContain("F1 Scope/contract");
    expect(synthetic[0].text).toContain("code-review.result");
    expect(synthetic[0].text).toContain("never edit the status line by hand");
    expect(synthetic[0].text).toContain(SHARED_CONCLUSION_MARKER);
    expect(synthetic[0].text).not.toContain("Start a read-only subagent");
    expect(removed).toEqual(["auto-review/ses_parent"]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementation review"));
  });

  it("rejects a marker for another task and clears it", async () => {
    const { tool, synthetic, removed } = await makeHarness({
      autoReview: { task: "other", fast: true },
    });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("No auto review was requested");
    expect(synthetic).toEqual([]);
    expect(removed).toEqual(["auto-review/ses_parent"]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects an ok report when the auto review marker cannot be read", async () => {
    const { tool, synthetic, removed } = await makeHarness({
      autoReviewReadFails: true,
    });

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        tool.execute(
          {
            topic: "auto-review.result",
            payload: { status: "ok", task: TASK },
          },
          { sessionID: "ses_parent" },
        ),
      ).rejects.toThrow("No auto review was requested");
    } finally {
      logged.mockRestore();
    }

    expect(synthetic).toEqual([]);
    expect(removed).toEqual(["auto-review/ses_parent"]);
  });

  it("clears the auto review marker on a fail report", async () => {
    const { tool, synthetic, removed } = await makeHarness({
      autoReview: { task: TASK, fast: true },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "fail", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(removed).toEqual(["auto-review/ses_parent"]);
  });

  it("stops on ok when the existing gate rejects the status", async () => {
    fs.writeFileSync(planPath, planText("Plan approved"));
    const { tool, synthetic } = await makeHarness({
      autoReview: { task: TASK, fast: false },
    });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("Auto review advancement failed");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Plan approved"));
    expect(synthetic).toEqual([]);
  });

  it("accepts a single ok report and rejects a repeat", async () => {
    fs.writeFileSync(planPath, planText("Implementation review"));
    const { tool, synthetic } = await makeHarness({
      autoReview: { task: TASK, fast: false },
    });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).resolves.toHaveProperty("content");
    expect(synthetic).toHaveLength(1);

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("No auto review was requested");
    expect(synthetic).toHaveLength(1);
  });

  it("pins the task it validated when the active marker changes", async () => {
    const other = "other";
    const otherPlan = path.join(root, "docs", "plan", `${other}.md`);
    const otherMemory = path.join(root, "docs", "memory", `${other}.md`);
    fs.writeFileSync(otherPlan, planTextFor(other, "Implementing"));
    fs.writeFileSync(otherMemory, "# Memory\n");

    const first = marker();
    const second = { task: other, plan: otherPlan, memory: otherMemory };
    const { tool, synthetic } = await makeHarness({
      activeSequence: [first, second],
      autoReview: { task: TASK, fast: false },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("Implementation review");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementation review"));
    expect(fs.readFileSync(otherPlan, "utf8")).toBe(
      planTextFor(other, "Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).not.toContain("other.md");
  });

});
