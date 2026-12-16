/**
 * Idle plan check loop: after a user turn or an automatic fix turn in a
 * `Discussing` session, check the active plan against the plan contract and
 * inject a synthetic fix instruction when it fails. Consecutive automatic
 * modifications are capped, unchanged plans stop the chain, and a plan hash
 * reuse avoids repeated semantic judging.
 */

import type { Plugin } from "@opencode/plugin";
import { PLUGIN_ID } from "../lib/errors.ts";
import {
  checkPlanContract,
  planJudgeSections,
  planNeedsSemanticCheck,
  planSectionSizeIssues,
} from "../workflow/plan-contract.ts";
import {
  PLAN_DISCUSSION_STATUS,
  locateStatus,
} from "../workflow/status.ts";
import { targetFromMarker } from "../workflow/tasks.ts";
import type { Target } from "../lib/paths.ts";
import { readExisting, resolveProjectRoot, storageKey } from "./session.ts";
import {
  MAX_AUTO_FIX_ROUNDS,
  clearHandoffSuppression,
  clearPendingState,
  planHashOf,
  readIdleState,
  writeIdleState,
} from "./idle-state.ts";
import type { IdleChain, IdleLastCheck, IdleState } from "./idle-state.ts";
import { isRunningCommand } from "./idle-handoff.ts";
import {
  judgePlan,
  sendDiscussConfirmation,
  sendFixInstruction,
} from "./idle-followup.ts";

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

type ActiveTargetLoad =
  | { kind: "abort" }
  | { kind: "clear" }
  | { kind: "ready"; target: Target };

type IdlePreparation =
  | { kind: "abort" }
  | { kind: "clear" }
  | { kind: "unchanged" }
  | {
      kind: "ready";
      target: Target;
      planText: string;
      planHash: string;
      chain?: IdleChain;
    };

type IdleIssuesResult = { lastCheck: IdleLastCheck; issues: string[] };

async function loadActiveTarget(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<ActiveTargetLoad> {
  let session: { parentID?: unknown } | undefined;
  try {
    session = await ctx.session.get({ sessionID });
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the session before the idle plan check (session ${sessionID}):`,
      error,
    );
    return { kind: "abort" };
  }
  if (typeof session?.parentID === "string" && session.parentID.length > 0) {
    return { kind: "clear" };
  }

  let active: unknown;
  try {
    active = await ctx.storage.get(storageKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the activation marker before the idle plan check (session ${sessionID}):`,
      error,
    );
    return { kind: "abort" };
  }
  if (active === undefined || active === null) return { kind: "clear" };

  let projectRoot: string;
  try {
    projectRoot = await resolveProjectRoot(ctx, sessionID);
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to resolve the project root before the idle plan check (session ${sessionID}):`,
      error,
    );
    return { kind: "abort" };
  }
  const target = targetFromMarker(projectRoot, active);
  return target === undefined ? { kind: "clear" } : { kind: "ready", target };
}

async function prepareIdlePlan(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
): Promise<IdlePreparation> {
  const loaded = await loadActiveTarget(ctx, sessionID);
  if (loaded.kind === "abort" || loaded.kind === "clear") return loaded;

  let planText: string | undefined;
  try {
    planText = await readExisting(loaded.target.planAbsolute, "plan");
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] failed to read the plan for the idle plan check (session ${sessionID}):`,
      error,
    );
    return { kind: "abort" };
  }
  if (planText === undefined) return { kind: "clear" };
  if (locateStatus(planText)?.status !== PLAN_DISCUSSION_STATUS) {
    return { kind: "clear" };
  }

  const planHash = planHashOf(planText);
  const chain =
    state.userTurn === false &&
    state.chain !== undefined &&
    state.chain.task === loaded.target.task
      ? state.chain
      : undefined;
  if (
    state.userTurn === false &&
    state.chain !== undefined &&
    state.chain.task !== loaded.target.task
  ) {
    return { kind: "clear" };
  }
  if (chain !== undefined && chain.planHash === planHash) {
    return { kind: "unchanged" };
  }
  return {
    kind: "ready",
    target: loaded.target,
    planText,
    planHash,
    chain,
  };
}

async function resolveIdleIssues(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
  planText: string,
  planHash: string,
): Promise<IdleIssuesResult | undefined> {
  const cached = state.lastCheck;
  if (cached !== undefined && cached.planHash === planHash) {
    return { lastCheck: cached, issues: [...cached.issues] };
  }

  const issues = [...checkPlanContract(planText), ...planSectionSizeIssues(planText)];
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
      if (issues.length === 0) return undefined;
    }
  }
  const lastCheck: IdleLastCheck = {
    planHash,
    pass: issues.length === 0,
    issues,
  };
  return { lastCheck, issues };
}

async function applyIdleCheck(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
  target: Target,
  planHash: string,
  chain: IdleChain | undefined,
  result: IdleIssuesResult,
): Promise<void> {
  const { issues, lastCheck } = result;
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

/**
 * Handle one `session.idle` event. Only a main session with an active task in
 * `Discussing` is checked; everything else clears pending markers without
 * writing to the session.
 */
export async function handleSessionIdle(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<void> {
  if (isRunningCommand(sessionID)) return;
  const state = await readIdleState(ctx, sessionID);
  if (state === undefined) return;
  const handoff = state.handoff;
  if (handoff?.suppressIdle === true) {
    const keepChain = state.userTurn === false && state.chain !== undefined;
    await clearHandoffSuppression(ctx, sessionID, state);
    if (!keepChain) {
      await clearPendingState(ctx, sessionID, state);
      return;
    }
    // An already-started fix chain continues from its stored state.
  }
  if (!state.userTurn && state.chain === undefined) return;

  const prepared = await prepareIdlePlan(ctx, sessionID, state);
  if (prepared.kind === "abort") return;
  if (prepared.kind !== "ready") {
    await clearPendingState(ctx, sessionID, state);
    return;
  }
  const result = await resolveIdleIssues(
    ctx,
    sessionID,
    state,
    prepared.planText,
    prepared.planHash,
  );
  if (result === undefined) {
    await writeIdleState(ctx, sessionID, {
      userTurn: false,
      lastCheck: state.lastCheck,
    });
    return;
  }
  await applyIdleCheck(
    ctx,
    sessionID,
    state,
    prepared.target,
    prepared.planHash,
    prepared.chain,
    result,
  );
}
