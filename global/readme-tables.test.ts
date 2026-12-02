import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const PACKAGE_NAME = (
  JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
  ) as { name: string }
).name;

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
