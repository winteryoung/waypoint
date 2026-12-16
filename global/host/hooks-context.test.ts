import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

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
import { registerContextHook } from "./hooks.ts";
import { TASK } from "../testing/fixtures.ts";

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
      },
      storage: {
        get: async (key: string) => {
          if (options.markerReadFailsFor?.includes(key)) {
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

});
