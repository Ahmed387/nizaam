import { describe, expect, it } from "vitest";
import { countDocHtml, docInReason, monthsToClear, monthsWord, normCountDoc } from "./countDoc";

// the production trial (rolled back) on شلبى: ا/محمد طه, two screens as an advance of 1,000 a month
const d = normCountDoc({ doc: "SJ-0001", kind: "advance", employee: "ا/محمد طه", branch: "مكتب ومخزن شلبى", entry: "JRD-20261212232903",
  day: "2026-12-12", amount: 63156, monthly: 1000, status: "active",
  items: [{ code: "1105", name: "شاشة سينكس 32 بوصة هاى كاست Syinx", qty: 7, cost: 4482.78, value: 31379.46 },
          { code: "1700", name: "شاشة ارماديلو 55", qty: 2, cost: 15888.27, value: 31776.54 }] });

describe("سند عجز جرد (0379)", () => {
  it("reads the number from the reason the server wrote", () => {
    expect(docInReason("عجز جرد مكتب ومخزن شلبى — سند SJ-0002 — JRD-20261212232903 (1 صنف)")).toBe("SJ-0002");
    expect(docInReason("سلفة عادية")).toBeNull();
    expect(docInReason(null)).toBeNull();
  });
  it("months to clear the advance", () => {
    expect(monthsToClear(63156, 1000)).toBe(64);
    expect(monthsToClear(3000, 1000)).toBe(3);
    expect(monthsToClear(500, null)).toBe(1);
    expect([1, 2, 5, 64].map(monthsWord)).toEqual(["شهر واحد", "شهرين", "5 أشهر", "64 شهرًا"]);
  });
  it("prints who, the items, the total and the signatures", () => {
    const h = countDocHtml(d, "شركة A & N");
    expect(h).toContain("سند عجز جرد — سلفة بأقساط");
    expect(h).toContain("SJ-0001");
    expect(h).toContain("JRD-20261212232903");
    expect(h).toContain("12/12/2026");
    expect(h).toContain("31,379.46");
    expect(h).toContain("63,156");
    expect(h).toContain("نحو 64 شهرًا");
    expect(h).toContain("شركة A &amp; N");
    expect(h).toContain("توقيع الموظف");
    expect(h).not.toContain("ملغى");
  });
  it("a penalty and a cancelled one say so", () => {
    const h = countDocHtml({ ...d, kind: "penalty", monthly: null, status: "cancelled" }, "");
    expect(h).toContain("جزاء مرة واحدة");
    expect(h).toContain("هذا السند ملغى");
  });
});
