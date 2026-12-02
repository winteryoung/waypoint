/**
 * Hooks: `context` visibility, the `compaction` handoff summary, and marker cleanup.
 *
 * The handoff summary depends on the task module via `targetFromMarker`, so it
 * lives here rather than in the session module; this module only depends on
 * `session` / `tasks` and below and does not reference commands or the message tool.
 */

import type { Plugin } from "@opencode/plugin";
import { applyContextBudget } from "./context-budget.ts";
import {
  lastCompactionId,
  promptTokensAfterLastCompaction,
  renderContextCheckpoint,
  resolveContextCheckpoint,
} from "./context-checkpoint.ts";
import type { CheckpointMessage } from "./context-checkpoint.ts";
import { PLUGIN_ID, StopError, errorMessage } from "../lib/errors.ts";
import {
  DEFAULT_LANGUAGE,
  renderLanguageInstruction,
  resolveLanguage,
} from "./language.ts";
import {
  fillPrompt,
  readConventions,
  readPrompt,
} from "../lib/plugin-files.ts";
import {
  MESSAGE_TOOL_NAME,
  clearAutoFastMarker,
  clearCompactionMarker,
  clearContextCheckpointMarker,
  compactionKey,
  compactionMarkerFrom,
  contextCheckpointKey,
  contextCheckpointMarkerFrom,
  isFreshMarker,
  readExisting,
  resolveProjectRoot,
  storageKey,
} from "./session.ts";
import type { CompactionMarker } from "./session.ts";
import { targetFromMarker } from "../workflow/tasks.ts";
import { locateStatus } from "../workflow/status.ts";

const GOAL_HEADING = "Goal";
const SUMMARY_SECTION_PATTERN = /^##\s+(.+?)\s*$/;
/** A Goal that is still the template's single-line placeholder, not real content. */
const PLACEHOLDER_GOAL_PATTERN = /^<[^<>\r\n]+>$/;
const UNWRITTEN_GOAL =
  "(the goal is not written yet; this round starts a new discussion)";

/** Whether a Goal section is still the template's single-line placeholder, not real content. */
export function isPlaceholderGoal(goal: string): boolean {
  return PLACEHOLDER_GOAL_PATTERN.test(goal);
}

/** Take the raw text under `## <heading>` up to the next level-two heading; undefined when the section is absent. */
export function extractSection(text: string, heading: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => {
    const match = SUMMARY_SECTION_PATTERN.exec(line);
    return match !== null && match[1] === heading;
  });
  if (start === -1) return undefined;

  const collected: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (SUMMARY_SECTION_PATTERN.test(line)) break;
    collected.push(line);
  }
  return collected.join("\n").trim();
}

/**
 * The compaction summary is assembled by the plugin and sends no model request:
 * the template is `prompts/handoff-summary.md`, and the only material is the task,
 * status, paths and the plan's raw "Goal" text, so it is deterministic and testable.
 * Anything outside plan/memory is lost, so the summary always points at the files.
 */
function renderHandoffSummary(
  template: string,
  input: {
    task: string;
    command: string;
    status: string | undefined;
    planAbsolute: string;
    memoryAbsolute: string;
    planText: string;
  },
): string {
  const goal = extractSection(input.planText, GOAL_HEADING);
  return fillPrompt(template, {
    task: input.task,
    status: input.status === undefined ? "missing" : `\`${input.status}\``,
    command: input.command,
    plan: input.planAbsolute,
    memory: input.memoryAbsolute,
    goal:
      goal === undefined
        ? `(the plan has no \`## ${GOAL_HEADING}\` section)`
        : isPlaceholderGoal(goal)
          ? UNWRITTEN_GOAL
          : goal,
  });
}

/** Restore the plan from the marker; a task mismatch or unreadable file returns undefined so the caller falls back to the default summary. */
async function buildHandoffSummary(
  ctx: Plugin.Context,
  sessionID: string,
  marker: CompactionMarker,
): Promise<string | undefined> {
  const projectRoot = await resolveProjectRoot(ctx, sessionID);
  const active = await ctx.storage.get(storageKey(sessionID));
  const target = targetFromMarker(projectRoot, active);
  if (target === undefined || target.task !== marker.task) return undefined;

  const planText = await readExisting(target.planAbsolute, "plan");
  if (planText === undefined) return undefined;

  const template = await readPrompt("handoff-summary.md", "template");

  const summary = renderHandoffSummary(template, {
    task: target.task,
    command: marker.command,
    status: locateStatus(planText)?.status,
    planAbsolute: target.planAbsolute,
    memoryAbsolute: target.memoryAbsolute,
    planText,
  });

  return summary;
}

