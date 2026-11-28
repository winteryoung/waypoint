/**
 * 命令：状态推进共用例程、四条交接命令、`/plan-close` 与命令注册的公共外壳。
 *
 * 依赖 `tasks` 及更下层；`message-tool` 复用这里的门禁推进，命令本身不引用消息工具。
 */

import type { Plugin } from "@opencode/plugin";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  deleteTaskFiles,
  finishClosedTask,
  recoverPartialClose,
} from "./close.ts";
import {
  PLUGIN_ID,
  StopError,
  describeFsError,
  errorMessage,
  handleCommandFailure,
} from "./errors.ts";
import type { Target } from "./paths.ts";
import {
  fillPrompt,
  pluginDirectory,
  readPluginFile,
  readPrompt,
  summarizePrompt,
} from "./plugin-files.ts";
import {
  autoFastKey,
  clearAutoFastMarker,
  clearCompactionMarker,
  compactBeforeHandoff,
  entryKind,
  storageKey,
} from "./session.ts";
import type { CommandInput, WaypointCommand } from "./session.ts";
import { readPlanOrStop, resolveTaskContext } from "./tasks.ts";
import {
  SEDIMENT_STATUS,
  decideClose,
  decideCode,
  decideCodeReview,
  decidePlanReview,
  decideSediment,
  locateStatus,
  replaceStatus,
} from "./status.ts";
import type { CodeDecision } from "./status.ts";

export const START_COMMAND = "plan-start";
export const PLAN_REVIEW_COMMAND = "plan-review";
export const CODE_COMMAND = "code";
export const CODE_REVIEW_COMMAND = "code-review";
export const SEDIMENT_COMMAND = "plan-sediment";
export const CLOSE_COMMAND = "plan-close";
export const CODE_AUTO_REVIEW_FLAG = "--auto-review";
export const CODE_AUTO_FAST_REVIEW_FLAG = "--auto-fast-review";
export const FAST_REVIEW_FLAG = "--fast";

/** 不收开关的命令不接受任何剩余文本；错误指向 `/plan-start`。 */
function rejectTaskArgument(command: string, raw: string): void {
  const value = raw.trim();
  if (value.length === 0) return;
  throw new StopError(
    `\`/${command}\` 不接受任务参数（收到 \`${value}\`），只使用当前会话的激活任务。请先运行 \`/plan-start <任务名>\` 激活任务，再运行 \`/${command}\`。`,
  );
}

type CodeArguments =
  | { ok: true; autoReview: boolean; autoFastReview: boolean }
  | { ok: false; reason: string };

/**
 * `/code` 只接受独立的 `--auto-review` 与 `--auto-fast-review`：后者隐含自动复核，
 * 两者不能同时出现；其余文本或未知 `--` 参数都报错，重复同一开关按一次处理。
 */
function parseCodeArguments(raw: string): CodeArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let autoReview = false;
  let autoFastReview = false;

  for (const token of tokens) {
    if (token === CODE_AUTO_REVIEW_FLAG) {
      autoReview = true;
      continue;
    }
    if (token === CODE_AUTO_FAST_REVIEW_FLAG) {
      autoFastReview = true;
      continue;
    }
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `未知参数 \`${token}\`，只支持 \`${CODE_AUTO_REVIEW_FLAG}\` 与 \`${CODE_AUTO_FAST_REVIEW_FLAG}\`。`,
      };
    }
    return {
      ok: false,
      reason: `不接受任务参数（收到 \`${token}\`），只使用当前会话的激活任务。`,
    };
  }

  if (autoReview && autoFastReview) {
    return {
      ok: false,
      reason: `\`${CODE_AUTO_REVIEW_FLAG}\` 与 \`${CODE_AUTO_FAST_REVIEW_FLAG}\` 不能同时使用，二者只能选一个。`,
    };
  }

  return { ok: true, autoReview, autoFastReview };
}

type FastArguments =
  | { ok: true; fast: boolean }
  | { ok: false; reason: string };

