import { describe, expect, it } from "vitest";
import { lineCostKey, lineCostsFrom } from "./productLineCosts";

describe("lineCostsFrom", () => {
  it("IN47513: net after the bill discount and the cost frozen on 1/9", () => {
    const m = lineCostsFrom([{ invoice_id: "in47513", quantity: 1, total: 5589.3, unit_cost_at_sale: 5754.7834 }], []);
    expect(m.get(lineCostKey("invoices", "in47513"))).toEqual({ net: 5589.3, cost: 5754.78 });
  });

  it("two lines of the item on one invoice are averaged by quantity", () => {
    const m = lineCostsFrom([
      { invoice_id: "a", quantity: 1, total: 100, unit_cost_at_sale: 60 },
      { invoice_id: "a", quantity: 3, total: 270, unit_cost_at_sale: 80 },
    ], []);
    expect(m.get(lineCostKey("invoices", "a"))).toEqual({ net: 92.5, cost: 75 });
  });

  it("a sale return takes the refund per piece and the ORIGINAL sale's cost", () => {
    const m = lineCostsFrom([{ invoice_id: "in01636", quantity: 6, total: 36000, unit_cost_at_sale: 6147.01 }],
      [{ return_id: "sr09267", quantity: 2, refund: 12100, invoice_id: "in01636" }]);
    expect(m.get(lineCostKey("returns", "sr09267"))).toEqual({ net: 6050, cost: 6147.01 });
  });

  it("an unknown cost stays null («—»), never a made-up number", () => {
    const m = lineCostsFrom([{ invoice_id: "x", quantity: 2, total: 50, unit_cost_at_sale: null }],
      [{ return_id: "r", quantity: 1, refund: 25, invoice_id: "missing" }]);
    expect(m.get(lineCostKey("invoices", "x"))).toEqual({ net: 25, cost: null });
    expect(m.get(lineCostKey("returns", "r"))).toEqual({ net: 25, cost: null });
  });
});
