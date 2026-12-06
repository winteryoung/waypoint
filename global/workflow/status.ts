/**
 * The plan's `> Workflow status` line: locate the status value and decide the
 * plan review / coding / implementation review / knowledge capture / close gates.
 *
 * Read-only text parsing; it does not touch files. All offsets are based on the
 * full content passed in, so BOM, line endings (`\r\n` / `\n`), colon style and
 * whitespace are preserved verbatim.
 */

/** Status order across the workflow; the only place the sequence is defined. */
export const STATUS_SEQUENCE = [
  "Discussing",
  "Plan review",
  "Plan approved",
  "Implementing",
  "Implementation review",
  "Implementation approved",
  "Knowledge captured",
] as const;

/** Plan review gate entry status; `/plan-review` accepts it and advances. */
export const PLAN_DISCUSSION_STATUS: string = STATUS_SEQUENCE[0];
/** Plan review in progress: written by `/plan-review` on start, and by the plugin on pass. */
export const PLAN_REVIEWING_STATUS: string = STATUS_SEQUENCE[1];
/** Plan review passed: entry status of the coding gate. */
export const PLAN_APPROVED_STATUS: string = STATUS_SEQUENCE[2];
/** Written after the coding gate lets through; a second `/code` also accepts it. */
export const CODING_STATUS: string = STATUS_SEQUENCE[3];
/** Implementation review in progress: written by `/code-review` on start, and by the plugin on pass. */
export const IMPLEMENTATION_REVIEWING_STATUS: string = STATUS_SEQUENCE[4];
/** Knowledge capture gate: written by a human; `/plan-sediment` only accepts it. */
export const SEDIMENT_STATUS: string = STATUS_SEQUENCE[5];
/** Delete gate: written by the prompt at the end of knowledge capture; `/plan-close` only accepts it. */
export const CLOSE_STATUS: string = STATUS_SEQUENCE[6];

/** The `> Workflow status` line may start with a BOM; only the first match counts. */
const STATUS_LINE_PATTERN = /^(\uFEFF)?>\s*Workflow status\s*([：:])\s*/;

export type StatusLocation = {
  /** Status value with surrounding whitespace trimmed; an empty value yields an empty string. */
  status: string;
  /** Inclusive start offset of the value in the full content. */
  start: number;
  /** Exclusive end offset of the value in the full content. */
  end: number;
};

/** Gate decision: continue when it passes, otherwise stop with the next step to take. */
export type StatusDecision =
  | { action: "continue" }
  | { action: "stop"; reason: string };

/** Coding and review gates: on continue, `next` names the status to write; absent when already there. */
export type CodeDecision =
  | { action: "continue"; next?: string }
  | { action: "stop"; reason: string };

/** Locate the first `> Workflow status` line in the full content; undefined when missing. */
export function locateStatus(content: string): StatusLocation | undefined {
  let offset = 0;

  while (offset <= content.length) {
    const newline = content.indexOf("\n", offset);
    const lineEnd = newline === -1 ? content.length : newline;
    const line = content.slice(offset, lineEnd);
    const match = STATUS_LINE_PATTERN.exec(line);

    if (match) {
      const valueStart = offset + match[0].length;
      // Trim only trailing whitespace (including the `\r` of CRLF); that whitespace stays after `end`.
      const value = line.slice(match[0].length).replace(/\s+$/, "");
      return { status: value, start: valueStart, end: valueStart + value.length };
    }

    if (newline === -1) break;
    offset = newline + 1;
  }

  return undefined;
}

function missingLine(): StatusDecision {
  return {
    action: "stop",
    reason:
      "The plan is missing its `> Workflow status` line. Stopped without writing or deleting any files; add the line and run again.",
  };
}

function emptyStatus(): StatusDecision {
  return {
    action: "stop",
    reason:
      "The plan's `> Workflow status` value is empty. Stopped without writing or deleting any files; write the current status and run again.",
  };
}

/** Replace only the located value `[start, end)`; every other byte (BOM, line ending, colon, whitespace) is preserved. */
export function replaceStatus(
  content: string,
  location: StatusLocation,
  value: string,
): string {
  return content.slice(0, location.start) + value + content.slice(location.end);
}

/** The `> Review baseline` line may start with a BOM; only the first match counts. */
const BASELINE_LINE_PATTERN = /^(\uFEFF)?>\s*Review baseline\s*([：:])\s*/;

export type BaselineLocation = {
  /** Baseline value with surrounding whitespace trimmed; an empty value yields an empty string. */
  baseline: string;
  /** Inclusive start offset of the value in the full content. */
  start: number;
  /** Exclusive end offset of the value in the full content. */
  end: number;
};

