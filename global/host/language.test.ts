import { describe, expect, it } from "vitest";
import {
  DEFAULT_LANGUAGE,
  renderLanguageInstruction,
  resolveLanguage,
} from "./language.ts";

describe("resolveLanguage", () => {
  it("uses an explicit language verbatim", () => {
    expect(resolveLanguage({ language: "Japanese" })).toBe("Japanese");
  });

  it("keeps non-English language names untouched", () => {
    expect(resolveLanguage({ language: "Português (Brasil)" })).toBe(
      "Português (Brasil)",
    );
  });

  it("falls back when the option is not a string", () => {
    expect(resolveLanguage({ language: 42 })).toBe(DEFAULT_LANGUAGE);
    expect(resolveLanguage({ language: true })).toBe(DEFAULT_LANGUAGE);
    expect(resolveLanguage({ language: null })).toBe(DEFAULT_LANGUAGE);
  });

  it("falls back when the option is blank", () => {
    expect(resolveLanguage({ language: "" })).toBe(DEFAULT_LANGUAGE);
    expect(resolveLanguage({ language: "   " })).toBe(DEFAULT_LANGUAGE);
  });

  it("falls back when the option is missing", () => {
    expect(resolveLanguage({})).toBe(DEFAULT_LANGUAGE);
    expect(resolveLanguage(undefined)).toBe(DEFAULT_LANGUAGE);
    expect(resolveLanguage(null)).toBe(DEFAULT_LANGUAGE);
  });
});

describe("renderLanguageInstruction", () => {
  it("replaces every language placeholder with the selected language", () => {
    const rendered = renderLanguageInstruction(
      "# Interaction language: <language>\n\nReply in <language>.\n",
      "French",
    );

    expect(rendered).toContain("# Interaction language: French");
    expect(rendered).toContain("Reply in French.");
    expect(rendered).not.toContain("<language>");
  });
});
