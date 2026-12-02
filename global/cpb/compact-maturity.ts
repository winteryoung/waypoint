/**
 * Compaction payback: how much of the cost of rebuilding the prompt prefix after
 * a waypoint compaction has been recovered by the smaller prompt.
 *
 * Only the fixed handoff summary counts (`/fast-compact` and every phase
 * handoff); an automatic or manual `/compact` writes a model summary without the
 * marker line. Each compaction resets the baseline, so the value always covers
 * the most recent one.
 *
 * The ruler is the prompt size just before the compaction: the prompt grows again
 * after it, so comparing against the compacted size would never repay. Using the
 * pre-compaction size only underestimates, never overstates.
 */

/** The fixed handoff summary always carries this line; model-written summaries do not. */
export const HANDOFF_SUMMARY_MARKER = "Triggering command: /";

/** The footer badge's text. */
export const PAYBACK_BADGE_TEXT = "CPB";

/**
 * The vertical lines framing the badge once the compaction has paid for itself.
 * Dark green rather than black: the footer background is black, so the frame
 * must stay clearly darker than the green badge yet readable against the
 * background (contrast 4.2:1 on black, 2.2:1 against the fully green badge).
 */
export const PAYBACK_BORDER_COLOR = "#15803d";

export type PaybackModel = {
  readonly providerID: string;
  readonly id: string;
};

export type PaybackTokens = {
  readonly input: number;
  readonly cache: { readonly read: number };
};

/** The fields of a session message the payback needs; other fields are ignored. */
export type PaybackMessage = {
  readonly type: string;
  readonly summary?: string;
  readonly model?: PaybackModel;
  readonly tokens?: PaybackTokens;
};

/** Per-million-token prices in USD, for one model at one prompt size. */
export type PaybackPrices = {
  readonly input: number;
  readonly cacheRead: number;
};

export type PriceLookup = (
  model: PaybackModel,
  promptTokens: number,
) => PaybackPrices | undefined;

const TOKENS_PER_MILLION = 1_000_000;
const GRAY = [0x9c, 0xa3, 0xaf] as const;
const GREEN = [0x22, 0xc5, 0x5e] as const;

export function isHandoffCompaction(message: PaybackMessage): boolean {
  return (
    message.type === "compaction" &&
    typeof message.summary === "string" &&
    message.summary.includes(HANDOFF_SUMMARY_MARKER)
  );
}

/** `prompt` in the billing sense: uncached input plus cache reads. */
export function promptTokens(tokens: PaybackTokens): number {
  return tokens.input + tokens.cache.read;
}

function lastAssistantPrompt(
  messages: readonly PaybackMessage[],
  before: number,
): number | undefined {
  for (let index = before - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.type === "assistant" && message.tokens !== undefined) {
      return promptTokens(message.tokens);
    }
  }
  return undefined;
}

/**
 * Payback progress of the most recent handoff compaction, in `[0, 1]`.
 *
 * The cost is the first turn after the compaction at uncached input prices; each
 * turn saves at cache-read prices the tokens its prompt is shorter than the
 * pre-compaction baseline. Returns undefined when there is no handoff
 * compaction, no turn on either side of it, or a price is missing.
 */
export function computePayback(
  messages: readonly PaybackMessage[],
  priceFor: PriceLookup,
): number | undefined {
  let compactionIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isHandoffCompaction(messages[index])) {
      compactionIndex = index;
      break;
    }
  }
  if (compactionIndex === -1) return undefined;

  const baseline = lastAssistantPrompt(messages, compactionIndex);
  if (baseline === undefined) return undefined;

  let cost: number | undefined;
  let saved = 0;
  for (let index = compactionIndex + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.type !== "assistant" || message.tokens === undefined) continue;
    if (message.model === undefined) return undefined;

    const prompt = promptTokens(message.tokens);
    const prices = priceFor(message.model, prompt);
    if (prices === undefined) return undefined;

    if (cost === undefined) {
      cost = (message.tokens.input * prices.input) / TOKENS_PER_MILLION;
    }
    saved +=
      (Math.max(0, baseline - prompt) * prices.cacheRead) / TOKENS_PER_MILLION;
  }

  if (cost === undefined || cost <= 0) return undefined;
  return Math.min(1, saved / cost);
}

/** Linear interpolation from gray (`0`) to green (`1`) as a `#rrggbb` color. */
export function paybackColor(progress: number): string {
  const clamped = Math.min(1, Math.max(0, progress));
  const channels = GRAY.map((value, index) =>
    Math.round(value + (GREEN[index] - value) * clamped)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${channels.join("")}`;
}

/**
 * Whether the compaction has paid for itself: `computePayback` caps at `1`, so
 * "complete" needs no second threshold. An undefined progress (no compaction, no
 * prices) is not complete in the sense used here, but the badge is hidden then.
 */
export function isPaybackComplete(progress: number | undefined): boolean {
  return progress === 1;
}

/**
 * Whether the plugin options enable the badge. It is off by default: only an
 * explicit `cpb: true` turns it on, and every other value (including `"true"`)
 * leaves it off. The structural type keeps the module free of a host import and
 * accepts the options record the TUI context hands over.
 */
export function isCpbEnabled(
  options: Readonly<Record<string, unknown>> | undefined,
): boolean {
  return options?.cpb === true;
}
