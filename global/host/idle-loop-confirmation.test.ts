import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDLE_DISCUSS_DESCRIPTION,
  PLAN_JUDGE_MARKER,
  handleSessionIdle,
  idleKey,
  registerIdleLoop,
} from "./idle-loop.ts";
import { PLAN_SECTION_SIZE_SIGNAL } from "../workflow/plan-contract.ts";
import { TASK } from "../testing/fixtures.ts";

const MAIN_SESSION = "ses_idle_main";

type SyntheticInput = {
  sessionID: string;
  text: string;
  description?: string;
  resume?: boolean;
  delivery?: unknown;
};

type GenerateInput = {
  sessionID: string;
  prompt: string;
};

type PromptEvent = {
  sessionID: string;
  messageID: string;
  prompt: { text: string };
  delivery: { kind: string };
};

type PromptHook = (event: PromptEvent) => Promise<void> | void;

type GenerateEvent = {
  messages: unknown[];
  system: unknown[];
  tools: Record<string, unknown>;
};

type GenerateHook = (event: GenerateEvent) => Promise<void> | void;

function makePlan(
  overrides: Partial<{
    status: string;
    goal: string;
    openDecisions: string;
    requirements: string;
    approach: string;
    notDoing: string;
    touchPoints: string;
    externalContracts: string | undefined;
    followUps: string;
    extra: string;
  }> = {},
): string {
  const sections = [
    "# Plan: demo",
    "",
    "> Memory: `docs/memory/demo.md`",
    "",
    `> Workflow status: ${overrides.status ?? "Discussing"}`,
    "> Review baseline: abc123",
    "",
    "## Goal",
    "",
    overrides.goal ?? "Ship the idle plan check.",
    "",
    "## Open decisions",
    "",
    overrides.openDecisions ?? "- None",
    "",
    "## Requirements",
    "",
    overrides.requirements ?? "- The user sees a result.",
    "",
    "## Approach",
    "",
    overrides.approach ?? "Check the plan in one host module.",
    "",
    "## Scope",
    "",
    "**Not doing**",
    "",
    "| # | Item |",
    "|---|---|",
    overrides.notDoing ?? "| 1 | Leave commands unchanged |",
    "",
    "**Touch points**",
    "",
    "| Path | What to do |",
    "|---|---|",
    overrides.touchPoints ?? "| `global/host/idle-loop.ts` | Add the check |",
    "",
  ];
  if (overrides.externalContracts !== undefined) {
    sections.push(
      "## External contracts",
      "",
      "| ID | Surface | Before | After | Consumers | Compatibility |",
      "|---|---|---|---|---|---|",
      overrides.externalContracts,
      "",
    );
  }
  sections.push("## Follow-ups", "", overrides.followUps ?? "- None", "");
  if (overrides.extra !== undefined) sections.push(overrides.extra, "");
  return sections.join("\n");
}

function largeSection(label: string): string {
  const line = `- ${label} keeps repeating the same acceptance wording so the section grows past the signal.`;
  const repeat = Math.ceil(PLAN_SECTION_SIZE_SIGNAL / line.length) + 1;
  return Array.from({ length: repeat }, () => line).join("\n");
}

type HarnessOptions = {
  active?: Record<string, unknown> | undefined;
  parentID?: string;
  judge?: (input: GenerateInput) => string | Promise<string>;
  syntheticThrows?: boolean;
  storage?: Map<string, unknown>;
  eventSubscribe?: (options: unknown) => AsyncIterable<unknown>;
};

