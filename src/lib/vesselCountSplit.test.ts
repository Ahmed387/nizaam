import { describe, expect, it } from "vitest";
import { countSplitOf, countSplitProblem, countSplitLines, othersEffect, lineBalance } from "./vesselCountSplit";
import { negativesLeft } from "./vesselSplit";

const nums = [
  { id: "a", holder: "محمود", number: "0092", active: true, balance: 7000 },
  { id: "b", holder: "احمد", number: "8055", active: true, balance: 0 },
  { id: "c", holder: "م/احمد", number: "2539", active: true, balance: -18606.79 },
  { id: "d", holder: "د/نور", number: "5891", active: true, balance: -38090 },
];

describe("vessel count spread on the numbers", () => {
  it("nothing typed: no number written, negatives missing", () => {
    const s = countSplitOf(nums, {}, "150000");
    expect(s.written).toBe(0);
    expect(s.negativesMissing.map((n) => n.number)).toEqual(["2539", "5891"]);
    expect(countSplitProblem(s)).toBe("وزّع الأموال على رقم واحد على الأقل");
  });
  it("a negative number left empty blocks the save", () => {
    const s = countSplitOf(nums, { a: "100000" }, "150000");
    expect(countSplitProblem(s)).toContain("2539");
  });
  it("shows what is left to spread, then match", () => {
    const s = countSplitOf(nums, { a: "100000", b: "30000", c: "0", d: "0" }, "150000");
    expect(s.total).toBe(130000);
    expect(s.left).toBe(20000);
    expect(s.state).toBe("left");
    expect(countSplitProblem(s)).toBe("يتبقى 20,000.00 لم يُوزَّع على الأرقام");
    const ok = countSplitOf(nums, { a: "100000", b: "50000", c: "0", d: "0" }, "150000");
    expect(ok.state).toBe("done");
    expect(countSplitProblem(ok)).toBeNull();
  });
  it("over-spread is refused", () => {
    const s = countSplitOf(nums, { a: "160000", c: "0", d: "0" }, "150000");
    expect(s.state).toBe("over");
    expect(countSplitProblem(s)).toBe("زيادة في التوزيع 10,000.00 عن الأموال الفعلية");
  });
  it("an empty positive number keeps its balance in the sum", () => {
    const s = countSplitOf(nums, { b: "143000", c: "0", d: "0" }, "150000");
    expect(s.total).toBe(150000);
    expect(s.state).toBe("done");
  });
  it("sends only the written lines", () => {
    expect(countSplitLines(nums, { a: "100000", b: "", c: "0" })).toEqual([{ id: "a", target: 100000 }, { id: "c", target: 0 }]);
  });
  it("a negative typed amount is invalid", () => {
    expect(countSplitProblem(countSplitOf(nums, { a: "-5", c: "0", d: "0" }, "0"))).toContain("صفر أو أكثر");
  });
  it("the distribute screen also lists empty negatives", () => {
    expect(negativesLeft([{ id: "c", balance: -1 }, { id: "a", balance: 5 }], {}).map((n) => n.id)).toEqual(["c"]);
    expect(negativesLeft([{ id: "c", balance: -1 }], { c: "0" })).toEqual([]);
  });
});

// 0355 (owner «طبق» 2026-12-09): a shared number is ONE wallet — its whole balance decides, the other branches' parts are zeroed
describe("shared numbers (one wallet for every branch)", () => {
  const shared = [
    { id: "s1", holder: "احمد", number: "8055", active: true, balance: 0, shared: true, whole: 4700,
      others: [{ branch_id: "sk", branch: "سكة", balance: 4700 }] },
    { id: "s2", holder: "محمود", number: "0092", active: true, balance: 7000, shared: true, whole: 4188.5,
      others: [{ branch_id: "sk", branch: "سكة", balance: 15185.5 }, { branch_id: "ab", branch: "عبدالمنعم", balance: -17997 }] },
    { id: "s3", holder: "نور", number: "5891", active: true, balance: 100, shared: true, whole: -43228,
      others: [{ branch_id: "sk", branch: "سكة", balance: -43328 }] },
    { id: "d1", holder: "مخصص", number: "1111", active: true, balance: -5, shared: false, whole: null, others: null },
  ];
  it("a shared number left empty is refused when its WHOLE wallet is below zero (even if this branch's part is not)", () => {
    const s = countSplitOf(shared, { s1: "10", d1: "0" }, "7110");
    expect(s.negativesMissing.map((n) => n.number)).toEqual(["5891"]);
  });
  it("a dedicated number is judged by this branch's part", () => {
    const s = countSplitOf(shared, { s1: "10", s3: "0" }, "7010");
    expect(s.negativesMissing.map((n) => n.number)).toEqual(["1111"]);
  });
  it("the sum still uses this branch's part for numbers left empty", () => {
    const s = countSplitOf(shared, { s1: "10", s3: "0", d1: "0" }, "7010");
    expect(s.total).toBe(7010);
    expect(s.state).toBe("done");
  });
  it("what the other branches lose / gain: their parts on the written shared numbers go to 0", () => {
    expect(othersEffect(shared, { s1: "10", s2: "20", s3: "0", d1: "0" })).toEqual([
      { branch_id: "sk", branch: "سكة", change: -4700 - 15185.5 + 43328 },
      { branch_id: "ab", branch: "عبدالمنعم", change: 17997 },
    ]);
    expect(othersEffect(shared, { d1: "0" })).toEqual([]);
  });
  it("the line shows the whole wallet for a shared number", () => {
    expect(lineBalance(shared[1])).toBe(4188.5);
    expect(lineBalance(shared[3])).toBe(-5);
  });
});
