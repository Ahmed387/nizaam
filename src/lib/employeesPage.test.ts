import { describe, expect, it } from "vitest";
import { advanceText, employeesTabOf } from "./employeesPage";

const money = (n: number) => n.toLocaleString("en-US");
describe("صفحة الموظفين الواحدة (2026-12-13)", () => {
  it("the tab from the link, else the remembered one, else the first; old names still work", () => {
    expect(employeesTabOf("attendance", "team")).toBe("attendance");
    expect(employeesTabOf(null, "attendance")).toBe("attendance");
    expect(employeesTabOf(null, null)).toBe("team");
    expect(employeesTabOf("advances", null)).toBe("team");
    expect(employeesTabOf("payroll", null)).toBe("team");
    expect(employeesTabOf("clock", null)).toBe("attendance");
    expect(employeesTabOf("junk", "junk")).toBe("team");
  });
  it("«السلف»: a waiting request first, then what he still owes", () => {
    expect(advanceText([{ amount: 2000, status: "approved_pending_funds" }], 0, money)).toEqual({ main: "طلب 2,000", sub: "ينتظر الصرف", tone: "warning" });
    expect(advanceText([{ amount: 1000, status: "pending_admin" }, { amount: 500, status: "pending_admin" }], 300, money)?.main).toBe("طلب 1,000 (+1)");
    expect(advanceText([], 1250, money)).toEqual({ main: "باقي 1,250", tone: "plain" });
    expect(advanceText([], 0, money)).toBeNull();
  });
});
