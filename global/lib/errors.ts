/**
 * Error handling: the plugin id, the user-facing stop error, and a uniform
 * description of file-operation errors.
 *
 * This module depends on no other plugin module; upper layers only take
 * `StopError` and error messages from here and never depend on commands or hooks.
 */

export const PLUGIN_ID = "waypoint";

export class StopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StopError";
  }
}

export function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === code
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function describeFsError(error: unknown, action: string): string {
  if (isErrno(error, "EACCES") || isErrno(error, "EPERM")) {
    return `${action}: permission denied.`;
  }
  if (isErrno(error, "EISDIR")) {
    return `${action}: the path is a directory.`;
  }
  if (isErrno(error, "ENOTDIR")) {
    return `${action}: a parent path is not a directory.`;
  }
  if (isErrno(error, "ENOENT")) {
    return `${action}: the path does not exist.`;
  }
  if (isErrno(error, "EBUSY")) {
    return `${action}: the file is busy.`;
  }
  return `${action}: ${errorMessage(error)}`;
}

/**
 * Uniform command failure handling: rethrow `StopError` to the host unchanged
 * and wrap any other error in a `StopError` after logging it.
 *
 * Do not swallow the error and send `synthetic({ resume: false })` instead: that
 * only lands in the inbox, the command itself produces no model turn, and the
 * user sees nothing in an idle session. Throwing lets the host's command layer
 * turn it into a `CommandExecutionError` shown directly to the user without
 * waking the model.
 */
export function handleCommandFailure(command: string, error: unknown): never {
  if (error instanceof StopError) throw error;
  console.error(`[${PLUGIN_ID}] /${command} failed:`, error);
  throw new StopError(`Internal error: ${errorMessage(error)} Stopped.`);
}
