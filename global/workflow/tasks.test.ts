import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import plugin from "../index.ts";
import { fillSkeleton } from "../lib/plugin-files.ts";
import { MISSING_BASELINE } from "./tasks.ts";
import {
  IMPLEMENTATION_APPROVED_STATUS,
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

  function templateMemoryFor(task: string): string {
    return fillSkeleton(
      fs.readFileSync(path.join(TEMPLATES_DIR, "memory.md"), "utf8"),
      { task },
    );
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

  type StartState = {
    synthetic: StartSynthetic[];
    compacted: Array<{ sessionID: string; delivery?: unknown }>;
    stored: Array<[string, unknown]>;
    order: string[];
    delivery: { kind: string };
  };

  function createStartPluginContext(
    commands: RegisteredCommand[],
    state: StartState,
  ): Parameters<typeof plugin.setup>[0] {
    return {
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
      skill: { transform: async () => {} },
      session: {
        hook: async () => {},
        get: async () => ({ location: { directory: root } }),
        context: async () => [{ type: "user" }],
        synthetic: async (input: StartSynthetic) => {
          state.order.push("synthetic");
          state.synthetic.push(input);
        },
        compact: async (input: { sessionID: string; delivery?: unknown }) => {
          state.order.push("compact");
          state.compacted.push(input);
        },
      },
      storage: {
        get: async (key: string) =>
          key.startsWith("active/") ? activeMarker() : undefined,
        set: async (key: string, value: unknown) => {
          state.order.push("set");
          state.stored.push([key, value]);
        },
        remove: async () => {},
      },
      event: { subscribe: async function* () {} },
    } as unknown as Parameters<typeof plugin.setup>[0];
  }

  async function makeStartContext() {
    const commands: RegisteredCommand[] = [];
    const state: StartState = {
      synthetic: [],
      compacted: [],
      stored: [],
      order: [],
      delivery: { kind: "test-delivery" },
    };
    await plugin.setup(createStartPluginContext(commands, state));

    return {
      execute: (text: string) => {
        const start = commands.find((command) => command.name === "plan-start");
        if (start === undefined) {
          throw new Error("/plan-start was not registered");
        }
        return start.execute({
          sessionID: "ses_test",
          prompt: { text },
          delivery: state.delivery,
        });
      },
      ...state,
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

  it("creates task files for a Chinese task name", async () => {
    const harness = await makeStartContext();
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
      await makeStartContext();

    await execute(TASK);

    expect(compacted).toEqual([]);
    expect(stored.map(([key]) => key)).toEqual([
      "active/ses_test",
      "idle/ses_test",
    ]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe(delivery);
    expect(fs.existsSync(path.join(root, PLAN))).toBe(true);
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(true);
  });

  it("requires an explicit task even when the session has an active task", async () => {
    writeTask(PLAN_DISCUSSION_STATUS);
    const harness = await makeStartContext();

    await expect(harness.execute("")).rejects.toThrow(
      /No task specified.*docs\/plan\/demo\.md/s,
    );
    expect(harness.stored).toEqual([]);
    expect(harness.synthetic).toEqual([]);
    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      planText(PLAN_DISCUSSION_STATUS),
    );
  });

  it("rejects --force as an unknown argument before writing any files", async () => {
    const harness = await makeStartContext();

    await expect(harness.execute(`--force ${TASK}`)).rejects.toThrow(
      /Unknown argument `--force`/,
    );
    expect(harness.stored).toEqual([]);
    expect(harness.synthetic).toEqual([]);
    expect(fs.existsSync(absolute(PLAN))).toBe(false);
  });

  it("rejects an unknown switch before writing any files", async () => {
    const harness = await makeStartContext();

    await expect(harness.execute(`--unknown-switch ${TASK}`)).rejects.toThrow(
      /Unknown argument `--unknown-switch`/,
    );
    expect(harness.stored).toEqual([]);
    expect(fs.existsSync(absolute(PLAN))).toBe(false);
  });

  it("rejects extra text before writing any files", async () => {
    const harness = await makeStartContext();

    await expect(harness.execute(`${TASK} extra`)).rejects.toThrow(
      /accepts one task name or plan path/,
    );
    expect(harness.stored).toEqual([]);
    expect(fs.existsSync(absolute(PLAN))).toBe(false);
  });

  it("writes the starting commit into a new plan's baseline line", async () => {
    initRepo();
    commitAll();
    const baseline = git("rev-parse", "HEAD").trim();
    const harness = await makeStartContext();

    await harness.execute(TASK);

    const plan = fs.readFileSync(absolute(PLAN), "utf8");
    expect(plan).toContain(`> Review baseline: ${baseline}`);
    expect(plan).not.toContain("<baseline>");
  });

  it("records a missing baseline instead of failing outside a git repository", async () => {
    const harness = await makeStartContext();

    await harness.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toContain(
      `> Review baseline: ${MISSING_BASELINE}`,
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
  });

  it("loads an existing task read-only without compacting", async () => {
    initRepo();
    writeTask(IMPLEMENTATION_APPROVED_STATUS, "Keep this round's content.");
    commitAll();
    const harness = await makeStartContext();

    await harness.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      planText(IMPLEMENTATION_APPROVED_STATUS, "Keep this round's content."),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe("# Memory\n");
    expect(harness.compacted).toEqual([]);
    expect(harness.order).toEqual(["set", "synthetic", "set"]);
    expect(harness.synthetic[0].delivery).toBe(harness.delivery);
  });

  it("keeps an existing plan and creates only the missing memory", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.writeFileSync(absolute(PLAN), planText(PLAN_DISCUSSION_STATUS, "Keep."));
    const harness = await makeStartContext();

    await harness.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      planText(PLAN_DISCUSSION_STATUS, "Keep."),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(harness.synthetic).toHaveLength(1);
  });
});
