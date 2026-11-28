import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readFileHook = vi.hoisted(() => ({
  beforeRead: undefined as ((file: string) => void) | undefined,
}));

// 只为了在两次读取 plan 之间模拟并发改状态；其余调用原样透传。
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
  handleCommandFailure,
  planReviewTask,
  registerCompactionHook,
  registerContextHook,
  sedimentTask,
  startMarkerCleanupWatch,
} from "./index.ts";
import {
  CODING_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
  SEDIMENT_STATUS,
} from "./status.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

type ContextEvent = {
  sessionID: string;
  system: Array<{ type: "text"; text: string }>;
  tools: Record<string, { description: string; input: unknown }>;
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
  function event(sessionID: string): ContextEvent {
    return {
      sessionID,
      system: [],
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
    } = {},
  ): Promise<{ hook: ContextHook; markers: Record<string, unknown> }> {
    let hook: ContextHook | undefined;
    const markers = options.markers ?? {};
    const ctx = {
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
        "无法读取工作流激活标记",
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
    expect(context.system[0].text).toContain("# plan 的约定");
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
    expect(context.system[0].text).toContain("# plan 的约定");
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
      `# 方案：${TASK}`,
      "",
      `> 记忆：\`docs/memory/${TASK}.md\``,
      `> 工作流状态：${status}`,
      "",
      "## 目标",
      "",
      "省下交接后的重复读取。",
      "",
      "## 待决策",
      "",
      "- 是否保留子代理。",
      "",
      "## 对外契约",
      "",
      "不在摘要里。",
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
    options: {
      marker?: unknown;
      active?: unknown;
      markerReadFails?: boolean;
    } = {},
  ) {
    let hook: CompactionHook | undefined;
    const removed: string[] = [];
    const ctx = {
      session: {
        hook: async (name: string, callback: CompactionHook) => {
          if (name === "compaction") hook = callback;
        },
        get: async () => ({ location: { directory: root } }),
      },
      storage: {
        get: async (key: string) => {
          if (key.startsWith("active/")) {
            return Object.hasOwn(options, "active")
              ? options.active
              : activeMarker();
          }
          if (options.markerReadFails) throw new Error("storage down");
          return options.marker;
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
    fs.writeFileSync(absolute(PLAN), planText("执行中"));
    fs.writeFileSync(absolute(MEMORY), "# 记忆\n");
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
    expect(summary).toContain("执行中");
    expect(summary).toContain(absolute(PLAN));
    expect(summary).toContain(absolute(MEMORY));
    expect(summary).toContain("省下交接后的重复读取。");
    expect(summary).not.toContain("是否保留子代理。");
    expect(summary).not.toContain("不在摘要里。");
    expect(removed).toEqual(["compaction/ses_test"]);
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

function makeSetupContext(
  commands: RegisteredCommand[],
  tools: RegisteredTool[] = [],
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
    expect(summary("plan-review-fast.md")).toBe("方案快复核");
    expect(summary("code-review-fast.md")).toBe("实现快复核");
  });

  it("moves status and reporting into the matching common file", () => {
    function prompt(file: string): string {
      return fs.readFileSync(path.join(HERE, "prompts", file), "utf8");
    }

    const planCommon = prompt("plan-review-common.md");
    const codeCommon = prompt("code-review-common.md");
    const planReview = `${prompt("plan-review.md")}\n\n${planCommon}`;
    const codeReview = `${prompt("code-review.md")}\n\n${codeCommon}`;

    // 完整版读起来必须仍然完整：状态、上报与 git 禁令由追加段补齐，且不引用「common」。
    for (const content of [planReview, codeReview]) {
      expect(content).toContain("waypoint_message");
      expect(content).toContain("不要手改状态行");
      expect(content).toContain("git add");
      expect(content).not.toContain("common");
    }
    // 两份 common 各管本模式的状态与 topic，不混用。
    expect(planCommon).toContain("方案复核中");
    expect(planCommon).toContain("方案复核通过");
    expect(planCommon).toContain("plan-review.result");
    expect(planCommon).not.toContain("code-review.result");
    expect(planCommon).not.toContain("实现复核中");
    expect(codeCommon).toContain("实现复核中");
    expect(codeCommon).toContain("实现复核通过");
    expect(codeCommon).toContain("code-review.result");
    expect(codeCommon).not.toContain("plan-review.result");
    expect(codeCommon).not.toContain("方案复核中");
    // 报告格式与判据留在各提示词，common 不复制。
    for (const content of [planCommon, codeCommon]) {
      expect(content).not.toContain("## 输出");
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
      expect(content).toContain("对应完整判据");
      expect(content).toContain("不启子代理");
      expect(content).toContain("单轮");
      expect(content).toContain("不写复核记录");
      expect(content).toContain("不列普通建议");
      // 不复制完整版协议与判据正文。
      expect(content).not.toContain("起一个只读子代理");
      expect(content).not.toContain("## 复核协议");
      expect(content).not.toContain("内存与资源");
      expect(content).not.toContain("魔法常量");
      // common 由插件内联，提示词不再引用一个模型看不到的文件。
      expect(content).not.toContain("common");
    }

    expect(planFast).toContain("禁止事实核验");
    expect(planFast).toContain("不读实现源码");
    expect(planFast).toContain("运行命令、测试或搜索");
    expect(planFast).toContain("AGENTS.md");

    expect(codeFast).toContain("禁止事实核验");
    expect(codeFast).toContain("不读未改动的实现源码");
    expect(codeFast).toContain("追调用链");
    expect(codeFast).toContain("全仓搜索");
    expect(codeFast).toContain("只跑与改动直接相关的测试");
    expect(codeFast).toContain("不跑全量");
    expect(codeFast).toContain("升级完整复核");
  });

  it("lists every blocker in both review prompts and drops the old vocabulary", () => {
    const reviews = Object.fromEntries(
      [
        ["plan-review.md", "plan-review-common.md"],
        ["code-review.md", "code-review-common.md"],
      ].map(([file, common]) => [
        file,
        `${fs.readFileSync(path.join(HERE, "prompts", file), "utf8")}\n\n${fs.readFileSync(
          path.join(HERE, "prompts", common),
          "utf8",
        )}`,
      ]),
    );

    for (const content of Object.values(reviews)) {
      expect(content).not.toContain("最多 5 条");
      expect(content).toContain("列全");
      expect(content).not.toContain("决策是否成立");
      expect(content).toContain("全仓只读检索");
      expect(content).toContain("还有没有别处");
      expect(content).toContain("一次修全");
      expect(content).toContain("waypoint_message");
      expect(content).toContain("不要手改状态行");
      expect(content).toContain("不调用工具");
    }
    expect(reviews["plan-review.md"]).toMatch(/^### 交付前自检$/m);

    const criteria = reviews["code-review.md"].split("## 实现复核判据")[1]
      .split("## 输出")[0];
    expect(criteria.match(/^\d+\. /gm)).toHaveLength(14);
    for (const dimension of [
      "正确性与边界",
      "并发与状态",
      "内存与资源",
      "安全",
      "平台与编码兼容",
      "与既有模式一致",
      "测试充分性",
      "规模与抽象",
      "可读性",
      "魔法常量",
    ]) {
      expect(criteria).toContain(dimension);
    }
    // 判据 12 的文件级阈值：只约束代码文件，文档与模板不卡。
    expect(criteria).toContain("非空行约 400 行");
    expect(criteria).toContain("只针对代码文件");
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

    expect(planReview).toContain("plan 与 memory 是复核对象，每轮整读");
    expect(planReview).toContain("落点表点名");
    expect(planReview).toContain("300 行");
    expect(planReview).toContain("按符号取行区间");
    expect(planReview).toContain("同一文件跨轮不重复整读");
    expect(planReview).toContain("本轮修复涉及的文件");
    expect(planReview).toContain("已复核范围");

    expect(codeReview).toContain("从 diff 出发");
    expect(codeReview).toContain("300 行");
    expect(codeReview).toContain("按符号取行区间");
    expect(codeReview).toContain("同一文件跨轮不重复整读");
    // 复核记录的字段只在 plan-review.md 定义一次，这里只引用。
    expect(codeReview).toContain("`plan-review.md` 定义");
    expect(codeReview).not.toContain("轮次：第几轮复核");
  });

  it("has both reviews record human decisions in the plan", () => {
    for (const file of ["plan-review.md", "code-review.md"]) {
      const content = fs.readFileSync(
        path.join(HERE, "prompts", file),
        "utf8",
      );

      expect(content).toContain("`## 待决策`");
      expect(content).toContain("不要只在会话里列");
      expect(content).toContain("无阻塞项为");
      expect(content).toContain("按影响排序");
      expect(content).toContain("不受上限限制");
    }
  });
});

describe("startTask", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-start-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("passes the delivery through and never compacts", async () => {
    const commands: RegisteredCommand[] = [];
    const synthetic: Array<{ text: string; delivery?: unknown }> = [];
    const compacted: unknown[] = [];
    const stored: Array<[string, unknown]> = [];
    const delivery = { kind: "test-delivery" };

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
      tool: { transform: async () => {} },
      session: {
        hook: async () => {},
        get: async () => ({ location: { directory: root } }),
        synthetic: async (input: { text: string; delivery?: unknown }) => {
          synthetic.push(input);
        },
        compact: async (input: unknown) => {
          compacted.push(input);
        },
      },
      storage: {
        get: async () => undefined,
        set: async (key: string, value: unknown) => {
          stored.push([key, value]);
        },
        remove: async () => {},
      },
      event: { subscribe: async function* () {} },
    } as unknown as Parameters<typeof plugin.setup>[0];

    await plugin.setup(ctx);
    const start = commands.find((command) => command.name === "plan-start");
    if (start === undefined) throw new Error("/plan-start was not registered");

    await start.execute({ sessionID: "ses_test", prompt: { text: TASK }, delivery });

    expect(compacted).toEqual([]);
    expect(stored.map(([key]) => key)).toEqual(["active/ses_test"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe(delivery);
    expect(fs.existsSync(path.join(root, PLAN))).toBe(true);
    expect(fs.existsSync(path.join(root, MEMORY))).toBe(true);
  });
});

describe("sediment prompt", () => {
  const content = fs.readFileSync(
    path.join(HERE, "prompts", "plan-sediment.md"),
    "utf8",
  );

  it("confirms todos and candidates one at a time before moving on", () => {
    expect(content).toContain("一次只摆一条");
    expect(content).toContain("得到用户的明确答复后再进下一条");
    expect(content).toContain("停在这一条继续确认");
    expect(content).toContain("全部条目确认后统一落盘");
    expect(content).toContain("一条一条摆给用户");
    expect(content).toContain("全部候选确认后统一写入");
    expect(content).toContain("算作对整份候选清单的明确回答");
    expect(content).not.toContain("用户确认清单后由流程落盘");
    // 模板路径由插件在交接前填充，提示词里不能写死源码仓库路径。
    expect(content).toContain("<template>");
    expect(content).not.toContain("global/templates");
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
    fs.writeFileSync(path.join(root, MEMORY), "# 记忆\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("advances plan review approval to coding and hands off", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("方案复核通过"));
    const { ctx, input, synthetic, compacted, stored, order, removed } =
      makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("执行中"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].description).toBe("开始编码");
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).toContain(absolute(PLAN));
    expect(synthetic[0].text).toContain(absolute(MEMORY));
    expect(synthetic[0].text).not.toContain("waypoint_message");
    expect(compacted).toEqual([{ sessionID: "ses_test", delivery: "queue" }]);
    expect(stored).toHaveLength(1);
    expect(stored[0][0]).toBe("compaction/ses_test");
    expect(stored[0][1]).toMatchObject({ task: TASK, command: "code" });
    // 标记 → 压缩 → 交接，顺序不能换。
    expect(order).toEqual(["set", "compact", "synthetic"]);
    // 非 fast 的 `/code` 先清掉上一次可能留下的自动快复核标记。
    expect(removed).toEqual(["auto-fast/ses_test"]);
  });

  it("still hands off when the compaction cannot be queued", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("方案复核通过"));
    const { ctx, input, synthetic } = makeContext();
    const removed: string[] = [];
    const harness = ctx as unknown as {
      session: { compact: () => Promise<void> };
      storage: { remove: (key: string) => Promise<void> };
    };
    harness.session.compact = async () => {
      throw new Error("compact boom");
    };
    harness.storage.remove = async (key: string) => {
      removed.push(key);
    };

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(codeTask(ctx, input)).resolves.toBeUndefined();
    } finally {
      logged.mockRestore();
    }

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe("queue");
    expect(removed).toEqual(["auto-fast/ses_test", "compaction/ses_test"]);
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
    expect(failing.removed).toContain("compaction/ses_test");
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("执行中"),
    );

    const retry = makeContext();
    await expect(codeTask(retry.ctx, retry.input)).resolves.toBeUndefined();
    expect(retry.synthetic).toHaveLength(1);
  });

  it("rejects a task argument and points to /plan-start", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic } = makeContext(undefined, { prompt: TASK });

    await expect(codeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
  });

  it("points to /plan-start when no task is active", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic } = makeContext(undefined, { active: null });

    await expect(codeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
  });

  it("accepts --auto-review before or after other whitespace", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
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
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-review --auto-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("waypoint_message");
  });

  it("writes the auto-fast marker before handoff and implies auto review", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic, stored, order } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual([
      "auto-fast/ses_test",
      "compaction/ses_test",
    ]);
    expect(stored[0][1]).toEqual({ task: TASK });
    // 先写快复核标记，再写压缩标记并交接。
    expect(order).toEqual(["set", "set", "compact", "synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("auto-review.result");
    expect(synthetic[0].text).toContain("waypoint_message");
  });

  it("rejects --auto-review with --auto-fast-review", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic, stored } = makeContext(undefined, {
      prompt: "--auto-review --auto-fast-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("不能同时使用");
    expect(stored).toEqual([]);
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("执行中"),
    );
  });

  it("stops before handoff when the auto-fast marker cannot be written", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });
    const harness = ctx as unknown as {
      storage: { set: (key: string, value: unknown) => Promise<void> };
    };
    harness.storage.set = async (key: string) => {
      if (key === "auto-fast/ses_test") throw new Error("storage down");
    };

    await expect(codeTask(ctx, input)).rejects.toThrow("自动快复核标记");

    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(
      planText("执行中"),
    );
  });

  it("clears the auto-fast marker when the coding gate rejects the status", async () => {
    const content = planText("方案讨论");
    fs.writeFileSync(path.join(root, PLAN), content);
    const { ctx, input, synthetic, removed, stored } = makeContext(undefined, {
      prompt: "--auto-fast-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("只有");

    expect(stored.map(([key]) => key)).toEqual(["auto-fast/ses_test"]);
    expect(removed).toEqual(["auto-fast/ses_test", "auto-fast/ses_test"]);
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(root, PLAN), "utf8")).toBe(content);
  });

  it("rejects an unknown -- flag", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-fix",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("未知参数");
    expect(synthetic).toEqual([]);
  });

  it("rejects extra text after --auto-review", async () => {
    fs.writeFileSync(path.join(root, PLAN), planText("执行中"));
    const { ctx, input, synthetic } = makeContext(undefined, {
      prompt: "--auto-review extra",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("不接受任务参数");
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
}) {
  describe(config.label, () => {
    let root: string;
    let planPath: string;

    function planText(status: string): string {
      return [
        `# 方案：${TASK}`,
        "",
        `> 记忆：\`docs/memory/${TASK}.md\``,
        `> 工作流状态：${status}`,
        "",
        "## 目标",
        "",
        "跑通复核交接。",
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
      fs.writeFileSync(path.join(root, MEMORY), "# 记忆\n");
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
      expect(compacted).toEqual([
        { sessionID: "ses_test", delivery: "queue" },
      ]);
      expect(order).toEqual(["compact", "synthetic"]);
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
      expect(text).not.toContain("才只把值改成");
      expect(text).toContain("不要手改状态行");
      expect(text).toContain("git add");
      expect(text).toContain("起一个只读子代理");
    });

    it("uses the fast prompt and its common on --fast", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      const { ctx, input, synthetic } = makeContext(undefined, {
        prompt: " --fast ",
      });

      await expect(config.run(ctx, input)).resolves.toBeUndefined();

      expect(fs.readFileSync(planPath, "utf8")).toBe(
        planText(config.reviewing),
      );
      expect(synthetic).toHaveLength(1);
      expect(synthetic[0].description).toBe(config.fastSummary);
      const text = synthetic[0].text;
      expect(text).toContain(config.fastMarker);
      expect(text).toContain("对应完整判据");
      expect(text).toContain(config.topic);
      expect(text).toContain("不要手改状态行");
      expect(text).not.toContain("起一个只读子代理");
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
        "未知参数",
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
      const content = `\uFEFF# 方案：${TASK}\r\n\r\n> 工作流状态：${config.reviewing}\r\n\r\n## 目标\r\n\r\n跑通。\r\n`;
      fs.writeFileSync(planPath, content);
      const { ctx, input, synthetic } = makeContext();

      await expect(config.run(ctx, input)).resolves.toBeUndefined();

      expect(fs.readFileSync(planPath, "utf8")).toBe(content);
      expect(synthetic).toHaveLength(1);
    });

    it("stops before writing or handing off when the gate rejects the status", async () => {
      const content = planText("完成");
      fs.writeFileSync(planPath, content);
      const { ctx, input, synthetic } = makeContext();

      await expect(config.run(ctx, input)).rejects.toThrow("完成");

      expect(fs.readFileSync(planPath, "utf8")).toBe(content);
      expect(synthetic).toEqual([]);
    });

    it("stops when the status changes between the two reads", async () => {
      fs.writeFileSync(planPath, planText(config.advanceFrom));
      let planReads = 0;
      readFileHook.beforeRead = (file) => {
        if (path.resolve(file) !== path.resolve(planPath)) return;
        planReads += 1;
        // 第二次读取前把状态改掉，模拟人或另一个会话并发推进。
        if (planReads === 2) {
          fs.writeFileSync(planPath, planText("知识已沉淀"));
        }
      };

      try {
        const { ctx, input, synthetic } = makeContext();

        const error = await config.run(ctx, input).catch((reason) => reason);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain("状态在读取后发生了变化");
        expect((error as Error).message).toContain(
          `重跑 \`/${config.command}\``,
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
        `重跑 \`/${config.command}\` 即可补发`,
      );
      expect(failing.removed).toContain("compaction/ses_test");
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
  summary: "方案复核",
  fastSummary: "方案快复核",
  fastMarker: "F1 目标/范围",
  run: planReviewTask,
  advanceFrom: PLAN_DISCUSSION_STATUS,
  reviewing: PLAN_REVIEWING_STATUS,
  promptReviewing: PLAN_REVIEWING_STATUS,
  promptPassed: PLAN_APPROVED_STATUS,
});

describeReviewCommand({
  label: "codeReviewTask",
  command: "code-review",
  topic: "code-review.result",
  summary: "实现复核",
  fastSummary: "实现快复核",
  fastMarker: "F1 范围/契约",
  run: codeReviewTask,
  advanceFrom: CODING_STATUS,
  reviewing: IMPLEMENTATION_REVIEWING_STATUS,
  promptReviewing: IMPLEMENTATION_REVIEWING_STATUS,
  promptPassed: SEDIMENT_STATUS,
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
      `# 方案：${task}`,
      "",
      `> 记忆：\`docs/memory/${task}.md\``,
      `> 工作流状态：${status}`,
      "",
      "## 目标",
      "",
      "跑通自动复核。",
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
      childActive?: unknown;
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
      },
      session: {
        get: async ({ sessionID }: { sessionID: string }) => {
          if (options.callerGetFails && sessionID === "ses_child") {
            throw new Error("session get boom");
          }
          const session = sessions[sessionID];
          if (session === undefined) throw new Error("session not found");
          return session;
        },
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
          if (key === "active/ses_child") {
            return Object.hasOwn(options, "childActive")
              ? options.childActive
              : undefined;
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
    fs.writeFileSync(path.join(root, MEMORY), "# 记忆\n");
    fs.writeFileSync(planPath, planText("执行中"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("rejects an unknown topic", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute({ topic: "unknown.result" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("未知 topic");
  });

  it("rejects an unknown to target", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        { topic: "auto-review.result", to: "other" },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("未知的 to");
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

    expect(result.content).toContain("父会话");
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].sessionID).toBe("ses_parent");
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain("ses_child");
    expect(synthetic[0].text).toContain("note");
    expect(synthetic[0].text).toContain('"value": 1');
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("执行中"));
  });

  it("rejects forwarding when the caller has no parent", async () => {
    const { tool } = await makeHarness({ parentID: null });

    await expect(
      tool.execute({ topic: "note", to: "parent" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("没有父会话");
  });

  it("rejects forwarding when the parent injection fails", async () => {
    const { tool } = await makeHarness({ syntheticFails: true });

    await expect(
      tool.execute({ topic: "note", to: "parent" }, { sessionID: "ses_child" }),
    ).rejects.toThrow("转发给父会话失败");
  });

  it("dispatches when to is explicitly plugin", async () => {
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "fail", task: TASK },
        to: "plugin",
      },
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("执行中"));
  });

  it("rejects an auto-review report when session.get fails", async () => {
    const { tool } = await makeHarness({ callerGetFails: true });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("session.get");
  });

  it("rejects an auto-review report when the parent has no active task", async () => {
    const { tool } = await makeHarness({ active: null });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("/plan-start");
  });

  it("rejects an unparseable activation marker", async () => {
    const { tool } = await makeHarness({ active: { task: TASK } });

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("不可解析");
  });

  it("rejects a report whose task does not match the active task", async () => {
    const { tool } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: "other" },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("不一致");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("执行中"));
  });

  it("accepts a fail report without changing the plan", async () => {
    const { tool, synthetic } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "fail", task: TASK },
      },
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("执行中"));
  });

  it("advances to implementation review on ok through the existing gate", async () => {
    const { tool, synthetic, compacted, order } = await makeHarness();

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("实现复核");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("实现复核中"));
    expect(compacted).toEqual([
      { sessionID: "ses_parent", delivery: "queue" },
    ]);
    expect(order).toEqual(["compact", "synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].sessionID).toBe("ses_parent");
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).toContain("实现复核");
  });

  it("uses the fast review prompt when the auto-fast marker matches", async () => {
    const { tool, synthetic, removed } = await makeHarness({
      autoFast: { task: TASK },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("实现复核");
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("实现快复核");
    expect(synthetic[0].text).toContain("F1 范围/契约");
    expect(synthetic[0].text).toContain("code-review.result");
    expect(synthetic[0].text).toContain("不要手改状态行");
    expect(synthetic[0].text).not.toContain("起一个只读子代理");
    expect(removed).toEqual(["auto-fast/ses_parent"]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("实现复核中"));
  });

  it("falls back to the full prompt and clears a mismatched auto-fast marker", async () => {
    const { tool, synthetic, removed } = await makeHarness({
      autoFast: { task: "other" },
    });

    const result = await tool.execute(
      {
        topic: "auto-review.result",
        payload: { status: "ok", task: TASK },
      },
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("实现复核");
    expect(synthetic[0].text).toContain("起一个只读子代理");
    expect(synthetic[0].text).not.toContain("F1 范围/契约");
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
        { sessionID: "ses_child" },
      );
    } finally {
      logged.mockRestore();
    }

    expect(synthetic[0].text).toContain("起一个只读子代理");
    expect(synthetic[0].text).not.toContain("F1 范围/契约");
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
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("fail");
    expect(synthetic).toEqual([]);
    expect(removed).toEqual(["auto-fast/ses_parent"]);
  });

  it("stops on ok when the existing gate rejects the status", async () => {
    fs.writeFileSync(planPath, planText("方案复核通过"));
    const { tool, synthetic } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_child" },
      ),
    ).rejects.toThrow("自动复核推进失败");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("方案复核通过"));
    expect(synthetic).toEqual([]);
  });

  it("injects again on a repeated ok without deduplicating", async () => {
    fs.writeFileSync(planPath, planText("实现复核中"));
    const { tool, synthetic } = await makeHarness();

    await expect(
      tool.execute(
        {
          topic: "auto-review.result",
          payload: { status: "ok", task: TASK },
        },
        { sessionID: "ses_child" },
      ),
    ).resolves.toHaveProperty("content");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("实现复核中"));
    expect(synthetic).toHaveLength(1);
  });

  it("pins the task it validated when the active marker changes", async () => {
    const other = "other";
    const otherPlan = path.join(root, "docs", "plan", `${other}.md`);
    const otherMemory = path.join(root, "docs", "memory", `${other}.md`);
    fs.writeFileSync(otherPlan, planTextFor(other, "执行中"));
    fs.writeFileSync(otherMemory, "# 记忆\n");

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
      { sessionID: "ses_child" },
    );

    expect(result.content).toContain("实现复核");
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("实现复核中"));
    expect(fs.readFileSync(otherPlan, "utf8")).toBe(
      planTextFor(other, "执行中"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).not.toContain(other);
  });

  it("writes 方案复核通过 on a plan-review pass", async () => {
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

  it("writes 实现复核通过 on a code-review pass", async () => {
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

    expect(result.content).toContain("无需重复写入");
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
    ).rejects.toThrow("空串");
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
    ).rejects.toThrow("不一致");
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
        fs.writeFileSync(planPath, planText("知识已沉淀"));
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
      expect((error as Error).message).toContain("状态在读取后发生了变化");
      expect((error as Error).message).toContain("重跑 `/plan-review`");
      expect(fs.readFileSync(planPath, "utf8")).toBe(planText("知识已沉淀"));
    } finally {
      readFileHook.beforeRead = undefined;
    }
  });

  it("leaves the plan unchanged when the tool is not called", () => {
    expect(fs.readFileSync(planPath, "utf8")).toBe(planText("执行中"));
  });
});

