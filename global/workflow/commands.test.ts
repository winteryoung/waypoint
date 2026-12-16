import { execFileSync } from "node:child_process";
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
import {
  closeTask,
  codeReviewTask,
  codeTask,
  fastCompactTask,
  planReviewTask,
  sedimentTask,
} from "./commands.ts";
import {
  CODING_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
  SEDIMENT_STATUS,
} from "./status.ts";
import {
  TASK,
  PLAN,
  MEMORY,
  TEMPLATES_DIR,
  SHARED_CONCLUSION_MARKER,
  readPromptText,
} from "../testing/fixtures.ts";

describe("codeTask", () => {
  let root: string;
  let headCommit: string;

  function git(...args: string[]): string {
    return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  }

  function initRepo(): void {
    git("init", "-q");
    git("config", "user.name", "Waypoint Test");
    git("config", "user.email", "waypoint@example.com");
    git("commit", "--allow-empty", "-q", "-m", "init");
    headCommit = git("rev-parse", "HEAD").trim();
  }

  function planText(status: string): string {
    return [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      `> Workflow status: ${status}`,
      `> Review baseline: ${headCommit}`,
      "",
      "## Goal",
      "",
      "Get the coding handoff working.",
      "",
      "## Open decisions",
      "",
      "- None",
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
      plan: absolute(PLAN),
      memory: absolute(MEMORY),
    };
  }

  function makeContext(
    beforePush?: (input: SyntheticInput, call: number) => void,
    options: { active?: unknown; prompt?: string } = {},
  ) {
    const synthetic: SyntheticInput[] = [];
    const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
    const stored: Array<[string, unknown]> = [];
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
        set: async (key: string, value: unknown) => {
          order.push("set");
          stored.push([key, value]);
        },
        remove: async (key: string) => {
          removed.push(key);
        },
      },
    } as unknown as Parameters<typeof codeTask>[0];
    const input = {
      sessionID: "ses_test",
      prompt: { text: options.prompt ?? "" },
      delivery,
    } as unknown as Parameters<typeof codeTask>[1];
    return { ctx, input, synthetic, compacted, stored, order, removed, delivery };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-code-"));
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    initRepo();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("advances plan review approval to coding and hands off", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Plan approved"));
    const { ctx, input, synthetic, compacted, stored, order, removed } =
      makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].description).toBe("Start coding");
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).toContain(absolute(PLAN));
    expect(synthetic[0].text).toContain(absolute(MEMORY));
    expect(synthetic[0].text).not.toContain("waypoint_message");
    expect(synthetic[0].text).not.toContain("subagent");
    expect(synthetic[0].text).toContain(readPromptText("code-size.md").trim());
    expect(synthetic[0].text).toContain("Code size rule");
    expect(synthetic[0].text).toContain("60 lines");
    expect(synthetic[0].text).toContain("400 non-blank lines");
    expect(synthetic[0].text).toContain("responsibility blocks");
    expect(synthetic[0].text).toContain("local variables");
    // `Plan approved` already compacted before the review handoff, so `/code` keeps the session.
    expect(compacted).toEqual([]);
    expect(stored).toEqual([]);
    expect(order).toEqual(["synthetic"]);
    // A new `/code` first clears any auto review marker left by the previous run.
    expect(removed).toEqual(["auto-review/ses_test"]);
  });

  it("hands off without compacting even when compaction would fail", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Plan approved"));
    const { ctx, input, synthetic, compacted, removed } = makeContext();
    const harness = ctx as unknown as {
      session: { compact: () => Promise<void> };
    };
    harness.session.compact = async () => {
      throw new Error("compact boom");
    };

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe("queue");
    expect(compacted).toEqual([]);
    expect(removed).toEqual(["auto-review/ses_test"]);
  });

  it("still hands off from Discussing when compaction fails", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Discussing"));
    const { ctx, input, synthetic, compacted, removed } = makeContext(
      undefined,
      { prompt: "--skip-plan-review" },
    );
    const harness = ctx as unknown as {
      session: { compact: () => Promise<void> };
    };
    harness.session.compact = async () => {
      throw new Error("compact boom");
    };

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe("queue");
    expect(compacted).toEqual([]);
    // A failed compaction must not leave the marker behind for the next compaction.
    expect(removed).toContain("compaction/ses_test");
  });

  it("still hands off from Discussing when the session has no messages", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Discussing"));
    const { ctx, input, synthetic, compacted } = makeContext(undefined, {
      prompt: "--skip-plan-review",
    });
    const harness = ctx as unknown as {
      session: { context: () => Promise<unknown[]> };
    };
    harness.session.context = async () => [];

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe("queue");
    expect(compacted).toEqual([]);
  });

  it("keeps running while coding without touching the file bytes", async () => {
    const content = `\uFEFF# Plan: ${TASK}\r\n\r\n> Workflow status: Implementing\r\n> Review baseline: ${headCommit}\r\n\r\n## Open decisions\r\n\r\n- None\r\n\r\n## Goal\r\n\r\nWorks.\r\n`;
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic, compacted } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toHaveLength(1);
    // Rerunning in `Implementing` continues the same implementation session.
    expect(compacted).toEqual([]);
  });

  it("keeps a baseline that resolves to a commit and only advances the status", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Plan approved"));
    const { ctx, input } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );
  });

  it("rewrites an unresolvable baseline to HEAD before advancing", async () => {
    const content = planText("Plan approved").replace(
      headCommit,
      "unavailable",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );
    expect(synthetic).toHaveLength(1);
  });

  it("adds the baseline line when it is absent", async () => {
    const content = [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      "> Workflow status: Plan approved",
      "",
      "## Goal",
      "",
      "Get the coding handoff working.",
      "",
      "## Open decisions",
      "",
      "- None",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    const expected = content.replace(
      "> Workflow status: Plan approved",
      `> Workflow status: Implementing\n> Review baseline: ${headCommit}`,
    );
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(expected);
  });

  it("keeps an empty baseline and continues when the repository has no HEAD", async () => {
    fs.rmSync(path.join(root, ".git"), { recursive: true, force: true });
    const content = planText("Plan approved").replace(
      headCommit,
      "unavailable",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    const expected = content.replace(
      "> Workflow status: Plan approved",
      "> Workflow status: Implementing",
    );
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(expected);
    expect(synthetic).toHaveLength(1);
  });

  it("inserts an unavailable baseline when the line is missing and there is no HEAD", async () => {
    fs.rmSync(path.join(root, ".git"), { recursive: true, force: true });
    const content = [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      "> Workflow status: Plan approved",
      "",
      "## Goal",
      "",
      "Get the coding handoff working.",
      "",
      "## Open decisions",
      "",
      "- None",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    const expected = content.replace(
      "> Workflow status: Plan approved",
      "> Workflow status: Implementing\n> Review baseline: unavailable",
    );
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(expected);
  });

  it("stops before writing or handing off when Open decisions is not cleared", async () => {
    const content = planText("Plan approved").replace(
      "## Open decisions\n\n- None",
      "## Open decisions\n\n- Decide later",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("Open decisions");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("also stops with --skip-plan-review when Open decisions is not cleared", async () => {
    const content = planText("Discussing").replace(
      "## Open decisions\n\n- None",
      "## Open decisions\n\n- Decide later",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--skip-plan-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("Open decisions");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("treats a missing Open decisions section as not cleared", async () => {
    const content = planText("Plan approved").replace(
      "\n## Open decisions\n\n- None\n",
      "",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("Open decisions");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("accepts comments and blank lines inside a cleared Open decisions section", async () => {
    const content = planText("Plan approved").replace(
      "- None",
      "<!-- resolved -->\n\n- None",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      content.replace("Plan approved", "Implementing"),
    );
  });

  it("reports only the status gate when the gate stops even if Open decisions is not cleared", async () => {
    const content = planText("Implementation review").replace(
      "## Open decisions\n\n- None",
      "## Open decisions\n\n- Decide later",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("the coding phase is over");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops before writing or handing off when the status is too early", async () => {
    const content = planText("Discussing").replace(headCommit, "unavailable");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("only");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops after coding without touching the plan", async () => {
    const content = planText("Implementation review");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("the coding phase is over");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops after implementation approval and points at a direct small change plus /code-review", async () => {
    const content = planText("Implementation approved");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("small change");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops when the plan is missing", async () => {
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("Plan not found");
    expect(synthetic).toEqual([]);
  });

  it("stops when the status line is missing", async () => {
    const content = `# Plan: ${TASK}\n\n## Goal\n\nWorks.\n`;
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("missing");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("rewrites only the status value in a BOM + CRLF plan", async () => {
    const content = `\uFEFF# Plan: ${TASK}\r\n\r\n> Workflow status: Plan approved\r\n> Review baseline: ${headCommit}\r\n\r\n## Open decisions\r\n\r\n- None\r\n\r\n## Goal\r\n\r\nWorks.\r\n`;
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      content.replace("Plan approved", "Implementing"),
    );
  });

  it("recovers by rerunning when the handoff fails after the status advanced", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Plan approved"));
    const failing = makeContext((_input, call) => {
      if (call === 0) throw new Error("synthetic boom");
    });

    await expect(codeTask(failing.ctx, failing.input)).rejects.toThrow(
      "rerun `/code` to resend",
    );
    expect(failing.removed).not.toContain("compaction/ses_test");
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );

    const retry = makeContext();
    await expect(codeTask(retry.ctx, retry.input)).resolves.toBeUndefined();
    expect(retry.synthetic).toHaveLength(1);
  });

  it("rejects a task argument and points to /plan-start", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, { prompt: TASK });

    await expect(codeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
  });

  it("points to /plan-start when no task is active", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, { active: null });

    await expect(codeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
  });

  it("accepts --auto-review before or after other whitespace", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "\t --auto-review  ",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("waypoint_message");
    expect(synthetic[0].text).toContain("auto-review.result");
    expect(synthetic[0].text).toContain(TASK);
  });

  it("treats a repeated --auto-review as one flag", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-review --auto-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("waypoint_message");
  });

  it("writes a non-fast auto review marker before the handoff", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic, stored, order } = makeContext(undefined, {
      prompt: "--auto-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual(["auto-review/ses_test"]);
    expect(stored[0][1]).toEqual({ task: TASK, fast: false });
    expect(order).toEqual(["set", "synthetic"]);
    expect(synthetic).toHaveLength(1);
  });

  it("writes the auto review marker with fast set before handoff and implies auto review", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic, stored, order } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual(["auto-review/ses_test"]);
    expect(stored[0][1]).toEqual({ task: TASK, fast: true });
    // Write the auto review marker first, then hand off without compacting.
    expect(order).toEqual(["set", "synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("auto-review.result");
    expect(synthetic[0].text).toContain("waypoint_message");
  });

  it("rejects --auto-review with --auto-fast-review", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic, stored } = makeContext(undefined, {
      prompt: "--auto-review --auto-fast-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("cannot be used together");
    expect(stored).toEqual([]);
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );
  });

  it("stops before handoff when the auto review marker cannot be written", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });
    const harness = ctx as unknown as {
      storage: { set: (key: string, value: unknown) => Promise<void> };
    };
    harness.storage.set = async (key: string) => {
      if (key === "auto-review/ses_test") throw new Error("storage down");
    };

    await expect(codeTask(ctx, input)).rejects.toThrow("auto review marker");

    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );
  });

  it("clears the auto review marker when the coding gate rejects the status", async () => {
    const content = planText("Discussing");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic, removed, stored } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("only");

    expect(stored.map(([key]) => key)).toEqual(["auto-review/ses_test"]);
    expect(removed).toEqual(["auto-review/ses_test", "auto-review/ses_test"]);
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
  });

  it("rejects an unknown -- flag", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-fix",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("Unknown argument");
    expect(synthetic).toEqual([]);
  });

  it("rejects extra text after --auto-review", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-review extra",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("Does not accept a task argument");
    expect(synthetic).toEqual([]);
  });

  it("starts coding from Discussing with --skip-plan-review and compacts once", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Discussing"));
    const { ctx, input, synthetic, compacted, order, stored } = makeContext(
      undefined,
      { prompt: "--skip-plan-review" },
    );

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain(TASK);
    // Discussing is the one entry with no compaction yet: the marker is written, then compaction queues before the handoff.
    expect(stored.map(([key]) => key)).toEqual(["compaction/ses_test"]);
    expect(compacted).toEqual([{ sessionID: "ses_test", delivery: "queue" }]);
    expect(order).toEqual(["set", "compact", "synthetic"]);
  });

  it("starts coding from Plan review with --skip-plan-review", async () => {
    const content = planText("Plan review");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic, compacted } = makeContext(undefined, {
      prompt: "--skip-plan-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      content.replace("> Workflow status: Plan review", "> Workflow status: Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    // The plan review handoff already compacted this session.
    expect(compacted).toEqual([]);
  });

  it("combines --skip-plan-review with --auto-fast-review and counts repeats once", async () => {
    const content = planText("Discussing");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic, stored } = makeContext(undefined, {
      prompt: "--auto-fast-review --skip-plan-review --skip-plan-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual([
      "auto-review/ses_test",
      "compaction/ses_test",
    ]);
    expect(stored[0][1]).toEqual({ task: TASK, fast: true });
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("auto-review.result");
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      content.replace(
        "> Workflow status: Discussing",
        "> Workflow status: Implementing",
      ),
    );
  });

  it("keeps stopping later statuses with --skip-plan-review", async () => {
    const content = planText("Implementation review");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--skip-plan-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("the coding phase is over");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });
});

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
          fs.writeFileSync(planPath, planText("Knowledge captured"));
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
  promptPassed: SEDIMENT_STATUS,
  fullCompacts: false,
  reentryFrom: SEDIMENT_STATUS,
});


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
    fs.writeFileSync(path.join(root, PLAN), planText("Knowledge captured"));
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
