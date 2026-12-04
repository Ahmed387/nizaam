import { describe, expect, it } from "vitest";
import { DOC_TYPES, docTypePath, payStatus, splitVessels, moneyDirection } from "./invoiceScreen";

describe("invoice screens (owner design 2026-12-04)", () => {
  it("four types with their colour and route", () => {
    expect(DOC_TYPES.map((t) => t.key)).toEqual(["sale", "purchase", "sale_return", "purchase_return"]);
    expect(docTypePath("sale", "b1")).toBe("/branch/b1/sales/new");
    expect(docTypePath("purchase", "b1")).toBe("/branch/b1/shipments/new");
    expect(docTypePath("sale_return", "b1")).toBe("/branch/b1/sale-returns/new");
    expect(docTypePath("purchase_return", "b1")).toBe("/branch/b1/purchase-returns/new");
    expect(new Set(DOC_TYPES.map((t) => t.tone)).size).toBe(4);
  });

  it("money comes in on a sale and a purchase return, goes out on a purchase and a sale return", () => {
    expect(moneyDirection("sale")).toBe("in");
    expect(moneyDirection("purchase_return")).toBe("in");
    expect(moneyDirection("purchase")).toBe("out");
    expect(moneyDirection("sale_return")).toBe("out");
  });

  it("cash and credit are fixed, the direct vessels are buttons, the rest go in «المزيد»", () => {
    const opts = [
      { value: "cash", label: "نقدي" },
      { value: "vodafone", label: "فودافون", direct: true },
      { value: "instapay", label: "إنستاباي", direct: false },
      { value: "bank", label: "البنك الأهلي" },
    ];
    const r = splitVessels(opts);
    expect(r.direct.map((o) => o.value)).toEqual(["vodafone"]);
    expect(r.more.map((o) => o.value)).toEqual(["instapay", "bank"]);
  });

  it("with no vessel marked yet, the first two transfer vessels are the direct buttons", () => {
    const opts = [{ value: "cash", label: "نقدي" }, { value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }];
    const r = splitVessels(opts);
    expect(r.direct.map((o) => o.value)).toEqual(["a", "b"]);
    expect(r.more.map((o) => o.value)).toEqual(["c"]);
  });

  it("the remainder: 0 = complete, above 0 = credit on the account, below 0 = paid too much", () => {
    expect(payStatus(22344, 22344)).toEqual({ state: "complete", rest: 0 });
    expect(payStatus(22344, 20000)).toEqual({ state: "credit", rest: 2344 });
    expect(payStatus(100, 150)).toEqual({ state: "over", rest: -50 });
    expect(payStatus(100, 99.995).state).toBe("complete");
  });
});
