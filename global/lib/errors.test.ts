import { describe, expect, it, vi } from "vitest";

import { StopError, handleCommandFailure } from "./errors.ts";

describe("handleCommandFailure", () => {
  it("lets a StopError reach the command layer unchanged", () => {
    expect(() =>
      handleCommandFailure("plan-close", new StopError("Task already closed.")),
    ).toThrow("Task already closed.");
  });

  it("wraps an internal error and still throws it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() =>
        handleCommandFailure("plan-close", new Error("boom")),
      ).toThrow("Internal error: boom Stopped.");
    } finally {
      logged.mockRestore();
    }
  });
});
