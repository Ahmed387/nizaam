import { describe, expect, it } from "vitest";
import { applyTreasuryView, transferInView, treasuryViewOf, vesselCountInView, vesselTransferInView } from "./treasuryView";

/** records the PostgREST calls a query builder receives */
function fakeQuery() {
  const calls: string[] = [];
  const q: any = {
    not: (c: string, op: string, v: string) => { calls.push(`not ${c} ${op} ${v}`); return q; },
    or: (s: string) => { calls.push(`or ${s}`); return q; },
  };
  return { q, calls };
}
const REV = `("إلغاء سند","return_cancel")`;

describe("treasuryViewOf", () => {
  it("reads «الملغاة» from ?view=cancelled and the old reversals tab", () => {
    expect(treasuryViewOf("cancelled", "movements")).toBe("cancelled");
    expect(treasuryViewOf(null, "reversals")).toBe("cancelled");
    expect(treasuryViewOf(null, "movements")).toBe("active");
    expect(treasuryViewOf("other", "payments")).toBe("active");
  });
});

describe("applyTreasuryView", () => {
  it("active: leaves out the reversal rows and the rows they cancelled", () => {
    const { q, calls } = fakeQuery();
    applyTreasuryView(q, "active", ["a1", "a2"], REV);
    expect(calls).toEqual([`not category in ${REV}`, "not id in (a1,a2)"]);
  });
  it("active with nothing cancelled: only the reversal rows leave", () => {
    const { q, calls } = fakeQuery();
    applyTreasuryView(q, "active", [], REV);
    expect(calls).toEqual([`not category in ${REV}`]);
  });
  it("cancelled: the reversal rows plus the rows they cancelled", () => {
    const { q, calls } = fakeQuery();
    applyTreasuryView(q, "cancelled", ["a1"], REV);
    expect(calls).toEqual([`or category.in.${REV},id.in.(a1)`]);
  });
  it("cancelled with no originals: the reversal rows only", () => {
    const { q, calls } = fakeQuery();
    applyTreasuryView(q, "cancelled", [], REV);
    expect(calls).toEqual([`or category.in.${REV}`]);
  });
});

describe("transfers in each view", () => {
  it("rejected / refused / cancelled transfers are «الملغاة»; the rest are active", () => {
    for (const s of ["rejected", "refused", "cancelled"]) {
      expect(transferInView(s, "cancelled")).toBe(true);
      expect(transferInView(s, "active")).toBe(false);
    }
    for (const s of ["pending", "waiting", "confirmed"]) {
      expect(transferInView(s, "active")).toBe(true);
      expect(transferInView(s, "cancelled")).toBe(false);
    }
  });
  it("a cancelled move between vessels is «الملغاة»", () => {
    expect(vesselTransferInView("cancelled", "cancelled")).toBe(true);
    expect(vesselTransferInView("active", "cancelled")).toBe(false);
    expect(vesselTransferInView("active", "active")).toBe(true);
  });
  it("vessel counts: cancelled / refused in «الملغاة», pending / done in «النشطة»", () => {
    expect(vesselCountInView("cancelled", "cancelled")).toBe(true);
    expect(vesselCountInView("rejected", "cancelled")).toBe(true);
    expect(vesselCountInView("applied", "cancelled")).toBe(false);
    expect(vesselCountInView("applied", "active")).toBe(true);
    expect(vesselCountInView("pending", "active")).toBe(true);
    expect(vesselCountInView("cancelled", "active")).toBe(false);
  });
});
