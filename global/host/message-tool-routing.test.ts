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
      skill: { transform: async () => {} },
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

  it("rejects an unknown topic", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute({ topic: "unknown.result" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("Unknown topic");
  });

  it("rejects an unknown to target", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        { topic: "auto-review.result", to: "other" },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("Unknown to");
  });

  it("forwards an envelope to the parent session", async () => {
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "note",
        payload: { value: 1 },
        to: "parent",
      },
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("parent session");
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].sessionID).toBe("ses_parent");
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain("ses_child");
    expect(synthetic[0].text).toContain("note");
    expect(synthetic[0].text).toContain('"value": 1');
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects forwarding when the caller has no parent", async () => {
    const { tool } = await makeHarness({ parentID: null });

    await expect(
      tool.execute({ topic: "note", to: "parent" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("no parent session");
  });

  it("rejects forwarding when the parent injection fails", async () => {
    const { tool } = await makeHarness({ syntheticFails: true });

    await expect(
      tool.execute({ topic: "note", to: "parent" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("Failed to forward to the parent session");
  });

  it("dispatches when to is explicitly plugin", async () => {
    const { tool, synthetic } = await makeHarness({
      autoReview: { task: TASK },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "fail", task: TASK },
        to: "plugin",
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects an auto-review report when session.get fails", async () => {
    const { tool } = await makeHarness({ callerGetFails: true });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("session.get");
  });

  it("rejects an auto-review report when the current session has no active task", async () => {
    const { tool } = await makeHarness({ active: null });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("/plan-start");
  });

  it("rejects an auto-review report from a subagent instead of using its parent's marker", async () => {
    const { tool, synthetic } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects an unparseable activation marker", async () => {
    const { tool } = await makeHarness({ active: { task: TASK } });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("unparseable");
  });

  it("rejects a report whose task does not match the active task", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: "other" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("does not match");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("accepts a fail report without changing the plan", async () => {
    const { tool, synthetic } = await makeHarness({
      autoReview: { task: TASK },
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
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects an ok report when the session did not request an auto review", async () => {
    const { tool, synthetic } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("without `--no-review`");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

});
