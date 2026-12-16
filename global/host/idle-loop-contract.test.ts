import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PLAN_SECTION_SIZE_SIGNAL,
  checkPlanContract,
  parseJudgeResponse,
  planJudgeContract,
  planJudgeSections,
  planNeedsSemanticCheck,
  planSectionSizeIssues,
} from "../workflow/plan-contract.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function makePlan(
  overrides: Partial<{
    status: string;
    goal: string;
    openDecisions: string;
    requirements: string;
    approach: string;
    notDoing: string;
    touchPoints: string;
    externalContracts: string | undefined;
    followUps: string;
    extra: string;
  }> = {},
): string {
  const sections = [
    "# Plan: demo",
    "",
    "> Memory: `docs/memory/demo.md`",
    "",
    `> Workflow status: ${overrides.status ?? "Discussing"}`,
    "> Review baseline: abc123",
    "",
    "## Goal",
    "",
    overrides.goal ?? "Ship the idle plan check.",
    "",
    "## Open decisions",
    "",
    overrides.openDecisions ?? "- None",
    "",
    "## Requirements",
    "",
    overrides.requirements ?? "- The user sees a result.",
    "",
    "## Approach",
    "",
    overrides.approach ?? "Check the plan in one host module.",
    "",
    "## Scope",
    "",
    "**Not doing**",
    "",
    "| # | Item |",
    "|---|---|",
    overrides.notDoing ?? "| 1 | Leave commands unchanged |",
    "",
    "**Touch points**",
    "",
    "| Path | What to do |",
    "|---|---|",
    overrides.touchPoints ?? "| `global/host/idle-loop.ts` | Add the check |",
    "",
  ];
  if (overrides.externalContracts !== undefined) {
    sections.push(
      "## External contracts",
      "",
      "| ID | Surface | Before | After | Consumers | Compatibility |",
      "|---|---|---|---|---|---|",
      overrides.externalContracts,
      "",
    );
  }
  sections.push("## Follow-ups", "", overrides.followUps ?? "- None", "");
  if (overrides.extra !== undefined) sections.push(overrides.extra, "");
  return sections.join("\n");
}

function largeSection(label: string): string {
  const line = `- ${label} keeps repeating the same acceptance wording so the section grows past the signal.`;
  const repeat = Math.ceil(PLAN_SECTION_SIZE_SIGNAL / line.length) + 1;
  return Array.from({ length: repeat }, () => line).join("\n");
}


