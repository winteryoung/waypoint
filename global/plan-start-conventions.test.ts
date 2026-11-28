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
  const file = read("prompts/plan-start-conventions.md");
  const start = file.indexOf("## 各节职责");
  const section = file.slice(start).split(/\n## /)[0];
  return [...section.matchAll(/^\s*- `(#{2,3} [^`]+)`/gm)].map(([, heading]) =>
    heading.trim(),
  );
}

/** 取 `##` 标题下的正文，到下一个二、三级标题为止。 */
function sectionBody(content: string, heading: string): string {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  expect(start).toBeGreaterThanOrEqual(0);

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{2,3}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

/** 取 `**标签**` 引导的一段正文，到下一个加粗标签或标题为止。 */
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

describe("plan 约定", () => {
  it("各节职责与模板标题一一对应，顺序一致", () => {
    expect(conventionSections()).toEqual(templateSections());
  });

  it("范围只说明两段各用一张表，不复述模板表头", () => {
    const file = read("prompts/plan-start-conventions.md");
    expect(file).toContain("两段各用一张表");
    expect(file).not.toContain("| # | 内容 |");
    expect(file).not.toContain("| 路径 | 做什么 |");
  });

  it("待决策要求讨论中先写进本节并逐条确认", () => {
    const body = sectionBody(read("prompts/plan-start-conventions.md"), "## 各节职责");
    const line = body
      .split(/\r?\n/)
      .find((item) => item.includes("`## 待决策`"));

    expect(line).toBeDefined();
    expect(line).toContain("讨论中");
    expect(line).toContain("先写进本节");
    expect(line).toContain("逐条跟人交互确认");
    expect(line).toContain("一次只摆一条");
    expect(line).toContain("得到人的明确答复后再进下一条");
  });
});

describe("方案讨论阶段约定", () => {
  function body(): string {
    return sectionBody(
      read("prompts/plan-start-conventions.md"),
      "## 方案讨论阶段",
    );
  }

  it("只作用于方案讨论，不覆盖复核态", () => {
    expect(body()).toContain("`方案讨论`");
    expect(body()).not.toContain("方案复核中");
  });

  it("只可写 plan 与 memory，不改代码、不提交", () => {
    expect(body()).toContain("只可写 plan 与 memory");
    expect(body()).toContain("不改代码");
    expect(body()).toContain("不提交");
  });

  it("状态行只由命令与 waypoint_message 上报结果写入", () => {
    const text = body();
    expect(text).toContain("`> 工作流状态`");
    expect(text).toContain("只由命令与 `waypoint_message` 上报结果写入");
    expect(text).toContain("模型不得手改");
  });

  it("是否开工只看命令，不靠上下文推断", () => {
    const text = body();
    expect(text).toContain("不是开工指令");
    expect(text).toContain("是否开工只看命令");
    expect(text).toContain("不靠上下文推断");
  });

  it("讨论完成只报告并停下，等 /plan-review", () => {
    const text = body();
    expect(text).toContain("需求讨论完成只报告并停下");
    expect(text).toContain("`/plan-review`");
  });
});

describe("plan 模板", () => {
  it("节序固定为扁平结构，且不含 `## 现状`", () => {
    expect(templateSections()).toEqual([
      "## 目标",
      "## 待决策",
      "## 需求",
      "## 实现思路",
      "## 范围",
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

  it("范围节用两张表：不做一行一条，落点一行一个文件", () => {
    const body = sectionBody(template(), "## 范围");
    const notDo = labeledBlock(body, "**不做**");
    const targets = labeledBlock(body, "**落点**");

    expect(body).not.toMatch(/^\s*[-*] /m);
    expect(body.indexOf("**不做**")).toBeLessThan(body.indexOf("**落点**"));

    expect(notDo).toContain("| # | 内容 |");
    expect(notDo).toContain("|---|---|");
    expect(notDo).not.toContain("| 路径 |");
    expect(notDo).toMatch(/^\|\s*\d+\s*\|.+\|\s*$/m);

    expect(targets).toContain("| 路径 | 做什么 |");
    expect(targets).toContain("|---|---|");
    expect(targets).not.toContain("| # | 内容 |");
    expect(targets).toMatch(/^\|\s*`[^`]+`\s*\|.+\|\s*$/m);
  });
});
