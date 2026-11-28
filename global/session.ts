/**
 * 会话与命令的公共能力：命令公共类型、激活/压缩标记、项目根解析、文件读取、
 * 消息工具名（注册与按会话隐藏共用）与向父会话转发。
 *
 * 依赖 `errors` 与 `paths`；任务、命令与 hook 都只单向引用这里。
 */

import type { Plugin } from "@opencode/plugin";
import { lstat, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { PLUGIN_ID, StopError, describeFsError, errorMessage, isErrno } from "./errors.ts";
import { TASK_ID_PATTERN, isAbsolutePath } from "./paths.ts";

export const STORAGE_PREFIX = "active/";
export const COMPACTION_PREFIX = "compaction/";
export const AUTO_FAST_PREFIX = "auto-fast/";
/** 工具名同时用于注册与按会话标记控制可见性。 */
export const MESSAGE_TOOL_NAME = "waypoint_message";
/**
 * 压缩是一次性动作：标记只用来区分「waypoint 在交接前排的压缩」与用户手动 `/compact`。
 * 命令把压缩项放进 inbox 就返回，hook 在另一个回调里执行，两段代码只共享 storage；
 * 进程重启后残留的标记没有对应压缩，过期即按不存在处理。
 */
const COMPACTION_MARKER_TTL_MS = 2 * 60 * 1000;

export type SyntheticInput = Parameters<Plugin.Context["session"]["synthetic"]>[0];

export type CommandInput = {
  readonly sessionID: string;
  readonly prompt: { readonly text: string };
  readonly delivery: SyntheticInput["delivery"];
};

export type WaypointCommand = {
  readonly name: string;
  readonly description: string;
  readonly execute: (input: CommandInput) => Promise<void>;
};

export function storageKey(sessionID: string): string {
  return `${STORAGE_PREFIX}${sessionID}`;
}

/** 压缩标记与激活标记分开命名：两者的生命周期和失败处理都不同。 */
export function compactionKey(sessionID: string): string {
  return `${COMPACTION_PREFIX}${sessionID}`;
}

/**
 * 自动快复核标记按主会话命名，只活在「`/code --auto-fast-review` 已交接」到
 * 「`auto-review.result` 的 `ok` 到达」之间；失败、下一次 `/code` 与会话删除都清理。
 */
export function autoFastKey(sessionID: string): string {
  return `${AUTO_FAST_PREFIX}${sessionID}`;
}

export type AutoFastMarker = {
  task: string;
};

export function autoFastMarkerFrom(value: unknown): AutoFastMarker | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const task = (value as { task?: unknown }).task;
  if (typeof task !== "string" || !TASK_ID_PATTERN.test(task)) return undefined;
  return { task };
}

/** 清理失败只记日志：残留标记最迟在会话删除时回收。 */
export async function clearAutoFastMarker(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<void> {
  try {
    await ctx.storage.remove(autoFastKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] 清理自动快复核标记失败（session ${sessionID}）:`,
      error,
    );
  }
}

/**
 * 读取并消费自动快复核标记，返回它是否指向当前任务。无论命中与否都先清理；
 * 读取失败按「没有标记」处理，让调用方回落到完整复核。
 */
export async function consumeAutoFastMarker(
  ctx: Plugin.Context,
  sessionID: string,
  task: string,
): Promise<boolean> {
  let matched = false;
  try {
    const stored = await ctx.storage.get(autoFastKey(sessionID));
    const marker = autoFastMarkerFrom(stored);
    matched = marker !== undefined && marker.task === task;
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] 读取自动快复核标记失败，按完整复核处理（session ${sessionID}）:`,
      error,
    );
  } finally {
    await clearAutoFastMarker(ctx, sessionID);
  }
  return matched;
}

export type CompactionMarker = {
  task: string;
  command: string;
  createdAt: number;
};

export function compactionMarkerFrom(
  value: unknown,
): CompactionMarker | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as {
    task?: unknown;
    command?: unknown;
    createdAt?: unknown;
  };
  const { task, command, createdAt } = record;
  if (
    typeof task !== "string" ||
    !TASK_ID_PATTERN.test(task) ||
    typeof command !== "string" ||
    command.length === 0 ||
    typeof createdAt !== "number" ||
    !Number.isFinite(createdAt)
  ) {
    return undefined;
  }
  return { task, command, createdAt };
}

/** 时钟回拨或进程重启留下的旧标记都算过期，宁可回落默认摘要。 */
export function isFreshMarker(marker: CompactionMarker, now: number): boolean {
  const age = now - marker.createdAt;
  return age >= 0 && age <= COMPACTION_MARKER_TTL_MS;
}

