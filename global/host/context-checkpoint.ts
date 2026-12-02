/**
 * Context checkpoint: the prompt-token threshold, the prompt measurement, and the
 * instruction that asks the model to stop and report.
 *
 * Pure functions only: the `context` hook reads the session messages and the
 * per-session reminder state, then renders and injects the instruction. The count
 * is the previous request's prompt (uncached input plus cache reads), i.e. the
 * whole context the next request would resend; it is an absolute number, never a
 * fraction of the model window.
 */

/** The token count that triggers a checkpoint when no valid option is configured. */
export const DEFAULT_CONTEXT_CHECKPOINT = 50_000;

/** The configured token count: a positive integer, otherwise the default. */
export function resolveContextCheckpoint(options: unknown): number {
  if (options === null || typeof options !== "object") {
    return DEFAULT_CONTEXT_CHECKPOINT;
  }

  const value = (options as Record<string, unknown>).contextCheckpoint;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value <= 0
  ) {
    return DEFAULT_CONTEXT_CHECKPOINT;
  }
  return value;
}

/** The fields of a session message this module needs; other fields are ignored. */
export type CheckpointMessage = {
  readonly type: string;
  readonly id: string;
  readonly tokens?: {
    readonly input: number;
    readonly cache: { readonly read: number };
  };
};

/** Identifies the current context segment: the id of the latest compaction, or `""` when there is none. */
export function lastCompactionId(
  messages: readonly CheckpointMessage[],
): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.type === "compaction") return message.id;
  }
  return "";
}

/** Prompt tokens of the last assistant message after the latest compaction, or undefined when there is none. */
export function promptTokensAfterLastCompaction(
  messages: readonly CheckpointMessage[],
): number | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.type === "compaction") return undefined;
    if (message.type === "assistant" && message.tokens !== undefined) {
      return message.tokens.input + message.tokens.cache.read;
    }
  }
  return undefined;
}

/** Fill the checkpoint instruction with the measured count and the threshold. */
export function renderContextCheckpoint(
  template: string,
  values: { used: number; threshold: number },
): string {
  return template
    .replace(/<used>/g, String(values.used))
    .replace(/<threshold>/g, String(values.threshold));
}
