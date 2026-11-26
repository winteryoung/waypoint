import { Plugin } from "@opencode/plugin";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * waypoint：工作流起点。
 *
 * `/plan-start [task]` 只在当前会话执行：
 * 1. 从调用会话解析项目根，确保 `docs/plan/<task>.md` 与 `docs/memory/<task>.md` 存在；
 * 2. 按 sessionID 写入激活标记；
 * 3. 返回交接 prompt，要求当前会话实际读取两份文件并报告 `> 工作流状态`。
 *
 * `context` hook 只对激活会话把工作流总则 push 进本次请求的 system。
 * 总则与 plan / memory 模板随插件安装，运行时从同目录读取。
 */

const PLUGIN_ID = "waypoint";
const COMMAND_NAME = "plan-start";
const INITIAL_STATUS = "方案讨论";
const TASK_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const STATUS_LINE_PATTERN = /^>\s*工作流状态\s*[：:]\s*(.*)$/;
const STORAGE_PREFIX = "active/";
const PLAN_PREFIX = "docs/plan/";
const NO_FILES_CREATED = "已停止，未创建任何任务文件。";
const CASE_INSENSITIVE_PATHS =
  process.platform === "win32" || process.platform === "darwin";

class StopError extends Error {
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

/** 从 plan 正文取 `> 工作流状态` 的值；缺失时返回 undefined，空值返回空串。 */
function readStatus(content: string): string | undefined {
  for (const line of content.split(/\r?\n/)) {
    const match = STATUS_LINE_PATTERN.exec(line);
    if (match) return match[1].trim();
  }
  return undefined;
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

  const looksAbsolute =
    path.isAbsolute(value) ||
    /^[A-Za-z]:\//.test(value) ||
    value.startsWith("//");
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
// 插件目录：总则与模板随插件安装，运行时从本文件同目录读取。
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
  kind: "模板" | "总则",
  suffix = "",
): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    throw new StopError(
      `读取插件${kind} ${label} 失败：\`${file}\`（${describeFsError(
        error,
        kind === "模板" ? "读取模板" : "读取总则",
      )}）。${suffix}`,
    );
  }
}

