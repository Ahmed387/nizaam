import { describe, it, expect } from "vitest";
import { bulkSummary, compareCounts, inTab, isMatchedCell } from "./countCompare";

const SH = "shalaby", SK = "sekka", AB = "abdelmonem";
const line = (branch_id: string, code: string, system: number, actual: number, not_counted = false) =>
  ({ branch_id, code, name: `صنف ${code}`, system, actual, not_counted });

describe("compare counts of several branches", () => {
  it("short here and over there → a transfer FROM the short branch TO the over branch", () => {
    const [r] = compareCounts([line(SH, "1105", 6, 8), line(SK, "1105", 8, 6)], [SH, SK]);
    expect(r.transfers).toEqual([{ from: SK, to: SH, qty: 2 }]);
    expect(r.shortages).toEqual([]); expect(r.surpluses).toEqual([]);
    expect(inTab(r, "transfer")).toBe(true);
  });
  it("uneven: transfer what matches, the rest is a shortage", () => {
    const [r] = compareCounts([line(SH, "851", 1, 2), line(SK, "851", 2, 0)], [SH, SK]);
    expect(r.transfers).toEqual([{ from: SK, to: SH, qty: 1 }]);
    expect(r.shortages).toEqual([{ branch: SK, qty: 1 }]);
    expect(inTab(r, "shortage")).toBe(true);
  });
  it("«لم يُعد» never takes part", () => {
    const rows = compareCounts([line(SH, "1613", 15, 0, true), line(SK, "1613", 0, 2)], [SH, SK]);
    expect(rows[0].transfers).toEqual([]);
    expect(rows[0].surpluses).toEqual([{ branch: SK, qty: 2 }]);
    expect(rows[0].cells[SH]).toBe("not_counted");
  });
  it("over in both (183: +15, +2) → two surpluses, no transfer", () => {
    const [r] = compareCounts([line(SH, "183", 0, 15), line(SK, "183", 0, 2)], [SH, SK]);
    expect(r.transfers).toEqual([]);
    expect(r.surpluses.map((s) => s.qty).sort()).toEqual([15, 2]);
  });
  it("three branches: one short pays two that are over", () => {
    const [r] = compareCounts([line(SH, "7", 5, 2), line(SK, "7", 1, 2), line(AB, "7", 0, 2)], [SH, SK, AB]);
    expect(r.transfers.reduce((s, m) => s + m.qty, 0)).toBe(3);
    expect(r.transfers.every((m) => m.from === SH)).toBe(true);
  });
  it("only the branches picked; matching items are left out", () => {
    const rows = compareCounts([line(SH, "1", 3, 3), line(AB, "2", 1, 0)], [SH, SK]);
    expect(rows).toEqual([]);
  });
  it("«إظهار الكل»: matched items come back flagged, only in the «مطابق» list", () => {
    const rows = compareCounts([line(SH, "1", 3, 3), line(SK, "1", 2, 2), line(SH, "2", 1, 0)], [SH, SK], { keepMatched: true });
    const m = rows.find((r) => r.code === "1")!;
    expect(m.matched).toBe(true);
    expect(inTab(m, "matched")).toBe(true);
    expect(inTab(m, "shortage") || inTab(m, "surplus") || inTab(m, "transfer")).toBe(false);
    expect(inTab(rows.find((r) => r.code === "2")!, "matched")).toBe(false);
  });
  it("a «مطابق» cell is hidden; a difference, «لم يُعد» and a missing item are not", () => {
    const [r] = compareCounts([line(SH, "5", 4, 4), line(SK, "5", 0, 2)], [SH, SK]);
    expect(isMatchedCell(r.cells[SH])).toBe(true);
    expect(isMatchedCell(r.cells[SK])).toBe(false);
    expect(isMatchedCell("not_counted")).toBe(false);
    expect(isMatchedCell(null)).toBe(false);
  });
});

describe("bulkSummary", () => {
  it("per branch: shortages and surpluses left after the transfers, at the branch's average cost", () => {
    // 1999: سكة 27 → 1 (−26), cost 4,172.66; 183: سكة 0 → 2, cost 5,500; 765: شلبى −4, عبدالمنعم +2 → move 2, rest −2 in شلبى
    const rows = compareCounts([line(SK, "1999", 27, 1), line(SK, "183", 0, 2), line(SH, "765", 8, 4), line(AB, "765", 0, 2)], [SH, SK, AB]);
    const cost = (b: string, c: string) => ({ "1999": 4172.66, "183": 5500, "765": 4000 } as Record<string, number>)[c] ?? 0;
    const { branches, moves } = bulkSummary(rows, [SH, SK, AB], cost);
    const sk = branches.find((b) => b.branch === SK)!;
    expect(sk.shortValue).toBe(108489.16);
    expect(sk.overValue).toBe(11000);
    expect(sk.net).toBe(-97489.16);
    const sh = branches.find((b) => b.branch === SH)!;
    expect(sh.shortQty).toBe(2);
    expect(sh.shortValue).toBe(8000);
    expect(moves).toEqual([{ from: SH, to: AB, qty: 2, code: "765", name: "صنف 765" }]);
  });
  it("an item with no known cost counts 0 and is flagged", () => {
    const rows = compareCounts([line(SK, "9", 1, 0)], [SK]);
    const { branches } = bulkSummary(rows, [SK], () => 0);
    expect(branches[0].noCost).toBe(1);
    expect(branches[0].shortValue).toBe(0);
  });
});