/**
 * Measure the prompt and decide whether this request gets a checkpoint.
 *
 * The count is the last assistant turn's prompt after the latest compaction; a
 * segment (the latest compaction id) is reported once. `undefined` means no
 * checkpoint: under the threshold, already reported, or unreadable — a read
 * failure is logged and skipped so the request still completes (fail open).
 */
async function contextCheckpoint(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<{ instruction: string; segment: string } | undefined> {
  let messages: readonly CheckpointMessage[];
  try {
    messages = await ctx.session.context({ sessionID });
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] cannot read the session messages, skipping the context checkpoint (session ${sessionID}):`,
      error,
    );
    return undefined;
  }

  const segment = lastCompactionId(messages);
  let stored: unknown;
  try {
    stored = await ctx.storage.get(contextCheckpointKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] cannot read the context checkpoint marker, skipping it (session ${sessionID}):`,
      error,
    );
    return undefined;
  }
  if (contextCheckpointMarkerFrom(stored)?.segment === segment) return undefined;

  const used = promptTokensAfterLastCompaction(messages);
  const threshold = resolveContextCheckpoint(ctx.options);
  if (used === undefined || used < threshold) return undefined;

  let template: string;
  try {
    template = await readPrompt("context-checkpoint.md", "prompt");
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] cannot read the context checkpoint instruction, skipping it (session ${sessionID}):`,
      error,
    );
    return undefined;
  }

  return {
    instruction: renderContextCheckpoint(template, { used, threshold }),
    segment,
  };
}

/**
 * `waypoint_message` is only visible in sessions with an activation marker. This
 * session has one → inject the conventions, plus the interaction language
 * instruction when a non-default language is configured, plus the context
 * checkpoint instruction when the prompt crosses the threshold, keep the tool, and
 * reshape the outbound messages; this session has none but the parent session
 * (only one level is checked) has one → keep the tool and reshape too; neither →
 * remove the tool and leave the messages alone; looking up the parent or reading
 * the parent marker fails → keep the tool and leave the messages alone (fail open).
 *
 * A failed read of this session's marker or the conventions throws and stops this
 * request: without the conventions, never let the model run bare. A failed read of
 * the language instruction or the checkpoint measurement is logged and skipped,
 * because the conventions alone still keep the workflow safe.
 * The marker is written by `/plan-start`, removed by `/plan-close`, and reclaimed
 * by `session.deleted`; task files are not checked here.
 *
 * The outbound budget only reshapes waypoint sessions and their subagents, so
 * ordinary OpenCode sessions keep their native request shape.
 */
export async function registerContextHook(
  ctx: Plugin.Context,
): Promise<void> {
  await ctx.session.hook("context", async (event) => {
    let active: unknown;
    try {
      active = await ctx.storage.get(storageKey(event.sessionID));
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] cannot read the activation marker, stopping this request:`,
        error,
      );
      throw new StopError(
        `Cannot read the workflow activation marker; stopped this request: ${errorMessage(error)}`,
      );
    }

    const ownActive = active !== undefined && active !== null;

    if (!ownActive) {
      const parentActive = await parentHasActiveMarker(ctx, event.sessionID);
      if (parentActive === false) {
        delete event.tools[MESSAGE_TOOL_NAME];
        return;
      }
      // A subagent of a waypoint session carries the same workflow context; budget it too.
      if (parentActive === true) {
        event.messages = applyContextBudget(event.messages);
      }
      return;
    }

    // Only waypoint sessions (and their subagents) are reshaped; ordinary sessions are left alone.
    event.messages = applyContextBudget(event.messages);

    let conventions: string;
    try {
      conventions = await readConventions();
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] cannot read the plugin conventions, stopping this request:`,
        error,
      );
      throw new StopError(
        `The plan conventions are unavailable; stopped this request: ${errorMessage(error)}`,
      );
    }

    const language = resolveLanguage(ctx.options);
    let languageInstruction: string | undefined;
    if (language !== DEFAULT_LANGUAGE) {
      try {
        const template = await readPrompt("interaction-language.md", "prompt");
        languageInstruction = renderLanguageInstruction(template, language);
      } catch (error) {
        console.error(
          `[${PLUGIN_ID}] cannot read the interaction language instruction, skipping it:`,
          error,
        );
      }
    }

    const checkpoint = await contextCheckpoint(ctx, event.sessionID);

    const hasConventions = event.system.some(
      (part) => part.type === "text" && part.text === conventions,
    );
    const hasLanguage =
      languageInstruction === undefined ||
      event.system.some(
        (part) => part.type === "text" && part.text === languageInstruction,
      );
    const hasCheckpoint =
      checkpoint === undefined ||
      event.system.some(
        (part) => part.type === "text" && part.text === checkpoint.instruction,
      );
    if (hasConventions && hasLanguage && hasCheckpoint) return;

    if (!hasConventions) {
      event.system.push({ type: "text", text: conventions });
    }
    if (languageInstruction !== undefined && !hasLanguage) {
      event.system.push({ type: "text", text: languageInstruction });
    }
    if (checkpoint !== undefined) {
      if (!hasCheckpoint) {
        event.system.push({ type: "text", text: checkpoint.instruction });
      }
      try {
        await ctx.storage.set(contextCheckpointKey(event.sessionID), {
          segment: checkpoint.segment,
        });
      } catch (error) {
        console.error(
          `[${PLUGIN_ID}] cannot write the context checkpoint marker, skipping it (session ${event.sessionID}):`,
          error,
        );
      }
    }
  });
}

/**
 * Check only one level of parent session for an activation marker. A lookup or
 * read failure returns undefined, and the `context` hook keeps the tool (fail
 * open), so one metadata failure does not cut off the coding subagent's channel.
 */
async function parentHasActiveMarker(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<boolean | undefined> {
  let parentID: unknown;
  try {
    const session = await ctx.session.get({ sessionID });
    parentID = session?.parentID;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the session parent, keeping ${MESSAGE_TOOL_NAME} (session ${sessionID}):`,
      error,
    );
    return undefined;
  }

  if (typeof parentID !== "string" || parentID.length === 0) return false;

  try {
    const active = await ctx.storage.get(storageKey(parentID));
    return active !== undefined && active !== null;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the parent session's activation marker, keeping ${MESSAGE_TOOL_NAME} (session ${parentID}):`,
      error,
    );
    return undefined;
  }
}

