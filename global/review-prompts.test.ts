import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { SHARED_CONCLUSION_MARKER } from "./testing/fixtures.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

describe("review prompts", () => {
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
  });

  it("keeps implementation review criteria aligned with the shared code size rule", () => {
    const shared = fs.readFileSync(
      path.join(HERE, "prompts", "review-conclusion-common.md"),
      "utf8",
    );
    const codeReview = `${fs.readFileSync(path.join(HERE, "prompts", "code-review.md"), "utf8")}\n\n${shared}\n\n${fs.readFileSync(
      path.join(HERE, "prompts", "code-review-common.md"),
      "utf8",
    )}`;
    const criteria = codeReview.split("## Implementation review criteria")[1]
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

  it("keeps plan review scope and contracts complete without requiring touch points to cover the approach", () => {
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
      "Scope and contracts are complete: contracts state compatibility and the migration or rollback path.",
    );
    expect(planReview).not.toContain("Scope and contracts are complete: the scope is self-consistent");
    expect(planReview).toContain(
      "7. Internal consistency: no section contradicts itself or another section; when a contradiction is found, the blocker names both conflicting locations.",
    );
    expect(planReview).not.toContain("touch points cover the approach");
    expect(planReview).toContain(
      "Files touched by this round's fixes: the paths actually changed in this round's fixes.",
    );
    expect(planReview).not.toContain("paths as listed in the plan's touch-point table");

    const criteria = planReview.split("## Plan review criteria")[1].split("## Output")[0];
    const numbers = [...criteria.matchAll(/^(\d+)\. /gm)].map((match) => Number(match[1]));
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const mapped = new Set(
      [...planFast.matchAll(/\(maps to full criteri(?:a|on) ([^)]+)\)/g)].flatMap(([, refs]) =>
        (refs.match(/\d+/g) ?? []).map(Number),
      ),
    );
    expect([...mapped].sort((a, b) => a - b)).toEqual([1, 2, 4, 5, 7]);
    expect(planFast).toContain(
      "- F4 Internal consistency: no section of the plan contradicts itself or another section; a contradiction is a blocker naming both conflicting locations. (maps to full criterion 7)",
    );
    expect(planFast).toContain("Full criteria 3 and 6 are not checked");
    expect(planFast).toContain("the goal and requirements can be judged by observable results");
    expect(planFast).toContain("the scope introduces no out-of-scope behavior");
    expect(planFast).not.toContain("touch points cover the approach");

    expect(planReview).toContain("any `yes`/`unknown` trigger answer or missing/unsupported evidence keeps that decision in `## Open decisions`");
    expect(planReview).toContain("every closed decision in `## Requirements` carries its tentative, rollback, reopen, and review annotation");
    expect(planReview).toContain("verify the evidence cited for every trigger judgment");
    expect(planReview).toContain("added`/`compatible` as closing only the contract item");
    expect(planFast).toContain("decisions are routed consistently between `## Open decisions` and annotated closed decisions in `## Requirements`");
    expect(planFast).toContain("`added`/`compatible` closes only the contract item");
    expect(planReview).not.toContain("`## Decision checks`");
    expect(planFast).not.toContain("`## Decision checks`");
  });

  it("requires explicit provenance for structured changes in both plan review modes", () => {
    const read = (file: string): string =>
      fs.readFileSync(path.join(HERE, "prompts", file), "utf8");
    const modes: Array<[string, string]> = [
      [
        "plan-review.md",
        "missing provenance fails the review naming the structured change and where its provenance is missing",
      ],
      [
        "plan-review-fast.md",
        "missing provenance is a blocker naming the structured change and where its provenance is missing",
      ],
    ];

    for (const [file, missingProvenance] of modes) {
      const content = read(file);
      expect(content).toContain("structured change the `## Approach` depends on");
      for (const shape of [
        "fixed section",
        "template structure",
        "placeholder",
        "external contract",
        "data model",
        "configuration",
        "protocol structure",
      ]) {
        expect(content).toContain(shape);
      }
      expect(content).toContain("being added, modified, or removed");
      expect(content).toContain(
        "explicitly written in `## Requirements`, `## Scope`, or `## External contracts`",
      );
      expect(content).toContain("a mechanism described only in `## Approach` does not authorize it");
      expect(content).toContain(missingProvenance);
      expect(content).toContain("a structured change with explicit provenance is not a blocker");
    }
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
