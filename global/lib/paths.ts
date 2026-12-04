/**
 * Paths and targets: the task id pattern, `docs/plan/` prefix recognition, and
 * `/plan-start` argument validation.
 *
 * Only depends on node:path; `Target`/`Parsed` are shared with the upper command
 * and task modules, so this module does not reference the session or task modules,
 * avoiding a reverse dependency.
 */

import path from "node:path";

/** Letters and digits from any script (so Chinese and other non-English task names work), plus `.`, `_`, `-`; marks keep composed characters intact. */
export const TASK_ID_PATTERN = /^[\p{L}\p{M}\p{N}._-]+$/u;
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

/** Whether child is strictly inside parent (parent itself is not inside). */
export function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative.length > 0 &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** Recognize and normalize the `docs/plan/` prefix; case-insensitive platforms keep the rest's original case. */
function normalizePlanPrefix(value: string): string | undefined {
  if (!startsWithPath(value, PLAN_PREFIX)) return undefined;
  return `${PLAN_PREFIX}${value.slice(PLAN_PREFIX.length)}`;
}

/** Normalize the argument and resolve the absolute plan / memory paths. */
export function parseTarget(projectRoot: string, raw: string): Parsed {
  let value = raw.trim().replaceAll("\\", "/");

  while (value.startsWith("./")) value = value.slice(2);

  if (value.length === 0) {
    return { ok: false, reason: "the argument is empty" };
  }

  const segments = value.split("/");
  if (segments.some((segment) => segment === "..")) {
    return { ok: false, reason: "the path must not contain `..`" };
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
        reason: "an absolute path must be inside this project's `docs/plan/`",
      };
    }
    planRelative = `docs/plan/${relative.split(path.sep).join("/")}`;
  } else if (normalizedPlanPrefix !== undefined) {
    planRelative = normalizedPlanPrefix;
  } else if (equalsPath(value, "docs/plan")) {
    return {
      ok: false,
      reason: "`docs/plan` is a directory, not a plan file",
    };
  } else {
    planRelative = `docs/plan/${value}`;
    // A bare name is treated as a task id (the `.md` suffix is optional); subdirectories are not supported.
    pathShaped = value.includes("/");
  }

  planRelative = path.posix.normalize(planRelative);

  if (!planRelative.startsWith(PLAN_PREFIX)) {
    return {
      ok: false,
      reason: "the path must be inside this project's `docs/plan/`",
    };
  }

  const relativePlanPath = planRelative.slice(PLAN_PREFIX.length);
  if (relativePlanPath.includes("/")) {
    return {
      ok: false,
      reason:
        "the plan must sit directly under `docs/plan/`; subdirectories are not supported",
    };
  }

  if (!planRelative.endsWith(".md")) {
    if (pathShaped) {
      return { ok: false, reason: "the plan path must end with `.md`" };
    }
    planRelative = `${planRelative}.md`;
  }

  const base = path.posix.basename(planRelative);
  const task = base.slice(0, -".md".length);
  if (!TASK_ID_PATTERN.test(task)) {
    return {
      ok: false,
      reason:
        "the task id may contain only letters and digits from any language (Chinese works), `.`, `_`, and `-` (taken from the file name without `.md`)",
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
    return {
      ok: false,
      reason: "the plan path escapes this project's `docs/plan/`",
    };
  }

  return {
    ok: true,
    target: { task, planAbsolute, memoryAbsolute },
  };
}
