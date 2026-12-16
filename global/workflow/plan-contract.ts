/**
 * Plan contract checks used by the idle loop: mechanical validation of the
 * fixed section structure, placeholders, cleared-section rules and tables,
 * plus the size signal and judge-prompt wiring for the semantic check.
 */

import { sectionBody } from "./plan-sections.ts";

/** Level-two headings required for every plan, in template order. */
export const REQUIRED_PLAN_SECTIONS = [
  "Goal",
  "Open decisions",
  "Requirements",
  "Approach",
  "Scope",
  "Follow-ups",
] as const;

/** Optional level-two heading; its table is validated only when the section is present. */
export const OPTIONAL_PLAN_SECTIONS = ["External contracts"] as const;

/** Every allowed level-two heading in template order. */
export const PLAN_SECTION_ORDER = [
  "Goal",
  "Open decisions",
  "Requirements",
  "Approach",
  "Scope",
  "External contracts",
  "Follow-ups",
] as const;

/**
 * A Requirements or Approach section at or above this many visible, trimmed
 * characters triggers the semantic contract check after the plan hash changes.
 */
export const PLAN_SECTION_SIZE_SIGNAL = 800;

const LEVEL_TWO_HEADING = /^##\s+(.+?)\s*$/;
const FENCE_LINE = /^\s*(```+|~~~+)/;
const PLACEHOLDER_TOKEN = /<[^<>\r\n]+>/g;
const COMMENT = /<!--[\s\S]*?-->/g;
const LIST_OR_NONE = /^[-*]?\s*none\b/i;

type ScannedLine = {
  text: string;
  lineIndex: number;
  fenced: boolean;
};

/** Split into lines and mark fenced code blocks so headings/placeholders inside them are ignored. */
function scanLines(plan: string): ScannedLine[] {
  const lines = plan.split(/\r?\n/);
  const scanned: ScannedLine[] = [];
  let fenceMarker: string | undefined;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const text = lines[lineIndex];
    const fenceMatch = FENCE_LINE.exec(text);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1][0];
      if (fenceMarker === undefined) fenceMarker = marker;
      else if (fenceMarker === marker) fenceMarker = undefined;
      scanned.push({ text, lineIndex, fenced: true });
      continue;
    }
    scanned.push({ text, lineIndex, fenced: fenceMarker !== undefined });
  }

  return scanned;
}

function visibleLines(body: string | undefined): string[] {
  if (body === undefined) return [];
  return body
    .replace(COMMENT, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function stripComments(body: string | undefined): string {
  return body === undefined ? "" : body.replace(COMMENT, "").trim();
}

function checkHeadings(plan: string, issues: string[]): void {
  const headings = scanLines(plan)
    .filter((line) => !line.fenced)
    .map((line) => LEVEL_TWO_HEADING.exec(line.text)?.[1]?.trim())
    .filter((name): name is string => name !== undefined);

  const allowed = new Set<string>(PLAN_SECTION_ORDER);
  const seen = new Set<string>();

  for (const name of headings) {
    if (seen.has(name)) {
      issues.push(`Duplicate section \`## ${name}\`.`);
    }
    seen.add(name);
    if (!allowed.has(name)) {
      issues.push(`Unexpected section \`## ${name}\`; use only the fixed plan sections.`);
    }
  }

  for (const name of REQUIRED_PLAN_SECTIONS) {
    if (!seen.has(name)) {
      issues.push(`Missing required section \`## ${name}\`.`);
    }
  }

  const ordered = headings
    .filter((name) => allowed.has(name))
    .filter((name, index, names) => names.indexOf(name) === index);
  let lastPosition = -1;
  for (const name of ordered) {
    const position = PLAN_SECTION_ORDER.indexOf(
      name as (typeof PLAN_SECTION_ORDER)[number],
    );
    if (position < lastPosition) {
      issues.push(
        `Plan sections are out of order; expected: ${PLAN_SECTION_ORDER.join(", ")}.`,
      );
      break;
    }
    lastPosition = position;
  }
}

function checkPlaceholders(plan: string, issues: string[]): void {
  const found = new Set<string>();
  for (const line of scanLines(plan)) {
    if (line.fenced) continue;
    const text = line.text.replace(COMMENT, "");
    for (const match of text.matchAll(PLACEHOLDER_TOKEN)) {
      found.add(match[0]);
    }
  }
  for (const placeholder of found) {
    issues.push(`Leftover placeholder \`${placeholder}\`; replace it with real content.`);
  }
}

