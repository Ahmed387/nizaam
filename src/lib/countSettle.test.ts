import { describe, expect, it } from "vitest";
import { moveText, movedItems, settleTotals, type SettleItem } from "./countSettle";

const item = (p: Partial<SettleItem>): SettleItem => ({
  item_id: "i", product_id: "p", product_code: "1", product_name: "صنف", unit: null, system: 5, actual: 5, counted_at: "2026-12-14T13:58:00Z",
  recorded: true, before: [], before_sum: 0, after: [], after_sum: 0, current: 5, delta: 0, unit_cost: 100, now_cost: 100, ...p,
});

describe("تسوية جماعية (0412)", () => {
  it("only the items with an operation after the count are «اتحرك بعد الجرد»", () => {
    const sale = { kind: "sale", doc_number: "IN1", doc_at: "2026-12-15T10:00:00Z", effect: -1 };
    const items = [item({ item_id: "a" }), item({ item_id: "b", after: [sale], after_sum: -1 }), item({ item_id: "c", before: [sale], before_sum: -1 })];
    expect(movedItems(items).map((i) => i.item_id)).toEqual(["b", "c"]);
    expect(moveText(sale)).toBe("بيع IN1 (-1)");
    expect(moveText({ kind: "purchase", doc_number: null, doc_at: "", effect: 2 })).toBe("شراء (+2)");
  });

  it("totals: up / down, and where each variance goes by «من يتحمل الفرق»", () => {
    const items = [
      item({ product_code: "1", delta: -2, unit_cost: 100 }),               // this year
      item({ product_code: "2", delta: -1, unit_cost: 300 }),               // employee
      item({ product_code: "3", delta: 3, unit_cost: 50 }),                 // past years
      item({ product_code: "4", delta: 1, unit_cost: 40 }),                 // surplus on an employee item → this year
      item({ product_code: "5", delta: 0, before: [{ kind: "sale", doc_number: "IN2", doc_at: "", effect: -1 }], before_sum: -1, actual: 5 }),
    ];
    const bearer = (c: string) => (c === "2" || c === "4" ? { key: "employee:e1:advance", label: "محمد (سلفة)" } : c === "3" ? { key: "prior", label: "سنين فاتت" } : { key: "", label: "" });
    const t = settleTotals(items, bearer);
    expect([t.up, t.upQty, t.upValue, t.down, t.downQty, t.downValue, t.net]).toEqual([2, 4, 190, 2, 3, 500, -310]);
    expect(t.yearProfit).toBe(-160);
    expect(t.prior).toBe(150);
    expect(t.people).toEqual([{ label: "محمد (سلفة)", value: -300 }]);
    expect([t.moved, t.beforeOnly]).toEqual([1, 1]);
  });
});