/** Locate the first `> Review baseline` line in the full content; undefined when missing. */
export function locateBaseline(content: string): BaselineLocation | undefined {
  let offset = 0;

  while (offset <= content.length) {
    const newline = content.indexOf("\n", offset);
    const lineEnd = newline === -1 ? content.length : newline;
    const line = content.slice(offset, lineEnd);
    const match = BASELINE_LINE_PATTERN.exec(line);

    if (match) {
      const valueStart = offset + match[0].length;
      const baseline = line.slice(match[0].length).replace(/\s+$/, "");
      return {
        baseline,
        start: valueStart,
        end: valueStart + baseline.length,
      };
    }

    if (newline === -1) break;
    offset = newline + 1;
  }

  return undefined;
}

/** Replace only the located baseline value; every other byte is preserved. */
export function replaceBaseline(
  content: string,
  location: BaselineLocation,
  value: string,
): string {
  return content.slice(0, location.start) + value + content.slice(location.end);
}

/**
 * Insert a `> Review baseline:` line directly after the located status line, using
 * that line's own terminator, for a plan that has no baseline line yet.
 */
export function insertBaselineAfterStatus(
  content: string,
  status: StatusLocation,
  value: string,
): string {
  const newline = content.indexOf("\n", status.end);
  const line = `> Review baseline: ${value}`;

  if (newline === -1) {
    return `${content}\n${line}`;
  }

  const eol = content[newline - 1] === "\r" ? "\r\n" : "\n";
  const at = newline + 1;
  return content.slice(0, at) + line + eol + content.slice(at);
}

/**
 * Plan review gate: `Discussing` continues and asks to write `Plan review`;
 * `Plan review` continues without rewriting; `Plan approved` re-opens review and
 * asks to write `Plan review` again. Statuses past review stop and point the way:
 * `Implementing` to `/code`, `Implementation review` to `/code-review`,
 * `Implementation approved` to `/plan-sediment`, and `Knowledge captured` to
 * closing.
 */
export function decidePlanReview(status: string | undefined): CodeDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (status === PLAN_DISCUSSION_STATUS) {
    return { action: "continue", next: PLAN_REVIEWING_STATUS };
  }

  if (status === PLAN_REVIEWING_STATUS) return { action: "continue" };

  if (status === PLAN_APPROVED_STATUS) {
    return { action: "continue", next: PLAN_REVIEWING_STATUS };
  }

  if (status === CODING_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${CODING_STATUS}\`; plan review already passed and coding is in progress. Run \`/code\` to continue. Stopped without writing any files.`,
    };
  }

  if (status === IMPLEMENTATION_REVIEWING_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${IMPLEMENTATION_REVIEWING_STATUS}\`; plan review already passed and implementation review is in progress. Run \`/code-review\`. Stopped without writing any files.`,
    };
  }

  if (status === SEDIMENT_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${SEDIMENT_STATUS}\`; implementation review already passed. Run \`/plan-sediment\` to capture knowledge. Stopped without writing any files.`,
    };
  }

  if (status === CLOSE_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${CLOSE_STATUS}\`; the task is complete. Run \`/plan-close\` to delete the task files. Stopped without writing any files.`,
    };
  }

  return {
    action: "stop",
    reason: `The status is \`${status}\`; only \`${PLAN_DISCUSSION_STATUS}\`, \`${PLAN_REVIEWING_STATUS}\` or \`${PLAN_APPROVED_STATUS}\` can start plan review. For a new task run \`/plan-start\` first; if the plan already passed review, run \`/code\`. Stopped without writing any files.`,
  };
}

/**
 * Implementation review gate: `Implementing` continues and asks to write
 * `Implementation review`; `Implementation review` continues without rewriting;
 * `Implementation approved` re-opens review (a small change was made directly)
 * and asks to write `Implementation review` again. `Knowledge captured` points
 * to closing; `Discussing` / `Plan review` point to `/plan-review`, and
 * `Plan approved` points to `/code`.
 */
