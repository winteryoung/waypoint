import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CLOSE_COMMAND,
  CODE_COMMAND,
  CODE_REVIEW_COMMAND,
  FAST_COMPACT_COMMAND,
  PLAN_REVIEW_COMMAND,
  SEDIMENT_COMMAND,
  START_COMMAND,
} from "./commands.ts";
import { STATUS_SEQUENCE } from "./status.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const READMES = ["README.md"];
const PACKAGE_NAME = (
  JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
  ) as { name: string }
).name;

const COMMAND_SEQUENCE = [
  START_COMMAND,
  PLAN_REVIEW_COMMAND,
  CODE_COMMAND,
  CODE_REVIEW_COMMAND,
  SEDIMENT_COMMAND,
  CLOSE_COMMAND,
  FAST_COMPACT_COMMAND,
];

const COMMANDS_HEADING = "## Commands";
const STATES_HEADING = "## Workflow states";

/** Take the content under a fixed heading, up to the next heading. */
function section(content: string, heading: string): string {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  expect(start, `missing heading ${heading}`).toBeGreaterThanOrEqual(0);

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,3}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

/** The first column of a markdown table, skipping the header row and the separator row. */
function firstColumn(content: string): string[] {
  const rows = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"));

  return rows.slice(2).map((row) => {
    const cell = row.split("|")[1] ?? "";
    return cell.trim().replaceAll("`", "");
  });
}

/** Lines inside fenced code blocks, trimmed; prose is excluded. */
function fencedLines(content: string): string[] {
  const lines: string[] = [];
  let inFence = false;
  for (const line of content.split(/\r?\n/)) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) lines.push(line.trim());
  }
  return lines;
}

describe("README install command", () => {
  const content = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

  it("installs the package name from package.json", () => {
    const commands = fencedLines(content)
      .filter((line) => line.startsWith("opencode plugin add "))
      .map((line) => line.slice("opencode plugin add ".length));

    expect(commands).toEqual([PACKAGE_NAME]);
  });

  it("does not present the bare package name as the install command", () => {
    const wrong = "opencode plugin add waypoint";
    const offenders = content
      .split(/\r?\n/)
      .filter(
        (line) => line.includes(wrong) && !line.includes("Do **not** run"),
      );

    expect(offenders).toEqual([]);
  });
});

describe.each(READMES)("%s tables", (file) => {
  const content = fs.readFileSync(path.join(ROOT, file), "utf8");

  it("lists exactly the registered commands, in registration order", () => {
    expect(firstColumn(section(content, COMMANDS_HEADING))).toEqual(
      COMMAND_SEQUENCE,
    );
  });

  it("lists exactly the workflow statuses, in STATUS_SEQUENCE order", () => {
    expect(firstColumn(section(content, STATES_HEADING))).toEqual([
      ...STATUS_SEQUENCE,
    ]);
  });
});
