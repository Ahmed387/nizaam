import { describe, expect, it } from "vitest";
import { brOutStatus, coverage, prefillSend, requestProblem, requestSummary } from "./branchRequests";

const egp = (n: number) => `${n} ج.م`;

describe("«طلب من فرع»", () => {
  it("summarises goods lines and money", () => {
    expect(requestSummary({ kind: "goods", amount: null, items: [{ product_id: "a", product_name: "شاشة 32", quantity: 3 }, { product_id: "b", product_name: "مروحة", quantity: 2 }] }, egp))
      .toBe("شاشة 32 × 3، مروحة × 2");
    expect(requestSummary({ kind: "money", amount: 20000, items: null }, egp)).toBe("20000 ج.م");
  });

  it("refuses a request without a branch, to its own branch, without lines or with a doubled line", () => {
    const base = { kind: "goods" as const, from: "B1", to: "B2", amount: "", items: [{ product_id: "a", quantity: "3" }] };
    expect(requestProblem(base)).toBeNull();
    expect(requestProblem({ ...base, from: "" })).toMatch(/اختر الفرع/);
    expect(requestProblem({ ...base, from: "B2" })).toMatch(/غير فرعك/);
    expect(requestProblem({ ...base, items: [{ product_id: "a", quantity: "0" }] })).toMatch(/صنفًا واحدًا/);
    expect(requestProblem({ ...base, items: [{ product_id: "a", quantity: "1" }, { product_id: "a", quantity: "2" }] })).toMatch(/مكرر/);
    expect(requestProblem({ ...base, kind: "money", amount: "0" })).toMatch(/المبلغ/);
    expect(requestProblem({ ...base, kind: "money", amount: "1500" })).toBeNull();
  });

  it("fills the send window with what was asked, never above the stock", () => {
    const stock: Record<string, number> = { a: 5, b: 1, c: 0 };
    const r = prefillSend([
      { product_id: "a", product_name: "شاشة", quantity: 3 },
      { product_id: "b", product_name: "مروحة", quantity: 2 },
      { product_id: "c", product_name: "سخان", quantity: 1 },
    ], (id) => stock[id]);
    expect(r.lines).toEqual([{ product_id: "a", quantity: "3" }, { product_id: "b", quantity: "1" }, { product_id: "c", quantity: "" }]);
    expect(r.short.map((s) => s.name)).toEqual(["مروحة", "سخان"]);
  });

  it("is «تم التنفيذ» only when every asked line went in full (other items do not count)", () => {
    const asked = { items: [{ product_id: "a", quantity: 3 }, { product_id: "b", quantity: 2 }] };
    expect(coverage("goods", asked, { items: [{ product_id: "a", quantity: 3 }, { product_id: "b", quantity: 2 }] })).toBe("fulfilled");
    expect(coverage("goods", asked, { items: [{ product_id: "a", quantity: 2 }, { product_id: "b", quantity: 2 }] })).toBe("partial");
    expect(coverage("goods", asked, { items: [{ product_id: "a", quantity: 3 }, { product_id: "z", quantity: 9 }] })).toBe("partial");
    expect(coverage("money", { amount: 1000 }, { amount: 1000 })).toBe("fulfilled");
    expect(coverage("money", { amount: 1000 }, { amount: 600 })).toBe("partial");
  });

  it("maps to the outbox's three states", () => {
    expect(brOutStatus("pending")).toBe("pending");
    expect(brOutStatus("partial")).toBe("approved");
    expect(brOutStatus("fulfilled")).toBe("approved");
    expect(brOutStatus("cancelled")).toBe("rejected");
    expect(brOutStatus("rejected")).toBe("rejected");
  });
});