export function decideCodeReview(status: string | undefined): CodeDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (status === CODING_STATUS) {
    return { action: "continue", next: IMPLEMENTATION_REVIEWING_STATUS };
  }

  if (status === IMPLEMENTATION_REVIEWING_STATUS) return { action: "continue" };

  if (status === SEDIMENT_STATUS) {
    return { action: "continue", next: IMPLEMENTATION_REVIEWING_STATUS };
  }

  if (status === CLOSE_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${CLOSE_STATUS}\`; knowledge capture is complete. Run \`/plan-close\` to delete the task files. Stopped without writing any files.`,
    };
  }

  if (status === PLAN_DISCUSSION_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${PLAN_DISCUSSION_STATUS}\`; coding has not started. Run \`/plan-review\` to review the plan first. Stopped without writing any files.`,
    };
  }

  if (status === PLAN_REVIEWING_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${PLAN_REVIEWING_STATUS}\`; plan review is still in progress. Run \`/plan-review\`. Stopped without writing any files.`,
    };
  }

  if (status === PLAN_APPROVED_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${PLAN_APPROVED_STATUS}\`; coding has not started. Run \`/code\` to start coding. Stopped without writing any files.`,
    };
  }

  return {
    action: "stop",
    reason: `The status is \`${status}\`; only \`${CODING_STATUS}\` or \`${IMPLEMENTATION_REVIEWING_STATUS}\` can start implementation review. Run \`/code\` to finish coding. Stopped without writing any files.`,
  };
}

/**
 * Coding gate: `Plan approved` continues and asks to write `Implementing`;
 * `Implementing` continues without rewriting; a reviewing status points back to
 * `Implementing`; `Implementation approved` asks for a direct small change and a
 * `/code-review` rerun instead; `Knowledge captured` points to closing.
 * `skipPlanReview` (the `--skip-plan-review` switch) also lets `Discussing` and
 * `Plan review` start coding and asks to write `Implementing`.
 */
export function decideCode(
  status: string | undefined,
  skipPlanReview = false,
): CodeDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (
    skipPlanReview &&
    (status === PLAN_DISCUSSION_STATUS || status === PLAN_REVIEWING_STATUS)
  ) {
    return { action: "continue", next: CODING_STATUS };
  }

  if (status === PLAN_APPROVED_STATUS) {
    return { action: "continue", next: CODING_STATUS };
  }

  if (status === CODING_STATUS) return { action: "continue" };

  if (status === CLOSE_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${CLOSE_STATUS}\`; coding and knowledge capture are both complete. Run \`/plan-close\` to delete the task files. Stopped without writing any files.`,
    };
  }

  if (status === IMPLEMENTATION_REVIEWING_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${status}\`; the coding phase is over. To keep coding, set the status back to \`${CODING_STATUS}\`; otherwise continue the review flow. Stopped without writing any files.`,
    };
  }

  if (status === SEDIMENT_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${SEDIMENT_STATUS}\`; implementation review already passed. For a small change, edit the files directly and run \`/code-review\` to reopen implementation review; otherwise run \`/plan-sediment\` to capture knowledge. Stopped without writing any files.`,
    };
  }

  return {
    action: "stop",
    reason: `The status is \`${status}\`; only \`${PLAN_APPROVED_STATUS}\` or \`${CODING_STATUS}\` can start coding. Finish plan review, write the status \`${PLAN_APPROVED_STATUS}\`, then run \`/code\`. Stopped without writing any files.`,
  };
}

/**
 * Knowledge capture gate: `Implementation approved` continues; `Knowledge captured`
 * means it is already done and points to `/plan-close`; every other status stops
 * and asks a human to advance the status to `Implementation approved`.
 */
export function decideSediment(status: string | undefined): StatusDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (status === SEDIMENT_STATUS) return { action: "continue" };

  if (status === CLOSE_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${CLOSE_STATUS}\`; knowledge capture is complete. Run \`/plan-close\` to delete the task files. Stopped without writing any files.`,
    };
  }

  return {
    action: "stop",
    reason: `The status is \`${status}\`; only \`${SEDIMENT_STATUS}\` can start knowledge capture. Have a human advance the status to \`${SEDIMENT_STATUS}\`, then run \`/plan-sediment\`. Stopped without writing any files.`,
  };
}

/**
 * Delete gate: `Knowledge captured` continues; `Implementation approved` stops
 * before knowledge capture; every other status stops too.
 */
export function decideClose(status: string | undefined): StatusDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (status === CLOSE_STATUS) return { action: "continue" };

  if (status === SEDIMENT_STATUS) {
    return {
      action: "stop",
      reason: `The status is \`${SEDIMENT_STATUS}\`; knowledge has not been captured yet. Run \`/plan-sediment\` first; it resolves the open items, sets both sections to \`- None\`, and writes the status \`${CLOSE_STATUS}\`. Commit, then run \`/plan-close\`. Stopped without writing or deleting any files.`,
    };
  }

  return {
    action: "stop",
    reason: `The status is \`${status}\`; only \`${CLOSE_STATUS}\` can close the task. Finish implementation review and knowledge capture, write the status \`${CLOSE_STATUS}\`, then run \`/plan-close\`. Stopped without writing or deleting any files.`,
  };
}
