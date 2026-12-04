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
  CODING_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_REVIEWING_STATUS,
  SEDIMENT_STATUS,
} from "../workflow/status.ts";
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
      autoReview: { task: TASK, fast: false },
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
      autoReview: { task: TASK, fast: false },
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
    ).rejects.toThrow("No auto review was requested");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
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

  it("writes Plan approved on a plan-review pass", async () => {
    fs.writeFileSync(planPath, planText(PLAN_REVIEWING_STATUS));
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "plan-review.result",
        payload: { task: TASK, conclusion: "pass" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain(PLAN_APPROVED_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(
      planText(PLAN_APPROVED_STATUS),
    );
    expect(synthetic).toEqual([]);
  });

  it("writes Implementation approved on a code-review pass", async () => {
    fs.writeFileSync(planPath, planText(IMPLEMENTATION_REVIEWING_STATUS));
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "code-review.result",
        payload: { task: TASK, conclusion: "pass" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain(SEDIMENT_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText(SEDIMENT_STATUS));
    expect(synthetic).toEqual([]);
  });

  it("accepts a repeated pass when already at the target status", async () => {
    const content = planText(PLAN_APPROVED_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "plan-review.result",
        payload: { task: TASK, conclusion: "pass" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("no need to write again");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects pass outside the matching reviewing status", async () => {
    const content = planText(CODING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: TASK, conclusion: "pass" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow(PLAN_REVIEWING_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("reports an empty status without blank quotes", async () => {
    const content = planText("");
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: TASK, conclusion: "pass" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("empty");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects a review result whose task does not match", async () => {
    const content = planText(PLAN_REVIEWING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: "other", conclusion: "pass" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("does not match");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects a review result from a subagent even when the parent has a marker", async () => {
    const content = planText(PLAN_REVIEWING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: TASK, conclusion: "pass" },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("/plan-start");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("accepts a fail review result without changing the plan", async () => {
    const content = planText(IMPLEMENTATION_REVIEWING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "code-review.result",
        payload: { task: TASK, conclusion: "fail" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("fail");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects fail outside the matching reviewing status", async () => {
    const content = planText(SEDIMENT_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "code-review.result",
          payload: { task: TASK, conclusion: "fail" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow(IMPLEMENTATION_REVIEWING_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("stops a review pass when the status changes between the two reads", async () => {
    fs.writeFileSync(planPath, planText(PLAN_REVIEWING_STATUS));
    let planReads = 0;
    readFileHook.beforeRead = (file) => {
      if (path.resolve(file) !== path.resolve(planPath)) return;
      planReads += 1;
      if (planReads === 2) {
        fs.writeFileSync(planPath, planText("Knowledge captured"));
      }
    };

    try {
      const { tool } = await makeHarness();

      const error = await tool
        .execute(
          {
            topic: "plan-review.result",
            payload: { task: TASK, conclusion: "pass" },
          },
          { sessionID: "ses_parent" },
        )
        .catch((reason) => reason);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("The plan status changed after it was read");
      expect((error as Error).message).toContain("rerun `/plan-review`");
      expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Knowledge captured"));
    } finally {
      readFileHook.beforeRead = undefined;
    }
  });

  it("leaves the plan unchanged when the tool is not called", () => {
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });
});
