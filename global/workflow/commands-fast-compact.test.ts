import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fastCompactTask } from "./commands-fast-compact.ts";
import { TASK, PLAN, MEMORY } from "../testing/fixtures.ts";

describe("fastCompactTask", () => {
  let root: string;

  function absolute(relative: string): string {
    return path.join(root, ...relative.split("/"));
  }

  function planText(status: string, goal: string): string {
    return [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      `> Workflow status: ${status}`,
      "",
      "## Goal",
      "",
      goal,
      "",
    ].join("\n");
  }

  function makeContext(
    options: {
      active?: unknown;
      prompt?: string;
      parentID?: string;
      compactThrows?: boolean;
      messages?: unknown[];
    } = {},
  ) {
    const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
    const stored: Array<[string, unknown]> = [];
    const removed: string[] = [];
    const synthetic: unknown[] = [];
    const order: string[] = [];
    const active = Object.hasOwn(options, "active")
      ? options.active
      : {
          task: TASK,
          plan: absolute(PLAN),
          memory: absolute(MEMORY),
        };
    const session = {
      location: { directory: root },
      ...(options.parentID === undefined ? {} : { parentID: options.parentID }),
    };
    const ctx = {
      session: {
        get: async () => session,
        context: async () => options.messages ?? [{ type: "user" }],
        compact: async (input: { sessionID: string; delivery?: unknown }) => {
          order.push("compact");
          if (options.compactThrows === true) throw new Error("compact boom");
          compacted.push(input);
        },
        synthetic: async (input: unknown) => {
          order.push("synthetic");
          synthetic.push(input);
        },
      },
      storage: {
        get: async () => active,
        set: async (key: string, value: unknown) => {
          order.push("set");
          stored.push([key, value]);
        },
        remove: async (key: string) => {
          order.push("remove");
          removed.push(key);
        },
      },
    } as unknown as Parameters<typeof fastCompactTask>[0];
    const input = {
      sessionID: "ses_test",
      prompt: { text: options.prompt ?? "" },
      delivery: undefined,
    } as unknown as Parameters<typeof fastCompactTask>[1];
    return { ctx, input, compacted, stored, removed, synthetic, order };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-fast-compact-"));
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("queues compaction with the fixed summary and leaves the status alone", async () => {
    const planPath = path.join(root, PLAN);
    const content = planText("Implementing", "Ship the payback badge.");
    fs.writeFileSync(planPath, content);
    const { ctx, input, compacted, stored, synthetic, order } = makeContext();

    await expect(fastCompactTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
    expect(compacted).toEqual([{ sessionID: "ses_test", delivery: "queue" }]);
    expect(stored).toHaveLength(1);
    expect(stored[0][0]).toBe("compaction/ses_test");
    expect(stored[0][1]).toMatchObject({
      task: TASK,
      command: "fast-compact",
    });
    expect(synthetic).toEqual([]);
    expect(order).toEqual(["set", "compact"]);
  });

  it("reports a failed compaction instead of silently doing nothing", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing", "Real goal."));
    const { ctx, input, order, removed } = makeContext({ compactThrows: true });

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(fastCompactTask(ctx, input)).rejects.toThrow(
        "could not queue a compaction",
      );
    } finally {
      logged.mockRestore();
    }
    expect(order).toEqual(["set", "compact", "remove"]);
    expect(removed).toEqual(["compaction/ses_test"]);
  });

  it("skips compaction when the session has no messages", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing", "Real goal."));
    const { ctx, input, order, stored, compacted } = makeContext({ messages: [] });

    await expect(fastCompactTask(ctx, input)).resolves.toBeUndefined();

    expect(order).toEqual([]);
    expect(stored).toEqual([]);
    expect(compacted).toEqual([]);
  });

  it("rejects a task argument and points to /plan-start", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Discussing", "Real goal."));
    const { ctx, input, order } = makeContext({ prompt: TASK });

    await expect(fastCompactTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(order).toEqual([]);
  });

  it("refuses to run in a sub-session", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing", "Real goal."));
    const { ctx, input, order } = makeContext({ parentID: "ses_parent" });

    await expect(fastCompactTask(ctx, input)).rejects.toThrow("main session");
    expect(order).toEqual([]);
  });

  it("names the main-session fix first in a sub-session with no activation marker", async () => {
    const { ctx, input, order } = makeContext({ active: undefined, parentID: "ses_parent" });

    await expect(fastCompactTask(ctx, input)).rejects.toThrow("main session");
    expect(order).toEqual([]);
  });

  it("refuses while the plan has no active task", async () => {
    const { ctx, input, order } = makeContext({ active: undefined });

    await expect(fastCompactTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(order).toEqual([]);
  });

  it("refuses while the Goal is still the template placeholder", async () => {
    fs.writeFileSync(
      path.join(root, PLAN),
      planText("Discussing", "<one sentence on what this task must achieve>"),
    );
    const { ctx, input, order } = makeContext();

    await expect(fastCompactTask(ctx, input)).rejects.toThrow(
      "template placeholder",
    );
    expect(order).toEqual([]);
  });

  it("refuses while the plan has no Goal section", async () => {
    fs.writeFileSync(
      path.join(root, PLAN),
      [`# Plan: ${TASK}`, "", "> Workflow status: Discussing", ""].join("\n"),
    );
    const { ctx, input, order } = makeContext();

    await expect(fastCompactTask(ctx, input)).rejects.toThrow("is missing");
    expect(order).toEqual([]);
  });
});
