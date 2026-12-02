/**
 * Interaction language: the plugin option `language` decides which language the
 * assistant uses for replies and for plan/memory body text.
 *
 * The value is used verbatim when it is a non-empty string, so any language the
 * model supports works and no whitelist is needed. Missing, blank and non-string
 * values fall back to English. There is no locale or environment detection.
 */

import { fillPrompt } from "../lib/plugin-files.ts";

export const DEFAULT_LANGUAGE = "English";

/** The configured language, or `English` when the option is missing, blank or not a string. */
export function resolveLanguage(options: unknown): string {
  if (options === null || typeof options !== "object") return DEFAULT_LANGUAGE;

  const value = (options as Record<string, unknown>).language;
  if (typeof value !== "string" || value.trim().length === 0) {
    return DEFAULT_LANGUAGE;
  }
  return value;
}

/** Fill the language placeholder in the shipped instruction template. */
export function renderLanguageInstruction(
  template: string,
  language: string,
): string {
  return fillPrompt(template, { language });
}
