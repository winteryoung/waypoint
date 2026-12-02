/**
 * Outbound context budget: truncate oversized `read` / `shell` results at fixed
 * limits and, for those same tools only, replace a repeated result with a
 * pointer to its first occurrence once it is large enough to be worth it.
 * Historical assistant reasoning is sent as stored, untouched.
 *
 * The transform is pure and deterministic: the same message list always yields
 * the same output, nothing reads the clock or external state, and the dedupe
 * pass never rewrites the first occurrence, so the cached prefix stays stable.
 * Callers must not write the result back to session storage; it only shapes one
 * request.
 */

export const READ_TOOL_NAME = "read";
export const SHELL_TOOL_NAME = "shell";
/** A `read` result longer than this many numbered lines is cut after the last kept line. */
export const READ_MAX_LINES = 300;
/** A `shell` result longer than this many characters keeps its head and tail. */
export const SHELL_MAX_CHARS = 8_000;
/** Kept characters at each end; with the marker the output stays under `SHELL_MAX_CHARS`, so a second pass is a no-op. */
const SHELL_HEAD_CHARS = 3_900;
const SHELL_TAIL_CHARS = 3_900;
/**
 * A repeated result is replaced only at or above this many characters, and only
 * for `read` / `shell`. The pointer is about 250 characters, so a shorter
 * payload would make the request bigger; one-line `edit` / `write` receipts
 * carry state, not data, and a pointer loses that.
 */
export const DUPLICATE_MIN_CHARS = 1_000;

/** `read` prefixes every file line with its original number and a colon. */
const READ_LINE_PATTERN = /^(\d+): /;
const MARKER_PREFIX = "[waypoint]";
/** Pointer text is prefixed so a second pass does not dedupe the pointers themselves. */
const DUPLICATE_PREFIX = `${MARKER_PREFIX} duplicate`;

/** The text a tool result exposes to the model; undefined when the shape is unknown or empty. */
function payloadOf(result: unknown): string | undefined {
  if (typeof result !== "object" || result === null) return undefined;
  const record = result as { type?: unknown; value?: unknown };

  if (record.type === "text" || record.type === "error") {
    return typeof record.value === "string" && record.value.length > 0
      ? record.value
      : undefined;
  }

  if (record.type === "json") {
    const text = JSON.stringify(record.value);
    return typeof text === "string" && text.length > 0 ? text : undefined;
  }

  if (record.type === "content" && Array.isArray(record.value)) {
    const texts: string[] = [];
    for (const item of record.value) {
      if (typeof item !== "object" || item === null) return undefined;
      const part = item as { type?: unknown; text?: unknown };
      if (part.type !== "text" || typeof part.text !== "string") return undefined;
      texts.push(part.text);
    }
    return texts.length > 0 ? texts.join("\n") : undefined;
  }

  return undefined;
}

/** Whether the payload is one text block, the only shape truncation rewrites in place. */
function isSingleTextPayload(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  const record = result as { type?: unknown; value?: unknown };
  if (record.type === "text" || record.type === "error") {
    return typeof record.value === "string";
  }
  if (record.type === "content" && Array.isArray(record.value)) {
    return record.value.length === 1;
  }
  return false;
}

/** Replace a single text block's text; other shapes are returned unchanged. */
function withText(result: unknown, text: string): unknown {
  const record = result as { type?: unknown; value?: unknown };
  if (record.type === "text" || record.type === "error") {
    return { ...record, value: text };
  }
  if (
    record.type === "content" &&
    Array.isArray(record.value) &&
    record.value.length === 1
  ) {
    return { ...record, value: [{ ...(record.value[0] as object), text }] };
  }
  return result;
}

