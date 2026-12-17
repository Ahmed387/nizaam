import { describe, expect, it } from "vitest";
import { effectText, unlinkedDocLabel } from "./countUnlinkedDocs";

describe("countUnlinkedDocs (0404)", () => {
  it("a document shows its number", () => {
    expect(unlinkedDocLabel({ kind: "purchase", number: "PO25287", at: "2026-12-16T23:20:22Z" })).toBe("PO25287");
  });
  it("a transfer (no number) shows its kind and day", () => {
    expect(unlinkedDocLabel({ kind: "transfer_out", number: null, at: "2026-12-14T10:00:00Z" })).toBe("نقل بضاعة لفرع 14/12");
  });
  it("effect in pieces with its sign", () => {
    expect(effectText(-3)).toBe("−3 قطعة");
    expect(effectText(2)).toBe("+2 قطعة");
  });
});
