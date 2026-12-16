/**
 * The `/plan-start` command: argument parsing, target parsing, template
 * validation, task activation and the initial handoff.
 */

import type { Plugin } from "@opencode/plugin";
import { StopError, errorMessage } from "../lib/errors.ts";
import { parseTarget } from "../lib/paths.ts";
import type { Target } from "../lib/paths.ts";
import {
  fillPrompt,
  readConventions,
  readPrompt,
  summarizePrompt,
} from "../lib/plugin-files.ts";
import {
  clearCompactionMarker,
  compactBeforeHandoff,
  describePlanCandidates,
  readExisting,
  resolveProjectRoot,
  storageKey,
} from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";
import { CLOSE_STATUS, locateStatus } from "./status.ts";
import {
  NO_FILES_CREATED,
  ensureDocuments,
  readTemplates,
  resetDocuments,
} from "./task-documents.ts";
import type { Templates } from "./task-documents.ts";
import { readActiveMarker, targetFromMarker } from "./task-target.ts";

/** `/plan-start --force` resets a task in any status to a fresh round. */
export const FORCE_START_FLAG = "--force";

/** The task name to start: the explicit argument, or the active task's name when there is no argument. */
async function resolveStartName(
  ctx: Plugin.Context,
  projectRoot: string,
  sessionID: string,
  text: string,
): Promise<string> {
  const raw = text.trim();
  if (raw.length > 0) return raw;

  const activeTarget = targetFromMarker(
    projectRoot,
    await readActiveMarker(ctx, sessionID),
  );
  if (activeTarget !== undefined) return activeTarget.task;

  const candidates = await describePlanCandidates(projectRoot);
  throw new StopError(
    [
      "No task specified. Pass a task name or plan path, for example `/plan-start my-task`.",
      "",
      candidates,
    ].join("\n"),
  );
}

type StartArguments =
  | { ok: true; force: boolean; task: string }
  | { ok: false; reason: string };

/**
 * `/plan-start` takes at most one task name or plan path plus a standalone
 * `--force`; repeats of `--force` count once, and any other switch or extra
 * text fails before a task file is touched. A task named `--force` is still
 * reachable through its plan path, because only whole `--` tokens are switches.
 */
function parseStartArguments(raw: string): StartArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let force = false;
  let task = "";

  for (const token of tokens) {
    if (token === FORCE_START_FLAG) {
      force = true;
      continue;
    }
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `Unknown argument \`${token}\`; \`/plan-start\` only supports \`${FORCE_START_FLAG}\`. Stopped without writing any files.`,
      };
    }
    if (task.length > 0) {
      return {
        ok: false,
        reason: `\`/plan-start\` accepts one task name or plan path; received extra text \`${token}\` after \`${task}\`. Stopped without writing any files.`,
      };
    }
    task = token;
  }

  return { ok: true, force, task };
}

/** Parse the task name into a target; an invalid argument stops with the plan candidates. */
async function parseStartTarget(
  projectRoot: string,
  raw: string,
): Promise<Target> {
  const parsed = parseTarget(projectRoot, raw);
  if (parsed.ok) return parsed.target;

  const candidates = await describePlanCandidates(projectRoot);
  throw new StopError(
    [
      `Cannot parse the task argument \`${raw}\`: ${parsed.reason}.`,
      "",
      candidates,
    ].join("\n"),
  );
}

type StartInputs = {
  handoffTemplate: string;
  templates: Templates;
};

/** Validate the conventions, handoff prompt and both templates before any task file is written. */
async function readStartInputs(): Promise<StartInputs> {
  await readConventions(NO_FILES_CREATED);
  const handoffTemplate = await readPrompt(
    "plan-start.md",
    "prompt",
    NO_FILES_CREATED,
  );
  const templates = await readTemplates();
  return { handoffTemplate, templates };
}

/** A plan already at `Knowledge captured` starts a new round: its files are reset instead of loaded. */
async function isCapturedRound(target: Target): Promise<boolean> {
  const plan = await readExisting(target.planAbsolute, "plan");
  return plan !== undefined && locateStatus(plan)?.status === CLOSE_STATUS;
}

/** Pin the task to the session before handing off. */
async function activateTask(
  ctx: Plugin.Context,
  sessionID: string,
  target: Target,
): Promise<void> {
  await ctx.storage.set(storageKey(sessionID), {
    task: target.task,
    plan: target.planAbsolute,
    memory: target.memoryAbsolute,
  });
}

function buildHandoff(
  sessionID: string,
  target: Target,
  handoffTemplate: string,
): {
  sessionID: string;
  text: string;
  description: string;
  resume: true;
} {
  return {
    sessionID,
    text: fillPrompt(handoffTemplate, {
      plan: target.planAbsolute,
      memory: target.memoryAbsolute,
    }),
    description: summarizePrompt(handoffTemplate),
    resume: true,
  };
}

/** Reset handoff: queue compaction first; if the handoff fails, clear its marker and report the half-done reset. */
async function handOffNewRound(
  ctx: Plugin.Context,
  sessionID: string,
  task: string,
  handoff: ReturnType<typeof buildHandoff>,
): Promise<void> {
  await compactBeforeHandoff(ctx, sessionID, task, "plan-start");
  try {
    await ctx.session.synthetic({
      ...handoff,
      delivery: "queue",
    });
  } catch (error) {
    await clearCompactionMarker(ctx, sessionID);
    throw new StopError(
      `The task files were reset to a new round, but the handoff was not sent (${errorMessage(
        error,
      )}). Stopped; rerun \`/plan-start\` to resend.`,
    );
  }
}

/**
 * `/plan-start`: prepare the task files and hand off.
 *
 * Only runs in the current session: resolve the project root and arguments
 * (an optional `--force` plus one task name or plan path, falling back to the
 * active task when no task is given), validate the templates and prompts, then
 * either load an existing round read-only, create missing files, or reset to a
 * fresh round when `--force` is set or the task is `Knowledge captured`. A
 * reset compacts the session before the handoff; every other path keeps the
 * caller's delivery and never compacts.
 */
export async function startTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const { sessionID } = input;
  const projectRoot = await resolveProjectRoot(ctx, sessionID);
  const parsed = parseStartArguments(input.prompt.text);
  if (!parsed.ok) {
    const candidates = await describePlanCandidates(projectRoot);
    throw new StopError([parsed.reason, "", candidates].join("\n"));
  }
  const raw = await resolveStartName(
    ctx,
    projectRoot,
    sessionID,
    parsed.task,
  );
  const target = await parseStartTarget(projectRoot, raw);
  const { handoffTemplate, templates } = await readStartInputs();

  const reset = parsed.force || (await isCapturedRound(target));
  if (reset) {
    await resetDocuments(projectRoot, target, templates);
  } else {
    await ensureDocuments(projectRoot, target, templates);
  }

  await activateTask(ctx, sessionID, target);

  const handoff = buildHandoff(sessionID, target, handoffTemplate);
  if (!reset) {
    await ctx.session.synthetic({
      ...handoff,
      delivery: input.delivery,
    });
    return;
  }

  // A reset starts a new round: compact first, then hand off, mirroring the other transitions.
  await handOffNewRound(ctx, sessionID, target.task, handoff);
}
