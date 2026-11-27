/**
 * Plan 的 `> 工作流状态` 行：定位状态值，并判定编码 / 沉淀 / 关闭三个门禁。
 *
 * 只做纯文本读取，不读写文件；所有偏移量都基于传入的完整内容，
 * 因此 BOM、行尾（`\r\n` / `\n`）、冒号样式与空白都能原样保留。
 */

/** 编码门禁的入口状态：方案复核由人拍板后写入。 */
export const PLAN_APPROVED_STATUS = "方案复核通过";
/** 编码门禁放行后写回的状态；再次运行 `/code` 时也认它。 */
export const CODING_STATUS = "执行中";
/** 编码阶段之后的状态；`/code` 在这些状态下停下，并提示先改回 `执行中`。 */
const REVIEWING_STATUS = "实现复核中";
/** 沉淀门禁：由人写；`/plan-sediment` 只认它。 */
export const SEDIMENT_STATUS = "实现复核通过";
/** 删除门禁：沉淀收尾由提示词写入；`/plan-close` 只认它。 */
export const CLOSE_STATUS = "知识已沉淀";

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

/** 门禁判定：通过就放行，停下时给出下一步该做什么。 */
export type StatusDecision =
  | { action: "continue" }
  | { action: "stop"; reason: string };

/** 编码门禁：放行时用 `next` 指出要写回的状态值；已在执行中则不带 `next`。 */
export type CodeDecision =
  | { action: "continue"; next?: string }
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

function missingLine(): StatusDecision {
  return {
    action: "stop",
    reason:
      "Plan 缺少 `> 工作流状态` 行。已停止，未写入或删除任何文件；请先补上该行再运行。",
  };
}

function emptyStatus(): StatusDecision {
  return {
    action: "stop",
    reason:
      "Plan 的 `> 工作流状态` 为空。已停止，未写入或删除任何文件；请先写入当前状态再运行。",
  };
}

/** 只替换定位到的状态值 `[start, end)`，其余字节（BOM、行尾、冒号、空白）原样保留。 */
export function replaceStatus(
  content: string,
  location: StatusLocation,
  value: string,
): string {
  return content.slice(0, location.start) + value + content.slice(location.end);
}

/**
 * 编码门禁：`方案复核通过` 放行，并要求把状态写成 `执行中`；`执行中` 放行，
 * 重复运行不再改状态；复核中的状态提示改回 `执行中`；`知识已沉淀` 指向关闭。
 */
export function decideCode(status: string | undefined): CodeDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (status === PLAN_APPROVED_STATUS) {
    return { action: "continue", next: CODING_STATUS };
  }

  if (status === CODING_STATUS) return { action: "continue" };

  if (status === CLOSE_STATUS) {
    return {
      action: "stop",
      reason: `当前状态是 \`${CLOSE_STATUS}\`，编码与沉淀都已完成。请直接运行 \`/plan-close\` 删除任务文件。已停止，未写入任何文件。`,
    };
  }

  if (status === REVIEWING_STATUS || status === SEDIMENT_STATUS) {
    return {
      action: "stop",
      reason: `当前状态是 \`${status}\`，编码阶段已经结束。如需继续编码，请先把状态改回 \`${CODING_STATUS}\`；否则请继续复核流程。已停止，未写入任何文件。`,
    };
  }

  return {
    action: "stop",
    reason: `当前状态是 \`${status}\`，只有 \`${PLAN_APPROVED_STATUS}\` 或 \`${CODING_STATUS}\` 可以开始编码。请先完成方案复核，把状态写成 \`${PLAN_APPROVED_STATUS}\`，再运行 \`/code\`。已停止，未写入任何文件。`,
  };
}

/**
 * 沉淀门禁：`实现复核通过` 放行；`知识已沉淀` 说明已经沉淀过，指向 `/plan-close`；
 * 其余状态都停，提示由人先把状态推进到 `实现复核通过`。
 */
export function decideSediment(status: string | undefined): StatusDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (status === SEDIMENT_STATUS) return { action: "continue" };

  if (status === CLOSE_STATUS) {
    return {
      action: "stop",
      reason: `当前状态是 \`${CLOSE_STATUS}\`，沉淀已完成。请直接运行 \`/plan-close\` 删除任务文件。已停止，未写入任何文件。`,
    };
  }

  return {
    action: "stop",
    reason: `当前状态是 \`${status}\`，只有 \`${SEDIMENT_STATUS}\` 可以开始沉淀。请先由人把状态推进到 \`${SEDIMENT_STATUS}\`，再运行 \`/plan-sediment\`。已停止，未写入任何文件。`,
  };
}

/**
 * 删除门禁：`知识已沉淀` 放行；`实现复核通过` 停在沉淀前；其余状态都停。
 */
export function decideClose(status: string | undefined): StatusDecision {
  if (status === undefined) return missingLine();
  if (status.length === 0) return emptyStatus();

  if (status === CLOSE_STATUS) return { action: "continue" };

  if (status === SEDIMENT_STATUS) {
    return {
      action: "stop",
      reason: `当前状态是 \`${SEDIMENT_STATUS}\`，尚未沉淀。请先运行 \`/plan-sediment\`；它会处置待办、把两节改成 \`- 无\`、并把状态写成 \`${CLOSE_STATUS}\`，提交后再运行 \`/plan-close\`。已停止，未写入或删除任何文件。`,
    };
  }

  return {
    action: "stop",
    reason: `当前状态是 \`${status}\`，只有 \`${CLOSE_STATUS}\` 可以关闭。请先完成实现复核与沉淀，把状态写成 \`${CLOSE_STATUS}\` 再运行 \`/plan-close\`。已停止，未写入或删除任何文件。`,
  };
}
