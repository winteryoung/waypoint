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
  IMPLEMENTATION_APPROVED_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_REVIEWING_STATUS,
} from "../workflow/status.ts";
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

    expect(result.content).toContain(IMPLEMENTATION_APPROVED_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(
      planText(IMPLEMENTATION_APPROVED_STATUS),
    );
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
    const content = planText(IMPLEMENTATION_APPROVED_STATUS);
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
        fs.writeFileSync(planPath, planText("Implementing"));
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
      expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
    } finally {
      readFileHook.beforeRead = undefined;
    }
  });

  it("leaves the plan unchanged when the tool is not called", () => {
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });
});
