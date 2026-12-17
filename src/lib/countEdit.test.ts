import { describe, expect, it } from "vitest";
import { editPayload, editProblem, editSummary, impactOf, kindsFor, type EditLine, type EditState } from "@/lib/countEdit";
import { effectLines } from "@/components/inventory/CountEditDialog";

const line: EditLine = { id: "i1", code: "336", name: "شاشة", system: 8, actual: 3, diff: -5, unitCost: 2104.11, real: 10520.55, approved: 6000 };
const base: EditState = {
  kind: "qty", impact: true, effectDate: "2026-12-16", countSession: "s1", reason: "وُجدت قطعة",
  actual: "4", doc: null, bearer: { bearer: "year" }, approved: "", gapTo: "year", clearValue: false, note: "", otherCode: "", qty: "", costMode: "carry", unitCost: "", branchId: "", otherSession: "",
};

describe("countEdit", () => {
  it("offers bearer / value only where they mean something", () => {
    expect(kindsFor(line)).toEqual(["qty", "link", "bearer", "value", "move", "transfer", "note"]);
    expect(kindsFor({ ...line, diff: 0, real: 0 })).toEqual(["qty", "link", "note"]);
  });

  it("a note never moves numbers", () => {
    expect(impactOf({ kind: "note", impact: true })).toBe(false);
    expect(impactOf({ kind: "qty", impact: true })).toBe(true);
    expect(impactOf({ kind: "qty", impact: false })).toBe(false);
  });

  it("says what is missing in words", () => {
    expect(editProblem(base, line)).toBeNull();
    expect(editProblem({ ...base, actual: "3" }, line)).toBe("الكمية الجديدة هي نفس المعدودة");
    expect(editProblem({ ...base, actual: "1.5" }, line)).toBe("اكتب الكمية الفعلية الصحيحة");
    expect(editProblem({ ...base, reason: " " }, line)).toBe("اكتب سبب التعديل");
    expect(editProblem({ ...base, effectDate: "" }, line)).toBe("اختر تاريخ التأثير");
    expect(editProblem({ ...base, impact: false, effectDate: "" }, line)).toBeNull();
    expect(editProblem({ ...base, kind: "link" }, line)).toBe("اختر المستند");
    expect(editProblem({ ...base, kind: "value", approved: "20000" }, line)).toMatch(/حتى/);
    expect(editProblem({ ...base, kind: "value", approved: "3000" }, line)).toBeNull();
    expect(editProblem({ ...base, kind: "note", reason: "", note: "" }, line)).toBe("اكتب الملاحظة");
    expect(editProblem({ ...base, kind: "note", reason: "", note: "اتلقى" }, line)).toBeNull();
    expect(editProblem({ ...base, kind: "bearer", bearer: { bearer: "partner" } }, line)).toBe("اختر الشريك الذي يتحمل العجز");
  });

  it("builds the server payload", () => {
    expect(editPayload(base)).toEqual({ actual: 4 });
    expect(editPayload({ ...base, kind: "value", approved: "3,000", gapTo: "prior" })).toEqual({ approved: 3000, gap_to: "prior" });
    expect(editPayload({ ...base, kind: "value", clearValue: true })).toEqual({ approved: null });
    expect(editPayload({ ...base, kind: "bearer", bearer: { bearer: "partner", partnerId: "p", mode: "advance" } }))
      .toEqual({ bearer: "partner", employee_id: null, partner_id: "p", mode: "advance", monthly: null });
  });

  it("summarises a log row", () => {
    expect(editSummary({ kind: "qty", before: { actual: 3, difference: -5 }, after: { actual: 4, difference: -4 } })).toBe("الكمية 3 ← 4 (الفرق -5 ← -4)");
    expect(editSummary({ kind: "value", before: { approved: 6000 }, after: { approved: 3000 } })).toBe("القيمة المعتمدة: 6000 ← 3000");
  });

  it("turns the preview into «قبل ← بعد» lines (no reversal: same SJ in place)", () => {
    const lines = effectLines({
      kind: "value", impact: true, doc: null, effect_date: "2026-12-17", before: { approved: 6000 }, after: { approved: 3000 }, line: null, recost: null,
      bearers: { records: [{ doc: "SJ-0015", who: "شريك", mode: "penalty", bearer: "partner", from: 6000, to: 3000 }],
                 lines: [{ code: "5600", name: "Inventory Shrinkage", debit: 5416.44, credit: 0 }] },
    });
    expect(lines.map((l) => l.label)).toEqual(["القيمة المعتمدة", "SJ-0015 — شريك (نفس السند)", "قيد الفرق — Inventory Shrinkage"]);
  });
});

describe("move / transfer after approval", () => {
  const line = { id: "l", code: "336", name: "x", system: 8, actual: 3, diff: -5, unitCost: 100, real: 500, approved: null };
  const base = { kind: "move" as const, impact: false, effectDate: "2026-12-16", countSession: "s", reason: "سبب", actual: "", doc: null,
    bearer: { bearer: "year" as const }, approved: "", gapTo: "year" as const, clearValue: false, note: "",
    otherCode: "SKU-1", qty: "3", costMode: "carry" as const, unitCost: "", branchId: "", otherSession: "" };
  it("a line with a difference offers both; they always move numbers", () => {
    expect(kindsFor(line)).toEqual(expect.arrayContaining(["move", "transfer"]));
    expect(kindsFor({ ...line, actual: 8, diff: 0 })).not.toContain("move");
    expect(impactOf(base)).toBe(true);
  });
  it("asks for the other item / branch and a quantity within the difference", () => {
    expect(editProblem({ ...base, otherCode: "" }, line)).toBe("اختر الصنف الآخر");
    expect(editProblem({ ...base, qty: "6" }, line)).toBe("عدد القطع حتى 5");
    expect(editProblem({ ...base, costMode: "custom" }, line)).toBe("اكتب تكلفة القطعة");
    expect(editProblem({ ...base, kind: "transfer" }, line)).toBe("اختر الفرع");
    expect(editProblem(base, line)).toBeNull();
  });
  it("sends the server what it reads", () => {
    expect(editPayload(base)).toEqual({ other_code: "SKU-1", qty: 3, cost_mode: "carry", unit_cost: null });
    expect(editPayload({ ...base, kind: "transfer", branchId: "b2" })).toEqual({ branch_id: "b2", qty: 3, other_session: null });
  });
});
