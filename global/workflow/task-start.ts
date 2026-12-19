/**
 * The `/plan-start` command: argument parsing, target parsing, template
 * validation, task activation and the initial handoff.
 */

import type { Plugin } from "@opencode/plugin";
import { StopError } from "../lib/errors.ts";
import { parseTarget } from "../lib/paths.ts";
import type { Target } from "../lib/paths.ts";
import {
  fillPrompt,
  readConventions,
  readPrompt,
  summarizePrompt,
} from "../lib/plugin-files.ts";
import {
  describePlanCandidates,
  resolveProjectRoot,
  storageKey,
} from "../host/session.ts";
import type { CommandInput } from "../host/session.ts";
import {
  NO_FILES_CREATED,
  ensureDocuments,
  readTemplates,
} from "./task-documents.ts";
import type { Templates } from "./task-documents.ts";

type StartArguments =
  | { ok: true; task: string }
  | { ok: false; reason: string };

/**
 * `/plan-start` takes exactly one task name or plan path; any switch or extra
 * text fails before a task file is touched.
 */
function parseStartArguments(raw: string): StartArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let task = "";

  for (const token of tokens) {
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `Unknown argument \`${token}\`; \`/plan-start\` accepts one task name or plan path and no switches. Stopped without writing any files.`,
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

  return { ok: true, task };
}

/** Stop argument errors with the project's plan candidates appended. */
async function failStart(projectRoot: string, reason: string): Promise<never> {
  const candidates = await describePlanCandidates(projectRoot);
  throw new StopError([reason, "", candidates].join("\n"));
}

/** Parse the task name into a target; an invalid argument stops with the plan candidates. */
async function parseStartTarget(
  projectRoot: string,
  raw: string,
): Promise<Target> {
  const parsed = parseTarget(projectRoot, raw);
  if (parsed.ok) return parsed.target;

  return failStart(
    projectRoot,
    `Cannot parse the task argument \`${raw}\`: ${parsed.reason}.`,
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

/**
 * `/plan-start`: prepare the task files and hand off.
 *
 * Only runs in the current session: require one explicit task name or plan path,
 * validate the templates and prompts, then load an existing task read-only or
 * create missing files from the templates. It never overwrites existing files
 * and never compacts the session.
 */
export async function startTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const { sessionID } = input;
  const projectRoot = await resolveProjectRoot(ctx, sessionID);
  const parsed = parseStartArguments(input.prompt.text);
  if (!parsed.ok) return failStart(projectRoot, parsed.reason);
  if (parsed.task.length === 0) {
    return failStart(
      projectRoot,
      "No task specified. Pass a task name or plan path, for example `/plan-start my-task`.",
    );
  }

  const target = await parseStartTarget(projectRoot, parsed.task);
  const { handoffTemplate, templates } = await readStartInputs();
  await ensureDocuments(projectRoot, target, templates);
  await activateTask(ctx, sessionID, target);

  await ctx.session.synthetic({
    ...buildHandoff(sessionID, target, handoffTemplate),
    delivery: input.delivery,
  });
}
