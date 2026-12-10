import { describe, it, expect, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { spendMapOf, spendMapFromWallets, spendableOf, spendNumbers, spendTotal, sharedNote } from "./spendable";

// عبدالمنعم on 2026-12-10: its own vodafone part 0, the shared wallet 14,395.25
const rows = [
  { payment_method: "cash", shared: false, spendable: "5220.00", branch_part: "5220.00" },
  { payment_method: "vodafone", shared: true, spendable: "14395.25", branch_part: "0.00" },
  { payment_method: "bank", shared: true, spendable: "3410.45", branch_part: "1570.00" },
];

describe("shared wallet = one balance for every branch (0363)", () => {
  it("a shared vessel offers the whole wallet, not the branch part", () => {
    const m = spendMapOf(rows);
    expect(spendableOf(m, "vodafone")).toBe(14395.25);
    expect(m.vodafone.branchPart).toBe(0);
    expect(spendableOf(m, "cash")).toBe(5220);
  });
  it("3,000 from عبدالمنعم fits (it was refused with «الوعاء فيه 0»)", () => {
    const m = spendMapOf(rows);
    expect(3000 <= (spendableOf(m, "vodafone") ?? 0)).toBe(true);
  });
  it("unknown map → null, unknown method → 0", () => {
    expect(spendableOf(null, "vodafone")).toBeNull();
    expect(spendableOf(spendMapOf(rows), "paymob")).toBe(0);
  });
  it("numbers and total", () => {
    const m = spendMapOf(rows);
    expect(spendNumbers(m)).toEqual({ cash: 5220, vodafone: 14395.25, bank: 3410.45 });
    expect(spendTotal(m)).toBe(23025.7);
  });
  it("the note names a shared wallet only", () => {
    const m = spendMapOf(rows);
    expect(sharedNote(m, "vodafone")).toContain("مشتركة");
    expect(sharedNote(m, "cash")).toBe("");
  });
  it("without 0363 the branch's own balances are used (total = the methods)", () => {
    const m = spendMapFromWallets({ total_balance: 500000, cash_balance: 480000, vodafone_balance: 20000 });
    expect(m.vodafone).toEqual({ shared: false, spendable: 20000, branchPart: 20000 });
    expect(spendTotal(m)).toBe(500000);
  });
});
