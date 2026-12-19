import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CODING_STATUS,
  IMPLEMENTATION_APPROVED_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
} from "../workflow/status.ts";
import { registerWriteGate, writeTargetPaths } from "./write-gate.ts";

type WriteGateEvent = {
  tool: string;
  input: unknown;
  sessionID: string;
};

type WriteGateHook = (event: WriteGateEvent) => Promise<void>;

const TASK = "demo";
const MAIN_SESSION = "ses_main";
const CHILD_SESSION = "ses_child";

let root: string;
let planAbsolute: string;
let memoryAbsolute: string;

function planContent(status: string): string {
  return `# Plan: ${TASK}\n\n> Workflow status: ${status}\n`;
}

function marker(): Record<string, string> {
  return { task: TASK, plan: planAbsolute, memory: memoryAbsolute };
}

async function writePlan(status: string): Promise<void> {
  await fs.writeFile(planAbsolute, planContent(status), "utf8");
}

async function makeHook(
  options: {
    marker?: unknown;
    storageFails?: boolean;
    sessionFails?: boolean;
    parentID?: string;
  } = {},
): Promise<WriteGateHook> {
  let hook: WriteGateHook | undefined;
  const ctx = {
    storage: {
      get: async (key: string) => {
        if (options.storageFails === true) throw new Error("storage down");
        if (key !== `active/${MAIN_SESSION}`) return undefined;
        return "marker" in options ? options.marker : marker();
      },
    },
    session: {
      get: async () => {
        if (options.sessionFails === true) throw new Error("session down");
        return {
          parentID: options.parentID,
          location: { directory: root },
        };
      },
    },
    tool: {
      hook: async (_name: string, callback: WriteGateHook) => {
        hook = callback;
      },
    },
  } as unknown as Parameters<typeof registerWriteGate>[0];

  await registerWriteGate(ctx);
  if (hook === undefined) throw new Error("write gate hook was not registered");
  return hook;
}

function event(
  tool: string,
  input: unknown,
  sessionID = MAIN_SESSION,
): WriteGateEvent {
  return { tool, input, sessionID };
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "waypoint-write-gate-"));
  planAbsolute = path.join(root, "docs", "plan", `${TASK}.md`);
  memoryAbsolute = path.join(root, "docs", "memory", `${TASK}.md`);
  await fs.mkdir(path.dirname(planAbsolute), { recursive: true });
  await fs.mkdir(path.dirname(memoryAbsolute), { recursive: true });
  await writePlan(PLAN_DISCUSSION_STATUS);
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("write gate status matrix", () => {
  it.each([
    PLAN_DISCUSSION_STATUS,
    PLAN_REVIEWING_STATUS,
    PLAN_APPROVED_STATUS,
  ])("rejects a write outside plan and memory while %s", async (status) => {
    await writePlan(status);
    const hook = await makeHook();

    await expect(
      hook(event("write", { filePath: path.join(root, "README.md") })),
    ).rejects.toThrow(status);
  });

  it.each([
    CODING_STATUS,
    IMPLEMENTATION_REVIEWING_STATUS,
    IMPLEMENTATION_APPROVED_STATUS,
  ])("allows the same write while %s", async (status) => {
    await writePlan(status);
    const hook = await makeHook();

    await expect(
      hook(event("write", { filePath: path.join(root, "README.md") })),
    ).resolves.toBeUndefined();
  });

  it("names the current status and /code in the rejection", async () => {
    const hook = await makeHook();
    await writePlan(PLAN_REVIEWING_STATUS);

    await expect(
      hook(event("write", { filePath: path.join(root, "docs", "guide.md") })),
    ).rejects.toThrow(
      /The workflow status is `Plan review`.*run `\/code`/s,
    );
  });

  it("points temporary research at paths outside the workspace or a shell command", async () => {
    const hook = await makeHook();
    await writePlan(PLAN_DISCUSSION_STATUS);

    await expect(
      hook(event("write", { filePath: path.join(root, "notes.md") })),
    ).rejects.toThrow(
      /Temporary research files may be written outside the workspace, or produced by a shell command\./,
    );
  });
});

