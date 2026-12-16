/**
 * Host event and hook wiring for the idle plan check: prompt classification,
 * semantic judge isolation, the experimental.idle hook and the session.deleted
 * watch.
 */

import type { Plugin } from "@opencode/plugin";
import { PLUGIN_ID } from "../lib/errors.ts";
import { targetFromMarker } from "../workflow/tasks.ts";
import { readExisting, resolveProjectRoot, storageKey } from "./session.ts";
import {
  PLAN_JUDGE_MARKER,
  clearHandoffSuppression,
  idleKey,
  planHashOf,
  readIdleState,
  writeIdleState,
} from "./idle-state.ts";
import type { IdleState } from "./idle-state.ts";
import { isRunningCommand } from "./idle-handoff.ts";
import { handleSessionIdle } from "./idle-plan.ts";

function messageContainsJudgeMarker(message: unknown): boolean {
  if (typeof message !== "object" || message === null) return false;
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content.includes(PLAN_JUDGE_MARKER);
  if (!Array.isArray(content)) return false;
  return content.some(
    (part) =>
      typeof part === "object" &&
      part !== null &&
      typeof (part as { text?: unknown }).text === "string" &&
      (part as { text: string }).text.includes(PLAN_JUDGE_MARKER),
  );
}

async function planHashAtUserTurn(
  ctx: Plugin.Context,
  sessionID: string,
  active: unknown,
): Promise<string | undefined> {
  try {
    const projectRoot = await resolveProjectRoot(ctx, sessionID);
    const target = targetFromMarker(projectRoot, active);
    if (target === undefined) return undefined;
    const planText = await readExisting(target.planAbsolute, "plan");
    return planText === undefined ? undefined : planHashOf(planText);
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the plan at the start of the user turn (session ${sessionID}):`,
      error,
    );
    return undefined;
  }
}

async function readActiveForPrompt(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<{ active: unknown } | undefined> {
  let active: unknown;
  try {
    active = await ctx.storage.get(storageKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the activation marker for the idle plan check (session ${sessionID}):`,
      error,
    );
    return undefined;
  }
  if (active === undefined || active === null) return undefined;
  return { active };
}

async function recordUserTurn(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
  active: unknown,
): Promise<void> {
  const turn = (state.turn ?? 0) + 1;
  const turnPlanHash = await planHashAtUserTurn(ctx, sessionID, active);
  await writeIdleState(ctx, sessionID, {
    userTurn: true,
    turn,
    turnPlanHash,
    lastCheck: state.lastCheck,
  });
}

/**
 * A prompt event is ignored while its command is running or when it matches a
 * synthetic handoff prompt recorded by that command. Any other prompt is a real
 * user turn: leftover handoff suppression is cleared and the turn is recorded.
 */
async function handlePromptEvent(
  ctx: Plugin.Context,
  sessionID: string,
  text: string,
): Promise<void> {
  if (isRunningCommand(sessionID)) return;
  const state = await readIdleState(ctx, sessionID);
  if (state === undefined) return;
  const handoff = state.handoff;
  const promptHash = planHashOf(text);
  if (
    handoff?.suppressIdle === true &&
    handoff.syntheticHashes.includes(promptHash)
  ) {
    return;
  }
  if (handoff?.suppressIdle === true) {
    await clearHandoffSuppression(ctx, sessionID, state);
  }
  const marker = await readActiveForPrompt(ctx, sessionID);
  if (marker === undefined) return;
  await recordUserTurn(ctx, sessionID, state, marker.active);
}

async function runIdleCheck(ctx: Plugin.Context, sessionID: string): Promise<void> {
  try {
    await handleSessionIdle(ctx, sessionID);
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] idle plan check failed (session ${sessionID}):`,
      error,
    );
  }
}

async function clearIdleState(ctx: Plugin.Context, sessionID: string): Promise<void> {
  try {
    await ctx.storage.remove(idleKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to clear the idle plan-check state (session ${sessionID}):`,
      error,
    );
  }
}

/**
 * The `prompt` hook marks real user turns and clears command suppression; the
 * `experimental.idle` hook runs the plan check before the session goes idle so
 * an injected follow-up runs in the same execution; the `generate` hook
 * isolates the semantic judge request from the session context because
 * `session.generate` otherwise reads the current session transcript.
 */
export async function registerIdleLoop(ctx: Plugin.Context): Promise<void> {
  await ctx.session.hook("prompt", async (event) => {
    await handlePromptEvent(ctx, event.sessionID, event.prompt.text);
  });

  await ctx.session.hook("experimental.idle", async (event) => {
    if (typeof event.sessionID !== "string") return;
    await runIdleCheck(ctx, event.sessionID);
  });

  await ctx.session.hook("generate", async (event) => {
    if (!Array.isArray(event.messages)) return;
    const judgeMessages = event.messages.filter(messageContainsJudgeMarker);
    if (judgeMessages.length === 0) return;
    event.messages = judgeMessages;
    event.system = [];
    event.tools = {};
  });
}

/** Subscribe to `session.deleted`; returns a cleanup function. */
export function startIdleLoopWatch(ctx: Plugin.Context): () => void {
  const watch = new AbortController();
  void (async () => {
    try {
      for await (const event of ctx.event.subscribe({
        types: ["session.deleted"],
        signal: watch.signal,
      })) {
        const sessionID = event.data.sessionID;
        if (typeof sessionID !== "string") continue;
        await clearIdleState(ctx, sessionID);
      }
    } catch (error) {
      if (watch.signal.aborted) return;
      console.error(
        `[${PLUGIN_ID}] failed to subscribe to session deletion events; idle state will not be cleared on session deletion:`,
        error,
      );
    }
  })();

  return () => {
    watch.abort();
  };
}
