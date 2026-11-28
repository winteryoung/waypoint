/**
 * 插件目录：约定、提示词与模板随插件安装，运行时从插件目录读取。
 *
 * 模型可见的提示词与工具描述统一放在 `prompts/` 下，经 `readPrompt` 拼前缀；
 * `templates/` 骨架与 `message-tool-schema.json` 仍走无前缀的 `readPluginFile`，
 * 错误文案因此保留短文件名。
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StopError, describeFsError, errorMessage } from "./errors.ts";

/** 填充文档骨架：只做三处替换，模板其余字节保持原样。 */
export function fillSkeleton(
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
export function fillPrompt(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(/<([A-Za-z]+)>/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}

/** 界面摘要取第一个非空行，去掉标题井号与 BOM 并截到 80 字符。 */
export function summarizePrompt(template: string): string {
  const line = template
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find((item) => item.trim().length > 0);
  if (line === undefined) return "工作流命令";
  const summary = line.replace(/^#+\s*/, "").trim();
  if (summary.length === 0) return "工作流命令";
  return summary.length > 80 ? summary.slice(0, 80) : summary;
}

export function pluginDirectory(suffix = ""): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch (error) {
    throw new StopError(
      `无法从 import.meta.url 解析插件目录：${errorMessage(error)}。${suffix}`,
    );
  }
}

export async function readPluginFile(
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

/** `prompts/` 下的模型可见文案：统一拼前缀，错误文案仍用短文件名。 */
export async function readPrompt(
  file: string,
  kind: "模板" | "约定" | "提示词",
  suffix = "",
): Promise<string> {
  return readPluginFile(
    path.join(pluginDirectory(suffix), "prompts", file),
    file,
    kind,
    suffix,
  );
}

export async function readConventions(suffix = ""): Promise<string> {
  return readPrompt("plan-start-conventions.md", "约定", suffix);
}
