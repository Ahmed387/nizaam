import { describe, expect, it } from "vitest";
import { bearerLines, drySummary, moveText, movedItems, negativeItems, negativesMissing, openReal, settleTotals, type DryRun, type SettleItem } from "./countSettle";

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

describe("الأصناف اللي كانت بالسالب و«راجع قبل التنفيذ» (0414)", () => {
  it("negative items: counted first, the missing choices, the real opening figure", () => {
    const items = [
      item({ item_id: "a", product_code: "142", system: 0, actual: 0, not_counted: true, open_negative: -2, current: -1 }),
      item({ item_id: "b", product_code: "1239", system: 0, actual: 2, open_negative: -11, current: -8, outcomes: { real: 5, keep: -6, zero: 0 } }),
      item({ item_id: "c", product_code: "13", system: 0, actual: 1, open_negative: -1, negative_mode: "real" }),
      item({ item_id: "d", product_code: "5" }),
    ];
    expect(negativeItems(items).map((i) => i.item_id)).toEqual(["b", "c", "a"]);
    expect(negativesMissing(items).map((i) => i.item_id)).toEqual(["b"]);
    expect(openReal(items[1])).toBe(-11);
  });

  it("dry run summary reads the entries: year profit, past years, people, items below zero", () => {
    const dry: DryRun = {
      number: "JRD-1",
      items: [
        { code: "1", name: "a", before: 5, after: 3, diff: -2, unit_cost: 100, value: -200 },
        { code: "2", name: "b", before: -8, after: 5, diff: 13, unit_cost: 10, value: 130 },
        { code: "3", name: "c", before: -1, after: -1, diff: 1, unit_cost: 50, value: 50 },
      ],
      entries: [
        { number: "JRD-1", date: "2026-12-19", description: "فروقات", lines: [
          { code: "5600", account: "عجز", debit: 200, credit: 0, description: null },
          { code: "1300", account: "مخزون", debit: 0, credit: 200, description: null },
          { code: "1300", account: "مخزون", debit: 180, credit: 0, description: null },
          { code: "4300", account: "زيادة", debit: 0, credit: 180, description: null } ] },
        { number: "JRD-1b", date: "2026-12-19", description: "من يتحملها", lines: [
          { code: "1450", account: "سلف", debit: 120, credit: 0, description: null },
          { code: "5600", account: "عجز", debit: 0, credit: 120, description: null },
          { code: "3800", account: "محتجزة", debit: 0, credit: 30, description: null },
          { code: "4300", account: "زيادة", debit: 30, credit: 0, description: null } ] },
      ],
      bearers: [{ bearer: "employee", code: "1", mode: "advance", employee: "محمد", partner: null,
        applied: { advance_id: "x", amount: 120, monthly: 40, doc: "SJ-(يُرقَّم عند التنفيذ)", items: [{}] } }],
    };
    const s = drySummary(dry);
    expect([s.up, s.upQty, s.upValue, s.down, s.downQty, s.downValue, s.net]).toEqual([2, 14, 180, 1, 2, 200, -20]);
    expect(s.yearProfit).toBe(70);   // (180 − 30) − (200 − 120)
    expect(s.prior).toBe(30);
    expect(s.people).toBe(120);
    expect(s.belowZero.map((i) => i.code)).toEqual(["3"]);
    expect(bearerLines(dry, (x) => String(x))).toEqual(["سلفة بأقساط على محمد — 120 — قسط 40 — 1 صنف — سند SJ-(يُرقَّم عند التنفيذ)"]);
    expect(s.toPeople).toBe(0);
  });

  it("a surplus on an employee is a bonus, on a partner it is added to his profit — counted once (0415)", () => {
    const doc = "SJ-(يُرقَّم عند التنفيذ)";
    const dry: DryRun = {
      number: "JRD-2", items: [{ code: "343", name: "ديب فريزر", before: 0, after: 1, diff: 1, unit_cost: 10200, value: 10200 },
        { code: "1795", name: "مروحة", before: 0, after: 1, diff: 1, unit_cost: 1990, value: 1990 },
        { code: "1796", name: "مروحة 2", before: 0, after: 1, diff: 1, unit_cost: 10, value: 10 }],
      entries: [
        { number: "JRD-2", date: "2026-12-19", description: "فروقات", lines: [
          { code: "1300", account: "مخزون", debit: 12200, credit: 0, description: null },
          { code: "4300", account: "زيادة", debit: 0, credit: 12200, description: null } ] },
        { number: "JRD-2b", date: "2026-12-19", description: "من يتحملها", lines: [
          { code: "4300", account: "زيادة", debit: 2000, credit: 0, description: null },
          { code: "3850", account: "جاري الشركاء", debit: 0, credit: 2000, description: null } ] },
      ],
      bearers: [
        { bearer: "employee", code: "343", mode: "penalty", employee: "محمود", partner: null,
          applied: { bonus_id: "b", bonus_amount: 10200, bonus_doc: doc, bonus_items: [{}] } },
        { bearer: "partner", code: "1795", mode: "penalty", employee: null, partner: "م/محمد",
          applied: { credit_tx_id: "c", credit_amount: 2000, credit_doc: doc, credit_items: [{}, {}] } },
        { bearer: "partner", code: "1796", mode: "penalty", employee: null, partner: "م/محمد",
          applied: { credit_tx_id: "c", credit_amount: 2000, credit_doc: doc, credit_items: [{}, {}] } },
      ],
    };
    const s = drySummary(dry);
    expect(s.yearProfit).toBe(10200);   // 12,200 − 2,000 to the partner; the bonus is paid later with the salary
    expect(s.people).toBe(0);
    expect(s.toPeople).toBe(12200);
    expect(bearerLines(dry, (x) => String(x))).toEqual([
      `مكافأة زيادة جرد لـمحمود تُصرف مع مرتب الشهر — 10200 — 1 صنف — سند ${doc}`,
      `زيادة جرد تُضاف إلى أرباح الشريك م/محمد — 2000 — 2 صنف — سند ${doc}`,
    ]);
  });
});
