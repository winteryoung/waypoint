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
    expect(harness.synthetic[0].text).toContain(planAbsolute);
    expect(harness.synthetic[0].text).toContain(memoryAbsolute);
    expect(harness.synthetic[0].text).toContain("<one-sentence goal>");
    expect(harness.state()).toMatchObject({
      userTurn: false,
      chain: { task: TASK, rounds: 1 },
    });
  });

  it("stops when the plan is unchanged and caps consecutive auto fixes at two", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);

    // The model did not modify the plan: stop immediately.
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);
    expect((harness.state() as { chain?: unknown }).chain).toBeUndefined();

    // A new user turn checks a changed-but-still-invalid plan: second round.
    await writePlan(makePlan({ goal: "New goal.", approach: "<approach>" }));
    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(2);
    expect((harness.state() as { chain?: { rounds: number } }).chain?.rounds).toBe(1);

    // Changing to another invalid plan consumes the second round.
    await writePlan(makePlan({ goal: "New goal.", followUps: "- none" }));
    await harness.idle();
    expect(harness.synthetic).toHaveLength(3);
    expect((harness.state() as { chain?: { rounds: number } }).chain?.rounds).toBe(
      MAX_AUTO_FIX_ROUNDS,
    );

    // Another change after the cap stops without a third injection.
    await writePlan(makePlan({ goal: "Final goal.", followUps: "- None\n- later" }));
    await harness.idle();
    expect(harness.synthetic).toHaveLength(3);
    expect((harness.state() as { chain?: unknown }).chain).toBeUndefined();
  });
});