function checkNoneSection(name: string, body: string | undefined, issues: string[]): void {
  const lines = visibleLines(body);
  if (lines.length === 0) {
    issues.push(`Section \`## ${name}\` is empty; write \`- None\` when there are none.`);
    return;
  }

  const exactNone = lines.filter((line) => line === "- None");
  const noneLike = lines.filter((line) => LIST_OR_NONE.test(line));

  if (exactNone.length > 0) {
    if (lines.length > 1) {
      issues.push(
        `Section \`## ${name}\` contains \`- None\` alongside other items; keep only \`- None\` or list real items.`,
      );
    }
    return;
  }

  if (noneLike.length > 0) {
    issues.push(`Section \`## ${name}\` must use exactly \`- None\` when there are none.`);
  }
}

function checkRequiredSectionContent(plan: string, issues: string[]): void {
  for (const name of ["Goal"] as const) {
    if (visibleLines(sectionBody(plan, `## ${name}`)).length === 0) {
      issues.push(`Section \`## ${name}\` is empty.`);
    }
  }

  for (const name of ["Requirements", "Approach"] as const) {
    const lines = visibleLines(sectionBody(plan, `## ${name}`));
    if (lines.length === 0) {
      issues.push(`Section \`## ${name}\` is empty.`);
    } else if (name === "Requirements" && lines.length === 1 && lines[0] === "- None") {
      issues.push("Section `## Requirements` must list at least one acceptance condition.");
    }
  }

  checkNoneSection("Open decisions", sectionBody(plan, "## Open decisions"), issues);
  checkNoneSection("Follow-ups", sectionBody(plan, "## Follow-ups"), issues);
}

type TableRow = {
  cells: string[];
  raw: string;
};

type MarkdownTable = {
  header: TableRow;
  rows: TableRow[];
};

function splitTableRow(line: string): string[] {
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function isSeparatorRow(line: string): boolean {
  const cells = splitTableRow(line);
  return (
    cells.length > 0 &&
    cells.every((cell) => /^:?-+:?$/.test(cell))
  );
}

function parseTable(block: string): MarkdownTable | undefined {
  const tableLines = block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 2 && line.startsWith("|") && line.endsWith("|"));
  if (tableLines.length === 0) return undefined;

  const [headerLine, separatorLine, ...dataLines] = tableLines;
  const rows: TableRow[] = [];
  if (separatorLine !== undefined && isSeparatorRow(separatorLine)) {
    for (const raw of dataLines) {
      rows.push({ cells: splitTableRow(raw), raw });
    }
  } else if (separatorLine !== undefined) {
    // A malformed separator means everything after the header is not a valid data row.
    for (const raw of tableLines.slice(1)) {
      rows.push({ cells: splitTableRow(raw), raw });
    }
  }

  return {
    header: { cells: splitTableRow(headerLine), raw: headerLine },
    rows,
  };
}

function validateTable(label: string, block: string, issues: string[]): void {
  const tableLines = block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 2 && line.startsWith("|") && line.endsWith("|"));

  if (tableLines.length === 0) {
    issues.push(`${label} must contain a markdown table.`);
    return;
  }
  if (tableLines.length < 2 || !isSeparatorRow(tableLines[1])) {
    issues.push(`${label} table is missing its separator row.`);
    return;
  }

  const parsed = parseTable(block);
  if (parsed === undefined) return;
  if (parsed.header.cells.some((cell) => cell.length === 0)) {
    issues.push(`${label} table has an empty header cell.`);
  }
  if (parsed.rows.length === 0) {
    issues.push(`${label} table has no data rows.`);
    return;
  }

  for (let index = 0; index < parsed.rows.length; index += 1) {
    const row = parsed.rows[index];
    if (row.cells.length !== parsed.header.cells.length) {
      issues.push(
        `${label} table row ${index + 1} has ${row.cells.length} cells; expected ${parsed.header.cells.length}.`,
      );
    }
    if (row.cells.some((cell) => cell.length === 0)) {
      issues.push(`${label} table row ${index + 1} has an empty cell.`);
    }
  }
}

function labeledBlock(body: string, label: string): string | undefined {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === label);
  if (start === -1) return undefined;

  const collected: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (/^(\*\*[^*]+\*\*|#{2,3}\s)/.test(trimmed)) break;
    collected.push(line);
  }
  return collected.join("\n");
}

function checkScope(plan: string, issues: string[]): void {
  const body = sectionBody(plan, "## Scope");
  if (body === undefined) return;

  const labels = ["**Not doing**", "**Touch points**"] as const;
  const blocks = labels.map((label) => labeledBlock(body, label));
  for (let index = 0; index < labels.length; index += 1) {
    if (blocks[index] === undefined) {
      issues.push(`Section \`## Scope\` is missing \`${labels[index]}\`.`);
    }
  }

  const notDoingIndex = body.indexOf("**Not doing**");
  const touchPointsIndex = body.indexOf("**Touch points**");
  if (
    notDoingIndex !== -1 &&
    touchPointsIndex !== -1 &&
    touchPointsIndex < notDoingIndex
  ) {
    issues.push("Section `## Scope` must list `**Not doing**` before `**Touch points**`.");
  }

  for (let index = 0; index < labels.length; index += 1) {
    const block = blocks[index];
    if (block !== undefined) validateTable(`\`## Scope\` ${labels[index]}`, block, issues);
  }
}

