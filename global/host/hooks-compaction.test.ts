import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
import { registerCompactionHook } from "./hooks.ts";
import { TASK, PLAN, MEMORY } from "../testing/fixtures.ts";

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
