import { describe, expect, it } from "vitest";
import { treasuryCategoryLabel } from "@/lib/format";

// owner 2026-12-09 «كذا مرة اقلك كله بالعربي»: no category reaches the screen in English
const latin = /[A-Za-z]/;
// every code found in the live till (2026-12-09) and written by the migrations
const CODES = ["sales", "vessel_transfer", "prior_year_return", "payment_out", "transfer", "return", "transfer_fee", "advance",
  "customer_payment", "return_cancel", "purchase_return_cancel", "sales_refund", "payment_in_void", "payment_out_void", "fee_void",
  "payment_edit_reversal", "partner_cancel", "fee", "fee_edit", "contact_settlement", "customer_fee", "fixed_asset_purchase"];

describe("treasuryCategoryLabel", () => {
  it("every known code is Arabic", () => {
    for (const c of CODES) expect(treasuryCategoryLabel(c), c).not.toMatch(latin);
  });
  it("a branch transfer reads its direction", () => {
    expect(treasuryCategoryLabel("transfer", "income")).toBe("تحويل وارد من فرع");
    expect(treasuryCategoryLabel("transfer", "expense")).toBe("تحويل صادر إلى فرع");
    expect(treasuryCategoryLabel("transfer")).toBe("تحويل بين الفروع");
  });
  it("vessel transfer and prior-year return", () => {
    expect(treasuryCategoryLabel("vessel_transfer")).toBe("تحويل بين الأوعية");
    expect(treasuryCategoryLabel("prior_year_return")).toBe("مرتجع فاتورة قبل 2026");
  });
  it("an unknown code never shows in English", () => {
    expect(treasuryCategoryLabel("some_new_code")).toBe("حركة أخرى");
    expect(treasuryCategoryLabel("x")).toBe("حركة أخرى");
  });
  it("a name the company typed stays as written", () => {
    expect(treasuryCategoryLabel("4- PayMob")).toBe("4- PayMob");
    expect(treasuryCategoryLabel("إلغاء سند")).toBe("إلغاء سند");
  });
  it("empty → dash", () => {
    expect(treasuryCategoryLabel(null)).toBe("—");
    expect(treasuryCategoryLabel("")).toBe("—");
  });
});
