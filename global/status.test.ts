import { describe, expect, it } from "vitest";
import {
  CLOSE_STATUS,
  CODING_STATUS,
  PLAN_APPROVED_STATUS,
  SEDIMENT_STATUS,
  decideClose,
  decideCode,
  decideSediment,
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

describe("replaceStatus", () => {
  it("rewrites only the value and keeps the BOM, CRLF and full-width colon", () => {
    const content =
      "\uFEFF# 方案：demo\r\n\r\n> 工作流状态：方案复核通过\r\n\r\n## 目标\r\n正文\r\n";
    const location = locateStatus(content)!;

    expect(replaceStatus(content, location, CODING_STATUS)).toBe(
      "\uFEFF# 方案：demo\r\n\r\n> 工作流状态：执行中\r\n\r\n## 目标\r\n正文\r\n",
    );
  });

  it("keeps a half-width colon and trailing whitespace", () => {
    const content = "> 工作流状态: 方案复核通过   \n";
    const location = locateStatus(content)!;

    expect(replaceStatus(content, location, CODING_STATUS)).toBe(
      "> 工作流状态: 执行中   \n",
    );
  });
});

describe("decideCode", () => {
  it("advances from plan review approval", () => {
    expect(decideCode(PLAN_APPROVED_STATUS)).toEqual({
      action: "continue",
      next: CODING_STATUS,
    });
  });

  it("allows a second run without writing the status again", () => {
    expect(decideCode(CODING_STATUS)).toEqual({ action: "continue" });
  });

  it.each(["方案讨论", "方案复核中", "完成"])(
    "stops on %s and points to plan review",
    (status) => {
      const decision = decideCode(status);
      expect(decision.action).toBe("stop");
      if (decision.action === "stop") {
        expect(decision.reason).toContain(status);
        expect(decision.reason).toContain(PLAN_APPROVED_STATUS);
        expect(decision.reason).toContain("/code");
      }
    },
  );

  it.each(["实现复核中", SEDIMENT_STATUS])(
    "stops on %s and points back to coding",
    (status) => {
      const decision = decideCode(status);
      expect(decision.action).toBe("stop");
      if (decision.action === "stop") {
        expect(decision.reason).toContain(status);
        expect(decision.reason).toContain(CODING_STATUS);
        expect(decision.reason).toContain("改回");
      }
    },
  );

  it("points to /plan-close once sediment is done", () => {
    const decision = decideCode(CLOSE_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(CLOSE_STATUS);
      expect(decision.reason).toContain("/plan-close");
    }
  });

  it("stops when the line is missing", () => {
    const decision = decideCode(undefined);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("缺少");
  });

  it("stops when the value is empty", () => {
    const decision = decideCode("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("为空");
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
