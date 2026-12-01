import { describe, expect, it } from "vitest";
import {
  DUPLICATE_MIN_CHARS,
  READ_MAX_LINES,
  SHELL_MAX_CHARS,
  applyContextBudget,
} from "./context-budget.ts";

type Part = Record<string, unknown>;
type Message = {
  role: string;
  content: Part[];
  metadata?: { readonly: true };
};

function message(role: string, content: Part[]): Message {
  return { role, content };
}

function textResult(text: string): Part {
  return { type: "tool-result", id: "call", name: "read", result: { type: "text", value: text } };
}

/** A `read`-shaped result: a header plus `count` numbered lines starting at `first`. */
function readText(count: number, first = 1): string {
  const lines = [`Read file example.ts, lines ${first}-${first + count - 1}`];
  for (let index = 0; index < count; index += 1) {
    lines.push(`${first + index}: line ${first + index}`);
  }
  return lines.join("\n");
}

describe("applyContextBudget", () => {
  it("keeps reasoning parts in assistant messages", () => {
    const messages = [
      message("user", [{ type: "text", text: "hello" }]),
      message("assistant", [
        { type: "reasoning", text: "secret chain of thought" },
        { type: "text", text: "answer" },
      ]),
    ];

    const output = applyContextBudget(messages);

    expect(output[1].content).toEqual([
      { type: "reasoning", text: "secret chain of thought" },
      { type: "text", text: "answer" },
    ]);
    expect(JSON.stringify(output)).toContain("secret chain of thought");
    // Nothing changed, so the same array is reused.
    expect(output).toBe(messages);
  });

  it("does not touch reasoning outside assistant messages", () => {
    const messages = [message("user", [{ type: "reasoning", text: "keep" }])];

    expect(applyContextBudget(messages)[0].content).toEqual([
      { type: "reasoning", text: "keep" },
    ]);
  });

  it("truncates a read result over 300 lines, keeping original line numbers and an offset", () => {
    const long = readText(READ_MAX_LINES + 20);
    const output = applyContextBudget([message("tool", [textResult(long)])]);
    const result = output[0].content[0].result as { type: string; value: string };

    expect(result.type).toBe("text");
    expect(result.value).toContain("300: line 300");
    expect(result.value).not.toContain("301: line 301");
    expect(result.value).toContain("offset=301");
    expect(result.value).toContain("20 more lines omitted");
  });

  it("leaves a read result at the limit untouched", () => {
    const atLimit = readText(READ_MAX_LINES);
    const messages = [message("tool", [textResult(atLimit)])];

    expect(applyContextBudget(messages)[0]).toBe(messages[0]);
  });

  it("truncates a shell result over 8k characters, keeping both ends and the omitted count", () => {
    const text = `${"H".repeat(5_000)}${"M".repeat(3_000)}${"T".repeat(5_000)}`;
    const part: Part = {
      type: "tool-result",
      id: "call",
      name: "shell",
      result: { type: "text", value: text },
    };

    const output = applyContextBudget([message("tool", [part])]);
    const value = (output[0].content[0].result as { value: string }).value;

    expect(value.startsWith("H")).toBe(true);
    expect(value.endsWith("T")).toBe(true);
    expect(value).not.toContain("M".repeat(100));
    expect(value).toContain("characters omitted");
    expect(value.length).toBeLessThanOrEqual(SHELL_MAX_CHARS);
  });

  it("keeps a shell result at the limit untouched", () => {
    const text = "x".repeat(SHELL_MAX_CHARS);
    const messages = [
      message("tool", [
        { type: "tool-result", id: "c", name: "shell", result: { type: "text", value: text } },
      ]),
    ];

    expect(applyContextBudget(messages)[0]).toBe(messages[0]);
  });

  it("replaces later identical read results with a pointer and keeps the first occurrence", () => {
    const first = readText(120);
    expect(first.length).toBeGreaterThanOrEqual(DUPLICATE_MIN_CHARS);
    const messages = [
      message("tool", [{ type: "tool-result", id: "call_a", name: "read", result: { type: "text", value: first } }]),
      message("tool", [{ type: "tool-result", id: "call_b", name: "read", result: { type: "text", value: first } }]),
      message("tool", [{ type: "tool-result", id: "call_c", name: "read", result: { type: "text", value: `${first}!` } }]),
    ];

    const output = applyContextBudget(messages);

    expect((output[0].content[0].result as { value: string }).value).toBe(first);
    const second = (output[1].content[0].result as { value: string }).value;
    expect(second).toContain("[waypoint] duplicate");
    expect(second).toContain("call_a");
    expect(second).toContain("call_b");
    expect((output[2].content[0].result as { value: string }).value).toBe(`${first}!`);
  });

  it("replaces a repeated shell result at the size limit and keeps a shorter one", () => {
    const big = "s".repeat(DUPLICATE_MIN_CHARS);
    const small = "s".repeat(DUPLICATE_MIN_CHARS - 1);
    const messages = [
      message("tool", [{ type: "tool-result", id: "big_a", name: "shell", result: { type: "text", value: big } }]),
      message("tool", [{ type: "tool-result", id: "big_b", name: "shell", result: { type: "text", value: big } }]),
      message("tool", [{ type: "tool-result", id: "small_a", name: "shell", result: { type: "text", value: small } }]),
      message("tool", [{ type: "tool-result", id: "small_b", name: "shell", result: { type: "text", value: small } }]),
    ];

    const output = applyContextBudget(messages);

    expect((output[1].content[0].result as { value: string }).value).toContain(
      "[waypoint] duplicate",
    );
    // A payload shorter than the pointer would grow the request.
    expect((output[3].content[0].result as { value: string }).value).toBe(small);
  });

  it("leaves repeated receipts from other tools untouched, however large", () => {
    const receipt = "Edited docs/plan/workspace.md (1 replacement)".repeat(40);
    expect(receipt.length).toBeGreaterThan(DUPLICATE_MIN_CHARS);
    const messages = [
      message("tool", [{ type: "tool-result", id: "edit_a", name: "edit", result: { type: "text", value: receipt } }]),
      message("tool", [{ type: "tool-result", id: "edit_b", name: "edit", result: { type: "text", value: receipt } }]),
      message("tool", [{ type: "tool-result", id: "grep_a", name: "grep", result: { type: "text", value: receipt } }]),
      message("tool", [{ type: "tool-result", id: "grep_b", name: "grep", result: { type: "text", value: receipt } }]),
    ];

    const output = applyContextBudget(messages);

    for (const index of [1, 3]) {
      expect((output[index].content[0].result as { value: string }).value).toBe(receipt);
    }
  });

  it("is idempotent", () => {
    const long = readText(READ_MAX_LINES + 5);
    const shell = "y".repeat(SHELL_MAX_CHARS + 500);
    const messages = [
      message("assistant", [{ type: "reasoning", text: "r" }, { type: "text", text: "t" }]),
      message("tool", [{ type: "tool-result", id: "a", name: "read", result: { type: "text", value: long } }]),
      message("tool", [{ type: "tool-result", id: "b", name: "read", result: { type: "text", value: long } }]),
      message("tool", [{ type: "tool-result", id: "c", name: "shell", result: { type: "text", value: shell } }]),
    ];

    const once = applyContextBudget(messages);
    const twice = applyContextBudget(once);

    expect(twice).toEqual(once);
    expect(twice[0].content).toEqual([
      { type: "reasoning", text: "r" },
      { type: "text", text: "t" },
    ]);
  });

  it("keeps earlier output unchanged when a message is appended", () => {
    const long = readText(READ_MAX_LINES + 1);
    const base = [
      message("assistant", [{ type: "reasoning", text: "r" }, { type: "text", text: "t" }]),
      message("tool", [{ type: "tool-result", id: "a", name: "read", result: { type: "text", value: long } }]),
      message("tool", [{ type: "tool-result", id: "b", name: "read", result: { type: "text", value: long } }]),
    ];
    const appended = [...base, message("assistant", [{ type: "text", text: "next" }])];

    expect(applyContextBudget(appended).slice(0, base.length)).toEqual(
      applyContextBudget(base),
    );
  });

  it("returns the same array when nothing needs a change", () => {
    const messages = [message("user", [{ type: "text", text: "hi" }])];

    expect(applyContextBudget(messages)).toBe(messages);
  });

  it("does not dedupe empty results", () => {
    const empty = [
      message("tool", [
        { type: "tool-result", id: "a", name: "grep", result: { type: "text", value: "" } },
        { type: "tool-result", id: "b", name: "grep", result: { type: "text", value: "" } },
      ]),
    ];

    expect(applyContextBudget(empty)[0]).toBe(empty[0]);
  });
});
