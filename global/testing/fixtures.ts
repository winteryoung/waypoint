import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const TASK = "demo";
export const PLAN = `docs/plan/${TASK}.md`;
export const MEMORY = `docs/memory/${TASK}.md`;
/** A phrase only the shared conclusion template owns, used to bind its injection and single definition. */
export const SHARED_CONCLUSION_MARKER = "Fix before concluding";
export const TEMPLATES_DIR = path.join(HERE, "..", "templates");

export type RegisteredCommand = {
  name: string;
  description?: string;
  execute: (input: unknown) => Promise<void>;
};

export type RegisteredTool = {
  name: string;
  description?: string;
  input?: unknown;
  execute: (
    input: unknown,
    context: { sessionID: string },
  ) => Promise<{ content?: string }>;
};

export type RegisteredToolHook = {
  name: string;
  callback: unknown;
};

/** Read a prompt from the plugin's prompts directory, independent of the reader's own depth. */
export function readPromptText(file: string): string {
  return fs.readFileSync(path.join(HERE, "..", "prompts", file), "utf8");
}
