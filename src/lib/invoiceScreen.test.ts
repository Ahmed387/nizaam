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

import { refundFor, refundRows } from "./invoiceScreen";

describe("returns: the refund as payment rows (one money vessel + the rest on the account)", () => {
  const base = { mode: "cash" as const, cash: 10032, transfer: 0, balance: 0, method: "vodafone" };
  it("cash / transfer / on the account / mixed → rows", () => {
    expect(refundRows(base)).toEqual([{ method: "cash", amount: 10032 }]);
    expect(refundRows({ ...base, mode: "transfer", cash: 0, transfer: 10032 })).toEqual([{ method: "vodafone", amount: 10032 }]);
    expect(refundRows({ ...base, mode: "balance", cash: 0, balance: 10032 })).toEqual([]);
    expect(refundRows({ ...base, mode: "mixed", cash: 3000, balance: 7032 })).toEqual([{ method: "cash", amount: 3000 }]);
  });
  it("picking a vessel and an amount sets the mode and the parts", () => {
    expect(refundFor("cash", 10032, 10032, "vodafone")).toEqual({ mode: "cash", cash: 10032, transfer: 0, balance: 0, method: "vodafone" });
    expect(refundFor("instapay", 10032, 10032, "vodafone")).toEqual({ mode: "transfer", cash: 0, transfer: 10032, balance: 0, method: "instapay" });
    expect(refundFor("cash", 3000, 10032, "vodafone")).toEqual({ mode: "mixed", cash: 3000, transfer: 0, balance: 7032, method: "vodafone" });
    expect(refundFor("instapay", 4000, 10032, "vodafone")).toEqual({ mode: "mixed", cash: 0, transfer: 4000, balance: 6032, method: "instapay" });
    expect(refundFor(null, 0, 10032, "vodafone")).toEqual({ mode: "balance", cash: 0, transfer: 0, balance: 10032, method: "vodafone" });
    expect(refundFor("cash", 99999, 10032, "x").mode).toBe("cash"); // never above the total
  });
});
