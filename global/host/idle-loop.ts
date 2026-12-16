/**
 * Idle plan check loop: after a user turn or an automatic fix turn in a
 * `Discussing` session, check the active plan against the plan contract and
 * inject a synthetic fix instruction when it fails. Consecutive automatic
 * modifications are capped, unchanged plans stop the chain, and a plan hash
 * reuse avoids repeated semantic judging.
 */

import type { Plugin } from "@opencode/plugin";
import { createHash } from "node:crypto";
import { PLUGIN_ID } from "../lib/errors.ts";
import { fillPrompt, readConventions, readPrompt } from "../lib/plugin-files.ts";
import {
  checkPlanContract,
  parseJudgeResponse,
  planJudgeContract,
  planJudgeSections,
  planNeedsSemanticCheck,
} from "../workflow/plan-contract.ts";
import type { PlanJudgeSections, PlanJudgeVerdict } from "../workflow/plan-contract.ts";
import {
  PLAN_DISCUSSION_STATUS,
  locateStatus,
} from "../workflow/status.ts";
import { targetFromMarker } from "../workflow/tasks.ts";
import { readExisting, resolveProjectRoot, storageKey } from "./session.ts";

export const IDLE_STORAGE_PREFIX = "idle/";
export const MAX_AUTO_FIX_ROUNDS = 2;
export const IDLE_FIX_DESCRIPTION = "Waypoint plan contract check";
export const IDLE_DISCUSS_DESCRIPTION = "Waypoint discussion plan check";
/** Marks the judge request so the generate hook can isolate it from the session transcript. */
export const PLAN_JUDGE_MARKER = "<!-- waypoint-idle-plan-judge -->";

/** Session-scoped storage key for the idle-turn marker and automatic fix state. */
export function idleKey(sessionID: string): string {
  return `${IDLE_STORAGE_PREFIX}${sessionID}`;
}

type IdleChain = {
  task: string;
  planHash: string;
  rounds: number;
};

type IdleLastCheck = {
  planHash: string;
  pass: boolean;
  issues: string[];
};

type IdleState = {
  userTurn: boolean;
  turn?: number;
  turnPlanHash?: string;
  confirmSentTurn?: number;
  chain?: IdleChain;
  lastCheck?: IdleLastCheck;
};

type TurnFields = Pick<IdleState, "turn" | "turnPlanHash" | "confirmSentTurn">;

function parseTurnFields(record: Record<string, unknown>): TurnFields {
  const fields: TurnFields = {};
  if (
    typeof record.turn === "number" &&
    Number.isInteger(record.turn) &&
    record.turn >= 0
  ) {
    fields.turn = record.turn;
  }
  if (typeof record.turnPlanHash === "string" && record.turnPlanHash.length > 0) {
    fields.turnPlanHash = record.turnPlanHash;
  }
  if (
    typeof record.confirmSentTurn === "number" &&
    Number.isInteger(record.confirmSentTurn) &&
    record.confirmSentTurn >= 0
  ) {
    fields.confirmSentTurn = record.confirmSentTurn;
  }
  return fields;
}

function parseIdleState(value: unknown): IdleState {
  const empty: IdleState = { userTurn: false };
  if (typeof value !== "object" || value === null) return empty;

  const record = value as Record<string, unknown>;
  const state: IdleState = {
    userTurn: record.userTurn === true,
    ...parseTurnFields(record),
  };

  if (typeof record.chain === "object" && record.chain !== null) {
    const chain = record.chain as {
      task?: unknown;
      planHash?: unknown;
      rounds?: unknown;
    };
    if (
      typeof chain.task === "string" &&
      chain.task.length > 0 &&
      typeof chain.planHash === "string" &&
      chain.planHash.length > 0 &&
      typeof chain.rounds === "number" &&
      Number.isInteger(chain.rounds) &&
      chain.rounds >= 1
    ) {
      state.chain = {
        task: chain.task,
        planHash: chain.planHash,
        rounds: chain.rounds,
      };
    }
  }

  if (typeof record.lastCheck === "object" && record.lastCheck !== null) {
    const lastCheck = record.lastCheck as {
      planHash?: unknown;
      pass?: unknown;
      issues?: unknown;
    };
    if (
      typeof lastCheck.planHash === "string" &&
      lastCheck.planHash.length > 0 &&
      typeof lastCheck.pass === "boolean" &&
      Array.isArray(lastCheck.issues) &&
      lastCheck.issues.every((issue) => typeof issue === "string")
    ) {
      state.lastCheck = {
        planHash: lastCheck.planHash,
        pass: lastCheck.pass,
        issues: [...(lastCheck.issues as string[])],
      };
    }
  }

  return state;
}

