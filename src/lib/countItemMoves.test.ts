import { describe, expect, it } from "vitest";
import { batchShortText, COST_MODES, DEFAULT_COST_MODE, diffText, invoiceReason, keyWords, moveProblem, nameScore, nameTokens, purchaseLinesOf, purchaseLineText, serverCostMode, suggestItemMoves, type ItemLine } from "./countItemMoves";

const L = (p: Partial<ItemLine> & { code: string; name: string; system: number; actual: number }): ItemLine =>
  ({ branch_id: "sh", session_id: "s1", ...p });

describe("nameTokens / keyWords", () => {
  it("splits digits from letters and follows the Arabic spelling rules", () => {
    expect(nameTokens("غسالة فريش الشبح 10Kg هاف")).toEqual(["غساله", "فريش", "الشبح", "10", "kg", "هاف"]);
    expect(nameTokens("غسالة فريش ٨ك")).toEqual(["غساله", "فريش", "8", "ك"]);
  });
  it("drops numbers and units from the key words", () => {
    expect(keyWords("مروحة فريش استاند الشبح 20 بوصة بالريموت")).toEqual(["مروحه", "فريش", "استاند", "الشبح", "بالريموت"]);
  });
});

describe("nameScore", () => {
  it("the owner's washing machines look alike", () => {
    expect(nameScore("غسالة فريش 8 ك الشبح اليجانت", "غسالة فريش الشبح 10Kg هاف")).toBeGreaterThanOrEqual(0.6);
  });
  it("the fans with and without remote look alike", () => {
    expect(nameScore("مروحة فريش استاند الشبح 20 بوصة بالريموت", "مروحة فريش استاند الشبح 20 بوصة")).toBe(1);
  });
  it("another product type never pairs", () => {
    expect(nameScore("غسالة فريش الشبح", "مروحة فريش الشبح")).toBe(0);
  });
  it("one common word is not enough", () => {
    expect(nameScore("غسالة توشيبا", "غسالة فريش")).toBe(0);
  });
});

describe("suggestItemMoves", () => {
  it("pairs a short item with an over item of the same branch, qty = the smaller difference", () => {
    const s = suggestItemMoves([
      L({ code: "1613", name: "غسالة فريش 8 ك الشبح اليجانت", system: 15, actual: 0 }),
      L({ code: "183", name: "غسالة فريش الشبح 10Kg هاف", system: 0, actual: 15 }),
      L({ code: "900", name: "تلاجة توشيبا 14 قدم", system: 2, actual: 2 }),
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ branch_id: "sh", qty: 15, from: { code: "1613", short: 15 }, to: { code: "183", over: 15 } });
  });
  it("never pairs across branches", () => {
    const s = suggestItemMoves([
      L({ code: "336", name: "مروحة فريش استاند الشبح 20 بوصة بالريموت", system: 5, actual: 2, branch_id: "sk" }),
      L({ code: "SKU-1", name: "مروحة فريش استاند الشبح 20 بوصة", system: 0, actual: 3, branch_id: "mn" }),
    ]);
    expect(s).toHaveLength(0);
  });
  it("uses each item's difference once and keeps the best-looking pair first", () => {
    const s = suggestItemMoves([
      L({ code: "336", name: "مروحة فريش استاند الشبح 20 بوصة بالريموت", system: 8, actual: 4 }),
      L({ code: "SKU-1", name: "مروحة فريش استاند الشبح 20 بوصة", system: 0, actual: 5 }),
      L({ code: "77", name: "مروحة فريش استاند 18 بوصة", system: 0, actual: 2 }),
    ]);
    expect(s[0]).toMatchObject({ from: { code: "336" }, to: { code: "SKU-1" }, qty: 4 });
    expect(s.reduce((a, p) => a + (p.from.code === "336" ? p.qty : 0), 0)).toBe(4);
  });
  it("an item the counter skipped («لم يُعد») gives its whole system quantity — the real شلبى case", () => {
    const s = suggestItemMoves([
      L({ code: "1613", name: "غسالة فريش 8 ك الشبح اليجانت", system: 15, actual: 0, not_counted: true }),
      L({ code: "183", name: "غسالة فريش الشبح 10Kg هاف", system: 0, actual: 15 }),
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ qty: 15, from: { code: "1613", short: 15, notCounted: true } });
  });
  it("an item that was not counted never receives", () => {
    expect(suggestItemMoves([
      L({ code: "1", name: "غسالة فريش الشبح", system: 3, actual: 0 }),
      L({ code: "2", name: "غسالة فريش الشبح هاف", system: 0, actual: 3, not_counted: true }),
    ])).toHaveLength(0);
  });
});

