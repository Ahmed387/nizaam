import { describe, expect, it } from "vitest";
import { summaryLines, type ShiftDaySummary } from "./shiftDaySummary";

const base: ShiftDaySummary = {
  shift_id: "s", status: "open", branch_id: "b1", branch: "عبدالمنعم", cashier: "محمد طه", opened_at: "2026-12-09T07:05:00Z", until: "2026-12-09T17:00:00Z",
  opening_cash: 5000, expected_cash: 66200, sales: { count: 12, total: 85400 }, sales_cancelled: 0, returns: { count: 1, total: 3000 },
  receipts: { count: 3, total: 15000 }, payments: { count: 2, total: 1200 }, money: [],
  transfers_sent: { count: 1, total: 10000 }, transfers_received: { count: 0, total: 0 }, stock_sent: { count: 0, pieces: 0 }, stock_received: { count: 1, pieces: 3 },
};

describe("shift day summary lines", () => {
  it("lists only what happened, each with its link", () => {
    const l = summaryLines(base, String);
    expect(l.map((x) => x.key)).toEqual(["sales", "returns", "receipts", "payments", "transfers_sent", "stock_received"]);
    expect(l[0]).toMatchObject({ label: "المبيعات", detail: "12 فاتورة", amount: 85400, link: "/branch/b1/invoices" });
    expect(l.find((x) => x.key === "stock_received")?.detail).toBe("1 نقل — 3 قطعة");
  });
  it("a quiet shift has no lines", () => {
    const quiet = { ...base, sales: { count: 0, total: 0 }, returns: { count: 0, total: 0 }, receipts: { count: 0, total: 0 }, payments: { count: 0, total: 0 },
      transfers_sent: { count: 0, total: 0 }, stock_received: { count: 0, pieces: 0 } };
    expect(summaryLines(quiet, String)).toEqual([]);
  });
});
