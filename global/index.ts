import { Plugin } from "@opencode/plugin";
import { lstat, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deleteTaskFiles,
  finishClosedTask,
  recoverPartialClose,
} from "./close.ts";
import {
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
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

/**
 * waypoint：工作流起点、方案复核、编码、实现复核、沉淀与收尾。
 *
 * `/plan-start [task]` 只在当前会话执行：
 * 1. 从调用会话解析项目根，确保 `docs/plan/<task>.md` 与 `docs/memory/<task>.md` 存在；
 * 2. 按 sessionID 写入激活标记；
 * 3. 以 synthetic 消息交接，要求当前会话实际读取两份文件并报告 `> 工作流状态`。
 *
 * 只有 `/plan-start` 接收任务参数；其余命令只从 `active/<sessionID>` 取当前任务，
 * 传任何非空文本都报错并指向 `/plan-start`。
 *
 * `/plan-review` 认 `方案讨论` 与 `方案复核中`：前者启动时只把状态行写成
 * `方案复核中`，其余字节不动；放行后把 `plan-review.md` 的复核协议交给当前会话，
 * 由模型起只读子代理复核方案；结论确定后由主代理用 `waypoint_message` 的
 * `plan-review.result` 上报，插件写入 `方案复核通过`。
 *
 * `/plan-sediment` 复用同一条任务定位规则：只认 `实现复核通过`，
 * 把 `plan-sediment.md` 的沉淀清单交给模型；沉淀由人提交，命令不写任何文件。
 *
 * `/code [--auto-review]` 认 `方案复核通过` 与 `执行中`：前者启动时只把状态行写成
 * `执行中`，其余字节不动；放行后把 `code.md` 的交接交给当前会话，由模型起子代理
 * 完成编码与测试。`--auto-review` 额外拼接 `code-auto-review.md`，要求子代理结束时
 * 用 `waypoint_message` 上报结果。
 *
 * `/code-review` 认 `执行中` 与 `实现复核中`：前者启动时只把状态行写成
 * `实现复核中`，其余字节不动；放行后把 `code-review.md` 的复核协议交给当前会话，
 * 由模型起只读子代理复核实现；结论确定后由主代理用 `waypoint_message` 的
 * `code-review.result` 上报，插件写入 `实现复核通过`。
 *
 * `/plan-close` 只认 `知识已沉淀`，不交给模型：由代码校验两节、工作区与入库
 * 状态后删除任务文件并提交，成功用 synthetic 报告，失败直接抛错。
 *
 * `waypoint_message` 工具按 `topic` 交给插件处理器，或把信封转发给父会话；
 * `auto-review.result` 在工具调用内复用既有实现复核门禁推进状态，
 * `plan-review.result` / `code-review.result` 的 `pass` 由插件原子写入通过态。
 *
 * `context` hook 只按会话标记决定可见性：本会话有标记时注入 plan 约定并保留工具；
 * 本会话无、父会话有标记时只保留工具；两边都无时从本次请求删除
 * `waypoint_message`；父会话查询或父标记读取失败时保留工具（fail open）。
 * 约定、命令提示词与 plan / memory 模板随插件安装，运行时从本文件同目录读取。
 *
 * 四个交接命令（`/plan-review`、`/code`、`/code-review`、`/plan-sediment`）在交接前
 * 先压缩主会话历史：写一次性标记 → `compact({ delivery: "queue" })` → 以 `queue`
 * 交接。`compaction` hook 命中未过期标记时用插件按 plan 拼的摘要代替模型摘要；
 * 未命中、过期或任何一步失败都回落默认摘要。`/plan-start` 不压缩，仍透传投递方式。
 */

const PLUGIN_ID = "waypoint";
const START_COMMAND = "plan-start";
const PLAN_REVIEW_COMMAND = "plan-review";
const CODE_COMMAND = "code";
const CODE_REVIEW_COMMAND = "code-review";
const SEDIMENT_COMMAND = "plan-sediment";
const CLOSE_COMMAND = "plan-close";
const MESSAGE_TOOL_NAME = "waypoint_message";
const AUTO_REVIEW_TOPIC = "auto-review.result";
const PLAN_REVIEW_RESULT_TOPIC = "plan-review.result";
const CODE_REVIEW_RESULT_TOPIC = "code-review.result";
const MESSAGE_TO_PLUGIN = "plugin";
const MESSAGE_TO_PARENT = "parent";
const CODE_AUTO_REVIEW_FLAG = "--auto-review";
const INITIAL_STATUS = PLAN_DISCUSSION_STATUS;
const TASK_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const STORAGE_PREFIX = "active/";
const COMPACTION_PREFIX = "compaction/";
/**
 * 压缩是一次性动作：标记只用来区分「waypoint 在交接前排的压缩」与用户手动 `/compact`。
 * 命令把压缩项放进 inbox 就返回，hook 在另一个回调里执行，两段代码只共享 storage；
 * 进程重启后残留的标记没有对应压缩，过期即按不存在处理。
 */
const COMPACTION_MARKER_TTL_MS = 2 * 60 * 1000;
const GOAL_HEADING = "目标";
const DECISIONS_HEADING = "待决策";
const SUMMARY_SECTION_PATTERN = /^##\s+(.+?)\s*$/;
const PLAN_PREFIX = "docs/plan/";
const NO_FILES_CREATED = "已停止，未创建任何任务文件。";
const CASE_INSENSITIVE_PATHS =
  process.platform === "win32" || process.platform === "darwin";

export class StopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StopError";
  }
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === code
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function describeFsError(error: unknown, action: string): string {
  if (isErrno(error, "EACCES") || isErrno(error, "EPERM")) {
    return `${action}：权限不足。`;
  }
  if (isErrno(error, "EISDIR")) {
    return `${action}：路径是目录。`;
  }
  if (isErrno(error, "ENOTDIR")) {
    return `${action}：父路径不是目录。`;
  }
  if (isErrno(error, "ENOENT")) {
    return `${action}：路径不存在。`;
  }
  if (isErrno(error, "EBUSY")) {
    return `${action}：文件被占用。`;
  }
  return `${action}：${errorMessage(error)}`;
}

