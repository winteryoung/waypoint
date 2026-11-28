/**
 * 任务文件：创建 plan / memory、写激活标记、还原与校验当前任务，以及 `/plan-start`。
 *
 * 依赖 `session` 及更下层；命令与 hook 从这里取任务定位，不反向引用它们。
 */

import type { Plugin } from "@opencode/plugin";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { StopError, describeFsError, errorMessage, isErrno } from "./errors.ts";
import {
  TASK_ID_PATTERN,
  equalsPath,
  isAbsolutePath,
  isInside,
  parseTarget,
} from "./paths.ts";
import type { Target } from "./paths.ts";
import {
  fillPrompt,
  fillSkeleton,
  pluginDirectory,
  readConventions,
  readPluginFile,
  readPrompt,
  summarizePrompt,
} from "./plugin-files.ts";
import {
  describePlanCandidates,
  readExisting,
  resolveProjectRoot,
  storageKey,
} from "./session.ts";
import type { CommandInput } from "./session.ts";
import { PLAN_DISCUSSION_STATUS, locateStatus } from "./status.ts";

export const NO_FILES_CREATED = "已停止，未创建任何任务文件。";
const INITIAL_STATUS = PLAN_DISCUSSION_STATUS;

/** 校验解析出的目标仍位于项目根下的 plan / memory 目录内。 */
export function assertTargetLayout(projectRoot: string, target: Target): void {
  if (!isInside(target.planAbsolute, path.join(projectRoot, "docs", "plan"))) {
    throw new StopError(
      `Plan 路径不在本项目的 \`docs/plan/\` 下：\`${target.planAbsolute}\`。已停止。`,
    );
  }
  if (
    !isInside(target.memoryAbsolute, path.join(projectRoot, "docs", "memory"))
  ) {
    throw new StopError(
      `Memory 路径不在本项目的 \`docs/memory/\` 下：\`${target.memoryAbsolute}\`。已停止。`,
    );
  }
}

