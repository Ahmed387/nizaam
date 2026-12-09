import { describe, it, expect } from "vitest";
import { branchState, balanceText, kindLabel, canEditBranch, hawalaNeedsApproval } from "./internalBranches";

describe("branchState", () => {
  it("master off locks every branch with the «إدارة الفروع» note", () => {
    const s = branchState(false, { enabled: true, mode: "debt", when_off: "record" });
    expect(s.on).toBe(false);
    expect(s.locked).toBe(true);
    expect(s.label).toBe("موقوف من إدارة الفروع");
  });
  it("master on + branch on = مفعّل with its mode", () => {
    expect(branchState(true, { enabled: true, mode: "track", when_off: "record" }).label).toBe("مفعّل — متابعة فقط");
    expect(branchState(true, { enabled: true, mode: "debt", when_off: "skip" }).label).toBe("مفعّل — دين يُسدَّد");
  });
  it("branch off says whether it keeps recording in the background", () => {
    expect(branchState(true, { enabled: false, mode: "debt", when_off: "record" }).label).toBe("معطّل — يسجّل في الخلفية");
    expect(branchState(true, { enabled: false, mode: "debt", when_off: "skip" }).label).toBe("معطّل — لا يسجّل");
  });
});

describe("balanceText", () => {
  it("debt mode: + is owed to us, − we owe", () => {
    expect(balanceText(2102, "debt")).toEqual({ side: "مدين", note: "الفرع الآخر مدين لنا" });
    expect(balanceText(-98650, "debt")).toEqual({ side: "دائن", note: "علينا للفرع الآخر" });
    expect(balanceText(0, "debt")).toEqual({ side: "متساوي", note: "لا شيء بين الفرعين" });
  });
  it("track mode only describes the flow, no debt words", () => {
    expect(balanceText(500, "track").note).toBe("أعطينا أكثر مما أخذنا (متابعة فقط)");
    expect(balanceText(-500, "track").note).toBe("أخذنا أكثر مما أعطينا (متابعة فقط)");
  });
});

describe("kindLabel", () => {
  it("names every kind", () => {
    expect(kindLabel("stock")).toBe("بضاعة");
    expect(kindLabel("money")).toBe("فلوس");
    expect(kindLabel("hawala")).toBe("حوالة");
    expect(kindLabel("opening")).toBe("رصيد سابق");
  });
});

describe("canEditBranch", () => {
  it("owner edits only while the master switch is on", () => {
    expect(canEditBranch(true, true)).toBe(true);
    expect(canEditBranch(true, false)).toBe(false);
    expect(canEditBranch(false, true)).toBe(false);
  });
});

describe("hawalaNeedsApproval", () => {
  it("same branch or owner → runs now; otherwise the other branch approves", () => {
    expect(hawalaNeedsApproval("a", "a", false)).toBe(false);
    expect(hawalaNeedsApproval("a", "b", true)).toBe(false);
    expect(hawalaNeedsApproval("a", "b", false)).toBe(true);
  });
});
