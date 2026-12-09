import { describe, expect, it } from "vitest";
import { closingSettleChoices, closingSettleText, isShiftTakenError, openFormProblem, shiftDiffKinds, SHIFT_DIFFS_OR } from "./shiftClosingDiff";

describe("closing difference choices", () => {
  const cashier = { user_id: "u", name: "أحمد", employee_id: "e1" };
  it("an overage goes to the company only", () => {
    const c = closingSettleChoices({ variance: 30, cashier });
    expect(c.map((x) => x.target)).toEqual(["company"]);
  });
  it("a shortage may go on the cashier or the company", () => {
    const c = closingSettleChoices({ variance: -200, cashier });
    expect(c.map((x) => x.target)).toEqual(["cashier", "company"]);
    expect(c[0].disabled).toBe(false);
    expect(c[0].label).toContain("أحمد");
  });
  it("a cashier who is not an employee cannot carry it", () => {
    const c = closingSettleChoices({ variance: -200, cashier: { ...cashier, employee_id: null } });
    expect(c[0].disabled).toBe(true);
    expect(c[0].label).toContain("غير مسجل في الموظفين");
  });
});

describe("closing settlement text", () => {
  it("names every decision", () => {
    expect(closingSettleText({ side: "overage", amount: 30 })).toBe("الزيادة 30.00 سُجِّلت إيراداً للشركة");
    expect(closingSettleText({ side: "shortage", target: "company", amount: 200 })).toBe("العجز 200.00 سُجِّل مصروفاً على الشركة");
    expect(closingSettleText({ side: "shortage", target: "cashier", kind: "advance", amount: 200, monthly: 50, employee_name: "أحمد" }))
      .toBe("العجز 200.00 سلفة على أحمد تُخصم 50.00 شهرياً");
    expect(closingSettleText({ side: "shortage", target: "cashier", kind: "penalty", amount: 200, employee_name: "أحمد", month: "2026-12" }))
      .toBe("العجز 200.00 جزاء على أحمد من مرتب 2026-12");
    expect(closingSettleText(null)).toBe("");
  });
});

describe("one-screen opening", () => {
  it("needs a count, never below zero", () => {
    expect(openFormProblem({ counted: "", diff: 0, reason: null })).toBe("اكتب المبلغ الذي عددته في الدرج");
    expect(openFormProblem({ counted: -5, diff: 0, reason: null })).toBe("المبلغ لا يكون أقل من صفر");
  });
  it("a difference needs its reason; no difference opens at once", () => {
    expect(openFormProblem({ counted: 6800, diff: -200, reason: null })).toBe("اختر سبب الفرق");
    expect(openFormProblem({ counted: 6800, diff: -200, reason: "unknown" })).toBeNull();
    expect(openFormProblem({ counted: 7000, diff: 0, reason: null })).toBeNull();
  });
});

describe("shift taken / inbox kinds", () => {
  it("reads the server's SHIFT_TAKEN hint", () => {
    expect(isShiftTakenError({ hint: "SHIFT_TAKEN", message: "x" })).toBe(true);
    expect(isShiftTakenError({ message: "وردية أحمد ما زالت مفتوحة في هذا الفرع — استلمها منه بعدّ الدرج" })).toBe(true);
    expect(isShiftTakenError({ message: "يجب أن تسجل حضورك" })).toBe(false);
  });
  it("a shift can wait for the owner on opening, closing or both", () => {
    expect(shiftDiffKinds({ opening_diff_state: "open", closing_diff_state: "none" })).toEqual(["opening"]);
    expect(shiftDiffKinds({ opening_diff_state: "settled", closing_diff_state: "open" })).toEqual(["closing"]);
    expect(shiftDiffKinds({ opening_diff_state: "open", closing_diff_state: "open" })).toEqual(["opening", "closing"]);
    expect(SHIFT_DIFFS_OR).toBe("opening_diff_state.eq.open,closing_diff_state.eq.open");
  });
});
