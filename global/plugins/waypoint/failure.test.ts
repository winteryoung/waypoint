import { describe, expect, it, vi } from "vitest";
import {
  StopError,
  handleCommandFailure,
  registerContextHook,
} from "./index.ts";

type ContextEvent = {
  sessionID: string;
  system: Array<{ type: "text"; text: string }>;
};
type ContextHook = (event: ContextEvent) => Promise<void>;

describe("handleCommandFailure", () => {
  it("lets a StopError reach the command layer unchanged", () => {
    expect(() =>
      handleCommandFailure(
        "plan-close",
        new StopError("当前状态是 `方案讨论`，只有 `实现复核中` 或 `完成` 可以关闭。"),
      ),
    ).toThrow("当前状态是 `方案讨论`");
  });

  it("wraps an internal error and still throws it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() =>
        handleCommandFailure("plan-close", new Error("boom")),
      ).toThrow("内部错误：boom。已停止。");
    } finally {
      logged.mockRestore();
    }
  });
});

describe("registerContextHook", () => {
  it("stops the request when the activation marker cannot be read", async () => {
    let hook: ContextHook | undefined;
    const ctx = {
      session: {
        hook: async (_name: string, callback: ContextHook) => {
          hook = callback;
        },
      },
      storage: {
        get: async () => {
          throw new Error("storage down");
        },
      },
    } as unknown as Parameters<typeof registerContextHook>[0];

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await registerContextHook(ctx);
      expect(hook).toBeDefined();
      await expect(
        hook!({ sessionID: "ses_test", system: [] }),
      ).rejects.toThrow("无法读取工作流激活标记");
    } finally {
      logged.mockRestore();
    }
  });
});
