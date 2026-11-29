import { describe, it, expect } from "vitest";
import { accountProblem, accountToSend, wizardProblem, WIZARD_CASES, type WizardInput } from "./partnerWizard";

const acc = { email: "Ahmed@Gmail.com", password: "abc12345", phone: "" };
const base: WizardInput = { kind: "no_account", name: "الحاج ناصر", employee_id: null, job_title: "", branch_id: "", role: "", account: acc };

describe("«شريك جديد» wizard (owner 2026-11-29)", () => {
  it("has the four cases", () => {
    expect(WIZARD_CASES.map((c) => c.key)).toEqual(["existing_employee", "new_employee", "with_account", "no_account"]);
  });
  it("one account form: email required, strong password, mobile optional", () => {
    expect(accountProblem(acc)).toBeNull();
    expect(accountProblem({ ...acc, email: "" })).toMatch(/إيميل/);
    expect(accountProblem({ ...acc, password: "12345678" })).toMatch(/حرف ورقم/);
    expect(accountProblem({ ...acc, phone: "0101" })).toMatch(/11 رقم/);
    expect(accountProblem({ ...acc, phone: "٠١٠١٢٣٤٥٦٧٨" })).toBeNull();
    expect(accountToSend({ ...acc, phone: "+20 101 234 5678" })).toEqual({ email: "ahmed@gmail.com", password: "abc12345", phone: "01012345678" });
  });
  it("checks what each case needs", () => {
    expect(wizardProblem({ ...base, kind: "existing_employee" })).toBe("اختار الموظف");
    expect(wizardProblem({ ...base, kind: "existing_employee", employee_id: "e1" })).toBeNull();
    expect(wizardProblem(base)).toBeNull();
    expect(wizardProblem({ ...base, name: " " })).toBe("اكتب الاسم");
    expect(wizardProblem({ ...base, kind: "with_account", account: { ...acc, email: "x" } })).toMatch(/إيميل/);
    expect(wizardProblem({ ...base, kind: "new_employee" })).toBe("اكتب الوظيفة");
    expect(wizardProblem({ ...base, kind: "new_employee", job_title: "مدير", branch_id: "b", role: "cashier" })).toBeNull();
  });
});
