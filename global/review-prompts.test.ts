import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { SHARED_CONCLUSION_MARKER } from "./testing/fixtures.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function prompt(file: string): string {
  return fs.readFileSync(path.join(HERE, "prompts", file), "utf8");
}

describe("review prompts", () => {
  it("moves status and reporting into the matching common file", () => {
    const shared = prompt("review-conclusion-common.md");
    const planCommon = prompt("plan-review-common.md");
    const codeCommon = prompt("code-review-common.md");
    const planReview = `${prompt("plan-review-fast.md")}\n\n${shared}\n\n${planCommon}`;
    const codeReview = `${prompt("code-review-fast.md")}\n\n${shared}\n\n${codeCommon}`;

    // The assembled prompt must still read complete: the appended parts supply the conclusion, status, reporting, and the git ban, and never reference "common".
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

  it("keeps the fast checklists self-contained and opens targeted repository reading", () => {
    const planFast = prompt("plan-review-fast.md");
    const codeFast = prompt("code-review-fast.md");

    for (const content of [planFast, codeFast]) {
      expect(content).toContain("F1");
      expect(content).toContain("F2");
      expect(content).toContain("F3");
      expect(content).toContain("starts no subagent");
      expect(content).toContain("single round");
      expect(content).toContain("writes no review record");
      expect(content).toContain("lists no ordinary suggestions");
      expect(content).toContain("follow call chains");
      expect(content).toContain("related searches");
      expect(content).toContain("fact verification is optional");
      // Do not copy the full protocol or criteria text, or point at removed full criteria.
      expect(content).not.toContain("Start a read-only subagent");
      expect(content).not.toContain("## Review protocol");
      expect(content).not.toContain("Memory and resources");
      expect(content).not.toContain("Magic constants");
      expect(content).not.toContain("common");
      expect(content).not.toContain("maps to full criterion");
      expect(content).not.toContain("Full criteria");
      expect(content).not.toContain("escalate to full review");
      expect(content).not.toContain("no fact verification");
      expect(content).not.toContain("Forbidden");
      expect(content).not.toContain("Do not read implementation source");
    }

    expect(planFast).toContain("AGENTS.md");
    expect(planFast).toContain("touch-point files");
    expect(planFast).toContain("Do not run tests or builds");
    expect(planFast).toContain("F5 Rollback cost");
    expect(planFast).toContain("rolled back at an acceptable cost");

    expect(codeFast).toContain("Run only tests directly related to the change");
    expect(codeFast).toContain("not the full suite");
    expect(codeFast).toContain("F4 Size");
    expect(codeFast).toContain("code size rule appended to this prompt");
    expect(codeFast).toContain("line counts and symbol listings");
    expect(codeFast).toContain("F5 Security");
    expect(codeFast).toContain("path traversal");
    expect(codeFast).toContain("injection");
    expect(codeFast).toContain("sensitive information in logs or on disk");
    expect(codeFast).toContain("permission boundaries");
    expect(codeFast).toContain("F6 Consistency with existing patterns");
    expect(codeFast).toContain("same rule, constant, or copy is not defined twice");
    expect(codeFast).toContain("searching the repository when needed");
    // Fast implementation review reads requirements and judges scope by requirements, contracts, and not-doing, not the file list.
    expect(codeFast).toContain("the plan's `## Requirements`, `## Scope`, and `## External contracts`");
    expect(codeFast).toContain("no behavior outside the plan's `## Requirements` or `## External contracts`");
    expect(codeFast).toContain("no unrelated drive-by changes");
    expect(codeFast).toContain("not an unrelated drive-by change");
    expect(codeFast).not.toContain("only files inside the plan's touch points are changed");
  });

  it("defines the conclusion rules once in the shared template", () => {
    const shared = prompt("review-conclusion-common.md");
    // Fix first, escalate only real forks, and judge `pass` by post-fix risk rather than an empty blocker list.
    expect(shared).toContain(SHARED_CONCLUSION_MARKER);
    expect(shared).toContain("real fork");
    expect(shared).toContain("obvious, low-risk decision is yours to make");
    expect(shared).toContain("`pass` means the neutral risk judgment after the fixes is acceptable");
    expect(shared).toContain('not "no blockers remain"');
    expect(shared).toContain("residual risk and why a rerun is recommended");
    expect(shared).toContain("write the problem and options into the plan's `## Open decisions`");
    expect(shared).not.toContain("Reviews with a subagent");
    // The fix radius is defined only here; mode prompts must not restate it.
    expect(shared).toContain("the radius is bounded by the files actually changed this round");
    expect(shared).toContain("explain the reason in the report");

    // The review prompts keep only their own reading scope, checklist, and output format.
    for (const file of ["plan-review-fast.md", "code-review-fast.md"]) {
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
    const shared = prompt("review-conclusion-common.md");
    const reviews = Object.fromEntries(
      [
        ["plan-review-fast.md", "plan-review-common.md"],
        ["code-review-fast.md", "code-review-common.md"],
      ].map(([file, common]) => [
        file,
        `${prompt(file)}\n\n${shared}\n\n${prompt(common)}`,
      ]),
    );

    for (const content of Object.values(reviews)) {
      expect(content).not.toContain("at most 5");
      expect(content).not.toContain("whether the decision holds");
      expect(content).toContain("list all blockers at once");
      expect(content).toContain("fix them all at once");
      expect(content).toContain("waypoint_message");
      expect(content).toContain("never edit the status line by hand");
    }
  });

  it("keeps implementation review aligned with the shared code size rule and merged checks", () => {
    const codeReview = prompt("code-review-fast.md");
    expect(codeReview).toContain("F4 Size");
    expect(codeReview).toContain("F5 Security");
    expect(codeReview).toContain("F6 Consistency with existing patterns");
    expect(codeReview).toContain("F7 Resource cleanup");
    expect(codeReview).toContain("event listeners or subscriptions");
    expect(codeReview).toContain("timers, watchers");
    expect(codeReview).toContain("when the owning session is deleted");
    // Size references the shared code size rule instead of restating its thresholds.
    expect(codeReview).toContain("code size rule appended to this prompt");
    expect(codeReview).not.toContain("about 400 non-blank lines");
    expect(codeReview).not.toContain("Magic constants");
    const sizeRule = prompt("code-size.md");
    expect(sizeRule).toContain("Code size rule");
    expect(sizeRule).toContain("about 60 lines");
    expect(sizeRule).toContain("about 400 non-blank lines");
    expect(sizeRule).toContain("only to code files");
    expect(sizeRule).toContain("responsibility blocks");
  });

  it("keeps plan review scope and contracts complete with rollback cost", () => {
    const planFast = prompt("plan-review-fast.md");
    const conventions = prompt("plan-start-conventions.md");

    // Touch points are an expectation, not a file whitelist.
    expect(conventions).toContain("the list is neither complete nor binding");
    expect(conventions).toContain("a listed file may stay unchanged");
    expect(conventions).toContain("a requirement may need changes outside the list");
    expect(conventions).not.toContain("file whitelist");

    expect(planFast).toContain(
      "F4 Internal consistency: no section of the plan contradicts itself or another section; a contradiction is a blocker naming both conflicting locations.",
    );
    expect(planFast).toContain(
      "F5 Rollback cost: problems can be rolled back at an acceptable cost, and this is fully written down.",
    );
    expect(planFast).toContain("the goal and requirements can be judged by observable results");
    expect(planFast).toContain("the scope introduces no out-of-scope behavior");
    expect(planFast).not.toContain("touch points cover the approach");
    expect(planFast).toContain("decisions are routed consistently between `## Open decisions` and annotated closed decisions in `## Requirements`");
    expect(planFast).toContain("`added`/`compatible` closes only the contract item");
    expect(planFast).not.toContain("`## Decision checks`");
  });

  it("requires explicit provenance for structured changes in plan review", () => {
    const content = prompt("plan-review-fast.md");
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
    expect(content).toContain(
      "missing provenance is a blocker naming the structured change and where its provenance is missing",
    );
    expect(content).toContain("a structured change with explicit provenance is not a blocker");
  });

  it("tells reviews to read only what the plan or the criteria point to", () => {
    const planReview = prompt("plan-review-fast.md");
    const codeReview = prompt("code-review-fast.md");

    expect(planReview).toContain(
      "Start from the plan's touch-point files and the files the criteria point at",
    );
    expect(planReview).toContain("read only the relevant files and symbols instead of sweeping directories");
    expect(planReview).toContain("300 lines");
    expect(planReview).toContain("line ranges by symbol");

    expect(codeReview).toContain("Start from the changed files and the criteria");
    expect(codeReview).toContain("read only the relevant files and symbols instead of sweeping directories");
    expect(codeReview).toContain("300 lines");
    expect(codeReview).toContain("line ranges by symbol");
  });

  it("anchors implementation review on the plan's review baseline", () => {
    const fastReview = prompt("code-review-fast.md");
    expect(fastReview).toContain("`> Review baseline:`");
    expect(fastReview).toContain("`unavailable`");
    expect(fastReview).toContain("docs/plan/<task>.md");
    expect(fastReview).toContain("docs/memory/<task>.md");
    expect(fastReview).not.toContain("git diff HEAD");
    expect(fastReview).toContain("empty-tree rule");
    expect(fastReview).toContain("not a commit git can resolve");
    expect(fastReview).toContain("not inside a git repository at all");
    expect(fastReview).not.toContain("Worktree is clean");

    const common = prompt("code-review-common.md");
    expect(common).toContain(
      "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    );
    expect(common).toContain("verbatim");
  });
});