type SerializedIdleState = {
  userTurn: boolean;
  turn?: number;
  turnPlanHash?: string;
  confirmSentTurn?: number;
  chain?: { task: string; planHash: string; rounds: number };
  lastCheck?: { planHash: string; pass: boolean; issues: string[] };
};

function serializeState(state: IdleState): SerializedIdleState {
  const payload: SerializedIdleState = { userTurn: state.userTurn };
  if (state.turn !== undefined) payload.turn = state.turn;
  if (state.turnPlanHash !== undefined) payload.turnPlanHash = state.turnPlanHash;
  if (state.confirmSentTurn !== undefined) {
    payload.confirmSentTurn = state.confirmSentTurn;
  }
  if (state.chain !== undefined) {
    payload.chain = {
      task: state.chain.task,
      planHash: state.chain.planHash,
      rounds: state.chain.rounds,
    };
  }
  if (state.lastCheck !== undefined) {
    payload.lastCheck = {
      planHash: state.lastCheck.planHash,
      pass: state.lastCheck.pass,
      issues: [...state.lastCheck.issues],
    };
  }
  return payload;
}

async function readIdleState(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<IdleState | undefined> {
  try {
    return parseIdleState(await ctx.storage.get(idleKey(sessionID)));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the idle plan-check state (session ${sessionID}):`,
      error,
    );
    return undefined;
  }
}

async function writeIdleState(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
): Promise<boolean> {
  try {
    await ctx.storage.set(idleKey(sessionID), serializeState(state));
    return true;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to write the idle plan-check state (session ${sessionID}):`,
      error,
    );
    return false;
  }
}

/**
 * In-memory markers shared by the command wrapper, the prompt hook and the
 * `session.idle` listener. A command triggered handoff explicitly suppresses
 * the next idle check; a real user prompt clears that suppression.
 */
const commandExecutionCounts = new Map<string, number>();
const suppressedIdleSessions = new Set<string>();

/**
 * Mark a waypoint command execution: while it runs, prompt events do not count
 * as user turns, and a successful command leaves the next idle check suppressed
 * so its handoff cannot start the automatic fix loop.
 */
export function beginCommandHandoff(sessionID: string): (succeeded: boolean) => void {
  suppressedIdleSessions.add(sessionID);
  commandExecutionCounts.set(
    sessionID,
    (commandExecutionCounts.get(sessionID) ?? 0) + 1,
  );
  let ended = false;

  return (succeeded: boolean) => {
    if (ended) return;
    ended = true;
    if (!succeeded) suppressedIdleSessions.delete(sessionID);
    const remaining = (commandExecutionCounts.get(sessionID) ?? 1) - 1;
    if (remaining <= 0) commandExecutionCounts.delete(sessionID);
    else commandExecutionCounts.set(sessionID, remaining);
  };
}

async function clearPendingState(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
): Promise<void> {
  if (!state.userTurn && state.chain === undefined) return;
  await writeIdleState(ctx, sessionID, {
    userTurn: false,
    lastCheck: state.lastCheck,
  });
}

function planHashOf(plan: string): string {
  return createHash("sha256").update(plan, "utf8").digest("hex");
}

