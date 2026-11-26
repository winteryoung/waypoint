import { describe, expect, it } from "vitest";
import {
  CLOSE_STATUS,
  SEDIMENT_STATUS,
  decideClose,
  decideSediment,
  locateStatus,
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

  it("reads the status line right under the memory line", () => {
    const content =
      "# 方案：demo\r\n\r\n> 记忆：`docs/memory/demo.md`\r\n> 工作流状态：执行中\r\n\r\n## 目标\r\n";
    expect(locateStatus(content)?.status).toBe("执行中");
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
    const content = "> 工作流状态：执行中\n> 工作流状态：知识已沉淀\n";
    expect(locateStatus(content)?.status).toBe("执行中");
  });

  it("trims trailing whitespace from the value but keeps its offsets tight", () => {
    const content = "> 工作流状态：执行中   \n";
    const location = locateStatus(content)!;
    expect(location.status).toBe("执行中");
    expect(content.slice(location.start, location.end)).toBe("执行中");
  });
});

describe("decideSediment", () => {
  it("hands off after implementation review", () => {
    expect(decideSediment(SEDIMENT_STATUS)).toEqual({ action: "continue" });
  });

  it("points to /plan-close when the task is already sedimented", () => {
    const decision = decideSediment(CLOSE_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(CLOSE_STATUS);
      expect(decision.reason).toContain("/plan-close");
    }
  });

  it.each(["方案讨论", "方案复核中", "执行中", "实现复核中"])(
    "stops on %s and points to the sediment gate",
    (status) => {
      const decision = decideSediment(status);
      expect(decision.action).toBe("stop");
      if (decision.action === "stop") {
        expect(decision.reason).toContain(status);
        expect(decision.reason).toContain(SEDIMENT_STATUS);
      }
    },
  );

  it("stops when the line is missing", () => {
    const decision = decideSediment(undefined);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("缺少");
  });

  it("stops when the value is empty", () => {
    const decision = decideSediment("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("为空");
  });
});

describe("decideClose", () => {
  it("allows deleting only after sediment", () => {
    expect(decideClose(CLOSE_STATUS)).toEqual({ action: "continue" });
  });

  it("points to /plan-sediment before sediment", () => {
    const decision = decideClose(SEDIMENT_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain("/plan-sediment");
      expect(decision.reason).toContain(CLOSE_STATUS);
    }
  });

  it.each(["方案讨论", "方案复核中", "执行中", "实现复核中", "完成"])(
    "stops on %s",
    (status) => {
      const decision = decideClose(status);
      expect(decision.action).toBe("stop");
      if (decision.action === "stop") {
        expect(decision.reason).toContain(status);
        expect(decision.reason).toContain(CLOSE_STATUS);
      }
    },
  );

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
