import { describe, expect, it } from "vitest";
import {
  CLOSE_STATUS,
  CODING_STATUS,
  IMPLEMENTATION_REVIEWING_STATUS,
  PLAN_APPROVED_STATUS,
  PLAN_DISCUSSION_STATUS,
  PLAN_REVIEWING_STATUS,
  SEDIMENT_STATUS,
  STATUS_SEQUENCE,
  decideClose,
  decideCode,
  decideCodeReview,
  decidePlanReview,
  decideSediment,
  locateStatus,
  replaceStatus,
} from "./status.ts";

describe("STATUS_SEQUENCE", () => {
  it("lists the seven workflow statuses in order", () => {
    expect([...STATUS_SEQUENCE]).toEqual([
      PLAN_DISCUSSION_STATUS,
      PLAN_REVIEWING_STATUS,
      PLAN_APPROVED_STATUS,
      CODING_STATUS,
      IMPLEMENTATION_REVIEWING_STATUS,
      SEDIMENT_STATUS,
      CLOSE_STATUS,
    ]);
  });
});

describe("locateStatus", () => {
  it("reads an LF document", () => {
    const content = "# Plan: demo\n\n> Workflow status: Implementing\n\n## Scope\n";
    expect(locateStatus(content)).toEqual({
      status: "Implementing",
      start: content.indexOf("Implementing"),
      end: content.indexOf("Implementing") + "Implementing".length,
    });
  });

  it("reads a CRLF document without swallowing the carriage return", () => {
    const content = "# Plan: demo\r\n\r\n> Workflow status: Implementing\r\n\r\n## Scope\r\n";
    const location = locateStatus(content);
    expect(location?.status).toBe("Implementing");
    expect(content.slice(location!.start, location!.end)).toBe("Implementing");
  });

  it("reads the status line right under the memory line", () => {
    const content =
      "# Plan: demo\r\n\r\n> Memory: `docs/memory/demo.md`\r\n> Workflow status: Implementing\r\n\r\n## Goal\r\n";
    expect(locateStatus(content)?.status).toBe("Implementing");
  });

  it("tolerates a BOM before the status marker", () => {
    const content = "\uFEFF> Workflow status: Discussing\n";
    expect(locateStatus(content)?.status).toBe("Discussing");
  });

  it("accepts a half-width colon", () => {
    expect(locateStatus("> Workflow status: Discussing\n")?.status).toBe(
      "Discussing",
    );
  });

  it("returns undefined when the line is missing", () => {
    expect(locateStatus("# Plan: demo\n\nBody\n")).toBeUndefined();
  });

  it("returns an empty value for an empty status", () => {
    expect(locateStatus("> Workflow status:\n")?.status).toBe("");
    expect(locateStatus("> Workflow status:   \n")?.status).toBe("");
  });

  it("uses the first status line when several exist", () => {
    const content =
      "> Workflow status: Implementing\n> Workflow status: Knowledge captured\n";
    expect(locateStatus(content)?.status).toBe("Implementing");
  });

  it("trims trailing whitespace from the value but keeps its offsets tight", () => {
    const content = "> Workflow status: Implementing   \n";
    const location = locateStatus(content)!;
    expect(location.status).toBe("Implementing");
    expect(content.slice(location.start, location.end)).toBe("Implementing");
  });
});