async function judgePlan(
  ctx: Plugin.Context,
  sessionID: string,
  sections: PlanJudgeSections,
): Promise<PlanJudgeVerdict> {
  const [template, conventions] = await Promise.all([
    readPrompt("plan-idle-judge.md", "prompt"),
    readConventions(),
  ]);
  const prompt = `${PLAN_JUDGE_MARKER}\n${fillPrompt(template, {
    conventions: planJudgeContract(conventions),
    goal: sections.goal,
    requirements: sections.requirements,
    approach: sections.approach,
  })}`;
  const result = await ctx.session.generate({ sessionID, prompt });
  const verdict = parseJudgeResponse(
    typeof result?.text === "string" ? result.text : "",
  );
  if (verdict === undefined) {
    throw new Error(
      `Unrecognized semantic judge response: ${JSON.stringify(result?.text ?? "")}`,
    );
  }
  return verdict;
}

async function sendPlanFollowUp(
  ctx: Plugin.Context,
  sessionID: string,
  description: string,
  planAbsolute: string,
  memoryAbsolute: string,
  details: string,
  instruction: string,
): Promise<boolean> {
  try {
    const template = await readPrompt("plan-idle-fix.md", "prompt");
    const text = fillPrompt(template, {
      plan: planAbsolute,
      memory: memoryAbsolute,
      details,
      instruction,
    });
    await ctx.session.synthetic({
      sessionID,
      text,
      description,
      resume: true,
      delivery: "queue",
    });
    return true;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to send the plan follow-up (session ${sessionID}):`,
      error,
    );
    return false;
  }
}

async function sendFixInstruction(
  ctx: Plugin.Context,
  sessionID: string,
  planAbsolute: string,
  memoryAbsolute: string,
  issues: readonly string[],
): Promise<boolean> {
  return sendPlanFollowUp(
    ctx,
    sessionID,
    IDLE_FIX_DESCRIPTION,
    planAbsolute,
    memoryAbsolute,
    `Problems:\n\n${issues.map((issue) => `- ${issue}`).join("\n")}`,
    [
      "Fix the plan now:",
      "",
      "1. Read the plan file above, then edit only that plan file to resolve every problem listed.",
      "2. Keep the plan's `> Workflow status` line unchanged and preserve every valid section and item that is not listed as a problem.",
      "3. Do not modify other files, do not run workflow commands, and do not call `waypoint_message`.",
      "4. Reply briefly with what you changed, then wait for the automatic re-check.",
    ].join("\n"),
  );
}

async function sendDiscussConfirmation(
  ctx: Plugin.Context,
  sessionID: string,
  planAbsolute: string,
  memoryAbsolute: string,
): Promise<boolean> {
  return sendPlanFollowUp(
    ctx,
    sessionID,
    IDLE_DISCUSS_DESCRIPTION,
    planAbsolute,
    memoryAbsolute,
    "This turn's discussion did not change the plan. Re-check whether the discussion produced anything that must be recorded in the plan: open questions belong in `## Open decisions`, settled conclusions in the matching sections.",
    [
      "Check the plan now:",
      "",
      "1. Read the plan file above.",
      "2. If the discussion produced something to record, edit only the plan file to add it and keep the `> Workflow status` line unchanged.",
      "3. If nothing needs recording, do not modify any files.",
      "4. Do not run workflow commands and do not call `waypoint_message`.",
      "5. Reply briefly with what you changed, or confirm that no plan change is needed.",
    ].join("\n"),
  );
}

