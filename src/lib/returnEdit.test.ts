import { describe, expect, it } from "vitest";
import { canEditReturn, capsForEdit, editDiff, fullEditDiff, oldAmountByProduct, oldQtyByProduct, refundStateOf } from "./returnEdit";
import { DEFAULT_ROLE_PERMISSIONS, MANAGED_ROLES } from "./roles";

describe("oldQtyByProduct", () => {
  it("sums per product and skips lines without a product", () => {
    expect(oldQtyByProduct([
      { product_id: "a", quantity: 1 }, { product_id: "a", quantity: "2" }, { product_id: null, quantity: 5 }, { product_id: "b", quantity: 1 },
    ])).toEqual({ a: 3, b: 1 });
  });
});

describe("capsForEdit — sale return (SR00076: كنكة 1 + غسالة 1)", () => {
  const lines = [
    { product_id: "kanaka", doc_qty: 1, already_returned: 1 },
    { product_id: "wash", doc_qty: 1, already_returned: 1 },
    { product_id: "other", doc_qty: 2, already_returned: 0 },
  ];
  it("frees the old quantities and pre-fills them", () => {
    expect(capsForEdit(lines, { kanaka: 1, wash: 1 })).toEqual([
      { already_returned: 0, max_qty: 1, quantity: 1 },
      { already_returned: 0, max_qty: 1, quantity: 1 },
      { already_returned: 0, max_qty: 2, quantity: 0 },
    ]);
  });
  it("keeps returns by OTHER active returns counted", () => {
    const [c] = capsForEdit([{ product_id: "x", doc_qty: 5, already_returned: 3 }], { x: 1 });
    expect(c).toEqual({ already_returned: 2, max_qty: 3, quantity: 1 });
  });
  it("gives a product on two lines its old quantity once", () => {
    const caps = capsForEdit(
      [{ product_id: "p", doc_qty: 1, already_returned: 2 }, { product_id: "p", doc_qty: 2, already_returned: 2 }],
      { p: 2 },
    );
    expect(caps.map((c) => c.quantity)).toEqual([1, 1]);
    expect(caps.reduce((s, c) => s + c.quantity, 0)).toBe(2);
  });
});

describe("capsForEdit — purchase return (PR00024: كبة 5, stock 2)", () => {
  it("counts the old pieces as in stock again", () => {
    const [c] = capsForEdit([{ product_id: "k", doc_qty: 10, already_returned: 5, stock: 2 }], { k: 5 });
    expect(c).toEqual({ already_returned: 0, max_qty: 7, quantity: 5 });
  });
  it("never goes below zero", () => {
    const [c] = capsForEdit([{ product_id: "k", doc_qty: 1, already_returned: 0, stock: -3 }], {});
    expect(c.max_qty).toBe(0);
  });
});

describe("editDiff", () => {
  it("lists only what changes", () => {
    const d = editDiff({ kanaka: 1, wash: 1 }, [
      { product_id: "kanaka", product_name: "كنكة", quantity: 1 },
      { product_id: "wash", product_name: "غسالة", quantity: 0 },
      { product_id: "fan", product_name: "مروحة", quantity: 2 },
    ]);
    expect(d).toEqual([
      { product_id: "wash", name: "غسالة", before: 1, after: 0 },
      { product_id: "fan", name: "مروحة", before: 0, after: 2 },
    ]);
  });
});

describe("canEditReturn", () => {
  it("owner, active, 2026 only", () => {
    expect(canEditReturn({ status: "active", invoice_date: "2026-08-13T09:00:00Z" }, true)).toBe(true);
    expect(canEditReturn({ status: "active", invoice_date: "2026-08-13T09:00:00Z" }, false)).toBe(false);
    expect(canEditReturn({ status: "cancelled", invoice_date: "2026-08-13" }, true)).toBe(false);
    expect(canEditReturn({ status: "active", invoice_date: "2025-12-30" }, true)).toBe(false);
    expect(canEditReturn({ status: "active", invoice_date: "2026-03-01", migration_batch_id: "m" }, true)).toBe(false);
    expect(canEditReturn({ status: null, invoice_date: null, created_at: "2026-10-01" }, true)).toBe(true);
  });
});

describe("«returns.update» (0132) — on for everyone but the viewer", () => {
  it("every managed role has it by default, the viewer (read only) does not", () => {
    for (const role of MANAGED_ROLES) {
      expect(!!DEFAULT_ROLE_PERMISSIONS[role]?.["returns.update"], role).toBe(role !== "viewer");
    }
  });
});

describe("«قبل ← بعد» كامل لطلب تعديل المردود (owner 2026-11-29)", () => {
  const fmt = (n: number) => n.toLocaleString("en-US");
  const old = oldAmountByProduct([{ product_id: "p1", quantity: 2, amount: 24000 }, { product_id: "p2", quantity: 1, amount: 500 }]);
  it("quantity, unit price and the total", () => {
    expect(fullEditDiff(old, [
      { product_id: "p1", product_name: "تلاجة", quantity: 1, unit: 11500 },
      { product_id: "p2", product_name: "خلاط", quantity: 1, unit: 500 },
    ], fmt)).toEqual(["كمية «تلاجة»: 2 ← 1", "سعر «تلاجة»: 12,000 ← 11,500", "إجمالي المردود: 24,500 ← 12,000"]);
  });
  it("a price change alone shows the price and the total", () => {
    expect(fullEditDiff(old, [
      { product_id: "p1", product_name: "تلاجة", quantity: 2, unit: 11000 },
      { product_id: "p2", product_name: "خلاط", quantity: 1, unit: 500 },
    ], fmt)).toEqual(["سعر «تلاجة»: 12,000 ← 11,000", "إجمالي المردود: 24,500 ← 22,500"]);
  });
  it("nothing changed → nothing", () => {
    expect(fullEditDiff(old, [
      { product_id: "p1", product_name: "تلاجة", quantity: 2, unit: 12000 },
      { product_id: "p2", product_name: "خلاط", quantity: 1, unit: 500 },
    ], fmt)).toEqual([]);
  });
});

describe("refundStateOf — the edit opens on the saved refund", () => {
  it("money + on account = mixed with both parts (a sale return stores its vessel as the method)", () => {
    expect(refundStateOf({ refund_method: "vodafone", refund_cash_amount: 0, refund_transfer_amount: 700, refund_balance_amount: 300 }))
      .toEqual({ mode: "mixed", method: "vodafone", cash: 0, transfer: 700, balance: 300 });
    expect(refundStateOf({ refund_method: "cash", refund_cash_amount: 400, refund_transfer_amount: 0, refund_balance_amount: 600 }))
      .toEqual({ mode: "mixed", method: null, cash: 400, transfer: 0, balance: 600 });
  });
  it("one part = that way", () => {
    expect(refundStateOf({ refund_method: "instapay", refund_transfer_amount: 1000 }).mode).toBe("transfer");
    expect(refundStateOf({ refund_method: "instapay", refund_transfer_amount: 1000 }).method).toBe("instapay");
    expect(refundStateOf({ refund_method: "balance", refund_balance_amount: 1000 }).mode).toBe("balance");
    expect(refundStateOf({ refund_method: "cash", refund_cash_amount: 1000 }).mode).toBe("cash");
  });
  it("old rows with no parts follow the method", () => {
    expect(refundStateOf({ refund_method: "bank" })).toMatchObject({ mode: "transfer", method: "bank" });
    expect(refundStateOf({ refund_method: null }).mode).toBe("cash");
  });
});
