import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sectionsCleared } from "./workflow/close.ts";
import { locateStatus } from "./workflow/status.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function read(file: string): string {
  return fs.readFileSync(path.join(HERE, file), "utf8");
}

function template(): string {
  return read("templates/plan.md");
}

/** The template's `##` headings, in order of appearance. */
function templateSections(): string[] {
  return [...template().matchAll(/^(#{2,3}) (.+)$/gm)].map(
    ([, hashes, title]) => `${hashes} ${title.trim()}`,
  );
}

/** The headings marked with backticks under "Section responsibilities", in order of appearance. */
function conventionSections(): string[] {
  const file = read("prompts/plan-start-conventions.md");
  const start = file.indexOf("## Section responsibilities");
  const section = file.slice(start).split(/\n## /)[0];
  return [...section.matchAll(/^\s*- `(#{2,3} [^`]+)`/gm)].map(([, heading]) =>
    heading.trim(),
  );
}

/** Take the body under a `##` heading, up to the next level-two or level-three heading. */
function sectionBody(content: string, heading: string): string {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  expect(start).toBeGreaterThanOrEqual(0);

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{2,3}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

/** Take the body introduced by a `**label**` line, up to the next bold label or heading. */
function labeledBlock(body: string, label: string): string {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === label);
  expect(start).toBeGreaterThanOrEqual(0);

  const rest = lines.slice(start + 1);
  const end = rest.findIndex(
    (line) => /^(\*\*[^*]+\*\*|#{2,3}\s)/.test(line.trim()),
  );
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

describe("plan conventions", () => {
  it("maps section responsibilities one-to-one to template headings, in the same order", () => {
    expect(conventionSections()).toEqual(templateSections());
  });

  it("points to the on-demand decision-routing skill instead of restating its triggers", () => {
    const conventions = read("prompts/plan-start-conventions.md");
    const routing = sectionBody(conventions, "## Decision routing");
    const triggers = ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8"];

    expect(routing).toContain("waypoint-plan-decision-routing");
    expect(routing).toContain("`## Open decisions`");
    expect(routing).toContain("`## Requirements`");
    for (const trigger of triggers) {
      expect(routing).not.toContain(`\`${trigger}\``);
    }
    expect(routing).not.toContain("System-internal runtime state");

    const skill = read("prompts/plan-decision-routing-skill.md");
    for (const trigger of triggers) {
      expect(skill).toContain(`\`${trigger}\``);
    }
    expect(skill).toContain("System-internal runtime state");
    expect(skill).toContain("not a basis for any trigger");
    expect(skill).toContain("added");
    expect(skill).toContain("compatible");
    expect(skill).toContain("close only this trigger item");
    expect(skill).toContain("published or finalized");
    expect(skill).toContain("not by directory");
    expect(skill).toContain(
      "trigger judgments and repo-checkable evidence in the task's memory file",
    );
    expect(
      read("prompts/plan-decision-routing-skill-description.md").trim(),
    ).toContain("T1–T8");

    const templateText = template();
    for (const field of ["tentative", "rollback", "reopen", "review"]) {
      expect(templateText).toContain(`${field}:`);
      expect(skill).toContain(field);
    }
    expect(templateText).toContain("<human|not-needed>");
  });

  it("says only that each scope part uses a table, and does not restate template headers", () => {
    const file = read("prompts/plan-start-conventions.md");
    expect(file).toContain("a table per part");
    expect(file).not.toContain("| # | Item |");
    expect(file).not.toContain("| Path | What to do |");
  });

  it("requires open decisions to be written down first and confirmed in one batch", () => {
    const body = sectionBody(read("prompts/plan-start-conventions.md"), "## Section responsibilities");
    const line = body
      .split(/\r?\n/)
      .find((item) => item.includes("`## Open decisions`"));

    expect(line).toBeDefined();
    expect(line).toContain("during discussion");
    expect(line).toContain("write it into this section first");
    expect(line).toContain(
      "list the currently independent items together in one message",
    );
    expect(line).toContain("each with its options");
    expect(line).toContain("only when it depends on an earlier answer");
    expect(line).toContain("stay on that item");
    // The one-at-a-time loop is gone: independent items share a single message.
    expect(line).not.toContain("present one item at a time");
    expect(line).not.toContain("move to the next item only after a clear answer");
  });

  it("keeps implementation mechanism, call path and reuse in Approach and only points there from Requirements", () => {
    const body = sectionBody(
      read("prompts/plan-start-conventions.md"),
      "## Section responsibilities",
    );
    const lines = body.split(/\r?\n/);
    const requirements = lines.find((line) =>
      line.includes("`## Requirements`"),
    );
    const approach = lines.find((line) =>
      line.startsWith("- `## Approach`"),
    );

    expect(requirements).toBeDefined();
    expect(approach).toBeDefined();
    expect(approach).toContain(
      "Implementation mechanism, call path and reuse belong to this section",
    );
    expect(requirements).toContain("`## Approach`");
    expect(requirements).toContain(
      "Implementation mechanism, call path and reuse",
    );
    // Requirements keeps the observable-result definition; the boundary is not duplicated in full.
    expect(requirements).toContain("each mapping to one observable result");
    expect(requirements).not.toContain(
      "Implementation mechanism, call path and reuse belong to this section",
    );
  });

  it("describes Requirements results from the user's side and names only visible surfaces", () => {
    const body = sectionBody(
      read("prompts/plan-start-conventions.md"),
      "## Section responsibilities",
    );
    const requirements = body
      .split(/\r?\n/)
      .find((line) => line.includes("`## Requirements`"));

    expect(requirements).toBeDefined();
    expect(requirements).toContain("from the user's side");
    expect(requirements).toContain("who, under which condition, sees what change");
    expect(requirements).toContain("commands, statuses and files the user can observe may be named");
  });
});

describe("discussion phase conventions", () => {
  function body(): string {
    return sectionBody(
      read("prompts/plan-start-conventions.md"),
      "## Discussion phase",
    );
  }

  it("points write permission at the write gate instead of restating it", () => {
    const text = body();
    expect(text).toContain(
      "the write gate before implementation defines what may be written and when",
    );
    expect(text).not.toContain("may write only the plan and memory");
    expect(text).not.toContain("change no code");
    expect(text).not.toContain("Plan review");
  });

  it("commits only when asked", () => {
    const text = body();
    expect(text).toContain(
      "Default: do not `git add`, `git commit`, or `git push`",
    );
    expect(text).toContain("do it for that request only");
    expect(text).toContain("stage only the paths the request covers");
  });

  it("writes the status line only from commands and waypoint_message reports", () => {
    const text = body();
    expect(text).toContain("`> Workflow status`");
    expect(text).toContain("written only by commands and `waypoint_message` reports");
    expect(text).toContain("the model must not edit it by hand");
  });

  it("decides whether to start only from commands during the discussion, not from context", () => {
    const text = body();
    expect(text).toContain("during the discussion");
    expect(text).toContain("are not a start instruction");
    expect(text).toContain("whether to start depends only on commands");
    expect(text).toContain("not inferred from context");
  });

  it("keeps updating every plan section during the discussion", () => {
    const text = body();
    expect(text).toContain(
      "Keep updating every plan section throughout the discussion",
    );
    expect(text).toContain(
      "a section that still holds template placeholders is unfinished work, not a signal to wrap up",
    );
  });

  it("treats content it did not write as a human edit and confirms first", () => {
    const text = body();
    expect(text).toContain(
      "Treat any plan or memory content you did not write as a human edit",
    );
    expect(text).toContain("never silently revert or rewrite it");
    expect(text).toContain("confirm with the human first");
  });

  it("does not define when the discussion ends", () => {
    const text = body();
    expect(text).not.toContain("Discussion wrap-up");
    expect(text).not.toContain("only report and stop");
    expect(text).not.toContain(
      "when the requirements discussion is done",
    );
  });
});

describe("phase ownership conventions", () => {
  function body(): string {
    return sectionBody(
      read("prompts/plan-start-conventions.md"),
      "## Phase ownership",
    );
  }

  it("lets only the human start the next phase", () => {
    const text = body();
    expect(text).toContain("Run a waypoint command only when the human asks");
    expect(text).toContain("finishing a step never starts the next one");
  });
});

describe("write gate conventions", () => {
  function body(): string {
    return sectionBody(
      read("prompts/plan-start-conventions.md"),
      "## Write gate before implementation",
    );
  }

  it("applies to the three statuses before implementation and exempts plan, memory and backlog", () => {
    const text = body();
    expect(text).toContain("`Discussing`, `Plan review` or `Plan approved`");
    expect(text).toContain("only this task's plan and memory");
    expect(text).toContain("`docs/backlog.md`");
    expect(text).toContain("`write`, `edit` or `patch`");
    expect(text).toContain("that call alone fails and the session continues");
  });

  it("scopes the gate to the session workspace", () => {
    const text = body();
    expect(text).toContain("inside the session's workspace");
    expect(text).toContain("paths outside the workspace are not gated");
  });

  it("counts every artifact as implementation, including documentation", () => {
    const text = body();
    expect(text).toContain("Any file creation or modification counts as implementation");
    expect(text).toContain(
      "code, documentation, README, configuration, prompts, scripts and data",
    );
    expect(text).toContain(
      "Before approval, a request to write a file is not a start instruction",
    );
    expect(text).toContain("implementation starts only from `/code`");
  });

  it("scopes the start instruction to before approval and names the post-approval path", () => {
    const text = body();
    expect(text).toContain("Before approval");
    expect(text).toContain("Once the status is `Implementation approved`");
    expect(text).toContain("`/code-review`");
  });

  it("tells the model to report the status and /code instead of retrying", () => {
    const text = body();
    expect(text).toContain("report the current status and the `/code` command");
    expect(text).toContain("do not try another way to write the same path");
  });

  it("does not gate subagent sessions", () => {
    const text = body();
    expect(text).toContain(
      "A subagent session has no activation marker of its own and is not gated",
    );
  });
});

describe("research routing conventions", () => {
  function body(): string {
    return sectionBody(
      read("prompts/plan-start-conventions.md"),
      "## Research routing",
    );
  }

  it("defines the delegation threshold in files and raw-material tokens", () => {
    const text = body();
    expect(text).toContain("about five files");
    expect(text).toContain("about 20k tokens");
    expect(text).toContain("compresses to a dozen lines");
    expect(text).toContain("Reading one or two files yourself costs less");
  });

  it("routes pure reading to explore and command work to general, read-only", () => {
    const text = body();
    expect(text).toContain("read-only `explore` subagent");
    expect(text).toContain("needs a command or a test run, use `general`");
    expect(text).toContain("stay read-only and not commit");
  });

  it("keeps plan writing, open decisions, and contract reading in the main session", () => {
    const text = body();
    expect(text).toContain("Never delegate writing any plan section");
    expect(text).toContain("`## Open decisions` conversation with the human");
    expect(text).toContain(
      "the one or two contract files that decide the `## Approach`",
    );
  });

  it("requires conclusions first, file:line evidence, bounded length, and no whole files", () => {
    const text = body();
    expect(text).toContain("lead with its conclusions");
    expect(text).toContain("`file:line` evidence");
    expect(text).toContain("the commands actually executed");
    expect(text).toContain("bounded length");
    expect(text).toContain("never paste whole files");
  });

  it("writes the returned evidence into the task's memory file", () => {
    const text = body();
    expect(text).toContain("task's memory file as defined in File roles");
    expect(text).toContain("survives handoff compaction");
  });
});

describe("plan template", () => {
  it("keeps a fixed flat section order and has no `## Current state`", () => {
    expect(templateSections()).toEqual([
      "## Goal",
      "## Open decisions",
      "## Requirements",
      "## Approach",
      "## Scope",
      "## External contracts",
      "## Follow-ups",
    ]);
  });

  it("places the status line one blank line below the memory line, with a readable value", () => {
    const lines = template().split(/\r?\n/);
    const memory = lines.findIndex((line) => line.startsWith("> Memory:"));
    expect(memory).toBeGreaterThanOrEqual(0);
    expect(lines[memory + 1].trim()).toBe("");
    expect(locateStatus(lines[memory + 2])?.status).toBe("<status>");
  });

  it("places the review baseline line directly below the status line", () => {
    const lines = template().split(/\r?\n/);
    const status = lines.findIndex((line) =>
      line.startsWith("> Workflow status:"),
    );
    expect(status).toBeGreaterThanOrEqual(0);
    expect(lines[status + 1]).toBe("> Review baseline: <baseline>");
  });

  it("starts both follow-up sections cleared, passing the close check directly", () => {
    expect(sectionsCleared(template())).toBe(true);
  });

  it("uses two tables in Scope: not-doing one per line, touch points one file per line", () => {
    const body = sectionBody(template(), "## Scope");
    const notDo = labeledBlock(body, "**Not doing**");
    const targets = labeledBlock(body, "**Touch points**");

    expect(body).not.toMatch(/^\s*[-*] /m);
    expect(body.indexOf("**Not doing**")).toBeLessThan(body.indexOf("**Touch points**"));

    expect(notDo).toContain("| # | Item |");
    expect(notDo).toContain("|---|---|");
    expect(notDo).not.toContain("| Path |");
    expect(notDo).toMatch(/^\|\s*\d+\s*\|.+\|\s*$/m);

    expect(targets).toContain("| Path | What to do |");
    expect(targets).toContain("|---|---|");
    expect(targets).not.toContain("| # | Item |");
    expect(targets).toMatch(/^\|\s*`[^`]+`\s*\|.+\|\s*$/m);
  });
});
