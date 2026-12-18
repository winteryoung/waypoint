import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import plugin from "./index.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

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
    // The auto review completion contract is only injected by `/code --auto-review`,
    // so the tool description must not advertise that topic to every session.
    expect(tools[0].description).not.toContain("auto-review.result");
    expect(tools[0].description).toContain("plan-review.result");
    expect(tools[0].description).toContain("code-review.result");
    const schemaText = JSON.stringify(tools[0].input);
    expect(schemaText).not.toContain("auto-review.result");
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
});
