import { describe, expect, it } from "vitest";
import { alreadyLinked, countActions, docHref, fixesDifference } from "./countDocLink";

const line = (difference: number) => ({ id: "i1", product_id: "p1", difference });

describe("count review actions", () => {
  it("surplus: documents that ADD stock", () => {
    const a = countActions("b1", line(2));
    expect(a.map((x) => x.kind)).toEqual(["purchase", "sale_return", "transfer_in"]);
    expect(a[0].label).toBe("فاتورة شراء (2 قطعة)");
    expect(a[0].href).toBe("/branch/b1/shipments/new?count_item=i1&count_product=p1&count_qty=2");
    expect(a[2].href).toBeNull();
  });
  it("shortage: documents that TAKE stock", () => {
    const a = countActions("b1", line(-3));
    expect(a.map((x) => x.kind)).toEqual(["sale", "transfer_out", "purchase_return"]);
    expect(a[0].href).toBe("/branch/b1/sales/new?count_item=i1&count_product=p1&count_qty=3");
    expect(a[1].href).toContain("/branch/b1/transfers?");
  });
  it("no difference: nothing", () => expect(countActions("b1", line(0))).toEqual([]));
  it("returns open their own screens", () => {
    expect(docHref("b", "sale_return", line(1))).toContain("/sale-returns/new?");
    expect(docHref("b", "purchase_return", line(-1))).toContain("/purchase-returns/new?");
  });
  it("a document fixes the difference when it moves towards zero", () => {
    expect(fixesDifference(2, 1)).toBe(true);
    expect(fixesDifference(2, -1)).toBe(false);
    expect(fixesDifference(-2, -2)).toBe(true);
  });
});

describe("0410: the save links the document itself", () => {
  it("the fallback link reads «مربوط بالسطر من قبل» as done", () => {
    expect(alreadyLinked({ message: "هذا المستند مربوط بالسطر من قبل" })).toBe(true);
    expect(alreadyLinked({ message: "المستند لا يحتوي هذا الصنف" })).toBe(false);
    expect(alreadyLinked(null)).toBe(false);
  });
});
