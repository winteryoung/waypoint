import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function read(file: string): string {
  return fs.readFileSync(path.join(HERE, file), "utf8");
}

/** 模板里的 ## / ### 标题，按出现顺序。 */
function templateSections(): string[] {
  return [...read("templates/plan.md").matchAll(/^(#{2,3}) (.+)$/gm)].map(
    ([, hashes, title]) => `${hashes} ${title.trim()}`,
  );
}

/** 约定文件「各节职责」里以反引号标出的标题，按出现顺序。 */
function conventionSections(): string[] {
  const file = read("plan-conventions.md");
  const start = file.indexOf("## 各节职责");
  const section = file.slice(start).split(/\n## /)[0];
  return [...section.matchAll(/^\s*- `(#{2,3} [^`]+)`/gm)].map(([, heading]) =>
    heading.trim(),
  );
}

describe("plan 约定", () => {
  it("各节职责与模板标题一一对应，顺序一致", () => {
    expect(conventionSections()).toEqual(templateSections());
  });
});
