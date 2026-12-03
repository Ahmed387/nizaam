import { describe, it, expect } from "vitest";
import { categoryPartyRule, partyRuleProblem, partyTypeChoices, type VoucherCategory } from "./vouchers";

const cat = (id: string, o: Partial<VoucherCategory>): VoucherCategory =>
  ({ id, tenant_id: "t", name: id, type: "payment", is_system: false, is_active: true, parent_id: null, system_key: null, gl_account_code: null, ...o });
const cats = [
  cat("pw", { name: "سحب شركاء", system_key: "partner_withdrawal", gl_account_code: "3200" }),
  cat("pw-sub", { name: "سحب م/محمد", parent_id: "pw" }),
  cat("drawings", { name: "مسحوبات", gl_account_code: "3200" }),
  cat("misc", { name: "نثريات", gl_account_code: "5900" }),
];

describe("0319: «سحب شركاء» is for a partner, booked as his advance", () => {
  it("the category and its sub-items need a partner", () => {
    expect(categoryPartyRule("pw", cats)).toBe("partner");
    expect(categoryPartyRule("pw-sub", cats)).toBe("partner");
    expect(categoryPartyRule("drawings", cats)).toBe("partner");
    expect(categoryPartyRule("misc", cats)).toBeNull();
  });
  it("says a partner is missing", () => {
    expect(partyRuleProblem("partner", "سحب شركاء", "partner", "")).toBe("التصنيف «سحب شركاء» يجب أن تختار الشريك");
    expect(partyRuleProblem("partner", "سحب شركاء", "employee", "e1")).toContain("الشريك");
    expect(partyRuleProblem("partner", "سحب شركاء", "partner", "p1")).toBeNull();
  });
  it("«شريك» is offered only on a partner category", () => {
    expect(partyTypeChoices("partner", false)).toEqual(["partner"]);
    expect(partyTypeChoices(null, false)).toEqual(["customer", "supplier", "employee", "other"]);
    expect(partyTypeChoices(null, true)).toEqual(["customer", "employee", "other"]);
    expect(partyTypeChoices("supplier", true)).toEqual(["customer", "supplier", "employee", "other"]);
  });
});
