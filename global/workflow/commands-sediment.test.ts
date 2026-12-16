import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sedimentTask } from "./commands-sediment.ts";
import { TASK, PLAN, MEMORY, TEMPLATES_DIR } from "../testing/fixtures.ts";

describe("sedimentTask", () => {
  let root: string;

  function planText(status: string): string {
    return [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      `> Workflow status: ${status}`,
      "",
      "## Goal",
      "",
      "Get the knowledge capture handoff working.",
      "",
    ].join("\n");
  }

  function makeContext(options: { active?: unknown; prompt?: string } = {}) {
    const synthetic: Array<{
      text: string;
      resume?: boolean;
      description?: string;
      delivery?: unknown;
    }> = [];
    const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
    const order: string[] = [];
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
        compact: async (input: { sessionID: string; delivery?: unknown }) => {
          order.push("compact");
          compacted.push(input);
        },
        synthetic: async (input: {
          text: string;
          resume?: boolean;
          delivery?: unknown;
        }) => {
          order.push("synthetic");
          synthetic.push(input);
        },
      },
      storage: {
        get: async () => active,
        set: async () => {},
        remove: async () => {},
      },
    } as unknown as Parameters<typeof sedimentTask>[0];
    const input = {
      sessionID: "ses_test",
      prompt: { text: options.prompt ?? "" },
      delivery: undefined,
    } as unknown as Parameters<typeof sedimentTask>[1];
    return { ctx, input, synthetic, compacted, order };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-sediment-"));
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("rejects a task argument and points to /plan-start", async () => {
    const planPath = path.join(root, PLAN);
    const before = planText("Implementation approved");
    fs.writeFileSync(planPath, before);
    const { ctx, input, synthetic } = makeContext({ prompt: TASK });

    await expect(sedimentTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(before);
  });

  it("hands the sediment checklist over without compacting the session", async () => {
    const planPath = path.join(root, PLAN);
    const content = planText("Implementation approved");
    fs.writeFileSync(planPath, content);
    const { ctx, input, synthetic, compacted, order } = makeContext();

    await expect(sedimentTask(ctx, input)).resolves.toBeUndefined();

    // The round's last handoff: nothing downstream inherits a smaller context.
    expect(compacted).toEqual([]);
    expect(order).toEqual(["synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    // The template path must be absolute in the install directory, never the source repository's `global/templates`.
    expect(synthetic[0].text).toContain(
      path.join(TEMPLATES_DIR, "plan.md"),
    );
    expect(synthetic[0].text).not.toContain("global/templates");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("appends the conservative rules after the standard checklist on --conservative", async () => {
    const planPath = path.join(root, PLAN);
    const content = planText("Implementation approved");
    fs.writeFileSync(planPath, content);
    const { ctx, input, synthetic } = makeContext({
      prompt: " --conservative ",
    });

    await expect(sedimentTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].description).toBe("Capture knowledge");
    const text = synthetic[0].text;
    // The shared steps appear exactly once: the conservative file only overrides the step 2 threshold.
    expect(text).toContain("## 1. Resolve open items");
    expect(text).toContain("### Landing criteria");
    expect(text).toContain("## 3. Report");
    expect(text).toContain("Conservative knowledge capture");
    expect(text).toContain("Strong-reason threshold");
    expect(text).toContain("an error actually happened while working on this task");
    expect(text).toContain("the human explicitly stated this rule during this task");
    expect(text.indexOf("## 2. Scan for knowledge")).toBeLessThan(
      text.indexOf("# Conservative knowledge capture"),
    );
    expect(text).not.toContain("<task>");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("stays text-identical to the standard checklist without the flag", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementation approved"));
    const { ctx, input, synthetic } = makeContext();

    await expect(sedimentTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].description).toBe("Capture knowledge");
    expect(synthetic[0].text).not.toContain("Conservative knowledge capture");
    expect(synthetic[0].text).not.toContain("Strong-reason threshold");
  });

  it("treats a repeated --conservative as one flag and rejects unknown or text arguments", async () => {
    const planPath = path.join(root, PLAN);
    const content = planText("Implementation approved");
    fs.writeFileSync(planPath, content);

    const repeated = makeContext({
      prompt: "--conservative --conservative",
    });
    await expect(
      sedimentTask(repeated.ctx, repeated.input),
    ).resolves.toBeUndefined();
    expect(repeated.synthetic).toHaveLength(1);
    expect(
      repeated.synthetic[0].text.split("Conservative knowledge capture"),
    ).toHaveLength(2);

    const unknown = makeContext({ prompt: "--strict" });
    await expect(sedimentTask(unknown.ctx, unknown.input)).rejects.toThrow(
      "Unknown argument",
    );
    expect(unknown.synthetic).toEqual([]);

    const text = makeContext({ prompt: TASK });
    await expect(sedimentTask(text.ctx, text.input)).rejects.toThrow(
      "/plan-start",
    );
    expect(text.synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("points to /plan-start when no task is active", async () => {
    const { ctx, input, synthetic, compacted } = makeContext({ active: null });

    await expect(sedimentTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
    expect(compacted).toEqual([]);
  });
});
