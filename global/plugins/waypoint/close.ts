/**
 * `/plan-close` 的删除实现：全部判定走 git，不读写 plan / memory 内容以外的文件。
 *
 * 这里只返回 `{ ok, message }`，不自建 StopError、也不 import `index.ts`；
 * 由调用方决定把失败抛给宿主还是把成功报给用户。提交信息文本只在本文件定义。
 */

import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

export type CloseResult =
  | { ok: true; message: string }
  | { ok: false; message: string };

type GitRun = {
  code: number;
  stdout: string;
  stderr: string;
  /** 出错时展示给人的完整命令。 */
  command: string;
};

type StatusEntry = {
  /** porcelain 的两位状态码，第一位移位是暂存区。 */
  code: string;
  /** 仓库相对路径（POSIX 分隔符）。 */
  path: string;
};

const CASE_INSENSITIVE_PATHS =
  process.platform === "win32" || process.platform === "darwin";

const execFileAsync = promisify(execFile) as (
  file: string,
  args: string[],
  options: { encoding: "utf8"; windowsHide: boolean },
) => Promise<{ stdout: string; stderr: string }>;

function displayCommand(argv: string[]): string {
  return argv
    .map((item) => (/\s/.test(item) ? `"${item}"` : item))
    .join(" ");
}

async function git(root: string, args: string[]): Promise<GitRun> {
  const argv = ["git", "-C", root, ...args];
  try {
    const { stdout, stderr } = await execFileAsync(
      "git",
      ["-C", root, ...args],
      { encoding: "utf8", windowsHide: true },
    );
    return { code: 0, stdout, stderr, command: displayCommand(argv) };
  } catch (error) {
    const record = error as {
      code?: unknown;
      stdout?: unknown;
      stderr?: unknown;
      message?: unknown;
    };
    return {
      code: typeof record.code === "number" ? record.code : 1,
      stdout: typeof record.stdout === "string" ? record.stdout : "",
      stderr:
        typeof record.stderr === "string" && record.stderr.length > 0
          ? record.stderr
          : String(record.message ?? error),
      command: displayCommand(argv),
    };
  }
}

function normalizePath(value: string): string {
  const normalized = value.replaceAll("\\", "/").replace(/\/+$/, "");
  return CASE_INSENSITIVE_PATHS ? normalized.toLowerCase() : normalized;
}

/** 解析真实路径；短路径（Windows 8.3）与符号链接都归一后再比较。 */
async function resolveRealPath(value: string): Promise<string> {
  try {
    return await realpath(value);
  } catch {
    return value;
  }
}

/** 仓库相对路径；越出仓库时返回 undefined。 */
function repoPath(root: string, absolute: string): string | undefined {
  const relative = path.relative(root, absolute);
  if (
    relative.length === 0 ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return undefined;
  }
  return relative.split(path.sep).join("/");
}

function failure(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

/** 确认 `git -C <root>` 的仓库根就是任务根；返回失败说明或 undefined。 */
async function checkToplevel(root: string): Promise<string | undefined> {
  const result = await git(root, ["rev-parse", "--show-toplevel"]);
  if (result.code !== 0) {
    return [
      `无法确认仓库根：\`${result.command}\``,
      result.stderr.trim(),
      "请在 git 仓库内运行 `/plan-close`。已停止，未删除任何文件。",
    ]
      .filter((line) => line.length > 0)
      .join("\n");
  }

  const top = result.stdout.trim();
  const [realTop, realRoot] = await Promise.all([
    resolveRealPath(top),
    resolveRealPath(root),
  ]);
  if (normalizePath(realTop) !== normalizePath(realRoot)) {
    return `git 仓库根是 \`${top}\`，与任务根 \`${root}\` 不一致。已停止，未删除任何文件；请在仓库根运行 \`/plan-close\`。`;
  }

  return undefined;
}

function sectionBody(content: string, heading: string): string | undefined {
  const lines = content.split(/\r?\n/);
  const index = lines.findIndex((line) => line.trim() === heading);
  if (index === -1) return undefined;

  let end = lines.length;
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    if (/^#{2,3}\s/.test(lines[cursor])) {
      end = cursor;
      break;
    }
  }

  return lines.slice(index + 1, end).join("\n");
}

