import { describe, it, expect } from "vitest";
import { partnerMoveReceiptHtml } from "./partnerMovePrint";

const base = {
  id: "m1", type: "capital_withdrawal", amount: 1960000, date: "2026-01-01", created_at: "2026-01-01T10:00:00Z",
  description: "سحب قبل السيستم — لشراء الشقة", branch_id: null, method: null, void: false, cancel_reason: null,
  distribution_id: null, treasury_id: null, editable: true, cancellable: true, existing: true,
} as any;

describe("إيصال حركة شريك", () => {
  it("has the partner, the movement, a signed amount and a real table", () => {
    const h = partnerMoveReceiptHtml(base, "الحاج ناصر ايوب", "—");
    expect(h).toContain("الحاج ناصر ايوب");
    expect(h).toContain("سحب قبل السيستم");
    expect(h).toMatch(/−1,960,000/);
    expect(h).toContain("<table>");
    expect(h).toContain("شغال");
  });
  it("escapes text and shows a cancelled movement as cancelled", () => {
    const h = partnerMoveReceiptHtml({ ...base, description: "<b>x</b>", void: true, cancel_reason: "غلط", cancelled_by: "احمد ناصر" }, "ش", "—");
    expect(h).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(h).toMatch(/ملغية/);
  });
});