async function makeHarness(options: HarnessOptions = {}) {
  let promptHook: PromptHook | undefined;
  let generateHook: GenerateHook | undefined;
  let subscribeOptions: unknown;
  const synthetic: SyntheticInput[] = [];
  const generated: GenerateInput[] = [];
  const storage = options.storage ?? new Map<string, unknown>();
  const active = options.active;

  if (active !== undefined) storage.set(`active/${MAIN_SESSION}`, active);

  const ctx = {
    session: {
      hook: async (name: string, callback: PromptHook | GenerateHook) => {
        if (name === "prompt") promptHook = callback as PromptHook;
        if (name === "generate") generateHook = callback as GenerateHook;
      },
      get: async ({ sessionID }: { sessionID: string }) => ({
        parentID: sessionID === MAIN_SESSION ? options.parentID : "parent",
        location: { directory: root },
      }),
      synthetic: async (input: SyntheticInput) => {
        if (options.syntheticThrows === true) throw new Error("synthetic down");
        synthetic.push(input);
      },
      generate: async (input: GenerateInput) => {
        generated.push(input);
        const text =
          options.judge !== undefined ? await options.judge(input) : "PASS";
        return {
          text,
          tokens: {
            input: 1,
            output: 1,
            reasoning: 0,
            cache: { read: 0, write: 0 },
          },
          cost: 0,
        };
      },
    },
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, value);
      },
      remove: async (key: string) => {
        storage.delete(key);
      },
    },
    event: {
      subscribe: (input: unknown) => {
        subscribeOptions = input;
        if (options.eventSubscribe !== undefined) return options.eventSubscribe(input);
        return (async function* () {})();
      },
    },
  } as unknown as Parameters<typeof registerIdleLoop>[0];

  await registerIdleLoop(ctx);
  if (promptHook === undefined) throw new Error("prompt hook was not registered");

  return {
    ctx,
    storage,
    synthetic,
    generated,
    generateHook,
    subscribeOptions: () => subscribeOptions,
    prompt: (sessionID = MAIN_SESSION, text = "hello") =>
      promptHook!({
        sessionID,
        messageID: "msg_1",
        prompt: { text },
        delivery: { kind: "queue" },
      }),
    idle: (sessionID = MAIN_SESSION) => handleSessionIdle(ctx, sessionID),
    state: (sessionID = MAIN_SESSION) => storage.get(idleKey(sessionID)),
  };
}

function activeMarker(planAbsolute: string, memoryAbsolute: string) {
  return { task: TASK, plan: planAbsolute, memory: memoryAbsolute };
}

let root: string;
let planAbsolute: string;
let memoryAbsolute: string;

async function writePlan(text: string): Promise<void> {
  await fs.writeFile(planAbsolute, text, "utf8");
}

