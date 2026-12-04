import { describe, it, expect } from "vitest";
import { countDifference, countProblem, differenceText, editDiffLines, editProblem, TREATMENT_LABEL, treatmentOptions } from "./vesselCount";

const fmt = (n: number) => `${n} ج.م`;
const base = { method: "cash", actual: "900", isOwner: true, diff: -100, treatment: "" as const, employeeId: "", reason: "" };

describe("0294 vessel count: the difference", () => {
  it("actual − system, to the piaster", () => {
    expect(countDifference(1000, 900)).toBe(-100);
    expect(countDifference(100.1, 100.3)).toBe(0.2);
    expect(countDifference(500, 500)).toBe(0);
  });
  it("the line says shortage / surplus / equal", () => {
    expect(differenceText(-100, fmt)).toContain("عجز 100");
    expect(differenceText(50, fmt)).toContain("زيادة 50");
    expect(differenceText(0, fmt)).toContain("مطابق");
  });
});

describe("0294 vessel count: what the owner may choose", () => {
  it("a shortage: loss, on an employee, prior years", () => {
    expect(treatmentOptions(-100).map((t) => t.value)).toEqual(["loss", "employee", "prior_years"]);
  });
  it("a surplus: profit or prior years (never on an employee)", () => {
    expect(treatmentOptions(50).map((t) => t.value)).toEqual(["gain", "prior_years"]);
  });
  it("an equal count has nothing to choose", () => {
    expect(treatmentOptions(0)).toEqual([]);
  });
});

describe("0294 vessel count: before sending", () => {
  it("needs a vessel and a real amount (0 is fine, negative is not)", () => {
    expect(countProblem({ ...base, method: "" })).toContain("الوعاء");
    expect(countProblem({ ...base, actual: "" })).toContain("اكتب");
    expect(countProblem({ ...base, actual: "-5" })).toContain("اكتب");
    expect(countProblem({ ...base, actual: "0", diff: 0 })).toBeNull();
  });
  it("the owner must choose the treatment, the employee, and a reason", () => {
    expect(countProblem(base)).toContain("العجز");
    expect(countProblem({ ...base, treatment: "gain" })).toContain("العجز");
    expect(countProblem({ ...base, treatment: "employee" })).toContain("الموظف");
    expect(countProblem({ ...base, treatment: "loss" })).toContain("سبب");
    expect(countProblem({ ...base, treatment: "loss", reason: "أموال ناقصة" })).toBeNull();
  });
  it("staff in approval mode only send the count — the owner chooses later", () => {
    expect(countProblem({ ...base, isOwner: false })).toBeNull();
  });
});

describe("«تعديل» تسوية الوعاء (0327)", () => {
  it("before → after lists only what changes", () => {
    const l = editDiffLines({ oldActual: 55165, oldDiff: -32159.2, oldTreatment: "prior_years", newActual: 60000, systemNow: 87324.2, newTreatment: "prior_years" }, fmt);
    expect(l.map((x) => x.label)).toEqual(["الفعلي", "الفرق"]);
    expect(l[1].after).toBe("عجز 27324.2 ج.م");
    const m = editDiffLines({ oldActual: 100, oldDiff: -50, oldTreatment: "loss", newActual: 150, systemNow: 150, newTreatment: "" }, fmt);
    expect(m.find((x) => x.label === "الفرق")?.after).toBe("مطابق");
    expect(m.find((x) => x.label === "تم تسجيل كـ")?.after).toBe("—");
  });
  it("an applied count needs a treatment for a difference and a reason; a waiting one needs neither", () => {
    const e = { status: "applied" as const, actual: "60000", diff: -27324.2, treatment: "" as const, employeeId: "", reason: "", changed: true, fromAllocation: false };
    expect(editProblem(e)).toBe("اختر العجز سيتم تسجيله كيف");
    expect(editProblem({ ...e, treatment: "employee" })).toBe("اختر الموظف الذي العجز عليه");
    expect(editProblem({ ...e, treatment: "loss" })).toBe("اكتب سبب التعديل");
    expect(editProblem({ ...e, treatment: "loss", reason: "عدّ غلط" })).toBeNull();
    expect(editProblem({ ...e, status: "pending" })).toBeNull();
    expect(editProblem({ ...e, changed: false })).toBe("لم يتغير شيء");
    expect(editProblem({ ...e, diff: 0, reason: "x" })).toBeNull();
    expect(editProblem({ ...e, fromAllocation: true })).toMatch(/توزيع على الأرقام/);
  });
  it("the label reads «على السنين التي فاتت»", () => {
    expect(TREATMENT_LABEL.prior_years).toBe("على السنين التي فاتت");
  });
});
