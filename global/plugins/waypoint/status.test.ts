import { describe, expect, it } from "vitest";
import {
  FINAL_STATUS,
  REVIEW_STATUS,
  decideClose,
  locateStatus,
  replaceStatus,
} from "./status.ts";

describe("locateStatus", () => {
  it("reads an LF document", () => {
    const content = "# 方案：demo\n\n> 工作流状态：执行中\n\n## 范围\n";
    expect(locateStatus(content)).toEqual({
      status: "执行中",
      start: content.indexOf("执行中"),
      end: content.indexOf("执行中") + "执行中".length,
    });
  });

  it("reads a CRLF document without swallowing the carriage return", () => {
    const content = "# 方案：demo\r\n\r\n> 工作流状态：执行中\r\n\r\n## 范围\r\n";
    const location = locateStatus(content);
    expect(location?.status).toBe("执行中");
    expect(content.slice(location!.start, location!.end)).toBe("执行中");
  });

  it("tolerates a BOM before the status marker", () => {
    const content = "\uFEFF> 工作流状态：方案讨论\n";
    expect(locateStatus(content)?.status).toBe("方案讨论");
  });

  it("accepts a half-width colon", () => {
    expect(locateStatus("> 工作流状态: 方案讨论\n")?.status).toBe("方案讨论");
  });

  it("returns undefined when the line is missing", () => {
    expect(locateStatus("# 方案：demo\n\n正文\n")).toBeUndefined();
  });

  it("returns an empty value for an empty status", () => {
    expect(locateStatus("> 工作流状态：\n")?.status).toBe("");
    expect(locateStatus("> 工作流状态：   \n")?.status).toBe("");
  });

  it("uses the first status line when several exist", () => {
    const content = "> 工作流状态：执行中\n> 工作流状态：完成\n";
    expect(locateStatus(content)?.status).toBe("执行中");
  });

  it("trims trailing whitespace from the value but keeps its offsets tight", () => {
    const content = "> 工作流状态：执行中   \n";
    const location = locateStatus(content)!;
    expect(location.status).toBe("执行中");
    expect(content.slice(location.start, location.end)).toBe("执行中");
  });
});

describe("replaceStatus", () => {
  it("replaces only the value and keeps LF layout", () => {
    const content = "# 方案\n\n> 工作流状态：实现复核中\n\n## 范围\n";
    expect(replaceStatus(content, REVIEW_STATUS, FINAL_STATUS)).toBe(
      "# 方案\n\n> 工作流状态：完成\n\n## 范围\n",
    );
  });

  it("keeps CRLF, white space and the full-width colon", () => {
    const content = "> 工作流状态 ： 实现复核中  \r\n\r\n正文\r\n";
    expect(replaceStatus(content, REVIEW_STATUS, FINAL_STATUS)).toBe(
      "> 工作流状态 ： 完成  \r\n\r\n正文\r\n",
    );
  });

  it("keeps a BOM", () => {
    expect(replaceStatus("\uFEFF> 工作流状态：实现复核中", REVIEW_STATUS, FINAL_STATUS)).toBe(
      "\uFEFF> 工作流状态：完成",
    );
  });

  it("fills an empty status", () => {
    expect(replaceStatus("> 工作流状态：\n", "", FINAL_STATUS)).toBe(
      "> 工作流状态：完成\n",
    );
  });

  it("inserts after existing white space when the status is empty", () => {
    expect(replaceStatus("> 工作流状态：   \n", "", FINAL_STATUS)).toBe(
      "> 工作流状态：   完成\n",
    );
  });

  it("works without a trailing newline", () => {
    expect(replaceStatus("> 工作流状态：实现复核中", REVIEW_STATUS, FINAL_STATUS)).toBe(
      "> 工作流状态：完成",
    );
  });

  it("returns undefined when the current value differs", () => {
    expect(replaceStatus("> 工作流状态：执行中\n", REVIEW_STATUS, FINAL_STATUS)).toBeUndefined();
  });

  it("returns undefined when the line is missing", () => {
    expect(replaceStatus("# 方案\n", REVIEW_STATUS, FINAL_STATUS)).toBeUndefined();
  });
});

describe("decideClose", () => {
  it("writes 完成 when the task is under implementation review", () => {
    expect(decideClose(REVIEW_STATUS)).toEqual({ action: "write", status: FINAL_STATUS });
  });

  it("continues when the task is already closed", () => {
    expect(decideClose(FINAL_STATUS)).toEqual({ action: "continue" });
  });

  it.each(["方案讨论", "方案复核中", "执行中"])("stops on %s", (status) => {
    const decision = decideClose(status);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain(status);
  });

  it("stops when the line is missing", () => {
    const decision = decideClose(undefined);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("缺少");
  });

  it("stops when the value is empty", () => {
    const decision = decideClose("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("为空");
  });
});
