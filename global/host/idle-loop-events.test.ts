import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PLAN_JUDGE_MARKER,
  idleKey,
  registerIdleLoop,
  startIdleLoopWatch,
} from "./idle-loop.ts";
import { TASK } from "../testing/fixtures.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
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

type IdleEvent = {
  sessionID: string;
  background: ReadonlyArray<{ sessionID: string }>;
};

type IdleHook = (event: IdleEvent) => Promise<void> | void;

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

type HookRegistry = {
  prompt?: PromptHook;
  generate?: GenerateHook;
  idle?: IdleHook;
  subscribeOptions?: unknown;
};

function makeSessionApi(
  options: HarnessOptions,
  synthetic: SyntheticInput[],
  generated: GenerateInput[],
  hooks: HookRegistry,
) {
  return {
    hook: async (
      name: string,
      callback: PromptHook | GenerateHook | IdleHook,
    ) => {
      if (name === "prompt") hooks.prompt = callback as PromptHook;
      if (name === "generate") hooks.generate = callback as GenerateHook;
      if (name === "experimental.idle") hooks.idle = callback as IdleHook;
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
  };
}

async function makeHarness(options: HarnessOptions = {}) {
  const hooks: HookRegistry = {};
  const synthetic: SyntheticInput[] = [];
  const generated: GenerateInput[] = [];
  const storage = options.storage ?? new Map<string, unknown>();

  if (options.active !== undefined) {
    storage.set(`active/${MAIN_SESSION}`, options.active);
  }

  const ctx = {
    session: makeSessionApi(options, synthetic, generated, hooks),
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
        hooks.subscribeOptions = input;
        if (options.eventSubscribe !== undefined) return options.eventSubscribe(input);
        return (async function* () {})();
      },
    },
  } as unknown as Parameters<typeof registerIdleLoop>[0];

  await registerIdleLoop(ctx);
  if (hooks.prompt === undefined) throw new Error("prompt hook was not registered");
  if (hooks.idle === undefined) throw new Error("idle hook was not registered");

  return {
    ctx,
    storage,
    synthetic,
    generated,
    generateHook: hooks.generate,
    subscribeOptions: () => hooks.subscribeOptions,
    prompt: (sessionID = MAIN_SESSION, text = "hello") =>
      hooks.prompt!({
        sessionID,
        messageID: "msg_1",
        prompt: { text },
        delivery: { kind: "queue" },
      }),
    idle: (sessionID = MAIN_SESSION) =>
      hooks.idle!({ sessionID, background: [] }),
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
  it("runs the plan check on the idle hook and cleans state on session.deleted", async () => {
    await writePlan(makePlan({ goal: "<one-sentence goal>" }));
    const queue: Array<{ type: string; data: { sessionID: string } }> = [];
    const waiters: Array<
      (value: IteratorResult<{ type: string; data: { sessionID: string } }>) => void
    > = [];

    const harness = await makeHarness({
      active: marker(),
      eventSubscribe: (options) => {
        const signal = (options as { signal?: AbortSignal }).signal;
        return {
          [Symbol.asyncIterator]() {
            return {
              next() {
                if (queue.length > 0) {
                  return Promise.resolve({ value: queue.shift()!, done: false });
                }
                if (signal?.aborted) {
                  return Promise.resolve({ value: undefined, done: true });
                }
                return new Promise((resolve) => {
                  const onAbort = () =>
                    resolve({ value: undefined, done: true });
                  signal?.addEventListener("abort", onAbort, { once: true });
                  waiters.push((value) => {
                    signal?.removeEventListener("abort", onAbort);
                    resolve(value);
                  });
                });
              },
            };
          },
        };
      },
    });

    const stop = startIdleLoopWatch(harness.ctx);
    expect(harness.subscribeOptions()).toMatchObject({
      types: ["session.deleted"],
    });

    await harness.prompt();
    await harness.idle();
    expect(harness.synthetic).toHaveLength(1);

    const push = (event: { type: string; data: { sessionID: string } }) => {
      const waiter = waiters.shift();
      if (waiter !== undefined) waiter({ value: event, done: false });
      else queue.push(event);
    };

    push({ type: "session.deleted", data: { sessionID: MAIN_SESSION } });
    await vi.waitFor(() =>
      expect(harness.storage.has(idleKey(MAIN_SESSION))).toBe(false),
    );

    stop();
  });

  it("isolates the judge generate request from session history and tools", async () => {
    const harness = await makeHarness();
    const hook = harness.generateHook;
    expect(hook).toBeDefined();

    const judgeMessage = {
      role: "user",
      content: [{ type: "text", text: `${PLAN_JUDGE_MARKER}\njudge prompt` }],
    };
    const historyMessage = {
      role: "user",
      content: [{ type: "text", text: "a long conversation history" }],
    };
    const event: GenerateEvent = {
      messages: [historyMessage, judgeMessage],
      system: [{ type: "text", text: "session conventions" }],
      tools: { read: { description: "read", input: {} } },
    };

    await hook!(event);

    expect(event.messages).toEqual([judgeMessage]);
    expect(event.system).toEqual([]);
    expect(event.tools).toEqual({});

    const otherEvent: GenerateEvent = {
      messages: [historyMessage],
      system: [{ type: "text", text: "session conventions" }],
      tools: { read: { description: "read", input: {} } },
    };
    const before = structuredClone(otherEvent);
    await hook!(otherEvent);
    expect(otherEvent).toEqual(before);
  });

  it("uses only stable host hooks, events and call shapes", async () => {
    const files = [
      "idle-loop.ts",
      "idle-state.ts",
      "idle-handoff.ts",
      "idle-plan.ts",
      "idle-followup.ts",
      "idle-events.ts",
    ];
    const sources = await Promise.all(
      files.map((file) => fs.readFile(path.join(HERE, file), "utf8")),
    );
    const source = sources.join("\n");
    expect(source).toContain('hook("prompt"');
    expect(source).toContain('hook("experimental.idle"');
    expect(source).toContain('hook("generate"');
    expect(source).not.toContain('"session.idle"');
    expect(source).toContain('"session.deleted"');
    expect(source).toContain("ctx.session.synthetic(");
    expect(source).toContain("ctx.session.generate(");
  });
});
