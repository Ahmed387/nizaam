import { describe, expect, it } from "vitest";
import { buildSheet, lineProfit, sumSelected, SubLine } from "./subTableLines";

const L = (id: string, o: Partial<SubLine> = {}): SubLine => ({ id, productId: id, name: `صنف ${id}`, qty: 2, price: 100, total: 200, profit: 50, after: 7, ...o });

describe("lineProfit", () => {
  it("sale = total − cost × qty", () => expect(lineProfit("sale", 200, 2, 75)).toBe(50));
  it("sale return gives the profit back (negative)", () => expect(lineProfit("sale_return", 200, 2, 75)).toBe(-50));
  it("purchases have no profit", () => {
    expect(lineProfit("purchase", 200, 2, 75)).toBeNull();
    expect(lineProfit("purchase_return", 200, 2, 75)).toBeNull();
  });
  it("unknown cost is «—», not zero", () => {
    expect(lineProfit("sale", 200, 2, null)).toBeNull();
    expect(lineProfit("sale_return", 200, 2, undefined)).toBeNull();
  });
});

describe("sumSelected", () => {
  const lines = [L("a"), L("b", { qty: 1, total: 90, profit: -10 }), L("c")];
  it("sums only the ticked lines", () => {
    expect(sumSelected(lines, new Set(["a", "b"]), true)).toEqual({ count: 2, qty: 3, total: 290, profit: 40 });
  });
  it("leaves profit out when the column is not allowed", () => {
    expect(sumSelected(lines, new Set(["a"]), false).profit).toBeNull();
  });
});

describe("buildSheet", () => {
  const lines = [L("a"), L("b", { profit: null, after: null })];
  it("exports everything when nothing is ticked", () => {
    expect(buildSheet(lines, new Set(), ["idx", "sel", "name", "qty", "total"]).rows).toHaveLength(2);
  });
  it("exports only ticked lines and never the tick column", () => {
    const s = buildSheet(lines, new Set(["b"]), ["idx", "sel", "name", "profit", "after"]);
    expect(s.headers).toEqual(["#", "الصنف / المنتج", "الربح", "الكمية المتاحة بعد"]);
    expect(s.rows).toEqual([["2", "صنف b", "—", "—"]]);
  });
  it("a column that is not passed (no profit permission / hidden) is absent", () => {
    expect(buildSheet(lines, new Set(), ["name", "total"]).headers).toEqual(["الصنف / المنتج", "الإجمالي"]);
  });
});
