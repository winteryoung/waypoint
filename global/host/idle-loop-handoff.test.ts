import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleSessionIdle,
  idleKey,
  registerIdleLoop,
} from "./idle-loop.ts";
import { makeCommand } from "../workflow/commands.ts";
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
  it("suppresses a command handoff and resumes on the next user turn", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });

    await harness.prompt();
    const command = makeCommand(
      harness.ctx,
      "demo",
      "Demo command",
      async (commandCtx) => {
        await commandCtx.session.synthetic({
          sessionID: MAIN_SESSION,
          text: "Waypoint handoff prompt",
          resume: true,
          delivery: "queue",
        });
      },
    );
    await command.execute({
      sessionID: MAIN_SESSION,
      prompt: { text: "" },
      delivery: "queue",
    });
    harness.synthetic.length = 0;
    // A prompt event caused by the command handoff itself is ignored as well.
    await harness.prompt(MAIN_SESSION, "Waypoint handoff prompt");

    await harness.idle();
    expect(harness.synthetic).toEqual([]);
    expect((harness.state() as { handoff?: unknown }).handoff).toBeUndefined();

    await harness.prompt(MAIN_SESSION, "real user message");
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);
  });

  it("recovers on the next user turn when the handoff idle event is lost", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });

    const command = makeCommand(
      harness.ctx,
      "demo",
      "Demo command",
      async (commandCtx) => {
        await commandCtx.session.synthetic({
          sessionID: MAIN_SESSION,
          text: "Waypoint handoff prompt",
          resume: true,
          delivery: "queue",
        });
      },
    );
    await command.execute({
      sessionID: MAIN_SESSION,
      prompt: { text: "" },
      delivery: "queue",
    });
    harness.synthetic.length = 0;
    // The handoff idle is lost; the next real user prompt must restore the check.
    await harness.prompt(MAIN_SESSION, "what should we decide next?");
    expect(harness.state()).toMatchObject({ userTurn: true });
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);
  });

  it("shares persistent handoff suppression across a plugin reload or second instance", async () => {
    const storage = new Map<string, unknown>();
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const first = await makeHarness({ active: marker(), storage });
    const command = makeCommand(
      first.ctx,
      "demo",
      "Demo command",
      async (commandCtx) => {
        await commandCtx.session.synthetic({
          sessionID: MAIN_SESSION,
          text: "Waypoint handoff prompt",
          resume: true,
          delivery: "queue",
        });
      },
    );
    await command.execute({
      sessionID: MAIN_SESSION,
      prompt: { text: "" },
      delivery: "queue",
    });
    first.synthetic.length = 0;

    const second = await makeHarness({ active: marker(), storage });
    await second.prompt(MAIN_SESSION, "Waypoint handoff prompt");
    await second.idle();
    expect(second.synthetic).toEqual([]);

    // Another reloaded instance still honors and then clears the suppression.
    await first.prompt(MAIN_SESSION, "Waypoint handoff prompt");
    const third = await makeHarness({ active: marker(), storage });
    await third.prompt(MAIN_SESSION, "real user message");
    await third.idle();
    expect(third.synthetic).toHaveLength(1);
  });

  it("continues an already-started fix chain across a command handoff", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });

    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);

    await writePlan(makePlan({ followUps: "- none" }));
    const command = makeCommand(
      harness.ctx,
      "demo",
      "Demo command",
      async () => {},
    );
    await command.execute({
      sessionID: MAIN_SESSION,
      prompt: { text: "" },
      delivery: "queue",
    });

    await harness.idle();
    expect(harness.synthetic).toHaveLength(2);
    expect((harness.state() as { chain?: { rounds: number } }).chain?.rounds).toBe(2);
  });

  it("ignores prompt events caused while a command is executing", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({ active: marker() });

    const command = makeCommand(
      harness.ctx,
      "demo",
      "Demo command",
      async () => {
        await harness.prompt();
      },
    );
    await command.execute({
      sessionID: MAIN_SESSION,
      prompt: { text: "" },
      delivery: "queue",
    });
    await harness.idle();
    expect(harness.synthetic).toEqual([]);
  });

  it("logs and skips when synthetic injection fails without leaving a chain", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const harness = await makeHarness({
      active: marker(),
      syntheticThrows: true,
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await harness.prompt();
      await harness.idle();
    } finally {
      logged.mockRestore();
    }
    expect(harness.synthetic).toEqual([]);
    expect((harness.state() as { chain?: unknown }).chain).toBeUndefined();
  });
});
