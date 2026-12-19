import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeTask } from "./commands-code.ts";
import { TASK, PLAN, MEMORY, readPromptText } from "../testing/fixtures.ts";
import { createCodeTaskFixture } from "../testing/code-task-fixture.ts";

describe("codeTask", () => {
  const fixture = createCodeTaskFixture();

  beforeEach(() => {
    fixture.setup();
  });

  afterEach(() => {
    fixture.cleanup();
  });

  it("advances plan review approval to coding and hands off", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Plan approved"));
    const { ctx, input, synthetic, compacted, stored, order, removed } =
      fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].resume).toBe(true);
    expect(synthetic[0].description).toBe("Start coding");
    expect(synthetic[0].delivery).toBe("queue");
    expect(synthetic[0].text).toContain(TASK);
    expect(synthetic[0].text).toContain(fixture.absolute(PLAN));
    expect(synthetic[0].text).toContain(fixture.absolute(MEMORY));
    expect(synthetic[0].text).toContain("waypoint_message");
    expect(synthetic[0].text).toContain("auto-review.result");
    expect(synthetic[0].text).not.toContain("subagent");
    expect(synthetic[0].text).toContain(readPromptText("code-size.md").trim());
    expect(synthetic[0].text).toContain("Code size rule");
    expect(synthetic[0].text).toContain("60 lines");
    expect(synthetic[0].text).toContain("400 non-blank lines");
    expect(synthetic[0].text).toContain("responsibility blocks");
    expect(synthetic[0].text).toContain("local variables");
    // `Plan approved` already compacted before the review handoff, so `/code` keeps the session.
    expect(compacted).toEqual([]);
    expect(stored).toEqual([["auto-review/ses_test", { task: TASK }]]);
    expect(order).toEqual(["set", "synthetic"]);
    // A new `/code` first clears any auto review marker left by the previous run.
    expect(removed).toEqual(["auto-review/ses_test"]);
  });

  it("hands off without compacting even when compaction would fail", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Plan approved"));
    const { ctx, input, synthetic, compacted, removed } = fixture.makeContext();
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
    expect(removed).toEqual(["auto-review/ses_test"]);
  });

  it("still hands off from Discussing when compaction fails", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Discussing"));
    const { ctx, input, synthetic, compacted, removed } = fixture.makeContext(
      undefined,
      { prompt: "--skip-plan-review" },
    );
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
    // A failed compaction must not leave the marker behind for the next compaction.
    expect(removed).toContain("compaction/ses_test");
  });

  it("still hands off from Discussing when the session has no messages", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Discussing"));
    const { ctx, input, synthetic, compacted } = fixture.makeContext(undefined, {
      prompt: "--skip-plan-review",
    });
    const harness = ctx as unknown as {
      session: { context: () => Promise<unknown[]> };
    };
    harness.session.context = async () => [];

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].delivery).toBe("queue");
    expect(compacted).toEqual([]);
  });

  it("keeps running while coding without touching the file bytes", async () => {
    const content = `\uFEFF# Plan: ${TASK}\r\n\r\n> Workflow status: Implementing\r\n> Review baseline: ${fixture.headCommit}\r\n\r\n## Open decisions\r\n\r\n- None\r\n\r\n## Goal\r\n\r\nWorks.\r\n`;
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic, compacted } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toHaveLength(1);
    // Rerunning in `Implementing` continues the same implementation session.
    expect(compacted).toEqual([]);
  });

  it("keeps a baseline that resolves to a commit and only advances the status", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Plan approved"));
    const { ctx, input } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );
  });

  it("rewrites an unresolvable baseline to HEAD before advancing", async () => {
    const content = fixture.planText("Plan approved").replace(
      fixture.headCommit,
      "unavailable",
    );
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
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
      "## Open decisions",
      "",
      "- None",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    const expected = content.replace(
      "> Workflow status: Plan approved",
      `> Workflow status: Implementing\n> Review baseline: ${fixture.headCommit}`,
    );
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(expected);
  });

  it("keeps an empty baseline and continues when the repository has no HEAD", async () => {
    fs.rmSync(path.join(fixture.root, ".git"), { recursive: true, force: true });
    const content = fixture.planText("Plan approved").replace(
      fixture.headCommit,
      "unavailable",
    );
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    const expected = content.replace(
      "> Workflow status: Plan approved",
      "> Workflow status: Implementing",
    );
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(expected);
    expect(synthetic).toHaveLength(1);
  });

  it("inserts an unavailable baseline when the line is missing and there is no HEAD", async () => {
    fs.rmSync(path.join(fixture.root, ".git"), { recursive: true, force: true });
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
      "## Open decisions",
      "",
      "- None",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    const expected = content.replace(
      "> Workflow status: Plan approved",
      "> Workflow status: Implementing\n> Review baseline: unavailable",
    );
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(expected);
  });
});
