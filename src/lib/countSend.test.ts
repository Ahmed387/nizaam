import { describe, expect, it } from "vitest";
import { countSendSummary, emptyNotice, uncountedSummary } from "./countSend";

describe("stock count send", () => {
  const items = [{ id: "a", product_name: "شاشة" }, { id: "b", product_name: "غسالة" }, { id: "c", product_name: "مروحة" }];
  it("empty items are counted apart, typed ones listed with their quantity", () => {
    const s = countSendSummary(items, { a: "1", b: "", c: "0" });
    expect(s.empty).toBe(1);
    expect(s.counted.map((x) => [x.id, x.qty])).toEqual([["a", 1], ["c", 0]]);
  });
  it("the first notice", () => {
    expect(emptyNotice(0)).toBeNull();
    expect(emptyNotice(1)).toContain("صنف واحد");
    expect(emptyNotice(796)).toBe("يوجد 796 صنفًا لم تُكتب أمامها كمية — ستُحسب «صفرًا».");
  });
  it("the review card counts uncounted items with stock and those kept", () => {
    const r = uncountedSummary([
      { not_counted: true, system_quantity: 5, actual_quantity: 0 },
      { not_counted: true, system_quantity: 0, actual_quantity: 0 },
      { not_counted: true, system_quantity: 3, actual_quantity: 3 },
      { not_counted: false, system_quantity: 2, actual_quantity: 1 },
    ]);
    expect(r).toEqual({ total: 3, withStock: 2, kept: 1 });
  });
});
