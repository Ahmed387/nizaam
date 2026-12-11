import { describe, expect, it } from "vitest";
import { balanceEffect, cleanRows, momentText } from "./review";

describe("review page words", () => {
  it("drops empty rows", () => {
    expect(cleanRows([{ label: "أ", value: "x" }, null, false, { label: "ب", value: "" }, { label: "ج", value: 0 }]).map((r) => r.label))
      .toEqual(["أ", "ج"]);
  });
  it("writes the day and the hour", () => {
    expect(momentText("2026-12-11", "21:42")).toBe("الجمعة 11/12/2026 — 9:42 م");
    expect(momentText("2026-12-11", "00:05")).toBe("الجمعة 11/12/2026 — 12:05 ص");
    expect(momentText("2026-12-11", "", "2026-12-11")).toBe("الجمعة 11/12/2026 — ساعة الحفظ");
    expect(momentText("2026-12-10", "", "2026-12-11")).toBe("الخميس 10/12/2026 — بساعة نهاية اليوم");
  });
  it("balance before and after, red when it goes below zero", () => {
    expect(balanceEffect("الدرج", 12400, -1500)).toEqual({ label: "الدرج", before: 12400, after: 10900, warn: false });
    expect(balanceEffect("الدرج", 100, -1500)?.warn).toBe(true);
    expect(balanceEffect("الدرج", null, -1)).toBeNull();
  });
});
