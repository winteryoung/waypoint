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
import { codeReviewTask, planReviewTask } from "./commands-review.ts";
import {
  CODING_STATUS,
  IMPLEMENTATION_APPROVED_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
} from "./status.ts";
import {
  TASK,
  PLAN,
  MEMORY,
  SHARED_CONCLUSION_MARKER,
  readPromptText,
} from "../testing/fixtures.ts";

type GateRun = typeof planReviewTask;
type GateContext = Parameters<GateRun>[0];
type GateInput = Parameters<GateRun>[1];

function describeReviewCommand(config: {
  label: string;
  command: string;
  topic: string;
  summary: string;
  fastSummary: string;
  fastMarker: string;
  run: GateRun;
  advanceFrom: string;
  reviewing: string;
  promptReviewing: string;
  promptPassed: string;
  /** Whether the full (non-fast) handoff compacts before handing off. */
  fullCompacts: boolean;
  reentryFrom?: string;
}) {
  describe(config.label, () => {
    let root: string;
    let planPath: string;

    function planText(status: string): string {
      return [
        `# Plan: ${TASK}`,
        "",
        `> Memory: \`docs/memory/${TASK}.md\``,
        `> Workflow status: ${status}`,
        "",
        "## Goal",
        "",
        "Get the review handoff working.",
        "",
      ].join("\n");
    }

    function absolute(relative: string): string {
      return path.join(root, ...relative.split("/"));
    }

    type SyntheticInput = {
      text: string;
      resume?: boolean;
      description?: string;
      delivery?: unknown;
    };

    function activeMarker() {
      return {
        task: TASK,
        plan: path.join(root, PLAN),
        memory: path.join(root, MEMORY),
      };
    }

    function makeContext(
      beforePush?: (input: SyntheticInput, call: number) => void,
      options: { active?: unknown; prompt?: string } = {},
    ) {
      const synthetic: SyntheticInput[] = [];
      const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
      const order: string[] = [];
      const removed: string[] = [];
      const delivery = { kind: "test-delivery" };
      const active = Object.hasOwn(options, "active")
        ? options.active
        : activeMarker();
      const ctx = {
        session: {
          get: async () => ({ location: { directory: root } }),
          context: async () => [{ type: "user" }],
          compact: async (input: { sessionID: string; delivery?: unknown }) => {
            order.push("compact");
            compacted.push(input);
          },
          synthetic: async (input: SyntheticInput) => {
            order.push("synthetic");
            beforePush?.(input, synthetic.length);
            synthetic.push(input);
          },
        },
        storage: {
          get: async () => active,
          set: async () => {},
          remove: async (key: string) => {
            removed.push(key);
          },
        },
      } as unknown as GateContext;
      const input = {
        sessionID: "ses_test",
        prompt: { text: options.prompt ?? "" },
        delivery,
      } as unknown as GateInput;
      return { ctx, input, synthetic, compacted, order, removed, delivery };
    }

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), `waypoint-${config.command}-`));
      planPath = path.join(root, PLAN);
      fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
      fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
      fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    });

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    it("advances the status and hands off filled placeholders", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      const { ctx, input, synthetic, compacted, order } = makeContext();

      await expect(config.run(ctx, input)).resolves.toBeUndefined();

      expect(fs.readFileSync(planPath, "utf8")).toBe(
        planText(config.reviewing),
      );
      if (config.fullCompacts) {
        expect(compacted).toEqual([
          { sessionID: "ses_test", delivery: "queue" },
        ]);
        expect(order).toEqual(["compact", "synthetic"]);
      } else {
        expect(compacted).toEqual([]);
        expect(order).toEqual(["synthetic"]);
      }
      expect(synthetic).toHaveLength(1);
      expect(synthetic[0].resume).toBe(true);
      expect(synthetic[0].description).toBe(config.summary);
      expect(synthetic[0].delivery).toBe("queue");

      const text = synthetic[0].text;
      expect(text).toContain(TASK);
      expect(text).toContain(absolute(PLAN));
      expect(text).toContain(absolute(MEMORY));
      expect(text).not.toContain("<task>");
      expect(text).not.toContain("<plan>");
      expect(text).not.toContain("<memory>");
      expect(text).toContain(config.promptReviewing);
      expect(text).toContain(config.promptPassed);
      expect(text).toContain("waypoint_message");
      expect(text).toContain(config.topic);
      expect(text).not.toContain("only then change the value");
      expect(text).toContain("never edit the status line by hand");
      expect(text).toContain("git add");
      expect(text).toContain("Start a read-only subagent");
      expect(text).toContain(SHARED_CONCLUSION_MARKER);
      if (config.command === "code-review") {
        expect(text).toContain(readPromptText("code-size.md").trim());
        expect(text).toContain("Code size rule");
        expect(text).toContain("60 lines");
        expect(text).toContain("400 non-blank lines");
        expect(text).toContain("local variable count");
      }
    });

    const reentryFrom = config.reentryFrom;
    if (reentryFrom !== undefined) {
      it("re-opens review from the approved state and writes the reviewing status", async () => {
        fs.writeFileSync(planPath, planText(reentryFrom));
        const { ctx, input, synthetic, order } = makeContext();

        await expect(config.run(ctx, input)).resolves.toBeUndefined();

        expect(fs.readFileSync(planPath, "utf8")).toBe(
          planText(config.reviewing),
        );
        expect(order).toEqual(
          config.fullCompacts ? ["compact", "synthetic"] : ["synthetic"],
        );
        expect(synthetic).toHaveLength(1);
        expect(synthetic[0].description).toBe(config.summary);
        expect(synthetic[0].text).toContain(config.topic);
        expect(synthetic[0].text).toContain(config.promptReviewing);
        expect(synthetic[0].text).toContain(config.promptPassed);

        fs.writeFileSync(planPath, planText(reentryFrom));
        const fast = makeContext(undefined, { prompt: " --fast " });
        await expect(config.run(fast.ctx, fast.input)).resolves.toBeUndefined();

        expect(fs.readFileSync(planPath, "utf8")).toBe(
          planText(config.reviewing),
        );
        expect(fast.compacted).toHaveLength(1);
        expect(fast.synthetic).toHaveLength(1);
        expect(fast.synthetic[0].description).toBe(config.fastSummary);
      });
    }

    it("uses the fast prompt and its common on --fast", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      const { ctx, input, synthetic, compacted, order } = makeContext(undefined, {
        prompt: " --fast ",
      });

      await expect(config.run(ctx, input)).resolves.toBeUndefined();

      expect(fs.readFileSync(planPath, "utf8")).toBe(
        planText(config.reviewing),
      );
      expect(compacted).toEqual([{ sessionID: "ses_test", delivery: "queue" }]);
      expect(order).toEqual(["compact", "synthetic"]);
      expect(synthetic).toHaveLength(1);
      expect(synthetic[0].description).toBe(config.fastSummary);
      const text = synthetic[0].text;
      expect(text).toContain(config.fastMarker);
      expect(text).toContain("maps to full criterion");
      expect(text).toContain(config.topic);
      expect(text).toContain("never edit the status line by hand");
      expect(text).toContain(SHARED_CONCLUSION_MARKER);
      expect(text).not.toContain("Start a read-only subagent");
      expect(text).not.toContain("<task>");
      if (config.command === "code-review") {
        expect(text).toContain(readPromptText("code-size.md").trim());
        expect(text).toContain("line counts and symbol listings");
        expect(text).toContain("escalate to full review");
        expect(text).toContain("F4 Size");
      }
    });

    it("treats a repeated --fast as one flag and rejects unknown or text arguments", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));

      const repeated = makeContext(undefined, {
        prompt: "--fast --fast",
      });
      await expect(
        config.run(repeated.ctx, repeated.input),
      ).resolves.toBeUndefined();
      expect(repeated.synthetic).toHaveLength(1);

      const unknown = makeContext(undefined, { prompt: "--slow" });
      await expect(config.run(unknown.ctx, unknown.input)).rejects.toThrow(
        "Unknown argument",
      );
      expect(unknown.synthetic).toEqual([]);

      const text = makeContext(undefined, { prompt: TASK });
      await expect(config.run(text.ctx, text.input)).rejects.toThrow(
        "/plan-start",
      );
      expect(text.synthetic).toEqual([]);
      expect(fs.readFileSync(planPath, "utf8")).toBe(
        planText(config.reviewing),
      );
    });

    it("reruns without touching the plan bytes", async () => {
      const content = `\uFEFF# Plan: ${TASK}\r\n\r\n> Workflow status: ${config.reviewing}\r\n\r\n## Goal\r\n\r\nWorks.\r\n`;
      fs.writeFileSync(planPath, content);
      const { ctx, input, synthetic } = makeContext();

      await expect(config.run(ctx, input)).resolves.toBeUndefined();

      expect(fs.readFileSync(planPath, "utf8")).toBe(content);
      expect(synthetic).toHaveLength(1);
    });

    it("stops before writing or handing off when the gate rejects the status", async () => {
      const content = planText("Done");
      fs.writeFileSync(planPath, content);
      const { ctx, input, synthetic } = makeContext();

      await expect(config.run(ctx, input)).rejects.toThrow("Done");

      expect(fs.readFileSync(planPath, "utf8")).toBe(content);
      expect(synthetic).toEqual([]);
    });

    it("stops when the status changes between the two reads", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      let planReads = 0;
      readFileHook.beforeRead = (file) => {
        if (path.resolve(file) !== path.resolve(planPath)) return;
        planReads += 1;
        // Change the status before the second read, simulating a human or another session advancing concurrently.
        if (planReads === 2) {
          fs.writeFileSync(planPath, planText(IMPLEMENTATION_APPROVED_STATUS));
        }
      };

      try {
        const { ctx, input, synthetic } = makeContext();

        const error = await config.run(ctx, input).catch((reason) => reason);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain("The plan status changed after it was read");
        expect((error as Error).message).toContain(
          `rerun \`/${config.command}\``,
        );
        expect(synthetic).toEqual([]);
      } finally {
        readFileHook.beforeRead = undefined;
      }
    });

    it("recovers by rerunning when the handoff fails after advancing", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      const failing = makeContext((_input, call) => {
        if (call === 0) throw new Error("synthetic boom");
      });

      await expect(config.run(failing.ctx, failing.input)).rejects.toThrow(
        `rerun \`/${config.command}\` to resend`,
      );
      if (config.fullCompacts) {
        expect(failing.removed).toContain("compaction/ses_test");
      } else {
        expect(failing.removed).toEqual([]);
      }
      expect(fs.readFileSync(planPath, "utf8")).toBe(
        planText(config.reviewing),
      );

      const retry = makeContext();
      await expect(config.run(retry.ctx, retry.input)).resolves.toBeUndefined();
      expect(retry.synthetic).toHaveLength(1);
    });

    it("rejects a task argument and points to /plan-start", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      const { ctx, input, synthetic } = makeContext(undefined, {
        prompt: TASK,
      });

      await expect(config.run(ctx, input)).rejects.toThrow("/plan-start");
      expect(synthetic).toEqual([]);
      expect(fs.readFileSync(planPath, "utf8")).toBe(
        planText(config.advanceFrom),
      );
    });

    it("points to /plan-start when no task is active", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      const { ctx, input, synthetic } = makeContext(undefined, {
        active: null,
      });

      await expect(config.run(ctx, input)).rejects.toThrow("/plan-start");
      expect(synthetic).toEqual([]);
      expect(fs.readFileSync(planPath, "utf8")).toBe(
        planText(config.advanceFrom),
      );
    });
  });
}

describeReviewCommand({
  label: "planReviewTask",
  command: "plan-review",
  topic: "plan-review.result",
  summary: "Plan review",
  fastSummary: "Fast plan review",
  fastMarker: "F1 Goal/scope",
  run: planReviewTask,
  advanceFrom: PLAN_DISCUSSION_STATUS,
  reviewing: PLAN_REVIEWING_STATUS,
  promptReviewing: PLAN_REVIEWING_STATUS,
  promptPassed: PLAN_APPROVED_STATUS,
  fullCompacts: true,
  reentryFrom: PLAN_APPROVED_STATUS,
});

describeReviewCommand({
  label: "codeReviewTask",
  command: "code-review",
  topic: "code-review.result",
  summary: "Implementation review",
  fastSummary: "Fast implementation review",
  fastMarker: "F1 Scope/contract",
  run: codeReviewTask,
  advanceFrom: CODING_STATUS,
  reviewing: IMPLEMENTATION_REVIEWING_STATUS,
  promptReviewing: IMPLEMENTATION_REVIEWING_STATUS,
  promptPassed: IMPLEMENTATION_APPROVED_STATUS,
  fullCompacts: false,
  reentryFrom: IMPLEMENTATION_APPROVED_STATUS,
});