function marker() {
  return activeMarker(planAbsolute, memoryAbsolute);
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "waypoint-idle-loop-"));
  planAbsolute = path.join(root, "docs", "plan", `${TASK}.md`);
  memoryAbsolute = path.join(root, "docs", "memory", `${TASK}.md`);
  await fs.mkdir(path.dirname(planAbsolute), { recursive: true });
  await fs.mkdir(path.dirname(memoryAbsolute), { recursive: true });
  await fs.writeFile(memoryAbsolute, "# Memory\n", "utf8");
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});
describe("idle plan check loop", () => {
  it("asks once when a Discussing turn leaves the plan unchanged", async () => {
    await writePlan(makePlan());
    const harness = await makeHarness({ active: marker() });

    await harness.prompt();
    await harness.idle();

    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0]).toMatchObject({
      sessionID: MAIN_SESSION,
      description: IDLE_DISCUSS_DESCRIPTION,
      resume: true,
      delivery: "queue",
    });
    expect(harness.synthetic[0].text).toContain(planAbsolute);
    expect(harness.synthetic[0].text).toContain("## Open decisions");
    expect(harness.state()).toMatchObject({
      userTurn: false,
      confirmSentTurn: 1,
    });

    // The model replies without changing the plan: treated as confirmed, no repeat.
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);
    expect((harness.state() as { userTurn?: boolean }).userTurn).toBe(false);

    // A new real user turn checks again.
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(2);
  });

  it("does not ask for confirmation when the plan changed during the turn", async () => {
    await writePlan(makePlan());
    const harness = await makeHarness({ active: marker() });

    await harness.prompt();
    await writePlan(makePlan({ goal: "Recorded during the discussion." }));
    await harness.idle();

    expect(harness.synthetic).toEqual([]);
    expect(harness.state()).toMatchObject({ userTurn: false });
  });

  it("stops the chain when the plan passes after a fix", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);

    await writePlan(makePlan());
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.state()).toMatchObject({
      userTurn: false,
      lastCheck: { pass: true, issues: [] },
    });
  });

  it("sends only relevant plan sections to the judge and reuses the verdict by plan hash", async () => {
    const requirements = `${largeSection("Requirement")}\n- SECRET_REQUIREMENT_TOKEN`;
    await writePlan(
      makePlan({
        goal: "Goal context.",
        requirements,
        approach: "Approach context with SECRET_APPROACH_TOKEN.",
      }),
    );
    const harness = await makeHarness({
      active: marker(),
      judge: () => "FAIL: shorten the repeated requirements",
    });

    await harness.prompt();
    await harness.idle();

    expect(harness.generated).toHaveLength(1);
    expect(Object.keys(harness.generated[0]).sort()).toEqual(["prompt", "sessionID"]);
    expect(harness.generated[0].sessionID).toBe(MAIN_SESSION);
    expect(harness.generated[0].prompt).toContain(PLAN_JUDGE_MARKER);
    expect(harness.generated[0].prompt).toContain("Goal context.");
    expect(harness.generated[0].prompt).toContain("SECRET_REQUIREMENT_TOKEN");
    expect(harness.generated[0].prompt).toContain("SECRET_APPROACH_TOKEN");
    expect(harness.generated[0].prompt).toContain("acceptance-checkable conditions");
    expect(harness.generated[0].prompt).toContain("only the skeleton of the change");
    expect(harness.generated[0].prompt).not.toMatch(/^- `## Open decisions`/m);
    expect(harness.generated[0].prompt).not.toContain("Workflow status");
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0].text).toContain(
      "Semantic contract: shorten the repeated requirements",
    );

    // Same plan content under a new user turn reuses the cached verdict.
    await harness.prompt();
    await harness.idle();
    expect(harness.generated).toHaveLength(1);
    expect(harness.synthetic).toHaveLength(2);
  });

  it("still injects length issues when the judge fails to answer and retries judging on a new hash", async () => {
    await writePlan(makePlan({ requirements: largeSection("Requirement") }));
    const responses = ["not a verdict", "PASS"];
    let call = 0;
    const harness = await makeHarness({
      active: marker(),
      judge: () => responses[call++] ?? "PASS",
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await harness.prompt();
      await harness.idle();
      expect(harness.generated).toHaveLength(1);
      expect(harness.synthetic).toHaveLength(1);
      expect(harness.synthetic[0].text).toContain("`## Requirements`");
      expect((harness.state() as { lastCheck?: unknown }).lastCheck).toBeDefined();

      await harness.prompt();
      await writePlan(makePlan({ requirements: largeSection("Requirement"), goal: "Updated goal." }));
      await harness.idle();
    } finally {
      logged.mockRestore();
    }
    expect(harness.generated).toHaveLength(2);
    expect(harness.synthetic).toHaveLength(2);
    expect(harness.synthetic[1].text).not.toContain("Semantic contract");
  });

  it("caches length issues by plan hash", async () => {
    await writePlan(makePlan({ requirements: largeSection("Requirement") }));
    const harness = await makeHarness({ active: marker(), judge: () => "PASS" });

    await harness.prompt();
    await harness.idle();
    expect(harness.generated).toHaveLength(1);
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.state()).toMatchObject({
      lastCheck: {
        pass: false,
        issues: [expect.stringContaining("`## Requirements`")],
      },
    });

    // Same plan content under a new user turn reuses the cached length issue.
    await harness.prompt();
    await harness.idle();
    expect(harness.generated).toHaveLength(1);
    expect(harness.synthetic).toHaveLength(2);
    expect(harness.synthetic[1].text).toContain("`## Requirements`");
  });
});