/** 只用三处替换生成实际文件；模板其余字节保持原样。 */
function fillSkeleton(
  skeleton: string,
  values: { task: string; status?: string },
): string {
  let output = skeleton;
  output = output.split("<任务名>").join(values.task);
  output = output.split("<task>").join(values.task);
  if (values.status !== undefined) {
    output = output.split("<当前节点名>").join(values.status);
  }
  return output;
}

/** 提示词占位符只做精确文本替换：单遍扫描，未知占位符原样保留。 */
function fillPrompt(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(/<([A-Za-z]+)>/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}

/** 界面摘要取第一个非空行，去掉标题井号与 BOM 并截到 80 字符。 */
function summarizePrompt(template: string): string {
  const line = template
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find((item) => item.trim().length > 0);
  if (line === undefined) return "工作流命令";
  const summary = line.replace(/^#+\s*/, "").trim();
  if (summary.length === 0) return "工作流命令";
  return summary.length > 80 ? summary.slice(0, 80) : summary;
}

type Target = {
  task: string;
  planAbsolute: string;
  memoryAbsolute: string;
};

type Parsed = { ok: true; target: Target } | { ok: false; reason: string };

function startsWithPath(value: string, prefix: string): boolean {
  return CASE_INSENSITIVE_PATHS
    ? value.toLowerCase().startsWith(prefix.toLowerCase())
    : value.startsWith(prefix);
}

function equalsPath(value: string, expected: string): boolean {
  return CASE_INSENSITIVE_PATHS
    ? value.toLowerCase() === expected.toLowerCase()
    : value === expected;
}

function isAbsolutePath(value: string): boolean {
  const normalized = value.replaceAll("\\", "/");
  return (
    path.isAbsolute(normalized) ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.startsWith("//")
  );
}

/** 判断 child 是否严格位于 parent 之内（不含 parent 自身）。 */
function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative.length > 0 &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** 识别并规范化 `docs/plan/` 前缀；大小写不敏感平台保留后续路径的原始大小写。 */
function normalizePlanPrefix(value: string): string | undefined {
  if (!startsWithPath(value, PLAN_PREFIX)) return undefined;
  return `${PLAN_PREFIX}${value.slice(PLAN_PREFIX.length)}`;
}

/** 归一化参数并解析出 plan / memory 的绝对路径。 */
function parseTarget(projectRoot: string, raw: string): Parsed {
  let value = raw.trim().replaceAll("\\", "/");

  while (value.startsWith("./")) value = value.slice(2);

  if (value.length === 0) {
    return { ok: false, reason: "参数为空" };
  }

  const segments = value.split("/");
  if (segments.some((segment) => segment === "..")) {
    return { ok: false, reason: "路径不能包含 `..`" };
  }

  const planDirectory = path.join(projectRoot, "docs", "plan");
  let planRelative: string;
  let pathShaped = true;

  const looksAbsolute = isAbsolutePath(value);
  const normalizedPlanPrefix = normalizePlanPrefix(value);

  if (looksAbsolute) {
    const absolute = path.resolve(value);
    const relative = path.relative(planDirectory, absolute);
    if (
      relative.length === 0 ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      return {
        ok: false,
        reason: "绝对路径必须位于本项目的 `docs/plan/` 下",
      };
    }
    planRelative = `docs/plan/${relative.split(path.sep).join("/")}`;
  } else if (normalizedPlanPrefix !== undefined) {
    planRelative = normalizedPlanPrefix;
  } else if (equalsPath(value, "docs/plan")) {
    return { ok: false, reason: "`docs/plan` 是目录，不是 plan 文件" };
  } else {
    planRelative = `docs/plan/${value}`;
    // 单个裸名字按任务 id 处理（可省略 `.md`）；不支持子目录。
    pathShaped = value.includes("/");
  }

  planRelative = path.posix.normalize(planRelative);

  if (!planRelative.startsWith(PLAN_PREFIX)) {
    return { ok: false, reason: "路径必须位于本项目的 `docs/plan/` 下" };
  }

  const relativePlanPath = planRelative.slice(PLAN_PREFIX.length);
  if (relativePlanPath.includes("/")) {
    return {
      ok: false,
      reason: "Plan 必须直接位于 `docs/plan/` 下，不支持子目录",
    };
  }

  if (!planRelative.endsWith(".md")) {
    if (pathShaped) {
      return { ok: false, reason: "Plan 路径必须以 `.md` 结尾" };
    }
    planRelative = `${planRelative}.md`;
  }

  const base = path.posix.basename(planRelative);
  const task = base.slice(0, -".md".length);
  if (!TASK_ID_PATTERN.test(task)) {
    return {
      ok: false,
      reason:
        "任务 id 只能包含字母、数字、`.`、`_`、`-`（由文件名去掉 `.md` 得到）",
    };
  }

  const planAbsolute = path.resolve(projectRoot, path.normalize(planRelative));
  const memoryRelative = `docs/memory/${task}.md`;
  const memoryAbsolute = path.resolve(
    projectRoot,
    path.normalize(memoryRelative),
  );

  const relativeToPlanDirectory = path.relative(planDirectory, planAbsolute);
  if (
    relativeToPlanDirectory.length === 0 ||
    relativeToPlanDirectory === ".." ||
    relativeToPlanDirectory.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeToPlanDirectory)
  ) {
    return { ok: false, reason: "Plan 路径越出本项目的 `docs/plan/`" };
  }

  return {
    ok: true,
    target: { task, planAbsolute, memoryAbsolute },
  };
}

// ---------------------------------------------------------------------------
// 插件目录：约定、命令提示词与模板随插件安装，运行时从本文件同目录读取。
// 创建任务文件时只替换 <任务名>、<task>、<当前节点名>；其余字节保持原样。
// ---------------------------------------------------------------------------

function pluginDirectory(suffix = ""): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch (error) {
    throw new StopError(
      `无法从 import.meta.url 解析插件目录：${errorMessage(error)}。${suffix}`,
    );
  }
}

