import { describe, it, expect } from "vitest";
import { splitStatement, rowVoucherNumber, type NsRow } from "./numberStatementTabs";

const row = (id: string, type: "income" | "expense", amount: number, bal: number, vn: string | null, extra: Partial<NsRow> = {}): NsRow => ({
  id, transaction_date: "2026-12-16", created_at: "", branch_name: "ف", type, category: "تحصيل", amount, is_fee: false,
  description: null, reference_number: null, other_account: null, voucher_number: vn, balance_after: bal, ...extra,
});

describe("«كشف حركة الرقم» النشطة / الملغاة (owner 2026-12-17)", () => {
  // the owner's screenshot: RV-8095 +10000, RV-8100 +9900, RV-8056 +10000 then edited (cancel + reversal, fee PV-9816 cancelled too)
  const rows: NsRow[] = [
    row("a", "income", 10000, 19908.95, "RV-8095"),
    row("b", "income", 9900, 9908.95, "RV-8100"),
    row("c", "income", 10000, 8.95, "RV-8056"),
    row("d", "expense", 10000, -9991.05, null, { category: "إلغاء سند", reference_number: "RV-8056" }),
    row("e", "expense", 100, 8.95, "PV-9816", { is_fee: true }),
    row("f", "income", 100, 108.95, null, { category: "إلغاء سند", reference_number: "PV-9816" }),
    row("g", "income", 10000, 10108.95, "RV-8199"),
  ];
  // re-chain the given rows into a real sequence starting from opening 8.95
  let run = 8.95;
  rows.forEach((r) => { run = Math.round((run + (r.type === "income" ? 1 : -1) * r.amount) * 100) / 100; r.balance_after = run; });
  const s = splitStatement(rows, new Set(["RV-8056", "PV-9816"]));

  it("active hides the cancelled vouchers and their reversals and re-chains the balance", () => {
    expect(s.active.map((r) => r.id)).toEqual(["a", "b", "g"]);
    expect(s.active.map((r) => r.balance_after)).toEqual([10008.95, 19908.95, 29908.95]);
    expect(s.activeChain).toEqual({ opening: 8.95, inSum: 29900, outSum: 0, closing: 29908.95 });
    expect(s.activeChain.closing).toBe(rows[rows.length - 1].balance_after);
  });
  it("cancelled lists each voucher followed by its reversal, netting to zero", () => {
    expect(s.cancelled.map((r) => r.id)).toEqual(["c", "d", "e", "f"]);
    expect(s.cancelledSums).toEqual({ inSum: 10100, outSum: 10100 });
  });
  it("a reversal opens the cancelled original", () => {
    expect(rowVoucherNumber(rows[3])).toBe("RV-8056");
    expect(rowVoucherNumber(rows[0])).toBe("RV-8095");
  });
});
