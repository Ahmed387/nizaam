import { describe, expect, it } from "vitest";
import { headGroupCells } from "./DataTable";

describe("headGroupCells («الرصيد الحالى» over مدين / دائن)", () => {
  it("one cell over the grouped columns, empty cells over the rest", () => {
    expect(headGroupCells([{ key: "no" }, { key: "name" }, { key: "d", headGroup: "الرصيد الحالى" }, { key: "c", headGroup: "الرصيد الحالى" }, { key: "type" }, { key: "phone" }]))
      .toEqual([{ label: null, span: 2 }, { label: "الرصيد الحالى", span: 2 }, { label: null, span: 2 }]);
  });
  it("a group split by a moved column draws twice", () => {
    expect(headGroupCells([{ key: "d", headGroup: "ر" }, { key: "x" }, { key: "c", headGroup: "ر" }]))
      .toEqual([{ label: "ر", span: 1 }, { label: null, span: 1 }, { label: "ر", span: 1 }]);
  });
});
