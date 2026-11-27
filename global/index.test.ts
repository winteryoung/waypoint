import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import plugin, {
  StopError,
  closeTask,
  codeTask,
  handleCommandFailure,
  registerContextHook,
} from "./index.ts";

type ContextEvent = {
  sessionID: string;
  system: Array<{ type: "text"; text: string }>;
};
type ContextHook = (event: ContextEvent) => Promise<void>;

const TASK = "demo";
const PLAN = `docs/plan/${TASK}.md`;
const MEMORY = `docs/memory/${TASK}.md`;

describe("handleCommandFailure", () => {
  it("lets a StopError reach the command layer unchanged", () => {
    expect(() =>
      handleCommandFailure("plan-close", new StopError("任务已关闭。")),
    ).toThrow("任务已关闭。");
  });

  it("wraps an internal error and still throws it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() =>
        handleCommandFailure("plan-close", new Error("boom")),
      ).toThrow("内部错误：boom。已停止。");
    } finally {
      logged.mockRestore();
    }
  });
});

describe("registerContextHook", () => {
  it("stops the request when the activation marker cannot be read", async () => {
    let hook: ContextHook | undefined;
    const ctx = {
      session: {
        hook: async (_name: string, callback: ContextHook) => {
          hook = callback;
        },
      },
      storage: {
        get: async () => {
          throw new Error("storage down");
        },
      },
    } as unknown as Parameters<typeof registerContextHook>[0];

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await registerContextHook(ctx);
      expect(hook).toBeDefined();
      await expect(
        hook!({ sessionID: "ses_test", system: [] }),
      ).rejects.toThrow("无法读取工作流激活标记");
    } finally {
      logged.mockRestore();
    }
  });
});

type RegisteredCommand = {
  name: string;
  description?: string;
  execute: (input: unknown) => Promise<void>;
};

describe("plugin setup", () => {
  it("registers /code alongside the existing workflow commands", async () => {
    const commands: RegisteredCommand[] = [];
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
      session: { hook: async () => {} },
      event: { subscribe: async function* () {} },
    } as unknown as Parameters<typeof plugin.setup>[0];

    await plugin.setup(ctx);

    expect(commands.map((command) => command.name)).toEqual([
      "plan-start",
      "code",
      "plan-sediment",
      "plan-close",
    ]);
  });
});

describe("codeTask", () => {
  let root: string;

  function planText(status: string): string {
    return [
      `# 方案：${TASK}`,
      "",
      `> 记忆：\`docs/memory/${TASK}.md\``,
      `> 工作流状态：${status}`,
      "",
      "## 目标",
      "",
      "跑通编码交接。",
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

  function makeContext(
    beforePush?: (input: SyntheticInput, call: number) => void,
  ) {
    const synthetic: SyntheticInput[] = [];
    const delivery = { kind: "test-delivery" };
    const ctx = {
      session: {
        get: async () => ({ location: { directory: root } }),
        synthetic: async (input: SyntheticInput) => {
          beforePush?.(input, synthetic.length);
          synthetic.push(input);
        },
      },
      storage: {
        get: async () => undefined,
      },
    } as unknown as Parameters<typeof codeTask>[0];
    const input = {
      sessionID: "ses_test",
      prompt: { text: TASK },
      delivery,
    } as unknown as Parameters<typeof codeTask>[1];
    return { ctx, input, synthetic, delivery };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-code-"));
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, MEMORY), "# 记忆\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("advances plan review approval to coding and hands off", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("方案复核通过"));
    const { ctx, input, synthetic, delivery } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("执行中"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].description).toBe("开始编码");
    expect(synthetic[0].delivery).toBe(delivery);
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).toContain(absolute(PLAN));
    expect(synthetic[0].text).toContain(absolute(MEMORY));
  });

  it("keeps running while coding without touching the file bytes", async () => {
    const content = `\uFEFF# 方案：${TASK}\r\n\r\n> 工作流状态：执行中\r\n\r\n## 目标\r\n\r\n跑通。\r\n`;
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toHaveLength(1);
  });

  it("stops before writing or handing off when the status is too early", async () => {
    const content = planText("方案讨论");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("只有");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops after coding without touching the plan", async () => {
    const content = planText("实现复核中");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("编码阶段已经结束");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops when the plan is missing", async () => {
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("找不到 plan");
    expect(synthetic).toEqual([]);
  });

  it("stops when the status line is missing", async () => {
    const content = `# 方案：${TASK}\n\n## 目标\n\n跑通。\n`;
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic } = makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("缺少");

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("rewrites only the status value in a BOM + CRLF plan", async () => {
    const content = `\uFEFF# 方案：${TASK}\r\n\r\n> 工作流状态：方案复核通过\r\n\r\n## 目标\r\n\r\n跑通。\r\n`;
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input } = makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      content.replace("方案复核通过", "执行中"),
    );
  });

  it("recovers by rerunning when the handoff fails after the status advanced", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("方案复核通过"));
    const failing = makeContext((_input, call) => {
      if (call === 0) throw new Error("synthetic boom");
    });

    await expect(codeTask(failing.ctx, failing.input)).rejects.toThrow(
      "重跑 `/code` 即可补发",
    );
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("执行中"),
    );

    const retry = makeContext();
    await expect(codeTask(retry.ctx, retry.input)).resolves.toBeUndefined();
    expect(retry.synthetic).toHaveLength(1);
  });
});

describe("closeTask", () => {
  let root: string;

  function git(...args: string[]): string {
    return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  }

  function planText(status: string): string {
    return [
      `# 方案：${TASK}`,
      "",
      `> 记忆：\`docs/memory/${TASK}.md\``,
      `> 工作流状态：${status}`,
      "",
      "## 待决策",
      "",
      "- 无",
      "",
      "## 后续待办",
      "",
      "- 无",
      "",
    ].join("\n");
  }

  function makeContext() {
    const removed: string[] = [];
    const synthetic: Array<{ text: string; resume?: boolean }> = [];
    const ctx = {
      session: {
        get: async () => ({ location: { directory: root } }),
        synthetic: async (input: { text: string; resume?: boolean }) => {
          synthetic.push(input);
        },
      },
      storage: {
        get: async () => undefined,
        remove: async (key: string) => {
          removed.push(key);
        },
      },
    } as unknown as Parameters<typeof closeTask>[0];
    const input = {
      sessionID: "ses_test",
      prompt: { text: TASK },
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
    expect(synthetic[0].text).toContain("未找到任务文件");
    expect(synthetic[0].text).toContain("已清理激活标记");
  });

  it("closes a task whose memory is already missing", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("知识已沉淀"));
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const { ctx, input, removed, synthetic } = makeContext();

    await expect(closeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(root, PLAN))).toBe(false);
    expect(removed).toEqual(["active/ses_test"]);
    expect(synthetic[0].text).toContain("已删除");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("keeps the marker when the status gate stops", async () => {
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    fs.writeFileSync(path.join(root, MEMORY), "# 记忆\n");
    const { ctx, input, removed } = makeContext();

    await expect(closeTask(ctx, input)).rejects.toThrow("只有");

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
      expect(synthetic[0].text).toContain("未清理");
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
});
