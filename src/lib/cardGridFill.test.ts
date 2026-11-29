import { describe, it, expect } from "vitest";
import { fillColumns, fitScale } from "./cardGridFill";

describe("KPI card rows", () => {
  it("fills the row when cards are fewer than the grid's columns", () => {
    expect(fillColumns(3, 4)).toBe(3);
    expect(fillColumns(4, 4)).toBeNull();
    expect(fillColumns(6, 4)).toBeNull();
    expect(fillColumns(1, 1)).toBeNull();
    expect(fillColumns(0, 4)).toBeNull();
  });
  it("shrinks a value only when it does not fit", () => {
    expect(fitScale(100, 200)).toBe(1);
    expect(fitScale(200, 150)).toBe(0.75);
    expect(fitScale(1000, 100)).toBe(0.55);
  });
});
