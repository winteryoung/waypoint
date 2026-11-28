/**
 * `waypoint_message`：按 topic 交给插件处理器，或把信封转发给父会话。
 *
 * 不新增插件自有消息存储；自动复核在工具调用内复用既有实现复核门禁推进状态。
 * 依赖 `commands` 及更下层，工具描述与 schema 从插件文件读取后填充 topic。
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

/** 从调用方的父会话与激活标记还原主会话任务；缺任何一环都是工具错误。 */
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
      `无法读取主会话的激活标记（session ${parentID}）：${errorMessage(error)}`,
    );
  }
  if (active === undefined || active === null) {
    throw new Error(
      "主会话没有激活任务，无法确认本次上报。请先让主会话运行 `/plan-start <任务名>`。",
    );
  }

  const target = targetFromMarker(projectRoot, active);
  if (target === undefined) {
    throw new Error("主会话的激活标记不可解析，无法确认本次上报。");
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
      `\`${AUTO_REVIEW_TOPIC}\` 的 payload 必须是 {status: \"ok\" | \"fail\", task}。`,
    );
  }
  if (task !== activeTask) {
    throw new Error(
      `上报的 task \`${task}\` 与主会话当前任务 \`${activeTask}\` 不一致。`,
    );
  }
  return { status };
}

/**
 * `auto-review.result`：校验调用方、父会话、激活任务与 payload，`ok` 时复用
 * 既有实现复核门禁推进状态；有匹配的自动快复核标记时交接快复核提示词。
 * `fail` 是有效上报，只清理标记，不改任何状态。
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
    return "已收到 fail 上报；不改任何状态。";
  }

  // 读取即消费：命中且 task 一致才走快复核，读取失败或不一致回落完整复核。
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
        appendPromptFile: "code-review-common.md",
        decide: decideCodeReview,
        target,
      },
    );
  } catch (error) {
    throw new Error(`自动复核推进失败：${errorMessage(error)}`);
  }

  return "已收到 ok 上报，主会话已进入实现复核。";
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

/** 复核结论只能由当前激活会话上报；它自己的标记就是任务来源。 */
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
      `无法读取当前会话的激活标记（session ${callerSessionID}）：${errorMessage(error)}`,
    );
  }
  if (active === undefined || active === null) {
    throw new Error(
      "当前会话没有激活任务，无法确认本次复核结论。请先运行 `/plan-start <任务名>`。",
    );
  }

  const target = targetFromMarker(projectRoot, active);
  if (target === undefined) {
    throw new Error("当前会话的激活标记不可解析，无法确认本次复核结论。");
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
      `\`${topic}\` 的 payload 必须是 {task, conclusion: \"pass\" | \"fail\"}。`,
    );
  }
  if (task !== activeTask) {
    throw new Error(
      `上报的 task \`${task}\` 与当前激活任务 \`${activeTask}\` 不一致。`,
    );
  }
  return conclusion;
}

/**
 * `plan-review.result` / `code-review.result`：校验调用方就是激活会话、task 一致后，
 * `pass` 只在对应复核态把状态原子改为通过态（已是目标通过态时幂等），
 * `fail` 只确认仍在复核态，不改状态。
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
    throw new Error(`未知的复核 topic \`${topic}\`。`);
  }

  const target = await resolveReviewTarget(ctx, callerSessionID);
  const conclusion = parseReviewPayload(rawPayload, target.task, topic);

  const originalPlan = await readPlanOrStop(target.planAbsolute);
  const status = locateStatus(originalPlan)?.status;
  const current =
    status === undefined
      ? "缺失"
      : status.length === 0
        ? "空串"
        : `\`${status}\``;

  if (conclusion === "fail") {
    if (status !== config.reviewing) {
      throw new Error(
        `当前状态：${current}，只有 \`${config.reviewing}\` 时才能上报 fail；未写入任何文件。`,
      );
    }
    return "已收到 fail 上报；状态保持不变。";
  }

  if (status === config.passed) {
    return `已收到 pass 上报；当前已经是 \`${config.passed}\`，无需重复写入。`;
  }
  if (status !== config.reviewing) {
    throw new Error(
      `当前状态：${current}，只有 \`${config.reviewing}\` 可以上报 pass；未写入任何文件。`,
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
    throw new Error(`复核结论写回失败：${errorMessage(error)}`);
  }

  return `已收到 pass 上报，状态已写入 \`${config.passed}\`。`;
}

async function executeMessageTool(
  ctx: Plugin.Context,
  input: unknown,
  callerSessionID: string,
): Promise<{ content: string }> {
  const record = recordOf(input);
  if (record === undefined) {
    throw new Error("waypoint_message 的输入必须是对象。");
  }

  const topic = record.topic;
  if (typeof topic !== "string" || topic.length === 0) {
    throw new Error("waypoint_message 需要非空字符串 topic。");
  }

  const to = record.to;
  if (to !== undefined && to !== MESSAGE_TO_PLUGIN && to !== MESSAGE_TO_PARENT) {
    throw new Error(
      `未知的 to 值 \`${String(to)}\`；只接受缺省、\`${MESSAGE_TO_PLUGIN}\` 或 \`${MESSAGE_TO_PARENT}\`。`,
    );
  }

  if (to === MESSAGE_TO_PARENT) {
    await forwardToParent(ctx, callerSessionID, topic, record.payload);
    return { content: "已转发给父会话。" };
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
    `未知 topic \`${topic}\`；当前注册 \`${AUTO_REVIEW_TOPIC}\`、\`${PLAN_REVIEW_RESULT_TOPIC}\` 与 \`${CODE_REVIEW_RESULT_TOPIC}\`。`,
  );
}

/**
 * `waypoint_message` 的工具声明与注册：描述与 schema 都从插件文件读取后填充 topic。
 * 任一文件读不到或 schema 不合法都在启动时停住，不让模型拿到半成品工具。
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
    await readPrompt("message-tool-description.md", "提示词"),
    topicValues,
  );

  let schema: any;
  try {
    schema = JSON.parse(
      fillPrompt(
        await readPluginFile(
          path.join(pluginDirectory(), "message-tool-schema.json"),
          "message-tool-schema.json",
          "提示词",
        ),
        topicValues,
      ),
    );
  } catch (error) {
    throw new StopError(
      `工具声明 \`message-tool-schema.json\` 不是合法 JSON：${errorMessage(
        error,
      )}`,
    );
  }
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    throw new StopError("`message-tool-schema.json` 必须是 JSON 对象。");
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
