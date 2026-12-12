import { describe, expect, it } from "vitest";
import { DEFAULT_PAYROLL as S, ageFromNationalId, insuranceOf, leaveEntitlement, normSettings, overtimeAmount, paidFigures, rowFigures, settingsProblem, slipOf, emptyInput, type RunRow } from "./payroll";

const row = (over: Partial<RunRow> = {}): RunRow => ({
  employee_id: "e1", name: "موظف (1)", base: 8000, work_days: 26, paid_days: 25, daily_rate: 307.69,
  counts: { present: 24, absent: 1, leave: 1, half_day: 0, hourly: 0, not_recorded: 0 },
  attendance_deduction: 307.69, attendance_amount: 7692.31, advance_due: 500, advance_remaining: 2000,
  adjustments: { bonus: 0, penalty: 0 }, allowances: 1000, insured: true, insured_wage: 6000,
  insurance_employee: 660, insurance_company: 1125, leave_used: 7, paid: null, ...over,
});

describe("the rates", () => {
  it("Egyptian defaults; anything missing falls back", () => {
    expect(normSettings({ ins_employee_pct: 11 }).ins_company_pct).toBe(18.75);
    expect(normSettings({ ot_day_pct: "25", saved: true })).toMatchObject({ ot_day_pct: 25, saved: true });
  });
  it("refuses impossible rates in words", () => {
    expect(settingsProblem(S)).toBeNull();
    expect(settingsProblem({ ...S, ins_min_wage: 20000 })).toBe("الحد الأدنى لأجر الاشتراك أكبر من الحد الأقصى");
    expect(settingsProblem({ ...S, month_days: 0 })).toBe("أيام الشهر بين 1 و 31");
    expect(settingsProblem({ ...S, ins_employee_pct: 120 })).toBe("نسب التأمينات بين 0 و 100");
  });
});

describe("overtime and insurance (same formula as the server)", () => {
  it("10 day hours on 8,000: 8,000 ÷ 30 ÷ 8 × 1.35 × 10 = 450", () => {
    expect(overtimeAmount(8000, 10, 0, S)).toBe(450);
    expect(overtimeAmount(8000, 0, 2, S)).toBe(113.33);     // 33.33 × 1.70 × 2
  });
  it("the insurable wage stays between the minimum and the maximum", () => {
    expect(insuranceOf(8000, 6000, true, S)).toEqual({ wage: 6000, employee: 660, company: 1125 });
    expect(insuranceOf(2000, null, true, S).wage).toBe(2700);
    expect(insuranceOf(30000, null, true, S)).toEqual({ wage: 16700, employee: 1837, company: 3131.25 });
    expect(insuranceOf(8000, 6000, false, S)).toEqual({ wage: null, employee: 0, company: 0 });
  });
});

describe("one employee's month", () => {
  it("earnings − deductions − insurance − advance = net (the payslip example)", () => {
    const f = rowFigures(row(), { ...emptyInput(), otDay: 10 }, S);
    expect(f).toMatchObject({ overtime: 450, earnings: 9142.31, insurance: 660, advance: 500, net: 7982.31 });
  });
  it("the advance never takes more than what is left", () => {
    expect(rowFigures(row({ attendance_amount: 300, allowances: 0, insured: false, insurance_employee: 0 }), emptyInput(), S)).toMatchObject({ advance: 300, net: 0 });
  });
  it("a paid salary is split back into its parts", () => {
    const p = paidFigures({ id: "s", month: "2026-12", base_salary: 8000, bonuses: 1650, deductions: 760, attendance_deduction: 266.67, attendance_amount: 7733.33,
      advance_deduct: 500, net_salary: 8123.33, allowances: 1000, overtime_amount: 450, insurance_employee: 660, insurance_company: 1125 });
    expect(p).toMatchObject({ bonus: 200, penalty: 100, earnings: 9383.33, net: 8123.33, company: 1125 });
  });
  it("the payslip adds up", () => {
    const s = slipOf(row(), { ...emptyInput(), otDay: 10 }, S);
    expect(s.totalEarnings - s.totalDeductions).toBeCloseTo(s.net, 2);
    expect(s.deductions[0].label).toBe("تأمينات — حصة الموظف 11% من 6,000");
  });
});

describe("leave (labour law 14/2025)", () => {
  it("by years of service and age from the national id", () => {
    expect(leaveEntitlement("2026-09-01", null, "2026-12-31", S).days).toBe(0);
    expect(leaveEntitlement("2026-03-01", null, "2026-12-31", S).days).toBe(15);
    expect(leaveEntitlement("2024-03-01", null, "2026-12-31", S).days).toBe(21);
    expect(leaveEntitlement("2015-01-01", null, "2026-12-31", S).days).toBe(30);
    expect(leaveEntitlement("2024-03-01", "27001011234567", "2026-12-31", S)).toEqual({ days: 30, rule: "فوق 50 سنة" });
  });
  it("reads the birth date from the national id", () => {
    expect(ageFromNationalId("29001011234567", "2026-12-31")).toBe(36);
    expect(ageFromNationalId("30512311234567", "2026-12-30")).toBe(20);
    expect(ageFromNationalId("123", "2026-12-31")).toBeNull();
  });
});
