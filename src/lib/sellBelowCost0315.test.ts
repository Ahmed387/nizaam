import { describe, it, expect } from "vitest";
import { belowCostMode, belowCostModeKeys, coveredByApproved } from "./sellBelowCost";

const line = { product_id: "p1", product_name: "غسالة", quantity: 1, selling_price: 7000, line_discount: 0, cost_price: 8099 };

describe("«يستنى موافقتك» (0315, owner 2026-12-03)", () => {
  it("an approved request covers the same product at the approved price or above, up to its quantity", () => {
    const ok = [{ id: "r", request_number: "BC1", status: "approved", items: [{ product_id: "p1", quantity: 1, unit: 7000 }] }];
    expect(coveredByApproved([line], ok)).toBe(true);
    expect(coveredByApproved([{ ...line, selling_price: 6900 }], ok)).toBe(false);   // lower than approved
    expect(coveredByApproved([{ ...line, quantity: 2 }], ok)).toBe(false);           // more pieces
    expect(coveredByApproved([line], [{ ...ok[0], status: "pending" }])).toBe(false);
  });
  it("the permission's three ways map to its two keys", () => {
    expect(belowCostMode((k) => k === "sell_below_cost.create")).toBe("direct");
    expect(belowCostMode((k) => k === "sell_below_cost.request")).toBe("approval");
    expect(belowCostMode(() => false)).toBe("off");
    expect(belowCostModeKeys("approval")).toEqual({ "sell_below_cost.create": false, "sell_below_cost.request": true });
  });
});
