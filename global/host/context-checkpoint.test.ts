import { describe, expect, it } from "vitest";

import {
  DEFAULT_CONTEXT_CHECKPOINT,
  lastCompactionId,
  promptTokensAfterLastCompaction,
  renderContextCheckpoint,
  resolveContextCheckpoint,
} from "./context-checkpoint.ts";

describe("resolveContextCheckpoint", () => {
  it("uses the configured positive integer", () => {
    expect(resolveContextCheckpoint({ contextCheckpoint: 12_000 })).toBe(12_000);
  });

  it.each([undefined, null, "50000", 0, -1, 1.5, NaN])(
    "falls back to the default for %s",
    (value) => {
      expect(
        resolveContextCheckpoint({ contextCheckpoint: value }),
      ).toBe(DEFAULT_CONTEXT_CHECKPOINT);
    },
  );

  it("falls back to the default when there are no options", () => {
    expect(resolveContextCheckpoint(undefined)).toBe(DEFAULT_CONTEXT_CHECKPOINT);
  });
});

describe("lastCompactionId", () => {
  const assistant = {
    type: "assistant",
    id: "a1",
    tokens: { input: 1, cache: { read: 0 } },
  };

  it("is empty when nothing was compacted", () => {
    expect(lastCompactionId([assistant])).toBe("");
  });

  it("is the id of the latest compaction", () => {
    expect(
      lastCompactionId([
        { type: "compaction", id: "old" },
        assistant,
        { type: "compaction", id: "new" },
      ]),
    ).toBe("new");
  });
});

describe("promptTokensAfterLastCompaction", () => {
  it("adds uncached input and cache reads", () => {
    expect(
      promptTokensAfterLastCompaction([
        {
          type: "assistant",
          id: "a1",
          tokens: { input: 40_000, cache: { read: 10_000 } },
        },
      ]),
    ).toBe(50_000);
  });

  it("ignores assistant turns before the latest compaction", () => {
    expect(
      promptTokensAfterLastCompaction([
        {
          type: "assistant",
          id: "before",
          tokens: { input: 90_000, cache: { read: 0 } },
        },
        { type: "compaction", id: "cmp" },
        { type: "user", id: "u1" },
      ]),
    ).toBeUndefined();
  });

  it("uses the latest assistant turn after the compaction", () => {
    expect(
      promptTokensAfterLastCompaction([
        { type: "compaction", id: "cmp" },
        { type: "assistant", id: "a1", tokens: { input: 1_000, cache: { read: 0 } } },
        { type: "assistant", id: "a2", tokens: { input: 2_000, cache: { read: 3_000 } } },
        { type: "user", id: "u1" },
      ]),
    ).toBe(5_000);
  });
});

describe("renderContextCheckpoint", () => {
  it("fills the measured count and the threshold", () => {
    expect(
      renderContextCheckpoint("used <used>, limit <threshold>", {
        used: 52_000,
        threshold: 50_000,
      }),
    ).toBe("used 52000, limit 50000");
  });
});
