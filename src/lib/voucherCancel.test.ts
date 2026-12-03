import { describe, it, expect } from "vitest";
import { cancelEffectLines, dropCancelledPairs, CANCEL_CATEGORY } from "./voucherCancel";

describe("cancelEffectLines — what the owner reads before «تأكيد الإلغاء» (2026-12-03)", () => {
  it("a receipt to a number: its balance goes back", () => {
    const lines = cancelEffectLines({ voucher_number: "RV-1", type: "receipt", amount: 500, payment_method: "instapay", account: {
      holder: "احمد ناصر", number: "01018232539", balance_before: 500, balance_after: 0, is_send: false,
      sent_today_before: 0, sent_today_after: 0, sent_month_before: 0, sent_month_after: 0 } });
    expect(lines).toEqual([{ label: "رصيد الرقم احمد ناصر (01018232539)", before: 500, after: 0 }]);
  });

  it("a send: the number's balance and what was sent today / this month come back", () => {
    const lines = cancelEffectLines({ voucher_number: "PV-1", type: "payment", amount: 300, payment_method: "instapay", account: {
      holder: "احمد ناصر", number: "01018232539", balance_before: 700, balance_after: 1000, is_send: true, daily_limit: 120000, monthly_limit: 400000,
      sent_today_before: 10300, sent_today_after: 10000, sent_month_before: 10300, sent_month_after: 10000 } });
    expect(lines.map((l) => l.label)).toEqual([
      "رصيد الرقم احمد ناصر (01018232539)",
      "المُرسل اليوم (الحد اليومي 120,000)",
      "المُرسل هذا الشهر (الحد الشهري 400,000)",
    ]);
    expect(lines[1]).toMatchObject({ before: 10300, after: 10000 });
  });

  it("a cash voucher has no number lines", () => {
    expect(cancelEffectLines({ voucher_number: "PV-2", type: "payment", amount: 50, payment_method: "cash", account: null })).toEqual([]);
  });
});

describe("dropCancelledPairs — a cancelled voucher and its reversal leave «دخل / خرج» (2026-12-03)", () => {
  const rows = [
    { id: "t1", type: "income", amount: 9999.96, category: "تحصيل", reference_id: null },
    { id: "t2", type: "expense", amount: 9999.96, category: CANCEL_CATEGORY, reference_id: "v1" },
    { id: "t3", type: "income", amount: 10000, category: "تحصيل", reference_id: null },
    { id: "t4", type: "expense", amount: 10000, category: "مدفوعات", reference_id: null },
  ];
  it("the pair goes (reversal → voucher → its till row), the rest stays", () => {
    expect(dropCancelledPairs(rows, { v1: "t1" }).map((r) => r.id)).toEqual(["t3", "t4"]);
  });
  it("a reversal pointing straight at the till row (no voucher) is paired too", () => {
    expect(dropCancelledPairs([{ ...rows[0] }, { ...rows[1], reference_id: "t1" }], {}).map((r) => r.id)).toEqual([]);
  });
  it("a reversal whose original is outside the rows stays (the net stays right)", () => {
    expect(dropCancelledPairs([rows[1], rows[2]], { v1: "t1" }).map((r) => r.id)).toEqual(["t2", "t3"]);
  });
});