describe("write gate workspace boundary", () => {
  it("allows writes outside the session workspace", async () => {
    const hook = await makeHook();

    await expect(
      hook(
        event("write", {
          filePath: path.join(os.tmpdir(), `waypoint-outside-${path.basename(root)}.md`),
        }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      hook(event("edit", { filePath: path.join("..", "outside.md") })),
    ).resolves.toBeUndefined();
  });

  it("allows a patch that touches only paths outside the workspace", async () => {
    const hook = await makeHook();
    const outside = path.join(os.tmpdir(), `waypoint-outside-${path.basename(root)}.md`);
    const patch = [
      "*** Begin Patch",
      `*** Update File: ${outside}`,
      "@@",
      "-old",
      "+new",
      "*** End Patch",
    ].join("\n");

    await expect(
      hook(event("patch", { patchText: patch })),
    ).resolves.toBeUndefined();
  });

  it("still rejects an inside path when other patch paths are outside", async () => {
    const hook = await makeHook();
    const outside = path.join(os.tmpdir(), `waypoint-outside-${path.basename(root)}.md`);
    const patch = [
      "*** Begin Patch",
      `*** Update File: ${outside}`,
      "@@",
      "-old",
      "+new",
      "*** Add File: docs/guide.md",
      "+hello",
      "*** End Patch",
    ].join("\n");

    await expect(
      hook(event("patch", { patchText: patch })),
    ).rejects.toThrow(/docs[/\\]guide.md/);
  });
});

describe("write gate path exemption", () => {
  it("allows writing the task's plan and memory", async () => {
    const hook = await makeHook();

    await expect(
      hook(event("write", { filePath: planAbsolute })),
    ).resolves.toBeUndefined();
    await expect(
      hook(event("edit", { filePath: memoryAbsolute })),
    ).resolves.toBeUndefined();
  });

  it("allows a relative plan or memory path resolved against the project root", async () => {
    const hook = await makeHook();
    const relativePlan = path.relative(root, planAbsolute);

    await expect(
      hook(event("edit", { filePath: relativePlan })),
    ).resolves.toBeUndefined();
  });

  it("recognizes a host-namespaced tool name", async () => {
    const hook = await makeHook();

    await expect(
      hook(
        event("opencode.tool.write", {
          filePath: path.join(root, "README.md"),
        }),
      ),
    ).rejects.toThrow(/README.md/);
  });

  it("rejects edit and write outside plan and memory", async () => {
    const hook = await makeHook();

    await expect(
      hook(event("edit", { filePath: path.join(root, "src", "index.ts") })),
    ).rejects.toThrow(/src[/\\]index.ts/);
    await expect(
      hook(event("write", { filePath: "README.md" })),
    ).rejects.toThrow(/README.md/);
  });
});

describe("write gate backlog exemption", () => {
  const backlogAbsolute = (): string =>
    path.join(root, "docs", "backlog.md");

  it.each([
    PLAN_DISCUSSION_STATUS,
    PLAN_REVIEWING_STATUS,
    PLAN_APPROVED_STATUS,
  ])("allows writing the workspace backlog while %s", async (status) => {
    await writePlan(status);
    const hook = await makeHook();

    await expect(
      hook(event("write", { filePath: backlogAbsolute() })),
    ).resolves.toBeUndefined();
    await expect(
      hook(event("edit", { filePath: "docs/backlog.md" })),
    ).resolves.toBeUndefined();
    await expect(
      hook(
        event("patch", {
          patchText: [
            "*** Begin Patch",
            "*** Update File: docs/backlog.md",
            "@@",
            "-old",
            "+new",
            "*** End Patch",
          ].join("\n"),
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it("rejects backlog paths outside the workspace root docs directory", async () => {
    const hook = await makeHook();

    await expect(
      hook(event("write", { filePath: path.join(root, "notes", "docs", "backlog.md") })),
    ).rejects.toThrow(/notes[/\\]docs[/\\]backlog\.md/);
    await expect(
      hook(event("write", { filePath: path.join(root, "backlog.md") })),
    ).rejects.toThrow(/backlog\.md/);
  });

  it("still rejects a workspace path next to the backlog", async () => {
    const hook = await makeHook();

    await expect(
      hook(event("write", { filePath: path.join(root, "docs", "guide.md") })),
    ).rejects.toThrow(/docs[/\\]guide\.md/);
  });

  it("lists docs/backlog.md among writable paths in the rejection", async () => {
    const hook = await makeHook();

    await expect(
      hook(event("write", { filePath: path.join(root, "README.md") })),
    ).rejects.toThrow(/plan and memory and `docs\/backlog\.md`/);
  });
});

describe("write gate patch paths", () => {
  it("collects every file named by a patch, including move destinations", () => {
    const patch = [
      "*** Begin Patch",
      "*** Update File: docs/plan/demo.md",
      "*** Move to: docs/plan/renamed.md",
      "@@",
      "-old",
      "+new",
      "*** Add File: docs/guide.md",
      "+hello",
      "*** Delete File: src/old.ts",
      "*** End Patch",
    ].join("\n");

    expect(writeTargetPaths("patch", { patchText: patch })).toEqual([
      "docs/plan/demo.md",
      "docs/plan/renamed.md",
      "docs/guide.md",
      "src/old.ts",
    ]);
  });

  it("does not mistake added content lines for hunk headers", () => {
    const patch = [
      "*** Begin Patch",
      "*** Add File: docs/guide.md",
      "+*** Add File: docs/ignored.md",
      "*** End Patch",
    ].join("\n");

    expect(writeTargetPaths("patch", { patchText: patch })).toEqual([
      "docs/guide.md",
    ]);
  });

  it("rejects a multi-file patch when any target is outside plan and memory", async () => {
    const hook = await makeHook();
    const patch = [
      "*** Begin Patch",
      `*** Update File: ${planAbsolute}`,
      "@@",
      "-old",
      "+new",
      "*** Add File: docs/guide.md",
      "+hello",
      "*** End Patch",
    ].join("\n");

    await expect(
      hook(event("patch", { patchText: patch })),
    ).rejects.toThrow(/docs[/\\]guide.md/);
  });

  it("allows a patch that touches only the task's plan and memory", async () => {
    const hook = await makeHook();
    const patch = [
      "*** Begin Patch",
      `*** Update File: ${planAbsolute}`,
      "@@",
      "-old",
      "+new",
      `*** Add File: ${memoryAbsolute}`,
      "+memory",
      "*** End Patch",
    ].join("\n");

    await expect(
      hook(event("patch", { patchText: patch })),
    ).resolves.toBeUndefined();
  });
});

describe("write gate session and read failures", () => {
  it("does not gate a subagent session that has no marker of its own", async () => {
    const hook = await makeHook({ parentID: MAIN_SESSION });

    await expect(
      hook(
        event("write", { filePath: path.join(root, "README.md") }, CHILD_SESSION),
      ),
    ).resolves.toBeUndefined();
  });

  it("allows the call when the session has no activation marker", async () => {
    const hook = await makeHook({ marker: undefined });

    await expect(
      hook(event("write", { filePath: path.join(root, "README.md") })),
    ).resolves.toBeUndefined();
  });

  it("allows the call when the plan is missing or has no readable status", async () => {
    const hook = await makeHook();
    await fs.rm(planAbsolute);
    await expect(
      hook(event("write", { filePath: path.join(root, "README.md") })),
    ).resolves.toBeUndefined();

    await fs.writeFile(planAbsolute, "# Plan with no status\n", "utf8");
    await expect(
      hook(event("write", { filePath: path.join(root, "README.md") })),
    ).resolves.toBeUndefined();
  });

  it("allows the call when the marker or the project root cannot be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const storageFailure = await makeHook({ storageFails: true });
      await expect(
        storageFailure(
          event("write", { filePath: path.join(root, "README.md") }),
        ),
      ).resolves.toBeUndefined();

      const sessionFailure = await makeHook({ sessionFails: true });
      await expect(
        sessionFailure(
          event("write", { filePath: path.join(root, "README.md") }),
        ),
      ).resolves.toBeUndefined();
    } finally {
      logged.mockRestore();
    }
  });

  it("ignores tools other than write, edit and patch", async () => {
    const hook = await makeHook();

    await expect(
      hook(event("shell", { command: "echo hi > README.md" })),
    ).resolves.toBeUndefined();
  });
});
