import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  IDLE_FIX_DESCRIPTION,
  MAX_AUTO_FIX_ROUNDS,
  handleSessionIdle,
  idleKey,
  registerIdleLoop,
} from "./idle-loop.ts";
import { TASK } from "../testing/fixtures.ts";

const MAIN_SESSION = "ses_idle_main";
const CHILD_SESSION = "ses_idle_child";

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
  it("does nothing without a pending user turn or when conditions do not hold", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });

    await harness.idle();
    expect(harness.synthetic).toEqual([]);
    expect(harness.generated).toEqual([]);

    await harness.prompt(CHILD_SESSION);
    await harness.idle(CHILD_SESSION);
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0].sessionID).toBe(MAIN_SESSION);
  });

  it.each([
    ["sub-session", { parentID: "ses_parent" }],
    ["inactive session", { active: undefined }],
  ])("does not check or inject in a %s", async (_name, options) => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness(options);
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toEqual([]);
  });

  it("does not check or inject outside Discussing", async () => {
    await writePlan(makePlan({ status: "Plan review", goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toEqual([]);
  });

  it("injects a fix instruction for mechanical contract issues", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });

    await harness.prompt();
    await harness.idle();

    expect(harness.generated).toEqual([]);
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0]).toMatchObject({
      sessionID: MAIN_SESSION,
      description: IDLE_FIX_DESCRIPTION,
      resume: true,
      delivery: "queue",
    });
    const text = harness.synthetic[0].text;
    expect(text).toContain(planAbsolute);
    expect(text).toContain(memoryAbsolute);
    expect(text).toContain("<one-sentence goal>");
    expect(text).toContain("edit only the plan and memory files above");
    expect(text).not.toContain("edit only that plan file");
    expect(text).toContain("Do not modify any other files");
    expect(harness.state()).toMatchObject({
      userTurn: false,
      chain: { task: TASK, rounds: 1 },
    });
  });

  it("injects a compression fix when a long section passes the semantic judge", async () => {
    await writePlan(makePlan({ requirements: "a".repeat(900) }));
    const harness = await makeHarness({ active: marker(), judge: () => "PASS" });

    await harness.prompt();
    await harness.idle();

    expect(harness.generated).toHaveLength(1);
    expect(harness.synthetic).toHaveLength(1);
    const text = harness.synthetic[0].text;
    expect(text).toContain("`## Requirements`");
    expect(text).toContain("900 visible characters");
    expect(text).toContain("compress it below 800 characters");
    expect(text).toContain("edit only the plan and memory files above");
    expect(text).toContain(
      "Before removing reasons, rejected options, implementation details, or test enumerations from the plan, move them into the memory file",
    );
    expect(text).toContain("you do not need to write memory");
    expect(text).toContain("Do not delete acceptance conditions");
    expect(text).toContain(memoryAbsolute);
    expect(text).not.toContain("Semantic contract");
    expect(harness.state()).toMatchObject({
      lastCheck: {
        pass: false,
        issues: [expect.stringContaining("`## Requirements`")],
      },
    });
  });

  it("merges both section length issues with judge feedback in one fix message", async () => {
    await writePlan(
      makePlan({ requirements: "a".repeat(900), approach: "b".repeat(850) }),
    );
    const harness = await makeHarness({
      active: marker(),
      judge: () => "FAIL: remove the reason from Approach",
    });

    await harness.prompt();
    await harness.idle();

    expect(harness.synthetic).toHaveLength(1);
    const text = harness.synthetic[0].text;
    expect(text).toContain("`## Requirements`");
    expect(text).toContain("900 visible characters");
    expect(text).toContain("`## Approach`");
    expect(text).toContain("850 visible characters");
    expect(text).toContain("Semantic contract: remove the reason from Approach");
  });

  it("stops when the plan is unchanged and caps consecutive auto fixes at one", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);

    // The model did not modify the plan: stop immediately.
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);
    expect((harness.state() as { chain?: unknown }).chain).toBeUndefined();

    // A new user turn starts a fresh one-round chain on a changed plan.
    await writePlan(makePlan({ goal: "New goal.", approach: "<approach>" }));
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(2);
    expect((harness.state() as { chain?: { rounds: number } }).chain?.rounds).toBe(
      MAX_AUTO_FIX_ROUNDS,
    );

    // Another automatic turn on a changed-but-invalid plan hits the cap.
    await writePlan(makePlan({ goal: "New goal.", followUps: "- none" }));
    await harness.idle();
    expect(harness.synthetic).toHaveLength(2);
    expect((harness.state() as { chain?: unknown }).chain).toBeUndefined();
  });
});
