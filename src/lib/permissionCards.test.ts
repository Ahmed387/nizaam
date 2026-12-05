import { describe, expect, it } from "vitest";
import { PERMISSION_CATALOG } from "@/lib/permissionCatalog";
import { PERM_CARDS, cardKeys } from "@/lib/permissionCards";

describe("permissions by page (owner 2026-12-04)", () => {
  it("every catalogue page is in exactly one card — nothing lost, nothing doubled", () => {
    const all = PERMISSION_CATALOG.flatMap((s) => s.pages.map((p) => p.key)).sort();
    const inCards = PERM_CARDS.flatMap((c) => c.pages.map((p) => p.key)).sort();
    expect(inCards).toEqual(all);
    expect(PERM_CARDS.some((c) => c.id.startsWith("x_"))).toBe(false);
  });
  it("الفواتير والمستندات holds its pages; vouchers under الخزينة; the owner keys apart", () => {
    const keys = (id: string) => PERM_CARDS.find((c) => c.id === id)!.pages.map((p) => p.key);
    expect(keys("b_docs")).toEqual(["invoices", "sales", "shipments", "preorders", "returns", "doc_class", "attachments"]);
    expect(keys("b_treasury")).toEqual(expect.arrayContaining(["receipt_vouchers", "payment_vouchers", "money_transfers"]));
    expect(keys("o_owner")).toEqual(["doc_edit_sales", "doc_edit_purchases", "doc_edit_returns", "doc_edit_vouchers", "voucher_category", "sell_below_cost", "contact_opening", "contact_transfer"]);
  });
  it("a card's keys = its pages' actions + tabs", () => {
    const c = PERM_CARDS.find((x) => x.id === "c_inbox")!;
    expect(cardKeys(c)).toEqual(["admin_approvals.view", "admin_approvals_requests.view", "admin_approvals_discounts.view", "admin_approvals_advances.view"]);
  });
});
