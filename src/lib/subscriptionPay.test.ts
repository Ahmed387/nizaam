import { describe, expect, it } from "vitest";
import { activationProblem, fullPrice, nextStart, periodOf, renewalMessage } from "./subscriptionPay";

const basic = { monthly_price: 990, yearly_price: 9900, monthly_discount_pct: 0, yearly_discount_pct: 0 };
const ok = { planId: "p", cycle: "monthly" as const, amount: "990", method: "vodafone" as const, toAccount: "01066565891", paidDay: "2026-12-05", paidTime: "14:00" };

describe("subscription by payment", () => {
  it("the price is the plan's full price for the cycle (after its own discount)", () => {
    expect(fullPrice(basic, "monthly")).toBe(990);
    expect(fullPrice(basic, "yearly")).toBe(9900);
    expect(fullPrice({ ...basic, yearly_discount_pct: 10 }, "yearly")).toBe(8910);
  });
  it("only the full price, a method and the number it was sent to activate", () => {
    expect(activationProblem(ok, 990, "2026-12-05", "15:00")).toBeNull();
    expect(activationProblem({ ...ok, amount: "900" }, 990, "2026-12-05", "15:00")).toMatch("سعر الباقة كاملاً");
    expect(activationProblem({ ...ok, method: "" }, 990, "2026-12-05", "15:00")).toMatch("طريقة الدفع");
    expect(activationProblem({ ...ok, toAccount: " " }, 990, "2026-12-05", "15:00")).toMatch("تم التحويل عليه");
    expect(activationProblem({ ...ok, method: "cash", toAccount: "" }, 990, "2026-12-05", "15:00")).toBeNull();
    expect(activationProblem({ ...ok, paidTime: "16:00" }, 990, "2026-12-05", "15:00")).toMatch("لم يأتِ");
  });
  it("a renewal starts the day after the running paid period, else today", () => {
    expect(nextStart({ ends_on: "2027-01-04", paid: true, unlimited: false }, "2026-12-05")).toBe("2027-01-05");
    expect(nextStart({ ends_on: "2026-12-01", paid: true, unlimited: false }, "2026-12-05")).toBe("2026-12-05");
    expect(nextStart({ ends_on: "2027-01-04", paid: false, unlimited: false }, "2026-12-05")).toBe("2026-12-05");
    expect(nextStart(null, "2026-12-05")).toBe("2026-12-05");
    expect(periodOf("2026-12-05", "monthly")).toEqual({ start: "2026-12-05", end: "2027-01-04" });
    expect(periodOf("2026-12-05", "yearly").end).toBe("2027-12-04");
  });
  it("the company owner's message: from 5 days before, through the grace, and when over", () => {
    expect(renewalMessage({ status: "active", days_left: 9, plan: "أساسي" })).toBeNull();
    expect(renewalMessage({ status: "ending", days_left: 5, plan: "أساسي", ends_on: "2026-12-10" })?.title).toBe("اشتراكك ينتهي بعد 5 أيام");
    expect(renewalMessage({ status: "ending", days_left: 0, plan: "أساسي" })?.title).toBe("اشتراكك ينتهي اليوم");
    expect(renewalMessage({ status: "grace", days_left: -2, plan: "أساسي", grace_days: 7 })?.text).toMatch("5 أيام سماح");
    expect(renewalMessage({ status: "expired", days_left: -9 })?.tone).toBe("bad");
    expect(renewalMessage({ status: "ending", days_left: 3, unlimited: true })).toBeNull();
  });
});