/** 排他写；已存在时调用方已按只读处理，写入竞态（EEXIST）报错且不覆盖。 */
async function createExclusive(
  absolute: string,
  content: string,
  label: string,
): Promise<void> {
  try {
    await mkdir(path.dirname(absolute), { recursive: true });
  } catch (error) {
    throw new StopError(
      `无法创建 ${label} 的目录：\`${path.dirname(absolute)}\`（${describeFsError(
        error,
        "创建目录",
      )}）。已停止。`,
    );
  }

  try {
    await writeFile(absolute, content, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (isErrno(error, "EEXIST")) {
      throw new StopError(
        `写入前 ${label} 已被并发创建：\`${absolute}\`。已停止，未覆盖。请重试或检查该文件。`,
      );
    }
    throw new StopError(
      `创建 ${label} 失败：\`${absolute}\`（${describeFsError(
        error,
        "写入文件",
      )}）。已停止。`,
    );
  }
}

/** memory 失败时，如果 plan 是本次新建的，补充已创建状态，避免用户以为什么都没发生。 */
function annotateMemoryFailure(
  error: unknown,
  target: Target,
  planCreated: boolean,
): unknown {
  if (!planCreated || !(error instanceof StopError)) return error;
  return new StopError(
    `已创建 plan：\`${target.planAbsolute}\`；处理 memory 失败：\`${target.memoryAbsolute}\`。\n${error.message}`,
  );
}

async function ensureDocuments(target: Target): Promise<void> {
  // 先读两份模板：任一缺失或不可读，都在创建任何任务文件之前停下。
  const templateDirectory = path.join(
    pluginDirectory(NO_FILES_CREATED),
    "templates",
  );
  const planTemplate = await readPluginFile(
    path.join(templateDirectory, "plan.md"),
    "templates/plan.md",
    "模板",
    NO_FILES_CREATED,
  );
  const memoryTemplate = await readPluginFile(
    path.join(templateDirectory, "memory.md"),
    "templates/memory.md",
    "模板",
    NO_FILES_CREATED,
  );

  const planContent = fillSkeleton(planTemplate, {
    task: target.task,
    status: INITIAL_STATUS,
  });

  // 先判断 plan：已存在的 plan 只读，且状态行必须可读。
  const existingPlan = await readExisting(target.planAbsolute, "plan");
  let planCreated = false;

  if (existingPlan === undefined) {
    // 新建 plan 也必须能从模板生成可读状态行；不要求等于初始状态。
    const createdStatus = locateStatus(planContent)?.status;
    if (createdStatus === undefined || createdStatus.length === 0) {
      throw new StopError(
        "templates/plan.md 缺少可读的 `> 工作流状态` 行。已停止，未创建任何任务文件。",
      );
    }
    await createExclusive(target.planAbsolute, planContent, "plan");
    planCreated = true;
  } else {
    const status = locateStatus(existingPlan)?.status;
    if (status === undefined) {
      throw new StopError(
        `Plan 缺少 \`> 工作流状态\` 行：\`${target.planAbsolute}\`。已停止；请先补上该行再运行。`,
      );
    }
    if (status.length === 0) {
      throw new StopError(
        `Plan 的 \`> 工作流状态\` 为空：\`${target.planAbsolute}\`。已停止；请先写入当前状态再运行。`,
      );
    }
  }

  // 单独判断 memory；已存在只读。
  let existingMemory: string | undefined;
  try {
    existingMemory = await readExisting(target.memoryAbsolute, "memory");
  } catch (error) {
    throw annotateMemoryFailure(error, target, planCreated);
  }

  if (existingMemory === undefined) {
    try {
      const memoryContent = fillSkeleton(memoryTemplate, {
        task: target.task,
      });
      await createExclusive(target.memoryAbsolute, memoryContent, "memory");
    } catch (error) {
      throw annotateMemoryFailure(error, target, planCreated);
    }
  }
}

/** 从激活标记还原任务；任何形状或路径不符都返回 undefined（丢弃标记）。 */
export function targetFromMarker(
  projectRoot: string,
  active: unknown,
): Target | undefined {
  if (typeof active !== "object" || active === null) return undefined;
  const record = active as {
    task?: unknown;
    plan?: unknown;
    memory?: unknown;
  };

  const task = record.task;
  if (typeof task !== "string" || !TASK_ID_PATTERN.test(task)) {
    return undefined;
  }
  if (
    typeof record.plan !== "string" ||
    !isAbsolutePath(record.plan) ||
    typeof record.memory !== "string" ||
    !isAbsolutePath(record.memory)
  ) {
    return undefined;
  }

  const planAbsolute = path.resolve(
    projectRoot,
    "docs",
    "plan",
    `${task}.md`,
  );
  const memoryAbsolute = path.resolve(
    projectRoot,
    "docs",
    "memory",
    `${task}.md`,
  );

  if (!equalsPath(path.resolve(record.plan), planAbsolute)) return undefined;
  if (!equalsPath(path.resolve(record.memory), memoryAbsolute)) {
    return undefined;
  }

  return { task, planAbsolute, memoryAbsolute };
}

type TaskTarget =
  | { ok: true; target: Target }
  | { ok: false; message: string };

/** 只从 `active/<sessionID>` 取当前任务；任务参数只由 `/plan-start` 接收。 */
async function resolveTaskTarget(
  ctx: Plugin.Context,
  sessionID: string,
  projectRoot: string,
): Promise<TaskTarget> {
  let active: unknown;
  try {
    active = await ctx.storage.get(storageKey(sessionID));
  } catch (error) {
    throw new StopError(
      `无法读取激活标记（session ${sessionID}）：${errorMessage(error)}。已停止。`,
    );
  }

  const target = targetFromMarker(projectRoot, active);
  if (target === undefined) {
    const candidates = await describePlanCandidates(projectRoot);
    return {
      ok: false,
      message: [
        "当前会话没有激活任务。请先运行 `/plan-start <任务名>` 激活任务，再运行本命令。",
        "",
        candidates,
      ].join("\n"),
    };
  }

  return { ok: true, target };
}

/** 解析并校验当前会话的任务；各门禁命令与 `/plan-close` 共用的前置步骤。 */
export async function resolveTaskContext(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<{ projectRoot: string; target: Target }> {
  const projectRoot = await resolveProjectRoot(ctx, input.sessionID);
  const resolved = await resolveTaskTarget(
    ctx,
    input.sessionID,
    projectRoot,
  );
  if (!resolved.ok) throw new StopError(resolved.message);

  const { target } = resolved;
  assertTargetLayout(projectRoot, target);
  return { projectRoot, target };
}

/** 读取 plan 内容；不存在或读不到就停。 */
export async function readPlanOrStop(absolute: string): Promise<string> {
  const content = await readExisting(absolute, "plan");
  if (content === undefined) {
    throw new StopError(
      `找不到 plan：\`${absolute}\`。已停止，未写入或删除任何文件。`,
    );
  }
  return content;
}

/**
 * `/plan-start`：准备任务文件并交接。
 *
 * 只在当前会话执行：解析项目根与任务参数，创建缺失的 plan / memory，
 * 写激活标记，再以 synthetic 消息要求当前会话实际读取两份文件。
 */
export async function startTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const { sessionID } = input;
  const projectRoot = await resolveProjectRoot(ctx, sessionID);
  const raw = input.prompt.text.trim();

  if (raw.length === 0) {
    const candidates = await describePlanCandidates(projectRoot);
    throw new StopError(
      [
        "未指定任务。请传入任务名或 plan 路径，例如 `/plan-start my-task`。",
        "",
        candidates,
      ].join("\n"),
    );
  }

  const parsed = parseTarget(projectRoot, raw);
  if (!parsed.ok) {
    const candidates = await describePlanCandidates(projectRoot);
    throw new StopError(
      [
        `无法解析任务参数 \`${raw}\`：${parsed.reason}。`,
        "",
        candidates,
      ].join("\n"),
    );
  }

  const { target } = parsed;

  // 创建任何任务文件之前先校验约定与交接提示词；读不到就停，不写激活标记。
  await readConventions(NO_FILES_CREATED);
  const handoffTemplate = await readPrompt(
    "plan-start.md",
    "提示词",
    NO_FILES_CREATED,
  );

  await ensureDocuments(target);

  await ctx.storage.set(storageKey(sessionID), {
    task: target.task,
    plan: target.planAbsolute,
    memory: target.memoryAbsolute,
  });

  // synthetic：全文进模型，界面只显示首行摘要。
  await ctx.session.synthetic({
    sessionID,
    text: fillPrompt(handoffTemplate, {
      plan: target.planAbsolute,
      memory: target.memoryAbsolute,
    }),
    description: summarizePrompt(handoffTemplate),
    resume: true,
    delivery: input.delivery,
  });
}
