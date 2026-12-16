/**
 * Task files: create plan / memory, write the activation marker, restore and
 * validate the current task, and `/plan-start`. The implementation is split by
 * responsibility: document preparation (`task-documents.ts`), target resolution
 * (`task-target.ts`) and the start flow (`task-start.ts`).
 */

export {
  NO_FILES_CREATED,
  MISSING_BASELINE,
} from "./task-documents.ts";
export { FORCE_START_FLAG, startTask } from "./task-start.ts";
export {
  assertTargetLayout,
  targetFromMarker,
  resolveTaskContext,
  readPlanOrStop,
} from "./task-target.ts";