/** 清理失败只记日志：残留标记最终由压缩事件或过期兜底。 */
export async function clearCompactionMarker(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<void> {
  try {
    await ctx.storage.remove(compactionKey(sessionID));
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] 清理压缩标记失败（session ${sessionID}）:`,
      error,
    );
  }
}

/**
 * 交接前压缩主会话历史。压缩与交接都固定 `queue`，由调用方保证压缩先入队。
 *
 * 任何一步失败都不拦交接：标记写不进去就退回默认摘要；`compact` 没入队就清掉标记
 * 再继续发交接，避免残留标记让下一次手动压缩拿到固定摘要。
 */
export async function compactBeforeHandoff(
  ctx: Plugin.Context,
  sessionID: string,
  task: string,
  command: string,
): Promise<void> {
  try {
    await ctx.storage.set(compactionKey(sessionID), {
      task,
      command,
      createdAt: Date.now(),
    });
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] 写入压缩标记失败，本次压缩将使用默认摘要（session ${sessionID}）:`,
      error,
    );
  }

  try {
    await ctx.session.compact({ sessionID, delivery: "queue" });
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] 交接前压缩没有入队，继续交接（session ${sessionID}）:`,
      error,
    );
    await clearCompactionMarker(ctx, sessionID);
  }
}

export async function resolveProjectRoot(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<string> {
  let session: { location?: { directory?: unknown } } | undefined;
  try {
    session = await ctx.session.get({ sessionID });
  } catch (error) {
    throw new StopError(
      `无法读取当前会话（session.get 失败）：${errorMessage(error)}`,
    );
  }

  const directory = session?.location?.directory;
  if (typeof directory !== "string" || directory.trim().length === 0) {
    throw new StopError(
      "无法从当前会话解析所属项目根（session.location.directory 缺失）。已停止，未写入任何文件。",
    );
  }

  if (!isAbsolutePath(directory)) {
    throw new StopError(
      `当前会话的项目根不是绝对路径：\`${directory}\`。已停止，未写入任何文件；不使用服务 cwd 兜底。`,
    );
  }

  const projectRoot = path.resolve(directory);
  try {
    const info = await stat(projectRoot);
    if (!info.isDirectory()) {
      throw new StopError(
        `解析出的项目根不是目录：\`${projectRoot}\`。已停止，未写入任何文件。`,
      );
    }
  } catch (error) {
    if (error instanceof StopError) throw error;
    throw new StopError(
      `无法访问解析出的项目根：\`${projectRoot}\`（${describeFsError(
        error,
        "读取项目根",
      )}）。已停止，未写入任何文件。`,
    );
  }

  return projectRoot;
}

/** 读调用方的父会话；没有父会话时这是工具错误。 */
export async function callerParentID(
  ctx: Plugin.Context,
  callerSessionID: string,
): Promise<string> {
  let session: { parentID?: unknown } | undefined;
  try {
    session = await ctx.session.get({ sessionID: callerSessionID });
  } catch (error) {
    throw new Error(
      `无法读取调用方会话（session.get 失败）：${errorMessage(error)}`,
    );
  }

  const parentID = session?.parentID;
  if (typeof parentID !== "string" || parentID.length === 0) {
    throw new Error("当前会话没有父会话，waypoint_message 无法定位主会话。");
  }
  return parentID;
}

function renderParentMessage(
  from: string,
  topic: string,
  payload: unknown,
): string {
  const body =
    payload === undefined
      ? "（无）"
      : (JSON.stringify(payload, null, 2) ?? String(payload));
  return [
    "来自子会话的 waypoint_message：",
    "",
    `- from：${from}`,
    `- topic：${topic}`,
    "",
    "payload：",
    "```json",
    body,
    "```",
  ].join("\n");
}

/** 把信封转发给父会话；信封内容与子会话 id 原样带给父会话。 */
export async function forwardToParent(
  ctx: Plugin.Context,
  callerSessionID: string,
  topic: string,
  payload: unknown,
): Promise<void> {
  const parentID = await callerParentID(ctx, callerSessionID);
  try {
    await ctx.session.synthetic({
      sessionID: parentID,
      text: renderParentMessage(callerSessionID, topic, payload),
      description: `waypoint_message: ${topic}`,
      resume: true,
      delivery: "queue",
    });
  } catch (error) {
    throw new Error(`转发给父会话失败：${errorMessage(error)}`);
  }
}

export async function describeCandidates(
  planDirectory: string,
): Promise<string> {
  let entries;
  try {
    entries = await readdir(planDirectory, { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return "`docs/plan/` 不存在。";
    }
    if (isErrno(error, "ENOTDIR")) {
      return "`docs/plan` 不是目录。";
    }
    return `无法读取 \`docs/plan/\`：${describeFsError(error, "读取目录")}`;
  }

  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));

  if (files.length === 0) {
    return "`docs/plan/` 下没有 `.md` 候选。";
  }

  return [
    "`docs/plan/` 候选：",
    ...files.map((file) => `- \`docs/plan/${file}\``),
  ].join("\n");
}

export async function describePlanCandidates(
  projectRoot: string,
): Promise<string> {
  return describeCandidates(path.join(projectRoot, "docs", "plan"));
}

/** 读取已存在的文件；不存在返回 undefined。其它错误转换为可读的 StopError。 */
export async function readExisting(
  absolute: string,
  label: string,
): Promise<string | undefined> {
  try {
    return await readFile(absolute, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined;
    throw new StopError(
      `读取 ${label} 失败：\`${absolute}\`（${describeFsError(
        error,
        "读取文件",
      )}）。已停止，未覆盖任何文件。`,
    );
  }
}

/** 只接受普通文件或不存在；目录、符号链接等一律停止。 */
export async function entryKind(
  absolute: string,
  label: string,
): Promise<"file" | "missing"> {
  try {
    const info = await lstat(absolute);
    if (info.isFile()) return "file";
    throw new StopError(`${label} 不是普通文件：\`${absolute}\`。已停止。`);
  } catch (error) {
    if (error instanceof StopError) throw error;
    if (isErrno(error, "ENOENT")) return "missing";
    throw new StopError(
      `无法访问 ${label}：\`${absolute}\`（${describeFsError(
        error,
        "读取文件",
      )}）。已停止。`,
    );
  }
}
