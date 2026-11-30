/**
 * Plugin directory: conventions, prompts and templates ship with the plugin and
 * are read from the plugin directory at runtime.
 *
 * Model-visible prompts and tool descriptions all live under `prompts/` and are
 * prefixed by `readPrompt`; `templates/` skeletons and `message-tool-schema.json`
 * still go through the unprefixed `readPluginFile`, so their error messages keep
 * the short file name.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StopError, describeFsError, errorMessage } from "./errors.ts";

/** Fill a document skeleton: exact placeholder substitutions; every other template byte is preserved. */
export function fillSkeleton(
  skeleton: string,
  values: { task: string; status?: string; baseline?: string },
): string {
  let output = skeleton;
  output = output.split("<task>").join(values.task);
  if (values.status !== undefined) {
    output = output.split("<status>").join(values.status);
  }
  if (values.baseline !== undefined) {
    output = output.split("<baseline>").join(values.baseline);
  }
  return output;
}

/** Prompt placeholders are exact text substitutions: one pass, unknown placeholders kept as-is. */
export function fillPrompt(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(/<([A-Za-z]+)>/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}

/** The UI summary takes the first non-empty line, strips heading marks and BOM, and caps at 80 characters. */
export function summarizePrompt(template: string): string {
  const line = template
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find((item) => item.trim().length > 0);
  if (line === undefined) return "Workflow command";
  const summary = line.replace(/^#+\s*/, "").trim();
  if (summary.length === 0) return "Workflow command";
  return summary.length > 80 ? summary.slice(0, 80) : summary;
}

export function pluginDirectory(suffix = ""): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch (error) {
    throw new StopError(
      `Cannot resolve the plugin directory from import.meta.url: ${errorMessage(error)}. ${suffix}`,
    );
  }
}

export type PluginFileKind = "template" | "conventions" | "prompt";

const KIND_LABELS: Record<PluginFileKind, string> = {
  template: "template",
  conventions: "conventions",
  prompt: "prompt",
};

const KIND_ACTIONS: Record<PluginFileKind, string> = {
  template: "reading the template",
  conventions: "reading the conventions",
  prompt: "reading the prompt",
};

export async function readPluginFile(
  file: string,
  label: string,
  kind: PluginFileKind,
  suffix = "",
): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    throw new StopError(
      `Failed to read the plugin ${KIND_LABELS[kind]} ${label}: \`${file}\` (${describeFsError(
        error,
        KIND_ACTIONS[kind],
      )}). ${suffix}`,
    );
  }
}

/** Model-visible copy under `prompts/`: always prefixed, error messages still use the short file name. */
export async function readPrompt(
  file: string,
  kind: PluginFileKind,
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
  return readPrompt("plan-start-conventions.md", "conventions", suffix);
}
