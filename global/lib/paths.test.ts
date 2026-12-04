import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseTarget } from "./paths.ts";

const ROOT = path.resolve("/tmp/waypoint-paths");

describe("parseTarget task ids", () => {
  it.each([
    ["修复登录", "修复登录"],
    ["docs/plan/中文任务.md", "中文任务"],
    ["café", "café"],
    ["Ελλάδα", "Ελλάδα"],
    ["мир", "мир"],
  ])("accepts `%s` and derives the task id `%s`", (raw, task) => {
    const parsed = parseTarget(ROOT, raw);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.target.task).toBe(task);
    expect(parsed.target.planAbsolute).toBe(
      path.resolve(ROOT, "docs", "plan", `${task}.md`),
    );
    expect(parsed.target.memoryAbsolute).toBe(
      path.resolve(ROOT, "docs", "memory", `${task}.md`),
    );
  });

  it.each(["a b", "🚀", "名称，", "名称：说明", "a:b"])(
    "still rejects the unsupported task name `%s`",
    (raw) => {
      const parsed = parseTarget(ROOT, raw);

      expect(parsed.ok).toBe(false);
      if (parsed.ok) return;
      expect(parsed.reason).toContain("the task id may contain only");
    },
  );

  it("still rejects a subdirectory inside docs/plan", () => {
    const parsed = parseTarget(ROOT, "名称/子目录");

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.reason).toContain("subdirectories are not supported");
  });
});
