import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
import plugin, {
  StopError,
  closeTask,
  codeReviewTask,
  codeTask,
  fastCompactTask,
  handleCommandFailure,
  planReviewTask,
  registerCompactionHook,
  registerContextHook,
  sedimentTask,
  startMarkerCleanupWatch,
} from "./index.ts";
import {
  CLOSE_STATUS,
  CODING_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
  SEDIMENT_STATUS,
} from "./status.ts";
import { fillSkeleton, readPrompt } from "./plugin-files.ts";
import { renderLanguageInstruction } from "./language.ts";
import { MISSING_BASELINE } from "./tasks.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

type ContextEvent = {
  sessionID: string;
  system: Array<{ type: "text"; text: string }>;
  tools: Record<string, { description: string; input: unknown }>;
  messages: unknown[];
};
type ContextHook = (event: ContextEvent) => Promise<void>;

const TASK = "demo";
const PLAN = `docs/plan/${TASK}.md`;
const MEMORY = `docs/memory/${TASK}.md`;
/** A phrase only the shared conclusion template owns, used to bind its injection and single definition. */
const SHARED_CONCLUSION_MARKER = "Fix before concluding";

describe("handleCommandFailure", () => {
  it("lets a StopError reach the command layer unchanged", () => {
    expect(() =>
      handleCommandFailure("plan-close", new StopError("Task already closed.")),
    ).toThrow("Task already closed.");
  });

  it("wraps an internal error and still throws it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() =>
        handleCommandFailure("plan-close", new Error("boom")),
      ).toThrow("Internal error: boom Stopped.");
    } finally {
      logged.mockRestore();
    }
  });
});

describe("registerContextHook", () => {
  function event(sessionID: string): ContextEvent {
    return {
      sessionID,
      system: [],
      messages: [],
      tools: {
        waypoint_message: { description: "waypoint_message", input: {} },
        other_tool: { description: "other", input: {} },
      },
    };
  }

  async function makeHook(
    options: {
      markers?: Record<string, unknown>;
      markerReadFailsFor?: string[];
      session?: (sessionID: string) => Promise<{ parentID?: string }>;
      options?: unknown;
    } = {},
  ): Promise<{ hook: ContextHook; markers: Record<string, unknown> }> {
    let hook: ContextHook | undefined;
    const markers = options.markers ?? {};
    const ctx = {
      options: options.options ?? {},
      session: {
        hook: async (_name: string, callback: ContextHook) => {
          hook = callback;
        },
        get: options.session ?? (async () => ({})),
      },
      storage: {
        get: async (key: string) => {
          if (options.markerReadFailsFor?.includes(key)) {
            throw new Error("storage down");
          }
          return markers[key];
        },
      },
    } as unknown as Parameters<typeof registerContextHook>[0];

    await registerContextHook(ctx);
    if (hook === undefined) throw new Error("context hook was not registered");
    return { hook, markers };
  }

  it("stops the request when the activation marker cannot be read", async () => {
    const { hook } = await makeHook({
      markerReadFailsFor: ["active/ses_test"],
    });

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(hook(event("ses_test"))).rejects.toThrow(
        "Cannot read the workflow activation marker",
      );
    } finally {
      logged.mockRestore();
    }
  });

  it("injects conventions and keeps the tool when this session has a marker", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
    });
    const context = event("ses_test");

    await hook(context);

    expect(context.system).toHaveLength(1);
    expect(context.system[0].text).toContain("# Waypoint plan conventions");
    expect(context.tools).toHaveProperty("waypoint_message");
  });

  it("injects the interaction language next to the conventions when configured", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      options: { language: "Japanese" },
    });
    const context = event("ses_test");

    await hook(context);

    expect(context.system).toHaveLength(2);
    expect(context.system[0].text).toContain("# Waypoint plan conventions");
    expect(context.system[1].text).toContain("# Interaction language: Japanese");
    expect(context.system[1].text).toContain("`> Workflow status`");
  });

  it("adds no language instruction when the option is blank or not a string", async () => {
    const blank = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      options: { language: "   " },
    });
    const blankEvent = event("ses_test");
    await blank.hook(blankEvent);

    expect(blankEvent.system).toHaveLength(1);
    expect(blankEvent.system[0].text).toContain("# Waypoint plan conventions");

    const invalid = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      options: { language: 42 },
    });
    const invalidEvent = event("ses_test");
    await invalid.hook(invalidEvent);

    expect(invalidEvent.system).toHaveLength(1);
    expect(invalidEvent.system[0].text).toContain("# Waypoint plan conventions");
  });

  it("does not repeat the language instruction across requests", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      options: { language: "Japanese" },
    });
    const context = event("ses_test");

    await hook(context);
    await hook(context);

    expect(context.system).toHaveLength(2);
    expect(
      context.system.filter((part) =>
        part.text.includes("# Interaction language: Japanese"),
      ),
    ).toHaveLength(1);
  });

  it("keeps the conventions when the language prompt cannot be read", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      options: { language: "Japanese" },
    });
    const context = event("ses_test");

    readFileHook.beforeRead = (file) => {
      if (path.basename(file) === "interaction-language.md") {
        throw new Error("language prompt boom");
      }
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(hook(context)).resolves.toBeUndefined();
    } finally {
      readFileHook.beforeRead = undefined;
      logged.mockRestore();
    }

    expect(context.system).toHaveLength(1);
    expect(context.system[0].text).toContain("# Waypoint plan conventions");
    expect(context.tools).toHaveProperty("waypoint_message");
  });

  it("keeps conventions when the marker points at missing task files", async () => {
    const { hook } = await makeHook({
      markers: {
        "active/ses_test": {
          task: TASK,
          plan: path.join(HERE, "docs", "plan", "missing.md"),
          memory: path.join(HERE, "docs", "memory", "missing.md"),
        },
      },
    });
    const context = event("ses_test");

    await hook(context);

    expect(context.system).toHaveLength(1);
    expect(context.system[0].text).toContain("# Waypoint plan conventions");
    expect(context.tools).toHaveProperty("waypoint_message");
  });

  it("keeps the tool without conventions when only the parent has a marker", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_parent": { task: TASK } },
      session: async () => ({ parentID: "ses_parent" }),
    });
    const context = event("ses_child");

    await hook(context);

    expect(context.system).toEqual([]);
    expect(context.tools).toHaveProperty("waypoint_message");
  });

  it("keeps the tool when the parent session lookup fails", async () => {
    const { hook } = await makeHook({
      session: async () => {
        throw new Error("session get boom");
      },
    });
    const context = event("ses_child");

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await hook(context);
    } finally {
      logged.mockRestore();
    }

    expect(context.system).toEqual([]);
    expect(context.tools).toHaveProperty("waypoint_message");
  });

  it("keeps the tool when the parent marker cannot be read", async () => {
    const { hook } = await makeHook({
      markerReadFailsFor: ["active/ses_parent"],
      session: async () => ({ parentID: "ses_parent" }),
    });
    const context = event("ses_child");

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await hook(context);
    } finally {
      logged.mockRestore();
    }

    expect(context.system).toEqual([]);
    expect(context.tools).toHaveProperty("waypoint_message");
  });

  it("removes the tool when neither this session nor its parent has a marker", async () => {
    const { hook } = await makeHook();
    const context = event("ses_child");

    await hook(context);

    expect(context.system).toEqual([]);
    expect(context.tools).not.toHaveProperty("waypoint_message");
    expect(context.tools).toHaveProperty("other_tool");
  });

  it("keeps historical reasoning in an active session's outbound messages", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
    });
    const context = event("ses_test");
    const messages = [
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "private chain of thought" },
          { type: "text", text: "visible answer" },
        ],
      },
    ];
    context.messages = messages;

    await hook(context);

    expect(context.messages).toBe(messages);
    expect(JSON.stringify(context.messages)).toContain(
      "private chain of thought",
    );
    expect(JSON.stringify(context.messages)).toContain("visible answer");
  });

  it("keeps a subagent's reasoning when the parent session is active", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_parent": { task: TASK } },
      session: async () => ({ parentID: "ses_parent" }),
    });
    const context = event("ses_child");
    const messages = [
      { role: "assistant", content: [{ type: "reasoning", text: "subagent reasoning" }] },
    ];
    context.messages = messages;

    await hook(context);

    expect(context.messages).toBe(messages);
  });

  it("leaves ordinary sessions' messages unchanged", async () => {
    const { hook } = await makeHook();
    const context = event("ses_child");
    const messages = [
      { role: "assistant", content: [{ type: "reasoning", text: "keep" }] },
    ];
    context.messages = messages;

    await hook(context);

    expect(context.messages).toBe(messages);
  });
});

