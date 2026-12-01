import { describe, it, expect } from "vitest";
import {
  accountProblem, accountToSend, backToPartnerUrl, casesOf, newEmployeeUrl, saveDraft, takeDraft, wizardProblem,
  WIZARD_GROUPS, type WizardInput,
} from "./partnerWizard";

const acc = { email: "Ahmed@Gmail.com", password: "abc12345", phone: "" };
const base: WizardInput = { kind: "no_account", name: "الحاج ناصر", employee_id: null, start_date: "2026-01-01", accounting_from: "", account: acc };

const memory = () => {
  const m = new Map<string, string>();
  return { setItem: (k: string, v: string) => void m.set(k, v), getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) };
};

describe("«شريك جديد» wizard (owner 2026-11-29, agreed steps)", () => {
  it("two steps: «موظف وشريك» / «شريك فقط», then two choices each", () => {
    expect(WIZARD_GROUPS.map((g) => g.title)).toEqual(["موظف وشريك", "شريك فقط"]);
    expect(casesOf("employee").map((c) => c.title)).toEqual(["موظف موجود بالفعل", "موظف وشريك جديد"]);
    expect(casesOf("partner_only").map((c) => c.title)).toEqual(["بحساب إلكتروني", "بدون حساب"]);
  });
  it("one account form: email required, strong password, mobile optional", () => {
    expect(accountProblem(acc)).toBeNull();
    expect(accountProblem({ ...acc, email: "" })).toMatch(/بريد إلكتروني/);
    expect(accountProblem({ ...acc, password: "12345678" })).toMatch(/حرف ورقم/);
    expect(accountProblem({ ...acc, phone: "0101" })).toMatch(/11 رقم/);
    expect(accountProblem({ ...acc, phone: "٠١٠١٢٣٤٥٦٧٨" })).toBeNull();
    expect(accountToSend({ ...acc, phone: "+20 101 234 5678" })).toEqual({ email: "ahmed@gmail.com", password: "abc12345", phone: "01012345678" });
  });
  it("checks what each case needs", () => {
    expect(wizardProblem({ ...base, kind: "existing_employee" })).toBe("اختر الموظف");
    expect(wizardProblem({ ...base, kind: "existing_employee", employee_id: "e1" })).toBeNull();
    expect(wizardProblem(base)).toBeNull();
    expect(wizardProblem({ ...base, name: " " })).toMatch(/شاشة الشريك/);
    expect(wizardProblem({ ...base, start_date: "" })).toMatch(/بداية الشراكة/);
    expect(wizardProblem({ ...base, kind: "with_account", account: { ...acc, email: "x" } })).toMatch(/بريد إلكتروني/);
    expect(wizardProblem({ ...base, kind: "new_employee" })).toBeNull();
  });
  it("«يُحاسَب من» can be empty (= the start) or on / after the start, never before it", () => {
    expect(wizardProblem({ ...base, accounting_from: "2026-03-01" })).toBeNull();
    expect(wizardProblem({ ...base, accounting_from: "2026-01-01" })).toBeNull();
    expect(wizardProblem({ ...base, accounting_from: "2025-12-31" })).toMatch(/يسبق «يُحاسَب من» بداية الشراكة/);
  });
  it("«موظف وشريك جديد»: the fields wait while he is made on the employees page, then come back once", () => {
    const store = memory();
    saveDraft({ name: "محمد", start_date: "2026-01-01", accounting_from: "2026-03-01", notes: "ن" }, store);
    expect(takeDraft(store)).toEqual({ name: "محمد", start_date: "2026-01-01", accounting_from: "2026-03-01", notes: "ن" });
    expect(takeDraft(store)).toBeNull();
    expect(newEmployeeUrl(" محمد ")).toBe("/admin/employees?new=1&for_partner=1&name=%D9%85%D8%AD%D9%85%D8%AF");
    expect(backToPartnerUrl("e 1")).toBe("/admin/financial-position?tab=partners&partner_employee=e%201");
  });
});