/**
 * `compaction` hook: use our own summary only when the one-shot marker matches and
 * has not expired, and delete the marker afterwards (success or failure). A missing
 * marker means a user's manual `/compact` or an automatic compaction when context
 * is full, so `result` is left alone; a summary-generation throw, a malformed
 * marker or a task mismatch all fall back to the default summary (fail open), so
 * compaction never fails.
 *
 * Hook events carry no inbox `inputID`, so items cannot be correlated precisely;
 * correlation relies on the marker plus expiry, and the residual risk is described
 * in the plan's external contracts.
 */
export async function registerCompactionHook(
  ctx: Plugin.Context,
): Promise<void> {
  await ctx.session.hook("compaction", async (event) => {
    const { sessionID } = event;
    let stored: unknown;
    try {
      stored = await ctx.storage.get(compactionKey(sessionID));
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] failed to read the compaction marker, using the default summary (session ${sessionID}):`,
        error,
      );
      return;
    }
    if (stored === undefined || stored === null) return;

    const marker = compactionMarkerFrom(stored);
    if (marker === undefined || !isFreshMarker(marker, Date.now())) {
      await clearCompactionMarker(ctx, sessionID);
      return;
    }

    try {
      const summary = await buildHandoffSummary(ctx, sessionID, marker);
      if (summary !== undefined) event.result = { summary };
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] failed to build the compaction summary, falling back to the default (session ${sessionID}):`,
        error,
      );
    } finally {
      await clearCompactionMarker(ctx, sessionID);
    }
  });
}

/**
 * Activation marker lifetime follows the session: storage has no TTL, so writing
 * without reclaiming would grow with historical sessions. The auto fast review and
 * context checkpoint markers also follow session deletion; the compaction marker
 * also follows the end of compaction: `ended` / `failed` mean this compaction
 * already has a result, and a leftover marker would only give the next manual
 * compaction a fixed summary.
 */
export function startMarkerCleanupWatch(ctx: Plugin.Context): () => void {
  const markerWatch = new AbortController();
  void watchMarkerEvents();

  async function watchMarkerEvents(): Promise<void> {
    try {
      for await (const event of ctx.event.subscribe({
        types: [
          "session.deleted",
          "session.compaction.ended",
          "session.compaction.failed",
        ],
        signal: markerWatch.signal,
      })) {
        const sessionID = event.data.sessionID;
        if (typeof sessionID !== "string") continue;

        if (event.type === "session.deleted") {
          try {
            await ctx.storage.remove(storageKey(sessionID));
          } catch (error) {
            console.error(
              `[${PLUGIN_ID}] failed to clear the activation marker (session ${sessionID}):`,
              error,
            );
          }
          await clearAutoFastMarker(ctx, sessionID);
          await clearContextCheckpointMarker(ctx, sessionID);
        }
        await clearCompactionMarker(ctx, sessionID);
      }
    } catch (error) {
      if (markerWatch.signal.aborted) return;
      console.error(
        `[${PLUGIN_ID}] failed to subscribe to session events; markers will not be reclaimed on session deletion or compaction end:`,
        error,
      );
    }
  }

  return () => {
    markerWatch.abort();
  };
}
