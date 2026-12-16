/**
 * Command names, switches and argument parsers shared by the workflow
 * commands. Every parser here only inspects `input.prompt.text`.
 */

import { StopError } from "../lib/errors.ts";

export const START_COMMAND = "plan-start";
export const PLAN_REVIEW_COMMAND = "plan-review";
export const CODE_COMMAND = "code";
export const CODE_REVIEW_COMMAND = "code-review";
export const SEDIMENT_COMMAND = "plan-sediment";
export const CLOSE_COMMAND = "plan-close";
export const FAST_COMPACT_COMMAND = "fast-compact";
export const CODE_AUTO_REVIEW_FLAG = "--auto-review";
export const CODE_AUTO_FAST_REVIEW_FLAG = "--auto-fast-review";
export const CODE_SKIP_PLAN_REVIEW_FLAG = "--skip-plan-review";
export const CLOSE_FORCE_FLAG = "--force";
export const FAST_REVIEW_FLAG = "--fast";
export const SEDIMENT_CONSERVATIVE_FLAG = "--conservative";

/** Commands without switches accept no remaining text; the error points at `/plan-start`. */
export function rejectTaskArgument(command: string, raw: string): void {
  const value = raw.trim();
  if (value.length === 0) return;
  throw new StopError(
    `\`/${command}\` does not accept a task argument (received \`${value}\`); it only uses the current session's active task. Run \`/plan-start <task>\` to activate a task, then run \`/${command}\`.`,
  );
}

type CodeArguments =
  | {
      ok: true;
      autoReview: boolean;
      autoFastReview: boolean;
      skipPlanReview: boolean;
    }
  | { ok: false; reason: string };

/**
 * `/code` only accepts standalone `--auto-review`, `--auto-fast-review` and
 * `--skip-plan-review`; the auto flags cannot appear together. Other text or
 * unknown `--` arguments error out, and repeating the same switch counts once.
 */
export function parseCodeArguments(raw: string): CodeArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let autoReview = false;
  let autoFastReview = false;
  let skipPlanReview = false;

  for (const token of tokens) {
    if (token === CODE_AUTO_REVIEW_FLAG) {
      autoReview = true;
      continue;
    }
    if (token === CODE_AUTO_FAST_REVIEW_FLAG) {
      autoFastReview = true;
      continue;
    }
    if (token === CODE_SKIP_PLAN_REVIEW_FLAG) {
      skipPlanReview = true;
      continue;
    }
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `Unknown argument \`${token}\`; only \`${CODE_AUTO_REVIEW_FLAG}\`, \`${CODE_AUTO_FAST_REVIEW_FLAG}\` and \`${CODE_SKIP_PLAN_REVIEW_FLAG}\` are supported.`,
      };
    }
    return {
      ok: false,
      reason: `Does not accept a task argument (received \`${token}\`); it only uses the current session's active task.`,
    };
  }

  if (autoReview && autoFastReview) {
    return {
      ok: false,
      reason: `\`${CODE_AUTO_REVIEW_FLAG}\` and \`${CODE_AUTO_FAST_REVIEW_FLAG}\` cannot be used together; pick one.`,
    };
  }

  return { ok: true, autoReview, autoFastReview, skipPlanReview };
}

type CloseArguments =
  | { ok: true; force: boolean }
  | { ok: false; reason: string };

/** `/plan-close` only accepts a standalone `--force`; repeats count once. */
export function parseCloseArguments(raw: string): CloseArguments {
  const parsed = parseSingleFlag(raw, CLOSE_FORCE_FLAG);
  if (parsed.ok) return { ok: true, force: parsed.enabled };
  if (parsed.kind === "unknown") {
    return {
      ok: false,
      reason: `Unknown argument \`${parsed.token}\`; only \`${CLOSE_FORCE_FLAG}\` is supported.`,
    };
  }
  return {
    ok: false,
    reason: `Does not accept a task argument (received \`${parsed.token}\`); it only uses the current session's active task.`,
  };
}

type SingleFlagArguments =
  | { ok: true; enabled: boolean }
  | { ok: false; kind: "unknown"; token: string }
  | { ok: false; kind: "text"; token: string };

/** Commands with one optional switch share this parser; repeats count once and the caller words the failures. */
export function parseSingleFlag(raw: string, flag: string): SingleFlagArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let enabled = false;

  for (const token of tokens) {
    if (token === flag) {
      enabled = true;
      continue;
    }
    if (token.startsWith("--")) {
      return { ok: false, kind: "unknown", token };
    }
    return { ok: false, kind: "text", token };
  }

  return { ok: true, enabled };
}

type FastArguments =
  | { ok: true; fast: boolean }
  | { ok: false; reason: string };

/** `/plan-review` and `/code-review` only accept a standalone `--fast`; repeats count once. */
export function parseFastArguments(raw: string): FastArguments {
  const parsed = parseSingleFlag(raw, FAST_REVIEW_FLAG);
  if (parsed.ok) return { ok: true, fast: parsed.enabled };
  if (parsed.kind === "unknown") {
    return {
      ok: false,
      reason: `Unknown argument \`${parsed.token}\`; only \`${FAST_REVIEW_FLAG}\` is supported.`,
    };
  }
  return {
    ok: false,
    reason: `Does not accept a task argument (received \`${parsed.token}\`); it only uses the current session's active task.`,
  };
}

/** Parse failures match the other commands: point at `/plan-start` and send no handoff. */
export function parseFastArgumentsOrStop(command: string, raw: string): boolean {
  const parsed = parseFastArguments(raw);
  if (!parsed.ok) {
    throw new StopError(
      `\`/${command}\` ${parsed.reason} Run \`/plan-start <task>\` to activate a task, then run \`/${command}\`.`,
    );
  }
  return parsed.fast;
}
