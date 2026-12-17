// «أي تعديل يفتح الشاشة الأصلية … وأي بيانات فيها تظهر» (owner 2026-12-12): the payment edit is the payment window filled
// with EVERY saved field — a field left empty here is a field the edit would silently wipe.
import { describe, expect, it } from "vitest";
import { lineFromSaved, paymentEditChanges } from "./MultiMethodPaymentDialog";

const saved = {
  id: "p1", payment_method: "instapay", amount: 1500, fee_amount: 10, fee_on_customer: true, reference_number: "REF-9",
  transfer_from_account: "01011111111", transfer_to_account: "01022222222", received_by_name: "أحمد",
};

describe("payment edit opens filled", () => {
  it("every saved field is in the window's line", () => {
    const l = lineFromSaved(saved);
    // 0394: the line holds what moved in the vessel — 1,500 booked + 10 on the customer = 1,510 arrived
    expect(l).toMatchObject({ method: "instapay", amount: 1510, fee_amount: 10, fee_on_customer: true, reference_number: "REF-9",
      transfer_from_account: "01011111111", transfer_to_account: "01022222222", fee_mode: "other_fixed", fee_value: "10" });
  });
  it("nothing changed → no «قبل ← بعد» line", () => {
    expect(paymentEditChanges(saved, lineFromSaved(saved), "أحمد")).toEqual([]);
  });
  it("a change shows its line", () => {
    const l = { ...lineFromSaved(saved), amount: 1200, method: "cash", fee_amount: 0, fee_mode: undefined };
    const lines = paymentEditChanges(saved, l, "سعيد");
    expect(lines.some((x) => x.startsWith("المبلغ: 1,500 ج.م ← 1,200 ج.م"))).toBe(true);
    expect(lines.some((x) => x.startsWith("طريقة الدفع:"))).toBe(true);
    expect(lines).toContain("اسم المستلم: أحمد ← سعيد");
  });
  it("a cash payment with no fee opens with no fee", () => {
    const l = lineFromSaved({ payment_method: "cash", amount: 300 });
    expect(l.fee_mode).toBeUndefined();
    expect(l.fee_amount).toBe(0);
  });
});
