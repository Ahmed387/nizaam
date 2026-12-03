import { describe, it, expect } from "vitest";
import { fillColumns, fitScale, gridPlan } from "./cardGridFill";

describe("KPI card rows", () => {
  it("fills the row when cards are fewer than the grid's columns", () => {
    expect(fillColumns(3, 4)).toBe(3);
    expect(fillColumns(4, 4)).toBeNull();
    expect(fillColumns(6, 4)).toBeNull();
    expect(fillColumns(1, 1)).toBeNull();
    expect(fillColumns(0, 4)).toBeNull();
  });
  it("a hidden card: the three left share a row of four", () => {
    expect(gridPlan(3, 4)).toEqual({ columns: 3, spans: null });
  });
  it("full rows need nothing", () => {
    expect(gridPlan(4, 4)).toBeNull();
    expect(gridPlan(8, 4)).toBeNull();
    expect(gridPlan(5, 1)).toBeNull();
  });
  it("a card alone in the last row takes the whole row", () => {
    expect(gridPlan(5, 4)).toEqual({ columns: 4, spans: [1, 1, 1, 1, 4] });
  });
  it("two cards in the last row take half each, three take a third each", () => {
    expect(gridPlan(6, 4)).toEqual({ columns: 8, spans: [2, 2, 2, 2, 4, 4] });
    expect(gridPlan(7, 4)).toEqual({ columns: 12, spans: [3, 3, 3, 3, 4, 4, 4] });
  });
  it("every row adds up to the grid", () => {
    for (const [n, c] of [[5, 3], [7, 3], [11, 4], [9, 6]]) {
      const p = gridPlan(n, c)!;
      const rows: number[] = [];
      let acc = 0;
      for (const s of p.spans!) { acc += s; if (acc >= p.columns) { rows.push(acc); acc = 0; } }
      expect(acc).toBe(0);
      expect(rows.every((r) => r === p.columns)).toBe(true);
    }
  });
  it("shrinks a value only when it does not fit", () => {
    expect(fitScale(100, 200)).toBe(1);
    expect(fitScale(200, 150)).toBe(0.75);
    expect(fitScale(1000, 100)).toBe(0.55);
  });
});
