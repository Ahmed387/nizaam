import { describe, expect, it } from "vitest";
import { linesOf, parseTarget, splitNote, splitOf, splitProblem, unassignedOf } from "./vesselSplit";

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
// فودافون كاش في سكة تلة: السيستم شايف 196,881 ومفيش رقم شايل حاجة (كله على «سهل»)
const v = {
  system: 196881,
  numbers: [
    { id: "a", balance: 0 }, { id: "b", balance: 0 }, { id: "c", balance: 0 },
  ],
};

describe("أرصدة الأوعية بالأرقام", () => {
  it("يقرا الأرقام العربي والفواصل، والفاضي = سيبه زي ما هو", () => {
    expect(parseTarget("")).toBeNull();
    expect(parseTarget("١٢٠,٠٠٠")).toBe(120000);
    expect(parseTarget(" 50،000 ")).toBe(50000);
    expect(Number.isNaN(parseTarget("abc") as number)).toBe(true);
  });

  it("غير موزّع = رصيد الوعاء − اللي على الأرقام", () => {
    expect(unassignedOf(v)).toBe(196881);
    expect(unassignedOf({ system: 1000, numbers: [{ balance: 600 }, { balance: 150.5 }] as any })).toBe(249.5);
  });

  it("مطابق: 120,000 + 50,000 + 26,881 = 196,881 → توزيع بس", () => {
    const s = splitOf(v, { a: "120000", b: "50000", c: "26881" });
    expect(s).toMatchObject({ total: 196881, diff: 0, changed: 3, state: "match" });
    expect(splitNote(s.state, s.diff, fmt)).toBe("المجموع مطابق — توزيع فقط، دون أي أثر على الأرباح أو الخزينة");
    expect(splitProblem({ state: s.state, pending: false, diff: s.diff, treatment: "", employeeId: "", reason: "" })).toBeNull();
  });

  it("عجز: 190,000 بدل 196,881 → لازم يختار يتسجّل إزاي وسبب", () => {
    const s = splitOf(v, { a: "120000", b: "50000", c: "20000" });
    expect(s).toMatchObject({ total: 190000, diff: -6881, state: "short" });
    expect(splitNote(s.state, s.diff, fmt)).toContain("عجز 6,881");
    const base = { state: s.state, pending: false, diff: s.diff, employeeId: "", reason: "" };
    expect(splitProblem({ ...base, treatment: "" })).toBe("اختر طريقة تسجيل العجز");
    expect(splitProblem({ ...base, treatment: "employee" })).toBe("اختر الموظف الذي يقع عليه العجز");
    expect(splitProblem({ ...base, treatment: "loss" })).toBe("اكتب سبب الفرق");
    expect(splitProblem({ ...base, treatment: "loss", reason: "عدّينا" })).toBeNull();
    expect(splitProblem({ ...base, treatment: "loss", reason: "عدّينا", pending: true })).toContain("في انتظار موافقتك");
  });

  it("زيادة، ومفيش تغيير، ورقم غلط", () => {
    expect(splitOf(v, { a: "200000" }).state).toBe("over");
    expect(splitOf({ system: 0, numbers: v.numbers }, {}).state).toBe("same");
    expect(splitOf(v, { a: "-5" }).state).toBe("invalid");
    expect(splitProblem({ state: "same", pending: false, diff: 0, treatment: "", employeeId: "", reason: "" })).toBe("لا يوجد تغيير — اكتب رصيد الأرقام");
  });

  it("رقم سيبته فاضي بيفضل برصيده وبيتحسب في المجموع", () => {
    const w = { system: 100, numbers: [{ id: "a", balance: 40 }, { id: "b", balance: 0 }] };
    expect(splitOf(w, { b: "60" })).toMatchObject({ total: 100, diff: 0, state: "match", changed: 1 });
    expect(linesOf(w, { b: "60" })).toEqual([{ id: "a", target: 40 }, { id: "b", target: 60 }]);
  });
});
