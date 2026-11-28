/**
 * hook：`context` 可见性、`compaction` 交接摘要与标记清理。
 *
 * 交接摘要经 `targetFromMarker` 依赖任务模块，因此放在这里而不是会话模块；
 * 本模块只依赖 `session` / `tasks` 及更下层，不引用命令或消息工具。
 */

import type { Plugin } from "@opencode/plugin";
import { PLUGIN_ID, StopError, errorMessage } from "./errors.ts";
import {
  fillPrompt,
  readConventions,
  readPrompt,
} from "./plugin-files.ts";
import {
  MESSAGE_TOOL_NAME,
  clearAutoFastMarker,
  clearCompactionMarker,
  compactionKey,
  compactionMarkerFrom,
  isFreshMarker,
  readExisting,
  resolveProjectRoot,
  storageKey,
} from "./session.ts";
import type { CompactionMarker } from "./session.ts";
import { targetFromMarker } from "./tasks.ts";
import { locateStatus } from "./status.ts";

const GOAL_HEADING = "目标";
const DECISIONS_HEADING = "待决策";
const SUMMARY_SECTION_PATTERN = /^##\s+(.+?)\s*$/;

/** 取 `## <heading>` 下到下一个二级标题前的原文；没有该节返回 undefined。 */
function extractSection(text: string, heading: string): string | undefined {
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
 * 压缩摘要由插件拼字符串，不发模型请求：模板在 `prompts/handoff-summary.md`，
 * 素材只有任务、状态、路径与 plan 的「目标」「待决策」原文，确定性可测。
 * plan/memory 之外的内容会丢，所以摘要明确指向文件本身。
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
  const decisions = extractSection(input.planText, DECISIONS_HEADING);
  return fillPrompt(template, {
    task: input.task,
    status: input.status === undefined ? "缺失" : `\`${input.status}\``,
    command: input.command,
    plan: input.planAbsolute,
    memory: input.memoryAbsolute,
    goal:
      goal === undefined
        ? `（plan 中没有 \`## ${GOAL_HEADING}\` 一节）`
        : goal,
    decisions:
      decisions === undefined
        ? `（plan 中没有 \`## ${DECISIONS_HEADING}\` 一节）`
        : decisions,
  });
}

/** 按标记还原 plan；任务对不上或文件读不到都返回 undefined，由调用方回落默认摘要。 */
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

  const template = await readPrompt("handoff-summary.md", "模板");

  return renderHandoffSummary(template, {
    task: target.task,
    command: marker.command,
    status: locateStatus(planText)?.status,
    planAbsolute: target.planAbsolute,
    memoryAbsolute: target.memoryAbsolute,
    planText,
  });
}

/**
 * `waypoint_message` 只在有激活标记的会话里可见。本会话有标记 → 注入约定并保留工具；
 * 本会话无、父会话（只查一层）有标记 → 只保留工具；两边都无 → 从本次请求删除工具；
 * 父会话查询或父标记读取失败 → 保留工具（fail open）。
 *
 * 本会话标记读取失败或约定读取失败时抛错，停止本次请求：约定加载不到就不要让模型裸跑。
 * 标记由 `/plan-start` 写、`/plan-close` 删、`session.deleted` 兜底；这里不检查任务文件。
 */
export async function registerContextHook(
  ctx: Plugin.Context,
): Promise<void> {
  await ctx.session.hook("context", async (event) => {
    let active: unknown;
    try {
      active = await ctx.storage.get(storageKey(event.sessionID));
    } catch (error) {
      console.error(`[${PLUGIN_ID}] 无法读取激活标记，停止本次请求:`, error);
      throw new StopError(
        `无法读取工作流激活标记，已停止本次请求：${errorMessage(error)}`,
      );
    }

    const ownActive = active !== undefined && active !== null;

    if (!ownActive) {
      const parentActive = await parentHasActiveMarker(ctx, event.sessionID);
      if (parentActive === false) {
        delete event.tools[MESSAGE_TOOL_NAME];
      }
      return;
    }

    let conventions: string;
    try {
      conventions = await readConventions();
    } catch (error) {
      console.error(`[${PLUGIN_ID}] 无法读取插件约定，停止本次请求:`, error);
      throw new StopError(
        `plan 约定不可用，已停止本次请求：${errorMessage(error)}`,
      );
    }

    const alreadyPresent = event.system.some(
      (part) => part.type === "text" && part.text === conventions,
    );
    if (alreadyPresent) return;

    event.system.push({ type: "text", text: conventions });
  });
}

/**
 * 只查一层父会话是否有激活标记。查询或读取失败时返回 undefined，
 * 由 `context` hook 保留工具（fail open），不让一次元数据失败把编码子代理的通道掐掉。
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
      `[${PLUGIN_ID}] 读取会话父级失败，保留 ${MESSAGE_TOOL_NAME}（session ${sessionID}）:`,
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
      `[${PLUGIN_ID}] 读取父会话激活标记失败，保留 ${MESSAGE_TOOL_NAME}（session ${parentID}）:`,
      error,
    );
    return undefined;
  }
}

/**
 * `compaction` hook：只在一次性标记命中且未过期时用自己的摘要，写完后（无论成败）
 * 删除标记。标记缺失说明是用户手动 `/compact` 或上下文满时的自动压缩，不动 `result`；
 * 摘要生成抛错、标记形状不对、任务对不上都回落默认摘要（fail open），不让压缩失败。
 *
 * hook 事件里没有 inbox 的 `inputID`，无法按项精确关联；关联只能靠标记 + 过期时间，
 * 残余风险见 plan 的对外契约。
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
        `[${PLUGIN_ID}] 读取压缩标记失败，使用默认摘要（session ${sessionID}）:`,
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
        `[${PLUGIN_ID}] 生成压缩摘要失败，回落默认摘要（session ${sessionID}）:`,
        error,
      );
    } finally {
      await clearCompactionMarker(ctx, sessionID);
    }
  });
}

/**
 * 激活标记的生命周期跟随会话：storage 没有 TTL，只有写不回收会随历史会话增长。
 * 自动快复核标记同样跟随会话删除；压缩标记还要跟随压缩结束：`ended` / `failed`
 * 说明这次压缩已经有结果，残留标记只会让下一次手动压缩拿到固定摘要。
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
              `[${PLUGIN_ID}] 清理激活标记失败（session ${sessionID}）:`,
              error,
            );
          }
          await clearAutoFastMarker(ctx, sessionID);
        }
        await clearCompactionMarker(ctx, sessionID);
      }
    } catch (error) {
      if (markerWatch.signal.aborted) return;
      console.error(
        `[${PLUGIN_ID}] 订阅会话事件失败，标记不会随会话删除或压缩结束回收:`,
        error,
      );
    }
  }

  return () => {
    markerWatch.abort();
  };
}