async function readPluginFile(
  file: string,
  label: string,
  kind: "模板" | "约定" | "提示词",
  suffix = "",
): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    const action =
      kind === "模板" ? "读取模板" : kind === "约定" ? "读取约定" : "读取提示词";
    throw new StopError(
      `读取插件${kind} ${label} 失败：\`${file}\`（${describeFsError(
        error,
        action,
      )}）。${suffix}`,
    );
  }
}

async function readConventions(suffix = ""): Promise<string> {
  return readPluginFile(
    path.join(pluginDirectory(suffix), "plan-start-conventions.md"),
    "plan-start-conventions.md",
    "约定",
    suffix,
  );
}

// ---------------------------------------------------------------------------
// 会话与命令的公共能力。
// ---------------------------------------------------------------------------

type SyntheticInput = Parameters<Plugin.Context["session"]["synthetic"]>[0];

type CommandInput = {
  readonly sessionID: string;
  readonly prompt: { readonly text: string };
  readonly delivery: SyntheticInput["delivery"];
};

type WaypointCommand = {
  readonly name: string;
  readonly description: string;
  readonly execute: (input: CommandInput) => Promise<void>;
};

function storageKey(sessionID: string): string {
  return `${STORAGE_PREFIX}${sessionID}`;
}

/** 压缩标记与激活标记分开命名：两者的生命周期和失败处理都不同。 */
function compactionKey(sessionID: string): string {
  return `${COMPACTION_PREFIX}${sessionID}`;
}

