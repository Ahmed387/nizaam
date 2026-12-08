import { describe, expect, it } from "vitest";
import { isShared, moveDate, moveTime, numberPeriod, numberUsage, scopeLabel, type NumberMove } from "./sharedNumbers";
import { limitBind } from "@/components/treasury/AccountLimits";
import type { AccountUsage } from "./vesselAccounts";

// ا/محمود علاء 01032890092 (live 2026-12-08): سكة 11,335.50 + عبدالمنعم 3 + شلبى 7,000 = 18,338.50 in the whole number
const usage: AccountUsage = {
  id: "a", payment_method: "vodafone", holder_name: "ا/محمود علاء ضيف", account_number: "01032890092", is_active: true,
  daily_limit: 60000, monthly_limit: 200000, sent_today: 0, sent_month: 41904, balance: 18338.5,
};
const move = (o: Partial<NumberMove> = {}): NumberMove => ({
  id: "a", scope_branch_id: null, scope_branch_name: null, last_branch_id: "s", last_branch_name: "معرض سكة  تلة",
  last_date: "2026-12-08", last_at: "2026-12-08T17:41:00Z", last_amount: 2500, last_user: "ا/محمد طه",
  period_in: 193299.98, period_out: 174953.98, period_fee: 7.5, fee_count: 2, ...o,
});

describe("shared / dedicated numbers (0339)", () => {
  it("a number with no branch is shared, one with a branch is dedicated", () => {
    expect(isShared(move())).toBe(true);
    expect(isShared(move({ scope_branch_id: "b", scope_branch_name: "مكتب ومخزن شلبى" }))).toBe(false);
    expect(scopeLabel(move())).toBe("مشترك");
    expect(scopeLabel(move({ scope_branch_id: "b", scope_branch_name: " مكتب ومخزن شلبى " }))).toBe("مخصص لـ مكتب ومخزن شلبى");
    expect(isShared(undefined)).toBe(true); // a database without 0339: everything counts as shared
  });

  it("a shared number's «المتاح» is the whole number, even when the setting says «نصيب الفرع»", () => {
    // شلبى's share is 7,000; the whole wallet 18,338.50 — شلبى may send the whole wallet
    expect(limitBind(numberUsage(usage, "branch", 7000, true)!).left).toBe(18338.5);
    expect(limitBind(numberUsage(usage, "company", 7000, true)!).left).toBe(18338.5);
  });

  it("a dedicated number keeps the setting as before", () => {
    expect(limitBind(numberUsage(usage, "branch", 7000, false)!).left).toBe(7000);
    expect(limitBind(numberUsage(usage, "company", 7000, false)!).left).toBe(18338.5);
  });

  it("«الحد فقط» ignores the balance for both", () => {
    expect(limitBind(numberUsage(usage, "limit", 7000, true)!).left).toBe(60000);
    expect(limitBind(numberUsage(usage, "limit", 7000, false)!).left).toBe(60000);
  });

  it("a shared number whose whole balance is below zero can send nothing", () => {
    // د/نور 01066565891: −43,228 in the whole number (money came in with no number)
    const b = limitBind(numberUsage({ ...usage, balance: -43228 }, "branch", -38090, true)!);
    expect(b.left).toBe(0);
    expect(b.by).toBe("balance");
  });

  it("the last movement's day and time are Cairo's", () => {
    expect(moveDate(move())).toBe("08/12/2026");
    expect(moveTime(move())).toBe("7:41 م");
    expect(moveTime(move({ last_at: "2026-12-07T10:15:00Z" }))).toBe("12:15 م");
    expect(moveTime(move({ last_at: "2026-12-07T22:05:00Z" }))).toBe("12:05 ص");
    expect(moveDate(move({ last_at: "2026-12-07T22:05:00Z" }))).toBe("08/12/2026");
    expect(moveDate(move({ last_at: null, last_date: "2026-12-06" }))).toBe("06/12/2026");
    expect(moveDate(null)).toBe("—");
    expect(moveTime(move({ last_at: null }))).toBe("—");
  });

  it("a shared number shows the period of every branch, a dedicated one its branch's own", () => {
    const own = { income: 7000, expense: 0, fee: 0, feeCount: 0 };
    expect(numberPeriod(move(), true, own)).toEqual({ income: 193299.98, expense: 174953.98, fee: 7.5, feeCount: 2 });
    expect(numberPeriod(move(), false, own)).toBe(own);
    expect(numberPeriod(undefined, true, own)).toBe(own);
  });
});
