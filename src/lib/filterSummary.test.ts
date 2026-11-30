import { describe, it, expect } from "vitest";
import { EMPTY_DOCUMENT_FILTERS as E } from "@/components/documents/UnifiedDocumentFilters";
import { periodRange } from "./periodPresets";
import { filterChips, filterCount } from "./filterSummary";

describe("what the closed filter bar says", () => {
  it("nothing on → no words, 0 on the arrow (the typed search is not counted)", () => {
    expect(filterChips({ ...E, q: "IN05003" })).toEqual([]);
    expect(filterCount({ ...E, q: "IN05003" })).toBe(0);
  });
  it("a preset period shows its name, a custom one its days", () => {
    expect(filterChips({ ...E, ...periodRange("thisMonth") })).toEqual(["الشهر الحالي"]);
    expect(filterChips({ ...E, from: "2026-01-03", to: "" })).toEqual(["2026-01-03 → …"]);
  });
  it("choices show their labels and are counted once each", () => {
    const f = { ...E, ...periodRange("thisMonth"), settleClass: "cash", payment: "instapay", amountMin: "1000", recipient: "احمد ناصر" };
    expect(filterChips(f, { classOptions: [{ value: "cash", label: "نقدي" }], paymentOptions: [{ value: "instapay", label: "انستاباي" }] }))
      .toEqual(["الشهر الحالي", "نقدي", "انستاباي", "المبلغ 1000–…", "احمد ناصر"]);
    expect(filterCount(f)).toBe(5);
  });
  it("screen fields without a label are counted too", () => {
    expect(filterChips({ ...E, fromBranch: "out", partyId: "x" })).toEqual(["2 فلاتر تانية"]);
    expect(filterCount({ ...E, fromBranch: "out", partyId: "x" })).toBe(2);
  });
});