describe("plan contract checks", () => {
  it("accepts a valid plan and an optional External contracts table", () => {
    expect(checkPlanContract(makePlan())).toEqual([]);
    expect(
      checkPlanContract(
        makePlan({
          externalContracts:
            "| C1 | plugin event | old | new | consumers | compatible |",
        }),
      ),
    ).toEqual([]);
  });

  it("reports missing, duplicate, unexpected and out-of-order sections", () => {
    const missing = makePlan().replace("## Approach", "## Notes");
    expect(checkPlanContract(missing)).toEqual(
      expect.arrayContaining([
        "Missing required section `## Approach`.",
        "Unexpected section `## Notes`; use only the fixed plan sections.",
      ]),
    );

    const duplicate = `${makePlan()}\n## Goal\n\nAgain.\n`;
    expect(checkPlanContract(duplicate)).toContain("Duplicate section `## Goal`.");

    const swapped = [
      "# Plan: demo",
      "",
      "> Workflow status: Discussing",
      "",
      "## Goal",
      "",
      "Do it.",
      "",
      "## Open decisions",
      "",
      "- None",
      "",
      "## Approach",
      "",
      "Do it simply.",
      "",
      "## Requirements",
      "",
      "- Observable result.",
      "",
      "## Scope",
      "",
      "**Not doing**",
      "",
      "| # | Item |",
      "|---|---|",
      "| 1 | Nothing else |",
      "",
      "**Touch points**",
      "",
      "| Path | What to do |",
      "|---|---|",
      "| `a.ts` | Change |",
      "",
      "## Follow-ups",
      "",
      "- None",
      "",
    ].join("\n");
    expect(checkPlanContract(swapped)).toContain(
      "Plan sections are out of order; expected: Goal, Open decisions, Requirements, Approach, Scope, External contracts, Follow-ups.",
    );
  });

  it("reports leftover placeholders", () => {
    const issues = checkPlanContract(makePlan({ goal: "<one-sentence goal>" }));
    expect(issues).toContain(
      "Leftover placeholder `<one-sentence goal>`; replace it with real content.",
    );
  });

  it("enforces the - None rule and non-empty required sections", () => {
    expect(checkPlanContract(makePlan({ openDecisions: "" }))).toContain(
      "Section `## Open decisions` is empty; write `- None` when there are none.",
    );
    expect(
      checkPlanContract(makePlan({ openDecisions: "- None\n- Pick a database" })),
    ).toContain(
      "Section `## Open decisions` contains `- None` alongside other items; keep only `- None` or list real items.",
    );
    expect(checkPlanContract(makePlan({ followUps: "- none" }))).toContain(
      "Section `## Follow-ups` must use exactly `- None` when there are none.",
    );
    expect(checkPlanContract(makePlan({ requirements: "" }))).toContain(
      "Section `## Requirements` is empty.",
    );
    expect(checkPlanContract(makePlan({ approach: "" }))).toContain(
      "Section `## Approach` is empty.",
    );
  });

  it("reports missing Scope parts, empty table rows, and malformed tables", () => {
    expect(
      checkPlanContract(makePlan({ notDoing: "| 1 | |" })),
    ).toContain(
      "`## Scope` **Not doing** table row 1 has an empty cell.",
    );
    expect(
      checkPlanContract(makePlan({ touchPoints: "" })).some((issue) =>
        issue.includes("`## Scope` **Touch points** table has no data rows."),
      ),
    ).toBe(true);

    const missingTouchPoints = makePlan().replace(/\*\*Touch points\*\*[\s\S]*?(?=## Follow-ups)/, "");
    expect(checkPlanContract(missingTouchPoints)).toContain(
      "Section `## Scope` is missing `**Touch points**`.",
    );

    const badExternal = makePlan({
      externalContracts: "| C1 | | | | | |",
    });
    expect(
      checkPlanContract(badExternal).some((issue) =>
        issue.includes("`## External contracts` table row 1 has an empty cell."),
      ),
    ).toBe(true);
  });

  it("triggers on the section size signal and extracts only the judged sections", () => {
    expect(planNeedsSemanticCheck(makePlan())).toBe(false);
    expect(
      planNeedsSemanticCheck(makePlan({ requirements: largeSection("Requirement") })),
    ).toBe(true);
    expect(
      planNeedsSemanticCheck(makePlan({ approach: largeSection("Approach") })),
    ).toBe(true);

    const plan = makePlan({
      goal: "Goal token.",
      requirements: "- Requirement token.",
      approach: "Approach token.",
    });
    const sections = planJudgeSections(plan);
    expect(sections).toEqual({
      goal: "Goal token.",
      requirements: "- Requirement token.",
      approach: "Approach token.",
    });
    expect(JSON.stringify(sections)).not.toContain("Workflow status");
  });

  it("reports length issues at the 800 boundary for one or both sections", () => {
    expect(planSectionSizeIssues(makePlan())).toEqual([]);
    expect(
      planSectionSizeIssues(makePlan({ requirements: "a".repeat(799) })),
    ).toEqual([]);

    const requirementAtLimit = planSectionSizeIssues(
      makePlan({ requirements: "a".repeat(800) }),
    );
    expect(requirementAtLimit).toHaveLength(1);
    expect(requirementAtLimit[0]).toContain("`## Requirements`");
    expect(requirementAtLimit[0]).toContain("800 visible characters");
    expect(requirementAtLimit[0]).toContain("compress it below 800 characters");

    const both = planSectionSizeIssues(
      makePlan({ requirements: "a".repeat(900), approach: "b".repeat(850) }),
    );
    expect(both).toHaveLength(2);
    expect(both[0]).toContain("`## Requirements`");
    expect(both[0]).toContain("900 visible characters");
    expect(both[1]).toContain("`## Approach`");
    expect(both[1]).toContain("850 visible characters");
  });

  it("reuses only the Requirements and Approach responsibilities from the plan conventions", async () => {
    const conventions = await fs.readFile(
      path.join(HERE, "..", "prompts", "plan-start-conventions.md"),
      "utf8",
    );
    const contract = planJudgeContract(conventions);
    expect(contract).toContain("- `## Requirements`:");
    expect(contract).toContain("- `## Approach`:");
    expect(contract).toContain("acceptance-checkable conditions");
    expect(contract).not.toMatch(/^- `## Open decisions`/m);
    expect(contract).not.toContain("Write gate before implementation");
  });

  it("parses PASS and FAIL judge responses and rejects unusable output", () => {
    expect(parseJudgeResponse("PASS")).toEqual({ pass: true });
    expect(parseJudgeResponse("**PASS**")).toEqual({ pass: true });
    expect(parseJudgeResponse("FAIL: remove the implementation detail")).toEqual({
      pass: false,
      feedback: "remove the implementation detail",
    });
    expect(parseJudgeResponse("FAIL:\nremove the reason\nfrom Approach")).toEqual({
      pass: false,
      feedback: "remove the reason\nfrom Approach",
    });
    expect(parseJudgeResponse("Looks fine")).toBeUndefined();
    expect(parseJudgeResponse("")).toBeUndefined();
  });
});
