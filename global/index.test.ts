import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import plugin from "./index.ts";
import { SHARED_CONCLUSION_MARKER } from "./testing/fixtures.ts";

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
    expect(codeFast).toContain("F4 Size");
    expect(codeFast).toContain("code size rule appended to this prompt");
    expect(codeFast).toContain("line counts and symbol listings");
    expect(codeFast).toContain("13-14 are not checked");
    expect(codeFast).not.toContain("12-14 are not checked");
    // Fast implementation review reads requirements and judges scope by requirements, contracts, and not-doing, not the file list.
    expect(codeFast).toContain("the plan's `## Requirements`, `## Scope`, and `## External contracts`");
    expect(codeFast).toContain("no behavior outside the plan's `## Requirements` or `## External contracts`");
    expect(codeFast).toContain("no unrelated drive-by changes");
    expect(codeFast).toContain("not an unrelated drive-by change");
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
    // Criterion 12 references the shared code size rule instead of restating its thresholds.
    expect(criteria).toContain("Size and abstraction");
    expect(criteria).toContain("code size rule appended to this prompt");
    expect(criteria).not.toContain("about 400 non-blank lines");
    const sizeRule = fs.readFileSync(
      path.join(HERE, "prompts", "code-size.md"),
      "utf8",
    );
    expect(sizeRule).toContain("Code size rule");
    expect(sizeRule).toContain("about 60 lines");
    expect(sizeRule).toContain("about 400 non-blank lines");
    expect(sizeRule).toContain("only to code files");
    expect(sizeRule).toContain("responsibility blocks");
    // Scope and omission are anchored on requirements, contracts, and not-doing, not the touch-point file list.
    expect(criteria).toContain("behavior outside `## Requirements` or `## External contracts`");
    expect(criteria).toContain("`## Scope / Not doing` is touched");
    expect(criteria).toContain("unrelated drive-by changes");
    expect(criteria).toContain("not an unrelated drive-by change");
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
    // Both modes point at one appended empty-tree rule instead of restating the constant; that rule holds the literal and how to use it.
    for (const content of [codeReview, fastReview]) {
      expect(content).toContain("empty-tree rule");
    }
    const common = read("code-review-common.md");
    expect(common).toContain(
      "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    );
    expect(common).toContain("verbatim");
    // The clean-worktree branch and its inference are gone: one baseline rule for both states.
    expect(codeReview).not.toContain("Worktree is clean");
    expect(fastReview).toContain("not a commit git can resolve");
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