describe("moveProblem / diffText", () => {
  const ok = { from: "1613", to: "183", qty: 5, max: 5, mode: "carry" as const, unit: 0, reason: "اتعدت غلط" };
  it("accepts a complete form", () => expect(moveProblem(ok)).toBeNull());
  it("refuses more than the server allows", () => expect(moveProblem({ ...ok, qty: 15 })).toBe("أقصى كمية 5"));
  it("needs a cost when the user sets it", () => expect(moveProblem({ ...ok, mode: "custom", unit: 0 })).toBe("اكتب تكلفة القطعة"));
  it("refuses «تبقى زي ما هي» for an item with no cost", () => expect(moveProblem({ ...ok, mode: "own", ownUnit: 0 })).toMatch(/ليس له تكلفة/));
  it("needs a reason", () => expect(moveProblem({ ...ok, reason: " " })).toBe("اكتب السبب"));
  it("names loss / gain", () => {
    const m = (n: number) => n.toFixed(0);
    expect(diffText(-3745, m)).toBe("خسارة 3745 في «فروقات الجرد»");
    expect(diffText(0, m)).toBe("لا مكسب ولا خسارة");
    expect(diffText(500, m)).toBe("مكسب 500 في «فروقات الجرد»");
  });
});

describe("«بسعر فاتورة شراء» (owner 2026-12-17)", () => {
  const row = (id: string, number: string, day: string, status: string, cost: number, sku = "901") => ({
    id, quantity: 5, cost_price: cost, product: { sku, name: `بوتاجاز ريال تك ${sku}` },
    shipment: { shipment_number: number, invoice_date: day, status },
  });
  it("lists active priced lines newest first", () => {
    const ls = purchaseLinesOf([row("a", "PO1", "2026-11-01", "active", 3000), row("b", "PO2", "2026-12-10", "active", 3100, "902"),
      row("c", "PO3", "2026-12-12", "cancelled", 3200), row("d", "PO4", "2026-12-11", "active", 0)]);
    expect(ls.map((l) => l.number)).toEqual(["PO2", "PO1"]);
    expect(purchaseLineText(ls[0], (n) => String(n))).toBe("PO2 — 10/12/2026 — بوتاجاز ريال تك 902 — 5 × 3100");
    expect(invoiceReason(" سُجّلت تحت صنف خطأ ", ls[1])).toBe("سُجّلت تحت صنف خطأ (بسعر فاتورة PO1)");
  });
  it("is sent to the server as a typed cost, and needs a picked invoice", () => {
    expect(serverCostMode("invoice")).toBe("custom");
    expect(serverCostMode("carry")).toBe("carry");
    const base = { from: "901", to: "902", qty: 2, max: 5, reason: "خطأ" };
    expect(moveProblem({ ...base, mode: "invoice", unit: 0 })).toBe("اختر فاتورة الشراء");
    expect(moveProblem({ ...base, mode: "invoice", unit: 3100 })).toBeNull();
  });
});

describe("«بتكلفة دفعاتها الحقيقية» (0409)", () => {
  it("is the default choice and listed first", () => {
    expect(DEFAULT_COST_MODE).toBe("batch");
    expect(COST_MODES[0].key).toBe("batch");
    expect(serverCostMode("batch")).toBe("batch");
  });
  it("warns only when some pieces have no batch behind them", () => {
    expect(batchShortText({ qty: 3, batch_covered: 3 })).toBeNull();
    expect(batchShortText({ qty: 3, batch_covered: 1 })).toBe("2 من 3 ليس لها دفعة شراء — تدخل بتكلفة الصنف الخارج");
    expect(batchShortText({ qty: 3 })).toBeNull();
    expect(batchShortText(null)).toBeNull();
  });
});
