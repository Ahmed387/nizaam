import { describe, it, expect } from "vitest";
import { OWNER_CHOICE, choiceMode, choiceKeys, isChoiceKey } from "./ownerChoice";
import { isOwnerOnlyKey, SENSITIVE_PERMISSION_GROUPS } from "./roles";
import { docEditMode, canEditDoc } from "./docEditAccess";

const from = (m: Record<string, boolean>) => (k: string) => !!m[k];

describe("«تعديل بموافقة المالك» — three choices for every owner edit (0323)", () => {
  it("every owner-card edit has the three choices", () => {
    for (const k of ["doc_edit_sales", "doc_edit_purchases", "doc_edit_returns", "doc_edit_vouchers", "voucher_category", "sell_below_cost"])
      expect(OWNER_CHOICE[k], k).toBeTruthy();
  });
  it("the direct key wins, then the approval key, else off", () => {
    expect(choiceMode("doc_edit_sales", from({}))).toBe("off");
    expect(choiceMode("doc_edit_sales", from({ "doc_edit_sales.update": true }))).toBe("approval");
    expect(choiceMode("doc_edit_sales", from({ "doc_edit_sales.direct": true, "doc_edit_sales.update": true }))).toBe("direct");
    expect(choiceMode("sell_below_cost", from({ "sell_below_cost.create": true }))).toBe("direct");
  });
  it("picking a choice sets one key and clears the other", () => {
    expect(choiceKeys("doc_edit_vouchers", "direct")).toEqual({ "doc_edit_vouchers.direct": true, "doc_edit_vouchers.update": false });
    expect(choiceKeys("doc_edit_vouchers", "approval")).toEqual({ "doc_edit_vouchers.direct": false, "doc_edit_vouchers.update": true });
    expect(choiceKeys("voucher_category", "off")).toEqual({ "voucher_category.direct": false, "voucher_category.update": false });
  });
  it("all those keys are given by the owner only (like the server's perm_resolve)", () => {
    for (const c of Object.values(OWNER_CHOICE)) { expect(isOwnerOnlyKey(c.direct)).toBe(true); expect(isOwnerOnlyKey(c.approval)).toBe(true); }
    expect(isOwnerOnlyKey("vouchers.update")).toBe(false);
    expect(isChoiceKey("doc_edit_returns")).toBe(true);
    expect(isChoiceKey("contact_opening")).toBe(false);
  });
  it("the permission catalog carries both keys of each choice", () => {
    for (const [page, c] of Object.entries(OWNER_CHOICE)) {
      const g = SENSITIVE_PERMISSION_GROUPS.find((x) => x.key === page)!;
      expect(g, page).toBeTruthy();
      expect(g.actions.map((a) => `${page}.${a}`).sort()).toEqual([c.direct, c.approval].sort());
    }
  });
  it("the edit button shows for either choice, and says which", () => {
    const can = (m: Record<string, boolean>) => (k: string) => !!m[k];
    expect(canEditDoc(can({ "doc_edit_vouchers.direct": true }), "voucher")).toBe(true);
    expect(canEditDoc(can({ "doc_edit_vouchers.update": true }), "voucher")).toBe(true);
    expect(canEditDoc(can({}), "voucher")).toBe(false);
    expect(docEditMode(can({ "doc_edit_sales.direct": true }), "invoice")).toBe("direct");
    expect(docEditMode(can({ "doc_edit_sales.update": true }), "invoice")).toBe("approval");
    expect(docEditMode(can({}), "invoice")).toBe("off");
  });
});
