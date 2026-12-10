import { describe, expect, it } from "vitest";
import { stockEditMode, stockCanCancel, stockEditDiff } from "./stockTransferEdit";

describe("تعديل / إلغاء تحويل البضاعة (0362)", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const got = (mins: number) => ({ status: "confirmed", confirmed_at: new Date(now.getTime() - mins * 60000).toISOString() });
  it("not received: the sender edits directly", () => {
    expect(stockEditMode({ status: "pending" }, { isOwner: false, graceHours: 2, now })).toBe("direct");
    expect(stockEditMode({ status: "awaiting_approval" }, { isOwner: false, graceHours: 2, now })).toBe("direct");
  });
  it("received less than the grace ago: a request; after it: owner only; the owner always directly", () => {
    expect(stockEditMode(got(30), { isOwner: false, graceHours: 2, now })).toBe("request");
    expect(stockEditMode(got(200), { isOwner: false, graceHours: 2, now })).toBe("owner_only");
    expect(stockEditMode(got(9000), { isOwner: true, graceHours: 2, now })).toBe("direct");
  });
  it("cancelled / rejected / refused: nothing", () => {
    for (const status of ["cancelled", "rejected", "refused"]) expect(stockEditMode({ status }, { isOwner: true, graceHours: 2, now })).toBe("none");
  });
  it("cancel: the sender before receipt, the owner after", () => {
    expect(stockCanCancel({ status: "pending" }, false)).toBe(true);
    expect(stockCanCancel(got(5), false)).toBe(false);
    expect(stockCanCancel(got(5), true)).toBe(true);
    expect(stockCanCancel({ status: "rejected" }, true)).toBe(false);
  });
  it("before → after lines", () => {
    expect(stockEditDiff({ quantity: 2, to_branch: "a", note: "x" }, { quantity: 3, to_branch: "b", note: "x" }, (id) => ({ a: "سكة", b: "عبدالمنعم" } as Record<string, string>)[id])).toEqual([
      { label: "الكمية", before: "2", after: "3" },
      { label: "إلى فرع", before: "سكة", after: "عبدالمنعم" },
    ]);
  });
});