async function confirmDiscussionIfNeeded(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
  planHash: string,
  planAbsolute: string,
  memoryAbsolute: string,
  lastCheck: IdleLastCheck,
): Promise<boolean> {
  if (
    !state.userTurn ||
    state.turn === undefined ||
    state.turnPlanHash === undefined ||
    state.turnPlanHash !== planHash ||
    state.confirmSentTurn === state.turn
  ) {
    return false;
  }

  const sent = await sendDiscussConfirmation(
    ctx,
    sessionID,
    planAbsolute,
    memoryAbsolute,
  );
  await writeIdleState(
    ctx,
    sessionID,
    sent
      ? {
          userTurn: false,
          turn: state.turn,
          turnPlanHash: state.turnPlanHash,
          confirmSentTurn: state.turn,
          lastCheck,
        }
      : { userTurn: false, lastCheck },
  );
  return true;
}

/**
 * Handle one `session.idle` event. Only a main session with an active task in
 * `Discussing` is checked; everything else clears pending markers without
 * writing to the session.
 */
export async function handleSessionIdle(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<void> {
  if (suppressedIdleSessions.delete(sessionID)) {
    const state = await readIdleState(ctx, sessionID);
    if (state === undefined || state.chain === undefined || state.userTurn) {
      if (state !== undefined) await clearPendingState(ctx, sessionID, state);
      return;
    }
    // An already-started fix chain continues from its stored state.
  }

  const state = await readIdleState(ctx, sessionID);
  if (state === undefined) return;
  if (!state.userTurn && state.chain === undefined) return;

  let session: { parentID?: unknown } | undefined;
  try {
    session = await ctx.session.get({ sessionID });
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the session before the idle plan check (session ${sessionID}):`,
      error,
    );
    return;
  }
  if (typeof session?.parentID === "string" && session.parentID.length > 0) {
    await clearPendingState(ctx, sessionID, state);
    return;
  }

  let active: unknown;
  try {
    active = await ctx.storage.get(storageKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the activation marker before the idle plan check (session ${sessionID}):`,
      error,
    );
    return;
  }
  if (active === undefined || active === null) {
    await clearPendingState(ctx, sessionID, state);
    return;
  }

  let projectRoot: string;
  try {
    projectRoot = await resolveProjectRoot(ctx, sessionID);
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to resolve the project root before the idle plan check (session ${sessionID}):`,
      error,
    );
    return;
  }

  const target = targetFromMarker(projectRoot, active);
  if (target === undefined) {
    await clearPendingState(ctx, sessionID, state);
    return;
  }

  let planText: string | undefined;
  try {
    planText = await readExisting(target.planAbsolute, "plan");
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the plan for the idle plan check (session ${sessionID}):`,
      error,
    );
    return;
  }
  if (planText === undefined) {
    await clearPendingState(ctx, sessionID, state);
    return;
  }

  if (locateStatus(planText)?.status !== PLAN_DISCUSSION_STATUS) {
    await clearPendingState(ctx, sessionID, state);
    return;
  }

  const planHash = planHashOf(planText);
  const chain =
    state.userTurn === false &&
    state.chain !== undefined &&
    state.chain.task === target.task
      ? state.chain
      : undefined;
  if (
    state.userTurn === false &&
    state.chain !== undefined &&
    state.chain.task !== target.task
  ) {
    await clearPendingState(ctx, sessionID, state);
    return;
  }

  // The model did not modify the plan since the last automatic fix round: stop the chain.
  if (chain !== undefined && chain.planHash === planHash) {
    await writeIdleState(ctx, sessionID, {
      userTurn: false,
      lastCheck: state.lastCheck,
    });
    return;
  }

  let lastCheck = state.lastCheck;
  let issues: string[];

  if (lastCheck !== undefined && lastCheck.planHash === planHash) {
    issues = [...lastCheck.issues];
  } else {
    issues = checkPlanContract(planText);
    if (planNeedsSemanticCheck(planText)) {
      try {
        const verdict = await judgePlan(
          ctx,
          sessionID,
          planJudgeSections(planText),
        );
        if (!verdict.pass) {
          issues.push(`Semantic contract: ${verdict.feedback}`);
        }
      } catch (error) {
        console.error(
          `[${PLUGIN_ID}] semantic plan check failed (session ${sessionID}):`,
          error,
        );
        if (issues.length === 0) {
          await writeIdleState(ctx, sessionID, {
            userTurn: false,
            lastCheck: state.lastCheck,
          });
          return;
        }
      }
    }
    lastCheck = {
      planHash,
      pass: issues.length === 0,
      issues,
    };
  }

  if (issues.length === 0) {
    const handled = await confirmDiscussionIfNeeded(
      ctx,
      sessionID,
      state,
      planHash,
      target.planAbsolute,
      target.memoryAbsolute,
      lastCheck,
    );
    if (!handled) {
      await writeIdleState(ctx, sessionID, { userTurn: false, lastCheck });
    }
    return;
  }

  const roundsAlready = chain?.rounds ?? 0;
  if (roundsAlready >= MAX_AUTO_FIX_ROUNDS) {
    await writeIdleState(ctx, sessionID, { userTurn: false, lastCheck });
    return;
  }

  const injected = await sendFixInstruction(
    ctx,
    sessionID,
    target.planAbsolute,
    target.memoryAbsolute,
    issues,
  );
  const rounds = roundsAlready + 1;
  await writeIdleState(
    ctx,
    sessionID,
    injected
      ? {
          userTurn: false,
          lastCheck,
          chain: { task: target.task, planHash, rounds },
        }
      : { userTurn: false, lastCheck },
  );
}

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

