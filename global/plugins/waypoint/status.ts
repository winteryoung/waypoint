/**
 * Plan 的 `> 工作流状态` 行：定位、只替换状态值、判定能否关闭。
 *
 * 只做纯文本变换，不读写文件；所有偏移量都基于传入的完整内容，
 * 因此 BOM、行尾（`\r\n` / `\n`）、冒号样式与空白都能原样保留。
 */

export const REVIEW_STATUS = "实现复核中";
export const FINAL_STATUS = "完成";

/** `> 工作流状态` 行允许在行首带 BOM；只匹配第一个。 */
const STATUS_LINE_PATTERN = /^(\uFEFF)?>\s*工作流状态\s*([：:])\s*/;

export type StatusLocation = {
  /** 去掉首尾空白后的状态值；空值返回空串。 */
  status: string;
  /** 状态值在完整内容中的起始偏移（含）。 */
  start: number;
  /** 状态值在完整内容中的结束偏移（不含）。 */
  end: number;
};

export type CloseDecision =
  | { action: "write"; status: typeof FINAL_STATUS }
  | { action: "continue" }
  | { action: "stop"; reason: string };

/** 从完整内容中定位第一个 `> 工作流状态` 行；缺失返回 undefined。 */
export function locateStatus(content: string): StatusLocation | undefined {
  let offset = 0;

  while (offset <= content.length) {
    const newline = content.indexOf("\n", offset);
    const lineEnd = newline === -1 ? content.length : newline;
    const line = content.slice(offset, lineEnd);
    const match = STATUS_LINE_PATTERN.exec(line);

    if (match) {
      const valueStart = offset + match[0].length;
      // 只裁掉行尾空白（含 CRLF 里的 `\r`）；替换时这段空白仍在 end 之后。
      const value = line.slice(match[0].length).replace(/\s+$/, "");
      return { status: value, start: valueStart, end: valueStart + value.length };
    }

    if (newline === -1) break;
    offset = newline + 1;
  }

  return undefined;
}

/**
 * 当前状态等于 `expected` 时，只把状态值换成 `next`；否则返回 undefined。
 * 行前缀、冒号、空白与行尾都不动；空值且冒号后有空白时，插入位置在空白之后。
 */
export function replaceStatus(
  content: string,
  expected: string,
  next: string,
): string | undefined {
  const location = locateStatus(content);
  if (location === undefined || location.status !== expected) return undefined;

  return (
    content.slice(0, location.start) + next + content.slice(location.end)
  );
}

/** 判定关闭门禁：`实现复核中` 需要改写，`完成` 直接续跑，其余停止。 */
export function decideClose(status: string | undefined): CloseDecision {
  if (status === undefined) {
    return {
      action: "stop",
      reason:
        "Plan 缺少 `> 工作流状态` 行。已停止，未写入任何文件；请先补上该行再运行。",
    };
  }

  if (status.length === 0) {
    return {
      action: "stop",
      reason:
        "Plan 的 `> 工作流状态` 为空。已停止，未写入任何文件；请先写入当前状态再运行。",
    };
  }

  if (status === REVIEW_STATUS) return { action: "write", status: FINAL_STATUS };
  if (status === FINAL_STATUS) return { action: "continue" };

  return {
    action: "stop",
    reason: `当前状态是 \`${status}\`，只有 \`${REVIEW_STATUS}\` 或 \`${FINAL_STATUS}\` 可以关闭。已停止，未写入任何文件。`,
  };
}
