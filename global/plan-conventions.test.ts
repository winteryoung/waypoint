import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sectionsCleared } from "./close.ts";
import { locateStatus } from "./status.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function read(file: string): string {
  return fs.readFileSync(path.join(HERE, file), "utf8");
}

function template(): string {
  return read("templates/plan.md");
}

/** 模板里的 `##` 标题，按出现顺序。 */
function templateSections(): string[] {
  return [...template().matchAll(/^(#{2,3}) (.+)$/gm)].map(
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

describe("plan 模板", () => {
  it("节序固定为扁平结构，且不含 `## 现状`", () => {
    expect(templateSections()).toEqual([
      "## 目标",
      "## 待决策",
      "## 实现思路",
      "## 范围",
      "## 决策",
      "## 对外契约",
      "## 后续待办",
    ]);
  });

  it("状态行在记忆行下方隔一空行，且有可读的值", () => {
    const lines = template().split(/\r?\n/);
    const memory = lines.findIndex((line) => line.startsWith("> 记忆："));
    expect(memory).toBeGreaterThanOrEqual(0);
    expect(lines[memory + 1].trim()).toBe("");
    expect(locateStatus(lines[memory + 2])?.status).toBe("<当前节点名>");
  });

  it("两节待办默认已清空，可直接通过关闭校验", () => {
    expect(sectionsCleared(template())).toBe(true);
  });
});
