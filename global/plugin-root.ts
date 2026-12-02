/**
 * Plugin directory: the root that holds `prompts/`, `templates/` and
 * `message-tool-schema.json`, resolved from this file's own location.
 *
 * Asset readers live in subdirectories, so the root is fixed here once; a reader
 * that resolved its own directory would break as soon as it moved.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { StopError, errorMessage } from "./lib/errors.ts";

export function pluginDirectory(suffix = ""): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch (error) {
    throw new StopError(
      `Cannot resolve the plugin directory from import.meta.url: ${errorMessage(error)}. ${suffix}`,
    );
  }
}
