/**
 * The deletion implementation behind `/plan-close`: the normal path decides
 * through git, while `--force` deletes plan / memory directly without git checks
 * or commits. No files other than plan / memory are read or written.
 *
 * This entry point re-exports the split implementation: shared primitives in
 * `close-common.ts`, normal paths in `close-normal.ts`, force paths in
 * `close-force.ts`. The caller decides whether to throw a failure to the host
 * or report success to the user.
 */

export { sectionsCleared } from "./close-common.ts";
export type { CloseResult } from "./close-common.ts";
export {
  deleteTaskFiles,
  finishClosedTask,
  recoverPartialClose,
} from "./close-normal.ts";
export {
  deleteTaskFilesForce,
  finishClosedTaskForce,
  recoverPartialCloseForce,
} from "./close-force.ts";
