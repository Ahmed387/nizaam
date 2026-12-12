import { describe, expect, it } from "vitest";
import { addProductLine, availableForEdit, discountInputFor, lineDiscountValue, momentIso, withLineValues, type EditLineLike } from "./editLines";
import { vesselName } from "./paymentMethods";

const line = (p: Partial<EditLineLike> = {}): EditLineLike => ({
  _k: "k1", product_id: "p1", quantity: 2, selling_price: 1000, line_discount: 0, discount_mode: "amount", discount_input: 0, ...p,
});

describe("sale edit lines (owner 2026-12-12: like a new sale)", () => {
  it("«خصم السطر» by amount, never above the line", () => {
    expect(lineDiscountValue(2, 1000, "amount", 150)).toBe(150);
    expect(lineDiscountValue(2, 1000, "amount", 5000)).toBe(2000);
    expect(lineDiscountValue(2, 1000, "amount", -5)).toBe(0);
  });
  it("«خصم السطر» by % of quantity × price", () => {
    expect(lineDiscountValue(2, 1000, "percent", 10)).toBe(200);
    expect(lineDiscountValue(3, 333.33, "percent", 5)).toBe(50);
    expect(lineDiscountValue(1, 100, "percent", 150)).toBe(100);
  });
  it("switching ج.م ⇄ % keeps the same money", () => {
    expect(discountInputFor(2, 1000, "percent", 200)).toBe(10);
    expect(discountInputFor(2, 1000, "amount", 200)).toBe(200);
    expect(discountInputFor(0, 1000, "percent", 200)).toBe(0);
  });
  it("«المتاح» counts what this invoice holds (given back on save)", () => {
    expect(availableForEdit(3, 2)).toBe(5);
    expect(availableForEdit(-1, 1)).toBe(0);
    expect(availableForEdit(0, 0)).toBe(0);
  });
  it("a % discount follows a new quantity / price; an amount is cut to the line", () => {
    const pct = line({ discount_mode: "percent", discount_input: 10, line_discount: 200 });
    expect(withLineValues(pct, { quantity: 3 }).line_discount).toBe(300);
    const amt = line({ discount_input: 1500, line_discount: 1500 });
    expect(withLineValues(amt, { quantity: 1 }).line_discount).toBe(1000);
  });
  it("a picked product adds one piece to its line, or a new line at the end", () => {
    const a = addProductLine([line()], "p1", () => line({ _k: "new", product_id: "p1" }));
    expect(a.added).toBe(false);
    expect(a.key).toBe("k1");
    expect(a.lines).toHaveLength(1);
    expect(a.lines[0].quantity).toBe(3);
    const b = addProductLine([line()], "p2", () => line({ _k: "k2", product_id: "p2", quantity: 1 }));
    expect(b.added).toBe(true);
    expect(b.key).toBe("k2");
    expect(b.lines.map((l) => l.product_id)).toEqual(["p1", "p2"]);
  });
});

describe("vessel names on payment rows", () => {
  it("uses the company's names, never the stored key", () => {
    const opts = [{ value: "vodafone", label: "📱 فودافون كاش" }, { value: "paymob", label: "PayMob" }];
    expect(vesselName("cash", opts)).toBe("نقدي (الدرج)");
    expect(vesselName("vodafone", opts)).toBe("فودافون كاش");
    expect(vesselName("paymob", opts)).toBe("PayMob");
    expect(vesselName("instapay", [])).toBe("انستاباي");
    expect(vesselName(null, [])).toBe("نقدي (الدرج)");
  });
});

describe("the date sent by an edit", () => {
  it("untouched ISO stays the same moment; typed local time is read as local", () => {
    expect(momentIso("2026-11-20T09:30:00+00:00")).toBe("2026-11-20T09:30:00.000Z");
    expect(momentIso("2026-11-20T11:30")).toBe(new Date("2026-11-20T11:30").toISOString());
  });
  it("a plain day («الآن») is that day at the current time, never midnight", () => {
    const now = new Date("2026-12-12T13:45:00");
    expect(momentIso("2026-12-12", now)).toBe(new Date("2026-12-12T13:45").toISOString());
  });
  it("empty or broken → nothing to send", () => {
    expect(momentIso("")).toBeNull();
    expect(momentIso(null)).toBeNull();
    expect(momentIso("غلط")).toBeNull();
  });
});
