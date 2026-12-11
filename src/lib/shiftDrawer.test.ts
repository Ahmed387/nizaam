import { describe, expect, it } from "vitest";
import { answerText, countProblem, ledgerLines, ledgerTotals, pendingTitle, type LedgerRow } from "./shiftDrawer";

const fmt = (n: number) => `${n.toLocaleString("en-US")} ج.م`;
const row = (p: Partial<LedgerRow>): LedgerRow => ({ id: "x", at: "2026-12-10T10:00:00Z", type: "income", amount: 0, category: null, description: null, doc: null, by: null, counted: true, ...p });

describe("shift cash ledger", () => {
  it("a row outside the drawer does not move the running balance", () => {
    const lines = ledgerLines(100, [
      row({ type: "income", amount: 1000 }),
      row({ type: "expense", amount: 50, counted: false }),
      row({ type: "expense", amount: 300 }),
    ]);
    expect(lines.map((l) => l.balance)).toEqual([1100, 1100, 800]);
  });
  it("totals keep the outside rows apart", () => {
    const t = ledgerTotals([row({ type: "income", amount: 1000 }), row({ type: "expense", amount: 300 }), row({ type: "expense", amount: 50, counted: false })]);
    expect(t).toEqual({ in: 1000, out: 300, outside: -50, outsideCount: 1 });
  });
});

describe("count", () => {
  it("is never empty and never negative", () => {
    expect(countProblem("")).toMatch(/اكتب/);
    expect(countProblem("-380")).toMatch(/سالب/);
    expect(countProblem("0")).toBeNull();
    expect(countProblem("4890")).toBeNull();
  });
});

describe("pending / answered", () => {
  it("says what it is and who answered", () => {
    expect(pendingTitle({ kind: "money_out", at: "", amount: 20000, other: "سكة تلة" }, fmt)).toBe("تحويل فلوس لفرع سكة تلة — 20,000 ج.م");
    expect(answerText({ kind: "money_out", at: "", result: "rejected", who: "احمد ناصر", note: "الحساب غير صحيح" }, fmt)).toBe("رُفض (احمد ناصر) — السبب: الحساب غير صحيح");
    expect(answerText({ kind: "money_out", at: "", result: "partial", received: 15000, returned: 5000, who: "محمد" }, fmt)).toBe("استُلم جزء (محمد): 15,000 ج.م — رجع للدرج 5,000 ج.م");
    expect(answerText({ kind: "request", at: "", result: "accepted", who: "احمد ناصر" }, fmt)).toBe("تمت الموافقة (احمد ناصر)");
  });
});
