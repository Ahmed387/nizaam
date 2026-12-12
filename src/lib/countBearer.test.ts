import { describe, expect, it } from "vitest";
import { bearerProblem, bearerText, bearersFor } from "./countBearer";

describe("«على مَن يقع الفرق؟»", () => {
  it("an employee choice needs the employee, the way and the instalment", () => {
    expect(bearerProblem({ bearer: "year" })).toBeNull();
    expect(bearerProblem({ bearer: "employee" })).toBe("اختر الموظف الذي يتحمل العجز");
    expect(bearerProblem({ bearer: "employee", employeeId: "e" })).toBe("اختر: سلفة بأقساط أو جزاء مرة واحدة");
    expect(bearerProblem({ bearer: "employee", employeeId: "e", mode: "advance" })).toBe("اكتب القسط الشهري");
    expect(bearerProblem({ bearer: "employee", employeeId: "e", mode: "penalty" })).toBeNull();
  });
  it("says it in one line", () => {
    expect(bearerText({ bearer: "prior" })).toBe("أرباح السنوات السابقة");
    expect(bearerText({ bearer: "employee", employeeName: "أمين المخزن", mode: "advance", monthly: 1000 }, 4500)).toBe("أمين المخزن — سلفة بقسط 1,000 شهريًا (5 أشهر)");
    expect(bearerText({ bearer: "employee", employeeName: "أمين المخزن", mode: "penalty" })).toBe("أمين المخزن — جزاء مرة واحدة من مرتب الشهر");
  });
  it("a surplus is never an employee's", () => {
    expect(bearersFor(false)).toEqual(["year", "prior"]);
    expect(bearersFor(true)).toContain("employee");
  });
});
