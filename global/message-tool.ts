/**
 * `waypoint_message`: hand a topic to a plugin handler, or forward the envelope to
 * the parent session.
 *
 * No plugin-owned message store is added; automatic review reuses the existing
 * implementation review gate inside the tool call. Depends on `commands` and below;
 * the tool description and schema are read from plugin files, then topics are filled in.
 */

import type { Plugin } from "@opencode/plugin";
import path from "node:path";
import {
  CODE_REVIEW_COMMAND,
  PLAN_REVIEW_COMMAND,
  rewriteStatusAfterReread,
  runTransitionCommand,
} from "./commands.ts";
import { StopError, errorMessage } from "./errors.ts";
import type { Target } from "./paths.ts";
import {
  fillPrompt,
  pluginDirectory,
  readPluginFile,
  readPrompt,
} from "./plugin-files.ts";
import {
  MESSAGE_TOOL_NAME,
  callerParentID,
  clearAutoFastMarker,
  consumeAutoFastMarker,
  forwardToParent,
  resolveProjectRoot,
  storageKey,
} from "./session.ts";
import { readPlanOrStop, targetFromMarker } from "./tasks.ts";
import {
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_REVIEWING_STATUS,
  SEDIMENT_STATUS,
  decideCodeReview,
  locateStatus,
} from "./status.ts";

const AUTO_REVIEW_TOPIC = "auto-review.result";
const PLAN_REVIEW_RESULT_TOPIC = "plan-review.result";
const CODE_REVIEW_RESULT_TOPIC = "code-review.result";
const MESSAGE_TO_PLUGIN = "plugin";
const MESSAGE_TO_PARENT = "parent";

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

/** Restore the main session's task from the caller's parent session and activation marker; missing any link is a tool error. */
async function resolveAutoReviewTarget(
  ctx: Plugin.Context,
  callerSessionID: string,
): Promise<{ parentID: string; target: Target }> {
  const parentID = await callerParentID(ctx, callerSessionID);
  const projectRoot = await resolveProjectRoot(ctx, parentID);

  let active: unknown;
  try {
    active = await ctx.storage.get(storageKey(parentID));
  } catch (error) {
    throw new Error(
      `Cannot read the main session's activation marker (session ${parentID}): ${errorMessage(error)}`,
    );
  }
  if (active === undefined || active === null) {
    throw new Error(
      "The main session has no active task; cannot confirm this report. Have the main session run `/plan-start <task>` first.",
    );
  }

  const target = targetFromMarker(projectRoot, active);
  if (target === undefined) {
    throw new Error(
      "The main session's activation marker is unparseable; cannot confirm this report.",
    );
  }
  return { parentID, target };
}

function parseAutoReviewPayload(
  rawPayload: unknown,
  activeTask: string,
): { status: "ok" | "fail" } {
  const payload = recordOf(rawPayload);
  const status = payload?.status;
  const task = payload?.task;
  if (
    (status !== "ok" && status !== "fail") ||
    typeof task !== "string" ||
    task.length === 0
  ) {
    throw new Error(
      `The \`${AUTO_REVIEW_TOPIC}\` payload must be {status: "ok" | "fail", task}.`,
    );
  }
  if (task !== activeTask) {
    throw new Error(
      `The reported task \`${task}\` does not match the main session's current task \`${activeTask}\`.`,
    );
  }
  return { status };
}

/**
 * `auto-review.result`: validate the caller, parent session, active task and
 * payload; on `ok`, reuse the existing implementation review gate to advance the
 * status; when a matching auto fast review marker exists, hand off the fast review
 * prompt. `fail` is a valid report that only clears the marker and changes nothing.
 */
