import { describe, expect, it } from "vitest";
import {
  HANDOFF_SUMMARY_MARKER,
  PAYBACK_BADGE_TEXT,
  PAYBACK_BORDER_COLOR,
  computePayback,
  isCpbEnabled,
  isPaybackComplete,
  paybackColor,
} from "./compact-maturity.ts";
import type {
  PaybackMessage,
  PaybackModel,
  PaybackPrices,
} from "./compact-maturity.ts";

const MODEL: PaybackModel = { providerID: "deepseek", id: "deepseek-v4" };
const PRICES: PaybackPrices = { input: 0.15, cacheRead: 0.003 };

const priceOf = () => PRICES;

/** WCAG relative luminance of an `#rrggbb` color. */
function luminance(hex: string): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
}

function contrastRatio(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function assistant(promptInput: number, cacheRead: number, model = MODEL): PaybackMessage {
  return { type: "assistant", model, tokens: { input: promptInput, cache: { read: cacheRead } } };
}

function handoff(): PaybackMessage {
  return {
    type: "compaction",
    summary: `# Workflow summary: demo\n\n- ${HANDOFF_SUMMARY_MARKER}plan-review`,
  };
}

describe("computePayback", () => {
  it("returns undefined when there is no handoff compaction", () => {
    expect(computePayback([assistant(10, 0)], priceOf)).toBeUndefined();
    expect(
      computePayback(
        [
          { type: "compaction", summary: "a model-written summary" },
          assistant(10, 0),
        ],
        priceOf,
      ),
    ).toBeUndefined();
  });

  it("returns undefined without a turn on either side of the compaction", () => {
    expect(computePayback([handoff(), assistant(10, 0)], priceOf)).toBeUndefined();
    expect(computePayback([assistant(10, 0), handoff()], priceOf)).toBeUndefined();
  });

  it("divides saved prompt tokens by the cost of the first uncached turn", () => {
    // baseline 80k; first turn after: 60k prompt, 10k of it uncached;
    // cost = 10k * 0.15/M = 0.0015; saved = (80k-60k) * 0.003/M = 0.00006.
    const progress = computePayback(
      [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000)],
      priceOf,
    );

    expect(progress).toBeCloseTo(0.04, 10);
  });

  it("grows with later turns and stops at 100%", () => {
    const base = [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000)];
    const more = [...base, assistant(0, 16_000), assistant(0, 16_000)];

    const one = computePayback(base, priceOf);
    const two = computePayback(more, priceOf);
    expect(one).toBeDefined();
    expect(two).toBeGreaterThan(one ?? 0);

    const capped = computePayback(
      [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000), ...Array.from({ length: 200 }, () => assistant(0, 16_000))],
      priceOf,
    );
    expect(capped).toBe(1);
  });

  it("never decreases as turns are appended", () => {
    const base = [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000)];
    let previous = computePayback(base, priceOf) ?? 0;

    for (let count = 0; count < 5; count += 1) {
      const next = computePayback([...base, ...Array.from({ length: count }, () => assistant(0, 30_000))], priceOf) ?? 0;
      expect(next).toBeGreaterThanOrEqual(previous);
      previous = next;
    }
  });

  it("uses the prices of each turn's own model", () => {
    const other: PaybackModel = { providerID: "other", id: "x" };
    const lookup = (model: PaybackModel) =>
      model.providerID === "other" ? { input: 0.15, cacheRead: 0.03 } : PRICES;

    const cheap = computePayback(
      [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000)],
      lookup,
    );
    const pricey = computePayback(
      [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000, other)],
      lookup,
    );

    expect(pricey).toBeGreaterThan(cheap ?? 0);
  });

  it("returns undefined when a price is missing", () => {
    expect(computePayback([assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000)], () => undefined)).toBeUndefined();
    const noModel: PaybackMessage = { type: "assistant", tokens: { input: 10, cache: { read: 0 } } };
    expect(computePayback([assistant(20_000, 60_000), handoff(), noModel], priceOf)).toBeUndefined();
  });

  it("returns undefined when the first turn costs nothing", () => {
    expect(computePayback([assistant(20_000, 60_000), handoff(), assistant(0, 50_000)], priceOf)).toBeUndefined();
  });
});

describe("paybackColor", () => {
  it("runs from gray to green, clamping outside the range", () => {
    expect(paybackColor(0)).toBe("#9ca3af");
    expect(paybackColor(1)).toBe("#22c55e");
    expect(paybackColor(-5)).toBe("#9ca3af");
    expect(paybackColor(5)).toBe("#22c55e");
  });

  it("moves each channel monotonically toward green", () => {
    const samples = [0, 0.25, 0.5, 0.75, 1].map((progress) =>
      paybackColor(progress).slice(1).match(/../g)?.map((hex) => Number.parseInt(hex, 16)) ?? [],
    );

    for (const index of [0, 1, 2]) {
      for (let sample = 1; sample < samples.length; sample += 1) {
        if (index === 1) {
          expect(samples[sample][index]).toBeGreaterThanOrEqual(samples[sample - 1][index]);
        } else {
          expect(samples[sample][index]).toBeLessThanOrEqual(samples[sample - 1][index]);
        }
      }
    }
  });
});

describe("badge copy", () => {
  it("is the three-letter badge", () => {
    expect(PAYBACK_BADGE_TEXT).toBe("CPB");
  });

  it("frames the badge in a fixed dark green", () => {
    expect(PAYBACK_BORDER_COLOR).toBe("#15803d");
  });

  it("keeps the frame visible on the black footer background", () => {
    // The frame's own cells show the footer color, so it must not blend into black.
    expect(contrastRatio(PAYBACK_BORDER_COLOR, "#000000")).toBeGreaterThanOrEqual(3);
  });
});

describe("isCpbEnabled", () => {
  it("is on only for an explicit `cpb: true`", () => {
    expect(isCpbEnabled({ cpb: true })).toBe(true);
  });

  it("stays off when the key is missing", () => {
    expect(isCpbEnabled(undefined)).toBe(false);
    expect(isCpbEnabled({})).toBe(false);
    expect(isCpbEnabled({ language: "Chinese" })).toBe(false);
  });

  it("stays off for any value that is not the boolean true", () => {
    expect(isCpbEnabled({ cpb: false })).toBe(false);
    expect(isCpbEnabled({ cpb: "true" })).toBe(false);
    expect(isCpbEnabled({ cpb: 1 })).toBe(false);
    expect(isCpbEnabled({ cpb: null })).toBe(false);
  });
});

describe("isPaybackComplete", () => {
  it("is complete only at the capped progress", () => {
    const base = [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000)];
    const paid = computePayback(
      [...base, ...Array.from({ length: 200 }, () => assistant(0, 16_000))],
      priceOf,
    );

    expect(paid).toBe(1);
    expect(isPaybackComplete(paid)).toBe(true);
  });

  it("is not complete below 100%, without a compaction, or without prices", () => {
    const partial = computePayback(
      [assistant(20_000, 60_000), handoff(), assistant(10_000, 50_000)],
      priceOf,
    );
    expect(partial).toBeLessThan(1);
    expect(isPaybackComplete(partial)).toBe(false);

    expect(isPaybackComplete(computePayback([assistant(10, 0)], priceOf))).toBe(false);
    expect(isPaybackComplete(undefined)).toBe(false);
  });
});
