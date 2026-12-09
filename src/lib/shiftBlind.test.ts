import { describe, expect, it } from "vitest";
import { blindResultText, blindStep, expiryProblem, fromHours, toHours, EXPIRY_KINDS } from "./shiftBlind";

describe("blind count", () => {
  it("a matching count goes through at once", () => {
    expect(blindStep(7000, true, null)).toEqual({ go: true });
  });
  it("a different count asks to count again, without the amount", () => {
    const d = blindStep(6800, false, null);
    expect(d.go).toBe(false);
    if (d.go === false) { expect(d.first).toBe(6800); expect(d.message).not.toMatch(/\d/); }
  });
  it("the same number typed twice goes through", () => {
    expect(blindStep(6800, false, 6800)).toEqual({ go: true });
  });
  it("a new different number asks again", () => {
    const d = blindStep(6900, false, 6800);
    expect(d.go).toBe(false);
    if (d.go === false) expect(d.first).toBe(6900);
  });
  it("after saving he reads what was expected only when it differed", () => {
    expect(blindResultText(7000, 6800)).toBe("المفترض في الدرج 7,000.00 — تم إرسال إشعار إلى المسؤول");
    expect(blindResultText(7000, 7000)).toBeNull();
    expect(blindResultText(null, 7000)).toBeNull();
  });
});

describe("request durations", () => {
  it("an empty box means the request never expires", () => {
    expect(toHours("", "hours")).toBeNull();
    expect(toHours("0", "days")).toBeNull();
    expect(expiryProblem("", "hours")).toBeNull();
  });
  it("days are sent as hours, whole days shown back as days", () => {
    expect(toHours("3", "days")).toBe(72);
    expect(toHours("24", "hours")).toBe(24);
    expect(fromHours(72)).toEqual({ value: "3", unit: "days" });
    expect(fromHours(36)).toEqual({ value: "36", unit: "hours" });
    expect(fromHours(null)).toEqual({ value: "", unit: "hours" });
  });
  it("refuses bad numbers and more than 90 days", () => {
    expect(expiryProblem("-1", "hours")).toBe("اكتب رقماً أكبر من صفر أو اترك الخانة فارغة");
    expect(expiryProblem("91", "days")).toBe("أقصى مدة 90 يوماً");
  });
  it("only the goods / money transfers move anything when they expire", () => {
    expect(EXPIRY_KINDS.filter((k) => k.moves).map((k) => k.kind)).toEqual(["stock_transfer", "treasury_transfer"]);
  });
});