/** 去掉注释与空行后恰好只剩 `- 无` 才算清空；缺节、`- 无。`、还有条目都算未清。 */
function isClearedSection(body: string | undefined): boolean {
  if (body === undefined) return false;

  const lines = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return lines.length === 1 && lines[0] === "- 无";
}

export function sectionsCleared(content: string): boolean {
  return (
    isClearedSection(sectionBody(content, "### 待决策")) &&
    isClearedSection(sectionBody(content, "### 后续待办"))
  );
}

type StatusRead =
  | { ok: true; raw: string; entries: StatusEntry[] }
  | { ok: false; message: string };

async function readStatus(root: string): Promise<StatusRead> {
  const result = await git(root, [
    "-c",
    "core.quotepath=false",
    "status",
    "--porcelain",
    "-uall",
    "-z",
  ]);
  if (result.code !== 0) {
    return failure(
      [
        `读取 git status 失败：\`${result.command}\``,
        result.stderr.trim(),
        "已停止，未删除任何文件。",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  // `-z` 下条目以 NUL 分隔：`XY <path>`；重命名/复制是 `R  new\0old\0`，要吞掉后一个字段。
  const fields = result.stdout.split("\0");
  const entries: StatusEntry[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const entry = fields[index];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    entries.push({ code, path: entry.slice(3) });
    if (code[0] === "R" || code[0] === "C") index += 1;
  }

  return { ok: true, raw: result.stdout, entries };
}

function commitSubject(relativePlan: string): string {
  const task = path.posix.basename(relativePlan, ".md");
  return `chore(docs): 关闭 ${task} 任务`;
}

/** 只提交指定路径的删除；失败时不回滚，提示重跑可走补提交分支。 */
async function commitDeletes(
  root: string,
  paths: string[],
): Promise<CloseResult> {
  const subject = commitSubject(paths[0]);
  const result = await git(root, [
    "commit",
    "--only",
    "-m",
    subject,
    "--",
    ...paths,
  ]);

  if (result.code !== 0) {
    return failure(
      [
        `提交删除失败：\`${result.command}\``,
        result.stderr.trim(),
        "删除已暂存，未回滚；处理后重跑 `/plan-close` 会补提交。",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  const head = await git(root, ["rev-parse", "--short", "HEAD"]);
  const hash = head.code === 0 ? head.stdout.trim() : "";
  return {
    ok: true,
    message:
      hash.length > 0
        ? `已提交删除：\`${hash}\`（${subject}）`
        : `已提交删除（${subject}）。`,
  };
}

async function removePaths(
  root: string,
  paths: string[],
): Promise<CloseResult> {
  const result = await git(root, ["rm", "--", ...paths]);
  if (result.code !== 0) {
    return failure(
      [
        `删除任务文件失败：\`${result.command}\``,
        result.stderr.trim(),
        "已停止，未提交、未回滚；请检查工作区后重跑。",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }
  return { ok: true, message: "" };
}

/**
 * 把仓库相对路径映射回 git 索引里的真实写法。
 * Windows / macOS 上文件系统不区分大小写，但 `git rm` 的 pathspec 区分，
 * 用 `Demo.md` 去删 `demo.md` 会报 `pathspec did not match`。
 */
async function canonicalPaths(
  root: string,
  paths: string[],
): Promise<{ ok: true; paths: string[] } | { ok: false; message: string }> {
  const listed = await git(root, ["ls-files", "-z"]);
  if (listed.code !== 0) {
    return failure(
      [
        `检查文件是否入库失败：\`${listed.command}\``,
        listed.stderr.trim(),
        "已停止，未删除任何文件。",
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  const tracked = new Map(
    listed.stdout
      .split("\0")
      .filter((item) => item.length > 0)
      .map((item) => [normalizePath(item), item]),
  );

  const resolved: string[] = [];
  for (const item of paths) {
    const actual = tracked.get(normalizePath(item));
    if (actual === undefined) {
      return failure(
        [
          `任务文件未入库：\`${item}\`。`,
          "未入库的文件删除后无法从 git 恢复，也可能被 `.gitignore` 忽略。",
          "请先 `git add` 并提交该文件，再运行 `/plan-close`。已停止，未删除任何文件。",
        ].join("\n"),
      );
    }
    resolved.push(actual);
  }

  return { ok: true, paths: resolved };
}

/**
 * 正常删除：两节已清 → 工作区干净 → 文件已入库 → `git rm` → `commit --only`。
 * `planContent` 由调用方在状态门禁通过后读入，这里只做纯文本校验。
 */
export async function deleteTaskFiles(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string | undefined,
  planContent: string,
): Promise<CloseResult> {
  const topError = await checkToplevel(root);
  if (topError !== undefined) return failure(topError);

  const plan = repoPath(root, planAbsolute);
  if (plan === undefined) {
    return failure(
      `plan 不在仓库内：\`${planAbsolute}\`。已停止，未删除任何文件。`,
    );
  }

  let memory: string | undefined;
  if (memoryAbsolute !== undefined) {
    memory = repoPath(root, memoryAbsolute);
    if (memory === undefined) {
      return failure(
        `memory 不在仓库内：\`${memoryAbsolute}\`。已停止，未删除任何文件。`,
      );
    }
  }

  if (!sectionsCleared(planContent)) {
    return failure(
      [
        "Plan 的 `### 待决策` / `### 后续待办` 未清空：两节都必须去掉注释与空行后恰好只剩 `- 无`。",
        "请先运行 `/plan-sediment` 处置待办并把两节改成 `- 无`，再运行 `/plan-close`。已停止，未删除任何文件。",
      ].join("\n"),
    );
  }

  const status = await readStatus(root);
  if (!status.ok) return status;
  if (status.raw.length > 0) {
    return failure(
      [
        "工作区不干净，不能删除任务文件。已停止，未删除任何文件；请先提交或处理下面的改动后重跑：",
        "",
        status.raw.split("\0").filter((item) => item.length > 0).join("\n"),
      ].join("\n"),
    );
  }

  const paths = memory === undefined ? [plan] : [plan, memory];
  const canonical = await canonicalPaths(root, paths);
  if (!canonical.ok) return canonical;

  const removed = await removePaths(root, canonical.paths);
  if (!removed.ok) return removed;

  const commit = await commitDeletes(root, canonical.paths);
  if (!commit.ok) return commit;

  return {
    ok: true,
    message: [
      `已删除：${canonical.paths.map((item) => `\`${item}\``).join("、")}`,
      commit.message,
    ].join("\n"),
  };
}

/**
 * 重复关闭：plan 与 memory 都不存在。只有上次 `git rm` 成功但提交失败时
 * 索引里会留下 `D `，补一次提交；否则不提交，直接报告已关闭。
 */
export async function finishClosedTask(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string,
): Promise<CloseResult> {
  const topError = await checkToplevel(root);
  if (topError !== undefined) return failure(topError);

  const plan = repoPath(root, planAbsolute);
  const memory = repoPath(root, memoryAbsolute);
  if (plan === undefined || memory === undefined) {
    return failure(
      `任务文件不在仓库内：\`${planAbsolute}\` / \`${memoryAbsolute}\`。已停止。`,
    );
  }

  const status = await readStatus(root);
  if (!status.ok) return status;

  // R9 的唯一例外：除了 plan / memory 的暂存删除，工作区不能有任何其它改动。
  const allowed = new Set([plan, memory].map(normalizePath));
  const stray = status.entries.filter(
    (entry) => !(entry.code === "D " && allowed.has(normalizePath(entry.path))),
  );
  if (stray.length > 0) {
    return failure(
      [
        "工作区不干净，不能补提交关闭。已停止，未提交、未清理激活标记；请先处理下面的改动后重跑：",
        "",
        ...stray.map((entry) => `${entry.code} ${entry.path}`),
      ].join("\n"),
    );
  }

  // 用索引里的写法提交；输入路径的大小写可能和 git 记录的不一致。
  const pending = status.entries
    .filter(
      (entry) =>
        entry.code === "D " && allowed.has(normalizePath(entry.path)),
    )
    .map((entry) => entry.path);

  const report = [
    `任务已关闭：`,
    `- plan：\`${planAbsolute}\`（不存在）`,
    `- memory：\`${memoryAbsolute}\`（不存在）`,
  ];

  if (pending.length === 0) {
    const history = await git(root, [
      "log",
      "--all",
      "--format=%h",
      "-1",
      "--",
      plan,
      memory,
    ]);
    const neverTracked =
      history.code === 0 && history.stdout.trim().length === 0;
    return {
      ok: true,
      message: neverTracked
        ? [
            "未找到任务文件，git 里也没有它们的记录：",
            `- plan：\`${planAbsolute}\``,
            `- memory：\`${memoryAbsolute}\``,
            "",
            "按已清理处理，未提交任何内容。",
          ].join("\n")
        : report.join("\n"),
    };
  }

  const commit = await commitDeletes(root, pending);
  if (!commit.ok) return commit;

  return { ok: true, message: [...report, "", commit.message].join("\n") };
}

/**
 * 半成品补提交：plan 已 `git rm` 但提交失败（暂存区是 `D `）、memory 仍在。
 * 识别不到这种形状一律停，不替其他脏状态提交。
 */
export async function recoverPartialClose(
  root: string,
  planAbsolute: string,
  memoryAbsolute: string,
): Promise<CloseResult> {
  const topError = await checkToplevel(root);
  if (topError !== undefined) return failure(topError);

  const plan = repoPath(root, planAbsolute);
  const memory = repoPath(root, memoryAbsolute);
  if (plan === undefined || memory === undefined) {
    return failure(
      `任务文件不在仓库内：\`${planAbsolute}\` / \`${memoryAbsolute}\`。已停止。`,
    );
  }

  const status = await readStatus(root);
  if (!status.ok) return status;

  const planKey = normalizePath(plan);
  const planEntry = status.entries.find(
    (entry) => entry.code[0] === "D" && normalizePath(entry.path) === planKey,
  );
  if (planEntry === undefined) {
    return failure(
      [
        `找不到 plan：\`${planAbsolute}\`，但 memory 仍存在。`,
        "只有 plan 已是暂存删除（上次 `git rm` 后提交失败）时才补提交；其余情况请先确认任务文件。已停止，未写入或删除任何文件。",
      ].join("\n"),
    );
  }

  // R9：只允许 plan 的暂存删除；memory 还在工作区，不应出现在 status 里。
  const stray = status.entries.filter(
    (entry) => !(entry.code === "D " && normalizePath(entry.path) === planKey),
  );
  if (stray.length > 0) {
    return failure(
      [
        "工作区不干净，不能补提交关闭。已停止，未提交、未清理激活标记；请先处理下面的改动后重跑：",
        "",
        ...stray.map((entry) => `${entry.code} ${entry.path}`),
      ].join("\n"),
    );
  }

  const canonical = await canonicalPaths(root, [memory]);
  if (!canonical.ok) return canonical;

  const removed = await removePaths(root, canonical.paths);
  if (!removed.ok) return removed;

  const commit = await commitDeletes(root, [planEntry.path, ...canonical.paths]);
  if (!commit.ok) return commit;

  return {
    ok: true,
    message: [
      `已补删并提交：`,
      `- plan：\`${planAbsolute}\`（此前已删除）`,
      `- memory：\`${memoryAbsolute}\``,
      "",
      commit.message,
    ].join("\n"),
  };
}
