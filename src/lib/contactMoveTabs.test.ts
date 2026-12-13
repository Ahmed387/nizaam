import { describe, expect, it } from "vitest";
import { isMoveTab, moveAmount, moveSummary, moveTabOf } from "./contactMoveTabs";

const l = (line_no: number, src_table: string | null, debit: number, credit: number) => ({ line_no, src_table, debit, credit });

describe("contact file tabs (owner 2026-12-13)", () => {
  it("puts each line in the tab of its document", () => {
    expect(moveTabOf(l(1, "vouchers", 0, 12000))).toBe("receipts"); // RV-7947 استرداد من المورد
    expect(moveTabOf(l(2, "vouchers", 10000, 0))).toBe("payments"); // PV-9561 سداد للمورد
    expect(moveTabOf(l(3, "invoices", 5000, 0))).toBe("sales");
    expect(moveTabOf(l(4, "shipments", 0, 10400))).toBe("purchases");
    expect(moveTabOf(l(5, "returns", 0, 19600))).toBe("sale_returns");
    expect(moveTabOf(l(6, "purchase_returns", 8150, 0))).toBe("purchase_returns");
    expect(moveTabOf(l(7, "contacts", 0, 2097981.55))).toBe("other"); // رصيد أول المدة
    expect(moveTabOf(l(8, "payment_transactions", 60600, 0))).toBe("other");
    expect(moveTabOf(l(9, null, 0, 0))).toBe("other");
  });
  it("counts and totals per tab, the period's opening line is not a movement", () => {
    const s = moveSummary([l(0, null, 0, 0), l(1, "vouchers", 0, 12000), l(2, "vouchers", 10000, 0), l(3, "vouchers", 4000, 0), l(4, "shipments", 0, 10400.5)]);
    expect(s.all).toEqual({ count: 4, amount: 36400.5 });
    expect(s.receipts).toEqual({ count: 1, amount: 12000 });
    expect(s.payments).toEqual({ count: 2, amount: 14000 });
    expect(s.purchases).toEqual({ count: 1, amount: 10400.5 });
    expect(s.sales).toEqual({ count: 0, amount: 0 });
    expect(s.last?.line_no).toBe(4);
  });
  it("amount and tab names", () => {
    expect(moveAmount(l(1, "vouchers", 0, 12000))).toBe(12000);
    expect(moveAmount(l(1, "vouchers", 300, 0))).toBe(300);
    expect(isMoveTab("purchases")).toBe(true);
    expect(isMoveTab("plans")).toBe(false);
    expect(isMoveTab(null)).toBe(false);
  });
});