describe("replaceStatus", () => {
  it("rewrites only the value and keeps the BOM, CRLF and full-width colon", () => {
    const content =
      "\uFEFF# Plan: demo\r\n\r\n> Workflow status：Plan approved\r\n\r\n## Goal\r\nBody\r\n";
    const location = locateStatus(content)!;

    expect(replaceStatus(content, location, CODING_STATUS)).toBe(
      "\uFEFF# Plan: demo\r\n\r\n> Workflow status：Implementing\r\n\r\n## Goal\r\nBody\r\n",
    );
  });

  it("keeps a half-width colon and trailing whitespace", () => {
    const content = "> Workflow status: Plan approved   \n";
    const location = locateStatus(content)!;

    expect(replaceStatus(content, location, CODING_STATUS)).toBe(
      "> Workflow status: Implementing   \n",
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

  it.each([PLAN_DISCUSSION_STATUS, PLAN_REVIEWING_STATUS, "Done"])(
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

  it("stops during implementation review and points back to coding", () => {
    const decision = decideCode(IMPLEMENTATION_REVIEWING_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(IMPLEMENTATION_REVIEWING_STATUS);
      expect(decision.reason).toContain(CODING_STATUS);
      expect(decision.reason).toContain("set the status back");
    }
  });

  it("stops after implementation review and points to a direct small change plus /code-review", () => {
    const decision = decideCode(SEDIMENT_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(SEDIMENT_STATUS);
      expect(decision.reason).toContain("small change");
      expect(decision.reason).toContain("/code-review");
      expect(decision.reason).toContain("/plan-sediment");
      expect(decision.reason).not.toContain("set the status back");
    }
  });

  it("points to /plan-close once knowledge capture is done", () => {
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
    if (decision.action === "stop") expect(decision.reason).toContain("missing");
  });

  it("stops when the value is empty", () => {
    const decision = decideCode("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("empty");
  });

  it.each([PLAN_DISCUSSION_STATUS, PLAN_REVIEWING_STATUS])(
    "starts coding from %s when plan review is skipped",
    (status) => {
      expect(decideCode(status, true)).toEqual({
        action: "continue",
        next: CODING_STATUS,
      });
    },
  );

  it("keeps stopping statuses past coding when plan review is skipped", () => {
    const decision = decideCode("Done", true);
    expect(decision.action).toBe("stop");
  });

  it("keeps stopping a missing line when plan review is skipped", () => {
    expect(decideCode(undefined, true).action).toBe("stop");
  });
});

describe("decidePlanReview", () => {
  it("advances from plan discussion", () => {
    expect(decidePlanReview(PLAN_DISCUSSION_STATUS)).toEqual({
      action: "continue",
      next: PLAN_REVIEWING_STATUS,
    });
  });

  it("allows a second run while plan review is in progress", () => {
    expect(decidePlanReview(PLAN_REVIEWING_STATUS)).toEqual({
      action: "continue",
    });
  });

  it("re-opens review from an approved plan", () => {
    expect(decidePlanReview(PLAN_APPROVED_STATUS)).toEqual({
      action: "continue",
      next: PLAN_REVIEWING_STATUS,
    });
  });

  it("stops during coding and points only to /code", () => {
    const decision = decidePlanReview(CODING_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(CODING_STATUS);
      expect(decision.reason).toContain("`/code`");
      expect(decision.reason).not.toContain("/code-review");
    }
  });

  it("stops during implementation review and points to /code-review", () => {
    const decision = decidePlanReview(IMPLEMENTATION_REVIEWING_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(IMPLEMENTATION_REVIEWING_STATUS);
      expect(decision.reason).toContain("/code-review");
      expect(decision.reason).not.toContain("`/code`");
      expect(decision.reason).not.toContain("/plan-sediment");
    }
  });

  it("stops after implementation review and points to /plan-sediment", () => {
    const decision = decidePlanReview(SEDIMENT_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(SEDIMENT_STATUS);
      expect(decision.reason).toContain("/plan-sediment");
      expect(decision.reason).not.toContain("`/code`");
    }
  });

  it("points to /plan-close once the task is done", () => {
    const decision = decidePlanReview(CLOSE_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(CLOSE_STATUS);
      expect(decision.reason).toContain("/plan-close");
    }
  });

  it("stops on an unknown status and points at the workflow commands", () => {
    const decision = decidePlanReview("Done");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain("Done");
      expect(decision.reason).toContain("/plan-start");
      expect(decision.reason).toContain("/code");
    }
  });

  it("stops when the line is missing", () => {
    const decision = decidePlanReview(undefined);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("missing");
  });

  it("stops when the value is empty", () => {
    const decision = decidePlanReview("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("empty");
  });
});

describe("decideCodeReview", () => {
  it("advances from coding", () => {
    expect(decideCodeReview(CODING_STATUS)).toEqual({
      action: "continue",
      next: IMPLEMENTATION_REVIEWING_STATUS,
    });
  });

  it("allows a second run while implementation review is in progress", () => {
    expect(decideCodeReview(IMPLEMENTATION_REVIEWING_STATUS)).toEqual({
      action: "continue",
    });
  });

  it("re-opens implementation review after approval and writes the reviewing status", () => {
    expect(decideCodeReview(SEDIMENT_STATUS)).toEqual({
      action: "continue",
      next: IMPLEMENTATION_REVIEWING_STATUS,
    });
  });

  it("points to /plan-close once the task is done", () => {
    const decision = decideCodeReview(CLOSE_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(CLOSE_STATUS);
      expect(decision.reason).toContain("/plan-close");
    }
  });

  it("stops during plan discussion and points to /plan-review", () => {
    const decision = decideCodeReview(PLAN_DISCUSSION_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(PLAN_DISCUSSION_STATUS);
      expect(decision.reason).toContain("/plan-review");
      expect(decision.reason).not.toContain("`/code`");
    }
  });

  it("stops during plan review and points to /plan-review", () => {
    const decision = decideCodeReview(PLAN_REVIEWING_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(PLAN_REVIEWING_STATUS);
      expect(decision.reason).toContain("/plan-review");
      expect(decision.reason).not.toContain("`/code`");
    }
  });

  it("stops on plan approval and points to /code", () => {
    const decision = decideCodeReview(PLAN_APPROVED_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(PLAN_APPROVED_STATUS);
      expect(decision.reason).toContain("`/code`");
      expect(decision.reason).not.toContain("/code-review");
    }
  });

  it("stops on an unknown status and points at the workflow commands", () => {
    const decision = decideCodeReview("Done");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain("Done");
      expect(decision.reason).toContain("/code");
    }
  });

  it("stops when the line is missing", () => {
    const decision = decideCodeReview(undefined);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("missing");
  });

  it("stops when the value is empty", () => {
    const decision = decideCodeReview("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("empty");
  });
});

describe("decideSediment", () => {
  it("hands off after implementation review", () => {
    expect(decideSediment(SEDIMENT_STATUS)).toEqual({ action: "continue" });
  });

  it("points to /plan-close when knowledge is already captured", () => {
    const decision = decideSediment(CLOSE_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(CLOSE_STATUS);
      expect(decision.reason).toContain("/plan-close");
    }
  });

  it.each([
    PLAN_DISCUSSION_STATUS,
    PLAN_REVIEWING_STATUS,
    CODING_STATUS,
    IMPLEMENTATION_REVIEWING_STATUS,
  ])("stops on %s and points to the knowledge capture gate", (status) => {
    const decision = decideSediment(status);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(status);
      expect(decision.reason).toContain(SEDIMENT_STATUS);
    }
  });

  it("stops when the line is missing", () => {
    const decision = decideSediment(undefined);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("missing");
  });

  it("stops when the value is empty", () => {
    const decision = decideSediment("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("empty");
  });
});

describe("decideClose", () => {
  it("allows deleting only after knowledge capture", () => {
    expect(decideClose(CLOSE_STATUS)).toEqual({ action: "continue" });
  });

  it("points to /plan-sediment before knowledge capture", () => {
    const decision = decideClose(SEDIMENT_STATUS);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain("/plan-sediment");
      expect(decision.reason).toContain(CLOSE_STATUS);
    }
  });

  it.each([
    PLAN_DISCUSSION_STATUS,
    PLAN_REVIEWING_STATUS,
    CODING_STATUS,
    IMPLEMENTATION_REVIEWING_STATUS,
    "Done",
  ])("stops on %s", (status) => {
    const decision = decideClose(status);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") {
      expect(decision.reason).toContain(status);
      expect(decision.reason).toContain(CLOSE_STATUS);
    }
  });

  it("stops when the line is missing", () => {
    const decision = decideClose(undefined);
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("missing");
  });

  it("stops when the value is empty", () => {
    const decision = decideClose("");
    expect(decision.action).toBe("stop");
    if (decision.action === "stop") expect(decision.reason).toContain("empty");
  });
});
