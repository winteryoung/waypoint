import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readFileHook = vi.hoisted(() => ({
  beforeRead: undefined as ((file: string) => void) | undefined,
}));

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
  registerCompactionHook,
  registerContextHook,
  startMarkerCleanupWatch,
} from "./hooks.ts";
import { TASK, PLAN, MEMORY } from "../testing/fixtures.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

type ContextEvent = {
  sessionID: string;
  system: Array<{ type: "text"; text: string }>;
  tools: Record<string, { description: string; input: unknown }>;
  messages: unknown[];
};
type ContextHook = (event: ContextEvent) => Promise<void>;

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
      messages?: readonly unknown[];
      messagesReadFails?: boolean;
      checkpointReadFails?: boolean;
    } = {},
  ): Promise<{
    hook: ContextHook;
    markers: Record<string, unknown>;
    stored: Record<string, unknown>;
  }> {
    let hook: ContextHook | undefined;
    const markers = options.markers ?? {};
    const stored: Record<string, unknown> = {};
    const ctx = {
      options: options.options ?? {},
      session: {
        hook: async (_name: string, callback: ContextHook) => {
          hook = callback;
        },
        get: options.session ?? (async () => ({})),
        context: async () => {
          if (options.messagesReadFails) throw new Error("messages down");
          return options.messages ?? [];
        },
      },
      storage: {
        get: async (key: string) => {
          if (options.markerReadFailsFor?.includes(key)) {
            throw new Error("storage down");
          }
          if (
            options.checkpointReadFails &&
            key.startsWith("checkpoint/")
          ) {
            throw new Error("storage down");
          }
          return stored[key] ?? markers[key];
        },
        set: async (key: string, value: unknown) => {
          stored[key] = value;
        },
      },
    } as unknown as Parameters<typeof registerContextHook>[0];

    await registerContextHook(ctx);
    if (hook === undefined) throw new Error("context hook was not registered");
    return { hook, markers, stored };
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

  function promptMessage(input: number, cacheRead = 0, id = "message") {
    return { type: "assistant", id, tokens: { input, cache: { read: cacheRead } } };
  }

  it("injects the checkpoint when the prompt crosses the threshold", async () => {
    const { hook, stored } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      messages: [promptMessage(45_000, 5_000)],
    });
    const context = event("ses_test");

    await hook(context);

    expect(context.system).toHaveLength(2);
    expect(context.system[1].text).toContain("50000 prompt tokens");
    expect(context.system[1].text).toContain("threshold of 50000");
    expect(context.system[1].text).toContain("into the active task's memory file");
    expect(stored["checkpoint/ses_test"]).toEqual({ segment: "" });
  });

  it("adds no checkpoint below the threshold", async () => {
    const { hook, stored } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      messages: [promptMessage(4_000, 1_000)],
    });
    const context = event("ses_test");

    await hook(context);

    expect(context.system).toHaveLength(1);
    expect(stored["checkpoint/ses_test"]).toBeUndefined();
  });

  it("reports a context segment only once", async () => {
    const messages = [promptMessage(60_000)];
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      messages,
    });

    const first = event("ses_test");
    await hook(first);
    expect(first.system).toHaveLength(2);

    const second = event("ses_test");
    await hook(second);
    expect(second.system).toHaveLength(1);
  });

  it("re-arms after a compaction", async () => {
    const { hook, stored } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      messages: [
        { type: "compaction", id: "cmp_one" },
        promptMessage(60_000, 0, "after"),
      ],
    });
    const context = event("ses_test");

    await hook(context);

    expect(context.system).toHaveLength(2);
    expect(stored["checkpoint/ses_test"]).toEqual({ segment: "cmp_one" });
  });

  it("falls back to the default threshold for an invalid option", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      options: { contextCheckpoint: 0 },
      messages: [promptMessage(50_000)],
    });
    const context = event("ses_test");

    await hook(context);

    expect(context.system).toHaveLength(2);
    expect(context.system[1].text).toContain("threshold of 50000");
  });

  it("never injects a checkpoint into a subagent", async () => {
    const { hook, stored } = await makeHook({
      markers: { "active/ses_parent": { task: TASK } },
      session: async () => ({ parentID: "ses_parent" }),
      messages: [promptMessage(60_000)],
    });
    const context = event("ses_child");

    await hook(context);

    expect(context.system).toHaveLength(0);
    expect(stored["checkpoint/ses_child"]).toBeUndefined();
  });

  it("finishes the request when the session messages cannot be read", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      messagesReadFails: true,
    });
    const context = event("ses_test");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(hook(context)).resolves.toBeUndefined();
    } finally {
      logged.mockRestore();
    }

    expect(context.system).toHaveLength(1);
  });

  it("finishes the request when the checkpoint marker cannot be read", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      messages: [promptMessage(60_000)],
      checkpointReadFails: true,
    });
    const context = event("ses_test");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(hook(context)).resolves.toBeUndefined();
    } finally {
      logged.mockRestore();
    }

    expect(context.system).toHaveLength(1);
  });

  it("finishes the request when the checkpoint instruction cannot be read", async () => {
    const { hook } = await makeHook({
      markers: { "active/ses_test": { task: TASK } },
      messages: [promptMessage(60_000)],
    });
    const context = event("ses_test");

    readFileHook.beforeRead = (file) => {
      if (path.basename(file) === "context-checkpoint.md") {
        throw new Error("checkpoint prompt boom");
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
          "checkpoint/ses_test",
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
