import { describe, it, expect } from "vitest";
import { emptyHireForm, hirePayload, hireProblem } from "./partnerHire";

const base = emptyHireForm("2026-11-30");

describe("توظيف الشريك (hire_partner)", () => {
  it("a new job needs title, branch, role and date", () => {
    expect(hireProblem(base)).toBe("اكتب المسمى الوظيفي");
    expect(hireProblem({ ...base, job_title: "مشرف" })).toBe("اختار الفرع");
    expect(hireProblem({ ...base, job_title: "مشرف", branch_id: "b1", role: "admin" })).toBe("اختار الدور");
    expect(hireProblem({ ...base, job_title: "مشرف", branch_id: "b1", salary: "-1" })).toMatch(/موجب/);
    expect(hireProblem({ ...base, job_title: "مشرف", branch_id: "b1", salary: "5000" })).toBeNull();
  });
  it("an existing employee needs only the employee", () => {
    expect(hireProblem({ ...base, mode: "existing" })).toBe("اختار الموظف");
    expect(hireProblem({ ...base, mode: "existing", employee_id: "e1" })).toBeNull();
  });
  it("sends only what the server reads for each way", () => {
    expect(hirePayload({ ...base, mode: "existing", employee_id: "e1", salary: "" })).toEqual({ employee_id: "e1", salary: 0 });
    expect(hirePayload({ ...base, job_title: " مشرف ", branch_id: "b1", role: "supervisor", salary: "5000" }))
      .toEqual({ job_title: "مشرف", branch_id: "b1", role: "supervisor", salary: 5000, hire_date: "2026-11-30" });
  });
});
