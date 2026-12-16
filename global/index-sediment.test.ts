import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";


const HERE = path.dirname(fileURLToPath(import.meta.url));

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
