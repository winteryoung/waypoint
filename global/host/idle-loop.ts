/**
 * Idle plan-check entry point. The implementation is split by responsibility:
 * state persistence (`idle-state.ts`), command handoff tracking
 * (`idle-handoff.ts`), plan checking (`idle-plan.ts`) and host event wiring
 * (`idle-events.ts`).
 */

export {
  IDLE_STORAGE_PREFIX,
  MAX_AUTO_FIX_ROUNDS,
  IDLE_FIX_DESCRIPTION,
  IDLE_DISCUSS_DESCRIPTION,
  PLAN_JUDGE_MARKER,
  idleKey,
} from "./idle-state.ts";
export { beginCommandHandoff } from "./idle-handoff.ts";
export type { CommandHandoff } from "./idle-handoff.ts";
export { handleSessionIdle } from "./idle-plan.ts";
export { registerIdleLoop, startIdleLoopWatch } from "./idle-events.ts";
