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
  it("a surplus may go to an employee or a partner too (0415)", () => {
    expect(bearersFor(false)).toEqual(["year", "prior", "employee", "partner"]);
    expect(bearersFor(true)).toEqual(["year", "prior", "employee", "partner"]);
    expect(bearerText({ bearer: "employee", employeeName: "أمين المخزن", mode: "penalty" }, 0, 10200)).toBe("أمين المخزن — الزيادة مكافأة تُصرف مع مرتب الشهر");
    expect(bearerText({ bearer: "partner", partnerName: "م/محمد", mode: "penalty" }, 0, 1990)).toBe("م/محمد — الزيادة تُضاف إلى أرباحه");
    expect(bearerText({ bearer: "employee", employeeName: "أمين المخزن", mode: "penalty" }, 500, 1000)).toBe("أمين المخزن — جزاء مرة واحدة من مرتب الشهر، والزيادة مكافأة مع مرتبه");
    expect(bearerText({ bearer: "year" }, 0, 1000)).toBe("أرباح وخسائر السنة");
  });
  it("a partner choice needs the partner and the way (0407)", () => {
    expect(bearerProblem({ bearer: "partner" })).toBe("اختر الشريك الذي يتحمل العجز");
    expect(bearerProblem({ bearer: "partner", partnerId: "p" })).toBe("اختر: سلفة تُخصم من أرباحه أو خصم مرة واحدة");
    expect(bearerProblem({ bearer: "partner", partnerId: "p", mode: "advance" })).toBeNull();
    expect(bearerText({ bearer: "partner", partnerName: "م/محمد", mode: "advance" })).toBe("م/محمد — سلفة تُخصم من أرباحه في التوزيع القادم");
    expect(bearerText({ bearer: "partner", partnerName: "م/محمد", mode: "penalty" })).toBe("م/محمد — خصم مرة واحدة من أرباحه");
  });
});