async function handleAutoReviewResult(
  ctx: Plugin.Context,
  callerSessionID: string,
  rawPayload: unknown,
): Promise<string> {
  const { parentID, target } = await resolveAutoReviewTarget(
    ctx,
    callerSessionID,
  );
  const { status } = parseAutoReviewPayload(rawPayload, target.task);

  if (status === "fail") {
    await clearAutoFastMarker(ctx, parentID);
    return "Received a fail report; no status changed.";
  }

  // Reading consumes it: only a match with the same task goes to fast review; a read failure or mismatch falls back to the full review.
  const fast = await consumeAutoFastMarker(ctx, parentID, target.task);

  try {
    await runTransitionCommand(
      ctx,
      {
        sessionID: parentID,
        prompt: { text: target.task },
        delivery: "queue",
      },
      {
        command: CODE_REVIEW_COMMAND,
        promptFile: fast ? "code-review-fast.md" : "code-review.md",
        appendPromptFiles: [
          "review-conclusion-common.md",
          "code-review-common.md",
        ],
        decide: decideCodeReview,
        target,
      },
    );
  } catch (error) {
    throw new Error(`Auto review advancement failed: ${errorMessage(error)}`);
  }

  return "Received an ok report; the main session has entered Implementation review.";
}

type ReviewResultConfig = {
  command: string;
  reviewing: string;
  passed: string;
};

const REVIEW_RESULT_TOPICS: Record<string, ReviewResultConfig> = {
  [PLAN_REVIEW_RESULT_TOPIC]: {
    command: PLAN_REVIEW_COMMAND,
    reviewing: PLAN_REVIEWING_STATUS,
    passed: PLAN_APPROVED_STATUS,
  },
  [CODE_REVIEW_RESULT_TOPIC]: {
    command: CODE_REVIEW_COMMAND,
    reviewing: IMPLEMENTATION_REVIEWING_STATUS,
    passed: SEDIMENT_STATUS,
  },
};

/** A review conclusion may only be reported by the current active session; its own marker is the task source. */
async function resolveReviewTarget(
  ctx: Plugin.Context,
  callerSessionID: string,
): Promise<Target> {
  const projectRoot = await resolveProjectRoot(ctx, callerSessionID);

  let active: unknown;
  try {
    active = await ctx.storage.get(storageKey(callerSessionID));
  } catch (error) {
    throw new Error(
      `Cannot read the current session's activation marker (session ${callerSessionID}): ${errorMessage(error)}`,
    );
  }
  if (active === undefined || active === null) {
    throw new Error(
      "The current session has no active task; cannot confirm this review result. Run `/plan-start <task>` first.",
    );
  }

  const target = targetFromMarker(projectRoot, active);
  if (target === undefined) {
    throw new Error(
      "The current session's activation marker is unparseable; cannot confirm this review result.",
    );
  }
  return target;
}

function parseReviewPayload(
  rawPayload: unknown,
  activeTask: string,
  topic: string,
): "pass" | "fail" {
  const payload = recordOf(rawPayload);
  const conclusion = payload?.conclusion;
  const task = payload?.task;
  if (
    (conclusion !== "pass" && conclusion !== "fail") ||
    typeof task !== "string" ||
    task.length === 0
  ) {
    throw new Error(
      `The \`${topic}\` payload must be {task, conclusion: "pass" | "fail"}.`,
    );
  }
  if (task !== activeTask) {
    throw new Error(
      `The reported task \`${task}\` does not match the current active task \`${activeTask}\`.`,
    );
  }
  return conclusion;
}

/**
 * `plan-review.result` / `code-review.result`: after validating that the caller is
 * the active session and the task matches, `pass` atomically rewrites the status to
 * the passed state only from the matching reviewing state (idempotent when already
 * there), and `fail` only confirms the reviewing state without changing anything.
 */