/** `/plan-review` 与 `/code-review` 只接受独立的 `--fast`；重复按一次处理。 */
function parseFastArguments(raw: string): FastArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let fast = false;

  for (const token of tokens) {
    if (token === FAST_REVIEW_FLAG) {
      fast = true;
      continue;
    }
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `未知参数 \`${token}\`，只支持 \`${FAST_REVIEW_FLAG}\`。`,
      };
    }
    return {
      ok: false,
      reason: `不接受任务参数（收到 \`${token}\`），只使用当前会话的激活任务。`,
    };
  }

  return { ok: true, fast };
}

/** 解析失败与其余命令一致：指向 `/plan-start`，不发交接。 */
function parseFastArgumentsOrStop(command: string, raw: string): boolean {
  const parsed = parseFastArguments(raw);
  if (!parsed.ok) {
    throw new StopError(
      `\`/${command}\` ${parsed.reason}请先运行 \`/plan-start <任务名>\` 激活任务，再运行 \`/${command}\`。`,
    );
  }
  return parsed.fast;
}

type TransitionCommand = {
  /** 命令名（不含 `/`），用于失败文案里的“请重跑”。 */
  command: string;
  /** 插件目录下的提示词文件名。 */
  promptFile: string;
  /** 可选的追加提示词；与主提示词一起读取并拼接。 */
  appendPromptFile?: string;
  /** 已解析并校验的目标；处理器内部用它钉住任务，避免再次读 active 标记。 */
  target?: Target;
  /** 门禁判定；返回 `next` 时在本例程内推进状态。 */
  decide: (status: string | undefined) => CodeDecision;
};

/**
 * 读→判之后重读一次，确认状态没被人或另一个会话改过，再只替换状态值。
 * 复核结论的 `pass` 与各命令共用这一段，保证并发变化时停下不覆盖。
 */
export async function rewriteStatusAfterReread(
  target: Target,
  originalStatus: string | undefined,
  next: string,
  command: string,
): Promise<void> {
  const latestPlan = await readPlanOrStop(target.planAbsolute);
  const latestLocation = locateStatus(latestPlan);
  if (
    latestLocation === undefined ||
    latestLocation.status !== originalStatus
  ) {
    throw new StopError(
      `Plan 的状态在读取后发生了变化（现在是 \`${
        latestLocation?.status ?? "缺失"
      }\`）。已停止，未写入任何文件；请确认后重跑 \`/${command}\`。`,
    );
  }

  try {
    await writeFile(
      target.planAbsolute,
      replaceStatus(latestPlan, latestLocation, next),
      "utf8",
    );
  } catch (error) {
    throw new StopError(
      `写入 plan 状态失败：\`${target.planAbsolute}\`（${describeFsError(
        error,
        "写入文件",
      )}）。已停止，状态未改变。`,
    );
  }
}

/** 放行后只在需要推进时改写状态行；提示词读不到就停，不先改状态。 */
export async function runTransitionCommand(
  ctx: Plugin.Context,
  input: CommandInput,
  step: TransitionCommand,
): Promise<void> {
  const { target } =
    step.target !== undefined
      ? { target: step.target }
      : await resolveTaskContext(ctx, input);

  const originalPlan = await readPlanOrStop(target.planAbsolute);
  const originalStatus = locateStatus(originalPlan)?.status;
  const decision = step.decide(originalStatus);
  if (decision.action === "stop") throw new StopError(decision.reason);

  const mainTemplate = await readPrompt(step.promptFile, "提示词");
  let template = mainTemplate;
  if (step.appendPromptFile !== undefined) {
    const appended = await readPrompt(step.appendPromptFile, "提示词");
    template = `${mainTemplate.replace(/\s+$/, "")}\n\n${appended}`;
  }

  let advancedStatus: string | undefined;
  if (decision.next !== undefined) {
    // 约定要求改写前重读：这期间 plan 可能被人或另一个会话改过。
    await rewriteStatusAfterReread(
      target,
      originalStatus,
      decision.next,
      step.command,
    );
    advancedStatus = decision.next;
  }

  // 先压缩再交接：摘要里能带上刚写入的状态。
  await compactBeforeHandoff(ctx, input.sessionID, target.task, step.command);

  try {
    await ctx.session.synthetic({
      sessionID: input.sessionID,
      text: fillPrompt(template, {
        task: target.task,
        plan: target.planAbsolute,
        memory: target.memoryAbsolute,
      }),
      description: summarizePrompt(template),
      resume: true,
      delivery: "queue",
    });
  } catch (error) {
    await clearCompactionMarker(ctx, input.sessionID);
    throw new StopError(
      advancedStatus !== undefined
        ? `状态已写入 \`${advancedStatus}\`，但交接没有发出（${errorMessage(
            error,
          )}）。已停止；直接重跑 \`/${step.command}\` 即可补发，无需改状态。`
        : `交接没有发出（${errorMessage(error)}）。已停止，状态未改变。`,
    );
  }
}

