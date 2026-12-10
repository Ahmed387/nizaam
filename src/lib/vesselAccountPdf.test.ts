import { describe, it, expect, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { accountSectionHtml, statementChain, type StatementRow } from "./vesselAccountPdf";

describe("vessel account PDF section", () => {
  it("shows limits, what is left and the period totals", () => {
    const html = accountSectionHtml(
      { id: "a", payment_method: "vodafone", holder_name: "أحمد", account_number: "01012345678", is_active: true,
        daily_limit: 60000, monthly_limit: 200000, sent_today: 50000, sent_month: 120000, balance: 7000 },
      "فودافون كاش",
      [
        { id: "1", transaction_date: "2026-11-16", created_at: "", branch_name: "عبد المنعم", type: "income", category: "sale",
          amount: 1000, is_fee: false, description: "فاتورة", reference_number: "R1", other_account: "0111" },
        { id: "2", transaction_date: "2026-11-16", created_at: "", branch_name: "عبد المنعم", type: "expense", category: "x",
          amount: 400, is_fee: false, description: "سداد", reference_number: null, other_account: null },
      ], "2026-11-01", "2026-11-16");
    expect(html).toContain("أحمد");
    expect(html).toContain("فودافون كاش");
    expect(html).toMatch(/10,000|10٬000|١٠/); // left today
    expect(html).toContain("كشف الحركات من 2026-11-01 إلى 2026-11-16");
    expect(html).not.toContain("<script");
  });
  it("escapes text", () => {
    const html = accountSectionHtml(
      { id: "a", payment_method: "v", holder_name: "<b>x</b>", account_number: "1", is_active: false,
        daily_limit: null, monthly_limit: null, sent_today: 0, sent_month: 0, balance: 0 }, "v", [], "2026-11-01", "2026-11-02");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("لا توجد حركات");
    expect(html).toContain("(موقوف)");
  });
  // 0364: 01018232539 on 10/12 — the owner's own chain, line by line
  const row = (vn: string, type: "income" | "expense", amount: number, bal: number): StatementRow => ({
    id: vn, transaction_date: "2026-12-10", created_at: "", branch_name: "x", type, category: null, amount, is_fee: false,
    description: null, reference_number: null, other_account: null, voucher_number: vn, balance_after: bal });
  const chainRows = [row("PV-9726", "expense", 3000, 5238.58), row("PV-9727", "expense", 5000, 238.58), row("RV-7995", "income", 8000, 8238.58),
    row("PV-9728", "expense", 1840, 6398.58), row("PV-9730", "expense", 525, 5873.58)];
  it("balance after each row: opening 8,238.58 → closing 5,873.58", () => {
    expect(statementChain(chainRows)).toEqual({ opening: 8238.58, inSum: 8000, outSum: 10365, closing: 5873.58 });
    expect(statementChain([])).toEqual({ opening: null, inSum: 0, outSum: 0, closing: null });
  });
  it("the PDF shows «الرصيد بعدها» and the opening line", () => {
    const html = accountSectionHtml({ id: "a", payment_method: "vodafone", holder_name: "م/احمد ناصر", account_number: "01018232539", is_active: true,
      daily_limit: null, monthly_limit: null, sent_today: 0, sent_month: 0, balance: 5873.58 }, "فودافون كاش", chainRows, "2026-12-10", "2026-12-10");
    expect(html).toContain("الرصيد بعدها");
    expect(html).toContain("رصيد أول الفترة");
    expect(html).toMatch(/238\.58/);
  });
});