describe("sedimentTask", () => {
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
      "跑通沉淀交接。",
      "",
    ].join("\n");
  }

  function makeContext(options: { active?: unknown; prompt?: string } = {}) {
    const synthetic: Array<{
      text: string;
      resume?: boolean;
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
    fs.writeFileSync(path.join(root, MEMORY), "# 记忆\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("rejects a task argument and points to /plan-start", async () => {
    const planPath = path.join(root, PLAN);
    const before = planText("实现复核通过");
    fs.writeFileSync(planPath, before);
    const { ctx, input, synthetic } = makeContext({ prompt: TASK });

    await expect(sedimentTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(planPath, "utf8")).toBe(before);
  });

  it("compacts the session before handing the sediment checklist over", async () => {
    const planPath = path.join(root, PLAN);
    const content = planText("实现复核通过");
    fs.writeFileSync(planPath, content);
    const { ctx, input, synthetic, compacted, order } = makeContext();

    await expect(sedimentTask(ctx, input)).resolves.toBeUndefined();

    expect(compacted).toEqual([{ sessionID: "ses_test", delivery: "queue" }]);
    expect(order).toEqual(["compact", "synthetic"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].delivery).toBe("queue");
    // 模板路径必须是安装目录的绝对路径，不能是源码仓库的 `global/templates`。
    expect(synthetic[0].text).toContain(
      path.join(HERE, "templates", "plan.md"),
    );
    expect(synthetic[0].text).not.toContain("global/templates");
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
      expect(synthetic[0].text).toContain("只会在会话删除时");
      expect(synthetic[0].text).not.toContain("下次请求");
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
