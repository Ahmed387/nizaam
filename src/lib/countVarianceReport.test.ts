import { describe, expect, it } from "vitest";
import { applyFilter, approvedEffect, approvedProblem, bearerChoices, bearerOf, buildRows, EMPTY_FILTER, isZeroRow, excelRows, pieceCost, sortRows, totals, type VLine } from "./countVarianceReport";

const S = "s1";
const line = (o: Partial<VLine>): VLine => ({
  id: "i", product_id: "p", product_code: "100", product_name: "صنف", system_quantity: 5, actual_quantity: 5, difference: 0,
  unit_cost: 100, not_counted: false, ...o,
});

describe("countVarianceReport", () => {
  it("piece cost falls back from the line to the average to the cost price", () => {
    expect(pieceCost(line({ unit_cost: 120 }), { id: "p", sku: "1", quantity: 1, avg_cost: 90, cost_price: 80 })).toBe(120);
    expect(pieceCost(line({ unit_cost: 0 }), { id: "p", sku: "1", quantity: 1, avg_cost: 90, cost_price: 80 })).toBe(90);
    expect(pieceCost(line({ unit_cost: null }), { id: "p", sku: "1", quantity: 1, avg_cost: 0, cost_price: 80 })).toBe(80);
  });

  it("builds values, now stock and actions; totals split shortage and surplus", () => {
    const rows = buildRows({
      sessionId: S,
      lines: [
        line({ id: "a", product_id: "pa", product_code: "901", system_quantity: 5, actual_quantity: 3, difference: -2, unit_cost: 1000 }),
        line({ id: "b", product_id: "pb", product_code: "902", system_quantity: 1, actual_quantity: 4, difference: 3, unit_cost: 500 }),
        line({ id: "c", product_id: "pc", product_code: "903", difference: 0 }),
        line({ id: "d", product_id: "pd", product_code: "904", not_counted: true, actual_quantity: null, difference: -4 }),
      ],
      products: [{ id: "pa", sku: "901", quantity: 3, avg_cost: 1000, cost_price: 0 }],
      moves: [{ id: "m", from_code: "901", to_code: "902", from_name: "", to_name: "", qty: 1, status: "active", in_value: 0, out_value: 0, created_at: "", reason: null },
        { id: "m2", from_code: "901", to_code: "902", from_name: "", to_name: "", qty: 9, status: "undone", in_value: 0, out_value: 0, created_at: "", reason: null }],
      actions: [{ id: "t", kind: "transfer", code: "902", from_branch: "x", to_branch: "y", from_session: "other", to_session: S, session_id: null, qty: 1, status: "done", reason: null, created_at: "" }],
      links: [{ item_id: "b", kind: "purchase", doc_number: "PO1", effect: 1, created_at: "" }],
      bearers: [{ code: "901", bearer: "employee", employee: "علي", mode: "advance" }, { code: null, bearer: "prior", employee: null, mode: null }],
      branchName: (id) => (id === "x" ? "عبدالمنعم" : "؟"),
    });
    const [a, b, c, d] = rows;
    expect(a.value).toBe(-2000);
    expect(a.nowValue).toBe(3000);
    expect(a.actions).toEqual(["نقل 1 إلى 902"]);
    expect(a.bearerLabel).toBe("علي (سلفة)");
    expect(b.actions).toEqual(["نقل 1 من 901", "تحويل 1 من عبدالمنعم", "فاتورة شراء PO1"]);
    expect(b.bearerLabel).toBe("أرباح السنوات السابقة");
    expect(c.bearerLabel).toBe("");
    expect(d.side).toBe("uncounted");
    expect(d.value).toBe(0);
    const t = totals(rows);
    expect(t).toMatchObject({ shortValue: 2000, overValue: 1500, net: -500, short: 1, over: 1, match: 1, uncounted: 1, nowValue: 3000 });

    expect(applyFilter(rows, { ...EMPTY_FILTER, side: "short" }).map((r) => r.id)).toEqual(["a"]);
    expect(applyFilter(rows, { ...EMPTY_FILTER, minValue: 1600 }).map((r) => r.id)).toEqual(["a"]);
    expect(applyFilter(rows, { ...EMPTY_FILTER, bearer: "prior" }).map((r) => r.id)).toEqual(["b"]);
    expect(applyFilter(rows, { ...EMPTY_FILTER, search: "902" }).map((r) => r.id)).toEqual(["b"]);
    expect(bearerChoices(rows).map((x) => x.key)).toEqual(["employee:علي", "prior"]);
    expect(sortRows(rows).map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
    expect(excelRows([a])[0]["قيمة الفرق"]).toBe(-2000);
  });

  it("no bearer chosen means the company carries it", () => {
    expect(bearerOf("1", []).label).toBe("الشركة (السنة الحالية)");
  });

  it("a partner bears it, and the approved value shows on the row (0407)", () => {
    expect(bearerOf("1", [{ code: "1", bearer: "partner", employee: null, partner: "م/محمد", mode: "advance" }]))
      .toEqual({ key: "partner:م/محمد", label: "م/محمد (سلفة من أرباحه)" });
    const rows = buildRows({ sessionId: S, lines: [line({ id: "a", product_code: "1", difference: -2, actual_quantity: 3 }), line({ id: "b", product_code: "2" })],
      products: [], moves: [], actions: [], links: [], bearers: [],
      overrides: [{ code: "1", real_value: 200, approved: 50, reason: "x", gap_to: "prior" }, { code: "2", real_value: 0, approved: 0, reason: "x", gap_to: "year" }] });
    expect(rows[0]).toMatchObject({ approved: 50, gapTo: "prior", approvedReason: "x" });
    expect(rows[1].approved).toBeNull();                       // a matched item has no approved value
    expect(excelRows(rows)[0]["القيمة المعتمدة"]).toBe(50);
  });

  it("the approved value: 0 to the real value; the gap goes where the owner said", () => {
    expect(approvedProblem("", 100)).toBe("اكتب القيمة المعتمدة");
    expect(approvedProblem("-1", 100)).toBe("القيمة المعتمدة رقم من 0 فأكثر");
    expect(approvedProblem("100.01", 100)).toBe("القيمة المعتمدة لا تزيد عن القيمة الحقيقية");
    expect(approvedProblem("1,00", 100)).toBeNull();
    expect(approvedEffect(1142.5, 500, "prior", "partner:م")).toEqual({ gap: 642.5, charged: 500, gapLabel: "أرباح السنوات السابقة", noEffect: false });
    expect(approvedEffect(100, 40, "year", "year").noEffect).toBe(true);
  });

  it("«استبعاد الكميات الصفرية» hides zero lines with nothing in the branch now", () => {
    const products = [{ id: "p1", sku: "1", quantity: 0, avg_cost: 10, cost_price: 10 }, { id: "p2", sku: "2", quantity: 3, avg_cost: 10, cost_price: 10 }];
    const rows = buildRows({ sessionId: S, products, moves: [], actions: [], links: [], bearers: [], lines: [
      line({ id: "z", product_id: "p1", product_code: "1", system_quantity: 0, actual_quantity: 0 }),
      line({ id: "u", product_id: "p1", product_code: "1", system_quantity: 0, actual_quantity: null, not_counted: true }),
      line({ id: "n", product_id: "p2", product_code: "2", system_quantity: 0, actual_quantity: 0 }),
      line({ id: "o", product_id: "p1", product_code: "1", system_quantity: 0, actual_quantity: 1, difference: 1 }),
    ] });
    expect(rows.filter(isZeroRow).map((r) => r.id)).toEqual(["z", "u"]);
    expect(applyFilter(rows, { ...EMPTY_FILTER, hideZero: true }).map((r) => r.id)).toEqual(["n", "o"]);
    expect(applyFilter(rows, EMPTY_FILTER)).toHaveLength(4);
  });
});
