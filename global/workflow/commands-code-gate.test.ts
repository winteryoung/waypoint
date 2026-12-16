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

  it("stops before writing or handing off when Open decisions is not cleared", async () => {
    const content = fixture.planText("Plan approved").replace(
      "## Open decisions\n\n- None",
      "## Open decisions\n\n- Decide later",
    );
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("Open decisions");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("also stops with --skip-plan-review when Open decisions is not cleared", async () => {
    const content = fixture.planText("Discussing").replace(
      "## Open decisions\n\n- None",
      "## Open decisions\n\n- Decide later",
    );
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext(undefined, {
      prompt: "--skip-plan-review",
    });

    await expect(codeTask(ctx, input)).rejects.toThrow("Open decisions");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("treats a missing Open decisions section as not cleared", async () => {
    const content = fixture.planText("Plan approved").replace(
      "\n## Open decisions\n\n- None\n",
      "",
    );
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("Open decisions");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("accepts comments and blank lines inside a cleared Open decisions section", async () => {
    const content = fixture.planText("Plan approved").replace(
      "- None",
      "<!-- resolved -->\n\n- None",
    );
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(synthetic).toHaveLength(1);
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      content.replace("Plan approved", "Implementing"),
    );
  });

  it("reports only the status gate when the gate stops even if Open decisions is not cleared", async () => {
    const content = fixture.planText("Implementation review").replace(
      "## Open decisions\n\n- None",
      "## Open decisions\n\n- Decide later",
    );
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("the coding phase is over");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops before writing or handing off when the status is too early", async () => {
    const content = fixture.planText("Discussing").replace(fixture.headCommit, "unavailable");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("only");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops after coding without touching the plan", async () => {
    const content = fixture.planText("Implementation review");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("the coding phase is over");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops after implementation approval and points at a direct small change plus /code-review", async () => {
    const content = fixture.planText("Implementation approved");
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("small change");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("stops when the plan is missing", async () => {
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("Plan not found");
    expect(synthetic).toEqual([]);
  });

  it("stops when the status line is missing", async () => {
    const content = `# Plan: ${TASK}\n\n## Goal\n\nWorks.\n`;
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input, synthetic } = fixture.makeContext();

    await expect(codeTask(ctx, input)).rejects.toThrow("missing");

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(content);
    expect(synthetic).toEqual([]);
  });

  it("rewrites only the status value in a BOM + CRLF plan", async () => {
    const content = `\uFEFF# Plan: ${TASK}\r\n\r\n> Workflow status: Plan approved\r\n> Review baseline: ${fixture.headCommit}\r\n\r\n## Open decisions\r\n\r\n- None\r\n\r\n## Goal\r\n\r\nWorks.\r\n`;
    fs.writeFileSync(path.join(fixture.root, PLAN), content);
    const { ctx, input } = fixture.makeContext();

    await expect(codeTask(ctx, input)).resolves.toBeUndefined();

    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      content.replace("Plan approved", "Implementing"),
    );
  });

  it("recovers by rerunning when the handoff fails after the status advanced", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Plan approved"));
    const failing = fixture.makeContext((_input, call) => {
      if (call === 0) throw new Error("synthetic boom");
    });

    await expect(codeTask(failing.ctx, failing.input)).rejects.toThrow(
      "rerun `/code` to resend",
    );
    expect(failing.removed).not.toContain("compaction/ses_test");
    expect(fs.readFileSync(path.join(fixture.root, PLAN), "utf8")).toBe(
      fixture.planText("Implementing"),
    );

    const retry = fixture.makeContext();
    await expect(codeTask(retry.ctx, retry.input)).resolves.toBeUndefined();
    expect(retry.synthetic).toHaveLength(1);
  });

  it("rejects a task argument and points to /plan-start", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic } = fixture.makeContext(undefined, { prompt: TASK });

    await expect(codeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
  });

  it("points to /plan-start when no task is active", async () => {
    fs.writeFileSync(path.join(fixture.root, PLAN), fixture.planText("Implementing"));
    const { ctx, input, synthetic } = fixture.makeContext(undefined, { active: null });

    await expect(codeTask(ctx, input)).rejects.toThrow("/plan-start");
    expect(synthetic).toEqual([]);
  });
});
