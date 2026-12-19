import { describe, expect, it } from "vitest";
import { inOutWord, pickEffect, pickProblem, rowAccounts, rowWhat, rowsTotal, shouldAutoOpen, type UnassignedRow } from "./vesselUnassigned";

const row = (o: Partial<UnassignedRow>): UnassignedRow => ({
  kind: "till", id: "1", at: "2026-12-10T10:00:00Z", day: "2026-12-10", type: "income", effect: 0, amount: 0,
  category: null, description: null, reference: null, by: null, entered_at: "2026-12-10T10:00:00Z", ...o,
});

describe("vesselUnassigned", () => {
  it("asks for the number then the reason", () => {
    expect(pickProblem(0, "a", "x")).toBe("لا يوجد مبلغ بدون رقم");
    expect(pickProblem(-3950, null, "")).toBe("اختر الرقم");
    expect(pickProblem(-3950, "a", "  ")).toBe("اكتب السبب");
    expect(pickProblem(2, "a", "نزلت على د/نور")).toBeNull();
  });

  it("the whole amount moves onto the chosen number", () => {
    expect(pickEffect(-3950, { id: "a", holder: "احمد ناصر", number: "010", balance: 3950 })).toEqual({ before: 3950, after: 0 });
    expect(pickEffect(2, { id: "n", holder: "د/نور", number: "010", balance: -382 })).toEqual({ before: -382, after: -380 });
    expect(pickEffect(2, null)).toBeNull();
  });

  it("words, never a minus sign", () => {
    expect(inOutWord(-3950)).toBe("خرج");
    expect(inOutWord(8)).toBe("دخل");
  });

  it("names each movement and its accounts", () => {
    expect(rowWhat(row({ voucher: "RV-12", category: "sales" }))).toBe("سند قبض RV-12 — sales");
    expect(rowWhat(row({ voucher: "PV-9", is_fee: true }))).toBe("سند صرف PV-9 — عمولة");
    expect(rowWhat(row({ kind: "alloc", reference: "VA00052", number_holder: "احمد ناصر" }))).toBe("توزيع VA00052 — احمد ناصر");
    expect(rowWhat(row({}))).toBe("حركة خزينة");
    expect(rowAccounts(row({ from_account: "sabah@instapay", to_account: "01018232539" }))).toBe("من sabah@instapay إلى 01018232539");
    expect(rowAccounts(row({ kind: "alloc", number: "01018232539" }))).toBe("01018232539");
  });

  it("rows add up to the amount", () => {
    expect(rowsTotal([row({ effect: -5000 }), row({ effect: 1050 })])).toBe(-3950);
  });

  it("opens by itself once per vessel and amount", () => {
    const seen = new Set<string>();
    expect(shouldAutoOpen(seen, "b", "vodafone", 0)).toBe(false);
    expect(shouldAutoOpen(seen, "b", "vodafone", 2)).toBe(true);
    expect(shouldAutoOpen(seen, "b", "vodafone", 2)).toBe(false);
    expect(shouldAutoOpen(seen, "b", "vodafone", 5)).toBe(true);
  });
});
