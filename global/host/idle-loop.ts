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
import type { Target } from "../lib/paths.ts";
import { readExisting, resolveProjectRoot, storageKey } from "./session.ts";
import type { SyntheticInput } from "./session.ts";

export const IDLE_STORAGE_PREFIX = "idle/";
export const MAX_AUTO_FIX_ROUNDS = 2;
export const IDLE_FIX_DESCRIPTION = "Waypoint plan contract check";
export const IDLE_DISCUSS_DESCRIPTION = "Waypoint discussion plan check";
/** Marks the judge request so the generate hook can isolate it from the session transcript. */
export const PLAN_JUDGE_MARKER = "<!-- waypoint-idle-plan-judge -->";
/** Upper bound on synthetic prompt hashes remembered for one command handoff. */
const MAX_HANDOFF_PROMPT_HASHES = 8;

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

type IdleHandoff = {
  suppressIdle: boolean;
  syntheticHashes: string[];
};

type IdleState = {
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

function withoutHandoff(state: IdleState): IdleState {
  const copy: IdleState = { ...state };
  delete copy.handoff;
  return copy;
}

async function updateHandoff(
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

/** In-flight command executions in this process; prompt events during them are ignored. */
const runningCommands = new Map<string, number>();

function enterRunningCommand(sessionID: string): void {
  runningCommands.set(sessionID, (runningCommands.get(sessionID) ?? 0) + 1);
}

function leaveRunningCommand(sessionID: string): void {
  const remaining = (runningCommands.get(sessionID) ?? 1) - 1;
  if (remaining <= 0) runningCommands.delete(sessionID);
  else runningCommands.set(sessionID, remaining);
}

function withSyntheticRecording(
  ctx: Plugin.Context,
  hashes: string[],
): Plugin.Context {
  const session = new Proxy(ctx.session, {
    get(target, prop) {
      if (prop === "synthetic") {
        return async (input: SyntheticInput) => {
          hashes.push(planHashOf(input.text));
          return target.synthetic(input);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === "session") return session;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export type CommandHandoff = {
  ctx: Plugin.Context;
  end: (succeeded: boolean) => Promise<void>;
};

/**
 * Mark a waypoint command execution: while it runs, prompt events do not count
 * as user turns. A successful command persists the handoff suppression and the
 * content hashes of the synthetic prompts it sent, so the handoff turn's prompt
 * and idle events can be ignored across a reload; a failed command writes
 * nothing and leaves no suppression behind.
 */
export async function beginCommandHandoff(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<CommandHandoff> {
  enterRunningCommand(sessionID);
  const hashes: string[] = [];
  let ended = false;

  return {
    ctx: withSyntheticRecording(ctx, hashes),
    end: async (succeeded: boolean) => {
      if (ended) return;
      ended = true;
      leaveRunningCommand(sessionID);
      if (!succeeded) return;
      const syntheticHashes = [...new Set(hashes)].slice(
        -MAX_HANDOFF_PROMPT_HASHES,
      );
      await updateHandoff(ctx, sessionID, () => ({
        suppressIdle: true,
        syntheticHashes,
      }));
    },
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

  const issues = checkPlanContract(planText);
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

async function clearHandoffSuppression(
  ctx: Plugin.Context,
  sessionID: string,
  state: IdleState,
): Promise<void> {
  await writeIdleState(ctx, sessionID, withoutHandoff(state));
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
  if ((runningCommands.get(sessionID) ?? 0) > 0) return;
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
  if ((runningCommands.get(sessionID) ?? 0) > 0) return;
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

/**
 * The `prompt` hook marks real user turns and clears command suppression; the
 * `generate` hook isolates the semantic judge request from the session context
 * because `session.generate` otherwise reads the current session transcript.
 */
export async function registerIdleLoop(ctx: Plugin.Context): Promise<void> {
  await ctx.session.hook("prompt", async (event) => {
    await handlePromptEvent(ctx, event.sessionID, event.prompt.text);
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
