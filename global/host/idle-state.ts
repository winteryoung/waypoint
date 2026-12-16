/**
 * Persistent idle plan-check state: constants, parsing, serialization and
 * storage access for the per-session marker.
 */

import type { Plugin } from "@opencode/plugin";
import { createHash } from "node:crypto";
import { PLUGIN_ID } from "../lib/errors.ts";

export const IDLE_STORAGE_PREFIX = "idle/";
export const MAX_AUTO_FIX_ROUNDS = 2;
export const IDLE_FIX_DESCRIPTION = "Waypoint plan contract check";
export const IDLE_DISCUSS_DESCRIPTION = "Waypoint discussion plan check";
/** Marks the judge request so the generate hook can isolate it from the session transcript. */
export const PLAN_JUDGE_MARKER = "<!-- waypoint-idle-plan-judge -->";
/** Upper bound on synthetic prompt hashes remembered for one command handoff. */
export const MAX_HANDOFF_PROMPT_HASHES = 8;

/** Session-scoped storage key for the idle-turn marker and automatic fix state. */
export function idleKey(sessionID: string): string {
  return `${IDLE_STORAGE_PREFIX}${sessionID}`;
}

export type IdleChain = {
  task: string;
  planHash: string;
  rounds: number;
};

export type IdleLastCheck = {
  planHash: string;
  pass: boolean;
  issues: string[];
};

export type IdleHandoff = {
  suppressIdle: boolean;
  syntheticHashes: string[];
};

export type IdleState = {
  userTurn: boolean;
  turn?: number;
  turnPlanHash?: string;
  confirmSentTurn?: number;
  chain?: IdleChain;
  lastCheck?: IdleLastCheck;
  handoff?: IdleHandoff;
};

function emptyHandoff(): IdleHandoff {
  return { suppressIdle: false, syntheticHashes: [] };
}

function isEmptyHandoff(handoff: IdleHandoff): boolean {
  return !handoff.suppressIdle && handoff.syntheticHashes.length === 0;
}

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

function parseChain(value: unknown): IdleChain | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const chain = value as { task?: unknown; planHash?: unknown; rounds?: unknown };
  if (
    typeof chain.task !== "string" ||
    chain.task.length === 0 ||
    typeof chain.planHash !== "string" ||
    chain.planHash.length === 0 ||
    typeof chain.rounds !== "number" ||
    !Number.isInteger(chain.rounds) ||
    chain.rounds < 1
  ) {
    return undefined;
  }
  return { task: chain.task, planHash: chain.planHash, rounds: chain.rounds };
}

function parseLastCheck(value: unknown): IdleLastCheck | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const lastCheck = value as { planHash?: unknown; pass?: unknown; issues?: unknown };
  if (
    typeof lastCheck.planHash !== "string" ||
    lastCheck.planHash.length === 0 ||
    typeof lastCheck.pass !== "boolean" ||
    !Array.isArray(lastCheck.issues) ||
    !lastCheck.issues.every((issue) => typeof issue === "string")
  ) {
    return undefined;
  }
  return {
    planHash: lastCheck.planHash,
    pass: lastCheck.pass,
    issues: [...(lastCheck.issues as string[])],
  };
}

function parseHandoff(value: unknown): IdleHandoff | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const handoff = value as { suppressIdle?: unknown; syntheticHashes?: unknown };
  const hashes = handoff.syntheticHashes;
  if (
    typeof handoff.suppressIdle !== "boolean" ||
    !Array.isArray(hashes) ||
    !hashes.every((hash) => typeof hash === "string")
  ) {
    return undefined;
  }
  return {
    suppressIdle: handoff.suppressIdle,
    syntheticHashes: [...(hashes as string[])],
  };
}

function parseIdleState(value: unknown): IdleState {
  if (typeof value !== "object" || value === null) return { userTurn: false };
  const record = value as Record<string, unknown>;
  const state: IdleState = {
    userTurn: record.userTurn === true,
    ...parseTurnFields(record),
  };
  const chain = parseChain(record.chain);
  if (chain !== undefined) state.chain = chain;
  const lastCheck = parseLastCheck(record.lastCheck);
  if (lastCheck !== undefined) state.lastCheck = lastCheck;
  const handoff = parseHandoff(record.handoff);
  if (handoff !== undefined) state.handoff = handoff;
  return state;
}

type SerializedIdleState = {
  userTurn: boolean;
  turn?: number;
  turnPlanHash?: string;
  confirmSentTurn?: number;
  chain?: { task: string; planHash: string; rounds: number };
  lastCheck?: { planHash: string; pass: boolean; issues: string[] };
  handoff?: { suppressIdle: boolean; syntheticHashes: string[] };
};

function serializeState(state: IdleState): SerializedIdleState {
  const payload: SerializedIdleState = { userTurn: state.userTurn };
  if (state.turn !== undefined) payload.turn = state.turn;
  if (state.turnPlanHash !== undefined) payload.turnPlanHash = state.turnPlanHash;
  if (state.confirmSentTurn !== undefined) {
    payload.confirmSentTurn = state.confirmSentTurn;
  }
  if (state.chain !== undefined) {
    payload.chain = { ...state.chain };
  }
  if (state.lastCheck !== undefined) {
    payload.lastCheck = {
      planHash: state.lastCheck.planHash,
      pass: state.lastCheck.pass,
      issues: [...state.lastCheck.issues],
    };
  }
  if (state.handoff !== undefined) {
    payload.handoff = {
      suppressIdle: state.handoff.suppressIdle,
      syntheticHashes: [...state.handoff.syntheticHashes],
    };
  }
  return payload;
}

export async function readIdleState(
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

export async function writeIdleState(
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

export function withoutHandoff(state: IdleState): IdleState {
  const copy: IdleState = { ...state };
  delete copy.handoff;
  return copy;
}

export async function updateHandoff(
  ctx: Plugin.Context,
  sessionID: string,
  update: (handoff: IdleHandoff) => IdleHandoff | undefined,
): Promise<void> {
  const state = await readIdleState(ctx, sessionID);
  if (state === undefined) return;
  const next = update(state.handoff ?? emptyHandoff());
  const nextState = withoutHandoff(state);
  if (next !== undefined && !isEmptyHandoff(next)) nextState.handoff = next;
  await writeIdleState(ctx, sessionID, nextState);
}

export async function clearPendingState(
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

export async function clearHandoffSuppression(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
): Promise<void> {
  await writeIdleState(ctx, sessionID, withoutHandoff(state));
}

export function planHashOf(plan: string): string {
  return createHash("sha256").update(plan, "utf8").digest("hex");
}
