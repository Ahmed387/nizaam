import { describe, it, expect } from "vitest";
import { CONTACT_OPENING_KEY, openingChanged, openingEffect, openingFormOf, openingProblem, openingValueOf } from "./contactOpening";
import { checkPermission, isOwnerOnlyKey } from "./roles";

const fmt = (n: number) => n.toLocaleString("en-US");

describe("الرصيد الافتتاحي لحساب واحد (0307)", () => {
  it("reads a stored balance into amount + side and back", () => {
    expect(openingFormOf(9500)).toEqual({ amount: "9500", side: "debit" });
    expect(openingFormOf(-4050)).toEqual({ amount: "4050", side: "credit" });
    expect(openingFormOf(0)).toEqual({ amount: "", side: "debit" });
    expect(openingValueOf({ amount: "4050", side: "credit" })).toBe(-4050);
    expect(openingValueOf({ amount: "١٠,٠٠٠", side: "debit" })).toBe(10000);
    expect(openingValueOf({ amount: "", side: "credit" })).toBe(0);
  });
  it("only a real change is sent, and the line says the difference", () => {
    expect(openingChanged({ amount: "9500", side: "debit" }, 9500)).toBe(false);
    expect(openingChanged({ amount: "9500", side: "credit" }, 9500)).toBe(true);
    expect(openingEffect({ amount: "10000", side: "debit" }, 9500, fmt)).toBe("9,500 مدين (لنا لديه) ← 10,000 مدين (لنا لديه) — سيتم تسجيل الفرق فقط: 500");
    expect(openingEffect({ amount: "300", side: "credit" }, 10000, fmt)).toMatch(/300 دائن \(علينا له\) — سيتم تسجيل الفرق فقط: 10,300$/);
    expect(openingEffect({ amount: "2000", side: "credit" }, 0, fmt)).toMatch(/^صفر ←/);
    expect(openingEffect({ amount: "9500", side: "debit" }, 9500, fmt)).toBeNull();
  });
  it("refuses text and minus signs", () => {
    expect(openingProblem({ amount: "abc", side: "debit" })).toMatch(/رقم/);
    expect(openingProblem({ amount: "-5", side: "debit" })).toMatch(/سالب/);
    expect(openingProblem({ amount: "", side: "debit" })).toBeNull();
  });
  it("only the owner has it until he opens it for one employee", () => {
    expect(isOwnerOnlyKey(CONTACT_OPENING_KEY)).toBe(true);
    expect(checkPermission(["owner"], {}, CONTACT_OPENING_KEY)).toBe(true);
    expect(checkPermission(["admin"], {}, CONTACT_OPENING_KEY)).toBe(false);
    expect(checkPermission(["branch_manager"], { branch_manager: { [CONTACT_OPENING_KEY]: true } }, CONTACT_OPENING_KEY)).toBe(false);
    expect(checkPermission(["branch_manager"], {}, CONTACT_OPENING_KEY, { [CONTACT_OPENING_KEY]: true })).toBe(true);
  });
});
