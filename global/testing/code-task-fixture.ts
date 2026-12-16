import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { codeTask } from "../workflow/commands-code.ts";
import { TASK, PLAN, MEMORY } from "./fixtures.ts";

type SyntheticInput = {
  text: string;
  resume?: boolean;
  description?: string;
  delivery?: unknown;
};

type ContextLog = {
  synthetic: SyntheticInput[];
  compacted: Array<{ sessionID: string; delivery?: unknown }>;
  stored: Array<[string, unknown]>;
  order: string[];
  removed: string[];
};

function gitIn(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

function initRepo(root: string, setHead: (hash: string) => void): void {
  gitIn(root, "init", "-q");
  gitIn(root, "config", "user.name", "Waypoint Test");
  gitIn(root, "config", "user.email", "waypoint@example.com");
  gitIn(root, "commit", "--allow-empty", "-q", "-m", "init");
  setHead(gitIn(root, "rev-parse", "HEAD").trim());
}

function planTextFor(headCommit: string, status: string): string {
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
    "## Open decisions",
    "",
    "- None",
    "",
  ].join("\n");
}

function createLog(): ContextLog {
  return { synthetic: [], compacted: [], stored: [], order: [], removed: [] };
}

function makeSession(
  root: string,
  beforePush: ((input: SyntheticInput, call: number) => void) | undefined,
  log: ContextLog,
) {
  return {
    get: async () => ({ location: { directory: root } }),
    context: async () => [{ type: "user" }],
    compact: async (input: { sessionID: string; delivery?: unknown }) => {
      log.order.push("compact");
      log.compacted.push(input);
    },
    synthetic: async (input: SyntheticInput) => {
      log.order.push("synthetic");
      beforePush?.(input, log.synthetic.length);
      log.synthetic.push(input);
    },
  };
}

function makeStorage(active: unknown, log: ContextLog) {
  return {
    get: async () => active,
    set: async (key: string, value: unknown) => {
      log.order.push("set");
      log.stored.push([key, value]);
    },
    remove: async (key: string) => {
      log.removed.push(key);
    },
  };
}

function defaultActive(root: string) {
  return {
    task: TASK,
    plan: path.join(root, PLAN),
    memory: path.join(root, MEMORY),
  };
}

function makeContextFor(
  root: string,
  beforePush?: (input: SyntheticInput, call: number) => void,
  options: { active?: unknown; prompt?: string } = {},
) {
  const log = createLog();
  const active = Object.hasOwn(options, "active")
    ? options.active
    : defaultActive(root);
  const ctx = {
    session: makeSession(root, beforePush, log),
    storage: makeStorage(active, log),
  } as unknown as Parameters<typeof codeTask>[0];
  const input = {
    sessionID: "ses_test",
    prompt: { text: options.prompt ?? "" },
    delivery: { kind: "test-delivery" },
  } as unknown as Parameters<typeof codeTask>[1];
  return { ctx, input, ...log };
}

/** Shared filesystem and context fixture for the split `/code` command tests. */
export function createCodeTaskFixture() {
  let root = "";
  let headCommit = "";

  function setup(): void {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "waypoint-code-"));
    fs.mkdirSync(path.join(root, "docs", "plan"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs", "memory"), { recursive: true });
    fs.writeFileSync(path.join(root, MEMORY), "# Memory\n");
    initRepo(root, (hash) => {
      headCommit = hash;
    });
  }

  return {
    get root() {
      return root;
    },
    get headCommit() {
      return headCommit;
    },
    git: (...args: string[]) => gitIn(root, ...args),
    planText: (status: string) => planTextFor(headCommit, status),
    absolute: (relative: string) => path.join(root, ...relative.split("/")),
    makeContext: (
      beforePush?: (input: SyntheticInput, call: number) => void,
      options: { active?: unknown; prompt?: string } = {},
    ) => makeContextFor(root, beforePush, options),
    setup,
    cleanup: () => {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