type CompactionMarker = {
  task: string;
  command: string;
  createdAt: number;
};

function compactionMarkerFrom(value: unknown): CompactionMarker | undefined {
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
function isFreshMarker(marker: CompactionMarker, now: number): boolean {
  const age = now - marker.createdAt;
  return age >= 0 && age <= COMPACTION_MARKER_TTL_MS;
}

async function clearCompactionMarker(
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
async function compactBeforeHandoff(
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

  const template = await readPluginFile(
    path.join(pluginDirectory(), "prompts", "handoff-summary.md"),
    "handoff-summary.md",
    "模板",
  );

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
 * 统一收口命令失败：StopError 原样抛给宿主，其它错误记录后包成 StopError。
 *
 * 不能吞掉错误改发 `synthetic({ resume: false })`：那只会进 inbox，命令本身
 * 不产生模型回合，空闲会话里用户看不到任何反馈。抛出后由宿主的命令执行层
 * 转成 `CommandExecutionError`，直接显示给用户，也不会唤醒模型。
 */
export function handleCommandFailure(command: string, error: unknown): never {
  if (error instanceof StopError) throw error;
  console.error(`[${PLUGIN_ID}] /${command} 失败:`, error);
  throw new StopError(`内部错误：${errorMessage(error)}。已停止。`);
}

async function resolveProjectRoot(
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

async function describeCandidates(planDirectory: string): Promise<string> {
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

async function describePlanCandidates(projectRoot: string): Promise<string> {
  return describeCandidates(path.join(projectRoot, "docs", "plan"));
}

/** 读取已存在的文件；不存在返回 undefined。其它错误转换为可读的 StopError。 */
async function readExisting(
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
async function entryKind(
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

/** 校验解析出的目标仍位于项目根下的 plan / memory 目录内。 */
function assertTargetLayout(projectRoot: string, target: Target): void {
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

// ---------------------------------------------------------------------------
// 任务文件创建与激活标记。
// ---------------------------------------------------------------------------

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
function targetFromMarker(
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
async function resolveTaskContext(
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
async function readPlanOrStop(absolute: string): Promise<string> {
  const content = await readExisting(absolute, "plan");
  if (content === undefined) {
    throw new StopError(
      `找不到 plan：\`${absolute}\`。已停止，未写入或删除任何文件。`,
    );
  }
  return content;
}

/** 非 `/plan-start` 命令不接受任何剩余文本；错误指向 `/plan-start`。 */
function rejectTaskArgument(command: string, raw: string): void {
  const value = raw.trim();
  if (value.length === 0) return;
  throw new StopError(
    `\`/${command}\` 不接受任务参数（收到 \`${value}\`），只使用当前会话的激活任务。请先运行 \`/plan-start <任务名>\` 激活任务，再运行 \`/${command}\`。`,
  );
}

type CodeArguments =
  | { ok: true; autoReview: boolean }
  | { ok: false; reason: string };

/** `/code` 只接受独立的 `--auto-review`；其余文本或未知 `--` 参数都报错。 */
function parseCodeArguments(raw: string): CodeArguments {
  const tokens = raw.match(/\S+/g) ?? [];
  let autoReview = false;

  for (const token of tokens) {
    if (token === CODE_AUTO_REVIEW_FLAG) {
      autoReview = true;
      continue;
    }
    if (token.startsWith("--")) {
      return {
        ok: false,
        reason: `未知参数 \`${token}\`，只支持 \`${CODE_AUTO_REVIEW_FLAG}\`。`,
      };
    }
    return {
      ok: false,
      reason: `不接受任务参数（收到 \`${token}\`），只使用当前会话的激活任务。`,
    };
  }

  return { ok: true, autoReview };
}

// ---------------------------------------------------------------------------
// /plan-start：准备任务文件并交接。
// ---------------------------------------------------------------------------

async function startTask(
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
  const handoffTemplate = await readPluginFile(
    path.join(pluginDirectory(NO_FILES_CREATED), "plan-start.md"),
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

// ---------------------------------------------------------------------------
// 状态推进与交接的共用例程：读 plan → 判门禁 → 读提示词 → 重读校验 → 只改状态值 → 交接。
// `/code`、`/plan-review` 与 `/code-review` 共用，顺序与既有 `/code` 行为一致。
// ---------------------------------------------------------------------------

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
async function rewriteStatusAfterReread(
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
async function runTransitionCommand(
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

  const mainTemplate = await readPluginFile(
    path.join(pluginDirectory(), step.promptFile),
    step.promptFile,
    "提示词",
  );
  let template = mainTemplate;
  if (step.appendPromptFile !== undefined) {
    const appended = await readPluginFile(
      path.join(pluginDirectory(), step.appendPromptFile),
      step.appendPromptFile,
      "提示词",
    );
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
  rejectTaskArgument(PLAN_REVIEW_COMMAND, input.prompt.text);
  await runTransitionCommand(ctx, input, {
    command: PLAN_REVIEW_COMMAND,
    promptFile: "plan-review.md",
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

  await runTransitionCommand(ctx, input, {
    command: CODE_COMMAND,
    promptFile: "code.md",
    appendPromptFile: parsed.autoReview ? "code-auto-review.md" : undefined,
    decide: decideCode,
  });
}

// ---------------------------------------------------------------------------
// /code-review：实现复核门禁、推进状态，并把复核协议交给当前会话。
// ---------------------------------------------------------------------------

export async function codeReviewTask(
  ctx: Plugin.Context,
  input: CommandInput,
): Promise<void> {
  rejectTaskArgument(CODE_REVIEW_COMMAND, input.prompt.text);
  await runTransitionCommand(ctx, input, {
    command: CODE_REVIEW_COMMAND,
    promptFile: "code-review.md",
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

  const sedimentTemplate = await readPluginFile(
    path.join(pluginDirectory(), "plan-sediment.md"),
    "plan-sediment.md",
    "提示词",
  );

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
// waypoint_message：按 topic 交给插件处理器，或把信封转发给父会话。
// 不新增插件自有消息存储；自动复核在工具调用内推进既有状态门禁。
// ---------------------------------------------------------------------------

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

/** 读调用方的父会话；没有父会话时这是工具错误。 */
async function callerParentID(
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

async function forwardToParent(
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
 * 既有实现复核门禁推进状态；`fail` 是有效上报，不改任何状态。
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
    return "已收到 fail 上报；不改任何状态。";
  }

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
        promptFile: "code-review.md",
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

// ---------------------------------------------------------------------------
// 命令与 hook 注册。
// ---------------------------------------------------------------------------

/** 所有命令共用同一层：捕获任务异常并交给 `handleCommandFailure` 收口。 */
function makeCommand(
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
 * 压缩标记还要跟随压缩结束：`ended` / `failed` 说明这次压缩已经有结果，
 * 残留标记只会让下一次手动压缩拿到固定摘要。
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

/**
 * `waypoint_message` 的工具声明与注册：描述与 schema 都从插件文件读取后填充 topic。
 * 任一文件读不到或 schema 不合法都在启动时停住，不让模型拿到半成品工具。
 */
async function registerMessageTool(ctx: Plugin.Context): Promise<void> {
  const topicValues = {
    topic: AUTO_REVIEW_TOPIC,
    planReview: PLAN_REVIEW_RESULT_TOPIC,
    codeReview: CODE_REVIEW_RESULT_TOPIC,
    plugin: MESSAGE_TO_PLUGIN,
    parent: MESSAGE_TO_PARENT,
  };

  const description = fillPrompt(
    await readPluginFile(
      path.join(pluginDirectory(), "message-tool-description.md"),
      "message-tool-description.md",
      "提示词",
    ),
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

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    await ctx.command.transform((editor) => {
      editor.add(
        makeCommand(
          ctx,
          START_COMMAND,
          "加载 plan 约定，准备任务的 plan 与 memory，并交给当前会话读取与报告状态",
          startTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          PLAN_REVIEW_COMMAND,
          // 与 plan-review.md 首行一致，由 index.test.ts 绑定。
          "方案复核",
          planReviewTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          CODE_COMMAND,
          "校验处于方案复核通过或执行中，把编码与测试交给当前会话；前者把状态推进到执行中",
          codeTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          CODE_REVIEW_COMMAND,
          // 与 code-review.md 首行一致，由 index.test.ts 绑定。
          "实现复核",
          codeReviewTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          SEDIMENT_COMMAND,
          "校验任务已实现复核通过，把沉淀清单交给当前会话；沉淀由人提交",
          sedimentTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          CLOSE_COMMAND,
          "校验任务已沉淀，由代码删除 plan 与 memory 并提交，不交给模型",
          closeTask,
        ),
      );
    });

    await registerMessageTool(ctx);

    await registerContextHook(ctx);
    await registerCompactionHook(ctx);

    return startMarkerCleanupWatch(ctx);
  },
});
