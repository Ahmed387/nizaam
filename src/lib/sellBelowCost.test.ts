import { describe, it, expect } from "vitest";
import { belowCostLines, belowCostMessage, isBelowCost, netUnit, SELL_BELOW_COST_KEY } from "./sellBelowCost";
import { checkPermission, isOwnerOnlyKey } from "./roles";

const fridge = { product_name: "تلاجة", quantity: 1, selling_price: 12200, line_discount: 0, cost_price: 12250 };

describe("«البيع بأقل من سعر الشراء» (0303)", () => {
  it("compares the net unit price (after the line discount) with the purchase price", () => {
    expect(isBelowCost(fridge)).toBe(true);
    expect(isBelowCost({ ...fridge, selling_price: 12250 })).toBe(false);
    expect(isBelowCost({ ...fridge, quantity: 2, selling_price: 13000, line_discount: 1600 })).toBe(true); // 12,200 each
    expect(netUnit({ quantity: 2, selling_price: 13000, line_discount: 1600 })).toBe(12200);
    expect(isBelowCost({ ...fridge, cost_price: 0 })).toBe(false); // no known cost → nothing to compare
    expect(belowCostLines([fridge, { ...fridge, selling_price: 13000 }])).toHaveLength(1);
    expect(belowCostMessage(fridge, (n) => n.toFixed(0))).toMatch(/بيع «تلاجة» بـ 12200 أقل من سعر الشراء \(12250\)/);
  });
  it("only the owner opens it, one employee at a time — no role, template or manager gets it", () => {
    expect(isOwnerOnlyKey(SELL_BELOW_COST_KEY)).toBe(true);
    expect(checkPermission(["owner"], {}, SELL_BELOW_COST_KEY)).toBe(true);
    expect(checkPermission(["admin"], {}, SELL_BELOW_COST_KEY)).toBe(false);
    expect(checkPermission(["cashier"], { cashier: { [SELL_BELOW_COST_KEY]: true } }, SELL_BELOW_COST_KEY)).toBe(false);
    expect(checkPermission(["cashier"], {}, SELL_BELOW_COST_KEY, { [SELL_BELOW_COST_KEY]: true })).toBe(true);
  });
});
