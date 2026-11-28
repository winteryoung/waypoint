/**
 * 路径与目标：任务 id 正则、`docs/plan/` 前缀识别、`/plan-start` 参数校验。
 *
 * 只依赖 node:path；`Target`/`Parsed` 由上层命令与任务模块共享，
 * 这里不引用会话或任务模块，避免反向依赖。
 */

import path from "node:path";

export const TASK_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
export const PLAN_PREFIX = "docs/plan/";

const CASE_INSENSITIVE_PATHS =
  process.platform === "win32" || process.platform === "darwin";

export type Target = {
  task: string;
  planAbsolute: string;
  memoryAbsolute: string;
};

export type Parsed = { ok: true; target: Target } | { ok: false; reason: string };

function startsWithPath(value: string, prefix: string): boolean {
  return CASE_INSENSITIVE_PATHS
    ? value.toLowerCase().startsWith(prefix.toLowerCase())
    : value.startsWith(prefix);
}

export function equalsPath(value: string, expected: string): boolean {
  return CASE_INSENSITIVE_PATHS
    ? value.toLowerCase() === expected.toLowerCase()
    : value === expected;
}

export function isAbsolutePath(value: string): boolean {
  const normalized = value.replaceAll("\\", "/");
  return (
    path.isAbsolute(normalized) ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.startsWith("//")
  );
}

/** 判断 child 是否严格位于 parent 之内（不含 parent 自身）。 */
export function isInside(child: string, parent: string): boolean {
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
export function parseTarget(projectRoot: string, raw: string): Parsed {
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