/** Cut a `read` result after the 300th numbered line, keeping the file's own line numbers. */
function truncateRead(text: string): string {
  const lines = text.split("\n");
  const numbered: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (READ_LINE_PATTERN.test(lines[index])) numbered.push(index);
  }
  if (numbered.length <= READ_MAX_LINES) return text;

  const lastKept = numbered[READ_MAX_LINES - 1];
  const firstDropped = lines[numbered[READ_MAX_LINES]];
  const nextLine = READ_LINE_PATTERN.exec(firstDropped)?.[1] ?? "?";
  const omitted = numbered.length - READ_MAX_LINES;

  return [
    lines.slice(0, lastKept + 1).join("\n"),
    `${MARKER_PREFIX} ${omitted} more lines omitted; the file's line numbers are unchanged. Continue with \`read\` using offset=${nextLine}.`,
  ].join("\n");
}

/** Keep the first and last stretch of a long `shell` result and count what was dropped. */
function truncateShell(text: string): string {
  if (text.length <= SHELL_MAX_CHARS) return text;

  const head = text.slice(0, SHELL_HEAD_CHARS);
  const tail = text.slice(text.length - SHELL_TAIL_CHARS);
  const omitted = text.length - SHELL_HEAD_CHARS - SHELL_TAIL_CHARS;

  return [
    head,
    `${MARKER_PREFIX} ${omitted} characters omitted between the two kept parts. Re-run with a narrower command to see them.`,
    tail,
  ].join("\n");
}

/** A pointer that is unique per call and stable across requests. */
function duplicatePointer(id: string, firstID: string): string {
  const here = id.length > 0 ? ` for tool call \`${id}\`` : "";
  const first =
    firstID.length > 0 ? ` (first shown for tool call \`${firstID}\`)` : "";
  return `${DUPLICATE_PREFIX}${here}: identical to an earlier tool result${first}; omitted to save context. Re-run the tool if you need it again.`;
}

/** Whether a repeated result may be replaced by a pointer: a data tool and a payload worth the swap. */
function dedupeEligible(name: string, payload: string): boolean {
  return (
    (name === READ_TOOL_NAME || name === SHELL_TOOL_NAME) &&
    payload.length >= DUPLICATE_MIN_CHARS
  );
}

function transformPart(part: unknown, firstSeen: Map<string, string>): unknown {
  if (typeof part !== "object" || part === null) return part;
  const record = part as {
    type?: unknown;
    name?: unknown;
    id?: unknown;
    result?: unknown;
  };

  if (record.type !== "tool-result") return part;

  const payload = payloadOf(record.result);
  if (payload === undefined || payload.startsWith(DUPLICATE_PREFIX)) {
    return part;
  }

  const id = typeof record.id === "string" ? record.id : "";
  const name = typeof record.name === "string" ? record.name : "";

  if (dedupeEligible(name, payload)) {
    const firstID = firstSeen.get(payload);
    if (firstID !== undefined) {
      return {
        ...record,
        result: { type: "text", value: duplicatePointer(id, firstID) },
      };
    }
    firstSeen.set(payload, id);
  }

  if (!isSingleTextPayload(record.result)) return part;
  if (name === READ_TOOL_NAME) {
    const text = truncateRead(payload);
    return text === payload
      ? part
      : { ...record, result: withText(record.result, text) };
  }
  if (name === SHELL_TOOL_NAME) {
    const text = truncateShell(payload);
    return text === payload
      ? part
      : { ...record, result: withText(record.result, text) };
  }
  return part;
}

function transformMessage(
  message: unknown,
  firstSeen: Map<string, string>,
): unknown {
  if (typeof message !== "object" || message === null) return message;
  const record = message as { content?: unknown };
  if (!Array.isArray(record.content)) return message;

  const content: unknown[] = [];
  let changed = false;
  for (const part of record.content) {
    const next = transformPart(part, firstSeen);
    if (next !== part) changed = true;
    content.push(next);
  }

  return changed ? { ...record, content } : message;
}

/**
 * Apply the whole outbound budget to one request's message list. Returns the
 * original array when nothing changes, so callers can skip the assignment.
 */
export function applyContextBudget<T>(messages: readonly T[]): T[] {
  const firstSeen = new Map<string, string>();
  let changed = false;
  const output = messages.map((message) => {
    const next = transformMessage(message, firstSeen);
    if (next !== message) changed = true;
    return next as T;
  });
  return changed ? output : (messages as T[]);
}
