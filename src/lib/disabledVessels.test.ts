import { describe, it, expect } from "vitest";
import { disabledVesselKeys, notInList, withoutDisabled, totalWithoutDisabled } from "./disabledVessels";

describe("a vessel switched off leaves every screen but the reports", () => {
  const opts = [
    { value: "cash", is_enabled: false }, { value: "vodafone", is_enabled: true },
    { value: "discounts", is_enabled: false }, { value: "paymob" }, { value: "old_drawer", is_enabled: false },
  ];
  it("keys of the vessels off — never cash", () => {
    expect(disabledVesselKeys(opts)).toEqual(["discounts", "old_drawer"]);
  });
  it("movements of a vessel off are not listed", () => {
    const rows = [{ payment_method: "cash" }, { payment_method: "discounts" }, { payment_method: null }, { payment_method: "vodafone" }];
    expect(withoutDisabled(rows, ["discounts"]).map((r) => r.payment_method)).toEqual(["cash", null, "vodafone"]);
    expect(withoutDisabled(rows, [])).toBe(rows);
  });
  it("«جميع الأوعية» drops by its balance (owner's answer «أ»)", () => {
    // the example the owner was shown: 2,291,555 − «خصومات / عروض الشركات» 2,190,000 = 101,555
    expect(totalWithoutDisabled(2291555, ["discounts"], (m) => (m === "discounts" ? 2190000 : 0))).toBe(101555);
    expect(totalWithoutDisabled(500, [], () => 9)).toBe(500);
  });
  it("database filter list", () => {
    expect(notInList([])).toBeNull();
    expect(notInList(["discounts", "old_drawer"])).toBe('payment_method.is.null,payment_method.not.in.("discounts","old_drawer")');
  });
});