/**
 * The `prompt` hook marks real user turns and clears command suppression; the
 * `generate` hook isolates the semantic judge request from the session context
 * because `session.generate` otherwise reads the current session transcript.
 */
export async function registerIdleLoop(ctx: Plugin.Context): Promise<void> {
  await ctx.session.hook("prompt", async (event) => {
    const { sessionID } = event;
    if (
      (commandExecutionCounts.get(sessionID) ?? 0) > 0 ||
      suppressedIdleSessions.has(sessionID)
    ) {
      return;
    }

    let active: unknown;
    try {
      active = await ctx.storage.get(storageKey(sessionID));
    } catch (error) {
      console.error(
        `[${PLUGIN_ID}] failed to read the activation marker for the idle plan check (session ${sessionID}):`,
        error,
      );
      return;
    }
    if (active === undefined || active === null) return;

    const state = (await readIdleState(ctx, sessionID)) ?? { userTurn: false };
    const turn = (state.turn ?? 0) + 1;
    const turnPlanHash = await planHashAtUserTurn(ctx, sessionID, active);
    await writeIdleState(ctx, sessionID, {
      userTurn: true,
      turn,
      turnPlanHash,
      lastCheck: state.lastCheck,
    });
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

/** Subscribe to `session.idle` and `session.deleted`; returns a cleanup function. */
export function startIdleLoopWatch(ctx: Plugin.Context): () => void {
  const watch = new AbortController();
  void (async () => {
    try {
      for await (const event of ctx.event.subscribe({
        types: ["session.idle", "session.deleted"],
        signal: watch.signal,
      })) {
        const sessionID = event.data.sessionID;
        if (typeof sessionID !== "string") continue;

        if (event.type === "session.deleted") {
          suppressedIdleSessions.delete(sessionID);
          commandExecutionCounts.delete(sessionID);
          try {
            await ctx.storage.remove(idleKey(sessionID));
          } catch (error) {
            console.error(
              `[${PLUGIN_ID}] failed to clear the idle plan-check state (session ${sessionID}):`,
              error,
            );
          }
          continue;
        }

        if (event.type === "session.idle") {
          try {
            await handleSessionIdle(ctx, sessionID);
          } catch (error) {
            console.error(
              `[${PLUGIN_ID}] idle plan check failed (session ${sessionID}):`,
              error,
            );
          }
        }
      }
    } catch (error) {
      if (watch.signal.aborted) return;
      console.error(
        `[${PLUGIN_ID}] failed to subscribe to session idle events; automatic plan checks are disabled:`,
        error,
      );
    }
  })();

  return () => {
    watch.abort();
  };
}
