/**
 * Command handoff tracking for the idle loop: records in-flight commands so
 * prompt events during them are ignored, and persists synthetic prompt hashes
 * on success to suppress the handoff turn across reloads.
 */

import type { Plugin } from "@opencode/plugin";
import {
  MAX_HANDOFF_PROMPT_HASHES,
  planHashOf,
  updateHandoff,
} from "./idle-state.ts";
import type { SyntheticInput } from "./session.ts";

/** In-flight command executions in this process; prompt events during them are ignored. */
const runningCommands = new Map<string, number>();

function enterRunningCommand(sessionID: string): void {
  runningCommands.set(sessionID, (runningCommands.get(sessionID) ?? 0) + 1);
}

function leaveRunningCommand(sessionID: string): void {
  const remaining = (runningCommands.get(sessionID) ?? 1) - 1;
  if (remaining <= 0) runningCommands.delete(sessionID);
  else runningCommands.set(sessionID, remaining);
}

export function isRunningCommand(sessionID: string): boolean {
  return (runningCommands.get(sessionID) ?? 0) > 0;
}

function withSyntheticRecording(
  ctx: Plugin.Context,
  hashes: string[],
): Plugin.Context {
  const session = new Proxy(ctx.session, {
    get(target, prop) {
      if (prop === "synthetic") {
        return async (input: SyntheticInput) => {
          hashes.push(planHashOf(input.text));
          return target.synthetic(input);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === "session") return session;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export type CommandHandoff = {
  ctx: Plugin.Context;
  end: (succeeded: boolean) => Promise<void>;
};

/**
 * Mark a waypoint command execution: while it runs, prompt events do not count
 * as user turns. A successful command persists the handoff suppression and the
 * content hashes of the synthetic prompts it sent, so the handoff turn's prompt
 * and idle events can be ignored across a reload; a failed command writes
 * nothing and leaves no suppression behind.
 */
export async function beginCommandHandoff(
  ctx: Plugin.Context,
  sessionID: string,
): Promise<CommandHandoff> {
  enterRunningCommand(sessionID);
  const hashes: string[] = [];
  let ended = false;

  return {
    ctx: withSyntheticRecording(ctx, hashes),
    end: async (succeeded: boolean) => {
      if (ended) return;
      ended = true;
      leaveRunningCommand(sessionID);
      if (!succeeded) return;
      const syntheticHashes = [...new Set(hashes)].slice(
        -MAX_HANDOFF_PROMPT_HASHES,
      );
      await updateHandoff(ctx, sessionID, () => ({
        suppressIdle: true,
        syntheticHashes,
      }));
    },
  };
}
