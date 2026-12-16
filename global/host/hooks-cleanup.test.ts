import { describe, expect, it, vi } from "vitest";
import { startMarkerCleanupWatch } from "./hooks.ts";

describe("startMarkerCleanupWatch", () => {
  type WatchedEvent = { type: string; sessionID: string };

  function makeWatchContext(
    events: WatchedEvent[],
    removed: string[],
    subscribed: string[][],
  ) {
    return {
      event: {
        subscribe: async function* (input: { types?: readonly string[] }) {
          subscribed.push([...(input.types ?? [])]);
          for (const event of events) {
            yield { type: event.type, data: { sessionID: event.sessionID } };
          }
        },
      },
      storage: {
        remove: async (key: string) => {
          removed.push(key);
        },
      },
    } as unknown as Parameters<typeof startMarkerCleanupWatch>[0];
  }

  it("clears every per-session marker when a session is deleted", async () => {
    const removed: string[] = [];
    const subscribed: string[][] = [];
    const ctx = makeWatchContext(
      [{ type: "session.deleted", sessionID: "ses_test" }],
      removed,
      subscribed,
    );

    const stop = startMarkerCleanupWatch(ctx);
    try {
      await vi.waitFor(() => {
        expect(removed).toEqual([
          "active/ses_test",
          "auto-review/ses_test",
          "compaction/ses_test",
        ]);
      });
    } finally {
      stop();
    }
  });

  it("clears the compaction marker when a compaction ends or fails", async () => {
    const removed: string[] = [];
    const subscribed: string[][] = [];
    const ctx = makeWatchContext(
      [
        { type: "session.compaction.ended", sessionID: "ses_one" },
        { type: "session.compaction.failed", sessionID: "ses_two" },
      ],
      removed,
      subscribed,
    );

    const stop = startMarkerCleanupWatch(ctx);
    try {
      await vi.waitFor(() => {
        expect(removed).toEqual([
          "compaction/ses_one",
          "compaction/ses_two",
        ]);
      });
      expect(subscribed[0]).toContain("session.compaction.ended");
      expect(subscribed[0]).toContain("session.compaction.failed");
    } finally {
      stop();
    }
  });
});
