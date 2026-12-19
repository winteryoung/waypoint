import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeTask } from "./commands-code.ts";
import { TASK, PLAN } from "../testing/fixtures.ts";
import { createCodeTaskFixture } from "../testing/code-task-fixture.ts";

describe("codeTask", () => {
  const fixture = createCodeTaskFixture();

  beforeEach(() => {
    fixture.setup();
  });

  afterEach(() => {
    fixture.cleanup();
  });

  it("enables auto review by default with surrounding whitespace", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic, stored } = fixture.makeContext(undefined, {
      prompt: "\t  ",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual(["auto-review/ses_test"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain("waypoint_message");
    expect(synthetic[0].text).toContain("auto-review.result");
    expect(synthetic[0].text).toContain(TASK);
  });

  it("skips the marker and completion contract with --no-review", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic, stored } = fixture.makeContext(undefined, {
      prompt: "\t --no-review  ",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored).toEqual([]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).not.toContain("waypoint_message");
    expect(synthetic[0].text).not.toContain("auto-review.result");
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );
  });

  it("treats a repeated --no-review as one flag", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic, stored } = fixture.makeContext(undefined, {
      prompt: "--no-review --no-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();
    expect(stored).toEqual([]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).not.toContain("auto-review.result");
  });

  it("writes the auto review marker before the handoff", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic, stored, order } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual(["auto-review/ses_test"]);
    expect(stored[0][1]).toEqual({ task: TASK });
    expect(order).toEqual(["set", "synthetic"]);
    expect(synthetic).toHaveLength(1);
  });

  it("rejects --auto-review as an unknown argument", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic, stored } = fixture.makeContext(undefined, {
      prompt: "--auto-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow(
      /only `--no-review` and `--skip-plan-review` are supported/,
    );
    expect(stored).toEqual([]);
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );
  });

  it("rejects the removed --auto-fast-review flag", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic, stored } = fixture.makeContext(undefined, {
      prompt: "--auto-fast-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("Unknown argument");
    expect(stored).toEqual([]);
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );
  });

  it("stops before handoff when the auto review marker cannot be written", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic } = fixture.makeContext();
    const harness = ctx as unknown as {
      storage: { set: (key: string, value: unknown) => Promise<void> };
    };
    harness.storage.set = async (key: string) => {
      if (key === "auto-review/ses_test") throw new Error("storage down");
    };

    await expect(codeTask(ctx, input)).rejects.toThrow("auto review marker");

    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );
  });

  it("clears the auto review marker when the coding gate rejects the status", async () => {
    const content = fixture.planText("Discussing");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic, removed, stored } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("only");

    expect(stored.map(([key]) => key)).toEqual(["auto-review/ses_test"]);
    expect(removed).toEqual(["auto-review/ses_test", "auto-review/ses_test"]);
    expect(synthetic).toEqual([]);
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
  });

  it("rejects an unknown -- flag", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic } = fixture.makeContext(undefined, {
      prompt: "--auto-fix",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("Unknown argument");
    expect(synthetic).toEqual([]);
  });

  it("rejects extra text after --no-review", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic } = fixture.makeContext(undefined, {
      prompt: "--no-review extra",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("Does not accept a task argument");
    expect(synthetic).toEqual([]);
  });

  it("starts coding from Discussing with --skip-plan-review and compacts once", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Discussing"));
    const { ctx, input, synthetic, compacted, order, stored } = fixture.makeContext(
      undefined,
      { prompt: "--skip-plan-review" },
    );

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).toContain(TASK);
    // Discussing is the one entry with no compaction yet: the markers are written, then compaction queues before the handoff.
    expect(stored.map(([key]) => key)).toEqual([
      "auto-review/ses_test",
      "compaction/ses_test",
    ]);
    expect(compacted).toEqual([{ sessionID: "ses_test", delivery: "queue" }]);
    expect(order).toEqual(["set", "set", "compact", "synthetic"]);
  });

  it("starts coding from Plan review with --skip-plan-review", async () => {
    const content = fixture.planText("Plan review");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic, compacted } = fixture.makeContext(undefined, {
      prompt: "--skip-plan-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      content.replace("> Workflow status: Plan review", "> Workflow status: Implementing"),
    );
    expect(synthetic).toHaveLength(1);
    // The plan review handoff already compacted this session.
    expect(compacted).toEqual([]);
  });

  it("combines --no-review with --skip-plan-review and counts repeats once", async () => {
    const content = fixture.planText("Discussing");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic, stored } = fixture.makeContext(undefined, {
      prompt: "--no-review --no-review --skip-plan-review --skip-plan-review",
    });

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(stored.map(([key]) => key)).toEqual(["compaction/ses_test"]);
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0].text).not.toContain("auto-review.result");
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      content.replace(
        "> Workflow status: Discussing",
        "> Workflow status: Implementing",
      ),
    );
  });

  it("keeps stopping later statuses with --skip-plan-review", async () => {
    const content = fixture.planText("Implementation review");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext(undefined, {
      prompt: "--skip-plan-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("the coding phase is over");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });
});
