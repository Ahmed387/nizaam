import { describe, expect, it } from "vitest";
import { feeHint, feeOf, partyAmount, vesselAmountOf, bearerOf } from "./paymentFee";

describe("feeOf", () => {
  it("cash never has a fee", () => {
    expect(feeOf("cash", 10000, "percent", 1)).toBe(0);
    expect(feeOf("cash", 10000, "fixed", 15)).toBe(0);
  });
  it("fixed / percent / none", () => {
    expect(feeOf("instapay", 10000, "fixed", 15)).toBe(15);
    expect(feeOf("instapay", 10000, "percent", 1)).toBe(100);
    expect(feeOf("instapay", 333, "percent", 0.5)).toBe(1.67);
    expect(feeOf("instapay", 10000, "none", 50)).toBe(0);
  });
  it("never negative", () => {
    expect(feeOf("vodafone", 100, "fixed", -5)).toBe(0);
    expect(feeOf("vodafone", 100, "percent", "")).toBe(0);
  });
});

describe("feeHint (0394: the amount is what moved in the vessel)", () => {
  it("sale paid by InstaPay, fee on the company", () => {
    const t = feeHint({ fee: 100, amount: 10000, vessel: "انستاباي", direction: "in" });
    expect(t).toContain("10,100");
    expect(t).toContain("مصروف «عمولات تحويل»");
  });
  it("fee on the customer is our income under the vessel", () => {
    const t = feeHint({ fee: 100, amount: 10000, vessel: "انستاباي", direction: "in", bearer: "other" });
    expect(t).toContain("9,900");
    expect(t).toContain("إيراد «عمولات تحويل» تحت انستاباي");
  });
  it("paying a supplier, fee on us", () => {
    const t = feeHint({ fee: 30, amount: 50000, vessel: "البنك", direction: "out", party: "المورد" });
    expect(t).toContain("49,970");
    expect(t).toContain("خسارة");
  });
  it("between branches: the fee stays if refused", () => {
    expect(feeHint({ fee: 15, amount: 20000, vessel: "انستاباي", direction: "both" })).toContain("العمولة تبقى مصروف");
  });
  it("no fee", () => {
    expect(feeHint({ fee: 0, amount: 100, vessel: "x", direction: "in" })).toContain("لا توجد عمولة");
  });
});

describe("partyAmount / vesselAmountOf (owner 2026-12-16)", () => {
  it("the four cases", () => {
    expect(partyAmount(10000, 100, "in", "other")).toBe(9900);
    expect(partyAmount(10000, 100, "in", "us")).toBe(10100);
    expect(partyAmount(10000, 100, "out", "us")).toBe(9900);
    expect(partyAmount(10000, 100, "out", "other")).toBe(10100);
    expect(partyAmount(10000, 100, "both", "us")).toBe(10000);
  });
  it("round trip", () => {
    for (const d of ["in", "out"] as const) for (const b of ["us", "other"] as const)
      expect(vesselAmountOf(partyAmount(2500, 25, d, b), 25, d, b)).toBe(2500);
  });
  it("the fee on the other side has an amount", () => {
    expect(bearerOf("other_fixed")).toBe("other");
    expect(feeOf("vodafone", 10000, "other_percent", 1)).toBe(100);
    expect(feeOf("vodafone", 10000, "other", 50)).toBe(0);
  });
});
