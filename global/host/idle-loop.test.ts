import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDLE_DISCUSS_DESCRIPTION,
  IDLE_FIX_DESCRIPTION,
  MAX_AUTO_FIX_ROUNDS,
  PLAN_JUDGE_MARKER,
  handleSessionIdle,
  idleKey,
  registerIdleLoop,
  startIdleLoopWatch,
} from "./idle-loop.ts";
import {
  PLAN_SECTION_SIZE_SIGNAL,
  checkPlanContract,
  parseJudgeResponse,
  planJudgeContract,
  planJudgeSections,
  planNeedsSemanticCheck,
} from "../workflow/plan-contract.ts";
import { makeCommand } from "../workflow/commands.ts";
import { TASK } from "../testing/fixtures.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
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

describe("plan contract checks", () => {
  it("accepts a valid plan and an optional External contracts table", () => {
    expect(checkPlanContract(makePlan())).toEqual([]);
    expect(
      checkPlanContract(
        makePlan({
          externalContracts:
            "| C1 | plugin event | old | new | consumers | compatible |",
        }),
      ),
    ).toEqual([]);
  });

  it("reports missing, duplicate, unexpected and out-of-order sections", () => {
    const missing = makePlan().replace("## Approach", "## Notes");
    expect(checkPlanContract(missing)).toEqual(
      expect.arrayContaining([
        "Missing required section `## Approach`.",
        "Unexpected section `## Notes`; use only the fixed plan sections.",
      ]),
    );

    const duplicate = `${makePlan()}\n## Goal\n\nAgain.\n`;
    expect(checkPlanContract(duplicate)).toContain("Duplicate section `## Goal`.");

    const swapped = [
      "# Plan: demo",
      "",
      "> Workflow status: Discussing",
      "",
      "## Goal",
      "",
      "Do it.",
      "",
      "## Open decisions",
      "",
      "- None",
      "",
      "## Approach",
      "",
      "Do it simply.",
      "",
      "## Requirements",
      "",
      "- Observable result.",
      "",
      "## Scope",
      "",
      "**Not doing**",
      "",
      "| # | Item |",
      "|---|---|",
      "| 1 | Nothing else |",
      "",
      "**Touch points**",
      "",
      "| Path | What to do |",
      "|---|---|",
      "| `a.ts` | Change |",
      "",
      "## Follow-ups",
      "",
      "- None",
      "",
    ].join("\n");
    expect(checkPlanContract(swapped)).toContain(
      "Plan sections are out of order; expected: Goal, Open decisions, Requirements, Approach, Scope, External contracts, Follow-ups.",
    );
  });

  it("reports leftover placeholders", () => {
    const issues = checkPlanContract(makePlan({ goal: "<one-sentence goal>" }));
    expect(issues).toContain(
      "Leftover placeholder `<one-sentence goal>`; replace it with real content.",
    );
  });

  it("enforces the - None rule and non-empty required sections", () => {
    expect(checkPlanContract(makePlan({ openDecisions: "" }))).toContain(
      "Section `## Open decisions` is empty; write `- None` when there are none.",
    );
    expect(
      checkPlanContract(makePlan({ openDecisions: "- None\n- Pick a database" })),
    ).toContain(
      "Section `## Open decisions` contains `- None` alongside other items; keep only `- None` or list real items.",
    );
    expect(checkPlanContract(makePlan({ followUps: "- none" }))).toContain(
      "Section `## Follow-ups` must use exactly `- None` when there are none.",
    );
    expect(checkPlanContract(makePlan({ requirements: "" }))).toContain(
      "Section `## Requirements` is empty.",
    );
    expect(checkPlanContract(makePlan({ approach: "" }))).toContain(
      "Section `## Approach` is empty.",
    );
  });

  it("reports missing Scope parts, empty table rows, and malformed tables", () => {
    expect(
      checkPlanContract(makePlan({ notDoing: "| 1 | |" })),
    ).toContain(
      "`## Scope` **Not doing** table row 1 has an empty cell.",
    );
    expect(
      checkPlanContract(makePlan({ touchPoints: "" })).some((issue) =>
        issue.includes("`## Scope` **Touch points** table has no data rows."),
      ),
    ).toBe(true);

    const missingTouchPoints = makePlan().replace(/\*\*Touch points\*\*[\s\S]*?(?=## Follow-ups)/, "");
    expect(checkPlanContract(missingTouchPoints)).toContain(
      "Section `## Scope` is missing `**Touch points**`.",
    );

    const badExternal = makePlan({
      externalContracts: "| C1 | | | | | |",
    });
    expect(
      checkPlanContract(badExternal).some((issue) =>
        issue.includes("`## External contracts` table row 1 has an empty cell."),
      ),
    ).toBe(true);
  });

  it("triggers on the section size signal and extracts only the judged sections", () => {
    expect(planNeedsSemanticCheck(makePlan())).toBe(false);
    expect(
      planNeedsSemanticCheck(makePlan({ requirements: largeSection("Requirement") })),
    ).toBe(true);
    expect(
      planNeedsSemanticCheck(makePlan({ approach: largeSection("Approach") })),
    ).toBe(true);

    const plan = makePlan({
      goal: "Goal token.",
      requirements: "- Requirement token.",
      approach: "Approach token.",
    });
    const sections = planJudgeSections(plan);
    expect(sections).toEqual({
      goal: "Goal token.",
      requirements: "- Requirement token.",
      approach: "Approach token.",
    });
    expect(JSON.stringify(sections)).not.toContain("Workflow status");
  });

  it("reuses only the Requirements and Approach responsibilities from the plan conventions", async () => {
    const conventions = await fs.readFile(
      path.join(HERE, "..", "prompts", "plan-start-conventions.md"),
      "utf8",
    );
    const contract = planJudgeContract(conventions);
    expect(contract).toContain("- `## Requirements`:");
    expect(contract).toContain("- `## Approach`:");
    expect(contract).toContain("acceptance-checkable conditions");
    expect(contract).not.toMatch(/^- `## Open decisions`/m);
    expect(contract).not.toContain("Write gate before implementation");
  });

  it("parses PASS and FAIL judge responses and rejects unusable output", () => {
    expect(parseJudgeResponse("PASS")).toEqual({ pass: true });
    expect(parseJudgeResponse("**PASS**")).toEqual({ pass: true });
    expect(parseJudgeResponse("FAIL: remove the implementation detail")).toEqual({
      pass: false,
      feedback: "remove the implementation detail",
    });
    expect(parseJudgeResponse("FAIL:\nremove the reason\nfrom Approach")).toEqual({
      pass: false,
      feedback: "remove the reason\nfrom Approach",
    });
    expect(parseJudgeResponse("Looks fine")).toBeUndefined();
    expect(parseJudgeResponse("")).toBeUndefined();
  });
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

  it("does not inject when the judge fails to answer and retries later", async () => {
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
      expect(harness.synthetic).toEqual([]);
      expect((harness.state() as { lastCheck?: unknown }).lastCheck).toBeUndefined();

      await harness.prompt();
      await writePlan(makePlan({ requirements: largeSection("Requirement"), goal: "Updated goal." }));
      await harness.idle();
    } finally {
      logged.mockRestore();
    }
    expect(harness.generated).toHaveLength(2);
    expect(harness.synthetic).toEqual([]);
  });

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

  it("subscribes to session.idle and session.deleted, handles idle, and cleans state on deletion", async () => {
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
      types: ["session.idle", "session.deleted"],
    });

    await harness.prompt();
    const push = (event: { type: string; data: { sessionID: string } }) => {
      const waiter = waiters.shift();
      if (waiter !== undefined) waiter({ value: event, done: false });
      else queue.push(event);
    };

    push({ type: "session.idle", data: { sessionID: MAIN_SESSION } });
    await vi.waitFor(() => expect(harness.synthetic).toHaveLength(1));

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
    const source = await fs.readFile(path.join(HERE, "idle-loop.ts"), "utf8");
    expect(source).not.toContain("experimental.");
    expect(source).toContain('hook("prompt"');
    expect(source).toContain('hook("generate"');
    expect(source).toContain('"session.idle"');
    expect(source).toContain("ctx.session.synthetic(");
    expect(source).toContain("ctx.session.generate(");
  });
});
