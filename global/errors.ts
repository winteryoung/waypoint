/**
 * 错误收口：插件标识、面向用户的停止错误与文件操作错误的统一描述。
 *
 * 本模块不依赖其它插件模块；上层只从这里取 `StopError` 与错误文案，
 * 不反向依赖命令或 hook。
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
    return `${action}：权限不足。`;
  }
  if (isErrno(error, "EISDIR")) {
    return `${action}：路径是目录。`;
  }
  if (isErrno(error, "ENOTDIR")) {
    return `${action}：父路径不是目录。`;
  }
  if (isErrno(error, "ENOENT")) {
    return `${action}：路径不存在。`;
  }
  if (isErrno(error, "EBUSY")) {
    return `${action}：文件被占用。`;
  }
  return `${action}：${errorMessage(error)}`;
}

/**
 * 统一收口命令失败：StopError 原样抛给宿主，其它错误记录后包成 StopError。
 *
 * 不能吞掉错误改发 `synthetic({ resume: false })`：那只会进 inbox，命令本身
 * 不产生模型回合，空闲会话里用户看不到任何反馈。抛出后由宿主的命令执行层
 * 转成 `CommandExecutionError`，直接显示给用户，也不会唤醒模型。
 */
export function handleCommandFailure(command: string, error: unknown): never {
  if (error instanceof StopError) throw error;
  console.error(`[${PLUGIN_ID}] /${command} 失败:`, error);
  throw new StopError(`内部错误：${errorMessage(error)}。已停止。`);
}
