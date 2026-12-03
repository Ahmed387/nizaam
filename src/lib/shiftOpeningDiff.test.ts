import { describe, it, expect } from "vitest";
import { openingDiff, hasDiff, diffWord, remainingAfter, settleChoices, reasonLabel, settleText } from "./shiftOpeningDiff";

describe("فرق عهدة الوردية (0316)", () => {
  it("counted 4,700 against 5,000 is a shortage of 300", () => {
    expect(openingDiff(4700, 5000)).toBe(-300);
    expect(hasDiff(-300)).toBe(true);
    expect(diffWord(-300)).toBe("عجز");
    expect(hasDiff(openingDiff(5000, 5000))).toBe(false);
  });
  it("a forgotten expense of 200 ticked leaves 100; a forgotten receipt works the other way", () => {
    expect(remainingAfter(4700, 5000, [{ type: "expense", amount: 200 }])).toBe(-100);
    expect(remainingAfter(5300, 5000, [{ type: "income", amount: 300 }])).toBe(0);
  });
  it("an overage only goes to the company; a shortage offers who handed over, who received, the company", () => {
    const people = { previous: { user_id: "a", name: "أحمد", employee_id: "e1" }, cashier: { user_id: "b", name: "محمد", employee_id: "e2" } };
    expect(settleChoices({ remaining: 50, ...people }).map((c) => c.target)).toEqual(["company"]);
    const s = settleChoices({ remaining: -100, ...people });
    expect(s.map((c) => c.target)).toEqual(["previous", "current", "company"]);
    expect(s[0].label).toContain("أحمد");
    expect(settleChoices({ remaining: -100, previous: null, cashier: people.cashier })[0].disabled).toBe(true);
  });
  it("labels", () => {
    expect(reasonLabel("unknown")).toBe("لا أعرف السبب");
    expect(settleText({ target: "previous", kind: "advance", employee_name: "أحمد", amount: 100, monthly: 50, side: "shortage" })).toContain("سلفة على أحمد");
    expect(settleText({ target: "company", amount: 50, side: "overage" })).toContain("إيراداً");
  });
});