// ---------------------------------------------------------------------------
// /plan-review：方案复核门禁、推进状态，并把复核协议交给当前会话。
// ---------------------------------------------------------------------------

export async function planReviewTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const fast = parseFastArgumentsOrStop(PLAN_REVIEW_COMMAND, input.prompt.text);
  await runTransitionCommand(ctx, input, {
    command: PLAN_REVIEW_COMMAND,
    promptFile: fast ? "plan-review-fast.md" : "plan-review.md",
    appendPromptFile: "plan-review-common.md",
    decide: decidePlanReview,
  });
}

// ---------------------------------------------------------------------------
// /code：编码门禁、推进状态，并把一句话交接交给当前会话。
// ---------------------------------------------------------------------------

export async function codeTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const parsed = parseCodeArguments(input.prompt.text);
  if (!parsed.ok) {
    throw new StopError(
      `\`/${CODE_COMMAND}\` ${parsed.reason}请先运行 \`/plan-start <任务名>\` 激活任务，再运行 \`/${CODE_COMMAND}\`。`,
    );
  }

  // 先钉住目标，标记与交接都指向同一个任务，避免中间 active 标记被改写。
  const { target } = await resolveTaskContext(ctx, input);

  // 上一次 `/code` 留下的自动快复核标记不能影响本次（不论是否 fast）。
  await clearAutoFastMarker(ctx, input.sessionID);

  if (parsed.autoFastReview) {
    try {
      await ctx.storage.set(autoFastKey(input.sessionID), {
        task: target.task,
      });
    } catch (error) {
      throw new StopError(
        `写入自动快复核标记失败（session ${input.sessionID}）：${errorMessage(
          error,
        )}。已停止，未交接编码。`,
      );
    }
  }

  try {
    await runTransitionCommand(ctx, input, {
      command: CODE_COMMAND,
      promptFile: "code.md",
      appendPromptFile:
        parsed.autoReview || parsed.autoFastReview
          ? "code-auto-review.md"
          : undefined,
      target,
      decide: decideCode,
    });
  } catch (error) {
    // 交接没建立起来，标记不能留下误导下一次上报。
    if (parsed.autoFastReview) {
      await clearAutoFastMarker(ctx, input.sessionID);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// /code-review：实现复核门禁、推进状态，并把复核协议交给当前会话。
// ---------------------------------------------------------------------------

export async function codeReviewTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  const fast = parseFastArgumentsOrStop(CODE_REVIEW_COMMAND, input.prompt.text);
  await runTransitionCommand(ctx, input, {
    command: CODE_REVIEW_COMMAND,
    promptFile: fast ? "code-review-fast.md" : "code-review.md",
    appendPromptFile: "code-review-common.md",
    decide: decideCodeReview,
  });
}

// ---------------------------------------------------------------------------
// /plan-sediment：沉淀门禁、交接沉淀清单。命令不写文件、不提交。
// ---------------------------------------------------------------------------

export async function sedimentTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  rejectTaskArgument(SEDIMENT_COMMAND, input.prompt.text);
  const { projectRoot, target } = await resolveTaskContext(ctx, input);

  const originalPlan = await readPlanOrStop(target.planAbsolute);

  const decision = decideSediment(locateStatus(originalPlan)?.status);
  if (decision.action === "stop") {
    throw new StopError(decision.reason);
  }

  const sedimentTemplate = await readPrompt("plan-sediment.md", "提示词");
  // 模板随插件安装；交接里给绝对路径，模型在用户项目里也能读到。
  const planTemplatePath = path.join(
    pluginDirectory(),
    "templates",
    "plan.md",
  );
  await readPluginFile(planTemplatePath, "templates/plan.md", "模板");

  await compactBeforeHandoff(
    ctx,
    input.sessionID,
    target.task,
    SEDIMENT_COMMAND,
  );

  try {
    await ctx.session.synthetic({
      sessionID: input.sessionID,
      text: fillPrompt(sedimentTemplate, {
        task: target.task,
        plan: target.planAbsolute,
        memory: target.memoryAbsolute,
        root: projectRoot,
        template: planTemplatePath,
        status: SEDIMENT_STATUS,
      }),
      description: summarizePrompt(sedimentTemplate),
      resume: true,
      delivery: "queue",
    });
  } catch (error) {
    await clearCompactionMarker(ctx, input.sessionID);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// /plan-close：纯删除。状态门禁之后全部由代码判定并执行。
// ---------------------------------------------------------------------------

/** 成功报告：命令没有返回值通道，只能让模型只转述一次结论。 */
async function reportCloseSuccess(
  ctx: Plugin.Context,
  input: CommandInput,
  message: string,
): Promise<void> {
  await ctx.session.synthetic({
    sessionID: input.sessionID,
    text: [
      message,
      "",
      "以上是 `/plan-close` 的执行结果。只向用户转述这些事实，不要再读取、修改、提交或删除任何文件。",
    ].join("\n"),
    description: summarizePrompt(message),
    resume: true,
    delivery: input.delivery,
  });
}

/** 删除已经成功后的收尾：标记清理或报告失败，都不能把结果报成「关闭失败」。 */
async function finishCloseReport(
  ctx: Plugin.Context,
  input: CommandInput,
  message: string,
): Promise<void> {
  let cleaned = true;
  try {
    await ctx.storage.remove(storageKey(input.sessionID));
  } catch (error) {
    cleaned = false;
    console.error(
      `[${PLUGIN_ID}] 关闭成功后清理激活标记失败（session ${input.sessionID}）:`,
      error,
    );
  }

  const text = [
    message,
    "",
    cleaned
      ? "已清理激活标记，不再写入或删除任何文件。"
      : "激活标记未清理；它只会在会话删除时再被清理。",
  ].join("\n");

  try {
    await reportCloseSuccess(ctx, input, text);
  } catch (error) {
    console.error(
      `[${PLUGIN_ID}] 关闭已完成，但发送报告失败。结果：\n${text}`,
      error,
    );
  }
}

export async function closeTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  rejectTaskArgument(CLOSE_COMMAND, input.prompt.text);
  const { projectRoot, target } = await resolveTaskContext(ctx, input);

  const planKind = await entryKind(target.planAbsolute, "plan");
  const memoryKind = await entryKind(target.memoryAbsolute, "memory");

  // 半成品与重复关闭必须先于状态门禁判断，否则会误报成「未入库」。
  if (planKind === "missing" && memoryKind === "missing") {
    const result = await finishClosedTask(
      projectRoot,
      target.planAbsolute,
      target.memoryAbsolute,
    );
    if (!result.ok) throw new StopError(result.message);

    await finishCloseReport(ctx, input, result.message);
    return;
  }

  if (planKind === "missing") {
    const result = await recoverPartialClose(
      projectRoot,
      target.planAbsolute,
      target.memoryAbsolute,
    );
    if (!result.ok) throw new StopError(result.message);

    await finishCloseReport(ctx, input, result.message);
    return;
  }

  const originalPlan = await readPlanOrStop(target.planAbsolute);

  const decision = decideClose(locateStatus(originalPlan)?.status);
  if (decision.action === "stop") {
    throw new StopError(decision.reason);
  }

  const result = await deleteTaskFiles(
    projectRoot,
    target.planAbsolute,
    memoryKind === "file" ? target.memoryAbsolute : undefined,
    originalPlan,
  );
  if (!result.ok) throw new StopError(result.message);

  await finishCloseReport(ctx, input, result.message);
}

// ---------------------------------------------------------------------------
// 命令注册的公共外壳。
// ---------------------------------------------------------------------------

/** 所有命令共用同一层：捕获任务异常并交给 `handleCommandFailure` 收口。 */
export function makeCommand(
  ctx: Plugin.Context,
  name: string,
  description: string,
  run: (ctx: Plugin.Context, input: CommandInput) => Promise<void>,
): WaypointCommand {
  return {
    name,
    description,
    async execute(input) {
      try {
        await run(ctx, input);
      } catch (error) {
        handleCommandFailure(name, error);
      }
    },
  };
}