async function readRules(suffix = ""): Promise<string> {
  return readPluginFile(
    path.join(pluginDirectory(suffix), "rules.md"),
    "rules.md",
    "总则",
    suffix,
  );
}

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    function storageKey(sessionID: string): string {
      return `${STORAGE_PREFIX}${sessionID}`;
    }

    async function report(sessionID: string, text: string): Promise<void> {
      try {
        await ctx.session.synthetic({
          sessionID,
          text: `[/${COMMAND_NAME}] ${text}`,
          resume: false,
        });
      } catch (error) {
        console.error(
          `[${PLUGIN_ID}] 无法向会话报告结果（session ${sessionID}）：\n${text}`,
          error,
        );
      }
    }

    async function resolveProjectRoot(sessionID: string): Promise<string> {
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

      const normalizedDirectory = directory.replaceAll("\\", "/");
      const isAbsoluteDirectory =
        path.isAbsolute(normalizedDirectory) ||
        /^[A-Za-z]:\//.test(normalizedDirectory);
      if (!isAbsoluteDirectory) {
        throw new StopError(
          `当前会话的项目根不是绝对路径：\`${directory}\`。已停止，未写入任何文件；不使用服务 cwd 兜底。`,
        );
      }

      const projectRoot = path.resolve(normalizedDirectory);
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

    async function describePlanCandidates(
      projectRoot: string,
    ): Promise<string> {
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

    async function ensureDocuments(
      target: Target,
    ): Promise<{ planCreated: boolean; memoryCreated: boolean }> {
      // 先读两份模板：任一缺失或不可读，都在创建任何任务文件之前停下。
      const directory = pluginDirectory(NO_FILES_CREATED);
      const planTemplate = await readPluginFile(
        path.join(directory, "plan.md"),
        "plan.md",
        "模板",
        NO_FILES_CREATED,
      );
      const memoryTemplate = await readPluginFile(
        path.join(directory, "memory.md"),
        "memory.md",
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
        const createdStatus = readStatus(planContent);
        if (createdStatus === undefined || createdStatus.length === 0) {
          throw new StopError(
            "plan.md 模板缺少可读的 `> 工作流状态` 行。已停止，未创建任何任务文件。",
          );
        }
        await createExclusive(target.planAbsolute, planContent, "plan");
        planCreated = true;
      } else {
        const status = readStatus(existingPlan);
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

      let memoryCreated = false;
      if (existingMemory === undefined) {
        try {
          const memoryContent = fillSkeleton(memoryTemplate, {
            task: target.task,
          });
          await createExclusive(target.memoryAbsolute, memoryContent, "memory");
          memoryCreated = true;
        } catch (error) {
          throw annotateMemoryFailure(error, target, planCreated);
        }
      }

      return { planCreated, memoryCreated };
    }

    function buildHandoff(
      target: Target,
      flags: { planCreated: boolean; memoryCreated: boolean },
    ): string {
      const planState = flags.planCreated ? "新建" : "已存在，未覆盖";
      const memoryState = flags.memoryCreated ? "新建" : "已存在，未覆盖";

      return [
        "`/plan-start` 已准备任务文件。",
        "",
        `- 任务 id：\`${target.task}\``,
        `- plan：\`${target.planAbsolute}\`（${planState}）`,
        `- memory：\`${target.memoryAbsolute}\`（${memoryState}）`,
        "",
        "请现在完成以下步骤：",
        "1. 用读取工具实际读取上面两份文件；不要凭参数、记忆或本提示猜测内容。",
        "2. 从 plan 中原样摘出 `> 工作流状态` 行的状态值，逐字报告；该行缺失或为空时说明并停止。",
        "3. 报告任务 id、plan 与 memory 的路径，以及本次是新建还是已存在未覆盖。",
        "4. 不要修改任何文件；报告后等待用户下一步指令。",
      ].join("\n");
    }

    await ctx.command.transform((editor) => {
      editor.add({
        name: COMMAND_NAME,
        description:
          "加载工作流总则，准备任务的 plan 与 memory，并交给当前会话读取与报告状态",
        async execute(input) {
          const { sessionID, prompt, delivery } = input;

          try {
            const projectRoot = await resolveProjectRoot(sessionID);
            const raw = prompt.text.trim();

            if (raw.length === 0) {
              const candidates = await describePlanCandidates(projectRoot);
              await report(
                sessionID,
                [
                  "未指定任务。请传入任务名或 plan 路径，例如 `/plan-start my-task`。",
                  "",
                  candidates,
                ].join("\n"),
              );
              return;
            }

            const parsed = parseTarget(projectRoot, raw);
            if (!parsed.ok) {
              const candidates = await describePlanCandidates(projectRoot);
              await report(
                sessionID,
                [
                  `无法解析任务参数 \`${raw}\`：${parsed.reason}。`,
                  "",
                  candidates,
                ].join("\n"),
              );
              return;
            }

            const { target } = parsed;

            // 创建任何任务文件之前先校验总则；读不到就停，不写激活标记。
            await readRules(NO_FILES_CREATED);

            const flags = await ensureDocuments(target);

            await ctx.storage.set(storageKey(sessionID), {
              task: target.task,
              plan: target.planAbsolute,
              memory: target.memoryAbsolute,
            });

            await ctx.session.prompt({
              sessionID,
              text: buildHandoff(target, flags),
              delivery,
            });
          } catch (error) {
            if (error instanceof StopError) {
              await report(sessionID, error.message);
              return;
            }
            console.error(`[${PLUGIN_ID}] /${COMMAND_NAME} 失败:`, error);
            await report(
              sessionID,
              `内部错误：${errorMessage(error)}。已停止。`,
            );
          }
        },
      });
    });

    // 同一请求只推一份总则：每次请求读取 rules.md，再按 system 同文去重。
    await ctx.session.hook("context", async (event) => {
      let active: unknown;
      try {
        active = await ctx.storage.get(storageKey(event.sessionID));
      } catch (error) {
        console.error(`[${PLUGIN_ID}] 无法读取激活标记:`, error);
        return;
      }
      if (active === undefined || active === null) return;

      let rules: string;
      try {
        rules = await readRules();
      } catch (error) {
        console.error(`[${PLUGIN_ID}] 无法读取插件总则，跳过注入:`, error);
        return;
      }

      const alreadyPresent = event.system.some(
        (part) => part.type === "text" && part.text === rules,
      );
      if (alreadyPresent) return;

      event.system.push({ type: "text", text: rules });
    });

    // 激活标记的生命周期跟随会话：storage 没有 TTL，只有写不回收会随历史会话增长。
    const deletionWatch = new AbortController();
    void watchSessionDeletions();

    async function watchSessionDeletions(): Promise<void> {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["session.deleted"],
          signal: deletionWatch.signal,
        })) {
          const deleted = event.data.sessionID;
          if (typeof deleted !== "string") continue;
          try {
            await ctx.storage.remove(storageKey(deleted));
          } catch (error) {
            console.error(
              `[${PLUGIN_ID}] 清理激活标记失败（session ${deleted}）:`,
              error,
            );
          }
        }
      } catch (error) {
        if (deletionWatch.signal.aborted) return;
        console.error(
          `[${PLUGIN_ID}] 订阅 session.deleted 失败，激活标记不会随会话删除回收:`,
          error,
        );
      }
    }

    return () => {
      deletionWatch.abort();
    };
  },
});
