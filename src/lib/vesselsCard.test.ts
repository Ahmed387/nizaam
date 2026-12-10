import { describe, it, expect } from "vitest";
import { feeByMethod, vesselLines } from "./vesselsCard";

// عبدالمنعم on 2026-11-30 (live numbers): PayMob 52,000 (+604,304.06 / −552,304.06), انستاباي −50,176.23, محفظة 43,552.08
const channels = ["cash", "vodafone", "instapay", "bank", "paymob", "safe", "old_drawer"].map((m) => ({ method: m, label: `حركة ${m}` }));
const acc = (m: string, b: number, holder: string | null = "x") => ({ payment_method: m, vessel_account_id: holder ? `${m}-${holder}` : null, holder_name: holder, account_number: null, is_active: true, balance: b, movements: 1 });
const base = {
  channels,
  period: new Map([["paymob", { income: 604304.06, expense: 552304.06, net: 52000 }]]),
  accounts: [acc("paymob", 0, "A&N"), acc("paymob", 52000, null), acc("instapay", 0, "احمد"), acc("instapay", -50176.23, null),
    acc("vodafone", -30000, "a"), acc("vodafone", 200, "b"), acc("vodafone", 73352.08, null), acc("bank", 0, "A&N")],
  cashBalance: 56678.9,
  walletBalances: { cash_balance: 56678.9, vodafone_balance: 43552.08, instapay_balance: -50176.23, bank_balance: 0 },
  fees: new Map(),
};

describe("one «الأوعية» card", () => {
  it("balance per vessel = its accounts (cash from the wallets), and the zero vessels are hidden", () => {
    const { shown, hidden } = vesselLines(base);
    expect(shown.map((v) => [v.method, v.balance])).toEqual([["cash", 56678.9], ["vodafone", 43552.08], ["instapay", -50176.23], ["paymob", 52000]]);
    expect(hidden).toBe(3); // bank, safe, old drawer: all 0
    expect(shown.find((v) => v.method === "paymob")).toMatchObject({ income: 604304.06, expense: 552304.06, net: 52000 });
  });
  it("a hidden vessel shows by itself once one number is not 0 (a movement or a fee)", () => {
    const withMove = vesselLines({ ...base, period: new Map([...base.period, ["old_drawer", { income: 500, expense: 0, net: 500 }]]) });
    expect(withMove.shown.some((v) => v.method === "old_drawer")).toBe(true);
    const withFee = vesselLines({ ...base, fees: feeByMethod([{ payment_method: "bank", amount: 15, type: "expense" }]) });
    expect(withFee.shown.find((v) => v.method === "bank")).toMatchObject({ fee: 15, feeCount: 1 });
  });
  it("«إظهار باقي الأوعية» shows every vessel, also the empty ones; the button counts every other vessel", () => {
    const all = vesselLines({ ...base, showAll: true });
    expect(all.shown.map((v) => v.method)).toEqual(["cash", "vodafone", "instapay", "bank", "paymob", "safe", "old_drawer"]);
    expect(all.hidden).toBe(0);
    expect(all.total).toEqual(vesselLines(base).total); // empty vessels add nothing
    // a branch with only cash money still gets the button (6 other vessels)
    const onlyCash = vesselLines({ ...base, period: new Map(), accounts: [], walletBalances: {} });
    expect(onlyCash.shown.map((v) => v.method)).toEqual(["cash"]);
    expect(onlyCash.others).toBe(6);
  });
  it("totals add the shown rows; a fee reversal counts back", () => {
    expect(vesselLines(base).total).toEqual({ balance: 102054.75, income: 604304.06, expense: 552304.06, net: 52000, fee: 0 });
    expect(feeByMethod([{ payment_method: "vodafone", amount: 10, type: "expense" }, { payment_method: "vodafone", amount: 10, type: "income" }]).get("vodafone"))
      .toEqual({ total: 0, count: 0 });
  });
  it("0363: a shared wallet shows its WHOLE balance with the branch's own part (عبدالمنعم: 0 in its books, 14,395.25 in the wallet)", () => {
    const { shown } = vesselLines({ ...base, shared: { vodafone: { whole: 14395.25, branchPart: 0 } } });
    expect(shown.find((v) => v.method === "vodafone")).toMatchObject({ balance: 14395.25, shared: true, branchPart: 0 });
    expect(shown.find((v) => v.method === "cash")).not.toHaveProperty("shared");
  });
});