function checkExternalContracts(plan: string, issues: string[]): void {
  const body = sectionBody(plan, "## External contracts");
  if (body === undefined) return;
  validateTable("`## External contracts`", body, issues);
}

/** Mechanical contract issues in plan text; an empty list means the structural rules pass. */
export function checkPlanContract(plan: string): string[] {
  const issues: string[] = [];
  checkHeadings(plan, issues);
  checkPlaceholders(plan, issues);
  checkRequiredSectionContent(plan, issues);
  checkScope(plan, issues);
  checkExternalContracts(plan, issues);
  return issues;
}

/**
 * The Requirements and Approach responsibilities from the plan conventions,
 * reused verbatim so the judge criteria cannot drift from the conventions.
 */
export function planJudgeContract(conventions: string): string {
  const body = sectionBody(conventions, "## Section responsibilities");
  if (body === undefined) return "";
  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^- `## (?:Requirements|Approach)`/.test(line))
    .join("\n");
}

export type PlanJudgeSections = {
  goal: string;
  requirements: string;
  approach: string;
};

/** Only the plan sections relevant to the semantic contract check. */
export function planJudgeSections(plan: string): PlanJudgeSections {
  return {
    goal: stripComments(sectionBody(plan, "## Goal")),
    requirements: stripComments(sectionBody(plan, "## Requirements")),
    approach: stripComments(sectionBody(plan, "## Approach")),
  };
}

function sectionSize(body: string): number {
  return stripComments(body).replace(/\s+/g, " ").trim().length;
}

/** Mechanical length issues for oversized Requirements or Approach sections. */
export function planSectionSizeIssues(plan: string): string[] {
  const sections = planJudgeSections(plan);
  const issues: string[] = [];
  const entries = [
    ["Requirements", sections.requirements],
    ["Approach", sections.approach],
  ] as const;
  for (const [name, body] of entries) {
    const size = sectionSize(body);
    if (size >= PLAN_SECTION_SIZE_SIGNAL) {
      issues.push(
        `Section \`## ${name}\` is too long: ${size} visible characters, at or above the ${PLAN_SECTION_SIZE_SIGNAL}-character limit; compress it below ${PLAN_SECTION_SIZE_SIGNAL} characters.`,
      );
    }
  }
  return issues;
}

/** Whether Requirements or Approach reaches the size signal that warrants the semantic call. */
export function planNeedsSemanticCheck(plan: string): boolean {
  const sections = planJudgeSections(plan);
  return (
    sectionSize(sections.requirements) >= PLAN_SECTION_SIZE_SIGNAL ||
    sectionSize(sections.approach) >= PLAN_SECTION_SIZE_SIGNAL
  );
}

export type PlanJudgeVerdict =
  | { pass: true }
  | { pass: false; feedback: string };

/** Parse the judge's single-line `PASS` / `FAIL: ...` response; undefined when unusable. */
export function parseJudgeResponse(text: string): PlanJudgeVerdict | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;

  const lines = trimmed.split(/\r?\n/);
  let verdict: "pass" | "fail" | undefined;
  let feedback = "";
  let verdictLine = -1;

  for (let index = 0; index < lines.length; index += 1) {
    const normalized = lines[index]
      .trim()
      .replace(/^[#>*`\s-]+/, "")
      .trim();
    const match = /^(PASS|FAIL)\b(.*)$/i.exec(normalized);
    if (match === null) continue;
    verdict = match[1].toLowerCase() === "pass" ? "pass" : "fail";
    feedback = match[2]
      .replace(/^[\s:：-]+/, "")
      .replace(/^[*`]+/, "")
      .replace(/[*`]+$/, "")
      .trim();
    verdictLine = index;
    break;
  }

  if (verdict === undefined) return undefined;
  if (verdict === "pass") return { pass: true };

  const rest = lines
    .slice(verdictLine + 1)
    .map((line) => line.trim().replace(/^\*+$/, "").trim())
    .filter((line) => line.length > 0);
  const combined = [feedback, ...rest].filter((line) => line.length > 0).join("\n").trim();
  return {
    pass: false,
    feedback:
      combined.length > 0
        ? combined
        : "The section content violates its contract.",
  };
}