async function handleReviewResult(
  ctx: Plugin.Context,
  callerSessionID: string,
  topic: string,
  rawPayload: unknown,
): Promise<string> {
  const config = Object.hasOwn(REVIEW_RESULT_TOPICS, topic)
    ? REVIEW_RESULT_TOPICS[topic]
    : undefined;
  if (config === undefined) {
    throw new Error(`Unknown review topic \`${topic}\`.`);
  }

  const target = await resolveReviewTarget(ctx, callerSessionID);
  const conclusion = parseReviewPayload(rawPayload, target.task, topic);

  const originalPlan = await readPlanOrStop(target.planAbsolute);
  const status = locateStatus(originalPlan)?.status;
  const current =
    status === undefined
      ? "missing"
      : status.length === 0
        ? "empty"
        : `\`${status}\``;

  if (conclusion === "fail") {
    if (status !== config.reviewing) {
      throw new Error(
        `Current status: ${current}; fail can only be reported while the status is \`${config.reviewing}\`; no file was written.`,
      );
    }
    return "Received a fail report; the status is unchanged.";
  }

  if (status === config.passed) {
    return `Received a pass report; the status is already \`${config.passed}\`, no need to write again.`;
  }
  if (status !== config.reviewing) {
    throw new Error(
      `Current status: ${current}; pass can only be reported while the status is \`${config.reviewing}\`; no file was written.`,
    );
  }

  try {
    await rewriteStatusAfterReread(
      target,
      status,
      config.passed,
      config.command,
    );
  } catch (error) {
    throw new Error(`Review result write-back failed: ${errorMessage(error)}`);
  }

  return `Received a pass report; status written as \`${config.passed}\`.`;
}

async function executeMessageTool(
  ctx: Plugin.Context,
  input: unknown,
  callerSessionID: string,
): Promise<{ content: string }> {
  const record = recordOf(input);
  if (record === undefined) {
    throw new Error("waypoint_message input must be an object.");
  }

  const topic = record.topic;
  if (typeof topic !== "string" || topic.length === 0) {
    throw new Error("waypoint_message requires a non-empty string topic.");
  }

  const to = record.to;
  if (to !== undefined && to !== MESSAGE_TO_PLUGIN && to !== MESSAGE_TO_PARENT) {
    throw new Error(
      `Unknown to value \`${String(to)}\`; accepted: omitted, \`${MESSAGE_TO_PLUGIN}\`, or \`${MESSAGE_TO_PARENT}\`.`,
    );
  }

  if (to === MESSAGE_TO_PARENT) {
    await forwardToParent(ctx, callerSessionID, topic, record.payload);
    return { content: "Forwarded to the parent session." };
  }

  if (topic === AUTO_REVIEW_TOPIC) {
    const content = await handleAutoReviewResult(
      ctx,
      callerSessionID,
      record.payload,
    );
    return { content };
  }

  if (Object.hasOwn(REVIEW_RESULT_TOPICS, topic)) {
    const content = await handleReviewResult(
      ctx,
      callerSessionID,
      topic,
      record.payload,
    );
    return { content };
  }

  throw new Error(
    `Unknown topic \`${topic}\`; currently registered \`${AUTO_REVIEW_TOPIC}\`, \`${PLAN_REVIEW_RESULT_TOPIC}\`, and \`${CODE_REVIEW_RESULT_TOPIC}\`.`,
  );
}

/**
 * The `waypoint_message` tool declaration and registration: both the description
 * and the schema are read from plugin files, then topics are filled in. If either
 * file cannot be read or the schema is invalid, stop at startup rather than let the
 * model get a half-finished tool.
 */
export async function registerMessageTool(
  ctx: Plugin.Context,
): Promise<void> {
  const topicValues = {
    topic: AUTO_REVIEW_TOPIC,
    planReview: PLAN_REVIEW_RESULT_TOPIC,
    codeReview: CODE_REVIEW_RESULT_TOPIC,
    plugin: MESSAGE_TO_PLUGIN,
    parent: MESSAGE_TO_PARENT,
  };

  const description = fillPrompt(
    await readPrompt("message-tool-description.md", "prompt"),
    topicValues,
  );

  let schema: any;
  try {
    schema = JSON.parse(
      fillPrompt(
        await readPluginFile(
          path.join(pluginDirectory(), "message-tool-schema.json"),
          "message-tool-schema.json",
          "prompt",
        ),
        topicValues,
      ),
    );
  } catch (error) {
    throw new StopError(
      `The tool declaration \`message-tool-schema.json\` is not valid JSON: ${errorMessage(
        error,
      )}`,
    );
  }
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    throw new StopError("`message-tool-schema.json` must be a JSON object.");
  }

  await ctx.tool.transform((editor) => {
    editor.add({
      name: MESSAGE_TOOL_NAME,
      description,
      input: schema,
      async execute(input, context) {
        return executeMessageTool(ctx, input, context.sessionID);
      },
    });
  });
}
