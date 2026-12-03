import { describe, it, expect } from "vitest";
import { keepProductAdvice, levelToSend, monthLabel, movedLines, oldCodeNote } from "./productMerge";

describe("«دمج صنف آخر» helpers (0298)", () => {
  it("keeps the code with more documents, then more stock", () => {
    expect(keepProductAdvice({ documents: 80, quantity: 0 }, { documents: 3, quantity: 50 }).keepThis).toBe(true);
    expect(keepProductAdvice({ documents: 3, quantity: 50 }, { documents: 80, quantity: 0 }).keepThis).toBe(false);
    expect(keepProductAdvice({ documents: 5, quantity: 1 }, { documents: 5, quantity: 9 }).keepThis).toBe(false);
    expect(keepProductAdvice({ documents: 5, quantity: 1 }, { documents: 5, quantity: 1 })).toEqual({ keepThis: true, note: "" });
  });

  it("names the month in Arabic", () => {
    expect(monthLabel("2026-03")).toBe("مارس 2026");
    expect(monthLabel("2026-12")).toBe("ديسمبر 2026");
    expect(monthLabel("x")).toBe("x");
  });

  it("lists moved rows in words, biggest first, branches that only renamed last", () => {
    expect(movedLines({ invoice_items: 12, stock_movements: 40, renamed_rows: 1, product_batches: 0, new_table: 2 })).toEqual([
      { key: "stock_movements", label: "حركات مخزون", count: 40 },
      { key: "invoice_items", label: "سطور فواتير بيع", count: 12 },
      { key: "new_table", label: "new_table", count: 2 },
      { key: "renamed_rows", label: "فروع كان فيها الكود القديم فقط (خذ الكود الباقي)", count: 1 },
    ]);
    expect(movedLines(null)).toEqual([]);
  });

  it("reads the typed level: empty = keep, Arabic digits, never negative", () => {
    expect(levelToSend("")).toBeNull();
    expect(levelToSend(" ٥ ")).toBe(5);
    expect(levelToSend("2.5")).toBe(2.5);
    expect(levelToSend("-1")).toBe("bad");
    expect(levelToSend("abc")).toBe("bad");
  });

  it("says where the old code goes (owner «ب» + «اقتراحك تمام»)", () => {
    const base = { from: { sku: "273", name: "a", rows: 3 } };
    expect(oldCodeNote({ ...base, after: { sku: "1412", name: "x", min_stock_level: 0, low_stock_alert: 0, old_code_in_legacy: true, legacy_rows: 3, legacy_full: 0 } }))
      .toMatch(/273 سيوضع في خانة «الكود القديم»/);
    expect(oldCodeNote({ ...base, after: { sku: "1412", name: "x", min_stock_level: 0, low_stock_alert: 0, old_code_in_legacy: false, legacy_rows: 1, legacy_full: 2 } }))
      .toMatch(/ممتلئة في 2 فرع — الكود 273 سيتم تسجيله في سجل الدمج فقط/);
  });
});