type CompactionEvent = {
  sessionID: string;
  result?: { summary: string };
};
type CompactionHook = (event: CompactionEvent) => Promise<void>;

describe("registerCompactionHook", () => {
  let root: string;

  function absolute(relative: string): string {
    return path.join(root, ...relative.split("/"));
  }

  function planText(status: string): string {
    return [
      `# Plan: ${TASK}`,
      "",
      `> Memory: \`docs/memory/${TASK}.md\``,
      `> Workflow status: ${status}`,
      "",
      "## Goal",
      "",
      "Saves repeated reads after the handoff.",
      "",
      "## Open decisions",
      "",
      "- Keep the subagent?",
      "",
      "## External contracts",
      "",
      "Not in the summary.",
      "",
    ].join("\n");
  }

  function activeMarker() {
    return {
      task: TASK,
      plan: absolute(PLAN),
      memory: absolute(MEMORY),
    };
  }

  async function makeHook(
    config: {
      marker?: unknown;
      active?: unknown;
      markerReadFails?: boolean;
      options?: unknown;
    } = {},
  ) {
    let hook: CompactionHook | undefined;
    const removed: string[] = [];
    const ctx = {
      options: config.options ?? {},
      session: {
        hook: async (name: string, callback: CompactionHook) => {
          if (name === "compaction") hook = callback;
        },
        get: async () => ({ location: { directory: root } }),
      },
      storage: {
        get: async (key: string) => {
          if (key.startsWith("active/")) {
            return Object.hasOwn(config, "active")
              ? config.active
              : activeMarker();
          }
          if (config.markerReadFails) throw new Error("storage down");
          return config.marker;
        },
        remove: async (key: string) => {
          removed.push(key);
        },
      },
    } as unknown as Parameters<typeof registerCompactionHook>[0];

    await registerCompactionHook(ctx);
    if (hook === undefined) throw new Error("compaction hook was not registered");
    return { hook, removed };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-compaction-"));
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(absolute(PLAN), planText("Implementing"));
    fs.writeFileSync(absolute(MEMORY), "# Memory\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("writes the plugin summary when a fresh marker matches", async () => {
    const { hook, removed } = await makeHook({
      marker: { task: TASK, command: "code", createdAt: Date.now() },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    await hook(event);

    const summary = event.result?.summary;
    expect(summary).toContain(TASK);
    expect(summary).toContain("Implementing");
    expect(summary).toContain(absolute(PLAN));
    expect(summary).toContain(absolute(MEMORY));
    expect(summary).toContain("Saves repeated reads after the handoff.");
    expect(summary).not.toContain("Keep the subagent?");
    expect(summary).not.toContain("Not in the summary.");
    expect(summary).not.toContain("node handoff");
    expect(summary).not.toContain("# Interaction language:");
    expect(removed).toEqual(["compaction/ses_test"]);
  });

  it("appends the same interaction language instruction the context hook injects", async () => {
    const { hook } = await makeHook({
      marker: { task: TASK, command: "code", createdAt: Date.now() },
      options: { language: "Japanese" },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    await hook(event);

    const instruction = renderLanguageInstruction(
      await readPrompt("interaction-language.md", "prompt"),
      "Japanese",
    );
    const summary = event.result?.summary ?? "";
    expect(summary).toContain("Saves repeated reads after the handoff.");
    expect(summary).toContain(instruction);
  });

  it("adds no interaction language instruction for the default language", async () => {
    const { hook } = await makeHook({
      marker: { task: TASK, command: "code", createdAt: Date.now() },
      options: { language: "English" },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    await hook(event);

    const summary = event.result?.summary ?? "";
    expect(summary).toContain("Saves repeated reads after the handoff.");
    expect(summary).not.toContain("# Interaction language:");
  });

  it("keeps the summary when the language prompt cannot be read", async () => {
    const { hook, removed } = await makeHook({
      marker: { task: TASK, command: "code", createdAt: Date.now() },
      options: { language: "Japanese" },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    readFileHook.beforeRead = (file) => {
      if (path.basename(file) === "interaction-language.md") {
        throw new Error("language prompt boom");
      }
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(hook(event)).resolves.toBeUndefined();
    } finally {
      readFileHook.beforeRead = undefined;
      logged.mockRestore();
    }

    const summary = event.result?.summary ?? "";
    expect(summary).toContain("Saves repeated reads after the handoff.");
    expect(summary).not.toContain("# Interaction language:");
    expect(removed).toEqual(["compaction/ses_test"]);
  });

  it("does not pass a template placeholder goal to the summary", async () => {
    fs.writeFileSync(
      absolute(PLAN),
      planText("Discussing").replace(
        "Saves repeated reads after the handoff.",
        "<one-sentence goal>",
      ),
    );
    const { hook } = await makeHook({
      marker: { task: TASK, command: "plan-start", createdAt: Date.now() },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    await hook(event);

    const summary = event.result?.summary ?? "";
    expect(summary).not.toContain("<one-sentence goal>");
    expect(summary).toContain("this round starts a new discussion");
  });

  it("leaves a manual compaction alone when there is no marker", async () => {
    const { hook, removed } = await makeHook();
    const event: CompactionEvent = { sessionID: "ses_test" };

    await hook(event);

    expect(event.result).toBeUndefined();
    expect(removed).toEqual([]);
  });

  it("ignores and clears an expired marker", async () => {
    const { hook, removed } = await makeHook({
      marker: {
        task: TASK,
        command: "code",
        createdAt: Date.now() - 24 * 60 * 60 * 1000,
      },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    await hook(event);

    expect(event.result).toBeUndefined();
    expect(removed).toEqual(["compaction/ses_test"]);
  });

  it("falls back when the marker task no longer matches the active task", async () => {
    const { hook, removed } = await makeHook({
      marker: { task: "other", command: "code", createdAt: Date.now() },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    await hook(event);

    expect(event.result).toBeUndefined();
    expect(removed).toEqual(["compaction/ses_test"]);
  });

  it("falls back when the plan cannot be read", async () => {
    fs.rmSync(absolute(PLAN));
    fs.mkdirSync(absolute(PLAN));
    const { hook, removed } = await makeHook({
      marker: { task: TASK, command: "code", createdAt: Date.now() },
    });
    const event: CompactionEvent = { sessionID: "ses_test" };

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await hook(event);
    } finally {
      logged.mockRestore();
    }

    expect(event.result).toBeUndefined();
    expect(removed).toEqual(["compaction/ses_test"]);
  });

  it("falls back when the marker cannot be read", async () => {
    const { hook } = await makeHook({ markerReadFails: true });
    const event: CompactionEvent = { sessionID: "ses_test" };

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await hook(event);
    } finally {
      logged.mockRestore();
    }

    expect(event.result).toBeUndefined();
  });
});

describe("startMarkerCleanupWatch", () => {
  type WatchedEvent = { type: string; sessionID: string };

  function makeWatchContext(
    events: WatchedEvent[],
    removed: string[],
    subscribed: string[][],
  ) {
    return {
      event: {
        subscribe: async function* (input: { types?: readonly string[] }) {
          subscribed.push([...(input.types ?? [])]);
          for (const event of events) {
            yield { type: event.type, data: { sessionID: event.sessionID } };
          }
        },
      },
      storage: {
        remove: async (key: string) => {
          removed.push(key);
        },
      },
    } as unknown as Parameters<typeof startMarkerCleanupWatch>[0];
  }

  it("clears every per-session marker when a session is deleted", async () => {
    const removed: string[] = [];
    const subscribed: string[][] = [];
    const ctx = makeWatchContext(
      [{ type: "session.deleted", sessionID: "ses_test" }],
      removed,
      subscribed,
    );

    const stop = startMarkerCleanupWatch(ctx);
    try {
      await vi.waitFor(() => {
        expect(removed).toEqual([
          "active/ses_test",
          "auto-fast/ses_test",
          "compaction/ses_test",
        ]);
      });
    } finally {
      stop();
    }
  });

  it("clears the compaction marker when a compaction ends or fails", async () => {
    const removed: string[] = [];
    const subscribed: string[][] = [];
    const ctx = makeWatchContext(
      [
        { type: "session.compaction.ended", sessionID: "ses_one" },
        { type: "session.compaction.failed", sessionID: "ses_two" },
      ],
      removed,
      subscribed,
    );

    const stop = startMarkerCleanupWatch(ctx);
    try {
      await vi.waitFor(() => {
        expect(removed).toEqual([
          "compaction/ses_one",
          "compaction/ses_two",
        ]);
      });
      expect(subscribed[0]).toContain("session.compaction.ended");
      expect(subscribed[0]).toContain("session.compaction.failed");
    } finally {
      stop();
    }
  });
});

type RegisteredCommand = {
  name: string;
  description?: string;
  execute: (input: unknown) => Promise<void>;
};

type RegisteredTool = {
  name: string;
  description?: string;
  input?: unknown;
  execute: (
    input: unknown,
    context: { sessionID: string },
  ) => Promise<{ content?: string }>;
};

type RegisteredToolHook = {
  name: string;
  callback: unknown;
};

function makeSetupContext(
  commands: RegisteredCommand[],
  tools: RegisteredTool[] = [],
  toolHooks: RegisteredToolHook[] = [],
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
    tool: {
      transform: async (
        edit: (editor: { add: (definition: RegisteredTool) => void }) => void,
      ) => {
        edit({ add: (definition) => tools.push(definition) });
      },
      hook: async (name: string, callback: unknown) => {
        toolHooks.push({ name, callback });
      },
    },
    session: { hook: async () => {} },
    event: { subscribe: async function* () {} },
  } as unknown as Parameters<typeof plugin.setup>[0];
}

describe("plugin setup", () => {
  it("registers /code alongside the existing workflow commands", async () => {
    const commands: RegisteredCommand[] = [];
    const ctx = makeSetupContext(commands);

    await plugin.setup(ctx);

    expect(commands.map((command) => command.name)).toEqual([
      "plan-start",
      "plan-review",
      "code",
      "code-review",
      "plan-sediment",
      "plan-close",
      "fast-compact",
    ]);
  });

  it("registers the waypoint_message tool", async () => {
    const commands: RegisteredCommand[] = [];
    const tools: RegisteredTool[] = [];
    const ctx = makeSetupContext(commands, tools);

    await plugin.setup(ctx);

    expect(tools.map((tool) => tool.name)).toEqual(["waypoint_message"]);
    expect(tools[0].description).toContain("auto-review.result");
    expect(tools[0].description).toContain("plan-review.result");
    expect(tools[0].description).toContain("code-review.result");
    const schemaText = JSON.stringify(tools[0].input);
    expect(schemaText).toContain("plan-review.result");
    expect(schemaText).toContain("code-review.result");
    expect(tools[0].input).toMatchObject({
      type: "object",
      required: ["topic"],
    });
  });

  it("registers the write gate as a tool.execute.before hook", async () => {
    const commands: RegisteredCommand[] = [];
    const toolHooks: RegisteredToolHook[] = [];
    const ctx = makeSetupContext(commands, [], toolHooks);

    await plugin.setup(ctx);

    expect(toolHooks.map((hook) => hook.name)).toEqual(["execute.before"]);
  });

  it("uses each review prompt's first line as its command summary", async () => {
    const commands: RegisteredCommand[] = [];
    const ctx = makeSetupContext(commands);

    await plugin.setup(ctx);

    function summary(file: string): string {
      const line = fs
        .readFileSync(path.join(HERE, "prompts", file), "utf8")
        .split(/\r?\n/)
        .find((item) => item.trim().length > 0);
      return (line ?? "").replace(/^#+\s*/, "").trim();
    }

    const descriptions = Object.fromEntries(
      commands.map((command) => [command.name, command.description]),
    );
    expect(descriptions["plan-review"]).toBe(summary("plan-review.md"));
    expect(descriptions["code-review"]).toBe(summary("code-review.md"));
    expect(summary("plan-review-fast.md")).toBe("Fast plan review");
    expect(summary("code-review-fast.md")).toBe("Fast implementation review");
  });

  it("moves status and reporting into the matching common file", () => {
    function prompt(file: string): string {
      return fs.readFileSync(path.join(HERE, "prompts", file), "utf8");
    }

    const shared = prompt("review-conclusion-common.md");
    const planCommon = prompt("plan-review-common.md");
    const codeCommon = prompt("code-review-common.md");
    const planReview = `${prompt("plan-review.md")}\n\n${shared}\n\n${planCommon}`;
    const codeReview = `${prompt("code-review.md")}\n\n${shared}\n\n${codeCommon}`;

    // The full version must still read complete: the appended parts supply the conclusion, status, reporting, and the git ban, and never reference "common".
    for (const content of [planReview, codeReview]) {
      expect(content).toContain("waypoint_message");
      expect(content).toContain("never edit the status line by hand");
      expect(content).toContain("git add");
      expect(content).not.toContain("common");
    }
    // The shared conclusion never carries mode status or reporting, which stay in each mode's common file.
    expect(shared).toContain(SHARED_CONCLUSION_MARKER);
    expect(shared).not.toContain("plan-review.result");
    expect(shared).not.toContain("code-review.result");
    expect(shared).not.toContain("Plan review");
    expect(shared).not.toContain("Implementation review");
    // Each appended part owns its mode's status and topic, never mixed.
    expect(planCommon).toContain("Plan review");
    expect(planCommon).toContain("Plan approved");
    expect(planCommon).toContain("plan-review.result");
    expect(planCommon).not.toContain("code-review.result");
    expect(planCommon).not.toContain("Implementation review");
    expect(codeCommon).toContain("Implementation review");
    expect(codeCommon).toContain("Implementation approved");
    expect(codeCommon).toContain("code-review.result");
    expect(codeCommon).not.toContain("plan-review.result");
    expect(codeCommon).not.toContain("Plan review");
    // Report format and criteria stay in the main prompts and are not copied into the appended part.
    for (const content of [planCommon, codeCommon]) {
      expect(content).not.toContain("## Output");
      expect(content).not.toContain("F1");
    }
  });

  it("keeps the fast checklists self-contained and free of fact verification", () => {
    function prompt(file: string): string {
      return fs.readFileSync(path.join(HERE, "prompts", file), "utf8");
    }

    const planFast = prompt("plan-review-fast.md");
    const codeFast = prompt("code-review-fast.md");

    for (const content of [planFast, codeFast]) {
      expect(content).toContain("F1");
      expect(content).toContain("F2");
      expect(content).toContain("F3");
      expect(content).toContain("maps to full criterion");
      expect(content).toContain("starts no subagent");
      expect(content).toContain("single round");
      expect(content).toContain("writes no review record");
      expect(content).toContain("lists no ordinary suggestions");
      // Do not copy the full protocol or criteria text.
      expect(content).not.toContain("Start a read-only subagent");
      expect(content).not.toContain("## Review protocol");
      expect(content).not.toContain("Memory and resources");
      expect(content).not.toContain("Magic constants");
      // The appended part is inlined by the plugin, so prompts no longer reference a file the model cannot see.
      expect(content).not.toContain("common");
    }

    expect(planFast).toContain("no fact verification");
    expect(planFast).toContain("Do not read implementation source");
    expect(planFast).toContain("run commands, tests, or searches");
    expect(planFast).toContain("AGENTS.md");

    expect(codeFast).toContain("no fact verification");
    expect(codeFast).toContain("Do not read unchanged implementation source");
    expect(codeFast).toContain("follow call chains");
    expect(codeFast).toContain("repo-wide search");
    expect(codeFast).toContain("Run only tests directly related to the change");
    expect(codeFast).toContain("not the full suite");
    expect(codeFast).toContain("escalate to full review");
    // Fast implementation review reads requirements and judges scope by requirements, contracts, and not-doing, not the file list.
    expect(codeFast).toContain("the plan's `## Requirements`, `## Scope`, and `## External contracts`");
    expect(codeFast).toContain("no behavior outside the plan's `## Requirements` or `## External contracts`");
    expect(codeFast).toContain("no unrelated drive-by changes");
    expect(codeFast).not.toContain("only files inside the plan's touch points are changed");
  });

  it("defines the conclusion rules once in the shared template", () => {
    function prompt(file: string): string {
      return fs.readFileSync(path.join(HERE, "prompts", file), "utf8");
    }

    const shared = prompt("review-conclusion-common.md");
    // Fix first, escalate only real forks, and judge `pass` by post-fix risk rather than an empty blocker list.
    expect(shared).toContain(SHARED_CONCLUSION_MARKER);
    expect(shared).toContain("real fork");
    expect(shared).toContain("obvious, low-risk decision is yours to make");
    expect(shared).toContain("`pass` means the neutral risk judgment after the fixes is acceptable");
    expect(shared).toContain('not "no blockers remain"');
    expect(shared).toContain("residual risk and why a rerun is recommended");
    // Normal mode may pass on its own after fixing a subagent fail, by the same risk rule.
    expect(shared).toContain("may report `pass` itself");
    // The fix radius is defined only here; mode prompts must not restate it.
    expect(shared).toContain("the radius is bounded by the files actually changed this round");
    expect(shared).toContain("explain the reason in the report");

    // The four main prompts keep only their own reading scope, checklist, review record, and output format.
    for (const file of [
      "plan-review-fast.md",
      "code-review-fast.md",
      "plan-review.md",
      "code-review.md",
    ]) {
      const content = prompt(file);
      expect(content).not.toContain(SHARED_CONCLUSION_MARKER);
      expect(content).not.toContain("real fork");
      expect(content).not.toContain("obvious, low-risk decision is yours to make");
      expect(content).not.toContain('not "no blockers remain"');
      expect(content).not.toContain("reported as items for the human");
      // The fix-radius rule lives only in the shared template.
      expect(content).not.toContain("search for similar places first");
      expect(content).not.toContain("only list suggestions for the human");
    }
  });

  it("lists every blocker in both review prompts and drops the old vocabulary", () => {
    const shared = fs.readFileSync(
      path.join(HERE, "prompts", "review-conclusion-common.md"),
      "utf8",
    );
    const reviews = Object.fromEntries(
      [
        ["plan-review.md", "plan-review-common.md"],
        ["code-review.md", "code-review-common.md"],
      ].map(([file, common]) => [
        file,
        `${fs.readFileSync(path.join(HERE, "prompts", file), "utf8")}\n\n${shared}\n\n${fs.readFileSync(
          path.join(HERE, "prompts", common),
          "utf8",
        )}`,
      ]),
    );

    for (const content of Object.values(reviews)) {
      expect(content).not.toContain("at most 5");
      expect(content).toContain("list them all");
      expect(content).not.toContain("whether the decision holds");
      expect(content).toContain("repo-wide read-only search");
      expect(content).toContain("anywhere else");
      expect(content).toContain("fix them all at once");
      expect(content).toContain("waypoint_message");
      expect(content).toContain("never edit the status line by hand");
      expect(content).toContain("do not call the tool");
    }
    expect(reviews["plan-review.md"]).toMatch(/^### Pre-handoff self-check$/m);

    const criteria = reviews["code-review.md"].split("## Implementation review criteria")[1]
      .split("## Output")[0];
    expect(criteria.match(/^\d+\. /gm)).toHaveLength(14);
    for (const dimension of [
      "Correctness and boundaries",
      "Concurrency and state",
      "Memory and resources",
      "Security",
      "Platform and encoding compatibility",
      "Consistency with existing patterns",
      "Test sufficiency",
      "Size and abstraction",
      "Readability",
      "Magic constants",
    ]) {
      expect(criteria).toContain(dimension);
    }
    // Criterion 12's file-level threshold constrains only code files, not docs or templates.
    expect(criteria).toContain("about 400 non-blank lines");
    expect(criteria).toContain("only to code files");
    // Scope and omission are anchored on requirements, contracts, and not-doing, not the touch-point file list.
    expect(criteria).toContain("behavior outside `## Requirements` or `## External contracts`");
    expect(criteria).toContain("`## Scope / Not doing` is touched");
    expect(criteria).toContain("unrelated drive-by changes");
    expect(criteria).toContain("changing a file outside the touch-point list does not by itself fail");
    expect(criteria).toContain("a necessary mechanism named in `## Approach`");
    expect(criteria).toContain("an unchanged file listed in the touch-point table does not by itself fail");
    expect(criteria).not.toContain("files outside the plan's touch points were changed");
  });

  it("keeps plan review scope self-consistent without requiring touch points to cover the approach", () => {
    function prompt(file: string): string {
      return fs.readFileSync(path.join(HERE, "prompts", file), "utf8");
    }

    const planReview = prompt("plan-review.md");
    const planFast = prompt("plan-review-fast.md");
    const conventions = prompt("plan-start-conventions.md");

    // Touch points are an expectation, not a file whitelist.
    expect(conventions).toContain("the list is neither complete nor binding");
    expect(conventions).toContain("a listed file may stay unchanged");
    expect(conventions).toContain("a requirement may need changes outside the list");
    expect(conventions).not.toContain("file whitelist");

    expect(planReview).toContain(
      "Scope and contracts are complete: the scope is self-consistent, and contracts state compatibility and the migration or rollback path.",
    );
    expect(planReview).not.toContain("touch points cover the approach");
    expect(planReview).toContain(
      "Files touched by this round's fixes: the paths actually changed in this round's fixes.",
    );
    expect(planReview).not.toContain("paths as listed in the plan's touch-point table");

    expect(planFast).toContain("the goal and requirements can be judged by observable results");
    expect(planFast).toContain("the scope introduces no out-of-scope behavior");
    expect(planFast).not.toContain("touch points cover the approach");
  });

  it("tells both reviews to read only what the plan or the criteria point to", () => {
    const planReview = fs.readFileSync(
      path.join(HERE, "prompts", "plan-review.md"),
      "utf8",
    );
    const codeReview = fs.readFileSync(
      path.join(HERE, "prompts", "code-review.md"),
      "utf8",
    );

    expect(planReview).toContain("The plan and memory are the review targets; read them in full every round");
    expect(planReview).toContain("the plan's touch-point table points at");
    expect(planReview).toContain("300 lines");
    expect(planReview).toContain("line ranges by symbol");
    expect(planReview).toContain("Never re-read the same file in full across rounds");
    expect(planReview).toContain("files touched by this round's fixes");
    expect(planReview).toContain("Reviewed scope");

    expect(codeReview).toContain("Start from the diff");
    expect(codeReview).toContain("300 lines");
    expect(codeReview).toContain("line ranges by symbol");
    expect(codeReview).toContain("Never re-read the same file in full across rounds");
    // The review record fields are defined once in plan-review.md and only referenced here.
    expect(codeReview).toContain("defined in `plan-review.md`");
    expect(codeReview).not.toContain("Round: which review round");
  });

  it("has both reviews record human decisions in the plan", () => {
    for (const file of ["plan-review.md", "code-review.md"]) {
      const content = fs.readFileSync(
        path.join(HERE, "prompts", file),
        "utf8",
      );

      expect(content).toContain("`## Open decisions`");
      expect(content).toContain("do not list them only in the conversation");
      // The verdict rule lives only in the shared template, not in the main prompts.
      expect(content).not.toContain("with no blockers is");
      expect(content).toContain("sorted by impact");
      expect(content).toContain("not subject to the limit");
    }
  });

  it("anchors both implementation reviews on the plan's review baseline", () => {
    const read = (file: string): string =>
      fs.readFileSync(path.join(HERE, "prompts", file), "utf8");

    const codeReview = read("code-review.md");
    const fastReview = read("code-review-fast.md");
    for (const content of [codeReview, fastReview]) {
      expect(content).toContain("`> Review baseline:`");
      expect(content).toContain("`unavailable`");
      expect(content).toContain("docs/plan/<task>.md");
      expect(content).toContain("docs/memory/<task>.md");
      expect(content).not.toContain("git diff HEAD");
    }
    // The clean-worktree branch and its inference are gone: one baseline rule for both states.
    expect(codeReview).not.toContain("Worktree is clean");
    expect(fastReview).toContain("not a commit git can resolve");
  });
});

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

  function templatePlan(
    baseline = git("rev-parse", "HEAD").trim(),
  ): string {
    return fillSkeleton(
      fs.readFileSync(path.join(HERE, "templates", "plan.md"), "utf8"),
      { task: TASK, status: PLAN_DISCUSSION_STATUS, baseline },
    );
  }

  function templateMemory(): string {
    return fillSkeleton(
      fs.readFileSync(path.join(HERE, "templates", "memory.md"), "utf8"),
      { task: TASK },
    );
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

  async function makeStartContext(
    options: {
      active?: unknown;
      getThrows?: boolean;
      syntheticThrows?: boolean;
      messages?: unknown[];
    } = {},
  ) {
    const commands: RegisteredCommand[] = [];
    const synthetic: StartSynthetic[] = [];
    const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
    const stored: Array<[string, unknown]> = [];
    const removed: string[] = [];
    const order: string[] = [];
    const delivery = { kind: "test-delivery" };
    const active = Object.hasOwn(options, "active")
      ? options.active
      : activeMarker();

    const ctx = {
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
      session: {
        hook: async () => {},
        get: async () => ({ location: { directory: root } }),
        context: async () => options.messages ?? [{ type: "user" }],
        synthetic: async (input: StartSynthetic) => {
          if (options.syntheticThrows) throw new Error("synthetic boom");
          order.push("synthetic");
          synthetic.push(input);
        },
        compact: async (input: { sessionID: string; delivery?: unknown }) => {
          order.push("compact");
          compacted.push(input);
        },
      },
      storage: {
        get: async (key: string) => {
          if (!key.startsWith("active/")) return undefined;
          if (options.getThrows) throw new Error("storage down");
          return active;
        },
        set: async (key: string, value: unknown) => {
          order.push("set");
          stored.push([key, value]);
        },
        remove: async (key: string) => {
          removed.push(key);
        },
      },
      event: { subscribe: async function* () {} },
    } as unknown as Parameters<typeof plugin.setup>[0];

    await plugin.setup(ctx);
    const start = commands.find((command) => command.name === "plan-start");
    if (start === undefined) throw new Error("/plan-start was not registered");

    return {
      execute: (text: string) =>
        start.execute({ sessionID: "ses_test", prompt: { text }, delivery }),
      synthetic,
      compacted,
      stored,
      removed,
      order,
      delivery,
    };
  }

  function activeKeyValue(stored: Array<[string, unknown]>) {
    return stored.find(([key]) => key === "active/ses_test")?.[1];
  }

  function compactionValue(stored: Array<[string, unknown]>) {
    return stored.find(([key]) => key === "compaction/ses_test")?.[1];
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-start-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("passes the delivery through and never compacts", async () => {
    const { execute, synthetic, compacted, stored, delivery } =
      await makeStartContext({ active: undefined });

    await execute(TASK);

    expect(compacted).toEqual([]);
    expect(stored.map(([key]) => key)).toEqual(["active/ses_test"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe(delivery);
    expect(fs.existsSync(path.join(root, PLAN))).toBe(true);
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(true);
  });

  it("resets a `Knowledge captured` task to a new round with no argument", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext();

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(activeKeyValue(harness.stored)).toMatchObject({
      task: TASK,
      plan: absolute(PLAN),
      memory: absolute(MEMORY),
    });
    expect(compactionValue(harness.stored)).toMatchObject({
      task: TASK,
      command: "plan-start",
    });
    // Activation marker → compaction marker → compaction → handoff.
    expect(harness.order).toEqual(["set", "set", "compact", "synthetic"]);
    expect(harness.compacted).toEqual([
      { sessionID: "ses_test", delivery: "queue" },
    ]);
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0].delivery).toBe("queue");
    expect(harness.synthetic[0].text).toContain(absolute(PLAN));
    expect(harness.synthetic[0].text).toContain(absolute(MEMORY));
  });

  it("resets an explicit `Knowledge captured` task the same way", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext();

    await harness.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
    expect(harness.compacted).toEqual([
      { sessionID: "ses_test", delivery: "queue" },
    ]);
    expect(harness.synthetic[0].delivery).toBe("queue");
  });

  it("skips compaction in a session with no messages when resetting", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext({ messages: [] });

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(templatePlan());
    expect(harness.compacted).toEqual([]);
    expect(harness.stored.map(([key]) => key)).toEqual(["active/ses_test"]);
    expect(harness.order).toEqual(["set", "synthetic"]);
    expect(harness.synthetic).toHaveLength(1);
    expect(harness.synthetic[0].delivery).toBe("queue");
  });

  it("makes the no-argument and explicit forms produce the same result", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const firstBaseline = git("rev-parse", "HEAD").trim();
    const noArgument = await makeStartContext();
    await noArgument.execute("");
    const noArgumentResult = {
      plan: fs.readFileSync(absolute(PLAN), "utf8"),
      memory: fs.readFileSync(absolute(MEMORY), "utf8"),
      text: noArgument.synthetic[0].text,
    };
    expect(noArgumentResult.plan).toBe(templatePlan(firstBaseline));

    // The reset left a new round; put the task back to its previous state and commit again.
    writeTask(CLOSE_STATUS);
    commitAll();
    const secondBaseline = git("rev-parse", "HEAD").trim();
    const explicit = await makeStartContext();
    await explicit.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      templatePlan(secondBaseline),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(
      noArgumentResult.memory,
    );
    expect(explicit.synthetic[0].text).toBe(noArgumentResult.text);
  });

  it("writes the starting commit into a new plan's baseline line", async () => {
    initRepo();
    commitAll();
    const baseline = git("rev-parse", "HEAD").trim();
    const harness = await makeStartContext({ active: undefined });

    await harness.execute(TASK);

    const plan = fs.readFileSync(absolute(PLAN), "utf8");
    expect(plan).toContain(`> Review baseline: ${baseline}`);
    expect(plan).not.toContain("<baseline>");
  });

  it("records a missing baseline instead of failing outside a git repository", async () => {
    const harness = await makeStartContext({ active: undefined });

    await harness.execute(TASK);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toContain(
      `> Review baseline: ${MISSING_BASELINE}`,
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe(templateMemory());
  });

  it("loads a task in another status read-only without compacting", async () => {
    initRepo();
    writeTask("Implementing", "Keep this round's content.");
    commitAll();
    const harness = await makeStartContext();

    await harness.execute("");

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      planText("Implementing", "Keep this round's content."),
    );
    expect(fs.readFileSync(absolute(MEMORY), "utf8")).toBe("# Memory\n");
    expect(harness.compacted).toEqual([]);
    expect(harness.order).toEqual(["set", "synthetic"]);
    expect(harness.synthetic[0].delivery).toBe(harness.delivery);
  });

  it("refuses to reset when a task file has uncommitted changes", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const dirty = planText(CLOSE_STATUS, "Uncommitted edit.");
    fs.writeFileSync(absolute(PLAN), dirty);
    const harness = await makeStartContext();

    await expect(harness.execute("")).rejects.toThrow(
      /commit `docs\/plan\/demo\.md` and `docs\/memory\/demo\.md`/,
    );

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(dirty);
    expect(harness.stored).toEqual([]);
    expect(harness.synthetic).toEqual([]);
    expect(harness.compacted).toEqual([]);
  });

  it("refuses to reset when a task file is untracked", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    const harness = await makeStartContext();

    await expect(harness.execute("")).rejects.toThrow(/not tracked/);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      planText(CLOSE_STATUS),
    );
    expect(harness.stored).toEqual([]);
    expect(harness.synthetic).toEqual([]);
  });

  it("refuses to reset outside a git repository", async () => {
    writeTask(CLOSE_STATUS);
    const harness = await makeStartContext();

    await expect(harness.execute("")).rejects.toThrow(/git repository/);

    expect(fs.readFileSync(absolute(PLAN), "utf8")).toBe(
      planText(CLOSE_STATUS),
    );
    expect(harness.stored).toEqual([]);
    expect(harness.synthetic).toEqual([]);
  });

  it("reports a clear error when there is no argument and no active task", async () => {
    const harness = await makeStartContext({ active: undefined });

    await expect(harness.execute("")).rejects.toThrow(/No task specified/);
    expect(harness.stored).toEqual([]);
    expect(harness.synthetic).toEqual([]);
  });

  it("stops when the activation marker cannot be read", async () => {
    const harness = await makeStartContext({ getThrows: true });

    await expect(harness.execute("")).rejects.toThrow(
      /Cannot read the activation marker/,
    );
  });

  it("clears the compaction marker when the reset handoff cannot be sent", async () => {
    initRepo();
    writeTask(CLOSE_STATUS);
    commitAll();
    const harness = await makeStartContext({ syntheticThrows: true });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(harness.execute("")).rejects.toThrow(
        /reset to a new round, but the handoff was not sent/,
      );
    } finally {
      logged.mockRestore();
    }

    expect(harness.removed).toEqual(["compaction/ses_test"]);
  });
});

describe("sediment prompt", () => {
  const content = fs.readFileSync(
    path.join(HERE, "prompts", "plan-sediment.md"),
    "utf8",
  );

  it("writes open items and candidates into Open decisions and confirms them in a batch", () => {
    expect(content).toContain("into the plan's `## Open decisions` first");
    expect(content).toContain("by the `## Open decisions` rule in the plan conventions");
    expect(content).toContain("stay on that item and keep confirming");
    expect(content).toContain("write everything once all items are confirmed");
    expect(content).toContain("write all candidates only after they are all confirmed");
    expect(content).toContain("counts as a clear answer for the whole candidate list");
    expect(content).not.toContain("present one item at a time");
    expect(content).not.toContain("present them to the user one by one");
    expect(content).not.toContain("move to the next item only after");
    expect(content).not.toContain("the flow writes files after the user confirms the list");
    // The plugin fills the template path before the handoff, so prompts must not hard-code source-repository paths.
    expect(content).toContain("<template>");
    expect(content).not.toContain("global/templates");
    // New plans built from the same template must carry a review baseline, or every one of them starts unanchored.
    expect(content).toContain("<baseline>");
    expect(content).toContain("git rev-parse HEAD");
  });
});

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
    // `/code` implements in the current session, so it neither compacts nor writes a compaction marker.
    expect(compacted).toEqual([]);
    expect(stored).toEqual([]);
    expect(order).toEqual(["synthetic"]);
    // A non-fast `/code` first clears any auto fast review marker left by the previous run.
    expect(removed).toEqual(["auto-fast/ses_test"]);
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
    expect(removed).toEqual(["auto-fast/ses_test"]);
  });

  it("keeps running while coding without touching the file bytes", async () => {
    const content = `\uFEFF# Plan: ${TASK}\r\n\r\n> Workflow status: Implementing\r\n> Review baseline: ${headCommit}\r\n\r\n## Goal\r\n\r\nWorks.\r\n`;
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toHaveLength(1);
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

  it("stops with the git commands when the repository has no HEAD", async () => {
    fs.rmSync(path.join(root, ".git"), { recursive: true, force: true });
    const content = planText("Plan approved").replace(
      headCommit,
      "unavailable",
    );
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic, stored } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow(
      /`git init`.*`git add -A`.*`git commit -m "initial commit"`/s,
    );

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
    expect(stored).toEqual([]);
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
    const content = `\uFEFF# Plan: ${TASK}\r\n\r\n> Workflow status: Plan approved\r\n> Review baseline: ${headCommit}\r\n\r\n## Goal\r\n\r\nWorks.\r\n`;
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

  it("writes the auto-fast marker before handoff and implies auto review", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic, stored, order } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual(["auto-fast/ses_test"]);
    expect(stored[0][1]).toEqual({ task: TASK });
    // Write the fast review marker first, then hand off without compacting.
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

  it("stops before handoff when the auto-fast marker cannot be written", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("Implementing"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });
    const harness = ctx as unknown as {
      storage: { set: (key: string, value: unknown) => Promise<void> };
    };
    harness.storage.set = async (key: string) => {
      if (key === "auto-fast/ses_test") throw new Error("storage down");
    };

    await expect(codeTask(ctx, input)).rejects.toThrow("auto fast review marker");

    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("Implementing"),
    );
  });

  it("clears the auto-fast marker when the coding gate rejects the status", async () => {
    const content = planText("Discussing");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic, removed, stored } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("only");

    expect(stored.map(([key]) => key)).toEqual(["auto-fast/ses_test"]);
    expect(removed).toEqual(["auto-fast/ses_test", "auto-fast/ses_test"]);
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
    });

    const reentryFrom = config.reentryFrom;
    if (reentryFrom !== undefined) {
      it("re-opens review from an approved plan and writes the reviewing status", async () => {
        fs.writeFileSync(planPath, planText(reentryFrom));
        const { ctx, input, synthetic, order } = makeContext();

        await expect(config.run(ctx, input)).resolves.toBeUndefined();

        expect(fs.readFileSync(planPath, "utf8")).toBe(
          planText(config.reviewing),
        );
        expect(order).toEqual(["compact", "synthetic"]);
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
});

describe("waypoint_message", () => {
  let root: string;
  let planPath: string;

  type MessageSynthetic = {
    sessionID: string;
    text: string;
    description?: string;
    resume?: boolean;
    delivery?: unknown;
  };

  function planTextFor(task: string, status: string): string {
    return [
      `# Plan: ${task}`,
      "",
      `> Memory: \`docs/memory/${task}.md\``,
      `> Workflow status: ${status}`,
      "",
      "## Goal",
      "",
      "Get automatic review working.",
      "",
    ].join("\n");
  }

  function planText(status: string): string {
    return planTextFor(TASK, status);
  }

  function marker() {
    return {
      task: TASK,
      plan: path.join(root, PLAN),
      memory: path.join(root, MEMORY),
    };
  }

  async function makeHarness(
    options: {
      active?: unknown;
      activeSequence?: unknown[];
      parentID?: string | null;
      callerGetFails?: boolean;
      syntheticFails?: boolean;
      autoFast?: unknown;
      autoFastReadFails?: boolean;
    } = {},
  ) {
    const tools: RegisteredTool[] = [];
    const synthetic: MessageSynthetic[] = [];
    const compacted: Array<{ sessionID: string; delivery?: unknown }> = [];
    const order: string[] = [];
    const removed: string[] = [];
    const sessions: Record<
      string,
      { parentID?: string; location: { directory: string } }
    > = {
      ses_child: { location: { directory: root } },
      ses_parent: { location: { directory: root } },
    };
    if (options.parentID !== null) {
      sessions.ses_child.parentID = options.parentID ?? "ses_parent";
    }

    const ctx = {
      command: { transform: async () => {} },
      tool: {
        transform: async (
          edit: (editor: { add: (definition: RegisteredTool) => void }) => void,
        ) => {
          edit({ add: (definition) => tools.push(definition) });
        },
        hook: async () => {},
      },
      session: {
        get: async ({ sessionID }: { sessionID: string }) => {
          if (options.callerGetFails && sessionID === "ses_parent") {
            throw new Error("session get boom");
          }
          const session = sessions[sessionID];
          if (session === undefined) throw new Error("session not found");
          return session;
        },
        context: async () => [{ type: "user" }],
        synthetic: async (input: MessageSynthetic) => {
          if (options.syntheticFails) throw new Error("synthetic boom");
          order.push("synthetic");
          synthetic.push(input);
        },
        compact: async (input: { sessionID: string; delivery?: unknown }) => {
          order.push("compact");
          compacted.push(input);
        },
        hook: async () => {},
      },
      storage: {
        get: async (key: string) => {
          if (key === "auto-fast/ses_parent") {
            if (options.autoFastReadFails) throw new Error("storage down");
            return options.autoFast;
          }
          if (key !== "active/ses_parent") return undefined;
          if (options.activeSequence !== undefined) {
            return options.activeSequence.shift();
          }
          return Object.hasOwn(options, "active")
            ? options.active
            : marker();
        },
        set: async () => {},
        remove: async (key: string) => {
          removed.push(key);
        },
      },
      event: { subscribe: async function* () {} },
    } as unknown as Parameters<typeof plugin.setup>[0];

    await plugin.setup(ctx);
    const tool = tools.find((item) => item.name === "waypoint_message");
    if (tool === undefined) throw new Error("waypoint_message was not registered");
    return { tool, synthetic, compacted, order, removed };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-message-"));
    planPath = path.join(root, PLAN);
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    fs.writeFileSync(planPath, planText("Implementing"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("rejects an unknown topic", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute({ topic: "unknown.result" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("Unknown topic");
  });

  it("rejects an unknown to target", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        { topic: "auto-review.result", to: "other" },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("Unknown to");
  });

  it("forwards an envelope to the parent session", async () => {
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "note",
        payload: { value: 1 },
        to: "parent",
      },
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("parent session");
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].sessionID).toBe("ses_parent");
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain("ses_child");
    expect(synthetic[0].text).toContain("note");
    expect(synthetic[0].text).toContain('"value": 1');
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects forwarding when the caller has no parent", async () => {
    const { tool } = await makeHarness({ parentID: null });

    await expect(
      tool.execute({ topic: "note", to: "parent" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("no parent session");
  });

  it("rejects forwarding when the parent injection fails", async () => {
    const { tool } = await makeHarness({ syntheticFails: true });

    await expect(
      tool.execute({ topic: "note", to: "parent" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("Failed to forward to the parent session");
  });

  it("dispatches when to is explicitly plugin", async () => {
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "fail", task: TASK },
        to: "plugin",
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects an auto-review report when session.get fails", async () => {
    const { tool } = await makeHarness({ callerGetFails: true });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("session.get");
  });

  it("rejects an auto-review report when the current session has no active task", async () => {
    const { tool } = await makeHarness({ active: null });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("/plan-start");
  });

  it("rejects an auto-review report from a subagent instead of using its parent's marker", async () => {
    const { tool, synthetic } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("rejects an unparseable activation marker", async () => {
    const { tool } = await makeHarness({ active: { task: TASK } });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("unparseable");
  });

  it("rejects a report whose task does not match the active task", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: "other" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("does not match");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("accepts a fail report without changing the plan", async () => {
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "fail", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });

  it("advances to implementation review on ok through the existing gate without compacting", async () => {
    const { tool, synthetic, compacted, order } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("Implementation review");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementation review"));
    expect(compacted).toEqual([]);
    expect(order).toEqual(["synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].sessionID).toBe("ses_parent");
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).toContain("Implementation review");
  });

  it("uses the fast review prompt and compacts when the auto-fast marker matches", async () => {
    const { tool, synthetic, compacted, order, removed } = await makeHarness({
      autoFast: { task: TASK },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("Implementation review");
    expect(compacted).toEqual([
      { sessionID: "ses_parent", delivery: "queue" },
    ]);
    expect(order).toEqual(["compact", "synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("Fast implementation review");
    expect(synthetic[0].text).toContain("F1 Scope/contract");
    expect(synthetic[0].text).toContain("code-review.result");
    expect(synthetic[0].text).toContain("never edit the status line by hand");
    expect(synthetic[0].text).toContain(SHARED_CONCLUSION_MARKER);
    expect(synthetic[0].text).not.toContain("Start a read-only subagent");
    expect(removed).toEqual(["auto-fast/ses_parent"]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementation review"));
  });

  it("falls back to the full prompt and clears a mismatched auto-fast marker", async () => {
    const { tool, synthetic, compacted, removed } = await makeHarness({
      autoFast: { task: "other" },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("Implementation review");
    expect(synthetic[0].text).toContain("Start a read-only subagent");
    expect(synthetic[0].text).not.toContain("F1 Scope/contract");
    expect(compacted).toEqual([]);
    expect(removed).toEqual(["auto-fast/ses_parent"]);
  });

  it("falls back to the full prompt when the auto-fast marker cannot be read", async () => {
    const { tool, synthetic, removed } = await makeHarness({
      autoFastReadFails: true,
    });

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      );
    } finally {
      logged.mockRestore();
    }

    expect(synthetic[0].text).toContain("Start a read-only subagent");
    expect(synthetic[0].text).not.toContain("F1 Scope/contract");
    expect(removed).toEqual(["auto-fast/ses_parent"]);
  });

  it("clears the auto-fast marker on a fail report", async () => {
    const { tool, synthetic, removed } = await makeHarness({
      autoFast: { task: TASK },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "fail", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(removed).toEqual(["auto-fast/ses_parent"]);
  });

  it("stops on ok when the existing gate rejects the status", async () => {
    fs.writeFileSync(planPath, planText("Plan approved"));
    const { tool, synthetic } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("Auto review advancement failed");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Plan approved"));
    expect(synthetic).toEqual([]);
  });

  it("injects again on a repeated ok without deduplicating", async () => {
    fs.writeFileSync(planPath, planText("Implementation review"));
    const { tool, synthetic } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_parent" },
      ),
    ).resolves.toHaveProperty("content");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementation review"));
    expect(synthetic).toHaveLength(1);
  });

  it("pins the task it validated when the active marker changes", async () => {
    const other = "other";
    const otherPlan = path.join(root, "docs", "plan", `${other}.md`);
    const otherMemory = path.join(root, "docs", "memory", `${other}.md`);
    fs.writeFileSync(otherPlan, planTextFor(other, "Implementing"));
    fs.writeFileSync(otherMemory, "# Memory\n");

    const first = marker();
    const second = { task: other, plan: otherPlan, memory: otherMemory };
    const { tool, synthetic } = await makeHarness({
      activeSequence: [first, second],
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("Implementation review");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementation review"));
    expect(fs.readFileSync(otherPlan, "utf8")).toBe(
      planTextFor(other, "Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).not.toContain("other.md");
  });

  it("writes Plan approved on a plan-review pass", async () => {
    fs.writeFileSync(planPath, planText(PLAN_REVIEWING_STATUS));
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "plan-review.result",
        payload: { task: TASK, conclusion: "pass" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain(PLAN_APPROVED_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(
      planText(PLAN_APPROVED_STATUS),
    );
    expect(synthetic).toEqual([]);
  });

  it("writes Implementation approved on a code-review pass", async () => {
    fs.writeFileSync(planPath, planText(IMPLEMENTATION_REVIEWING_STATUS));
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "code-review.result",
        payload: { task: TASK, conclusion: "pass" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain(SEDIMENT_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText(SEDIMENT_STATUS));
    expect(synthetic).toEqual([]);
  });

  it("accepts a repeated pass when already at the target status", async () => {
    const content = planText(PLAN_APPROVED_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "plan-review.result",
        payload: { task: TASK, conclusion: "pass" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("no need to write again");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects pass outside the matching reviewing status", async () => {
    const content = planText(CODING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: TASK, conclusion: "pass" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow(PLAN_REVIEWING_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("reports an empty status without blank quotes", async () => {
    const content = planText("");
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: TASK, conclusion: "pass" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("empty");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects a review result whose task does not match", async () => {
    const content = planText(PLAN_REVIEWING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: "other", conclusion: "pass" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow("does not match");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects a review result from a subagent even when the parent has a marker", async () => {
    const content = planText(PLAN_REVIEWING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "plan-review.result",
          payload: { task: TASK, conclusion: "pass" },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("/plan-start");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("accepts a fail review result without changing the plan", async () => {
    const content = planText(IMPLEMENTATION_REVIEWING_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "code-review.result",
        payload: { task: TASK, conclusion: "fail" },
      },
      { sessionID: "ses_parent" },
    );

    expect(result.content).toContain("fail");
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("rejects fail outside the matching reviewing status", async () => {
    const content = planText(SEDIMENT_STATUS);
    fs.writeFileSync(planPath, content);
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "code-review.result",
          payload: { task: TASK, conclusion: "fail" },
        },
        { sessionID: "ses_parent" },
      ),
    ).rejects.toThrow(IMPLEMENTATION_REVIEWING_STATUS);
    expect(fs.readFileSync(planPath, "utf8")).toBe(content);
  });

  it("stops a review pass when the status changes between the two reads", async () => {
    fs.writeFileSync(planPath, planText(PLAN_REVIEWING_STATUS));
    let planReads = 0;
    readFileHook.beforeRead = (file) => {
      if (path.resolve(file) !== path.resolve(planPath)) return;
      planReads += 1;
      if (planReads === 2) {
        fs.writeFileSync(planPath, planText("Knowledge captured"));
      }
    };

    try {
      const { tool } = await makeHarness();

      const error = await tool
        .execute(
          {
            topic: "plan-review.result",
            payload: { task: TASK, conclusion: "pass" },
          },
          { sessionID: "ses_parent" },
        )
        .catch((reason) => reason);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("The plan status changed after it was read");
      expect((error as Error).message).toContain("rerun `/plan-review`");
      expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Knowledge captured"));
    } finally {
      readFileHook.beforeRead = undefined;
    }
  });

  it("leaves the plan unchanged when the tool is not called", () => {
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("Implementing"));
  });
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
      path.join(HERE, "templates", "plan.md"),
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
